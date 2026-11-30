import { formatPersonalCode, issuePersonalCode, normalizePersonalCode } from "../shared/personal-code";
import { isRoomCode, type JoinResponse, type PersonalCodeResponse } from "../shared/rooms";
import { apiError, clientIp, json, readJsonBody } from "./http";
import { openPersonalCode, personalCodeHash, sealPersonalCode } from "./personal-code";
import { consume, JOIN_RULE, REENTER_RULE } from "./rate-limit";
import { loadRoomState, tooManyAttempts } from "./rooms";
import { prepareSession, readSession, type Session } from "./session";

// POST /api/rooms/reenter {roomCode, personalCode} → 두 코드가 같은 방의 한 참여자를 가리키면 이 브라우저 세션을 그 참여자에 잇는다.
// 방 입장 코드만으로는 기존 참여자가 될 수 없다(그건 /api/rooms/join의 새 참여자 입장뿐이다).
export async function reenterRoom(request: Request, env: Env): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  // 형식이 틀린 값은 어떤 방·참여자와도 맞지 않으므로 DB를 보지 않고 거절한다(시도 횟수에 넣지 않는다).
  if (!isRoomCode(body.roomCode)) return apiError(400, "invalid_code");
  const personalCode = normalizePersonalCode(body.personalCode);
  if (!personalCode) return apiError(400, "invalid_personal_code");

  const ip = clientIp(request);
  const roomLimit = await consume(env.DB, JOIN_RULE, ip);
  if (!roomLimit.allowed) return tooManyAttempts(roomLimit.retryAfterSeconds);
  const room = await env.DB.prepare("select id from rooms where code = ?").bind(body.roomCode).first<{ id: string }>();
  if (!room) return apiError(404, "code_not_found");
  await roomLimit.refund();

  const codeLimit = await consume(env.DB, REENTER_RULE, ip);
  if (!codeLimit.allowed) return tooManyAttempts(codeLimit.retryAfterSeconds);
  const participant = await env.DB.prepare("select id from participants where room_id = ? and personal_code_hash = ?")
    .bind(room.id, await personalCodeHash(room.id, personalCode))
    .first<{ id: string }>();
  if (!participant) return apiError(404, "personal_code_not_found");
  await codeLimit.refund();

  const now = new Date().toISOString();
  const existing = await readSession(env.DB, request);
  const { session, insert: insertSession, cookie } = await prepareSession(env.DB, request, existing, now);
  const box = await sealPersonalCode({ session, roomId: room.id, participantId: participant.id }, personalCode);
  // 이 브라우저가 이미 이 방에 다른 참여자로 들어와 있었다면(새 기기에서 실수로 새로 입장한 경우) 개인 코드의 참여자로 바꿔 잇는다.
  // 원래 브라우저의 세션은 그대로 남아 두 브라우저가 같은 참여자가 된다.
  await env.DB.batch([
    ...(insertSession ? [insertSession] : []),
    env.DB.prepare(
      `insert into participant_sessions (session_id, room_id, participant_id, created_at, personal_code_box) values (?, ?, ?, ?, ?)
       on conflict (session_id, room_id) do update
         set participant_id = excluded.participant_id, personal_code_box = excluded.personal_code_box, created_at = excluded.created_at`,
    ).bind(session.id, room.id, participant.id, now, box),
  ]);

  const state = await loadRoomState(env.DB, session, room.id);
  if (!state) throw new Error("재입장 직후 방 상태를 읽지 못했습니다");
  return json({ ...state, rejoined: true } satisfies JoinResponse, { headers: cookie ? { "Set-Cookie": cookie } : undefined });
}

// GET /api/rooms/:roomId/personal-code → 이 브라우저 세션이 그 방의 참여자일 때만, 그 세션의 상자를 풀어 개인 코드를 준다.
// 권한이 없을 때는 방 조회와 같은 404로 답한다.
export async function getPersonalCode(request: Request, env: Env, roomId: string): Promise<Response> {
  const session = await readSession(env.DB, request);
  if (!session) return apiError(404, "room_not_found");

  // 0002 마이그레이션 전에 들어온 참여자는 코드가 없다. 처음 볼 때 한 번 발급하고, 동시에 두 요청이 와도 먼저 쓴 쪽만 남는다.
  for (let attempt = 0; attempt < 2; attempt++) {
    const link = await readLink(env.DB, session, roomId);
    if (!link) return apiError(404, "room_not_found");
    const owner = { session, roomId, participantId: link.participant_id };

    if (link.personal_code_box && link.personal_code_hash) {
      const code = await openPersonalCode(owner, link.personal_code_box);
      if (code && (await personalCodeHash(roomId, code)) === link.personal_code_hash) {
        return json({ personalCode: formatPersonalCode(code) } satisfies PersonalCodeResponse);
      }
    }
    // 코드가 이미 있는데 이 세션의 상자로 풀리지 않으면 이 브라우저는 코드를 모른다. 새로 발급하면 원래 브라우저의 코드가 무효가 되므로 하지 않는다.
    if (link.personal_code_hash) break;

    const code = issuePersonalCode();
    const hash = await personalCodeHash(roomId, code);
    await env.DB.batch([
      env.DB.prepare("update participants set personal_code_hash = ? where id = ? and room_id = ? and personal_code_hash is null").bind(
        hash,
        link.participant_id,
        roomId,
      ),
      env.DB.prepare(
        `update participant_sessions set personal_code_box = ?
          where session_id = ? and room_id = ? and participant_id = ?
            and exists (select 1 from participants where id = ? and personal_code_hash = ?)`,
      ).bind(await sealPersonalCode(owner, code), session.id, roomId, link.participant_id, link.participant_id, hash),
    ]);
  }
  return apiError(409, "personal_code_unavailable");
}

type LinkRow = { participant_id: string; personal_code_box: string | null; personal_code_hash: string | null };

function readLink(db: D1Database, session: Session, roomId: string): Promise<LinkRow | null> {
  return db
    .prepare(
      `select ps.participant_id, ps.personal_code_box, p.personal_code_hash
         from participant_sessions ps join participants p on p.id = ps.participant_id
        where ps.session_id = ? and ps.room_id = ?`,
    )
    .bind(session.id, roomId)
    .first<LinkRow>();
}
