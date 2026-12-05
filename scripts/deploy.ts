#!/usr/bin/env node
// 운영 배포(.github/workflows/deploy.yml)의 대상 확인과 배포 뒤 확인. 의존성 없이 Node(타입 제거 실행)로 돈다.
//   node scripts/deploy.ts config   빌드한 Worker 설정(dist/worker/wrangler.json)을 검사하고, 운영 계정·D1 ID와 선택한 R2 바인딩을 넣은
//                                   dist/worker/wrangler.production.json을 만든다. 원격 호출은 없다.
//   node scripts/deploy.ts deployments <file>
//                                   wrangler deployments list --json 결과가 읽혔는지(Worker 토큰이 유효한지) 확인한다.
//   node scripts/deploy.ts d1-target <file>
//                                   wrangler d1 list --json 결과에서 운영 설정의 D1 ID가 tadaktadak D1 하나와 정확히 같은지 확인한다.
//   node scripts/deploy.ts photo-guard <config> <before|after> <D1 위치 옵션>  R2 없이 배포해도 안전한지 D1에서 확인한다.
//   node scripts/deploy.ts deployed <wrangler-output-file>
//                                   wrangler deploy의 출력 파일(WRANGLER_OUTPUT_FILE_PATH)에서 새 버전이 기대한 workers.dev 주소와
//                                   합성 점검 Cron 일정만 대상으로 기록했는지 확인한다.
//   node scripts/deploy.ts health   공개 도메인과 workers.dev의 앱 셸(GET /), D1(GET /api/health)을 확인한다(쓰기 없음).
// 입력(환경 변수): GITHUB_REF, GITHUB_EVENT_NAME, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID, CLOUDFLARE_PHOTO_R2_BUCKET, WORKERS_DEV_URL.
// 계정·D1 ID는 비밀이 아니지만 공개 저장소의 Actions 기록에 남기지 않으려고 길이만 출력한다. API 토큰은 읽지 않는다.
// 판정: 모두 맞으면 종료 코드 0, 하나라도 어긋나면 이유를 출력하고 1.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PHOTO_STORAGE_STATE_SQL, photoR2Required } from "../shared/photo-storage.ts";

// wrangler.jsonc에 둔 운영 대상. 바꾸면 이 값과 README의 배포 절을 함께 고친다.
export const WORKER_NAME = "tadaktadak";
export const D1_BINDING = "DB";
export const D1_DATABASE_NAME = "tadaktadak";
export const PHOTO_R2_BINDING = "PHOTO_DETAILS";
export const LOCAL_PHOTO_R2_BUCKET = "tadaktadak-photos-local";
export const MAIN_REF = "refs/heads/main";
// wrangler.jsonc의 triggers.crons(합성 점검, worker/synthetic-check.ts). 배포는 이 일정으로 기존 Cron 트리거를 바꾼다.
export const SYNTHETIC_CHECK_CRONS = ["*/5 * * * *"];
const PUBLIC_SITE_URL = "https://tadaktadak.app";

const ACCOUNT_ID = /^[0-9a-f]{32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export class DeployCheckError extends Error {}

function fail(message: string): never {
  throw new DeployCheckError(message);
}

type Env = Record<string, string | undefined>;

export function checkRef(env: Env): void {
  if (env.GITHUB_EVENT_NAME !== "workflow_dispatch") fail(`수동 실행(workflow_dispatch)만 배포합니다: ${env.GITHUB_EVENT_NAME ?? "(없음)"}`);
  if (env.GITHUB_REF !== MAIN_REF) fail(`${MAIN_REF}에서만 배포합니다: ${env.GITHUB_REF ?? "(없음)"}`);
}

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) fail(`${name}가 비어 있습니다(운영 환경의 Actions 변수를 확인하세요)`);
  return value;
}

export function accountId(env: Env): string {
  const value = required(env, "CLOUDFLARE_ACCOUNT_ID");
  if (!ACCOUNT_ID.test(value)) fail("CLOUDFLARE_ACCOUNT_ID는 소문자 16진수 32자리여야 합니다");
  return value;
}

export function databaseId(env: Env): string {
  const value = required(env, "CLOUDFLARE_D1_DATABASE_ID");
  if (!UUID.test(value)) fail("CLOUDFLARE_D1_DATABASE_ID는 소문자 UUID(8-4-4-4-12)여야 합니다");
  return value;
}

