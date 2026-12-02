// 트리 아래 방 전체 선물(#25). 방 접근과 보낸 사람은 요청 본문이 아니라 서버가 확인한 세션 → 참여자 관계로 정한다.
// 공개 판정은 카드와 같은 공개 시각(GIFTS_OPEN_AT = CARDS_OPEN_AT)과 D1의 현재 시각으로 한다. 브라우저 시각은 쓰지 않는다.
import {
  GIFTS_OPEN_AT,
  GIFTS_PER_PARTICIPANT,
  isGiftId,
  isGiftItem,
  normalizeGiftBody,
  normalizeOptionalGiftBody,
  type GiftItem,
  type GiftsResponse,
  type LeaveGiftResponse,
} from "../shared/gifts.ts";
import { isRoomId } from "../shared/rooms.ts";
import { apiError, json, readJsonBody } from "./http.ts";
import { readSession } from "./session.ts";

const GIFTS_PATH = /^\/api\/rooms\/([^/]+)\/gifts(\/items)?$/;
const CURRENT_TIME = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const GIFT_MEMBER = `participant_sessions me
  join participants p on p.id = me.participant_id and p.room_id = me.room_id and p.removed_at is null`;
const HAS_SPACE = `not exists (
  select 1 from gifts where room_id = me.room_id and sender_id = me.participant_id
  limit 1 offset ${GIFTS_PER_PARTICIPANT - 1}
)`;
// 기존 body CHECK를 유지한다. 정규화한 글에는 공백 한 칸만 남을 수 없다.
const NO_MESSAGE = " ";

export async function routeGifts(request: Request, env: Env, pathname: string): Promise<Response | null> {
  const [, roomId, itemPath] = GIFTS_PATH.exec(pathname) ?? [];
  if (!roomId || !isRoomId(roomId)) return null;
  if (request.method === "GET" && !itemPath) return listGifts(request, env.DB, roomId);
  // 열린 구형 브라우저의 글 전송은 이전 경로에서 받는다. 구형 Worker에서 아이템 전송은 404다.
  if (request.method === "POST") return leaveGift(request, env.DB, roomId, Boolean(itemPath));
  return null;
}

type GiftRow = {
  etag: string;
  open: number;
  id: string | null;
  item: GiftItem | null;
  body: string | null;
  sender_id: string | null;
  sender_name: string | null;
};

// GET → 방의 선물. 요청한 세션이 이 방의 (내보내지 않은) 참여자일 때만 행이 생긴다. 내보낸 참여자가 남긴 선물은 상자째 빠진다.
// 공개 전에는 SQL에서도 아이템·글·보낸 사람을 읽지 않는다(case when). ETag가 같으면 304로 답한다.
async function listGifts(request: Request, db: D1Database, roomId: string): Promise<Response> {
  const session = await readSession(db, request);
  if (!session) return apiError(404, "room_not_found");
  const previousTag = request.headers.get("If-None-Match");
  // 자정을 지나는 조회도 공개 여부를 한 번만 정해 ETag와 모든 행에 같이 쓴다.
  const { results } = await db.prepare(
    `with membership as materialized (
       select r.id as room_id, r.gift_revision, ${CURRENT_TIME} >= ? as open
         from participant_sessions me
         join participants me_p on me_p.id = me.participant_id and me_p.room_id = me.room_id and me_p.removed_at is null
         join rooms r on r.id = me.room_id
        where me.session_id = ? and me.room_id = ?
     ), room_view as (
       select room_id, open, '"gifts-v1-' || room_id || '-' || gift_revision || '-' || open || '"' as etag
         from membership
     )
     select room_view.etag, room_view.open, g.id,
            case when room_view.open then g.item end as item,
            case when room_view.open then g.body end as body,
            case when room_view.open then sender.id end as sender_id,
            case when room_view.open then sender.name end as sender_name
       from room_view
       left join gifts g on g.room_id = case when room_view.etag is not ? then room_view.room_id end
        and exists (select 1 from participants where id = g.sender_id and room_id = g.room_id and removed_at is null)
       left join participants sender on sender.id = case when room_view.open then g.sender_id end and sender.room_id = g.room_id
      order by g.created_at, g.id`,
  ).bind(GIFTS_OPEN_AT, session.id, roomId, previousTag).all<GiftRow>();
  const [first] = results;
  if (!first) return apiError(404, "room_not_found");
  const { etag } = first;
  if (previousTag === etag) {
    return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": "no-store" } });
  }
  const rows = results.filter((row) => row.id !== null);
  const body: GiftsResponse = first.open
    ? {
        open: true,
        opensAt: GIFTS_OPEN_AT,
        gifts: rows.map((row) => ({
          id: row.id!,
          from: { id: row.sender_id!, name: row.sender_name! },
          body: row.item && row.body === NO_MESSAGE ? "" : row.body!,
          ...(row.item && { item: row.item }),
        })),
      }
    : { open: false, opensAt: GIFTS_OPEN_AT, gifts: rows.map((row) => ({ id: row.id! })) };
  return json(body, { headers: { ETag: etag } });
}

// 이 세션의 참여자가 선물을 하나 남긴다. 작성 마감은 없다.
// 권한 확인을 INSERT 안에서 해 쓰는 도중 내보내져도(연결이 지워져) 행이 생기지 않는다.
async function leaveGift(request: Request, db: D1Database, roomId: string, withItem: boolean): Promise<Response> {
  const input = await readJsonBody(request);
  if (input instanceof Response) return input;
  const session = await readSession(db, request);
  if (!session) return apiError(404, "room_not_found");
  if (!isGiftId(input.giftId)) return apiError(400, "invalid_request");
  const item = withItem ? input.item : null;
  if (withItem && !isGiftItem(item)) return apiError(400, "invalid_gift_item");
  const message = withItem ? normalizeOptionalGiftBody(input.body) : normalizeGiftBody(input.body);
  if (message === null) return apiError(400, "invalid_gift_body");
  const body = message || NO_MESSAGE;

  const [inserted, current] = await db.batch<{ outcome: "sent" | "conflict" | "full" }>([
    db.prepare(
      `insert into gifts (id, room_id, sender_id, body, created_at, item)
       select ?, me.room_id, me.participant_id, ?, ${CURRENT_TIME}, ?
         from ${GIFT_MEMBER}
        where me.session_id = ? and me.room_id = ? and ${HAS_SPACE}
       on conflict (id) do nothing`,
    ).bind(input.giftId, body, item, session.id, roomId),
    db.prepare(
      `select case
                when g.id is not null then case when g.body = ? and g.item is ? then 'sent' else 'conflict' end
                when ${HAS_SPACE} then 'conflict'
                else 'full'
              end as outcome
         from ${GIFT_MEMBER}
         left join gifts g on g.id = ? and g.room_id = me.room_id and g.sender_id = me.participant_id
        where me.session_id = ? and me.room_id = ?`,
    ).bind(body, item, input.giftId, session.id, roomId),
  ]);
  const result = current?.results[0];
  if (!result) return apiError(404, "room_not_found");
  // 응답을 잃고 같은 요청을 다시 보내면 이미 남긴 선물의 ID를 확인해 준다.
  if (result.outcome === "sent") {
    return json({ id: input.giftId } satisfies LeaveGiftResponse, { status: inserted?.meta.changes ? 201 : 200 });
  }
  return apiError(409, result.outcome === "full" ? "gift_limit" : "gift_conflict");
}
