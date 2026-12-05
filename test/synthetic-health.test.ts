import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// scripts/synthetic-health.sh(운영 합성 확인 판정)를 127.0.0.1 스텁 서버에 대해 실제 curl과 node 본문 판정으로 실행한다.
// 재확인 대기는 0초로 줄인다. 요청 전체 제한은 상위 환경 값을 비워 기본값(15초)을 쓰고, 시간 초과 시험에서만 1초로 줄인다.

type Handler = (req: IncomingMessage, res: ServerResponse, n: number) => void;

const json = (status: number, body: string): Handler => (_req, res) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(body);
};
const OK = json(200, '{"ok":true,"worker":"ok","d1":{"ok":true}}');

async function withServer<T>(handler: Handler, run: (base: string, requests: () => number) => Promise<T>): Promise<T> {
  let n = 0;
  const server = createServer((req, res) => handler(req, res, ++n));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    return await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, () => n);
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
}

function runCheck(base: string, env: Record<string, string> = {}): Promise<{ code: number; out: string }> {
  return new Promise((done) => {
    execFile(
      "bash",
      ["scripts/synthetic-health.sh", base],
      { env: { ...process.env, GITHUB_STEP_SUMMARY: "", GITHUB_OUTPUT: "", SYNTHETIC_RECHECK_SECONDS: "0", SYNTHETIC_MAX_TIME_SECONDS: "", ...env } },
      (error, stdout, stderr) => done({ code: error ? Number(error.code) : 0, out: stdout + stderr }),
    );
  });
}

// 판정 줄만 뽑는다(시각 제외).
const verdicts = (out: string) => out.trim().split("\n").map((line) => line.replace(/^\S+ /, ""));

async function expectCheck(handler: Handler, code: number, lines: string[], env?: Record<string, string>) {
  await withServer(handler, async (base) => {
    const result = await runCheck(base, env);
    assert.equal(result.code, code, result.out);
    assert.deepEqual(verdicts(result.out), lines);
    assert.ok(!result.out.includes("127.0.0.1") && !result.out.includes('"ok"'), "주소나 본문이 출력됐다");
  });
}

const twice = (verdict: string) => ["check=1 " + verdict, "result=retry-in-0s", "check=2 " + verdict, "result=fail(2-consecutive)"];

test("정상 응답이면 첫 점검에서 0으로 끝난다", () => expectCheck(OK, 0, ["check=1 http=200 verdict=ok", "result=ok"]));

test("첫 점검이 실패하고 재확인이 정상이면 회복으로 0", () =>
  expectCheck((req, res, n) => (n === 1 ? json(503, '{"ok":false}') : OK)(req, res, n), 0, [
    "check=1 http=503 verdict=fail",
    "result=retry-in-0s",
    "check=2 http=200 verdict=ok",
    "result=recovered",
  ]));

