#!/usr/bin/env node
// Only synthetic data and the local workerd D1/R2 bindings from smoke.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { getPlatformProxy } from "wrangler";
import { PHOTO_BYTES, PHOTO_DETAIL_TYPE, PHOTO_TYPE } from "../shared/photos.ts";
import { sha256Hex } from "../worker/http.ts";
import { newPhotoObjectKey, PHOTO_OBJECT_PREFIX, putPhotoObject } from "../worker/photo-objects.ts";
import { routePhotos } from "../worker/photos.ts";
import { discardPhotoStages, photoStorageStatus, setPhotoWriteStore, sweepPhotoObjects, transferPhotoPage } from "./lib/photo-storage.mjs";

const [base, state] = process.argv.slice(2);
assert.ok(base && state, "사용법은 node scripts/photo-storage-flow.mjs <로컬 주소> <임시 상태>");
assert.equal(new URL(base).hostname, "127.0.0.1");
const proxy = await getPlatformProxy({
  configPath: "wrangler.jsonc", envFiles: [], remoteBindings: false, persist: { path: join(state, "v3") },
});
const { DB: db, PHOTO_DETAILS: bucket } = proxy.env;

function client() {
  let cookie = "";
  const ip = "2001:db8:74::" + randomUUID().slice(0, 4);
  return async (method, path, body, useBucket = null, headers = {}) => {
    const binary = body instanceof Uint8Array;
    const request = new Request(base + path, {
      method,
      headers: {
        Cookie: cookie, "CF-Connecting-IP": ip, Origin: base,
        ...(body && { "Content-Type": binary ? PHOTO_DETAIL_TYPE : "application/json" }),
        ...headers,
      },
      body: binary ? body : body && JSON.stringify(body),
    });
    const response = useBucket
      ? await routePhotos(request, { DB: db, PHOTO_DETAILS: useBucket }, path)
      : await fetch(request);
    cookie = response.headers.getSetCookie()[0]?.split(";")[0] ?? cookie;
    return response;
  };
}

async function body(response, status) {
  assert.equal(response.status, status);
  return response.json();
}

async function photo(response, expected, type = PHOTO_DETAIL_TYPE) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), type);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), expected);
}

function v2(color) {
  const upload = new Uint8Array(PHOTO_BYTES + 4 + 11 * 9);
  upload.fill(color);
  upload.set([0, 11, 0, 9], PHOTO_BYTES);
  return upload;
}

async function roomFixture() {
  const owner = client(), artist = client(), guest = client();
  const { room, me } = await body(await owner("POST", "/api/rooms", { name: "합성 방장" }), 201);
  const add = async (caller, name) => (await body(await caller("POST", "/api/rooms/join", { name, code: room.code }), 201)).me.id;
  const authorId = await add(artist, "합성 작성자");
  const guestId = await add(guest, "합성 관람자");
  const path = "/api/rooms/" + room.id;
  return { owner, artist, guest, authorId, guestId, ownerId: me.id, path, photoPath: (id) => path + "/photos/" + id };
}

const row = (id) => db.prepare(`select f.sequence, f.id, f.author_id, f.pixels, f.detail_key, o.sha256, d.pixels as detail
  from photos f left join photo_objects o on o.object_key = f.detail_key
    left join photo_details d on d.photo_sequence = f.sequence where f.id = ?`).bind(id).first();

const page = (action, after, limit = 1, store = bucket) => transferPhotoPage(db, store, action, after, limit);
const detailOf = (upload) => upload.subarray(PHOTO_BYTES);

function override(method, run) {
  return new Proxy(bucket, { get(target, name) {
    const real = target[name];
    if (name === method) return (...args) => run(real.bind(target), ...args);
    return typeof real === "function" ? real.bind(target) : real;
  } });
}

function pause(method, before = false) {
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const store = override(method, async (real, ...args) => {
    if (before) {
      entered.resolve(args[0]);
      await resume.promise;
      return real(...args);
    }
    const result = await real(...args);
    entered.resolve(args[0]);
    await resume.promise;
    return result;
  });
  return { store, entered: entered.promise, resume: resume.resolve };
}

