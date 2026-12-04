#!/usr/bin/env node
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { accountId, databaseId, DeployCheckError, D1_BINDING, D1_DATABASE_NAME, photoBucketName, PHOTO_R2_BINDING } from "./deploy.ts";
import { discardPhotoStages, PhotoStorageError, photoStorageStatus, setPhotoWriteStore, sweepPhotoObjects, transferPhotoPage } from "./lib/photo-storage.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TRANSFERS = ["copy", "verify", "prune", "restore", "verify-d1"];
const OBJECT_SCANS = ["count-orphans", "gc-objects"];

function loadCheckpoint(file, target, command) {
  const objectScan = OBJECT_SCANS.includes(command);
  if (!existsSync(file)) return { target, command, next: objectScan ? undefined : 0, done: false };
  const state = JSON.parse(readFileSync(file, "utf8"));
  const cursorValid = objectScan
    ? (state.done ? state.next === null : typeof state.next === "string" && state.next.length <= 10000)
    : Number.isSafeInteger(state.next) && state.next >= 0;
  if (state.target !== target || state.command !== command || typeof state.done !== "boolean" || !cursorValid) {
    throw new PhotoStorageError("다른 대상이나 명령의 체크포인트 또는 잘못된 커서");
  }
  return state;
}

function saveCheckpoint(file, state) {
  const pending = file + "." + randomUUID();
  writeFileSync(pending, JSON.stringify(state) + "\n", { mode: 0o600, flag: "wx" });
  try {
    renameSync(pending, file);
  } finally {
    rmSync(pending, { force: true });
  }
}

async function run() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      "persist-to": { type: "string" },
      remote: { type: "boolean" },
      checkpoint: { type: "string" },
      limit: { type: "string", default: "12" },
    },
  });
  const [command] = positionals;
  const objectScan = OBJECT_SCANS.includes(command);
  const paged = TRANSFERS.includes(command) || objectScan;
  const limit = Number(values.limit);
  if (positionals.length !== 1 || (!paged && !["status", "gc-stages", "use-d1", "use-r2"].includes(command)) ||
      Boolean(values.remote) === Boolean(values["persist-to"]) || Boolean(values.checkpoint) !== paged ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 25) {
    throw new PhotoStorageError(
      "사용법은 node scripts/photo-storage.mjs <status|copy|verify|prune|restore|verify-d1|count-orphans|gc-stages|gc-objects|use-d1|use-r2> " +
      "(--persist-to <로컬 상태> 또는 --remote) [--checkpoint <페이지 기록>] [--limit 1~25]",
    );
  }
  const local = values["persist-to"] && resolve(values["persist-to"], "v3");
  if (local && !existsSync(local)) throw new PhotoStorageError("마이그레이션을 적용한 로컬 상태가 필요합니다");

  const scratch = mkdtempSync(join(tmpdir(), "tadak-photo-storage."));
  try {
    // Wrangler diagnostics can include provider resource identifiers.
    process.env.WRANGLER_LOG = "none";
    process.env.WRANGLER_LOG_PATH = scratch;
    process.env.WRANGLER_SEND_METRICS = "false";
    const { getPlatformProxy } = await import("wrangler");
    let configPath = join(ROOT, "wrangler.jsonc");
    let target = local;
    if (values.remote) {
      if (!process.env.CLOUDFLARE_API_TOKEN?.trim()) throw new PhotoStorageError("승인된 작업용 API 토큰이 필요합니다");
      const account = accountId(process.env);
      const database = databaseId(process.env);
      const bucket = photoBucketName(process.env);
      configPath = join(scratch, "wrangler.json");
      writeFileSync(configPath, JSON.stringify({
        name: "tadaktadak-photo-ops",
        account_id: account,
        compatibility_date: "2026-11-17",
        workers_dev: false,
        preview_urls: false,
        d1_databases: [{ binding: D1_BINDING, database_name: D1_DATABASE_NAME, database_id: database, remote: true }],
        r2_buckets: [{ binding: PHOTO_R2_BINDING, bucket_name: bucket, remote: true }],
      }), { mode: 0o600 });
      target = JSON.stringify([account, database, bucket]);
    }
    const fingerprint = createHash("sha256").update(target).digest("hex");
    const state = paged ? loadCheckpoint(values.checkpoint, fingerprint, command) : null;
    if (state?.done) {
      console.log(JSON.stringify({ done: true, checkpointComplete: true }));
      return;
    }
    const proxy = await getPlatformProxy({
      configPath, envFiles: [], remoteBindings: Boolean(values.remote),
      persist: local ? { path: local } : false,
    });
    try {
      const { DB, PHOTO_DETAILS } = proxy.env;
      if (command === "status") {
        console.log(JSON.stringify(await photoStorageStatus(DB)));
        return;
      }
      if (command === "use-d1" || command === "use-r2") {
        await setPhotoWriteStore(DB, command === "use-r2");
        console.log(JSON.stringify({ done: true, writeStore: command === "use-r2" ? "r2" : "d1" }));
        return;
      }
      const result = command === "gc-stages" ? await discardPhotoStages(DB, limit)
        : objectScan ? await sweepPhotoObjects(DB, PHOTO_DETAILS, state.next, limit, { countOnly: command === "count-orphans" })
          : await transferPhotoPage(DB, PHOTO_DETAILS, command, state.next, limit);
      if (state) saveCheckpoint(values.checkpoint, { ...state, next: result.next, done: result.done });
      console.log(JSON.stringify({ ...result.totals, done: result.done }));
    } finally {
      await proxy.dispose();
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

run().catch((error) => {
  const safe = error instanceof PhotoStorageError || error instanceof DeployCheckError;
  console.error("FAIL  " + (safe ? error.message : "저장소 요청 또는 체크포인트 처리 실패. 같은 체크포인트부터 다시 실행할 수 있습니다."));
  process.exitCode = 1;
});
