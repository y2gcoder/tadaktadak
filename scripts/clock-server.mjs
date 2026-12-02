#!/usr/bin/env node
// 검증 전용 로컬 서버: 서버 시각을 정해 둔 채로 실제 화면 여정을 브라우저로 확인한다(카드 공개 전후).
//   mise run build && mise exec -- node scripts/clock-server.mjs [port] [clock-file]
// 빌드한 Worker(dist/worker/index.js)와 정적 자산(dist/client)을 그대로 쓰고, D1 자리에는 migrations/를 모두 적용한
// 임시 SQLite와 로컬 R2(끝나면 삭제)를 붙인다. 개발 DB(.wrangler/state)는 건드리지 않는다.
// 서버 시각: clock-file(기본: 임시 디렉터리의 clock)에 ISO 시각(예: 2026-12-24T15:00:00.000Z)을 쓰면 요청마다 그 값을 읽는다.
// 파일이 비어 있으면 실제 시각이다. 이 스크립트는 127.0.0.1에만 열고 배포물에 들어가지 않는다. Worker에는 시각을 받는 경로가 없다.
// 요청·응답 본문은 출력하지 않는다.
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { getPlatformProxy } from "wrangler";
import { openClockD1 } from "./lib/clock-d1.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const client = join(root, "dist/client");
const workerPath = join(root, "dist/worker/index.js");
if (!existsSync(workerPath) || !existsSync(join(client, "index.html"))) {
  console.error("먼저 mise run build로 dist를 만드세요");
  process.exit(2);
}

const port = Number(process.argv[2] ?? 5299);
const dir = mkdtempSync(join(tmpdir(), "tadak-clock."));
const clockFile = process.argv[3] ?? join(dir, "clock");
if (!existsSync(clockFile)) writeFileSync(clockFile, "");

function clock() {
  const value = readFileSync(clockFile, "utf8").trim();
  if (!value) return new Date().toISOString();
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) throw new Error("clock-file에는 밀리초까지 있는 UTC ISO 시각을 쓰세요");
  return value;
}

const { db, binding } = openClockD1(clock, join(dir, "d1.sqlite"));
const { default: worker } = await import(workerPath);
const platform = await getPlatformProxy({ configPath: join(root, "wrangler.jsonc"), persist: false, remoteBindings: false, envFiles: [] });
const env = { DB: binding, PHOTO_DETAILS: platform.env.PHOTO_DETAILS };
const types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png",
  ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".svg": "image/svg+xml",
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    if (url.pathname.startsWith("/api/")) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) if (typeof value === "string") headers.set(name, value);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const response = await worker.fetch(new Request(url, { method: req.method, headers, body }), env);
      const out = {};
      response.headers.forEach((value, name) => { if (name !== "set-cookie") out[name] = value; });
      const cookies = response.headers.getSetCookie();
      if (cookies.length) out["set-cookie"] = cookies;
      res.writeHead(response.status, out).end(Buffer.from(await response.arrayBuffer()));
      console.log(req.method, url.pathname, response.status);
      return;
    }
    // 정적 자산. 없는 경로는 wrangler.jsonc의 single-page-application처럼 index.html을 준다.
    let file = normalize(join(client, url.pathname));
    if (!file.startsWith(client) || !existsSync(file) || statSync(file).isDirectory()) file = join(client, "index.html");
    res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  } catch (error) {
    console.error("검증 서버 오류", req.method, String(error));
    res.writeHead(500).end();
  }
});

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
  await platform.dispose();
  process.exit(0);
}
process.prependListener("SIGINT", shutdown);
process.prependListener("SIGTERM", shutdown);

server.listen(port, "127.0.0.1", () => {
  console.log(`http://127.0.0.1:${port}/  서버 시각 파일: ${clockFile}`);
});
