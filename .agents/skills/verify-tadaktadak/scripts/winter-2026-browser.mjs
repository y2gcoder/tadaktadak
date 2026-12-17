import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dismissWelcome } from "./dismiss-welcome.mjs";
import { dismissControlsGuide } from "./game-room.mjs";

const [run] = process.argv.slice(2);
const core = process.env.PLAYWRIGHT_CORE;
assert.ok(run && core, "사용법: PLAYWRIGHT_CORE=<dir> node winter-2026-browser.mjs <clock.sh 실행 디렉터리>");
const { chromium } = await import(pathToFileURL(join(core, "index.mjs")));
const helper = fileURLToPath(new URL("./clock.sh", import.meta.url));
execFileSync(helper, ["doctor", run]);
const clock = (time) => execFileSync(helper, ["clock", run, time]);
const base = "http://127.0.0.1:" + readFileSync(join(run, "port"), "utf8").trim();
const pid = readFileSync(join(run, "server.pid"), "utf8").trim();
const dbPath = execFileSync("lsof", ["-p", pid, "-Fn"], { encoding: "utf8" }).split("\n")
  .find((line) => /^n.*\/tadak-clock\.[^/]+\/d1\.sqlite$/.test(line))?.slice(1);
assert.ok(dbPath);
const db = new DatabaseSync(dbPath, { readOnly: true });
const report = (name) => db.prepare(readFileSync(new URL(`../../../../scripts/${name}`, import.meta.url), "utf8"));
const totals = report("winter-2026-summary.sql");
const returns = report("winter-2026-returns.sql");
assert.equal(totals.get().rooms_created, 0, "새 시각 고정 서버에서 실행하세요");

const profile = mkdtempSync(join(tmpdir(), "tadak-visibility-"));
const chrome = spawn(chromium.executablePath(), [
  "--headless", "--remote-debugging-port=0", "--user-data-dir=" + profile, "--no-first-run", "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });
const exited = once(chrome, "exit");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const visitResponse = (page) => page.waitForResponse((res) => res.url().endsWith("/winter-2026-return") && res.status() === 204);

let browser;
try {
  const lines = createInterface({ input: chrome.stderr });
  for await (const line of lines) {
    const endpoint = line.match(/^DevTools listening on (ws:\/\/\S+)/)?.[1];
    if (endpoint) {
      // Playwright의 기본 초점 에뮬레이션을 끄면 실제 탭 전환이 visibilitychange를 일으킨다.
      browser = await chromium.connectOverCDP(endpoint, { noDefaults: true });
      break;
    }
  }
  assert.ok(browser, "Chrome 디버깅 연결 실패");
  const context = browser.contexts()[0];
  const owner = context.pages()[0];
  await owner.setViewportSize({ width: 390, height: 844 });
  const friend = await browser.newPage({ viewport: { width: 320, height: 568 } });
  clock("pre");
  await owner.goto(base);
  await owner.locator("#entry-create").getByLabel("방에서 쓸 이름").fill("방장");
  await button(owner, "방 만들기").click();
  await dismissWelcome(owner);
  // 집계 여정이라 터치가 없는 창에서 마우스로 누른다. 환영창 뒤에 뜨는 조작 안내도 같은 방법으로 닫는다.
  await dismissControlsGuide(owner, (target) => target.click());
  await button(owner, "초대하기").click();
  const code = (await owner.locator(".room-panel--invite .room-code").innerText()).replaceAll(" ", "");
  await button(owner, "닫기").click();
  await friend.goto(base);
  await friend.locator("#entry-join").getByLabel("방 입장 코드 (숫자 8자리)").fill(code);
  await friend.locator("#entry-join").getByLabel("방에서 쓸 이름").fill("친구");
  await button(friend, "들어가기").click();
  await dismissWelcome(friend);
  await dismissControlsGuide(friend, (target) => target.click());
  await owner.bringToFront();
  await owner.reload();
  await button(owner, "초대하기").waitFor();
  const counts = totals.get();
  assert.equal(counts.rooms_created, 1);
  assert.equal(counts.rooms_with_friends, 1);
  assert.equal(counts.rooms_with_friends_rate, 1);
  assert.equal(returns.get().eligible_memberships, 2);
  console.log("ok  생성 방 1개, 친구 입장 방 1개, 공개 전 멤버십 2개");

  let returnRequests = 0;
  owner.on("request", (request) => {
    if (request.url().endsWith("/winter-2026-return")) returnRequests++;
  });
  clock("open");
  const roomRead = (res) => res.url() === owner.url().replace("/rooms/", "/api/rooms/") && res.status() === 200;
  await owner.waitForResponse(roomRead);
  await owner.waitForResponse(roomRead);
  assert.equal(returnRequests, 0);
  assert.equal(returns.get().returned_memberships, 0);
  console.log("ok  공개 뒤 열린 방이 두 번 자동 조회된 후 재방문 0명");

  const otherTab = await context.newPage();
  await otherTab.bringToFront();
  await owner.waitForFunction(() => document.visibilityState === "hidden");
  const restored = visitResponse(owner);
  await owner.bringToFront();
  await restored;
  assert.equal(returns.get().returned_memberships, 1);
  const reopened = visitResponse(owner);
  await owner.reload();
  await reopened;
  assert.equal(returns.get().returned_memberships, 1);
  console.log("ok  숨긴 거실로 돌아오면 1명, 같은 참여자의 새로고침 뒤에도 1명");

  const friendReturn = visitResponse(friend);
  await friend.reload();
  await friendReturn;
  assert.equal(returns.get().returned_memberships, 2);
  assert.equal(returns.get().membership_return_rate, 1);
  console.log("ok  친구도 방을 다시 열면 분모 2명 중 재방문 2명");
} finally {
  await browser?.close();
  chrome.kill();
  await exited;
  db.close();
  rmSync(profile, { recursive: true, force: true });
}
