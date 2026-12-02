// 트리 장식 API(#8). 방 접근과 소유자는 요청 본문이 아니라 서버가 확인한 세션 → 참여자 관계로 정한다.
import {
  DECORATIONS_PER_PARTICIPANT,
  isDecorationId,
  isDecorationKind,
  isDecorationVersion,
  readPosition,
  type Decoration,
  type DecorationKind,
  type DecorationResponse,
  type DecorationsResponse,
} from "../shared/decorations";
import { isRoomId } from "../shared/rooms";
import { apiError, isCrossOrigin, json, readJsonBody } from "./http";
import { readSession } from "./session";

const DECORATIONS_PATH = /^\/api\/rooms\/([^/]+)\/decorations(?:\/([^/]+))?$/;

type DecorationRow = { id: string; participant_id: string; kind: DecorationKind; x: number; y: number; version: number; updated_at: string };
type DecorationListRow = { etag: string } & (DecorationRow | { id: null });
type DecorationAddRow = DecorationRow | { id: null; full: number };

const SELECT_COLUMNS = "id, participant_id, kind, x, y, version, updated_at";
const LINK_EXISTS = `exists (
  select 1 from participant_sessions where session_id = ? and room_id = ? and participant_id = ?
)`;
const ACTIVE_DECORATION = `exists (
  select 1 from participants where id = d.participant_id and removed_at is null
)`;
const ADD_MEMBER = `participant_sessions me
  join participants p on p.id = me.participant_id and p.room_id = me.room_id and p.removed_at is null`;
const HAS_SPACE = `not exists (
  select 1 from decorations where room_id = me.room_id and participant_id = me.participant_id
  limit 1 offset ${DECORATIONS_PER_PARTICIPANT - 1}
)`;

// /api/rooms/:roomId/decorations[/:decorationId] 요청이면 응답을, 아니면 null을 돌려준다(index.ts가 404로 처리).
export async function routeDecorations(request: Request, env: Env, pathname: string): Promise<Response | null> {
  const match = DECORATIONS_PATH.exec(pathname);
  if (!match) return null;
  const roomId = match[1]!;
  const decorationId = match[2];
  if (!isRoomId(roomId) || (decorationId !== undefined && !isRoomId(decorationId))) return null;

  const method = request.method;
  if (decorationId === undefined) {
    if (method === "GET") return listDecorations(request, env.DB, roomId);
    if (method === "POST") return addDecoration(request, env.DB, roomId);
    return null;
  }
  if (method === "PATCH") return moveDecoration(request, env.DB, roomId, decorationId);
  if (method === "DELETE") return removeDecoration(request, env.DB, roomId, decorationId);
  return null;
}

// 이 브라우저 세션이 방에서 어느 참여자인지. 참여자가 아니면 null이고, 방이 없을 때와 같은 404로 답한다.
async function currentParticipant(db: D1Database, request: Request, roomId: string) {
  const session = await readSession(db, request);
  if (!session) return null;
  const row = await db
    .prepare("select participant_id from participant_sessions where session_id = ? and room_id = ?")
    .bind(session.id, roomId)
    .first<{ participant_id: string }>();
  return row ? { sessionId: session.id, participantId: row.participant_id } : null;
}

// GET → 방의 모든 장식. 열린 거실이 몇 초마다 다시 읽으므로 ETag가 같으면 본문 없이 304로 답한다.
async function listDecorations(request: Request, db: D1Database, roomId: string): Promise<Response> {
  const session = await readSession(db, request);
  if (!session) return apiError(404, "room_not_found");
  const previousTag = request.headers.get("If-None-Match");
  // 같은 ETag에서는 인덱스로 찾을 방 ID를 NULL로 넘겨 장식 행을 읽지 않는다.
  const { results } = await db.prepare(
    `with room_view as (
       select r.id as room_id, '"decorations-v1-' || r.id || '-' || r.decoration_revision || '"' as etag
         from participant_sessions ps
         join participants p on p.id = ps.participant_id and p.room_id = ps.room_id and p.removed_at is null
         join rooms r on r.id = ps.room_id
        where ps.session_id = ? and ps.room_id = ?
     )
     select room_view.etag, d.id, d.participant_id, d.kind, d.x, d.y, d.version, d.updated_at
       from room_view
       left join decorations d on d.room_id = case when room_view.etag is not ? then room_view.room_id end
        and ${ACTIVE_DECORATION}
      order by d.created_at, d.id`,
  ).bind(session.id, roomId, previousTag).all<DecorationListRow>();
  const [first] = results;
  if (!first) return apiError(404, "room_not_found");
  const { etag } = first;
  if (previousTag === etag) {
    return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": "no-store" } });
  }
  const body = { decorations: results.filter((row) => row.id !== null).map(toDecoration) } satisfies DecorationsResponse;
  return json(body, { headers: { ETag: etag } });
}

