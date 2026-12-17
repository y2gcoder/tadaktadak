#!/usr/bin/env node
// code·URL·쿠키 원문은 메모리 안에서만 비교한다. Playwright 오류에도 URL이 섞일 수 있어 단계만 출력한다.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { dismissWelcome } from "./dismiss-welcome.mjs";
import { dismissControlsGuide, standAtOwnStocking } from "./game-room.mjs";

const [base, shots, serverLog] = process.argv.slice(2);
if (!base || !shots || !serverLog || !process.env.PLAYWRIGHT_CORE) {
  console.error("사용법: PLAYWRIGHT_CORE=<dir> node invite-link-engines.mjs <base-url> <캡처-디렉터리> <server.log>");
  process.exit(2);
}
const { chromium, webkit } = await import(pathToFileURL(join(process.env.PLAYWRIGHT_CORE, "index.mjs")));
const collector = "https://sentry.invalid";
mkdirSync(shots, { recursive: true });

const button = (page, name) => page.getByRole("button", { name, exact: true });
const codeField = (page) => page.getByLabel("방 입장 코드 (숫자 8자리)");
const nameField = (page, section) => page.locator(section).getByLabel("방에서 쓸 이름");
const inviteCode = async (page) => (await page.locator(".room-panel--invite .room-code").textContent()).replaceAll(" ", "");

async function clipboardProbe(page, seed) {
  await page.evaluate((initialValue) => {
    const field = document.createElement("textarea");
    field.id = "clipboard-probe";
    field.value = initialValue ?? "";
    field.style.cssText = "position:fixed;top:0;left:0;font-size:16px";
    (document.querySelector("dialog[open]") ?? document.body).append(field);
    field.focus({ preventScroll: true });
    if (initialValue) field.select();
  }, seed);
  await page.keyboard.press(seed ? "ControlOrMeta+C" : "ControlOrMeta+V");
  return page.locator("#clipboard-probe").evaluate((field) => {
    const value = field.value;
    field.remove();
    return value;
  });
}

