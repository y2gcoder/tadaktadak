#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { dismissWelcome } from "./dismiss-welcome.mjs";
import { createRoomMap, dismissControlsGuide, examine, GUIDE_TITLE, heroOf, SPAWN, standAtOwnStocking } from "./game-room.mjs";

const [base, evidence] = process.argv.slice(2);
assert.ok(base && evidence && process.env.PLAYWRIGHT_CORE,
  "사용법: PLAYWRIGHT_CORE=<dir> node welcome-engines.mjs <base-url> <증거-디렉터리>");
const { chromium, webkit } = await import(pathToFileURL(join(process.env.PLAYWRIGHT_CORE, "index.mjs")));
mkdirSync(evidence, { recursive: true });

const welcomeTitle = "겨울 거실에 온 걸 환영해요";
const copiedMessage = "복사했어요. 나만 보는 곳에 붙여넣어 두세요.";
const loadingMessage = "개인 코드를 불러오는 중…";
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const welcome = (page) => page.getByRole("dialog", { name: welcomeTitle, exact: true });
const guide = (page) => page.getByRole("dialog", { name: GUIDE_TITLE, exact: true });
const guideCount = (page) => page.locator(".winter-room__guide").count();
const map = createRoomMap(1);
const nameField = (page, section) => page.locator(section).getByLabel("방에서 쓸 이름");
const joinCodeField = (page) => page.getByLabel("방 입장 코드 (숫자 8자리)");
const roomHeading = (page) => page.getByRole("heading", { name: "겨울 거실", exact: true });
const personalCodeField = (page) => page.getByLabel("내 개인 코드 (영문·숫자 12자리)");
const focusIsOn = (locator) => locator.evaluate((node) => node === document.activeElement);

async function clipboardProbe(page, seed) {
  const field = page.locator("#clipboard-probe");
  await page.evaluate((value) => {
    const input = document.createElement("textarea");
    input.id = "clipboard-probe";
    input.value = value ?? "";
    input.style.cssText = "position:fixed;inset:0 auto auto 0;font-size:16px";
    (document.querySelector("dialog[open]") ?? document.body).append(input);
    input.focus({ preventScroll: true });
    if (value) input.select();
  }, seed);
  await page.keyboard.press(seed ? "ControlOrMeta+C" : "ControlOrMeta+V");
  return field.evaluate((node) => {
    const value = node.value;
    node.remove();
    return value;
  });
}

