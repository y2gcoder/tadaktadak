import { isRoomCode, isRoomId } from "../shared/rooms";
import { CURRENT_TIME } from "./db-time";
import { apiError, isCrossOrigin, json, readJsonBody } from "./http";
import { CODE_ISSUE_ATTEMPTS, isRoomCodeCollision, issueRoomCode, loadRoomState } from "./rooms";
import { readSession } from "./session";

const MANAGEMENT_PATH = /^\/api\/rooms\/([^/]+)\/(invite-code|participants\/([^/]+))$/;
// 쓰는 문장 안에서도 방장인지 확인한다. 요청 본문의 참여자 ID는 관리 대상에만 쓴다.
const OWNER_EXISTS = `exists (
  select 1 from participant_sessions ps join participants p on p.id = ps.participant_id
   where ps.session_id = ? and ps.room_id = ? and p.role = 'owner' and p.removed_at is null
)`;

export async function routeRoomManagement(request: Request, { DB: db }: Env, pathname: string): Promise<Response | null> {
  const match = MANAGEMENT_PATH.exec(pathname);
  if (!match) return null;
  const [, roomId, action, participantId] = match;
  if (!roomId || !isRoomId(roomId)) return null;
  const rotate = action === "invite-code" && request.method === "POST";
  const remove = participantId && isRoomId(participantId) && request.method === "DELETE";
  if (!rotate && !remove) return null;
  if (isCrossOrigin(request)) return apiError(403, "forbidden_origin");
  const session = await readSession(db, request);
  if (!session) return apiError(404, "room_not_found");

  let changed: boolean;
  if (rotate) {
    const body = await readJsonBody(request);
    if (body instanceof Response) return body;
    if (!isRoomCode(body.code)) return apiError(400, "invalid_code");
    changed = await rotateCode(db, roomId, session.id, body.code);
  } else {
    const result = await db.prepare(
      `update participants set removed_at = ${CURRENT_TIME}
        where id = ? and room_id = ? and role = 'member' and removed_at is null and ${OWNER_EXISTS}`,
    ).bind(participantId, roomId, session.id, roomId).run();
    changed = result.meta.changes > 0;
  }

  const state = await loadRoomState(db, session, roomId);
  if (!state) return apiError(404, "room_not_found");
  if (state.me.role !== "owner") return apiError(403, "not_owner");
  if (changed) return json(state);
  if (rotate) return apiError(409, "room_code_changed");
  if (participantId === state.me.id) return apiError(400, "invalid_request");
  return apiError(404, "participant_not_found");
}

async function rotateCode(db: D1Database, roomId: string, sessionId: string, previous: string): Promise<boolean> {
  for (let attempt = 0; attempt < CODE_ISSUE_ATTEMPTS; attempt++) {
    const code = issueRoomCode();
    if (code === previous) continue;
    try {
      const result = await db.prepare(
        `update rooms set code = ? where id = ? and code = ? and ${OWNER_EXISTS}`,
      ).bind(code, roomId, previous, sessionId, roomId).run();
      return result.meta.changes > 0;
    } catch (error) {
      if (!isRoomCodeCollision(error)) throw error;
    }
  }
  throw new Error("새 입장 코드를 발급하지 못했습니다");
}
