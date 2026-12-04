#!/usr/bin/env node
// Synthetic recovery drill using the built Worker and two isolated local workerd D1/R2 pairs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { getPlatformProxy } from "wrangler";
import worker from "../dist/worker/index.js";
import { PHOTO_BYTES, PHOTO_DETAIL_TYPE, PHOTO_TYPE } from "../shared/photos.ts";
import { getPhotoObject, putPhotoObject } from "../worker/photo-objects.ts";
import { photoStorageStatus, setPhotoWriteStore, transferPhotoPage } from "./lib/photo-storage.mjs";

const scratch = mkdtempSync(join(tmpdir(), "tadak-photo-recovery."));
const source = join(scratch, "source");
const recovery = join(scratch, "recovery");
const snapshot = join(scratch, "point.sqlite");
const origin = "http://127.0.0.1";
const pending = new Set();

async function local(state) {
  const proxy = await getPlatformProxy({
    configPath: "wrangler.jsonc", persist: { path: join(state, "v3") }, remoteBindings: false, envFiles: [],
  });
  pending.add(proxy);
  return proxy;
}

function client() {
  let cookie = "";
  return async (env, method, path, expected, body) => {
    const binary = body instanceof Uint8Array;
    const response = await worker.fetch(new Request(origin + path, {
      method,
      headers: {
        Cookie: cookie, Origin: origin,
        ...(body && { "Content-Type": binary ? PHOTO_DETAIL_TYPE : "application/json" }),
      },
      body: binary ? body : body && JSON.stringify(body),
    }), env);
    cookie = response.headers.getSetCookie()[0]?.split(";")[0] ?? cookie;
    assert.equal(response.status, expected, `${method} 응답`);
    return response;
  };
}

function upload(color) {
  const bytes = new Uint8Array(PHOTO_BYTES + 4 + 11 * 9).fill(color);
  bytes.set([0, 11, 0, 9], PHOTO_BYTES);
  return bytes;
}

async function picture(response, expected, type = PHOTO_DETAIL_TYPE) {
  assert.equal(response.headers.get("Content-Type"), type);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), expected);
}

const unavailable = () => { throw new Error("synthetic-private-provider-diagnostic"); };
const elapsed = (started) => (performance.now() - started).toFixed(0);

