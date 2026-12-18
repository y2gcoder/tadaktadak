import {
  isRoomCode,
  normalizeName,
  ROOM_PARTICIPANT_LIMIT,
  type JoinResponse,
  type MyRoomsResponse,
  type Participant,
  type ParticipantRole,
  type RoomState,
} from "../shared/rooms";
import type { HeroColor } from "../shared/hero-colors";
import type { Photo } from "../shared/photos";
import { issuePersonalCode } from "../shared/personal-code";
import { isRoomCreateRequestId, ROOM_CREATE_REQUEST_ID } from "../shared/room-create-observability";
import { CURRENT_TIME } from "./db-time";
import { apiError, clientIp, json, readJsonBody } from "./http";
import { isPersonalCodeCollision, personalCodeHash, sealPersonalCode } from "./personal-code";
import { PHOTO_LIST_SQL } from "./photos";
import { consume, CREATE_RULE, JOIN_RULE, type RateLimitRule } from "./rate-limit";
import { prepareSession, readSession, type Session } from "./session";
import { WINTER_2026_CAN_RETURN } from "./winter-2026";

const CODE_SPACE = 100_000_000;
// 2^32 아래에서 CODE_SPACE의 배수까지만 써서 나머지 연산의 치우침을 없앤다.
const CODE_SAMPLE_LIMIT = Math.floor(2 ** 32 / CODE_SPACE) * CODE_SPACE;
export const CODE_ISSUE_ATTEMPTS = 5;

type ParticipantRow = { id: string; name: string; role: ParticipantRole; color: HeroColor | null; color_revision: number };

// POST /api/rooms {name} → 방과 방장 참여자를 만들고 이 브라우저 세션에 묶는다.
export async function createRoom(request: Request, env: Env): Promise<Response> {
  const providedId = request.headers.get(ROOM_CREATE_REQUEST_ID);
  const requestId = isRoomCreateRequestId(providedId) ? providedId : crypto.randomUUID();
  const startedAt = performance.now();
  console.info({ event: "room_create_received", requestId });

  let saved = false;
  let response: Response;
  try {
    response = await saveRoom(request, env, () => { saved = true; });
  } catch {
    response = apiError(500, "internal");
  }
  const record = {
    event: "room_create_completed", requestId, saved, status: response.status,
    durationMs: Math.round(performance.now() - startedAt),
  };
  if (response.status >= 500) console.error(record);
  else console.info(record);
  return response;
}

async function saveRoom(request: Request, env: Env, onSaved: () => void): Promise<Response> {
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
        ...(insertSession ? [insertSession()] : []),
        env.DB.prepare(`insert into rooms (id, code, created_at) values (?, ?, ${CURRENT_TIME})`).bind(roomId, code),
        ...(await insertParticipant(env.DB, { roomId, participantId, session, name, role: "owner", now })),
      ]);
      break;
    } catch (error) {
      // 이미 쓰인 코드가 나오면 새 코드로 다시 시도한다. batch는 트랜잭션이라 앞 시도는 남지 않는다.
      // 개인 코드가 겹친 경우도 같다(insertParticipant가 시도마다 새 개인 코드를 만든다).
      if (attempt < CODE_ISSUE_ATTEMPTS && (isRoomCodeCollision(error) || isPersonalCodeCollision(error))) continue;
      throw error;
    }
  }

  onSaved();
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

  const code = body.code;
  const room = await env.DB.prepare("select id from rooms where code = ?").bind(code).first<{ id: string }>();
  if (!room) return apiError(404, "code_not_found");
  await limit.refund();

  const existingSession = await readSession(env.DB, request);
  if (existingSession) {
    const state = await loadRoomState(env.DB, existingSession, room.id, code);
    if (state) return json({ ...state, rejoined: true } satisfies JoinResponse);
  }

  const name = normalizeName(body.name);
  if (!name) return apiError(400, "invalid_name");

  const now = new Date().toISOString();
  const { session, insert: insertSession, cookie } = await prepareSession(env.DB, request, existingSession, now);
  const participantId = crypto.randomUUID();
  for (let attempt = 1; ; attempt++) {
    try {
      const [participant, link] = await insertParticipant(env.DB, { roomId: room.id, participantId, session, name, role: "member", now }, code);
      // 쓰기와 같은 트랜잭션에서 코드 교체와 같은 세션의 선행 입장을 판별한다.
      const results = await env.DB.batch<{ participant_id: string | null }>([
        participant,
        ...(insertSession ? [insertSession({ sql: "select 1 from participants where id = ?", bindings: [participantId] })] : []),
        link,
        env.DB.prepare(
          `select ps.participant_id from rooms r
             left join participant_sessions ps on ps.room_id = r.id and ps.session_id = ?
            where r.id = ? and r.code = ?`,
        ).bind(session.id, room.id, code),
      ]);
      if (!results[0]?.meta.changes) {
        const match = results.at(-1)?.results[0];
        if (!match) return apiError(404, "code_not_found");
        if (!match.participant_id) return apiError(409, "room_full");
        const state = await loadRoomState(env.DB, session, room.id, code);
        return state?.me.id === match.participant_id
          ? json({ ...state, rejoined: true } satisfies JoinResponse)
          : apiError(404, "code_not_found");
      }
      break;
    } catch (error) {
      if (attempt < CODE_ISSUE_ATTEMPTS && isPersonalCodeCollision(error)) continue;
      throw error;
    }
  }

  const state = await loadRoomState(env.DB, session, room.id);
  if (state?.me.id !== participantId) return apiError(404, "room_not_found");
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
    `select ps.room_id, p.id, p.name, p.role, p.color, p.color_revision, p.color_revision, p.joined_at
       from participant_sessions ps join participants p on p.id = ps.participant_id
      where ps.session_id = ? and p.removed_at is null
      order by p.joined_at desc`,
  )
    .bind(session.id)
    .all<ParticipantRow & { room_id: string; joined_at: string }>();
  return json({
    rooms: results.map((row) => ({ id: row.room_id, me: toParticipant(row), joinedAt: row.joined_at })),
  } satisfies MyRoomsResponse);
}

