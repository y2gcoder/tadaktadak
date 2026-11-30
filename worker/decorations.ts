// 트리 장식 API(#8). 방 접근과 소유자는 요청 본문이 아니라 서버가 확인한 세션 → 참여자 관계로 정한다.
import {
  DECORATIONS_PER_PARTICIPANT,
  isDecorationKind,
  readPosition,
  type Decoration,
  type DecorationKind,
  type DecorationResponse,
  type DecorationsResponse,
} from "../shared/decorations";
import { isRoomId } from "../shared/rooms";
import { apiError, isCrossOrigin, json, readJsonBody, sha256Hex } from "./http";
import { readSession } from "./session";

const DECORATIONS_PATH = /^\/api\/rooms\/([^/]+)\/decorations(?:\/([^/]+))?$/;

type DecorationRow = { id: string; participant_id: string; kind: DecorationKind; x: number; y: number; updated_at: string };

const SELECT_COLUMNS = "id, participant_id, kind, x, y, updated_at";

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
async function currentParticipantId(db: D1Database, request: Request, roomId: string): Promise<string | null> {
  const session = await readSession(db, request);
  if (!session) return null;
  const row = await db
    .prepare("select participant_id from participant_sessions where session_id = ? and room_id = ?")
    .bind(session.id, roomId)
    .first<{ participant_id: string }>();
  return row?.participant_id ?? null;
}

// GET → 방의 모든 장식. 열린 거실이 몇 초마다 다시 읽으므로 ETag가 같으면 본문 없이 304로 답한다.
async function listDecorations(request: Request, db: D1Database, roomId: string): Promise<Response> {
  if (!(await currentParticipantId(db, request, roomId))) return apiError(404, "room_not_found");
  const { results } = await db
    .prepare(`select ${SELECT_COLUMNS} from decorations where room_id = ? order by created_at, id`)
    .bind(roomId)
    .all<DecorationRow>();
  const body = { decorations: results.map(toDecoration) } satisfies DecorationsResponse;
  const etag = `"${(await sha256Hex(JSON.stringify(body))).slice(0, 32)}"`;
  if (request.headers.get("If-None-Match") === etag) {
    return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": "no-store" } });
  }
  return json(body, { headers: { ETag: etag } });
}

// POST {kind, x, y} → 내 장식을 하나 단다. 개수 확인과 추가를 한 문장으로 해서 동시에 눌러도 한도를 넘지 않는다.
async function addDecoration(request: Request, db: D1Database, roomId: string): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  const participantId = await currentParticipantId(db, request, roomId);
  if (!participantId) return apiError(404, "room_not_found");
  const position = readPosition(body);
  if (!isDecorationKind(body.kind) || !position) return apiError(400, "invalid_decoration");

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const result = await db
    .prepare(
      `insert into decorations (id, room_id, participant_id, kind, x, y, created_at, updated_at)
       select ?, ?, ?, ?, ?, ?, ?, ?
        where (select count(*) from decorations where room_id = ? and participant_id = ?) < ?`,
    )
    .bind(id, roomId, participantId, body.kind, position.x, position.y, now, now, roomId, participantId, DECORATIONS_PER_PARTICIPANT)
    .run();
  if (result.meta.changes === 0) return apiError(409, "decoration_limit");
  return json({ decoration: toDecoration({ id, participant_id: participantId, kind: body.kind, ...position, updated_at: now }) } satisfies DecorationResponse, {
    status: 201,
  });
}

// PATCH {x, y} → 내 장식만 옮긴다. 다른 사람 장식이면 403, 이 방에 없는 장식이면 404.
async function moveDecoration(request: Request, db: D1Database, roomId: string, decorationId: string): Promise<Response> {
  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  const participantId = await currentParticipantId(db, request, roomId);
  if (!participantId) return apiError(404, "room_not_found");
  const position = readPosition(body);
  if (!position) return apiError(400, "invalid_decoration");

  const row = await db
    .prepare(
      `update decorations set x = ?, y = ?, updated_at = ?
        where id = ? and room_id = ? and participant_id = ?
       returning ${SELECT_COLUMNS}`,
    )
    .bind(position.x, position.y, new Date().toISOString(), decorationId, roomId, participantId)
    .first<DecorationRow>();
  if (!row) return notMine(db, roomId, decorationId);
  return json({ decoration: toDecoration(row) } satisfies DecorationResponse);
}

// DELETE → 내 장식만 뗀다.
async function removeDecoration(request: Request, db: D1Database, roomId: string, decorationId: string): Promise<Response> {
  if (isCrossOrigin(request)) return apiError(403, "forbidden_origin");
  const participantId = await currentParticipantId(db, request, roomId);
  if (!participantId) return apiError(404, "room_not_found");

  const result = await db
    .prepare("delete from decorations where id = ? and room_id = ? and participant_id = ?")
    .bind(decorationId, roomId, participantId)
    .run();
  if (result.meta.changes === 0) return notMine(db, roomId, decorationId);
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

// 내 장식이 아니어서 바뀌지 않았을 때: 같은 방의 다른 사람 장식이면 403, 없거나 다른 방 장식이면 404.
async function notMine(db: D1Database, roomId: string, decorationId: string): Promise<Response> {
  const exists = await db
    .prepare("select 1 as one from decorations where id = ? and room_id = ?")
    .bind(decorationId, roomId)
    .first<{ one: number }>();
  return exists ? apiError(403, "not_owner") : apiError(404, "decoration_not_found");
}

function toDecoration(row: DecorationRow): Decoration {
  return { id: row.id, participantId: row.participant_id, kind: row.kind, x: row.x, y: row.y, updatedAt: row.updated_at };
}
