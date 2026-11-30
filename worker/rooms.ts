import {
  isRoomCode,
  normalizeName,
  type JoinResponse,
  type MyRoomsResponse,
  type Participant,
  type ParticipantRole,
  type RoomState,
} from "../shared/rooms";
import { issuePersonalCode } from "../shared/personal-code";
import { apiError, clientIp, json, readJsonBody } from "./http";
import { isPersonalCodeCollision, personalCodeHash, sealPersonalCode } from "./personal-code";
import { consume, CREATE_RULE, JOIN_RULE, type RateLimitRule } from "./rate-limit";
import { prepareSession, readSession, type Session } from "./session";

const CODE_SPACE = 100_000_000;
// 2^32 아래에서 CODE_SPACE의 배수까지만 써서 나머지 연산의 치우침을 없앤다.
const CODE_SAMPLE_LIMIT = Math.floor(2 ** 32 / CODE_SPACE) * CODE_SPACE;
const CODE_ISSUE_ATTEMPTS = 5;

type ParticipantRow = { id: string; name: string; role: ParticipantRole };

// POST /api/rooms {name} → 방과 방장 참여자를 만들고 이 브라우저 세션에 묶는다.
export async function createRoom(request: Request, env: Env): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  const name = normalizeName(body.name);
  if (!name) return apiError(400, "invalid_name");

  const limited = await rateLimited(env.DB, CREATE_RULE, request);
  if (limited) return limited;

  const now = new Date().toISOString();
  const existingSession = await readSession(env.DB, request);
  const { session, insert: insertSession, cookie } = await prepareSession(env.DB, request, existingSession, now);
  const roomId = crypto.randomUUID();
  const participantId = crypto.randomUUID();

  for (let attempt = 1; ; attempt++) {
    const code = issueRoomCode();
    try {
      await env.DB.batch([
        ...(insertSession ? [insertSession] : []),
        env.DB.prepare("insert into rooms (id, code, created_at) values (?, ?, ?)").bind(roomId, code, now),
        ...(await insertParticipant(env.DB, { roomId, participantId, session, name, role: "owner", now })),
      ]);
      break;
    } catch (error) {
      // 이미 쓰인 코드가 나오면 새 코드로 다시 시도한다. batch는 트랜잭션이라 앞 시도는 남지 않는다.
      // 개인 코드가 겹친 경우도 같다(insertParticipant가 시도마다 새 개인 코드를 만든다).
      if (attempt < CODE_ISSUE_ATTEMPTS && (String(error).includes("rooms.code") || isPersonalCodeCollision(error))) continue;
      throw error;
    }
  }

  const state = await loadRoomState(env.DB, session, roomId);
  if (!state) throw new Error("방을 만든 직후 상태를 읽지 못했습니다");
  return json(state, { status: 201, headers: cookie ? { "Set-Cookie": cookie } : undefined });
}

// POST /api/rooms/join {code, name} → 코드가 맞으면 이 브라우저의 참여자(없으면 새로)로 들어간다.
export async function joinRoom(request: Request, env: Env): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  // 형식이 틀린 코드는 어떤 방과도 맞지 않으므로 DB를 보지 않고 거절한다(시도 횟수에 넣지 않는다).
  if (!isRoomCode(body.code)) return apiError(400, "invalid_code");

  const limit = await consume(env.DB, JOIN_RULE, clientIp(request));
  if (!limit.allowed) return tooManyAttempts(limit.retryAfterSeconds);

  const room = await env.DB.prepare("select id from rooms where code = ?").bind(body.code).first<{ id: string }>();
  if (!room) return apiError(404, "code_not_found");
  await limit.refund();

  const existingSession = await readSession(env.DB, request);
  if (existingSession) {
    const state = await loadRoomState(env.DB, existingSession, room.id);
    if (state) return json({ ...state, rejoined: true } satisfies JoinResponse);
  }

  const name = normalizeName(body.name);
  if (!name) return apiError(400, "invalid_name");

  const now = new Date().toISOString();
  const { session, insert: insertSession, cookie } = await prepareSession(env.DB, request, existingSession, now);
  for (let attempt = 1; ; attempt++) {
    try {
      await env.DB.batch([
        ...(insertSession ? [insertSession] : []),
        ...(await insertParticipant(env.DB, { roomId: room.id, participantId: crypto.randomUUID(), session, name, role: "member", now })),
      ]);
      break;
    } catch (error) {
      if (attempt < CODE_ISSUE_ATTEMPTS && isPersonalCodeCollision(error)) continue;
      // 같은 브라우저에서 동시에 두 번 들어오면 (session_id, room_id) 기본 키가 두 번째를 막는다. 먼저 만든 참여자로 잇는다.
      const state = await loadRoomState(env.DB, session, room.id);
      if (state) return json({ ...state, rejoined: true } satisfies JoinResponse);
      throw error;
    }
  }

  const state = await loadRoomState(env.DB, session, room.id);
  if (!state) throw new Error("입장 직후 방 상태를 읽지 못했습니다");
  return json({ ...state, rejoined: false } satisfies JoinResponse, {
    status: 201,
    headers: cookie ? { "Set-Cookie": cookie } : undefined,
  });
}

