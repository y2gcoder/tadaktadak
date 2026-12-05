import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { checkD1Target, checkDeployed, checkDeploymentsReadable, checkOnce, checkPhotoStorage, DeployCheckError, prepare, SYNTHETIC_CHECK_CRONS, waitHealthy, workersDevUrl } from "../scripts/deploy.ts";

// 형식만 맞는 가짜 값. 실제 계정·D1·주소가 아니다.
const FAKE = {
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: "refs/heads/main",
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  CLOUDFLARE_D1_DATABASE_ID: "00000000-0000-4000-8000-000000000000",
  CLOUDFLARE_PHOTO_R2_BUCKET: "tadaktadak-private-photos-example",
  WORKERS_DEV_URL: "https://tadaktadak.example-sub.workers.dev",
};
const URL = FAKE.WORKERS_DEV_URL;

// dist/worker/wrangler.json과 같은 모양의 빌드 설정을 임시 디렉터리에 만든다(마이그레이션은 저장소의 것을 복사).
function fixture(edit: (config: Record<string, any>) => void = () => {}) {
  const root = mkdtempSync(join(tmpdir(), "tadak-deploy-"));
  cpSync(resolve("migrations"), join(root, "migrations"), { recursive: true });
  const worker = join(root, "dist/worker");
  const client = join(root, "dist/client");
  for (const dir of [worker, client]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(worker, "index.js"), "export default {};\n");
  writeFileSync(join(client, "index.html"), '<!doctype html><div id="root"></div>\n');
  const config: Record<string, any> = {
    name: "tadaktadak",
    main: "index.js",
    no_bundle: true,
    workers_dev: true,
    preview_urls: false,
    assets: { directory: "../client", not_found_handling: "single-page-application" },
    d1_databases: [{ binding: "DB", database_name: "tadaktadak", migrations_dir: "../../migrations" }],
    kv_namespaces: [],
    r2_buckets: [{ binding: "PHOTO_DETAILS", bucket_name: "tadaktadak-photos-local" }],
    triggers: { crons: ["*/5 * * * *"] },
  };
  edit(config);
  const configPath = join(worker, "wrangler.json");
  writeFileSync(configPath, JSON.stringify(config));
  const outputPath = join(worker, "wrangler.production.json");
  return { root, configPath, outputPath, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

function rejects(run: () => unknown, pattern: RegExp) {
  assert.throws(run, (error: unknown) => error instanceof DeployCheckError && pattern.test(error.message));
}

test("운영 설정에는 계정과 D1 ID를 더하고 R2 버킷을 교체한다", () => {
  const f = fixture();
  try {
    assert.deepEqual(prepare(FAKE, f.configPath, f.outputPath), { url: URL });
    const built = JSON.parse(readFileSync(f.configPath, "utf8"));
    const production = JSON.parse(readFileSync(f.outputPath, "utf8"));
    assert.equal(production.account_id, FAKE.CLOUDFLARE_ACCOUNT_ID);
    assert.deepEqual(production.d1_databases, [{ ...built.d1_databases[0], database_id: FAKE.CLOUDFLARE_D1_DATABASE_ID }]);
    assert.deepEqual(production.r2_buckets, [{ binding: "PHOTO_DETAILS", bucket_name: FAKE.CLOUDFLARE_PHOTO_R2_BUCKET }]);
    production.r2_buckets = built.r2_buckets;
    delete production.account_id;
    production.d1_databases = built.d1_databases;
    assert.deepEqual(production, built);
  } finally {
    f.cleanup();
  }
});

test("R2 변수가 없으면 일반 배포 설정에서 로컬 R2 바인딩을 뺀다", () => {
  const f = fixture();
  try {
    for (const bucket of [undefined, "", "   "]) {
      assert.deepEqual(prepare({ ...FAKE, CLOUDFLARE_PHOTO_R2_BUCKET: bucket }, f.configPath, f.outputPath), { url: URL });
      const production = JSON.parse(readFileSync(f.outputPath, "utf8"));
      assert.deepEqual(production.r2_buckets, []);
      assert.equal(production.d1_databases[0].database_id, FAKE.CLOUDFLARE_D1_DATABASE_ID);
    }
  } finally {
    f.cleanup();
  }
});

test("R2 없는 배포는 확장 전 마이그레이션과 비활성 D1 상태에서만 허용한다", () => {
  const result = (row: object) => [{ success: true, results: [row] }];
  const legacy = { storage_table: 0, objects_table: 0, detail_index: 0 };
  assert.equal(checkPhotoStorage((sql) => {
    assert.match(sql, /sqlite_schema/);
    return result(legacy);
  }, true), "legacy");
  rejects(() => checkPhotoStorage(() => result(legacy), false), /확장 스키마/);
  rejects(() => checkPhotoStorage(() => result({ ...legacy, storage_table: 1 }), true), /확장 스키마/);

  const expanded = { storage_table: 1, objects_table: 1, detail_index: 1 };
  const dormant = { r2_writes: 0, write_generation: 0, has_references: 0 };
  const query = (row: unknown) => (sql: string) => sql.includes("sqlite_schema") ? result(expanded) : row;
  assert.equal(checkPhotoStorage(query(result(dormant)), true), "d1");
  assert.equal(checkPhotoStorage(query(result(dormant)), false), "d1");
  for (const unsafe of [
    { ...dormant, r2_writes: 1 },
    { ...dormant, write_generation: 2 },
    { ...dormant, has_references: 1 },
  ]) {
    rejects(() => checkPhotoStorage(query(result(unsafe)), false), /R2_BUCKET 없이 배포할 수 없습니다/);
  }
  rejects(() => checkPhotoStorage(query([{ success: true, results: [] }]), false), /응답을 확인하지 못했습니다/);
  rejects(() => checkPhotoStorage(query([{ success: false, results: [dormant] }]), false), /응답을 확인하지 못했습니다/);
  rejects(() => checkPhotoStorage(query(result({ ...dormant, write_generation: "0" })), false), /활성화 이력/);
});

test("main이 아니거나 수동 실행이 아니면 설정을 만들지 않는다", () => {
  const f = fixture();
  try {
    rejects(() => prepare({ ...FAKE, GITHUB_REF: "refs/heads/y2gcoder/x" }, f.configPath, f.outputPath), /refs\/heads\/main에서만/);
    rejects(() => prepare({ ...FAKE, GITHUB_REF: "refs/tags/main" }, f.configPath, f.outputPath), /refs\/heads\/main에서만/);
    rejects(() => prepare({ ...FAKE, GITHUB_EVENT_NAME: "push" }, f.configPath, f.outputPath), /workflow_dispatch/);
    rejects(() => prepare({ ...FAKE, GITHUB_REF: undefined }, f.configPath, f.outputPath), /\(없음\)/);
  } finally {
    f.cleanup();
  }
});

test("비었거나 형식이 틀린 Actions 변수는 거절한다", () => {
  const f = fixture();
  try {
    for (const name of ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_D1_DATABASE_ID", "WORKERS_DEV_URL"]) {
      rejects(() => prepare({ ...FAKE, [name]: "" }, f.configPath, f.outputPath), new RegExp(`${name}가 비어`));
      rejects(() => prepare({ ...FAKE, [name]: "   " }, f.configPath, f.outputPath), new RegExp(`${name}가 비어`));
    }
    rejects(() => prepare({ ...FAKE, CLOUDFLARE_ACCOUNT_ID: "A".repeat(32) }, f.configPath, f.outputPath), /16진수 32자리/);
    rejects(() => prepare({ ...FAKE, CLOUDFLARE_ACCOUNT_ID: "a".repeat(31) }, f.configPath, f.outputPath), /16진수 32자리/);
    rejects(() => prepare({ ...FAKE, CLOUDFLARE_D1_DATABASE_ID: "tadaktadak" }, f.configPath, f.outputPath), /UUID/);
    for (const bucket of ["tadaktadak-photos-local", "A_B", "xy", "bucket.example", "bucket/objects"]) {
      rejects(() => prepare({ ...FAKE, CLOUDFLARE_PHOTO_R2_BUCKET: bucket }, f.configPath, f.outputPath), /승인한 운영 버킷/);
    }
  } finally {
    f.cleanup();
  }
});

test("WORKERS_DEV_URL은 https://tadaktadak.<하위 도메인>.workers.dev만 받는다", () => {
  assert.equal(workersDevUrl({ WORKERS_DEV_URL: `${URL}/` }), URL);
  for (const value of [
    "http://tadaktadak.example-sub.workers.dev",
    "https://other.example-sub.workers.dev",
    "https://tadaktadak.workers.dev",
    "https://tadaktadak.a.b.workers.dev",
    "https://tadaktadak.example-sub.workers.dev.evil.test",
    "https://tadaktadak.example.com",
    "https://tadaktadak.example-sub.workers.dev:8443",
    "https://tadaktadak.example-sub.workers.dev/api",
    "https://tadaktadak.example-sub.workers.dev/?x=1",
    "https://user@tadaktadak.example-sub.workers.dev",
    "https://tadaktadak.-bad.workers.dev",
    "tadaktadak.example-sub.workers.dev",
  ]) {
    rejects(() => workersDevUrl({ WORKERS_DEV_URL: value }), /WORKERS_DEV_URL/);
  }
});

test("빌드하지 않았거나 다른 대상을 가리키는 설정은 거절한다", () => {
  const cases: [string, (c: Record<string, any>) => void, RegExp][] = [
    ["다른 Worker 이름", (c) => (c.name = "other"), /Worker 이름/],
    ["git에 계정 ID", (c) => (c.account_id = "b".repeat(32)), /account_id가 이미/],
    ["빌드 전 설정(main이 .ts)", (c) => ((c.main = "../../worker/index.ts"), delete c.no_bundle), /Vite가 빌드한/],
    ["workers.dev 꺼짐", (c) => (c.workers_dev = false), /workers_dev/],
    ["workers_dev 없음", (c) => delete c.workers_dev, /workers_dev/],
    ["미리 보기 주소 켜짐", (c) => (c.preview_urls = true), /preview_urls/],
    ["routes", (c) => (c.routes = [{ pattern: "example.com/*" }]), /routes/],
    ["route", (c) => (c.route = "example.com/*"), /routes/],
    ["KV 바인딩", (c) => (c.kv_namespaces = [{ binding: "KV" }]), /KV 바인딩/],
    ["R2 바인딩", (c) => (c.r2_buckets = [{ binding: "R2" }]), /R2에는/],
    ["R2 없음", (c) => (c.r2_buckets = []), /R2에는/],
    ["R2 추가", (c) => c.r2_buckets.push(c.r2_buckets[0]), /R2에는/],
    ["R2 운영 이름", (c) => (c.r2_buckets[0].bucket_name = "remote"), /R2에는/],
    ["R2 원격 연결", (c) => (c.r2_buckets[0].remote = true), /R2에는/],
    ["D1 없음", (c) => (c.d1_databases = []), /하나가 아닙니다: 0/],
    ["D1 둘", (c) => c.d1_databases.push({ ...c.d1_databases[0], binding: "DB2" }), /하나가 아닙니다: 2/],
    ["다른 D1 이름", (c) => (c.d1_databases[0].database_name = "other"), /D1 바인딩이 DB/],
    ["다른 바인딩", (c) => (c.d1_databases[0].binding = "OTHER"), /D1 바인딩이 DB/],
    ["git에 D1 ID", (c) => (c.d1_databases[0].database_id = FAKE.CLOUDFLARE_D1_DATABASE_ID), /D1 ID가 이미/],
    ["마이그레이션 경로 틀림", (c) => (c.d1_databases[0].migrations_dir = "migrations"), /마이그레이션 폴더/],
    ["자산 없음", (c) => (c.assets.directory = "../missing"), /정적 자산/],
  ];
  for (const [, edit, pattern] of cases) {
    const f = fixture(edit);
    try {
      rejects(() => prepare(FAKE, f.configPath, f.outputPath), pattern);
    } finally {
      f.cleanup();
    }
  }
  const missing = fixture();
  try {
    rmSync(missing.configPath);
    rejects(() => prepare(FAKE, missing.configPath, missing.outputPath), /먼저 pnpm build/);
  } finally {
    missing.cleanup();
  }
  const emptyWorker = fixture();
  try {
    writeFileSync(join(emptyWorker.root, "dist/worker/index.js"), "");
    rejects(() => prepare(FAKE, emptyWorker.configPath, emptyWorker.outputPath), /Worker 파일이 없습니다/);
  } finally {
    emptyWorker.cleanup();
  }
});

test("빌드 설정의 Cron 트리거는 합성 점검 일정 그대로여야 운영 설정에 남긴다", () => {
  for (const triggers of [undefined, {}, { crons: [] }, { crons: ["*/10 * * * *"] }, { crons: ["*/5 * * * *", "0 * * * *"] }]) {
    const f = fixture((config) => {
      config.triggers = triggers;
    });
    try {
      rejects(() => prepare(FAKE, f.configPath, f.outputPath), /Cron 트리거가 합성 점검 일정/);
    } finally {
      f.cleanup();
    }
  }
  for (const extra of [{ events: [] }, { routes: [] }, { queues: {} }]) {
    const f = fixture((config) => {
      config.triggers = { ...config.triggers, ...extra };
    });
    try {
      rejects(() => prepare(FAKE, f.configPath, f.outputPath), /Cron 외 트리거 설정이 있습니다/);
    } finally {
      f.cleanup();
    }
  }
  const f = fixture();
  try {
    prepare(FAKE, f.configPath, f.outputPath);
    assert.deepEqual(JSON.parse(readFileSync(f.outputPath, "utf8")).triggers, { crons: SYNTHETIC_CHECK_CRONS });
  } finally {
    f.cleanup();
  }
});

test("wrangler 출력에서 새 버전이 기대한 workers.dev 주소와 합성 점검 일정에만 배포됐는지 본다", () => {
  const dir = mkdtempSync(join(tmpdir(), "tadak-deploy-out-"));
  const file = join(dir, "out.ndjson");
  const write = (...entries: object[]) => writeFileSync(file, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const session = { type: "wrangler-session", version: 1 };
  // wrangler 4.164.0은 workers.dev 주소 다음에 Cron 일정을 "schedule: <식>"으로 대상에 넣는다.
  const deployed = { type: "deploy", version: 1, worker_name: "tadaktadak", version_id: "v-1", targets: [URL, "schedule: */5 * * * *"] };
  try {
    write(session, deployed);
    assert.equal(checkDeployed(file, URL), "v-1");
    write(session, { ...deployed, targets: ["schedule: */5 * * * *", URL] });
    assert.equal(checkDeployed(file, URL), "v-1");
    write(session);
    assert.throws(() => checkDeployed(file, URL), /배포 결과가 0개/);
    write(session, { ...deployed, version_id: null });
    assert.throws(() => checkDeployed(file, URL), /version_id 없음/);
    write(session, { ...deployed, worker_name: "other" });
    assert.throws(() => checkDeployed(file, URL), /Worker가 tadaktadak가 아닙니다/);
    for (const targets of [
      ["https://tadaktadak.other.workers.dev", "schedule: */5 * * * *"],
      [URL],
      ["schedule: */5 * * * *"],
      [URL, "schedule: */10 * * * *"],
      [URL, "schedule: */5 * * * *", "example.com/*"],
      [URL, URL],
    ]) {
      write(session, { ...deployed, targets });
      assert.throws(() => checkDeployed(file, URL), /WORKERS_DEV_URL과 합성 점검 일정이 아닙니다/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("D1 토큰의 첫 확인: 운영 설정의 D1 ID가 이 계정의 tadaktadak D1 하나와 정확히 같아야 한다", () => {
  const dir = mkdtempSync(join(tmpdir(), "tadak-d1-list-"));
  const file = join(dir, "list.json");
  const id = FAKE.CLOUDFLARE_D1_DATABASE_ID;
  const other = "11111111-1111-4111-8111-111111111111";
  const config = { d1_databases: [{ binding: "DB", database_name: "tadaktadak", database_id: id }] };
  const list = (...entries: unknown[]) => writeFileSync(file, JSON.stringify(entries));
  const check = (c: Parameters<typeof checkD1Target>[1] = config) => checkD1Target(file, c);
  try {
    list({ uuid: other, name: "other-app" }, { uuid: id, name: "tadaktadak", version: "production" });
    check();
    const cases: [() => void, RegExp][] = [
      [() => list({ uuid: other, name: "tadaktadak" }), /D1이 이 계정에 없습니다/],
      [() => list(), /D1이 이 계정에 없습니다/],
      [() => list({ uuid: id, name: "other-app" }), /D1 이름이 tadaktadak가 아닙니다/],
      [() => list({ uuid: id, name: "other-app" }, { uuid: other, name: "tadaktadak" }), /D1 이름이 tadaktadak가 아닙니다/],
      [() => list({ uuid: id, name: "tadaktadak" }, { uuid: id, name: "tadaktadak" }), /여러 번/],
      [() => list({ uuid: id, name: "tadaktadak" }, { uuid: other, name: "tadaktadak" }), /tadaktadak 이름의 D1이 2개/],
      [() => writeFileSync(file, '{"uuid":"x"}'), /D1 목록이 목록이 아닙니다/],
      [() => writeFileSync(file, " ⛅️ wrangler\n[]"), /JSON으로 읽지 못했습니다/],
    ];
    for (const [setup, pattern] of cases) {
      setup();
      assert.throws(() => check(), (error: unknown) => error instanceof DeployCheckError && pattern.test(error.message));
      // 실패 메시지에 목록의 다른 DB 이름·ID를 싣지 않는다.
      assert.throws(() => check(), (error: unknown) => !String((error as Error).message).match(/other-app|1111/));
    }
    list({ uuid: id, name: "tadaktadak" });
    for (const bad of [{}, { d1_databases: [{ database_name: "tadaktadak" }] }, { d1_databases: [{ database_name: "other", database_id: id }] }]) {
      assert.throws(() => check(bad), /운영 설정의 D1 대상/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Worker 토큰 확인은 배포 기록 목록이 읽혔는지만 본다", () => {
  const dir = mkdtempSync(join(tmpdir(), "tadak-deployments-"));
  const file = join(dir, "deployments.json");
  try {
    writeFileSync(file, "[]");
    checkDeploymentsReadable(file);
    writeFileSync(file, JSON.stringify([{ id: "d", versions: [] }]));
    checkDeploymentsReadable(file);
    for (const body of ["", "{}", "Authentication error"]) {
      writeFileSync(file, body);
      assert.throws(() => checkDeploymentsReadable(file), DeployCheckError);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 배포 뒤 확인은 GET만 보낸다. 응답을 흉내 낸 fetch로 판정을 확인한다.
function fakeFetch(responses: Record<string, () => Response>, seen: { url: string; method: string }[] = []) {
  return async (url: string, init: RequestInit) => {
    seen.push({ url, method: init.method ?? "GET" });
    assert.equal(init.redirect, "manual");
    const path = new globalThis.URL(url).pathname;
    const respond = responses[path];
    if (!respond) throw new TypeError("fetch failed");
    return respond();
  };
}
const shell = () => new Response('<!doctype html><div id="root"></div>', { status: 200 });
const healthy = () => Response.json({ ok: true, worker: "ok", d1: { ok: true } });

test("배포 주소 확인: 앱 셸과 Worker·D1 ok일 때만 통과하고 GET만 보낸다", async () => {
  const seen: { url: string; method: string }[] = [];
  assert.equal(await checkOnce(URL, fakeFetch({ "/": shell, "/api/health": healthy }, seen), 1000), null);
  assert.deepEqual(seen, [
    { url: `${URL}/`, method: "GET" },
    { url: `${URL}/api/health`, method: "GET" },
  ]);
  const problems: [Record<string, () => Response>, RegExp][] = [
    [{ "/": () => new Response(null, { status: 302, headers: { location: "https://example.com/" } }), "/api/health": healthy }, /\/ → 302/],
    [{ "/": () => new Response("Hello World!"), "/api/health": healthy }, /앱 셸/],
    [{ "/": shell, "/api/health": () => Response.json({ ok: false, worker: "ok", d1: { ok: false } }, { status: 503 }) }, /503/],
    [{ "/": shell, "/api/health": () => Response.json({ ok: true, worker: "ok", d1: { ok: false } }) }, /ok가 아닙니다/],
    [{ "/": shell, "/api/health": () => new Response("<html>", { status: 200 }) }, /요청 실패/],
    [{ "/": shell }, /요청 실패: TypeError/],
  ];
  for (const [responses, pattern] of problems) assert.match((await checkOnce(URL, fakeFetch(responses), 1000)) ?? "", pattern);
});

test("배포 주소 확인은 정해진 횟수만 다시 시도한다", async () => {
  let calls = 0;
  const flaky = fakeFetch({ "/": () => (++calls < 3 ? new Response(null, { status: 404 }) : shell()), "/api/health": healthy });
  const log: string[] = [];
  await waitHealthy(URL, { attempts: 5, intervalMs: 0, fetcher: flaky, log: (line) => log.push(line) });
  assert.equal(log.length, 3);
  assert.match(log[2], /3번째/);

  const down = fakeFetch({ "/": () => new Response(null, { status: 404 }) });
  await assert.rejects(waitHealthy(URL, { attempts: 3, intervalMs: 0, fetcher: down, log: () => {} }), /3번 안에/);
});
