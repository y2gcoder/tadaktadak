import assert from "node:assert/strict";
import { test } from "node:test";
import { PHOTO_STORAGE_STATE_SQL, photoR2Required } from "../shared/photo-storage.ts";
import { R2_PROBE_KEY, scheduledCheck } from "../worker/synthetic-check.ts";

// worker/synthetic-check.ts(Cron 합성 점검)를 가짜 D1·R2 바인딩으로 실행하고 남긴 로그만 본다.
// 실제 workerd D1·R2로 같은 네 경우를 보는 시험은 smoke의 scripts/synthetic-check-flow.mjs다.

const DORMANT = { r2_writes: 0, write_generation: 0, has_references: 0 };
const ACTIVE = { r2_writes: 1, write_generation: 1, has_references: 1 };
const SECRET = "synthetic-private-provider-diagnostic";
const never = () => new Promise<never>(() => {});

type Calls = { sql: string[]; heads: string[] };

function d1(row: () => Promise<unknown>, calls: Calls) {
  return {
    prepare(sql: string) {
      calls.sql.push(sql);
      return { first: row };
    },
  };
}

function r2(head: () => Promise<unknown>, calls: Calls) {
  return {
    head(key: string) {
      calls.heads.push(key);
      return head();
    },
  };
}

async function run(env: (calls: Calls) => object, timeoutMs = 50) {
  const calls: Calls = { sql: [], heads: [] };
  const logs: unknown[] = [];
  const log = console.error;
  console.error = (...entry: unknown[]) => logs.push(entry.length === 1 ? entry[0] : entry);
  try {
    await scheduledCheck(env(calls), timeoutMs);
  } finally {
    console.error = log;
  }
  assert.ok(!JSON.stringify(logs).includes(SECRET), "원본 예외 메시지가 로그에 남았다");
  return { calls, logs };
}

const failed = (check: string, reason: string) => [{ event: "synthetic_check_failed", check, reason }];

test("R2가 필요한 상태에서 D1과 R2가 응답하면 로그 없이 D1 1회·R2 HEAD 1회", async () => {
  const { calls, logs } = await run((c) => ({ DB: d1(async () => ACTIVE, c), PHOTO_DETAILS: r2(async () => null, c) }));
  assert.deepEqual(logs, []);
  assert.deepEqual(calls, { sql: [PHOTO_STORAGE_STATE_SQL], heads: [R2_PROBE_KEY] });
});

test("R2가 필요 없는 상태면 바인딩이 없어도 로그 없이 R2를 부르지 않는다", async () => {
  const { calls, logs } = await run((c) => ({ DB: d1(async () => DORMANT, c) }));
  assert.deepEqual(logs, []);
  assert.deepEqual(calls.heads, []);
  const bound = await run((c) => ({ DB: d1(async () => DORMANT, c), PHOTO_DETAILS: r2(async () => { throw new Error(SECRET); }, c) }));
  assert.deepEqual(bound.logs, []);
  assert.deepEqual(bound.calls.heads, []);
});

test("D1 실패·시간 초과·예상 밖 상태는 d1 실패 한 건이고 R2를 보지 않는다", async () => {
  for (const row of [
    async () => { throw new Error(SECRET); },
    never,
    async () => null,
    async () => ({ ...DORMANT, r2_writes: 2 }),
  ]) {
    const { calls, logs } = await run((c) => ({ DB: d1(row, c), PHOTO_DETAILS: r2(async () => null, c) }));
    assert.deepEqual(logs, failed("d1", "request_failed"));
    assert.deepEqual(calls.heads, []);
  }
  const missing = await run(() => ({}));
  assert.deepEqual(missing.logs, failed("d1", "request_failed"));
});

test("R2가 필요한데 바인딩이 없으면 binding_missing", async () => {
  for (const state of [ACTIVE, { ...DORMANT, r2_writes: 1 }, { ...DORMANT, write_generation: 3 }, { ...DORMANT, has_references: 1 }]) {
    const { logs } = await run((c) => ({ DB: d1(async () => state, c) }));
    assert.deepEqual(logs, failed("r2", "binding_missing"));
  }
});

test("R2 HEAD가 실패하거나 끝나지 않으면 request_failed", async () => {
  for (const head of [async () => { throw new Error(SECRET); }, never]) {
    const { calls, logs } = await run((c) => ({ DB: d1(async () => ACTIVE, c), PHOTO_DETAILS: r2(head, c) }));
    assert.deepEqual(logs, failed("r2", "request_failed"));
    assert.deepEqual(calls.heads, [R2_PROBE_KEY]);
  }
});

test("점검 밖에서 예외가 나도 실패 로그 한 건을 남긴다", async () => {
  const { logs } = await run((c) => ({
    DB: d1(async () => ACTIVE, c),
    get PHOTO_DETAILS(): never {
      throw new Error(SECRET);
    },
  }));
  assert.deepEqual(logs, failed("worker", "request_failed"));
});

test("R2 필요 판정은 배포 가드와 같은 상태 값만 받는다", () => {
  assert.equal(photoR2Required(DORMANT), false);
  for (const required of [{ ...DORMANT, r2_writes: 1 }, { ...DORMANT, write_generation: 1 }, { ...DORMANT, has_references: 1 }]) {
    assert.equal(photoR2Required(required), true);
  }
  for (const invalid of [null, undefined, 1, {}, { ...DORMANT, write_generation: -1 }, { ...DORMANT, write_generation: "0" }, { ...DORMANT, has_references: true }]) {
    assert.equal(photoR2Required(invalid), null);
  }
});
