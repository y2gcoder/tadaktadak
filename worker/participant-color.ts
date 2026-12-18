import { isHeroColor } from "../shared/hero-colors";
import type { ColorResponse } from "../shared/rooms";
import { apiError, json, readJsonBody } from "./http";
import { readSession } from "./session";

// POST /api/rooms/:roomId/color {color} → 이 브라우저 세션이 그 방에서 잇는 참여자의 색만 바꾼다.
// 응답은 저장한 색과 그 저장의 순번뿐이다. 본문은 color 하나만 받는다(다른 참여자를 가리키는 값은 400). null은 고른 색을 지운다(기본 색으로). 방이 없거나 참여자가 아니면 다른 API처럼 404다.
export async function saveParticipantColor(request: Request, { DB: db }: Env, roomId: string): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  if (Object.keys(body).length !== 1 || !(body.color === null || isHeroColor(body.color))) return apiError(400, "invalid_color");
  const session = await readSession(db, request);
  if (!session) return apiError(404, "room_not_found");

  // 순번은 같은 문장에서 올리고 읽는다(다른 기기의 저장과 섞이지 않게).
  const saved = await db.prepare(
    `update participants set color = ?, color_revision = color_revision + 1
      where removed_at is null
        and id = (select participant_id from participant_sessions where session_id = ? and room_id = ?)
      returning color, color_revision`,
  ).bind(body.color, session.id, roomId).first<{ color: ColorResponse["color"]; color_revision: number }>();
  if (!saved) return apiError(404, "room_not_found");
  return json({ color: saved.color, colorRevision: saved.color_revision } satisfies ColorResponse);
}