export function photoBucketName(env: Env): string {
  const value = required(env, "CLOUDFLARE_PHOTO_R2_BUCKET");
  if (value === LOCAL_PHOTO_R2_BUCKET || value.length < 3 || !DNS_LABEL.test(value)) {
    fail("CLOUDFLARE_PHOTO_R2_BUCKET에는 승인한 운영 버킷 이름이 필요합니다");
  }
  return value;
}

// https://<Worker 이름>.<계정 하위 도메인>.workers.dev 만 받는다. 경로·포트·쿼리가 없는 origin으로 돌려준다.
export function workersDevUrl(env: Env): string {
  const raw = required(env, "WORKERS_DEV_URL");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    fail("WORKERS_DEV_URL이 URL이 아닙니다");
  }
  if (url.protocol !== "https:") fail("WORKERS_DEV_URL은 https여야 합니다");
  if (url.username || url.password || url.port || url.search || url.hash || url.pathname !== "/") {
    fail("WORKERS_DEV_URL은 경로·포트·쿼리 없는 주소(https://<이름>.<하위 도메인>.workers.dev)여야 합니다");
  }
  const labels = url.hostname.split(".");
  if (labels.length !== 4 || labels[0] !== WORKER_NAME || labels[2] !== "workers" || labels[3] !== "dev" || !DNS_LABEL.test(labels[1])) {
    fail(`WORKERS_DEV_URL의 호스트는 ${WORKER_NAME}.<하위 도메인>.workers.dev여야 합니다`);
  }
  return url.origin;
}

type D1Binding = { binding?: string; database_name?: string; database_id?: string; preview_database_id?: string; migrations_dir?: string };
type WorkerConfig = {
  name?: string;
  main?: string;
  account_id?: string;
  workers_dev?: boolean;
  preview_urls?: boolean;
  route?: unknown;
  routes?: unknown[];
  no_bundle?: boolean;
  assets?: { directory?: string; binding?: string };
  d1_databases?: D1Binding[];
  kv_namespaces?: unknown[];
  r2_buckets?: unknown[];
  triggers?: { crons?: unknown };
  [key: string]: unknown;
};

function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile() && statSync(path).size > 0;
}

// Vite 빌드가 만든 설정이 이 저장소의 Worker 하나와 D1 하나만 가리키고, 원격 ID가 비어 있는지(=git의 설정 그대로인지) 본다.
export function checkBuiltConfig(config: WorkerConfig, configDir: string): void {
  if (config.name !== WORKER_NAME) fail(`빌드한 Worker 이름이 ${WORKER_NAME}가 아닙니다: ${String(config.name)}`);
  if (config.account_id !== undefined) fail("빌드한 설정에 account_id가 이미 있습니다(git에 계정 ID를 두지 않습니다)");
  if (config.no_bundle !== true || config.main !== "index.js") fail("Vite가 빌드한 Worker 설정이 아닙니다(no_bundle·main=index.js가 아님)");
  if (!isFile(resolve(configDir, config.main))) fail(`빌드한 Worker 파일이 없습니다: ${config.main}`);
  const assets = config.assets?.directory ? resolve(configDir, config.assets.directory) : undefined;
  if (!assets || !isFile(resolve(assets, "index.html")) || !readFileSync(resolve(assets, "index.html"), "utf8").includes('<div id="root"></div>')) {
    fail("빌드한 정적 자산(index.html 앱 셸)이 없습니다");
  }
  if (config.workers_dev !== true) fail("workers_dev가 true가 아닙니다(기존 주소를 유지해야 합니다)");
  if (config.preview_urls !== false) fail("preview_urls가 false가 아닙니다");
  if (config.route !== undefined || (config.routes?.length ?? 0) > 0) fail("route·routes가 있습니다(커스텀 도메인은 대시보드에서 연결합니다)");
  if ((config.kv_namespaces?.length ?? 0) > 0) fail("KV 바인딩이 있습니다");
  const r2 = config.r2_buckets;
  if (!Array.isArray(r2) || r2.length !== 1 || !r2[0] || typeof r2[0] !== "object" ||
      !("binding" in r2[0]) || r2[0].binding !== PHOTO_R2_BINDING ||
      !("bucket_name" in r2[0]) || r2[0].bucket_name !== LOCAL_PHOTO_R2_BUCKET ||
      Object.keys(r2[0]).length !== 2) {
    fail("빌드한 R2에는 PHOTO_DETAILS 로컬 바인딩 하나만 있어야 합니다");
  }
  const triggerKeys = Object.keys(config.triggers ?? {});
  if (triggerKeys.some((key) => key !== "crons")) fail(`Cron 외 트리거 설정이 있습니다: ${triggerKeys.filter((key) => key !== "crons").join(", ")}`);
  const crons = config.triggers?.crons;
  if (!Array.isArray(crons) || crons.length !== SYNTHETIC_CHECK_CRONS.length || crons.some((cron, i) => cron !== SYNTHETIC_CHECK_CRONS[i])) {
    fail(`Cron 트리거가 합성 점검 일정(${SYNTHETIC_CHECK_CRONS.join(", ")})과 다릅니다`);
  }
  const d1 = config.d1_databases ?? [];
  if (d1.length !== 1) fail(`D1 바인딩이 하나가 아닙니다: ${d1.length}개`);
  const [db] = d1;
  if (db.binding !== D1_BINDING || db.database_name !== D1_DATABASE_NAME) {
    fail(`D1 바인딩이 ${D1_BINDING}(${D1_DATABASE_NAME})가 아닙니다: ${String(db.binding)}(${String(db.database_name)})`);
  }
  if (db.database_id !== undefined || db.preview_database_id !== undefined) fail("빌드한 설정에 D1 ID가 이미 있습니다(git에 원격 ID를 두지 않습니다)");
  if (!db.migrations_dir || !existsSync(resolve(configDir, db.migrations_dir, "0001_rooms.sql"))) fail("D1 마이그레이션 폴더를 찾지 못했습니다");
}

