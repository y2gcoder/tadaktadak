import {
  isPixelPhoto, readPhotoDetail, PHOTO_BYTES, PHOTO_DETAIL_TYPE, PHOTO_LIMIT, PHOTO_TYPE,
  PHOTO_UPLOAD_MAX_BYTES, type PhotoList,
} from "../shared/photos.ts";
import { isRoomId } from "../shared/rooms.ts";
import { apiError, isCrossOrigin, json, sha256Hex } from "./http.ts";
import { getPhotoObject, newPhotoObjectKey, PHOTO_R2_WRITES, putPhotoObject } from "./photo-objects.ts";
import { readSession } from "./session.ts";

const PHOTO_PATH = /^\/api\/rooms\/([^/]+)\/photos\/([^/]+)(\/detail)?$/;

// Only IDs and authors go in the existing room poll. The partial index never walks retired IDs.
export const PHOTO_LIST_SQL = `select json_group_array(json_object('id', id, 'authorId', author_id))
  from (select id, author_id from photos where room_id = ? and pixels is not null order by sequence desc)`;

const MEMBERSHIP = `select ps.room_id, ps.participant_id, p.role
  from participant_sessions ps
  join participants p on p.id = ps.participant_id and p.room_id = ps.room_id and p.removed_at is null
  where ps.session_id = ? and ps.room_id = ?`;

export async function routePhotos(request: Request, { DB: db, PHOTO_DETAILS: bucket }: { DB: D1Database; PHOTO_DETAILS?: R2Bucket }, pathname: string): Promise<Response | null> {
  const [, roomId, id, detailPath] = PHOTO_PATH.exec(pathname) ?? [];
  if (!roomId || !id || !isRoomId(roomId) || !isRoomId(id)) return null;
  if (detailPath ? request.method !== "GET" : !["GET", "PUT", "DELETE"].includes(request.method)) return null;
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (isCrossOrigin(request) || fetchSite === "same-site" || fetchSite === "cross-site") {
    return apiError(403, "forbidden_origin");
  }
  try {
    const session = await readSession(db, request);
    if (!session) return apiError(404, "room_not_found");

    if (request.method === "GET") return await readPhoto(db, bucket, session.id, roomId, id, Boolean(detailPath));
    if (request.method === "DELETE") return await removePhoto(db, session.id, roomId, id);

    const upload = await readPhotoUpload(request);
    if (upload instanceof Response) return upload;
    return await savePhoto(db, bucket, session.id, roomId, id, upload);
  } catch {
    console.error({ event: "photo_request_failed", method: request.method });
    return apiError(500, "internal");
  }
}

function r2Failure(operation: "read" | "write", reason: "binding_missing" | "object_unavailable" | "request_failed") {
  console.error({ event: "photo_r2_failed", operation, reason });
  return apiError(503, "photo_unavailable");
}

type PhotoUpload = { thumbnail: Uint8Array<ArrayBuffer>; detail: Uint8Array<ArrayBuffer> | null };

async function readPhotoUpload(request: Request): Promise<PhotoUpload | Response> {
  const type = request.headers.get("Content-Type");
  if ((type !== PHOTO_TYPE && type !== PHOTO_DETAIL_TYPE) || !request.body) return apiError(400, "invalid_photo");
  const limit = type === PHOTO_TYPE ? PHOTO_BYTES : PHOTO_UPLOAD_MAX_BYTES;
  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null && Number(contentLength) > limit) return apiError(413, "invalid_photo");

  // A caller may omit Content-Length. Stop reading as soon as the representation overflows.
  const reader = request.body.getReader();
  const pixels = new Uint8Array(limit);
  let offset = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (offset + chunk.value.length > limit) {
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
  const thumbnail = pixels.subarray(0, Math.min(offset, PHOTO_BYTES));
  const detail = type === PHOTO_DETAIL_TYPE ? pixels.subarray(PHOTO_BYTES, offset) : null;
  if (!isPixelPhoto(thumbnail) || (detail && !readPhotoDetail(detail))) return apiError(400, "invalid_photo");
  return { thumbnail, detail };
}

type PhotoRead = {
  pixels: number[];
  detail?: number[] | null;
  object_key?: string | null;
  sha256?: string | null;
};

async function readPhoto(db: D1Database, bucket: R2Bucket | undefined, sessionId: string, roomId: string, id: string, detail: boolean): Promise<Response> {
  const row = await db.prepare(
    `select f.pixels ${detail ? ", d.pixels as detail, o.object_key, o.sha256" : ""}
       from (${MEMBERSHIP}) me
       join photos f on f.room_id = me.room_id and f.id = ? and f.pixels is not null
       ${detail ? `left join photo_details d on d.photo_sequence = f.sequence
                    left join photo_objects o on o.object_key = f.detail_key` : ""}`,
  ).bind(sessionId, roomId, id).first<PhotoRead>();
  if (!row) return apiError(404, "photo_not_found");
  if (row.detail) return photoResponse(Uint8Array.from(row.detail), PHOTO_DETAIL_TYPE);
  if (!row.object_key || !row.sha256) return photoResponse(Uint8Array.from(row.pixels), PHOTO_TYPE);

  if (!bucket) return r2Failure("read", "binding_missing");
  const bytes = await getPhotoObject(bucket, { object_key: row.object_key, sha256: row.sha256 }).catch(() => null);
  // Membership or the photo can change while R2 is reading.
  const current = await db.prepare(
    `select 1 from (${MEMBERSHIP}) me join photos f on f.room_id = me.room_id
      where f.id = ? and f.pixels is not null and f.detail_key = ?`,
  ).bind(sessionId, roomId, id, row.object_key).first();
  if (!current) return apiError(404, "photo_not_found");
  return bytes ? photoResponse(bytes, PHOTO_DETAIL_TYPE) : r2Failure("read", "object_unavailable");
}