test("두 번 연속 실패하면 1로 끝나고 GITHUB_OUTPUT에 result=fail을 쓴다", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tadak-synthetic-"));
  try {
    const output = join(dir, "output");
    await expectCheck(json(503, '{"ok":false}'), 1, twice("http=503 verdict=fail"), { GITHUB_OUTPUT: output });
    assert.equal(readFileSync(output, "utf8"), "result=fail\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("200과 ok:true를 보낸 뒤 Content-Length보다 일찍 끊기면 전송 실패(curl 18)", () =>
  expectCheck(
    (_req, res) => {
      res.writeHead(200, { "content-type": "application/json", "content-length": "100" });
      res.write('{"ok":true}', () => res.destroy());
    },
    1,
    twice("http=200 verdict=fail(curl=18)"),
  ));

test("200과 ok:true를 보낸 뒤 응답을 끝내지 않으면 시간 초과(curl 28)", () =>
  expectCheck(
    (_req, res) => {
      res.writeHead(200, { "content-type": "application/json", "content-length": "100" });
      res.write('{"ok":true}');
    },
    1,
    twice("http=200 verdict=fail(curl=28)"),
    { SYNTHETIC_MAX_TIME_SECONDS: "1" },
  ));

test("JSON 값이 여러 개면 마지막 값이 ok:true여도 실패", () =>
  expectCheck(json(200, '{"ok":false}\n{"ok":true}'), 1, twice("http=200 verdict=fail(ok!=true)")));

for (const [name, body] of [
  ["ok가 문자열", '{"ok":"true"}'],
  ["객체가 아닌 배열", '[{"ok":true}]'],
  ["JSON이 아님", "ok"],
  ["빈 본문", ""],
  ["표준 JSON이 아닌 NaN을 담음", '{"ok":true,"n":NaN}'],
  ["표준 JSON이 아닌 +1을 담음", '{"ok":true,"n":+1}'],
] as const) {
  test(`본문이 ${name}이면 실패`, () => expectCheck(json(200, body), 1, twice("http=200 verdict=fail(ok!=true)")));
}

test("리디렉션은 따라가지 않고 실패", () =>
  expectCheck((_req, res) => { res.writeHead(302, { location: "/elsewhere" }); res.end(); }, 1, twice("http=302 verdict=fail")));

test("요약·출력 파일을 쓸 수 없어도 정상 판정과 종료 코드 0은 그대로", () =>
  expectCheck(OK, 0, ["check=1 http=200 verdict=ok", "result=ok"], {
    GITHUB_STEP_SUMMARY: "/nonexistent-dir/summary.md",
    GITHUB_OUTPUT: "/nonexistent-dir/output",
  }));

test("두 번 연속 실패에서 출력 파일을 쓸 수 없어도 종료 코드 1은 그대로", () =>
  expectCheck(json(503, '{"ok":false}'), 1, twice("http=503 verdict=fail"), { GITHUB_OUTPUT: "/nonexistent-dir/output" }));

test("임시 파일을 만들지 못하면 요청 없이 준비 오류 2", async () => {
  // PATH 맨 앞에 항상 실패하는 mktemp를 둔다(macOS mktemp는 TMPDIR이 없어도 기본 위치로 대신 만든다).
  const bin = mkdtempSync(join(tmpdir(), "tadak-synthetic-bin-"));
  try {
    writeFileSync(join(bin, "mktemp"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    await withServer(OK, async (base, requests) => {
      const result = await runCheck(base, { PATH: `${bin}:${process.env.PATH}` });
      assert.equal(result.code, 2, result.out);
      assert.match(result.out, /준비 오류/);
      assert.equal(requests(), 0);
    });
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});

test("요약 파일에 판정 줄을 남긴다", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tadak-synthetic-"));
  try {
    const summary = join(dir, "summary.md");
    await expectCheck(OK, 0, ["check=1 http=200 verdict=ok", "result=ok"], { GITHUB_STEP_SUMMARY: summary });
    assert.deepEqual(verdicts(readFileSync(summary, "utf8").replaceAll("- ", "")), ["check=1 http=200 verdict=ok", "result=ok"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("경로가 붙은 주소나 잘못된 설정은 사용법 오류 2이고 result를 쓰지 않는다", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tadak-synthetic-"));
  try {
    const output = join(dir, "output");
    for (const [base, env] of [
      ["http://127.0.0.1:9/api", {}],
      ["http://127.0.0.1:9?x=1", {}],
      ["http://127.0.0.1:9", { SYNTHETIC_RECHECK_SECONDS: "abc" }],
      ["http://127.0.0.1:9", { SYNTHETIC_MAX_TIME_SECONDS: "0" }],
    ] as const) {
      const result = await runCheck(base, { ...env, GITHUB_OUTPUT: output });
      assert.equal(result.code, 2, `${base} ${JSON.stringify(env)}`);
    }
    assert.throws(() => readFileSync(output, "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
