// Operations run through an explicit CLI, outside the application Worker.
import { timingSafeEqual } from "node:crypto";
import { getPhotoObject, newPhotoObjectKey, PHOTO_OBJECT_PREFIX, putPhotoObject } from "../../worker/photo-objects.ts";
import { sha256Hex } from "../../worker/http.ts";
import { readPhotoDetail } from "../../shared/photos.ts";

export class PhotoStorageError extends Error {}

const ACTIVE_DETAILS = `from photos f
  left join photo_details d on f.sequence = d.photo_sequence
  left join photo_objects o on o.object_key = f.detail_key
  where f.pixels is not null and (d.pixels is not null or f.detail_key is not null)`;
const DETAIL_COLUMNS = "f.sequence, f.id, f.room_id, f.author_id, d.pixels, o.object_key, o.sha256";
const UNREFERENCED = "not exists (select 1 from photos f where f.detail_key = photo_objects.object_key)";
const GC_MIN_AGE = 3600;
const KEY = /^photos\/v2\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function bytesMatch(a, b) {
  return a.byteLength === b.byteLength && timingSafeEqual(a, b);
}

function checkedBlob(row) {
  if (!row.pixels) return null;
  const bytes = Uint8Array.from(row.pixels);
  if (!readPhotoDetail(bytes)) throw new PhotoStorageError("기존 D1 상세 형식 불일치");
  return bytes;
}

function activeDetail(db, sequence) {
  return db.prepare(`select ${DETAIL_COLUMNS} ${ACTIVE_DETAILS} and f.sequence = ?`).bind(sequence).first();
}

async function copyDetail(db, bucket, row, source, generation) {
  const currentMode = "exists (select 1 from photo_storage where singleton = 1 and r2_writes = 1 and write_generation = ?)";
  const object = { object_key: newPhotoObjectKey(), sha256: await sha256Hex(source) };
  // Register an attempt before writing. Cleanup removes this claim before deleting its object.
  const intent = await db.prepare(
    `insert into photo_objects (object_key, sha256, room_id, photo_id, author_id)
     select ?, ?, f.room_id, f.id, f.author_id from photos f join photo_details d on d.photo_sequence = f.sequence
      where f.sequence = ? and f.pixels is not null and f.detail_key is null and d.pixels = ? and ${currentMode}`,
  ).bind(object.object_key, object.sha256, row.sequence, source, generation).run();
  if (!intent.meta.changes) return { copied: false, current: await activeDetail(db, row.sequence) };

  await putPhotoObject(bucket, object, source);
  const stored = await getPhotoObject(bucket, object);
  if (!stored || !bytesMatch(stored, source)) throw new PhotoStorageError("복사한 객체의 바이트 또는 SHA-256 불일치");

  const linked = await db.prepare(
    `update photos set detail_key = ?
      where sequence = ? and pixels is not null and detail_key is null
        and exists (select 1 from photo_details d where d.photo_sequence = photos.sequence and d.pixels = ?)
        and exists (select 1 from photo_objects where object_key = ?) and ${currentMode}`,
  ).bind(object.object_key, row.sequence, source, object.object_key, generation).run();
  const current = await activeDetail(db, row.sequence);
  return { copied: Boolean(linked.meta.changes), current };
}

async function verifyDetail(db, bucket, row) {
  const bytes = await getPhotoObject(bucket, row);
  const current = await activeDetail(db, row.sequence);
  if (!current) return null;
  if (current.object_key !== row.object_key) throw new PhotoStorageError("검사 중 상세 객체 참조 변경");
  const source = checkedBlob(current);
  if (!bytes || !readPhotoDetail(bytes) || (source && !bytesMatch(source, bytes))) {
    throw new PhotoStorageError("상세 객체가 없거나 D1과 바이트 또는 SHA-256 불일치");
  }
  return { current, source, bytes };
}