// 권한, 초대 코드(코드로 들어올 때), 참여자 목록을 같은 스냅샷에서 읽는다.
export async function loadRoomState(db: D1Database, session: Session, roomId: string, code?: string): Promise<RoomState | null> {
  const { results } = await db.prepare(
    `select r.code, r.created_at, ps.participant_id as me_id, p.id, p.name, p.role, p.color, p.color_revision,
            case when p.id = ps.participant_id then (${PHOTO_LIST_SQL}) end as photos,
            case when p.id = ps.participant_id then ${WINTER_2026_CAN_RETURN} end as winter_return_open
       from participant_sessions ps
       join rooms r on r.id = ps.room_id
       join participants p on p.room_id = r.id and p.removed_at is null
      where ps.session_id = ? and ps.room_id = ? and (? is null or r.code = ?)
      order by p.joined_at, p.id`,
  ).bind(roomId, session.id, roomId, code ?? null, code ?? null)
    .all<ParticipantRow & { code: string; created_at: string; me_id: string; photos: string | null; winter_return_open: number | null }>();
  const room = results[0];
  const me = results.find(({ id }) => id === room?.me_id);
  if (!room || !me) return null;
  return {
    room: { id: roomId, code: room.code, createdAt: room.created_at },
    me: toParticipant(me),
    participants: results.map(toParticipant),
    photos: JSON.parse(me.photos ?? "[]") as Photo[],
    ...(me.winter_return_open === 1 && { winter2026ReturnOpen: true }),
  };
}

// 참여자를 만들 때 개인 재입장 코드를 함께 발급한다. 원문은 이 브라우저 세션의 상자로만 남는다(worker/personal-code.ts).
async function insertParticipant(
  db: D1Database,
  p: { roomId: string; participantId: string; session: Session; name: string; role: ParticipantRole; now: string },
  inviteCode?: string,
): Promise<[D1PreparedStatement, D1PreparedStatement]> {
  const personalCode = issuePersonalCode();
  const box = await sealPersonalCode({ session: p.session, roomId: p.roomId, participantId: p.participantId }, personalCode);
  return [
    db
      .prepare(
        `insert into participants (id, room_id, name, role, joined_at, personal_code_hash)
         select ?, r.id, ?, ?, ${p.role === "owner" ? "r.created_at" : CURRENT_TIME}, ? from rooms r
          where r.id = ? and (? is null or (
            r.code = ?
            and not exists (select 1 from participant_sessions where room_id = r.id and session_id = ?)
            and (select count(*) from participants where room_id = r.id and removed_at is null) < ?
          ))`,
      )
      .bind(p.participantId, p.name, p.role, await personalCodeHash(personalCode), p.roomId,
        inviteCode ?? null, inviteCode ?? null, p.session.id, ROOM_PARTICIPANT_LIMIT),
    db
      .prepare(
        `insert into participant_sessions (session_id, room_id, participant_id, created_at, personal_code_box)
         select ?, room_id, id, ?, ? from participants where id = ?`,
      )
      .bind(p.session.id, p.now, box, p.participantId),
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

export function isRoomCodeCollision(error: unknown): boolean {
  return String(error).includes("rooms.code");
}

async function rateLimited(db: D1Database, rule: RateLimitRule, request: Request): Promise<Response | null> {
  const result = await consume(db, rule, clientIp(request));
  return result.allowed ? null : tooManyAttempts(result.retryAfterSeconds);
}

export function tooManyAttempts(retryAfterSeconds: number): Response {
  return apiError(429, "too_many_attempts", { retryAfterSeconds }, { "Retry-After": String(retryAfterSeconds) });
}

function toParticipant(row: ParticipantRow): Participant {
  return { id: row.id, name: row.name, role: row.role, color: row.color, colorRevision: row.color_revision };
}
