import {
  CARDS_OPEN_AT,
  isCardId,
  normalizeCardBody,
  type CardInboxResponse,
  type ReceivedCard,
  type SendCardResponse,
} from "../shared/cards.ts";
import { isRoomId } from "../shared/rooms.ts";
import { apiError, json, readJsonBody } from "./http.ts";
import { readSession } from "./session.ts";

// created_at, 전송 마감, 열람 시작 판정에 같은 D1 시각과 밀리초가 포함된 UTC 형식을 쓴다. 브라우저 시각은 쓰지 않는다.
const CURRENT_TIME = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

// 요청한 세션의 참여자(me)가 받은 카드. 수신자 확인은 이 조인 조건(c.recipient_id = me.participant_id)이 하므로
// 발신자, 같은 방의 다른 참여자, 다른 방 세션에는 행이 생기지 않는다. 공개 시각 전에도 카드 행을 붙이지 않는다.
// 내보낸 수신자는 요청 권한을 잃고, 내보낸 발신자의 카드는 목록과 단건 조회에서 함께 빠진다.
// cardCondition은 카드 행에 붙는 조건이다(한 장 열기의 c.id = ?). 바인딩 순서는 cardCondition, 공개 시각, 세션, 방이다.
function receivedCards(cardCondition = ""): string {
  return `
  from participant_sessions me
  join participants me_p on me_p.id = me.participant_id and me_p.room_id = me.room_id and me_p.removed_at is null
  left join cards c
    on c.room_id = me.room_id and c.recipient_id = me.participant_id ${cardCondition} and ${CURRENT_TIME} >= ?
   and exists (select 1 from participants where id = c.sender_id and room_id = c.room_id and removed_at is null)
  left join participants sender on sender.id = c.sender_id and sender.room_id = c.room_id
 where me.session_id = ? and me.room_id = ?`;
}

type ReceivedRow = { open: number; id: string | null; sender_id: string | null; sender_name: string | null };

// GET /api/rooms/:roomId/cards → 공개 시각 전에는 잠김 상태만, 그 뒤에는 이 세션의 참여자가 받은 카드 목록(본문 없음)을 준다.
export async function listReceivedCards(request: Request, { DB: db }: Env, roomId: string): Promise<Response> {
  const session = await readSession(db, request);
  if (!session) return apiError(404, "room_not_found");
  const { results } = await db.prepare(
    `select ${CURRENT_TIME} >= ? as open, c.id, sender.id as sender_id, sender.name as sender_name
     ${receivedCards()}
     order by c.created_at, c.id`,
  ).bind(CARDS_OPEN_AT, CARDS_OPEN_AT, session.id, roomId).all<ReceivedRow>();
  const [first] = results;
  if (!first) return apiError(404, "room_not_found");
  if (!first.open) return json({ open: false, opensAt: CARDS_OPEN_AT } satisfies CardInboxResponse);
  return json({
    open: true,
    opensAt: CARDS_OPEN_AT,
    cards: results.filter((row) => row.id !== null).map(toSummary),
  } satisfies CardInboxResponse);
}

// GET /api/rooms/:roomId/cards/:cardId → 공개 시각부터, 받는 사람에게만 카드 한 장의 본문을 준다.
// 공개 전에는 어떤 카드 ID든 같은 409로 답해 카드가 있는지 알려 주지 않는다. 남의 카드와 없는 카드는 같은 404다.
export async function readReceivedCard(request: Request, { DB: db }: Env, roomId: string, cardId: string): Promise<Response> {
  const session = await readSession(db, request);
  if (!session) return apiError(404, "room_not_found");
  const row = await db.prepare(
    `select ${CURRENT_TIME} >= ? as open, c.id, c.body, sender.id as sender_id, sender.name as sender_name
     ${receivedCards("and c.id = ?")}`,
  ).bind(CARDS_OPEN_AT, cardId, CARDS_OPEN_AT, session.id, roomId).first<ReceivedRow & { body: string | null }>();
  if (!row) return apiError(404, "room_not_found");
  if (!row.open) return apiError(409, "cards_locked");
  if (row.id === null || row.body === null) return apiError(404, "card_not_found");
  return json({ ...toSummary(row), body: row.body } satisfies ReceivedCard);
}

function toSummary(row: ReceivedRow) {
  return { id: row.id!, from: { id: row.sender_id!, name: row.sender_name! } };
}

export async function sendCard(request: Request, { DB: db }: Env, roomId: string): Promise<Response> {
  const input = await readJsonBody(request);
  if (input instanceof Response) return input;
  const session = await readSession(db, request);
  if (!session) return apiError(404, "room_not_found");

  const { cardId, recipientId } = input;
  if (!isCardId(cardId)) return apiError(400, "invalid_request");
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
        and recipient.id = ? and recipient.id <> sender.participant_id and recipient.removed_at is null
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
                     where id = ? and room_id = sender.room_id and id <> sender.participant_id and removed_at is null) as recipient
       from participant_sessions sender
      where sender.session_id = ? and sender.room_id = ?`,
  ).bind(CARDS_OPEN_AT, cardId, recipientId, body, recipientId, session.id, roomId)
    .first<{ closed: number; sent: number; recipient: number }>();
  if (!result) return apiError(404, "room_not_found");
  // 응답을 잃고 같은 요청을 다시 보내면, 마감 이후에도 이미 저장된 카드의 ID를 확인할 수 있다.
  if (result.sent && result.recipient) return json({ id: cardId } satisfies SendCardResponse);
  if (result.closed) return apiError(409, "cards_closed");
  if (!result.recipient) return apiError(404, "recipient_not_found");
  return apiError(409, "card_conflict");
}