export async function transferPhotoPage(db, bucket, action, after, limit) {
  const needsWriteMode = action === "copy" || action === "prune" || action === "restore";
  const storage = needsWriteMode
    ? await db.prepare("select r2_writes, write_generation from photo_storage where singleton = 1").first()
    : null;
  if (action === "copy" && storage?.r2_writes !== 1) throw new PhotoStorageError("복사 전에 use-r2 실행 필요");
  if (action === "prune" && storage?.r2_writes !== 1) throw new PhotoStorageError("D1 쓰기 모드에서 사본 정리 중단");
  if (action === "restore" && storage?.r2_writes !== 0) throw new PhotoStorageError("복구 전에 use-d1 실행 필요");
  const { results } = await db.prepare(
    `select ${DETAIL_COLUMNS} ${ACTIVE_DETAILS} and f.sequence > ? order by f.sequence limit ?`,
  ).bind(after, limit).all();
  const totals = { examined: results.length, matched: 0, copied: 0, unlinked: 0, skipped: 0, pruned: 0, restored: 0, bytes: 0 };

  for (let row of results) {
    if (action === "copy" && !row.object_key) {
      const source = checkedBlob(row);
      const copied = await copyDetail(db, bucket, row, source, storage.write_generation);
      if (copied.copied) totals.copied++;
      if (!copied.current) {
        totals.skipped++;
        continue;
      }
      row = copied.current;
      if (!row.object_key) throw new PhotoStorageError("복사 도중 원본·저장 상태 변경, 같은 페이지 재실행 필요");
    }
    if (!row.object_key) {
      if (!await activeDetail(db, row.sequence)) {
        totals.skipped++;
        continue;
      }
      const source = checkedBlob(row);
      if (action === "prune") throw new PhotoStorageError("R2로 옮기지 않은 D1 상세가 있어 정리 중단");
      if (action === "verify-d1") {
        totals.matched++;
        totals.bytes += source.byteLength;
      } else if (action !== "restore") {
        totals.unlinked++;
      }
      continue;
    }
    const verified = await verifyDetail(db, bucket, row);
    if (!verified) {
      totals.skipped++;
      continue;
    }
    const { current, source, bytes } = verified;
    totals.matched++;
    totals.bytes += bytes.byteLength;
    if (action === "verify-d1" && !source) totals.unlinked++;
    if (action === "prune" && source) {
      const removed = await db.prepare(
        `delete from photo_details where photo_sequence = ? and pixels = ?
          and (select r2_writes from photo_storage where singleton = 1) = 1
          and exists (select 1 from photos where sequence = ? and detail_key = ? and pixels is not null)`,
      ).bind(current.sequence, source, current.sequence, current.object_key).run();
      totals.pruned += removed.meta.changes;
      if (!removed.meta.changes && (await activeDetail(db, current.sequence))?.pixels) {
        throw new PhotoStorageError("정리 중 저장 상태 변경, 같은 페이지 재실행 필요");
      }
    }
    if (action === "restore" && !source) {
      const restored = await db.prepare(
        `insert into photo_details (photo_sequence, pixels)
         select sequence, ? from photos where sequence = ? and detail_key = ? and pixels is not null
           and (select r2_writes from photo_storage where singleton = 1) = 0
         on conflict (photo_sequence) do nothing`,
      ).bind(bytes, current.sequence, current.object_key).run();
      totals.restored += restored.meta.changes;
      if (!restored.meta.changes && await activeDetail(db, current.sequence)) {
        throw new PhotoStorageError("복구 중 저장 상태 변경, 같은 페이지 재실행 필요");
      }
    }
  }
  if (totals.unlinked) throw new PhotoStorageError(`참조 또는 복구 사본이 없는 상세 ${totals.unlinked}건`);
  return { totals, next: results.at(-1)?.sequence ?? after, done: results.length < limit };
}

export async function setPhotoWriteStore(db, r2) {
  await db.prepare(
    "update photo_storage set r2_writes = ?, write_generation = write_generation + 1 where singleton = 1 and r2_writes != ?",
  ).bind(Number(r2), Number(r2)).run();
}

export function photoStorageStatus(db) {
  return db.prepare(
    `select count(*) as active, count(d.pixels) as d1_details, count(f.detail_key) as r2_details,
            count(*) filter (where d.pixels is not null and f.detail_key is not null) as both,
            coalesce(sum(length(d.pixels)), 0) as d1_bytes,
            (select r2_writes from photo_storage where singleton = 1) as r2_writes,
            (select count(*) from photo_objects where created_at <= unixepoch() - ? and ${UNREFERENCED}) as expired_stages
       from photos f left join photo_details d on f.sequence = d.photo_sequence where f.pixels is not null`,
  ).bind(GC_MIN_AGE).first();
}

export async function discardPhotoStages(db, limit) {
  const expired = await db.prepare(
    `delete from photo_objects where object_key in
       (select object_key from photo_objects where created_at <= unixepoch() - ? and ${UNREFERENCED}
        order by object_key limit ?)`,
  ).bind(GC_MIN_AGE, limit).run();
  return { totals: { expired: expired.meta.changes }, done: expired.meta.changes < limit };
}

export async function sweepPhotoObjects(db, bucket, cursor, limit, { countOnly = false } = {}) {
  const listed = await bucket.list({ prefix: PHOTO_OBJECT_PREFIX, cursor, limit });
  let unreferenced = 0;
  for (const { key } of listed.objects) {
    if (!KEY.test(key)) continue;
    if (await db.prepare("select 1 from photo_objects where object_key = ?").bind(key).first()) continue;
    // Without an intent this UUID can never be published, even if a delayed PUT finishes later.
    if (!countOnly) await bucket.delete(key);
    unreferenced++;
  }
  const totals = { examined: listed.objects.length, [countOnly ? "pending" : "removed"]: unreferenced };
  return { totals, next: listed.truncated ? listed.cursor : null, done: !listed.truncated };
}