async function verify(browser, engine, width, height) {
  const tag = `${engine} ${width}x${height}`;
  const contexts = [];
  let stage = "방 만들기";
  const makePage = async () => {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true });
    contexts.push(context);
    if (engine === "Chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    return page;
  };
  const activate = async (target) => {
    if (width === 390) await target.tap();
    else {
      await target.focus();
      await target.press("Enter");
    }
  };
  const ok = (label) => console.log(`ok    ${tag} ${label}`);
  try {
    const owner = await makePage();
    await owner.addInitScript(() => {
      window.inviteShareProbe = { mode: "share", calls: [] };
      Object.defineProperties(navigator, {
        canShare: { configurable: true, value: () => true },
        share: { configurable: true, value: async (data) => {
          const { mode, calls } = window.inviteShareProbe;
          calls.push({ data, active: navigator.userActivation.isActive });
          if (mode === "cancel") throw new DOMException("cancelled", "AbortError");
          if (mode === "blocked") throw new DOMException("blocked", "NotAllowedError");
        } },
      });
    });
    await owner.goto(base);
    await nameField(owner, "#entry-create").fill("테스트방장");
    await activate(button(owner, "방 만들기"));
    await dismissWelcome(owner, activate);
    await dismissControlsGuide(owner, activate);
    await standAtOwnStocking(owner, "테스트방장");
    const roomUrl = owner.url();
    await activate(button(owner, "초대하기"));
    await owner.evaluate(() => document.fonts.ready.then(() => true));
    const firstCode = await inviteCode(owner);
    assert.ok(/^[0-9]{8}$/.test(firstCode));
    const firstLink = `${base}/#invite=${firstCode}`;

    stage = "공유 API, 취소, 실패 안내";
    const share = button(owner, "초대 링크 공유");
    const copy = button(owner, "링크 복사");
    for (const control of [share, copy]) {
      const rect = await control.boundingBox();
      assert.ok(rect && rect.width >= 44 && rect.height >= 44 && rect.y >= 0 && rect.y + rect.height <= height);
    }
    await activate(share);
    await owner.evaluate(() => { window.inviteShareProbe.mode = "cancel"; });
    await activate(share);
    const calls = await owner.evaluate(() => window.inviteShareProbe.calls);
    assert.ok(calls.length === 2 && calls.every(({ data, active }) =>
      active && JSON.stringify(data) === JSON.stringify({ title: "타닥타닥", url: firstLink }),
    ));
    await owner.waitForFunction(() => document.querySelector(".invite-link-error")?.textContent === "");
    await owner.evaluate(() => { window.inviteShareProbe.mode = "blocked"; });
    await activate(share);
    await owner.getByText("공유 메뉴를 열지 못했어요. 링크를 복사해 보내 주세요.").waitFor();
    await owner.evaluate(() => { window.inviteShareProbe.mode = "share"; });
    await activate(share);
    await owner.screenshot({ path: join(shots, `${engine}-${width}-invite.png`), mask: [owner.locator(".room-code")], maskColor: "#574651" });
    ok(stage);

    async function copyLink(expected, mode) {
      stage = `${mode} 링크 복사 버튼 활성화`;
      await owner.bringToFront();
      await copy.waitFor();
      await clipboardProbe(owner, "clipboard-sentinel");
      await activate(copy);
      stage = `${mode} 링크 복사 결과`;
      const status = owner.locator(".invite-link-actions .copy-status [role=status]");
      await status.filter({ hasText: /복사/ }).waitFor();
      assert.ok(await status.textContent() === "초대 링크를 복사했어요.");
      stage = `${mode} 링크 실제 붙여넣기`;
      await activate(button(owner, "닫기"));
      await owner.locator(".room-panel--invite").waitFor({ state: "detached" });
      assert.ok(await clipboardProbe(owner) === expected);
    }
    await copyLink(firstLink, "기본");
    await owner.evaluate(() => {
      Object.defineProperty(navigator, "share", { value: undefined });
      navigator.clipboard.writeText = () => Promise.reject(new DOMException("blocked", "NotAllowedError"));
    });
    await activate(button(owner, "초대하기"));
    assert.ok(await share.count() === 0);
    await copyLink(firstLink, "공유 미지원·권한 거부");
    await owner.evaluate(() => { Object.defineProperty(navigator, "clipboard", { value: undefined }); });
    await activate(button(owner, "초대하기"));
    await copyLink(firstLink, "HTTP API 제약");
    ok("링크 복사와 공유 미지원·클립보드 권한 거부·HTTP의 대체 수단");

    stage = "수신 화면 자동 채움, 명시적 입장, 동일 참여자 유지";
    const friend = await makePage();
    const requests = [];
    const envelopes = [];
    let joinCount = 0;
    await friend.context().route((url) => url.origin !== base, async (route) => {
      const request = route.request();
      if (new URL(request.url()).origin !== collector) return route.abort();
      envelopes.push({ url: request.url(), body: request.postData(), headers: await request.allHeaders() });
      await route.fulfill({ status: 200, body: "{}", headers: { "access-control-allow-origin": "*" } });
    });
    friend.context().on("request", (request) => {
      const url = request.url();
      requests.push({ url, referer: request.headers().referer ?? "" });
      if (url === base + "/api/rooms/join" && request.method() === "POST") joinCount++;
    });

    async function checkLanding(code) {
      await friend.waitForFunction(() => location.hash === "#entry-join");
      assert.ok(await codeField(friend).inputValue() === code);
      assert.ok(await nameField(friend, "#entry-join").inputValue() === "");
      await friend.waitForFunction(() => document.activeElement === document.querySelector("#entry-join h2"));
      const rect = await codeField(friend).boundingBox();
      assert.ok(rect && rect.y >= 0 && rect.y + rect.height <= height);
      assert.ok(await friend.evaluate((value) => !JSON.stringify(history.state).includes(value), code));
    }

    await friend.goto(firstLink);
    await checkLanding(firstCode);
    await friend.screenshot({ path: join(shots, `${engine}-${width}-receive.png`), mask: [codeField(friend)], maskColor: "#574651" });
    assert.ok(joinCount === 0 && envelopes.length === 0);
    await nameField(friend, "#entry-join").fill("테스트친구");
    await activate(button(friend, "들어가기"));
    await dismissWelcome(friend, activate);
    await dismissControlsGuide(friend, activate);
    await standAtOwnStocking(friend, "테스트친구");
    assert.ok(friend.url() === roomUrl && joinCount === 1);
    await friend.goBack();
    await friend.waitForFunction(() => document.activeElement === document.querySelector("#entry-join h2"));
    assert.ok(await codeField(friend).inputValue() === "" && new URL(friend.url()).hash === "#entry-join");
    // 이어서 들어가기 목록 위로 해시가 다시 열린 경우에도 같은 폼으로 이동한다.
    await friend.getByRole("heading", { name: "이어서 들어가기" }).waitFor();
    await friend.evaluate((link) => { location.hash = new URL(link).hash; }, firstLink);
    await checkLanding(firstCode);
    await nameField(friend, "#entry-join").fill("다른이름");
    await activate(button(friend, "들어가기"));
    await standAtOwnStocking(friend, "테스트친구");
    await button(friend, "참여자 2명").waitFor();
    assert.ok(joinCount === 2);
    ok(stage);

    stage = "코드 형식 오류, 코드 교체 후 예전 링크 거절과 새 링크 입장, 수동 입장";
    await activate(button(owner, "초대하기"));
    await activate(button(owner, "코드 바꾸기"));
    await activate(button(owner.locator(".room-management-dialog"), "코드 바꾸기"));
    await owner.getByText("입장 코드를 바꿨어요.").waitFor();
    const newCode = await inviteCode(owner);
    assert.ok(newCode !== firstCode && /^[0-9]{8}$/.test(newCode));
    const newLink = `${base}/#invite=${newCode}`;
    await copyLink(newLink, "교체 뒤");

    stage = "코드 형식 오류, 코드 교체 후 예전 링크 거절과 새 링크 입장, 수동 입장";
    const other = await makePage();
    await other.goto(base + "/#invite=%ZZ-12345678");
    await other.getByText("초대 링크의 코드가 올바르지 않아요. 입장 코드를 직접 입력해 주세요.").waitFor();
    assert.ok(await codeField(other).inputValue() === "" && new URL(other.url()).hash === "#entry-join");
    await other.goto(firstLink);
    await other.waitForFunction(() => location.hash === "#entry-join");
    assert.ok(await codeField(other).inputValue() === firstCode);
    await nameField(other, "#entry-join").fill("테스트새친구");
    await activate(button(other, "들어가기"));
    await other.getByText("이 코드로 열리는 방이 없어요. 코드를 다시 확인해 주세요.").waitFor();
    await other.goto(newLink);
    await other.waitForFunction(() => location.hash === "#entry-join");
    assert.ok(await codeField(other).inputValue() === newCode && await nameField(other, "#entry-join").inputValue() === "");
    await nameField(other, "#entry-join").fill("테스트새친구");
    await activate(button(other, "들어가기"));
    await dismissWelcome(other, activate);
    await dismissControlsGuide(other, activate);
    await standAtOwnStocking(other, "테스트새친구");
    const manual = await makePage();
    await manual.goto(base + "/");
    await codeField(manual).fill(newCode);
    await nameField(manual, "#entry-join").fill("테스트수동");
    await activate(button(manual, "들어가기"));
    await dismissWelcome(manual, activate);
    await dismissControlsGuide(manual, activate);
    await standAtOwnStocking(manual, "테스트수동");
    await button(manual, "참여자 4명").waitFor();
    ok(stage);

    stage = "요청 URL·Referer·서버 로그·Sentry envelope 비노출";
    assert.ok(envelopes.length === 0);
    await friend.goto(firstLink);
    await checkLanding(firstCode);
    await friend.route(base + "/api/rooms", (route) => route.abort("failed"));
    await nameField(friend, "#entry-create").fill("관측확인");
    const sent = friend.waitForResponse((response) => new URL(response.url()).origin === collector);
    await activate(button(friend, "방 만들기"));
    await sent;
    assert.ok(envelopes.length === 1);
    const [envelope] = envelopes;
    assert.ok(!envelope.headers.referer && !envelope.headers.cookie && !envelope.headers.authorization);
    const raw = JSON.stringify(envelope);
    const log = readFileSync(serverLog, "utf8");
    assert.ok(envelope.body?.includes("Room creation response unavailable"));
    assert.ok([firstCode, newCode, "#invite=", "관측확인", "테스트친구", roomUrl, "tadak_session"].every((value) => !raw.includes(value)));
    assert.ok([firstCode, newCode, "#invite="].every((value) =>
      !log.includes(value) && requests.every(({ url, referer }) => !url.includes(value) && !referer.includes(value)),
    ));
    ok(stage);
    return true;
  } catch (error) {
    console.error(`FAIL  ${tag} ${stage} (${error.name})`);
    return false;
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
}

for (const [engine, launcher] of [["Chromium", chromium], ["WebKit", webkit]]) {
  const browser = await launcher.launch();
  try {
    console.log(`${engine} ${browser.version()}`);
    for (const [width, height] of [[390, 844], [320, 568]]) {
      if (!await verify(browser, engine, width, height)) process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}
