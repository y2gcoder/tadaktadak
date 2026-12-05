#!/usr/bin/env node
// Cron 합성 점검(worker/synthetic-check.ts)을 빌드한 Worker의 scheduled 처리기로 실행한다. 독립 로컬 workerd D1·R2를 쓴다.
// 네 경우: R2 불필요(바인딩 없음) → 로그 없음, 정상(R2 필요·D1·R2 응답) → 로그 없음, D1 실패 → d1 실패 1건,
// R2 실패(HEAD 오류, 바인딩 없음) → r2 실패 1건. 점검이 R2에 객체를 만들지 않고 원본 예외 메시지를 남기지 않으면 통과.
// 실행: mise run build 뒤 mise exec -- node scripts/synthetic-check-flow.mjs (smoke preview가 실행한다)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPlatformProxy } from "wrangler";
import worker from "../dist/worker/index.js";
import { setPhotoWriteStore } from "./lib/photo-storage.mjs";

const state = mkdtempSync(join(tmpdir(), "tadak-synthetic-check."));
const secret = "synthetic-private-provider-diagnostic";
const unavailable = () => { throw new Error(secret); };
let proxy;

async function scheduled(env) {
  const logs = [];
  const log = console.error;
  console.error = (...entry) => logs.push(entry.length === 1 ? entry[0] : entry);
  try {
    await worker.scheduled({ cron: "*/5 * * * *", scheduledTime: Date.now(), noRetry() {} }, env, {
      waitUntil() {}, passThroughOnException() {},
    });
  } finally {
    console.error = log;
  }
  assert.ok(!JSON.stringify(logs).includes(secret), "원본 예외 메시지가 로그에 남았다");
  return logs;
}

const failed = (check, reason) => [{ event: "synthetic_check_failed", check, reason }];

try {
  const migrations = spawnSync("./node_modules/.bin/wrangler",
    ["d1", "migrations", "apply", "DB", "--local", "--persist-to", state],
    { env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, stdio: "ignore" });
  assert.equal(migrations.status, 0, "독립 로컬 D1에 마이그레이션 적용");
  proxy = await getPlatformProxy({
    configPath: "wrangler.jsonc", persist: { path: join(state, "v3") }, remoteBindings: false, envFiles: [],
  });
  const { DB: db, PHOTO_DETAILS: bucket } = proxy.env;

  assert.deepEqual(await scheduled({ DB: db }), [], "R2 불필요 상태에서 바인딩이 없어도 로그 없음");
  assert.deepEqual(await scheduled({ DB: db, PHOTO_DETAILS: bucket }), []);
  console.log("ok    R2 불필요(R2 쓰기 이력·참조 없음): 바인딩 유무와 관계없이 로그 없음");

  await setPhotoWriteStore(db, true);
  assert.deepEqual(await scheduled({ DB: db, PHOTO_DETAILS: bucket }), []);
  assert.equal((await bucket.list()).objects.length, 0, "점검이 R2에 객체를 만들지 않음");
  console.log("ok    정상(R2 필요): D1 상태 조회와 R2 HEAD가 응답하면 로그 없음, R2 객체 0개 그대로");

  assert.deepEqual(await scheduled({ DB: { prepare: unavailable }, PHOTO_DETAILS: bucket }), failed("d1", "request_failed"));
  await db.prepare("delete from photo_storage").run();
  assert.deepEqual(await scheduled({ DB: db, PHOTO_DETAILS: bucket }), failed("d1", "request_failed"));
  await db.prepare("insert into photo_storage (singleton, r2_writes, write_generation) values (1, 1, 1)").run();
  console.log("ok    D1 실패(바인딩 오류, 상태 행 없음): d1 request_failed 1건, R2는 보지 않음");

  assert.deepEqual(await scheduled({ DB: db, PHOTO_DETAILS: { head: unavailable } }), failed("r2", "request_failed"));
  assert.deepEqual(await scheduled({ DB: db }), failed("r2", "binding_missing"));
  console.log("ok    R2 실패(HEAD 오류, R2가 필요한데 바인딩 없음): r2 request_failed·binding_missing 각 1건");
} finally {
  await proxy?.dispose();
  rmSync(state, { recursive: true, force: true });
}