// 검사한 빌드 설정에 운영 계정·D1 ID와 이름을 지정한 R2 바인딩을 넣는다.
export function productionConfig(config: WorkerConfig, env: Env): WorkerConfig {
  const [db] = config.d1_databases ?? [];
  const bucket = env.CLOUDFLARE_PHOTO_R2_BUCKET?.trim() ? photoBucketName(env) : null;
  return {
    ...config, account_id: accountId(env),
    d1_databases: [{ ...db, database_id: databaseId(env) }],
    r2_buckets: bucket ? [{ binding: PHOTO_R2_BINDING, bucket_name: bucket }] : [],
  };
}

export function prepare(env: Env, configPath: string, outputPath: string): { url: string } {
  checkRef(env);
  const url = workersDevUrl(env);
  if (!isFile(configPath)) fail(`빌드한 Worker 설정이 없습니다(먼저 pnpm build): ${configPath}`);
  const config = JSON.parse(readFileSync(configPath, "utf8")) as WorkerConfig;
  checkBuiltConfig(config, dirname(configPath));
  const production = productionConfig(config, env);
  writeFileSync(outputPath, `${JSON.stringify(production, null, 2)}\n`);
  return { url };
}

function readJsonArray(file: string, what: string): unknown[] {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    fail(`${what}을 JSON으로 읽지 못했습니다`);
  }
  if (!Array.isArray(value)) fail(`${what}이 목록이 아닙니다`);
  return value;
}

const PHOTO_SCHEMA_SQL = `select
  exists(select 1 from sqlite_schema where type = 'table' and name = 'photo_storage') as storage_table,
  exists(select 1 from sqlite_schema where type = 'table' and name = 'photo_objects') as objects_table,
  exists(select 1 from sqlite_schema where type = 'index' and tbl_name = 'photos' and name = 'photos_detail_key') as detail_index`;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function queryRow(response: unknown): Record<string, unknown> {
  if (Array.isArray(response) && response.length === 1 && isObject(response[0])) {
    const { success, results } = response[0];
    if (success === true && Array.isArray(results) && results.length === 1 && isObject(results[0])) return results[0];
  }
  return fail("사진 저장 상태의 D1 응답을 확인하지 못했습니다");
}

export function checkPhotoStorage(query: (sql: string) => unknown, beforeMigrations: boolean): "legacy" | "d1" {
  const { storage_table, objects_table, detail_index } = queryRow(query(PHOTO_SCHEMA_SQL));
  const schema = [storage_table, objects_table, detail_index];
  if (beforeMigrations && schema.every((value) => value === 0)) return "legacy";
  if (!schema.every((value) => value === 1)) fail("사진 저장소 확장 스키마를 확인하지 못했습니다");
  const required = photoR2Required(queryRow(query(PHOTO_STORAGE_STATE_SQL)));
  if (required === null) fail("사진 저장 모드 또는 활성화 이력을 확인하지 못했습니다");
  if (required) {
    fail("R2 활성화 이력 또는 사진 참조가 있어 CLOUDFLARE_PHOTO_R2_BUCKET 없이 배포할 수 없습니다");
  }
  return "d1";
}

