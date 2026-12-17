#!/usr/bin/env node
// 거실 방 메뉴의 엔진별 여정(#33): Chromium·WebKit(Playwright)에서 대화창 초점 복귀와 코드 복사의 실제 붙여넣기 값.
//   PLAYWRIGHT_CORE=<playwright-core 설치 디렉터리> node .agents/skills/verify-tadaktadak/scripts/room-menu-engines.mjs <base-url> <캡처-디렉터리>
// playwright-core는 저장소 의존성이 아니다. 임시 디렉터리에 설치하고 그 경로를 준다(features/room-menu.md).
// 화면 크기(390×844, 320×568)마다 새 방을 만들어 방장(터치)·일반(키보드)으로 판정한다. 방 만들기 제한 때문에 한 서버에서
// 이 스크립트와 room-menu-browsers.mjs를 합쳐 10개 넘게 방을 만들면 429가 난다. 서버를 새로 띄워 돌린다.
// 판정: 모든 줄이 ok면 종료 코드 0. 코드 값은 출력하지 않고(같은지만), 캡처 전에는 코드 글자를 가린다.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { dismissWelcome } from "./dismiss-welcome.mjs";
import { dismissControlsGuide, keyboardDriver, standAtOwnStocking } from "./game-room.mjs";

if (!process.env.PLAYWRIGHT_CORE) {
  console.error("PLAYWRIGHT_CORE에 playwright-core를 설치한 디렉터리(node_modules/playwright-core)를 지정하세요.");
  process.exit(2);
}
const { chromium, webkit } = await import(pathToFileURL(join(process.env.PLAYWRIGHT_CORE, "index.mjs")).href);
const [base, shots] = process.argv.slice(2);
if (!base || !shots) {
  console.error("사용법: PLAYWRIGHT_CORE=<dir> node .agents/skills/verify-tadaktadak/scripts/room-menu-engines.mjs <base-url> <캡처-디렉터리>");
  process.exit(2);
}
mkdirSync(shots, { recursive: true });
const results = [];
const check = (label, ok, detail) => {
  results.push(Boolean(ok));
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
};

const focused = (page) => page.evaluate(() => {
  const e = document.activeElement;
  if (!e || e === document.body) return "BODY";
  if (e.tagName === "DIALOG") return "DIALOG";
  return e.tagName + ":" + (e.getAttribute("aria-label") || e.textContent.trim());
});
const menuButton = (page, name) => page.locator(".room-menu button", { hasText: name });
const panelButton = (page, kind, name) => page.locator(`.room-panel--${kind}[open] button`, { hasText: new RegExp(`^${name}$`) });

async function mask(page, name) {
  await page.evaluate(() => { for (const e of document.querySelectorAll(".room-code, .personal-code-value")) { if (e.querySelector(".visually-hidden")) continue; e.dataset.real = e.textContent; e.textContent = e.classList.contains("room-code") ? "•••• ••••" : "••••-••••-••••"; } });
  await page.screenshot({ path: join(shots, name) });
  await page.evaluate(() => { for (const e of document.querySelectorAll("[data-real]")) { e.textContent = e.dataset.real; delete e.dataset.real; } });
}

// 실제 클립보드 내용: 대화창이 닫힌 상태에서 임시 입력란에 붙여넣기(키보드 단축키)를 해서 읽는다.
async function pasted(page) {
  await page.evaluate(() => { const i = document.createElement("textarea"); i.id = "__paste"; i.style.cssText = "position:fixed;top:0;left:0;width:200px;height:40px;font-size:16px"; document.body.append(i); i.focus(); });
  await page.keyboard.press("ControlOrMeta+V");
  await page.waitForTimeout(100);
  return page.evaluate(() => { const i = document.getElementById("__paste"); const v = i.value; i.remove(); return v; });
}
// 클립보드에 표식 글을 넣는다(실제 키보드 복사).
async function seed(page, text) {
  await page.evaluate((t) => { const i = document.createElement("textarea"); i.id = "__seed"; i.value = t; i.style.cssText = "position:fixed;top:0;left:0;width:200px;height:40px;font-size:16px"; document.body.append(i); i.focus(); i.select(); }, text);
  await page.keyboard.press("ControlOrMeta+C");
  await page.evaluate(() => document.getElementById("__seed").remove());
}