async function verify(browser, engine, width, height) {
  const tag = `${engine}-${width}x${height}`;
  const contexts = [];
  let stage = "방 만들기";
  const setStage = (label) => { stage = label; };
  const ok = () => console.log(`ok    ${tag} ${stage}`);
  const activate = async (target) => {
    if (width === 390) await target.tap();
    else {
      await target.focus();
      await target.press("Enter");
    }
  };
  const pageFor = async () => {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true });
    contexts.push(context);
    if (engine === "Chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", () => { pageErrors++; });
    return page;
  };
  let pageErrors = 0;

  // 그 참여자로 거실이 열렸고 환영창도 조작 안내도 없다. 둘 다 거실과 같은 렌더에 그려지므로 캐릭터가 보일 때 바로 센다.
  async function roomWithoutWelcome(page, name) {
    await page.locator(".winter-room__hero").waitFor();
    assert.equal(await page.locator(".room-panel--welcome").count(), 0);
    assert.equal(await guideCount(page), 0);
    assert.equal(await page.evaluate(async () => (await (await fetch("/api" + location.pathname)).json()).me.name), name);
  }

  // 모달(환영창·조작 안내)이 열린 동안에는 패드도 방향키도 캐릭터를 움직이지도 돌리지도 못한다. 패드는 모달 뒤에 있어
  // 대화창 상자에 가리지 않은 패드만 그 자리를 손가락으로 탭하고(가린 자리를 탭하면 대화창 버튼이 눌린다), 네 패드 모두에
  // 화면 읽기 프로그램의 두 번 탭과 같은 click을 보낸다.
  async function cannotWalk(page) {
    const open = await page.locator("dialog[open]").last().boundingBox();
    const inside = (x, y) => x >= open.x && x <= open.x + open.width && y >= open.y && y <= open.y + open.height;
    for (const direction of ["up", "down", "left", "right"]) {
      const pad = page.locator(`.winter-room__pad-button--${direction}`);
      const box = await pad.boundingBox();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      if (!inside(x, y)) await page.touchscreen.tap(x, y);
      await pad.dispatchEvent("click");
    }
    await page.keyboard.press("ArrowLeft");
    assert.deepEqual(await heroOf(page), SPAWN);
  }

  async function evidenceFor(page, label, scope) {
    await page.evaluate(() => document.fonts.ready.then(() => null));
    await page.screenshot({ path: join(evidence, `${tag}-${label}.png`), mask: [page.locator(".room-code, .personal-code-value:not(:has(.visually-hidden))")] });
    const snapshot = await scope.ariaSnapshot();
    assert.ok(!/\b[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}\b/.test(snapshot));
    writeFileSync(join(evidence, `${tag}-${label}.txt`), snapshot);
  }

  try {
    const owner = await pageFor();
    const roomRequests = "**/api/rooms/*";
    const roomResponse = Promise.withResolvers();
    await owner.route(roomRequests, async (route) => {
      await roomResponse.promise;
      await route.continue();
    });
    await owner.goto(base);
    await nameField(owner, "#entry-create").fill("테스트방장");
    await activate(button(owner, "방 만들기"));
    await owner.getByText("방을 여는 중…", { exact: true }).waitFor();
    assert.equal(await welcome(owner).count(), 0);
    roomResponse.resolve();
    const dialog = welcome(owner);
    await dialog.waitFor();
    await owner.unroute(roomRequests);
    const roomUrl = owner.url();
    const roomApi = new URL("/api" + new URL(roomUrl).pathname, base).href;
    assert.ok(await dialog.evaluate((node) => node.matches(":modal")));
    assert.ok(await focusIsOn(dialog.getByRole("heading", { name: welcomeTitle })));
    assert.equal(await guideCount(owner), 0);
    await owner.locator(".winter-room__examine").evaluate((node) => node.focus());
    assert.ok(await focusIsOn(dialog.getByRole("heading", { name: welcomeTitle })));
    const door = await owner.locator(".room-door").boundingBox();
    await owner.touchscreen.tap(door.x + door.width / 2, door.y + door.height / 2);
    assert.equal(owner.url(), roomUrl);
    await dialog.waitFor();
    const copy = button(dialog, "개인 코드 복사");
    const explore = button(dialog, "거실 둘러보기");
    await copy.waitFor();
    const panelBox = await dialog.boundingBox();
    assert.ok(panelBox.x >= 0 && panelBox.x + panelBox.width <= width && panelBox.y >= 0 && panelBox.y + panelBox.height <= height);
    for (const control of [button(dialog, "보기"), copy, explore]) {
      assert.ok((await control.boundingBox()).height >= 44);
    }
    await evidenceFor(owner, "01-masked", dialog);
    for (let step = 0; step < 5; step++) {
      await owner.keyboard.press("Tab");
      assert.ok(await dialog.evaluate((node) => node.contains(document.activeElement) || document.activeElement === document.body));
    }
    assert.equal(await owner.locator(".room-menu__notice, [data-fresh]").count(), 0);
    await cannotWalk(owner);
    setStage("방 만들기와 느린 거실 로드, 모달 제목 초점, 배경 차단(걷기 없음), 환영창 중 조작 안내 없음, 44px 버튼");
    ok();

    setStage("보기·가리기, 정상·권한 거부·Clipboard API 없는 복사와 실제 붙여넣기");
    await activate(button(dialog, "보기"));
    const personal = await dialog.locator(".personal-code-value").textContent();
    assert.ok(/^[A-Z0-9]{4}(?:-[A-Z0-9]{4}){2}$/.test(personal));
    await activate(button(dialog, "가리기"));
    assert.ok(!(await dialog.ariaSnapshot()).includes(personal));
    assert.ok(!(await dialog.innerHTML()).includes(personal));
    let pasted;
    for (const mode of ["normal", "denied", "missing"]) {
      await clipboardProbe(owner, "tadak-clipboard-before");
      if (mode === "denied") {
        await owner.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new DOMException("denied", "NotAllowedError")); });
      }
      if (mode === "missing") {
        await owner.evaluate(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined }); });
      }
      await activate(copy);
      await dialog.locator('[role="status"]').filter({ hasText: copiedMessage }).waitFor();
      pasted = await clipboardProbe(owner);
      assert.ok(pasted === personal);
    }
    await evidenceFor(owner, "02-copied", dialog);
    ok();

    setStage("클립보드와 대체 복사 모두 실패해도 둘러보기 가능");
    await owner.evaluate(() => { document.execCommand = () => false; });
    await activate(copy);
    await dialog.locator('[role="status"]').filter({ hasText: "복사하지 못했어요." }).waitFor();
    await evidenceFor(owner, "03-copy-failed", dialog);
    ok();

    setStage("둘러보기 뒤 조작 안내(모달, 알겠어요 초점, 걷기 없음), 알겠어요 탭으로 닫으면 거실 제목 초점");
    await dismissWelcome(owner, activate);
    const ownerGuide = guide(owner);
    await ownerGuide.waitFor();
    assert.ok(await ownerGuide.evaluate((node) => node.matches(":modal")));
    assert.ok(await focusIsOn(button(ownerGuide, "알겠어요")));
    await cannotWalk(owner);
    await evidenceFor(owner, "03b-controls-guide", ownerGuide);
    await dismissControlsGuide(owner);
    assert.ok(await focusIsOn(roomHeading(owner)));
    ok();

    setStage("트리 안내 한 줄, 패드로 트리 앞까지 걸어 A 탭, 초대·수동 개인 코드");
    await owner.getByText("트리 앞에 서서 A를 눌러 장식을 달아보세요.", { exact: true }).waitFor();
    await examine(owner, map, "tree", { name: "트리" });
    const tree = owner.getByRole("dialog", { name: "트리", exact: true });
    await activate(button(tree, "장식 달기"));
    const editor = owner.getByRole("dialog", { name: "트리 꾸미기", exact: true });
    const canvas = editor.getByRole("application", { name: "장식을 달 자리 고르기" });
    if (width === 390) await canvas.tap();
    else await activate(canvas);
    await editor.getByRole("button", { name: /^내 방울, (?!.*저장 중)/ }).waitFor();
    await activate(button(editor, "다 꾸몄어요"));
    await editor.waitFor({ state: "hidden" });
    await owner.locator(".tree-decorations[data-count='1']").waitFor();
    await activate(button(owner, "내 개인 코드"));
    const manual = owner.getByRole("dialog", { name: "내 개인 코드", exact: true });
    assert.ok(await focusIsOn(button(manual, "닫기")));
    await manual.getByText("가려 둔 개인 코드", { exact: true }).waitFor();
    await owner.keyboard.press("Escape");
    await manual.waitFor({ state: "hidden" });
    assert.ok(await focusIsOn(button(owner, "내 개인 코드")));
    await activate(button(owner, "초대하기"));
    const invite = owner.getByRole("dialog", { name: "초대하기", exact: true });
    const roomCode = (await invite.locator(".room-code").textContent()).replaceAll(" ", "");
    await activate(button(invite, "닫기"));
    await invite.waitFor({ state: "hidden" });
    ok();

    setStage("입장 코드 새 참여자, 조회 실패 뒤 저장 없이 탐색");
    const friend = await pageFor();
    await friend.route(roomApi + "/personal-code", (route) => route.abort("failed"));
    await friend.goto(base);
    await joinCodeField(friend).fill(roomCode);
    await nameField(friend, "#entry-join").fill("테스트친구");
    await activate(button(friend, "들어가기"));
    const friendDialog = welcome(friend);
    await friendDialog.getByRole("alert").filter({ hasText: "개인 코드를 불러오지 못했어요." }).waitFor();
    assert.equal(await button(friendDialog, "개인 코드 복사").count(), 0);
    await evidenceFor(friend, "04-fetch-failed", friendDialog);
    await dismissWelcome(friend, activate);
    await dismissControlsGuide(friend, activate);
    await roomWithoutWelcome(friend, "테스트친구");
    ok();

    setStage("초대 링크 자동 채움과 명시적 입장, 코드 로딩 중 Escape, 조작 안내를 Esc로 닫으면 거실 제목 초점·걷기 가능");
    const invited = await pageFor();
    const codeResponse = Promise.withResolvers();
    await invited.route(roomApi + "/personal-code", async (route) => {
      await codeResponse.promise;
      await route.abort("aborted");
    });
    await invited.goto(`${base}/#invite=${roomCode}`);
    await invited.waitForFunction(() => location.hash === "#entry-join");
    assert.ok(await joinCodeField(invited).inputValue() === roomCode);
    await nameField(invited, "#entry-join").fill("테스트초대");
    await activate(button(invited, "들어가기"));
    await welcome(invited).getByText(loadingMessage, { exact: true }).waitFor();
    await evidenceFor(invited, "05-loading", welcome(invited));
    await invited.keyboard.press("Escape");
    await invited.locator(".room-panel--welcome").waitFor({ state: "detached" });
    codeResponse.resolve();
    const invitedGuide = guide(invited);
    await invitedGuide.waitFor();
    assert.ok(await focusIsOn(button(invitedGuide, "알겠어요")));
    await cannotWalk(invited);
    await invited.keyboard.press("Escape");
    await invited.locator(".winter-room__guide").waitFor({ state: "detached" });
    await roomWithoutWelcome(invited, "테스트초대");
    assert.ok(await focusIsOn(roomHeading(invited)));
    await invited.keyboard.press("ArrowUp");
    assert.deepEqual(await heroOf(invited), { ...SPAWN, y: SPAWN.y - 1 });
    ok();

    setStage("복사한 값으로 새 브라우저에서 동일 양말, 주소·history·저장소에 코드 없음");
    const otherDevice = await pageFor();
    await otherDevice.goto(base);
    assert.equal(await otherDevice.locator("#entry-my-rooms").count(), 0);
    await personalCodeField(otherDevice).fill(pasted);
    await activate(button(otherDevice, "내 양말 찾기"));
    // 새 브라우저라 환영창 없이 조작 안내만 뜬다.
    await guide(otherDevice).waitFor();
    assert.equal(await otherDevice.locator(".room-panel--welcome").count(), 0);
    await dismissControlsGuide(otherDevice, activate);
    await roomWithoutWelcome(otherDevice, "테스트방장");
    await standAtOwnStocking(otherDevice, "테스트방장");
    await button(otherDevice, "참여자 3명").waitFor();
    for (const page of [owner, friend, invited, otherDevice]) {
      assert.ok(await page.evaluate((codes) => {
        const stores = [location.href, JSON.stringify(history.state), JSON.stringify(localStorage), JSON.stringify(sessionStorage)];
        return stores.every((entry) => codes.every((code) => !entry.includes(code)));
      }, [roomCode, personal]));
    }
    ok();

    setStage("새로고침·뒤로/앞으로·이어서 들어가기·같은 참여자의 입장 코드 접속·옛 history state에서 환영창과 조작 안내 없음");
    await owner.reload();
    await roomWithoutWelcome(owner, "테스트방장");
    await owner.goBack();
    await nameField(owner, "#entry-create").waitFor();
    const previousEntry = await owner.evaluate(() => history.state);
    assert.equal(previousEntry.entrySection, "entry-create");
    await owner.goForward();
    await roomWithoutWelcome(owner, "테스트방장");
    await owner.evaluate(() => history.replaceState({ freshEntry: true, preserved: "legacy marker" }, ""));
    await owner.reload();
    await roomWithoutWelcome(owner, "테스트방장");
    assert.ok(await owner.evaluate(() => history.state.freshEntry && history.state.preserved === "legacy marker"));
    await activate(owner.getByRole("link", { name: "처음 화면으로" }));
    await owner.locator("#entry-my-rooms li a").click();
    await roomWithoutWelcome(owner, "테스트방장");
    await activate(friend.getByRole("link", { name: "처음 화면으로" }));
    await joinCodeField(friend).fill(roomCode);
    await nameField(friend, "#entry-join").fill("테스트다른이름");
    await activate(button(friend, "들어가기"));
    await roomWithoutWelcome(friend, "테스트친구");
    await button(friend, "참여자 3명").waitFor();
    ok();

    setStage("거실 로드 전에 뒤로/앞으로 이동하면 남은 첫 입장 신호 폐기");
    const earlyExit = await pageFor();
    const firstRead = Promise.withResolvers();
    await earlyExit.route(roomApi, async (route) => {
      await firstRead.promise;
      await route.continue().catch(() => {});
    });
    await earlyExit.goto(base);
    await joinCodeField(earlyExit).fill(roomCode);
    await nameField(earlyExit, "#entry-join").fill("테스트이동");
    await activate(button(earlyExit, "들어가기"));
    await earlyExit.getByText("방을 여는 중…", { exact: true }).waitFor();
    await earlyExit.goBack();
    await joinCodeField(earlyExit).waitFor();
    await earlyExit.unroute(roomApi);
    firstRead.resolve();
    await earlyExit.goForward();
    await guide(earlyExit).waitFor();
    assert.equal(await earlyExit.locator(".room-panel--welcome").count(), 0);
    await dismissControlsGuide(earlyExit, activate);
    await roomWithoutWelcome(earlyExit, "테스트이동");
    assert.equal(pageErrors, 0);
    ok();
    return true;
  } catch (error) {
    const location = error.stack?.match(/welcome-engines\.mjs:\d+:\d+/)?.[0];
    console.error(`FAIL  ${tag} ${stage} (${error.name}, ${location ?? "위치 없음"})`);
    return false;
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
}

const results = [];
for (const [name, engine] of [["Chromium", chromium], ["WebKit", webkit]]) {
  const browser = await engine.launch();
  console.log(`${name} ${browser.version()}`);
  try {
    for (const [width, height] of [[320, 568], [390, 844]]) {
      results.push(await verify(browser, name, width, height));
    }
  } finally {
    await browser.close();
  }
}
console.log(`${results.filter(Boolean).length} ok, ${results.filter((result) => !result).length} FAIL`);
process.exitCode = results.every(Boolean) ? 0 : 1;