function guardPhotoDeployment(configPath: string, phase: string, d1Location: string[]): void {
  const [mode, option, state] = d1Location;
  if ((phase !== "before" && phase !== "after") ||
      !(mode === "--remote" && d1Location.length === 1 || mode === "--local" && option === "--persist-to" && state && d1Location.length === 3)) {
    fail("사진 배포 검사에는 before/after와 --remote 또는 --local --persist-to <상태>가 필요합니다");
  }
  const config = JSON.parse(readFileSync(configPath, "utf8")) as WorkerConfig;
  if (config.r2_buckets?.length) return;
  const checked = checkPhotoStorage((sql) => {
    try {
      return JSON.parse(execFileSync("./node_modules/.bin/wrangler", [
        "d1", "execute", D1_BINDING, "--config", configPath, "--json", "--command", sql, ...d1Location,
      ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
    } catch {
      return fail("사진 저장 상태를 D1에서 읽지 못했습니다");
    }
  }, phase === "before");
  console.log(checked === "legacy"
    ? "ok    사진 저장소 확장 전 스키마, R2 없이 마이그레이션 가능"
    : "ok    사진 저장소 확장 완료, D1 쓰기와 R2 활성화 이력·참조 없음");
}

// 원격에 쓰기 전에, 운영 설정의 D1 ID가 이 계정의 tadaktadak D1 하나와 정확히 같은지 본다(wrangler d1 list --json 결과).
// 구문만 맞는 다른 DB의 ID가 변수에 들어가도 마이그레이션이 그 DB에 쓰지 않게 한다. 다른 DB의 이름·ID는 출력하지 않는다.
export function checkD1Target(listFile: string, config: WorkerConfig): void {
  const [db] = config.d1_databases ?? [];
  const id = db?.database_id;
  if (!id || !UUID.test(id) || db.database_name !== D1_DATABASE_NAME) fail("운영 설정의 D1 대상이 올바르지 않습니다");
  const list = readJsonArray(listFile, "D1 목록") as { uuid?: unknown; name?: unknown }[];
  const byId = list.filter((entry) => entry?.uuid === id);
  const byName = list.filter((entry) => entry?.name === D1_DATABASE_NAME);
  if (byId.length === 0) fail("CLOUDFLARE_D1_DATABASE_ID의 D1이 이 계정에 없습니다");
  if (byId.length > 1) fail("CLOUDFLARE_D1_DATABASE_ID의 D1이 목록에 여러 번 나옵니다");
  if (byId[0].name !== D1_DATABASE_NAME) fail(`CLOUDFLARE_D1_DATABASE_ID의 D1 이름이 ${D1_DATABASE_NAME}가 아닙니다`);
  if (byName.length !== 1) fail(`이 계정에 ${D1_DATABASE_NAME} 이름의 D1이 ${byName.length}개입니다`);
}

// Worker 토큰으로 tadaktadak의 배포 기록을 읽을 수 있는지(wrangler deployments list --json 결과). 내용은 출력하지 않는다.
export function checkDeploymentsReadable(file: string): void {
  readJsonArray(file, "Worker 배포 기록");
}

type OutputEntry = { type?: string; worker_name?: string | null; version_id?: string | null; targets?: string[] };

// wrangler deploy는 대시보드에서 바뀐 설정 확인 등으로 업로드를 멈춰도 0으로 끝날 수 있어 출력 파일의 결과로 판정한다.
// 대상은 workers.dev 주소와 Cron 일정("schedule: <식>")이다. 일정 등록이 실패하면 wrangler가 오류로 끝나고 대상에서도 빠진다.
export function checkDeployed(outputFile: string, url: string): string {
  const entries = readFileSync(outputFile, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as OutputEntry)
    .filter((entry) => entry.type === "deploy");
  if (entries.length !== 1) fail(`wrangler 출력에 배포 결과가 ${entries.length}개입니다`);
  const [entry] = entries;
  if (entry.worker_name !== WORKER_NAME) fail(`배포한 Worker가 ${WORKER_NAME}가 아닙니다: ${String(entry.worker_name)}`);
  if (!entry.version_id) fail("새 버전이 배포되지 않았습니다(version_id 없음)");
  const targets = [...(entry.targets ?? [])].sort();
  const expected = [url, ...SYNTHETIC_CHECK_CRONS.map((cron) => `schedule: ${cron}`)].sort();
  if (targets.length !== expected.length || targets.some((target, i) => target !== expected[i])) {
    fail(`배포 대상이 WORKERS_DEV_URL과 합성 점검 일정이 아닙니다: ${JSON.stringify(entry.targets ?? [])}`);
  }
  return entry.version_id;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

// 한 번의 확인: 둘 다 리디렉션 없이 200이고, / 는 앱 셸, /api/health는 Worker와 D1이 모두 ok다.
export async function checkOnce(url: string, fetcher: Fetch, timeoutMs: number): Promise<string | null> {
  const get = (path: string) =>
    fetcher(`${url}${path}`, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(timeoutMs), headers: { accept: "*/*" } });
  try {
    const page = await get("/");
    if (page.status !== 200) return `/ → ${page.status}`;
    if (!(await page.text()).includes('<div id="root"></div>')) return "/ 가 앱 셸(index.html)이 아닙니다";
    const health = await get("/api/health");
    if (health.status !== 200) return `/api/health → ${health.status}`;
    const body = (await health.json()) as { ok?: unknown; worker?: unknown; d1?: { ok?: unknown } };
    if (body.ok !== true || body.worker !== "ok" || body.d1?.ok !== true) return "/api/health 응답이 ok가 아닙니다";
    return null;
  } catch (error) {
    return `요청 실패: ${error instanceof Error ? error.name : "unknown"}`;
  }
}

export async function waitHealthy(
  url: string,
  { attempts = 12, intervalMs = 5000, timeoutMs = 10000, fetcher = fetch as Fetch, log = console.log } = {},
): Promise<void> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const problem = await checkOnce(url, fetcher, timeoutMs);
    if (problem === null) {
      log(`ok    ${url}/ 앱 셸, /api/health Worker·D1 ok (${attempt}번째)`);
      return;
    }
    log(`wait  ${url} ${problem} (${attempt}/${attempts})`);
    if (attempt < attempts) await new Promise((done) => setTimeout(done, intervalMs));
  }
  fail(`배포 주소가 ${attempts}번 안에 정상 응답하지 않았습니다`);
}

async function main(argv: string[], env: Env): Promise<void> {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const built = resolve(root, "dist/worker/wrangler.json");
  const production = resolve(root, "dist/worker/wrangler.production.json");
  const [command, arg] = argv;
  if (command === "config") {
    const { url } = prepare(env, built, production);
    console.log(`ok    빌드 설정 확인: Worker ${WORKER_NAME}, D1 ${D1_BINDING}(${D1_DATABASE_NAME}), R2 바인딩 ${env.CLOUDFLARE_PHOTO_R2_BUCKET?.trim() ? "설정" : "생략"}, workers.dev 유지, Cron ${SYNTHETIC_CHECK_CRONS.join(", ")}, KV·routes 없음`);
    console.log(`ok    ${production} 작성: account_id ${env.CLOUDFLARE_ACCOUNT_ID?.trim().length}자, database_id ${env.CLOUDFLARE_D1_DATABASE_ID?.trim().length}자`);
    console.log(`ok    배포 주소 ${url}`);
    if (env.GITHUB_OUTPUT) writeFileSync(env.GITHUB_OUTPUT, `url=${url}\npublic_url=${PUBLIC_SITE_URL}\nconfig=${production}\n`, { flag: "a" });
  } else if (command === "deployed" && arg) {
    const version = checkDeployed(arg, workersDevUrl(env));
    console.log(`ok    ${WORKER_NAME} 새 버전 ${version} → ${workersDevUrl(env)}`);
    if (env.GITHUB_OUTPUT) writeFileSync(env.GITHUB_OUTPUT, `version=${version}\n`, { flag: "a" });
  } else if (command === "d1-target" && arg) {
    checkD1Target(arg, JSON.parse(readFileSync(production, "utf8")) as WorkerConfig);
    console.log(`ok    CLOUDFLARE_D1_DATABASE_ID가 이 계정의 ${D1_DATABASE_NAME} D1 하나와 일치`);
  } else if (command === "photo-guard" && arg && argv[2]) {
    guardPhotoDeployment(arg, argv[2], argv.slice(3));
  } else if (command === "deployments" && arg) {
    checkDeploymentsReadable(arg);
    console.log(`ok    Worker 토큰으로 ${WORKER_NAME} 배포 기록을 읽음`);
  } else if (command === "health") {
    await waitHealthy(workersDevUrl(env));
    await waitHealthy(PUBLIC_SITE_URL);
  } else {
    console.error("사용법: node scripts/deploy.ts config | deployments <list.json> | d1-target <list.json> | photo-guard <config> <before|after> <D1 위치 옵션> | deployed <wrangler-output-file> | health");
    process.exit(2);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2), process.env).catch((error) => {
    console.error(`FAIL  ${error instanceof DeployCheckError ? error.message : String(error)}`);
    process.exit(1);
  });
}
