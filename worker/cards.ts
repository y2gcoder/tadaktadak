import { CARDS_OPEN_AT, normalizeCardBody, type SendCardResponse } from "../shared/cards.ts";
import { isRoomId } from "../shared/rooms.ts";
import { apiError, json, readJsonBody } from "./http.ts";
import { readSession } from "./session.ts";

// created_at과 마감 비교에 같은 D1 시각과 밀리초가 포함된 UTC 형식을 쓴다.
const CURRENT_TIME = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

export async function sendCard(request: Request, { DB: db }: Env, roomId: string): Promise<Response> {
  const input = await readJsonBody(request);
  if (input instanceof Response) return input;
  const session = await readSession(db, request);
  if (!session) return apiError(404, "room_not_found");

  const { cardId, recipientId } = input;
  if (typeof cardId !== "string" || !/^[0-9a-f]{32}$/.test(cardId)) return apiError(400, "invalid_request");
  if (typeof recipientId !== "string" || !isRoomId(recipientId)) return apiError(400, "invalid_request");
  const body = normalizeCardBody(input.body);
  if (!body) return apiError(400, "invalid_card_body");

  // 권한과 마감 판정을 INSERT 안에서 해 요청 도중 정각을 지나도 새 행을 쓸 수 없다.
  const inserted = await db.prepare(
    `insert into cards (id, room_id, sender_id, recipient_id, body, created_at)
     select ?, sender.room_id, sender.participant_id, recipient.id, ?, ${CURRENT_TIME}
       from participant_sessions sender
       join participants recipient on recipient.room_id = sender.room_id
      where sender.session_id = ? and sender.room_id = ?
        and recipient.id = ? and recipient.id <> sender.participant_id
        and ${CURRENT_TIME} < ?
     on conflict (id) do nothing
     returning id`,
  ).bind(cardId, body, session.id, roomId, recipientId, CARDS_OPEN_AT).first<SendCardResponse>();
  if (inserted) return json(inserted, { status: 201 });

  const result = await db.prepare(
    `select ${CURRENT_TIME} >= ? as closed,
            exists (select 1 from cards
                     where id = ? and room_id = sender.room_id and sender_id = sender.participant_id
                       and recipient_id = ? and body = ?) as sent,
            exists (select 1 from participants
                     where id = ? and room_id = sender.room_id and id <> sender.participant_id) as recipient
       from participant_sessions sender
      where sender.session_id = ? and sender.room_id = ?`,
  ).bind(CARDS_OPEN_AT, cardId, recipientId, body, recipientId, session.id, roomId)
    .first<{ closed: number; sent: number; recipient: number }>();
  if (!result) return apiError(404, "room_not_found");
  // 응답을 잃고 같은 요청을 다시 보내면, 마감 이후에도 이미 저장된 카드의 ID를 확인할 수 있다.
  if (result.sent) return json({ id: cardId } satisfies SendCardResponse);
  if (result.closed) return apiError(409, "cards_closed");
  if (!result.recipient) return apiError(404, "recipient_not_found");
  return apiError(409, "card_conflict");
}
