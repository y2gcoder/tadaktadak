import { formatPersonalCode, issuePersonalCode, normalizePersonalCode } from "../shared/personal-code";
import { type JoinResponse, type PersonalCodeResponse } from "../shared/rooms";
import { apiError, clientIp, json, readJsonBody } from "./http";
import { isPersonalCodeCollision, openPersonalCode, personalCodeHash, sealPersonalCode } from "./personal-code";
import { consume, REENTER_RULE } from "./rate-limit";
import { loadRoomState, tooManyAttempts } from "./rooms";
import { prepareSession, readSession, type Session } from "./session";

// POST /api/rooms/reenter {personalCode} → 개인 코드 하나로 참여자와 방을 찾아 이 브라우저 세션을 그 참여자에 잇는다.
// - 빈 브라우저(세션이 없거나 그 방 연결이 없는 세션): 새로 잇는다. 이 브라우저의 다른 방 연결은 그대로다.
// - 이미 같은 참여자로 이어진 브라우저: 그대로 들어간다.
// - 그 방에 이미 다른 참여자로 이어진 브라우저: 아무것도 바꾸지 않고 409 personal_code_conflict(자기 멤버십과 방장 권한을 지킨다).
// 방 입장 코드로는 기존 참여자가 될 수 없다(그건 /api/rooms/join의 새 참여자 입장뿐이다).
export async function reenterRoom(request: Request, env: Env): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  // 형식이 틀린 값(숫자 8자리 방 입장 코드 포함)은 어떤 참여자와도 맞지 않으므로 DB를 보지 않고 거절한다(시도 횟수에 넣지 않는다).
  const personalCode = normalizePersonalCode(body.personalCode);
  if (!personalCode) return apiError(400, "invalid_personal_code");

  const limit = await consume(env.DB, REENTER_RULE, clientIp(request));
  if (!limit.allowed) return tooManyAttempts(limit.retryAfterSeconds);
  const hash = await personalCodeHash(personalCode);
  const participant = await findByPersonalCode(env.DB, hash);
  if (!participant) return apiError(404, "personal_code_not_found");
  await limit.refund();
  const roomId = participant.room_id;

  const now = new Date().toISOString();
  const existing = await readSession(env.DB, request);
  const { session, insert: insertSession, cookie } = await prepareSession(env.DB, request, existing, now);
  const box = await sealPersonalCode({ session, roomId, participantId: participant.id }, personalCode);
  const activeParticipant = "from participants where id = ? and personal_code_hash = ? and removed_at is null";
  // 빈 자리면 잇고, 같은 참여자면 다시 보기용 상자만 새로 쓰고, 다른 참여자면 건드리지 않는다(where 절). 한 문장이라 동시 요청에도 안전하다.
  const results = await env.DB.batch([
    ...(insertSession ? [insertSession({ sql: `select 1 ${activeParticipant}`, bindings: [participant.id, hash] })] : []),
    env.DB.prepare(
      `insert into participant_sessions (session_id, room_id, participant_id, created_at, personal_code_box)
       select ?, room_id, id, ?, ? ${activeParticipant}
       on conflict (session_id, room_id) do update set personal_code_box = excluded.personal_code_box
        where participant_sessions.participant_id = excluded.participant_id`,
    ).bind(session.id, now, box, participant.id, hash),
  ]);

  if (!results.at(-1)?.meta.changes) {
    return (await findByPersonalCode(env.DB, hash))
      ? apiError(409, "personal_code_conflict")
      : apiError(404, "personal_code_not_found");
  }
  const state = await loadRoomState(env.DB, session, roomId);
  if (state?.me.id !== participant.id) return apiError(404, "personal_code_not_found");
  return json({ ...state, rejoined: true } satisfies JoinResponse, { headers: cookie ? { "Set-Cookie": cookie } : undefined });
}

// GET /api/rooms/:roomId/personal-code → 이 브라우저 세션이 그 방의 참여자일 때만, 그 세션의 상자를 풀어 개인 코드를 준다.
// 권한이 없을 때는 방 조회와 같은 404로 답한다.
export async function getPersonalCode(request: Request, env: Env, roomId: string): Promise<Response> {
  const session = await readSession(env.DB, request);
  if (!session) return apiError(404, "room_not_found");

  // 0002 마이그레이션 전에 들어온 참여자는 코드가 없다. 처음 볼 때 한 번 발급하고, 동시에 두 요청이 와도 먼저 쓴 쪽만 남는다.
  for (let attempt = 0; attempt < 3; attempt++) {
    const link = await readLink(env.DB, session, roomId);
    if (!link) return apiError(404, "room_not_found");
    const owner = { session, roomId, participantId: link.participant_id };

    if (link.personal_code_box && link.personal_code_hash) {
      const code = await openPersonalCode(owner, link.personal_code_box);
      if (code && (await personalCodeHash(code)) === link.personal_code_hash) {
        if (!(await readLink(env.DB, session, roomId, link.participant_id))) return apiError(404, "room_not_found");
        return json({ personalCode: formatPersonalCode(code) } satisfies PersonalCodeResponse);
      }
    }
    // 코드가 이미 있는데 이 세션의 상자로 풀리지 않으면 이 브라우저는 코드를 모른다. 새로 발급하면 원래 브라우저의 코드가 무효가 되므로 하지 않는다.
    if (link.personal_code_hash) break;

    const code = issuePersonalCode();
    const hash = await personalCodeHash(code);
    try {
      await env.DB.batch([
        env.DB.prepare(`update participants set personal_code_hash = ?
          where id = ? and room_id = ? and personal_code_hash is null and removed_at is null`).bind(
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
    } catch (error) {
      if (!isPersonalCodeCollision(error)) throw error;
    }
  }
  return apiError(409, "personal_code_unavailable");
}

function findByPersonalCode(db: D1Database, hash: string): Promise<{ id: string; room_id: string } | null> {
  return db.prepare("select id, room_id from participants where personal_code_hash = ? and removed_at is null")
    .bind(hash).first<{ id: string; room_id: string }>();
}

type LinkRow = { participant_id: string; personal_code_box: string | null; personal_code_hash: string | null };

function readLink(db: D1Database, session: Session, roomId: string, participantId?: string): Promise<LinkRow | null> {
  return db
    .prepare(
      `select ps.participant_id, ps.personal_code_box, p.personal_code_hash
         from participant_sessions ps join participants p on p.id = ps.participant_id
        where ps.session_id = ? and ps.room_id = ? and p.removed_at is null and (? is null or p.id = ?)`,
    )
    .bind(session.id, roomId, participantId ?? null, participantId ?? null)
    .first<LinkRow>();
}