async function withPause(pending, gate, during) {
  try {
    const point = await Promise.race([
      gate.entered,
      pending.then(() => { throw new Error("저장소 중단 지점에 도달하지 않음"); }),
    ]);
    await during(point);
  } finally {
    gate.resume();
  }
  return pending;
}

async function run() {
  const { owner, artist, guest, authorId, guestId, path, photoPath } = await roomFixture();
  const legacy = randomUUID(), old = randomUUID(), second = randomUUID(), latest = randomUUID();
  const small = new Uint8Array(PHOTO_BYTES).fill(37), oldPixels = v2(22), secondPixels = v2(45), latestPixels = v2(79);
  await body(await owner("PUT", photoPath(legacy), small, null, { "Content-Type": PHOTO_TYPE }), 201);
  assert.equal((await photoStorageStatus(db)).r2_writes, 0);
  await assert.rejects(page("copy", 0), /복사 전에 use-r2/);
  await body(await owner("PUT", photoPath(old), oldPixels), 201);
  await body(await artist("PUT", photoPath(second), secondPixels), 201);
  await setPhotoWriteStore(db, true);
  await body(await owner("PUT", photoPath(latest), latestPixels), 201);
  const snapshot = (await body(await guest("GET", path), 200)).photos;
  await photo(await guest("GET", photoPath(legacy) + "/detail"), small, PHOTO_TYPE);
  await photo(await guest("GET", photoPath(old) + "/detail"), detailOf(oldPixels));
  await photo(await guest("GET", photoPath(latest) + "/detail"), detailOf(latestPixels));
  assert.equal((await row(legacy)).detail_key, null);
  assert.equal((await row(latest)).detail, null);
  assert.equal((await row(latest)).sha256, await sha256Hex(detailOf(latestPixels)));

  const before = await row(old);
  const copied = await page("copy", before.sequence - 1);
  assert.equal(copied.totals.copied, 1);
  assert.equal(copied.totals.bytes, detailOf(oldPixels).length);
  const linked = await row(old);
  assert.deepEqual({ ...linked, detail_key: null, sha256: null }, before);
  assert.equal(linked.sha256, await sha256Hex(detailOf(oldPixels)));
  const stored = await bucket.get(linked.detail_key);
  assert.deepEqual(new Uint8Array(await stored.arrayBuffer()), detailOf(oldPixels));
  const sameObject = { object_key: linked.detail_key, sha256: linked.sha256 };
  await putPhotoObject(bucket, sameObject, detailOf(oldPixels));
  assert.equal((await bucket.head(linked.detail_key)).version, stored.version);
  await assert.rejects(putPhotoObject(bucket, { ...sameObject, sha256: await sha256Hex(detailOf(secondPixels)) }, detailOf(secondPixels)),
    /photo_object_mismatch/);
  const unchanged = await bucket.get(linked.detail_key);
  assert.equal(unchanged.version, stored.version);
  assert.deepEqual(new Uint8Array(await unchanged.arrayBuffer()), detailOf(oldPixels));
  assert.equal((await page("copy", before.sequence - 1)).totals.copied, 0);

  const checkpointDir = join(state, "photo-checkpoints");
  mkdirSync(checkpointDir);
  const checkpoint = join(checkpointDir, "copy");
  const cliArgs = ["scripts/photo-storage.mjs", "copy", "--persist-to", state, "--checkpoint", checkpoint, "--limit", "1"];
  const cli = () => JSON.parse(execFileSync(process.execPath, cliArgs, { encoding: "utf8" }));
  assert.equal(cli().matched, 1);
  assert.equal(statSync(checkpoint).mode & 0o777, 0o600);
  const savedCursor = readFileSync(checkpoint, "utf8");

  const copying = pause("put");
  const oldCopy = page("copy", copied.next, 1, copying.store);
  await assert.rejects(withPause(oldCopy, copying, async () => {
    await setPhotoWriteStore(db, false);
    await setPhotoWriteStore(db, true);
  }), /복사 도중 원본·저장 상태 변경/);
  assert.equal((await row(second)).detail_key, null);
  await photo(await guest("GET", photoPath(second) + "/detail"), detailOf(secondPixels));

  await db.prepare(`create trigger test_copy_publish_failure before update of detail_key on photos
    when new.detail_key is not null begin select raise(abort, 'synthetic copy interruption'); end`).run();
  try {
    await assert.rejects(page("copy", copied.next, 1, override("put", async () => { throw new Error("synthetic R2 failure"); })));
    const failed = spawnSync(process.execPath, cliArgs, { encoding: "utf8" });
    assert.equal(failed.status, 1);
    assert.equal(failed.stdout, "");
    assert.match(failed.stderr, /^FAIL {2}/);
    assert.ok(![second, authorId, "synthetic copy interruption"].some((value) => failed.stderr.includes(value)));
    assert.equal(readFileSync(checkpoint, "utf8"), savedCursor);
    assert.equal((await row(second)).detail_key, null);
    await photo(await guest("GET", photoPath(second) + "/detail"), detailOf(secondPixels));
  } finally {
    await db.exec("drop trigger test_copy_publish_failure;");
  }
  assert.equal(cli().copied, 1);
  assert.equal(cli().matched, 1);
  assert.equal(cli().done, true);
  assert.equal(cli().checkpointComplete, true);
  assert.deepEqual((await body(await guest("GET", path), 200)).photos, snapshot);
  await body(await client()("GET", photoPath(old) + "/detail"), 404);

  await bucket.put(linked.detail_key, detailOf(v2(19)));
  try {
    await assert.rejects(page("copy", before.sequence - 1), /SHA-256 불일치/);
    await assert.rejects(page("verify", before.sequence - 1), /SHA-256 불일치/);
    await assert.rejects(page("prune", before.sequence - 1), /SHA-256 불일치/);
    await photo(await guest("GET", photoPath(old) + "/detail"), detailOf(oldPixels));
  } finally {
    await bucket.put(linked.detail_key, detailOf(oldPixels));
  }
  assert.deepEqual(await photoStorageStatus(db), {
    active: 4, d1_details: 2, r2_details: 3, both: 2, d1_bytes: detailOf(oldPixels).length + detailOf(secondPixels).length,
    r2_writes: 1, expired_stages: 0,
  });
  const verified = await page("verify", 0, 25);
  assert.equal(verified.totals.matched, 3);
  assert.equal(verified.totals.bytes, detailOf(oldPixels).length + detailOf(secondPixels).length + detailOf(latestPixels).length);
  const pruned = await page("prune", 0, 25);
  assert.equal(pruned.totals.pruned, 2);
  assert.equal((await page("prune", 0, 25)).totals.pruned, 0);
  assert.equal((await row(old)).detail, null);
  await photo(await guest("GET", photoPath(old) + "/detail"), detailOf(oldPixels));
  await photo(await guest("GET", photoPath(second) + "/detail"), detailOf(secondPixels));
  assert.deepEqual((await body(await guest("GET", path), 200)).photos, snapshot);
  console.log("ok    로컬 D1·R2 혼합 열람, 페이지 중단·같은 체크포인트 재개·재실행, 실제 바이트·SHA-256·건수 및 ID/작성자/순서 보존, 조건부 재작성·쓰기 모드 세대 변경·불일치에서 안전하게 중단");

  const failedId = randomUUID(), uncertainId = randomUUID(), pendingId = randomUUID(), kickedId = randomUUID(), fenceId = randomUUID();
  const newPixels = v2(88);
  await body(await artist("PUT", photoPath(failedId), newPixels, override("put", async () => {
    throw new Error("synthetic unavailable");
  })), 503);
  assert.equal(await row(failedId), null);
  await body(await artist("GET", photoPath(failedId) + "/detail"), 404);
  await body(await artist("PUT", photoPath(failedId), newPixels), 201);
  await body(await artist("PUT", photoPath(uncertainId), newPixels, override("put", async (real, ...args) => {
    await real(...args);
    throw new Error("synthetic uncertain write");
  })), 503);
  assert.equal(await row(uncertainId), null);
  await body(await artist("PUT", photoPath(uncertainId), newPixels), 201);
  await body(await artist("PUT", photoPath(uncertainId), newPixels), 200);
  await body(await artist("PUT", photoPath(uncertainId), v2(89)), 409);
  await body(await owner("DELETE", photoPath(failedId)), 200);

  const deletion = pause("put");
  const saving = artist("PUT", photoPath(pendingId), newPixels, deletion.store);
  const deleted = await withPause(saving, deletion, async () => {
    assert.equal(await row(pendingId), null);
    await body(await guest("GET", photoPath(pendingId) + "/detail"), 404);
    await body(await guest("DELETE", photoPath(pendingId)), 404);
    await body(await owner("DELETE", photoPath(pendingId)), 200);
  });
  await body(deleted, 409);
  assert.equal((await row(pendingId)).pixels, null);
  await body(await artist("PUT", photoPath(pendingId), newPixels), 409);

  const expulsion = pause("put");
  const kickedSave = artist("PUT", photoPath(kickedId), newPixels, expulsion.store);
  await body(await withPause(kickedSave, expulsion, async () => {
    await body(await owner("DELETE", path + "/participants/" + authorId), 200);
  }), 404);
  assert.equal(await row(kickedId), null);
  await body(await guest("GET", photoPath(second) + "/detail"), 404);

  const waitingRead = pause("get");
  const read = guest("GET", photoPath(latest) + "/detail", undefined, waitingRead.store);
  await body(await withPause(read, waitingRead, async () => {
    await body(await owner("DELETE", path + "/participants/" + guestId), 200);
  }), 404);
  await body(await owner("GET", photoPath(latest) + "/detail", undefined, override("get", async () => null)), 503);
  console.log("ok    R2 저장 전·저장 직후 응답 실패에서 미노출·재시도, 내리기 및 내보내기 중 쓰기와 R2 읽기 차단, R2 유실은 오류 처리");

  const obsolete = pause("put");
  const oldWriteId = randomUUID();
  const oldWrite = owner("PUT", photoPath(oldWriteId), newPixels, obsolete.store);
  await body(await withPause(oldWrite, obsolete, async () => {
    await setPhotoWriteStore(db, false);
    await setPhotoWriteStore(db, true);
  }), 503);
  assert.equal(await row(oldWriteId), null);

  const fenced = pause("put");
  const finishing = owner("PUT", photoPath(fenceId), newPixels, fenced.store);
  await body(await withPause(finishing, fenced, async () => {
    await setPhotoWriteStore(db, false);
  }), 503);
  assert.equal(await row(fenceId), null);
  await assert.rejects(page("prune", 0, 25), /D1 쓰기 모드/);
  assert.equal((await page("restore", 0, 25)).totals.restored, 2);
  assert.equal((await page("restore", 0, 25)).totals.restored, 0);
  assert.equal((await page("verify-d1", 0, 25)).totals.matched, 2);
  // The original Worker reads these BLOBs by photo_sequence and ignores the R2 reference.
  assert.deepEqual(Uint8Array.from((await row(latest)).detail), detailOf(latestPixels));
  await body(await owner("PUT", photoPath(fenceId), newPixels), 201);
  assert.equal((await row(fenceId)).detail_key, null);
  assert.deepEqual(Uint8Array.from((await row(fenceId)).detail), detailOf(newPixels));
  await photo(await owner("GET", photoPath(latest) + "/detail", undefined, override("get", async () => null)), detailOf(latestPixels));
  console.log("ok    D1 전환이 진행 중 R2 게시 차단, 정리한 기존·신규 상세를 원래 D1 형식으로 복원, 복원 재실행과 D1 쓰기 유지");

  const race = await roomFixture();
  const duringDelete = randomUUID(), duringKick = randomUUID();
  await body(await race.owner("PUT", race.photoPath(duringDelete), oldPixels), 201);
  await body(await race.artist("PUT", race.photoPath(duringKick), secondPixels), 201);
  await setPhotoWriteStore(db, true);
  for (const [id, remove] of [
    [duringDelete, () => race.owner("DELETE", race.photoPath(duringDelete))],
    [duringKick, () => race.owner("DELETE", race.path + "/participants/" + race.authorId)],
  ]) {
    const gate = pause("put");
    const moving = page("copy", (await row(id)).sequence - 1, 1, gate.store);
    const result = await withPause(moving, gate, async () => {
      await photo(await race.guest("GET", race.photoPath(id) + "/detail"), id === duringDelete ? detailOf(oldPixels) : detailOf(secondPixels));
      await body(await remove(), 200);
    });
    assert.equal(result.totals.skipped, 1);
    assert.equal((await row(id)).detail_key, null);
    assert.equal((await row(id)).detail, null);
    await body(await race.guest("GET", race.photoPath(id) + "/detail"), 404);
  }

  const lateId = randomUUID();
  const late = pause("put", true);
  let lateKey;
  await body(await withPause(race.owner("PUT", race.photoPath(lateId), newPixels, late.store), late, async (key) => {
    lateKey = key;
    await db.exec("update photo_objects set created_at = unixepoch() - 7200;");
    assert.ok((await photoStorageStatus(db)).expired_stages > 0);
    while (!(await discardPhotoStages(db, 3)).done) { /* Drain small pages. */ }
    assert.equal((await photoStorageStatus(db)).expired_stages, 0);
    assert.equal(await bucket.get(key), null);
    assert.equal(await db.prepare("select 1 from photo_objects where object_key = ?").bind(key).first(), null);
  }), 503);
  assert.equal(await row(lateId), null);
  assert.ok(await bucket.get(lateKey));
  const unrelated = "unrelated-synthetic";
  await bucket.put(unrelated, "fixture");
  const orphan = newPhotoObjectKey();
  await bucket.put(orphan, detailOf(newPixels));
  const inventoryArgs = ["scripts/photo-storage.mjs", "count-orphans", "--persist-to", state,
    "--checkpoint", join(checkpointDir, "orphans"), "--limit", "2"];
  let counted = 0;
  for (;;) {
    const inventory = JSON.parse(execFileSync(process.execPath, inventoryArgs, { encoding: "utf8" }));
    counted += inventory.pending;
    if (inventory.done) break;
  }
  assert.ok(counted >= 2);
  assert.ok(await bucket.get(lateKey));
  assert.ok(await bucket.get(orphan));
  const wrongCommand = spawnSync(process.execPath, inventoryArgs.with(1, "gc-objects"), { encoding: "utf8" });
  assert.equal(wrongCommand.status, 1);
  assert.match(wrongCommand.stderr, /다른 대상이나 명령/);
  await assert.rejects(sweepPhotoObjects(db, override("delete", async () => { throw new Error("synthetic delete failure"); }), undefined, 100));
  let cursor;
  let removed = 0;
  for (;;) {
    const swept = await sweepPhotoObjects(db, bucket, cursor, 2);
    removed += swept.totals.removed;
    if (swept.done) break;
    cursor = swept.next;
  }
  assert.equal(removed, counted);
  assert.equal(await bucket.get(lateKey), null);
  assert.equal(await bucket.get(orphan), null);
  assert.ok(await bucket.get(unrelated));
  assert.ok(await bucket.get(linked.detail_key));
  assert.ok(await bucket.get((await row(latest)).detail_key));
  assert.equal((await bucket.list({ prefix: PHOTO_OBJECT_PREFIX })).objects.length, 2);
  assert.equal((await sweepPhotoObjects(db, bucket, undefined, 25)).totals.removed, 0);
  console.log("ok    복사 도중 내리기·내보내기 뒤 공개 차단, 만료 후보·고아 객체 읽기 전용 집계와 정리 재시도, 활성 객체 보존");
}

try {
  await run();
} finally {
  await proxy.dispose();
}
