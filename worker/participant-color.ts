import { isHeroColor } from "../shared/hero-colors";
import type { RoomState } from "../shared/rooms";
import { apiError, json, readJsonBody } from "./http";
import { loadRoomState } from "./rooms";
import { readSession } from "./session";

// POST /api/rooms/:roomId/color {color} → 이 브라우저 세션이 그 방에서 잇는 참여자의 색만 바꾼다.
// 본문은 color 하나만 받는다(다른 참여자를 가리키는 값은 400). null은 고른 색을 지운다(기본 색으로). 방이 없거나 참여자가 아니면 다른 API처럼 404다.
export async function saveParticipantColor(request: Request, { DB: db }: Env, roomId: string): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  if (Object.keys(body).length !== 1 || !(body.color === null || isHeroColor(body.color))) return apiError(400, "invalid_color");
  const session = await readSession(db, request);
  if (!session) return apiError(404, "room_not_found");

  const result = await db.prepare(
    `update participants set color = ?
      where removed_at is null
        and id = (select participant_id from participant_sessions where session_id = ? and room_id = ?)`,
  ).bind(body.color, session.id, roomId).run();
  const state = result.meta.changes ? await loadRoomState(db, session, roomId) : null;
  if (!state) return apiError(404, "room_not_found");
  return json(state satisfies RoomState);
}