async function drill() {
  const migrations = spawnSync("./node_modules/.bin/wrangler",
    ["d1", "migrations", "apply", "DB", "--local", "--persist-to", source],
    { env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, stdio: "ignore" });
  assert.equal(migrations.status, 0, "독립 로컬 D1에 마이그레이션 적용");
  const original = await local(source);
  const env = original.env;
  const { DB: db, PHOTO_DETAILS: bucket } = env;
  const owner = client(), member = client(), expelled = client(), lateExpelled = client(), stranger = client(), anonymous = client();
  const { room } = await (await owner(env, "POST", "/api/rooms", 201, { name: "합성 방장" })).json();
  await stranger(env, "POST", "/api/rooms", 201, { name: "다른 방 방장" });
  await member(env, "POST", "/api/rooms/join", 201, { name: "합성 참여자", code: room.code });
  const { me: removed } = await (await expelled(env, "POST", "/api/rooms/join", 201, {
    name: "합성 내보내기", code: room.code,
  })).json();
  const { me: lateRemoved } = await (await lateExpelled(env, "POST", "/api/rooms/join", 201, {
    name: "나중 퇴장", code: room.code,
  })).json();

  const roomPath = "/api/rooms/" + room.id;
  const newPhotoPath = () => roomPath + "/photos/" + randomUUID();
  const older = newPhotoPath(), main = newPhotoPath(), takenDown = newPhotoPath(), kicked = newPhotoPath();
  const olderUpload = upload(56), mainUpload = upload(92);
  await owner(env, "PUT", older, 201, olderUpload);
  await setPhotoWriteStore(db, true);
  assert.equal((await transferPhotoPage(db, bucket, "copy", 0, 12)).totals.copied, 1);
  await owner(env, "PUT", main, 201, mainUpload);
  await owner(env, "PUT", takenDown, 201, upload(88));
  await expelled(env, "PUT", kicked, 201, upload(89));
  await owner(env, "DELETE", takenDown, 200);
  await owner(env, "DELETE", roomPath + "/participants/" + removed.id, 200);
  await picture(await member(env, "GET", main + "/detail", 200), mainUpload.subarray(PHOTO_BYTES));
  await lateExpelled(env, "GET", main + "/detail", 200);

  const failures = [];
  const write = newPhotoPath(), retryUpload = upload(32);
  const decorationsPath = roomPath + "/decorations";
  const decoration = { id: randomUUID(), kind: "star", x: 100, y: 70 };
  const noR2 = { DB: db, PHOTO_DETAILS: { get: unavailable, put: unavailable } };
  const outageStart = performance.now();
  const logError = console.error;
  console.error = (entry) => failures.push(entry);
  try {
    assert.equal((await (await anonymous(noR2, "GET", "/api/health", 200)).json()).d1.ok, true);
    await member(noR2, "GET", main + "/detail", 503);
    await member({ DB: db }, "GET", main + "/detail", 503);
    await picture(await member(noR2, "GET", main, 200), mainUpload.subarray(0, PHOTO_BYTES), PHOTO_TYPE);
    await picture(await member(noR2, "GET", older + "/detail", 200), olderUpload.subarray(PHOTO_BYTES));
    await stranger(noR2, "GET", main + "/detail", 404);
    await expelled(noR2, "GET", main + "/detail", 404);
    await member(noR2, "PUT", write, 503, retryUpload);
    await member({ DB: db }, "PUT", write, 503, retryUpload);
    await owner(noR2, "GET", write, 404);
    await member(noR2, "POST", decorationsPath, 201, decoration);
    assert.equal((await (await owner(noR2, "GET", decorationsPath, 200)).json()).decorations.length, 1);
    const noD1 = { DB: { prepare: unavailable }, PHOTO_DETAILS: bucket };
    assert.equal((await (await anonymous(noD1, "GET", "/api/health", 503)).json()).d1.ok, false);
    await member(noD1, "GET", main + "/detail", 500);
  } finally {
    console.error = logError;
  }
  assert.deepEqual(failures, [
    { event: "photo_r2_failed", operation: "read", reason: "object_unavailable" },
    { event: "photo_r2_failed", operation: "read", reason: "binding_missing" },
    { event: "photo_r2_failed", operation: "write", reason: "request_failed" },
    { event: "photo_r2_failed", operation: "write", reason: "binding_missing" },
    { event: "d1_health_check_failed" },
    { event: "photo_request_failed", method: "GET" },
  ]);
  for (const entry of failures) console.log(JSON.stringify(entry));
  await member(env, "PUT", write, 201, retryUpload);
  await member(env, "PUT", write, 200, retryUpload);
  const before = (await (await owner(env, "GET", roomPath, 200)).json()).photos;
  assert.equal(before.length, 3);
  console.log(`ok    R2 읽기·쓰기와 D1 실패 로그, 썸네일·기존 상세·장식, 같은 ID 재시도 (${elapsed(outageStart)}ms)`);

  const { results: objects } = await db.prepare(
    "select o.object_key, o.sha256 from photos f join photo_objects o on o.object_key = f.detail_key where f.pixels is not null",
  ).all();
  const backupPath = (i) => join(scratch, `object-${i}.bin`);
  for (const [i, object] of objects.entries()) {
    const bytes = await getPhotoObject(bucket, object);
    assert.ok(bytes);
    writeFileSync(backupPath(i), bytes, { mode: 0o600 });
  }
  const files = globSync("v3/d1/miniflare-D1DatabaseObject/*.sqlite", { cwd: source }).filter((file) => {
    const candidate = new DatabaseSync(join(source, file), { readOnly: true });
    try {
      return candidate.prepare("select 1 from sqlite_schema where name = 'photo_storage'").get();
    } finally {
      candidate.close();
    }
  });
  assert.equal(files.length, 1);
  const localSqlite = new DatabaseSync(join(source, files[0]), { readOnly: true });
  try {
    await backup(localSqlite, snapshot);
  } finally {
    localSqlite.close();
  }
  const late = newPhotoPath();
  await owner(env, "PUT", late, 201, upload(44));
  await owner(env, "DELETE", roomPath + "/participants/" + lateRemoved.id, 200);
  await lateExpelled(env, "GET", main + "/detail", 404);
  await original.dispose();
  pending.delete(original);

  const restoreStarted = performance.now();
  const target = join(recovery, files[0]);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(snapshot, target);
  const { env: restored } = await local(recovery);
  const restoredDb = restored.DB, restoredBucket = restored.PHOTO_DETAILS;
  await setPhotoWriteStore(restoredDb, false);
  const verify = () => transferPhotoPage(restoredDb, restoredBucket, "verify", 0, 12);
  await assert.rejects(verify, /상세 객체가 없거나 D1과 바이트 또는 SHA-256 불일치/);
  for (const [i, object] of objects.entries()) {
    await putPhotoObject(restoredBucket, object, Uint8Array.from(readFileSync(backupPath(i))));
  }
  const verified = await verify();
  assert.equal(verified.done, true);
  assert.equal(verified.totals.matched, objects.length);
  assert.equal(verified.totals.bytes, 3 * (mainUpload.length - PHOTO_BYTES));
  assert.equal((await photoStorageStatus(restoredDb)).r2_details, verified.totals.matched);
  assert.equal((await transferPhotoPage(restoredDb, restoredBucket, "restore", 0, 12)).totals.restored, 2);
  assert.equal((await transferPhotoPage(restoredDb, restoredBucket, "verify-d1", 0, 12)).totals.matched, 3);

  // Replay the revocation recorded after this point before reopening access.
  await lateExpelled(restored, "GET", main + "/detail", 200);
  await owner(restored, "DELETE", roomPath + "/participants/" + lateRemoved.id, 200);
  await anonymous(restored, "GET", "/api/health", 200);
  const after = await (await owner(restored, "GET", roomPath, 200)).json();
  assert.equal(after.participants.length, 2);
  assert.deepEqual(after.photos, before);
  for (const [path, bytes] of [[older, olderUpload], [main, mainUpload], [write, retryUpload]]) {
    await picture(await member(restored, "GET", path + "/detail", 200), bytes.subarray(PHOTO_BYTES));
    await anonymous(restored, "GET", path + "/detail", 404);
    await stranger(restored, "GET", path + "/detail", 404);
    await expelled(restored, "GET", path + "/detail", 404);
    await lateExpelled(restored, "GET", path + "/detail", 404);
  }
  for (const path of [takenDown, kicked, late]) await owner(restored, "GET", path + "/detail", 404);
  assert.equal((await (await owner(restored, "GET", decorationsPath, 200)).json()).decorations.length, 1);
  const fallback = newPhotoPath();
  const fallbackEnv = { ...noR2, DB: restoredDb };
  await member(fallbackEnv, "PUT", fallback, 201, retryUpload);
  await picture(await owner(fallbackEnv, "GET", fallback + "/detail", 200), retryUpload.subarray(PHOTO_BYTES));
  assert.equal((await photoStorageStatus(restoredDb)).r2_details, 3);
  console.log(`ok    누락 객체에서 중단 → 독립 사본 복원 → D1·R2 ${verified.totals.matched}건 ${verified.totals.bytes}바이트 일치, 내리기·내보내기 보존 및 지점 이후 내보내기 재적용 (${elapsed(restoreStarted)}ms)`);
}

try {
  await drill();
} finally {
  await Promise.all([...pending].map((proxy) => proxy.dispose()));
  rmSync(scratch, { recursive: true, force: true });
}