function photoResponse(pixels: Uint8Array<ArrayBuffer>, type: string): Response {
  return new Response(pixels, { headers: {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  } });
}

type WriteRow = { photos: string; known: number; allowed: number; full: number; r2_writes: number; write_generation: number };
type PhotoWrite = PhotoUpload & { sessionId: string; roomId: string; id: string; checksum: string | null };
const HAS_SPACE = "(select count(*) from photos where room_id = me.room_id and pixels is not null) < ?";

function photoList(row: WriteRow, status = 200) {
  return json({ photos: JSON.parse(row.photos) } satisfies PhotoList, { status });
}

function writeResult(db: D1Database, { roomId, sessionId, id, thumbnail, detail, checksum }: PhotoWrite) {
  return db.prepare(
    `select (${PHOTO_LIST_SQL}) as photos, f.id is not null as known,
            (f.author_id = me.participant_id and f.pixels = ? and
              case when f.detail_key is null then d.pixels is ? else o.sha256 = ? end) as allowed,
            not (${HAS_SPACE}) as full, storage.r2_writes, storage.write_generation
       from (${MEMBERSHIP}) me
       cross join photo_storage storage
       left join photos f on f.room_id = me.room_id and f.id = ?
       left join photo_details d on d.photo_sequence = f.sequence
       left join photo_objects o on o.object_key = f.detail_key`,
  ).bind(roomId, thumbnail, detail, checksum, PHOTO_LIMIT, sessionId, roomId, id);
}

function settledWrite(row: WriteRow): Response | null {
  if (row.allowed) return photoList(row);
  if (row.known) return apiError(409, "photo_conflict");
  if (row.full) return apiError(409, "photo_limit");
  return null;
}

async function savePhoto(db: D1Database, bucket: R2Bucket | undefined, sessionId: string, roomId: string, id: string, upload: PhotoUpload): Promise<Response> {
  const { detail } = upload;
  if (!detail) return publishPhoto(db, { ...upload, sessionId, roomId, id, checksum: null }, null);
  const checksum = await sha256Hex(detail);
  const data = { ...upload, sessionId, roomId, id, checksum };
  const key = newPhotoObjectKey();
  const [stage, before] = await db.batch<WriteRow>([
    db.prepare(
      `insert into photo_objects (object_key, sha256, room_id, photo_id, author_id)
       select ?, ?, me.room_id, ?, me.participant_id from (${MEMBERSHIP}) me
        where ? = 1 and ${PHOTO_R2_WRITES} = 1 and ${HAS_SPACE}
          and not exists (select 1 from photos where room_id = me.room_id and id = ?)`,
    ).bind(key, checksum, id, sessionId, roomId, Number(Boolean(bucket)), PHOTO_LIMIT, id),
    writeResult(db, data),
  ]);
  const row = before.results[0];
  if (!row) return apiError(404, "room_not_found");
  const settled = settledWrite(row);
  if (settled) return settled;
  if (!row.r2_writes) return publishPhoto(db, data, null);
  if (!bucket) return r2Failure("write", "binding_missing");
  if (!stage.meta.changes) return apiError(503, "photo_unavailable");

  try {
    await putPhotoObject(bucket, { object_key: key, sha256: checksum }, detail);
  } catch {
    return r2Failure("write", "request_failed");
  }
  return publishPhoto(db, data, { key, generation: row.write_generation });
}

async function publishPhoto(db: D1Database, data: PhotoWrite, staged: { key: string; generation: number } | null): Promise<Response> {
  const { id, thumbnail, sessionId, roomId, detail } = data;
  const key = staged?.key ?? null;
  const generation = staged?.generation ?? null;
  const statements = [
    db.prepare(
      `insert into photos (id, room_id, author_id, pixels, detail_key)
       select ?, me.room_id, me.participant_id, ?, ? from (${MEMBERSHIP}) me
        where ${HAS_SPACE}
          and (? = 0 or ${PHOTO_R2_WRITES} = ?)
          and (? is null or (exists (select 1 from photo_objects where object_key = ?)
               and (select write_generation from photo_storage where singleton = 1) = ?))
       on conflict (room_id, id) do nothing`,
    ).bind(id, thumbnail, key, sessionId, roomId, PHOTO_LIMIT, Number(Boolean(detail)), Number(Boolean(key)), key, key, generation),
  ];
  if (detail && !key) {
    statements.push(db.prepare(
      `insert into photo_details (photo_sequence, pixels)
       select sequence, ? from photos where changes() = 1 and room_id = ? and id = ?`,
    ).bind(detail, roomId, id));
  }
  statements.push(writeResult(db, data));
  const results = await db.batch<WriteRow>(statements);
  const row = results.at(-1)?.results[0];
  if (!row) return apiError(404, "room_not_found");
  if (results[0].meta.changes) return photoList(row, 201);
  return settledWrite(row) ?? apiError(503, "photo_unavailable");
}

async function removePhoto(db: D1Database, sessionId: string, roomId: string, id: string): Promise<Response> {
  const [, , after] = await db.batch<WriteRow>([
    // An authorized removal also retires an ID whose first upload is still in R2.
    db.prepare(
      `insert into photos (id, room_id, author_id)
       select o.photo_id, o.room_id, o.author_id from (${MEMBERSHIP}) me
       join photo_objects o on o.room_id = me.room_id and o.photo_id = ?
       where me.role = 'owner' or me.participant_id = o.author_id
       order by o.created_at, o.object_key limit 1
       on conflict (room_id, id) do nothing`,
    ).bind(sessionId, roomId, id),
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