// GET /api/rooms/:roomId → 이 브라우저 세션이 그 방의 참여자일 때만 방 상태를 준다.
// 방이 없을 때와 권한이 없을 때를 같은 404로 답해 방이 있는지도 알려 주지 않는다.
export async function getRoom(request: Request, env: Env, roomId: string): Promise<Response> {
  const session = await readSession(env.DB, request);
  const state = session ? await loadRoomState(env.DB, session, roomId) : null;
  if (!state) return apiError(404, "room_not_found");
  return json(state satisfies RoomState);
}

// GET /api/me/rooms → 이 브라우저가 참여한 방. 세션이 없으면 빈 목록이다.
export async function listMyRooms(request: Request, env: Env): Promise<Response> {
  const session = await readSession(env.DB, request);
  if (!session) return json({ rooms: [] } satisfies MyRoomsResponse);
  const { results } = await env.DB.prepare(
    `select ps.room_id, p.id, p.name, p.role, p.joined_at
       from participant_sessions ps join participants p on p.id = ps.participant_id
      where ps.session_id = ?
      order by p.joined_at desc`,
  )
    .bind(session.id)
    .all<ParticipantRow & { room_id: string; joined_at: string }>();
  return json({
    rooms: results.map((row) => ({ id: row.room_id, me: toParticipant(row), joinedAt: row.joined_at })),
  } satisfies MyRoomsResponse);
}

// 세션과 참여자 관계를 먼저 확인하고, 관계가 있을 때만 방과 참여자 목록을 읽는다.
// 내보내기(#11)는 여기와 worker/reentry.ts에서 내보낸 참여자를 걸러 기존 세션과 개인 코드를 함께 무효로 만든다.
export async function loadRoomState(db: D1Database, session: Session, roomId: string): Promise<RoomState | null> {
  const me = await db
    .prepare(
      `select p.id, p.name, p.role
         from participant_sessions ps join participants p on p.id = ps.participant_id
        where ps.session_id = ? and ps.room_id = ?`,
    )
    .bind(session.id, roomId)
    .first<ParticipantRow>();
  if (!me) return null;

  const [room, participants] = await db.batch<Record<string, unknown>>([
    db.prepare("select id, code, created_at from rooms where id = ?").bind(roomId),
    db.prepare("select id, name, role from participants where room_id = ? order by joined_at, id").bind(roomId),
  ]);
  const roomRow = room?.results[0] as { id: string; code: string; created_at: string } | undefined;
  if (!roomRow) return null;
  return {
    room: { id: roomRow.id, code: roomRow.code, createdAt: roomRow.created_at },
    me: toParticipant(me),
    participants: (participants?.results as ParticipantRow[]).map(toParticipant),
  };
}

// 참여자를 만들 때 개인 재입장 코드를 함께 발급한다. 원문은 이 브라우저 세션의 상자로만 남는다(worker/personal-code.ts).
async function insertParticipant(
  db: D1Database,
  p: { roomId: string; participantId: string; session: Session; name: string; role: ParticipantRole; now: string },
): Promise<D1PreparedStatement[]> {
  const personalCode = issuePersonalCode();
  const box = await sealPersonalCode({ session: p.session, roomId: p.roomId, participantId: p.participantId }, personalCode);
  return [
    db
      .prepare("insert into participants (id, room_id, name, role, joined_at, personal_code_hash) values (?, ?, ?, ?, ?, ?)")
      .bind(p.participantId, p.roomId, p.name, p.role, p.now, await personalCodeHash(personalCode)),
    db
      .prepare(
        "insert into participant_sessions (session_id, room_id, participant_id, created_at, personal_code_box) values (?, ?, ?, ?, ?)",
      )
      .bind(p.session.id, p.roomId, p.participantId, p.now, box),
  ];
}

// 암호학적 난수로 00000000~99999999 중 하나를 고른다. 고유성은 rooms.code의 unique 제약이 보장한다.
export function issueRoomCode(): string {
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    const value = buf[0]!;
    if (value < CODE_SAMPLE_LIMIT) return String(value % CODE_SPACE).padStart(8, "0");
  }
}

async function rateLimited(db: D1Database, rule: RateLimitRule, request: Request): Promise<Response | null> {
  const result = await consume(db, rule, clientIp(request));
  return result.allowed ? null : tooManyAttempts(result.retryAfterSeconds);
}

export function tooManyAttempts(retryAfterSeconds: number): Response {
  return apiError(429, "too_many_attempts", { retryAfterSeconds }, { "Retry-After": String(retryAfterSeconds) });
}

function toParticipant(row: ParticipantRow): Participant {
  return { id: row.id, name: row.name, role: row.role };
}
