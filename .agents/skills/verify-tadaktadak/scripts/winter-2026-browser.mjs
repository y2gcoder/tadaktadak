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
const totals = db.prepare(readFileSync(new URL("../../../../scripts/winter-2026-summary.sql", import.meta.url), "utf8"));
assert.equal(totals.get().rooms_created, 0, "새 시각 고정 서버에서 실행하세요");

const profile = mkdtempSync(join(tmpdir(), "tadak-visibility-"));
const chrome = spawn(chromium.executablePath(), [
  "--headless", "--remote-debugging-port=0", "--user-data-dir=" + profile, "--no-first-run", "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });
const exited = once(chrome, "exit");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const visitResponse = (page) => page.waitForResponse((res) => res.url().endsWith("/winter-2026-return") && res.status() === 204);

async function decorate(page) {
  await button(page, "트리").click();
  await button(page, "장식 달기").click();
  const canvas = page.getByRole("application", { name: "장식을 달 자리 고르기" });
  const saved = page.waitForResponse((res) => res.url().endsWith("/decorations") && res.status() === 201);
  await canvas.press("Enter");
  await saved;
  await page.getByRole("dialog", { name: "트리 꾸미기" }).press("Escape");
}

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
  await button(owner, "초대하기").click();
  const code = (await owner.locator(".room-panel--invite .room-code").innerText()).replaceAll(" ", "");
  await button(owner, "닫기").click();
  await friend.goto(base);
  await friend.locator("#entry-join").getByLabel("방 입장 코드 (숫자 8자리)").fill(code);
  await friend.locator("#entry-join").getByLabel("방에서 쓸 이름").fill("친구");
  await button(friend, "들어가기").click();
  await dismissWelcome(friend);
  await decorate(friend);
  await owner.bringToFront();
  await decorate(owner);
  await button(owner, "트리").click();
  await button(owner, "장식 달기").click();
  await owner.getByRole("button", { name: /^내 방울/ }).click();
  const deleted = owner.waitForResponse((res) => res.request().method() === "DELETE" && res.status() === 204);
  await button(owner, "떼기").click();
  await deleted;
  await owner.getByRole("dialog", { name: "트리 꾸미기" }).press("Escape");
  const counts = totals.get();
  assert.equal(counts.rooms_created, 1);
  assert.equal(counts.rooms_with_friends, 1);
  assert.equal(counts.eligible_memberships, 2);
  assert.equal(counts.rooms_decorated_together, 1);
  console.log("ok  두 사람이 장식을 달고 한 사람이 떼어도 공동 장식 방 1개");

  clock("open");
  const roomRead = (res) => res.url() === owner.url().replace("/rooms/", "/api/rooms/") && res.status() === 200;
  await owner.waitForResponse(roomRead);
  await owner.waitForResponse(roomRead);
  assert.equal(totals.get().returned_memberships, 0);
  console.log("ok  공개 뒤 열린 방이 두 번 자동 조회된 후 재방문 0명");

  const otherTab = await context.newPage();
  await otherTab.bringToFront();
  await owner.waitForFunction(() => document.visibilityState === "hidden");
  const restored = visitResponse(owner);
  await owner.bringToFront();
  await restored;
  assert.equal(totals.get().returned_memberships, 1);
  const reopened = visitResponse(owner);
  await owner.reload();
  await reopened;
  assert.equal(totals.get().returned_memberships, 1);
  console.log("ok  숨긴 거실로 돌아오면 1명, 같은 참여자의 새로고침 뒤에도 1명");

  const friendReturn = visitResponse(friend);
  await friend.reload();
  await friendReturn;
  assert.equal(totals.get().returned_memberships, 2);
  console.log("ok  친구도 방을 다시 열면 분모 2명 중 재방문 2명");
} finally {
  await browser?.close();
  chrome.kill();
  await exited;
  db.close();
  rmSync(profile, { recursive: true, force: true });
}
