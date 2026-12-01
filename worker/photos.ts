import { isPixelPhoto, PHOTO_BYTES, PHOTO_LIMIT, PHOTO_TYPE, type PhotoList } from "../shared/photos.ts";
import { isRoomId } from "../shared/rooms.ts";
import { apiError, isCrossOrigin, json } from "./http.ts";
import { readSession } from "./session.ts";

const PHOTO_PATH = /^\/api\/rooms\/([^/]+)\/photos\/([^/]+)$/;

// Only IDs and authors go in the existing room poll. The partial index never walks retired IDs.
export const PHOTO_LIST_SQL = `select json_group_array(json_object('id', id, 'authorId', author_id))
  from (select id, author_id from photos where room_id = ? and pixels is not null order by sequence desc)`;

const MEMBERSHIP = `select ps.room_id, ps.participant_id, p.role
  from participant_sessions ps
  join participants p on p.id = ps.participant_id and p.room_id = ps.room_id and p.removed_at is null
  where ps.session_id = ? and ps.room_id = ?`;

export async function routePhotos(request: Request, { DB: db }: Env, pathname: string): Promise<Response | null> {
  const [, roomId, id] = PHOTO_PATH.exec(pathname) ?? [];
  if (!roomId || !id || !isRoomId(roomId) || !isRoomId(id)) return null;
  if (!["GET", "PUT", "DELETE"].includes(request.method)) return null;
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (isCrossOrigin(request) || fetchSite === "same-site" || fetchSite === "cross-site") {
    return apiError(403, "forbidden_origin");
  }
  const session = await readSession(db, request);
  if (!session) return apiError(404, "room_not_found");

  if (request.method === "GET") return readPhoto(db, session.id, roomId, id);
  if (request.method === "DELETE") return removePhoto(db, session.id, roomId, id);

  const pixels = await readPixels(request);
  if (pixels instanceof Response) return pixels;
  return savePhoto(db, session.id, roomId, id, pixels);
}

async function readPixels(request: Request): Promise<Uint8Array<ArrayBuffer> | Response> {
  if (request.headers.get("Content-Type") !== PHOTO_TYPE || !request.body) return apiError(400, "invalid_photo");
  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null && Number(contentLength) > PHOTO_BYTES) return apiError(413, "invalid_photo");

  // A caller may omit Content-Length. Stop reading as soon as the fixed-size representation overflows.
  const reader = request.body.getReader();
  const pixels = new Uint8Array(PHOTO_BYTES);
  let offset = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (offset + chunk.value.length > PHOTO_BYTES) {
        void reader.cancel().catch(() => {});
        return apiError(413, "invalid_photo");
      }
      pixels.set(chunk.value, offset);
      offset += chunk.value.length;
    }
  } catch {
    return apiError(400, "invalid_photo");
  } finally {
    reader.releaseLock();
  }
  if (offset !== PHOTO_BYTES || !isPixelPhoto(pixels)) return apiError(400, "invalid_photo");
  return pixels;
}

async function readPhoto(db: D1Database, sessionId: string, roomId: string, id: string): Promise<Response> {
  const row = await db.prepare(
    `select f.pixels from (${MEMBERSHIP}) me
       join photos f on f.room_id = me.room_id and f.id = ? and f.pixels is not null`,
  ).bind(sessionId, roomId, id).first<{ pixels: number[] | Uint8Array }>();
  if (!row) return apiError(404, "photo_not_found");
  return new Response(Uint8Array.from(row.pixels), { headers: {
    "Content-Type": PHOTO_TYPE,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  } });
}

type WriteRow = { photos: string; known: number; allowed: number };

function photoList(row: WriteRow, status = 200) {
  return json({ photos: JSON.parse(row.photos) } satisfies PhotoList, { status });
}

async function savePhoto(db: D1Database, sessionId: string, roomId: string, id: string, pixels: Uint8Array): Promise<Response> {
  const [write, after] = await db.batch<WriteRow>([
    // Capacity and membership are checked inside the write. Concurrent inserts cannot both take the last place.
    db.prepare(
      `insert into photos (id, room_id, author_id, pixels)
       select ?, me.room_id, me.participant_id, ? from (${MEMBERSHIP}) me
        where (select count(*) from photos where room_id = me.room_id and pixels is not null) < ?
       on conflict (room_id, id) do nothing`,
    ).bind(id, pixels, sessionId, roomId, PHOTO_LIMIT),
    db.prepare(
      `select (${PHOTO_LIST_SQL}) as photos, f.id is not null as known,
              f.author_id = me.participant_id and f.pixels = ? as allowed
         from (${MEMBERSHIP}) me
         left join photos f on f.room_id = me.room_id and f.id = ?`,
    ).bind(roomId, pixels, sessionId, roomId, id),
  ]);
  const row = after?.results[0];
  if (!row) return apiError(404, "room_not_found");
  if (write?.meta.changes) return photoList(row, 201);
  if (row.allowed) return photoList(row);
  return apiError(409, row.known ? "photo_conflict" : "photo_limit");
}

async function removePhoto(db: D1Database, sessionId: string, roomId: string, id: string): Promise<Response> {
  const [, after] = await db.batch<WriteRow>([
    db.prepare(
      `update photos set pixels = null
        where room_id = ? and id = ? and pixels is not null and exists (
          select 1 from (${MEMBERSHIP}) me where me.role = 'owner' or me.participant_id = photos.author_id
        )`,
    ).bind(roomId, id, sessionId, roomId),
    db.prepare(
      `select (${PHOTO_LIST_SQL}) as photos, f.id is not null as known,
              (me.role = 'owner' or f.author_id = me.participant_id) as allowed
         from (${MEMBERSHIP}) me
         left join photos f on f.room_id = me.room_id and f.id = ?`,
    ).bind(roomId, sessionId, roomId, id),
  ]);
  const row = after?.results[0];
  if (!row) return apiError(404, "room_not_found");
  if (!row.known) return apiError(404, "photo_not_found");
  if (!row.allowed) return apiError(403, "photo_forbidden");
  return photoList(row);
}