// POST {id, kind, x, y} → 내 장식을 하나 단다. id는 화면이 만든 UUID라 응답을 잃고 같은 id로 다시 보내도 한 행만 생긴다.
async function addDecoration(request: Request, db: D1Database, roomId: string): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  const link = await currentParticipant(db, request, roomId);
  if (!link) return apiError(404, "room_not_found");
  const { sessionId, participantId } = link;
  const position = readPosition(body);
  if (!isDecorationId(body.id) || !isDecorationKind(body.kind) || !position) return apiError(400, "invalid_decoration");

  const now = new Date().toISOString();
  const [inserted, current] = await db.batch<DecorationAddRow>([
    db
      .prepare(
        `insert into decorations (id, room_id, participant_id, kind, x, y, created_at, updated_at)
         select ?, me.room_id, me.participant_id, ?, ?, ?, ?, ?
           from ${ADD_MEMBER}
          where me.session_id = ? and me.room_id = ? and me.participant_id = ? and ${HAS_SPACE}
         on conflict (id) do nothing`,
      )
      .bind(body.id, body.kind, position.x, position.y, now, now, sessionId, roomId, participantId),
    db.prepare(
      `select d.id, d.participant_id, d.kind, d.x, d.y, d.version, d.updated_at,
              case when d.id is null then not (${HAS_SPACE}) else 0 end as full
         from ${ADD_MEMBER}
         left join decorations d on d.id = ? and d.room_id = me.room_id and d.participant_id = me.participant_id
        where me.session_id = ? and me.room_id = ? and me.participant_id = ?`,
    ).bind(body.id, sessionId, roomId, participantId),
  ]);
  const row = current?.results[0];
  if (!row) return apiError(404, "room_not_found");
  if (row.id === null) return row.full ? apiError(409, "decoration_limit") : apiError(400, "invalid_decoration");
  return json({ decoration: toDecoration(row) } satisfies DecorationResponse, { status: inserted?.meta.changes ? 201 : 200 });
}

// PATCH {x, y, version} → 내 장식만 옮긴다. 다른 사람 장식이면 403, 이 방에 없는 장식이면 404.
// 저장된 version과 같을 때만 옮기고 version을 올린다. 다르면 그 사이 다른 곳에서 바뀐 것이라 409로 답한다.
async function moveDecoration(request: Request, db: D1Database, roomId: string, decorationId: string): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  const link = await currentParticipant(db, request, roomId);
  if (!link) return apiError(404, "room_not_found");
  const { sessionId, participantId } = link;
  const position = readPosition(body);
  if (!position || !isDecorationVersion(body.version)) return apiError(400, "invalid_decoration");

  const moved = await db
    .prepare(
      `update decorations set x = ?, y = ?, version = version + 1, updated_at = ?
        where id = ? and room_id = ? and participant_id = ? and version = ? and ${LINK_EXISTS}
       returning ${SELECT_COLUMNS}`,
    )
    .bind(position.x, position.y, new Date().toISOString(), decorationId, roomId, participantId, body.version, sessionId, roomId, participantId)
    .first<DecorationRow>();
  if (moved) return json({ decoration: toDecoration(moved) } satisfies DecorationResponse);
  return decorationFailure(db, roomId, decorationId, link);
}

// DELETE → 내 장식만 뗀다.
async function removeDecoration(request: Request, db: D1Database, roomId: string, decorationId: string): Promise<Response> {
  if (isCrossOrigin(request)) return apiError(403, "forbidden_origin");
  const link = await currentParticipant(db, request, roomId);
  if (!link) return apiError(404, "room_not_found");
  const { sessionId, participantId } = link;

  const result = await db
    .prepare(`delete from decorations where id = ? and room_id = ? and participant_id = ? and ${LINK_EXISTS}`)
    .bind(decorationId, roomId, participantId, sessionId, roomId, participantId)
    .run();
  if (result.meta.changes === 0) return decorationFailure(db, roomId, decorationId, link);
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

async function decorationFailure(
  db: D1Database, roomId: string, decorationId: string, { sessionId, participantId }: { sessionId: string; participantId: string },
): Promise<Response> {
  const row = await db.prepare(
    `select d.participant_id from participant_sessions ps
       left join decorations d on d.room_id = ps.room_id and d.id = ? and ${ACTIVE_DECORATION}
      where ps.session_id = ? and ps.room_id = ? and ps.participant_id = ?`,
  ).bind(decorationId, sessionId, roomId, participantId).first<{ participant_id: string | null }>();
  if (!row) return apiError(404, "room_not_found");
  if (!row.participant_id) return apiError(404, "decoration_not_found");
  return row.participant_id === participantId ? apiError(409, "decoration_conflict") : apiError(403, "not_owner");
}

function toDecoration(row: DecorationRow): Decoration {
  return { id: row.id, participantId: row.participant_id, kind: row.kind, x: row.x, y: row.y, version: row.version, updatedAt: row.updated_at };
}