const MODES = {
  normal: () => {},
  denied: () => { navigator.clipboard.writeText = () => Promise.reject(new DOMException("denied", "NotAllowedError")); },
  http: () => { Object.defineProperty(Navigator.prototype, "clipboard", { configurable: true, get: () => undefined }); Object.defineProperty(navigator, "clipboard", { configurable: true, get: () => undefined }); },
};

async function run(engineName, engine) {
  const browser = await engine.launch(engineName === "chromium" ? { executablePath: process.env.CHROME_PATH } : {});
  console.log(`\n=== ${engineName} ${browser.version()} ===`);
  const ctxOpts = (w, h, touch) => ({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: engineName === "chromium" ? true : undefined, hasTouch: touch });
  const make = async (w, h, touch) => {
    const opts = ctxOpts(w, h, touch);
    if (opts.isMobile === undefined) delete opts.isMobile;
    const ctx = await browser.newContext(opts);
    if (engineName === "chromium") await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
    return ctx.newPage();
  };

  for (const [w, h] of [[390, 844], [320, 568]]) {
    const tag = `${engineName} ${w}x${h}`;
    const owner = await make(w, h, true);
    await owner.goto(base + "/");
    await owner.locator("section", { has: owner.locator("h2", { hasText: /^새 방 만들기$/ }) }).getByLabel("방에서 쓸 이름").fill("방장");
    await owner.keyboard.press("Enter");
    await owner.waitForURL(/\/rooms\//);
    const roomUrl = owner.url();
    await dismissWelcome(owner, (button) => button.tap());
    await dismissControlsGuide(owner);
    await standAtOwnStocking(owner, "방장");
    await menuButton(owner, "초대하기").tap();
    const code = (await owner.locator(".room-panel--invite .room-code").textContent()).replace(/\D/g, "");
    await panelButton(owner, "invite", "닫기").tap();
    const member = await make(w, h, false);
    await member.goto(base + "/");
    const join = member.locator("section", { has: member.locator("h2", { hasText: /^입장 코드로 들어가기$/ }) });
    await join.getByLabel("방 입장 코드 (숫자 8자리)").fill(code);
    await join.getByLabel("방에서 쓸 이름").fill("친구");
    await member.keyboard.press("Enter");
    await member.waitForURL(roomUrl);
    await dismissWelcome(member, (button) => button.press("Enter"));
    await dismissControlsGuide(member, (button) => button.press("Enter"));
    await standAtOwnStocking(member, "친구", keyboardDriver(member));
    // 방장의 열린 거실이 3초 재조회로 친구를 받아 메뉴 인원이 늘어난다.
    await menuButton(owner, "참여자 2명").waitFor({ timeout: 8000 });

    // 1. 초점: 방장 터치로 세 메뉴를 열고 닫기 탭.
    for (const [name, kind] of [["초대하기", "invite"], ["내 개인 코드", "personal"], ["참여자 2명", "people"]]) {
      await owner.evaluate(() => document.activeElement?.blur());
      await menuButton(owner, name).tap();
      await owner.locator(`.room-panel--${kind}[open]`).waitFor();
      const first = await focused(owner);
      await panelButton(owner, kind, "닫기").tap();
      await owner.locator(".room-panel").waitFor({ state: "detached" });
      const back = await focused(owner);
      check(`${tag} 방장 터치 '${name}': 첫 초점 닫기, 닫으면 '${name}'로 복귀`, first === "BUTTON:닫기" && back === `BUTTON:${name}`, { first, back });
    }
    // 키보드(일반): Tab·Enter로 열고 Esc.
    for (const [name, kind] of [["초대하기", "invite"], ["내 개인 코드", "personal"], ["참여자 2명", "people"]]) {
      await member.evaluate(() => document.activeElement?.blur());
      await menuButton(member, name).focus();
      await member.keyboard.press("Enter");
      await member.locator(`.room-panel--${kind}[open]`).waitFor();
      const first = await focused(member);
      await member.keyboard.press("Escape");
      await member.locator(".room-panel").waitFor({ state: "detached" });
      const back = await focused(member);
      check(`${tag} 일반 키보드 '${name}': 첫 초점 닫기, Esc로 닫으면 '${name}'로 복귀`, first === "BUTTON:닫기" && back === `BUTTON:${name}`, { first, back });
    }

    // 2. 확인 창(방장 터치): Esc·취소는 확인 창만 닫고 연 버튼으로, 교체 성공은 코드 바꾸기로, 내보내기 성공은 참여자 제목으로.
    await menuButton(owner, "초대하기").tap();
    await panelButton(owner, "invite", "코드 바꾸기").tap();
    await owner.locator(".room-management-dialog[open]").waitFor();
    const confirmFirst = await focused(owner);
    await owner.keyboard.press("Escape");
    await owner.locator(".room-management-dialog").waitFor({ state: "detached" });
    const afterEsc = { focus: await focused(owner), panel: await owner.locator(".room-panel--invite[open]").count() };
    await panelButton(owner, "invite", "코드 바꾸기").tap();
    await owner.locator(".room-management-dialog[open] button", { hasText: /^취소$/ }).tap();
    await owner.locator(".room-management-dialog").waitFor({ state: "detached" });
    const afterCancel = await focused(owner);
    await panelButton(owner, "invite", "코드 바꾸기").tap();
    await owner.locator(".room-management-dialog[open] button", { hasText: /^코드 바꾸기$/ }).tap();
    await owner.locator(".room-panel--invite", { hasText: "입장 코드를 바꿨어요." }).waitFor();
    await owner.locator(".room-management-dialog").waitFor({ state: "detached" });
    await owner.waitForTimeout(300);
    const afterRotate = await focused(owner);
    check(`${tag} 방장 터치 코드 바꾸기: 확인 창 첫 초점 취소, Esc는 확인 창만 닫고 '코드 바꾸기'로, 취소·교체 뒤에도 '코드 바꾸기'`,
      confirmFirst === "BUTTON:취소" && afterEsc.focus === "BUTTON:코드 바꾸기" && afterEsc.panel === 1 && afterCancel === "BUTTON:코드 바꾸기" && afterRotate === "BUTTON:코드 바꾸기",
      { confirmFirst, afterEsc, afterCancel, afterRotate });
    await panelButton(owner, "invite", "닫기").tap();
    await owner.locator(".room-panel").waitFor({ state: "detached" });

    await menuButton(owner, "참여자 2명").tap();
    await owner.getByRole("button", { name: "친구 님 내보내기" }).tap();
    await owner.locator(".room-management-dialog[open]").waitFor();
    await owner.keyboard.press("Escape");
    await owner.locator(".room-management-dialog").waitFor({ state: "detached" });
    const removeEsc = await focused(owner);

    // 3. 코드 복사(방장, 터치와 키보드): 정상·권한 거부(writeText 거절)·HTTP(navigator.clipboard 없음). 성공 문구면 붙여넣기 값이
    //    코드, 실패 문구면 이전 값이어야 한다(정직한 안내). 버튼·대화창 자리와 키보드 초점은 그대로다.
    await panelButton(owner, "people", "닫기").tap();
    await owner.locator(".room-panel").waitFor({ state: "detached" });
    const personalCode = await (async () => {
      await menuButton(owner, "내 개인 코드").tap();
      await panelButton(owner, "personal", "보기").tap();
      const v = await owner.locator(".room-panel--personal .personal-code-value").textContent();
      await panelButton(owner, "personal", "가리기").tap();
      await panelButton(owner, "personal", "닫기").tap();
      await owner.locator(".room-panel").waitFor({ state: "detached" });
      return v.trim();
    })();
    for (const [mode, setup] of Object.entries(MODES)) {
      for (let [menu, kind, label, value, okText] of [
        ["초대하기", "invite", "코드 복사", code, "입장 코드를 복사했어요."],
        ["내 개인 코드", "personal", "개인 코드 복사", personalCode, "개인 코드를 복사했어요."],
      ]) {
        for (const input of ["touch", "keyboard"]) {
          await owner.reload();
          await owner.locator(".winter-room__hero").waitFor();
          await owner.evaluate(() => document.fonts.ready.then(() => true));
          await owner.evaluate(setup);
          const sentinel = `seed-${mode}-${kind}-${input}`;
          await seed(owner, sentinel);
          await menuButton(owner, menu).tap();
          const btn = panelButton(owner, kind, label);
          await btn.waitFor();
          // 입장 코드는 앞 단계에서 바꿨으므로 지금 대화창의 값과 비교한다.
          if (kind === "invite") value = (await owner.locator(".room-panel--invite .room-code").textContent()).replace(/\D/g, "");
          const rect = () => owner.evaluate((k) => { const p = document.querySelector(`.room-panel--${k}`); const r = (e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map(Math.round).join(","); }; return JSON.stringify([r(p), ...[...p.querySelectorAll(".code-row button")].map(r)]); }, kind);
          const before = await rect();
          if (input === "touch") await btn.tap();
          else { await btn.focus(); await owner.keyboard.press("Enter"); }
          const status = owner.locator(`.room-panel--${kind} .code-row .copy-status [role=status]`);
          await owner.waitForFunction((k) => document.querySelector(`.room-panel--${k} .code-row .copy-status [role=status]`)?.textContent !== "", kind);
          const text = await status.textContent();
          const during = await rect();
          const focusAfter = await focused(owner);
          if (mode === "normal" && input === "touch") await mask(owner, `${engineName}-${w}-${kind}-copied.png`);
          await panelButton(owner, kind, "닫기").tap();
          await owner.locator(".room-panel").waitFor({ state: "detached" });
          const got = await pasted(owner);
          const success = text === okText;
          const failure = text.startsWith("복사하지 못했어요");
          const honest = (success && got === value) || (failure && got === sentinel);
          check(`${tag} ${kind} ${mode} ${input}: ${success ? "성공 문구" : failure ? "실패 문구" : "문구 없음"}·붙여넣기 ${got === value ? "코드" : got === sentinel ? "이전 값" : "다른 값"}·자리 그대로${input === "keyboard" ? "·초점 유지" : ""}`,
            honest && before === during && (input === "touch" || focusAfter === `BUTTON:${label}`), { success, pastedIsCode: got === value, pastedIsSeed: got === sentinel, layout: before === during, focusAfter: input === "keyboard" ? focusAfter : undefined });
        }
      }
    }

    // 4. 내보내기 성공: 버튼이 사라지므로 참여자 제목으로.
    await owner.reload();
    await owner.locator(".winter-room__hero").waitFor();
    await menuButton(owner, "참여자 2명").tap();
    await owner.getByRole("button", { name: "친구 님 내보내기" }).tap();
    await owner.locator(".room-management-dialog[open] button", { hasText: /^내보내기$/ }).tap();
    await owner.locator(".room-panel--people", { hasText: "친구 님을 내보냈어요." }).waitFor();
    await owner.locator(".room-management-dialog").waitFor({ state: "detached" });
    await owner.waitForTimeout(300);
    const afterRemove = await focused(owner);
    check(`${tag} 방장 터치 내보내기: Esc는 '친구 님 내보내기'로, 내보낸 뒤에는 '함께 있는 사람 1명' 제목으로`, removeEsc === "BUTTON:친구 님 내보내기" && afterRemove === "H2:함께 있는 사람 1명", { removeEsc, afterRemove });
    await mask(owner, `${engineName}-${w}-removed.png`);
    await panelButton(owner, "people", "닫기").tap();
    check(`${tag} 내보낸 뒤 닫으면 '참여자 1명'으로`, (await focused(owner)) === "BUTTON:참여자 1명", await focused(owner));
    await member.locator("h1", { hasText: "들어갈 수 없는 방" }).waitFor({ timeout: 8000 });
    check(`${tag} 일반: 내보낸 뒤 '들어갈 수 없는 방'`, true);
    await owner.context().close();
    await member.context().close();
  }
  await browser.close();
}

try {
  await run("chromium", chromium);
  await run("webkit", webkit);
} catch (e) {
  console.error("FAIL ", e.message.split("\n")[0]);
  results.push(false);
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed} ok, ${failed} FAIL`);
process.exit(failed ? 1 : 0);
