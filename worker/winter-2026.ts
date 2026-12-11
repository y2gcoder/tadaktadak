import { CARDS_OPEN_AT } from "../shared/cards";
import { CURRENT_TIME } from "./db-time";
import { apiError, readJsonBody } from "./http";
import { readSession } from "./session";

const ROOM_START = "2026-11-30T15:00:00.000Z";
const RETURN_END = "2026-12-27T15:00:00.000Z";

export const WINTER_2026_CAN_RETURN = `r.created_at >= '${ROOM_START}' and r.created_at < '${CARDS_OPEN_AT}'
  and p.joined_at < '${CARDS_OPEN_AT}'
  and ${CURRENT_TIME} >= '${CARDS_OPEN_AT}' and ${CURRENT_TIME} < '${RETURN_END}'`;

export async function recordWinter2026Return(request: Request, { DB: db }: Env, roomId: string): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  if (Object.keys(body).length !== 0) return apiError(400, "invalid_request");
  const session = await readSession(db, request);
  if (!session) return apiError(404, "room_not_found");

  const [membership] = await db.batch([
    db.prepare(
      `select 1 from participant_sessions ps
        join participants p on p.id = ps.participant_id and p.room_id = ps.room_id and p.removed_at is null
       where ps.session_id = ? and ps.room_id = ?`,
    ).bind(session.id, roomId),
    db.prepare(
      `update participants set winter_2026_returned = 1
        where winter_2026_returned = 0 and removed_at is null
          and id = (
            select ps.participant_id from participant_sessions ps
              join participants p on p.id = ps.participant_id and p.room_id = ps.room_id
              join rooms r on r.id = ps.room_id
             where ps.session_id = ? and ps.room_id = ? and ${WINTER_2026_CAN_RETURN}
          )`,
    ).bind(session.id, roomId),
  ]);
  if (!membership?.results.length) return apiError(404, "room_not_found");
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
