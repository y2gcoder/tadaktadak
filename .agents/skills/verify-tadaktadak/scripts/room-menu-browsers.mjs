#!/usr/bin/env node
// 거실 방 메뉴 여정(#33): node .agents/skills/verify-tadaktadak/scripts/room-menu-browsers.mjs <base-url> <증거-디렉터리>
// 대상은 시각 고정 서버(scripts/clock-server.mjs)다. 시각은 바꾸지 않는다(clock 파일은 pre로 두면 된다).
// Chrome·Chromium(CHROME_PATH, 없으면 PATH의 google-chrome·chromium 등)을 헤드리스로 띄우고 CDP로 쿠키 저장소가 분리된
// 브라우저 컨텍스트를 조종한다. 화면 크기마다 새 방을 만들고 방장과 일반 참여자를 서로 다른 입력으로 몬다.
//   390×844: 방장 터치, 일반 키보드     320×568: 방장 키보드, 일반 터치
// 여정(화면 조작): 입장 화면 폼으로 방 만들기·입장 코드로 들어가기 → 환영창 뒤 조작 안내 닫기 → 거실 첫 화면에서 스크롤 없이
//   초대하기·내 개인 코드·참여자 N명·처음 화면으로가 보이고 거실 화면·방향 패드·A 버튼과 겹치지 않음 → 초대하기(입장 코드·복사·방장만
//   코드 바꾸기) → 내 개인 코드(처음엔 가림·보기/가리기·복사, 입장 코드와 다른 칸) → 참여자(방장만 내보내기) → 각 대화창을
//   닫으면(터치는 닫기, 키보드는 Esc) 연 버튼으로 초점 복귀 → 양말·트리·선물 앞까지 걸어(터치는 패드 탭, 키보드는 방향키) A로
//   연 대화창 회귀 → 일반: 처음 화면으로와 재방문 →
//   방장: 두 코드 복사를 정상·권한 거부·HTTP(navigator.clipboard 없음)에서 실제 붙여넣기 값으로 판정 →
//   코드 바꾸기 확인 창(Esc로 확인 창만 닫힘)과 교체, 내보내기와 일반 참여자의 거절.
// 판정: 모든 항목이 ok면 종료 코드 0. 코드 값은 출력하지 않고, 캡처 전에는 화면의 코드 글자를 가린다.
import { spawn } from "node:child_process";
import { accessSync, constants, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { createRoomMap, PAD, spotOf, stockingOf, walkTo } from "./game-room.mjs";

const [base, evidence] = process.argv.slice(2);
if (!base || !evidence) {
  console.error("사용법: node .agents/skills/verify-tadaktadak/scripts/room-menu-browsers.mjs <base-url> <증거-디렉터리>");
  process.exit(2);
}
mkdirSync(evidence, { recursive: true });
const CHROME = process.env.CHROME_PATH || findOnPath(["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome"]);
if (!CHROME) {
  console.error("Chrome을 찾지 못했습니다. CHROME_PATH에 Chrome·Chromium 실행 파일 경로를 지정하거나 PATH에 google-chrome·chromium을 두세요.");
  process.exit(2);
}
function findOnPath(names) {
  for (const dir of (process.env.PATH ?? "").split(delimiter).filter(Boolean)) {
    for (const name of names) {
      try {
        accessSync(join(dir, name), constants.X_OK);
        return join(dir, name);
      } catch {
        // 다음 후보
      }
    }
  }
  return null;
}

const PORT = Number(process.env.CDP_PORT ?? 9335);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => {
      ws.onopen = res;
      ws.onerror = rej;
    });
    return new Cdp(ws);
  }
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.waiting = new Map();
    this.handlers = [];
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.waiting.has(msg.id)) {
        const { res, rej } = this.waiting.get(msg.id);
        this.waiting.delete(msg.id);
        msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
      } else if (msg.method) for (const h of this.handlers) h(msg);
    };
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((res, rej) => this.waiting.set(id, { res, rej }));
  }
  on(h) {
    this.handlers.push(h);
  }
}

const KEYS = {
  Enter: { code: "Enter", vk: 13, text: "\r" }, Tab: { code: "Tab", vk: 9 }, Escape: { code: "Escape", vk: 27 },
  ArrowUp: { code: "ArrowUp", vk: 38 }, ArrowDown: { code: "ArrowDown", vk: 40 }, ArrowLeft: { code: "ArrowLeft", vk: 37 }, ArrowRight: { code: "ArrowRight", vk: 39 },
};
const ARROWS = { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" };
const HERO = `(() => { const h = document.querySelector(".winter-room__hero"); return h ? h.dataset.tile + " " + h.dataset.facing : null; })()`;
const EXAMINE = `document.querySelector(".winter-room__examine")`;
const HINT = "트리 앞에 서서 A를 눌러 장식을 달아보세요.";

// 요소 찾기 식. 글자가 같은 버튼·링크를 scope 안에서 찾는다.
const byText = (scope, text, tag = "button") =>
  `[...document.querySelectorAll(${JSON.stringify(`${scope} ${tag}`)})].find((e) => e.textContent.trim() === ${JSON.stringify(text)})`;
const byLabel = (label) => `document.querySelector(${JSON.stringify(`button[aria-label="${label}"]`)})`;
const PANEL = (kind) => `document.querySelector(".room-panel--${kind}")`;

async function enterLivingRoom(page, tag) {
  const welcome = PANEL("welcome");
  await page.waitFor(`${welcome}?.open`);
  check(`${tag}: 첫 입장 안내는 픽셀 환영창, 메뉴 아래 배너와 금색 표시는 없음`,
    await page.eval(`${welcome}.matches(":modal") && !document.querySelector(".room-menu__notice, .room-menu [data-fresh]")`));
  await page.activate(byText(".room-panel--welcome", "거실 둘러보기"), "거실 둘러보기");
  await page.waitFor(`!${welcome}`);
  // 이 브라우저에서 거실을 처음 열었으므로 조작 안내가 이어 뜬다. 처음 초점은 '알겠어요'라 키보드는 바로 Enter를 누른다.
  const guide = `document.querySelector(".winter-room__guide")`;
  await page.waitFor(`${guide}?.open`);
  check(`${tag}: 환영창을 닫으면 조작 안내(모달, 첫 초점 '알겠어요')`, await page.eval(
    `${guide}.matches(":modal") && document.activeElement?.textContent.trim() === "알겠어요"`));
  if (page.input === "touch") await page.tap(byText(".winter-room__guide", "알겠어요"), "알겠어요");
  else await page.press("Enter");
  await page.waitFor(`!${guide}`);
  check(`${tag}: 안내를 닫으면 거실 제목에 초점, 트리 안내 한 줄`, await page.eval(
    `document.activeElement === document.querySelector(".winter-room h1") && document.querySelector(".winter-room__hint").textContent === ${JSON.stringify(HINT)}`));
}

class Page {
  constructor(cdp, sessionId, label, input, prefix) {
    this.cdp = cdp;
    this.s = sessionId;
    this.label = label;
    this.input = input;
    this.prefix = prefix;
    this.n = 0;
  }
  send(m, p) {
    return this.cdp.send(m, p, this.s);
  }
  async eval(expr) {
    const r = await this.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(`${this.label}: ${JSON.stringify(r.exceptionDetails)}`);
    return r.result.value;
  }
  async goto(url) {
    const loaded = new Promise((res) => this.cdp.on((m) => m.sessionId === this.s && m.method === "Page.loadEventFired" && res()));
    await this.send("Page.navigate", { url });
    await loaded;
  }
  async waitFor(expr, timeout = 10_000) {
    const start = Date.now();
    for (;;) {
      const v = await this.eval(expr);
      if (v) return v;
      if (Date.now() - start > timeout) throw new Error(`${this.label}: 시간 초과 ${expr}`);
      await sleep(50);
    }
  }
  // 캡처 전 화면의 방 입장 코드·드러낸 개인 코드 글자를 가리고, 찍은 뒤 되돌린다.
  async shot(name) {
    await this.eval(`(() => { for (const e of document.querySelectorAll(".room-code, .personal-code-value")) { if (e.querySelector(".visually-hidden")) continue; e.dataset.real = e.textContent; e.textContent = e.classList.contains("room-code") ? "•••• ••••" : "••••-••••-••••"; } })()`);
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    await this.eval(`(() => { for (const e of document.querySelectorAll("[data-real]")) { e.textContent = e.dataset.real; delete e.dataset.real; } })()`);
    this.n += 1;
    writeFileSync(join(evidence, `${this.prefix}-${String(this.n).padStart(2, "0")}-${name}.png`), Buffer.from(data, "base64"));
  }
  async tap(find, what) {
    const r = await this.eval(`(() => { const e = (${find}); if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!r) throw new Error(`${this.label}: 없음 ${what}`);
    await this.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [r] });
    await this.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  async press(key) {
    const k = KEYS[key];
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", key, code: k.code, windowsVirtualKeyCode: k.vk, text: k.text });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: k.code, windowsVirtualKeyCode: k.vk });
  }
  // Tab만으로 find 요소까지 초점을 옮긴다. 몇 번 눌렀는지 돌려준다.
  async tabTo(find, what, limit = 60) {
    for (let i = 1; i <= limit; i++) {
      await this.press("Tab");
      if (await this.eval(`(() => { const t = (${find}); return Boolean(t && document.activeElement === t); })()`)) return i;
    }
    throw new Error(`${this.label}: Tab ${limit}번 안에 초점이 닿지 않음 ${what}`);
  }
  // 이 참여자의 입력 방식으로 누른다: 터치는 탭, 키보드는 Tab으로 초점을 옮겨 Enter.
  async activate(find, what) {
    if (this.input === "touch") return this.tap(find, what);
    await this.tabTo(find, what);
    await this.press("Enter");
  }
  // 열린 대화창 닫기: 터치는 "닫기"를 탭, 키보드는 Esc.
  async dismiss(scope) {
    if (this.input === "touch") await this.tap(byText(`${scope}[open]`, "닫기"), `${scope} 닫기`);
    else await this.press("Escape");
  }
  // 거실 게임(#111): game-room.mjs의 walkTo에 넘기는 드라이버. 터치는 패드 버튼을 탭하고 키보드는 방향키를 누른 뒤,
  // 화면이 그 걸음(자리나 방향)을 그릴 때까지 기다린다.
  walker() {
    return {
      hero: async () => {
        const [tile, facing] = (await this.eval(HERO)).split(" ");
        const [x, y] = tile.split(",").map(Number);
        return { x, y, facing };
      },
      press: async (direction) => {
        const before = await this.eval(HERO);
        if (this.input === "touch") await this.tap(byLabel(PAD[direction]), PAD[direction]);
        else await this.press(ARROWS[direction]);
        await this.waitFor(`(${HERO}) !== ${JSON.stringify(before)}`, 1000).catch(() => {});
      },
    };
  }
  // 지금 마주 본 것의 이름(A 버튼 `A 살펴보기 · <이름>`). 아무것도 마주 보지 않으면 "".
  facing() {
    return this.eval(`${EXAMINE}.textContent.replace(/^A?살펴보기( · )?/, "")`);
  }
  // spot까지 걸어 A 버튼 이름이 name인지 확인하고 A를 누른다(터치는 탭, 키보드는 Tab으로 A에 가서 Enter).
  // 빠른 연속 탭이 두 번 탭으로 묶여 click이 빠질 수 있어, 열린 대화창이 없으면 다시 누른다(최대 3번).
  async examine(map, spot, name) {
    await walkTo(this.walker(), map, spot);
    await this.waitFor(`${EXAMINE}.textContent.endsWith(${JSON.stringify(`살펴보기 · ${name}`)})`);
    for (let attempt = 1; ; attempt++) {
      await this.activate(EXAMINE, `A 살펴보기 · ${name}`);
      try {
        return await this.waitFor(`!!document.querySelector("dialog[open]")`, 1500);
      } catch (error) {
        if (attempt === 3) throw error;
      }
    }
  }
  // 브라우저의 편집 명령(복사·붙여넣기)을 키 입력으로 보낸다. 실제 클립보드를 읽고 쓰는 경로다.
  async command(name) {
    await this.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "v", code: "KeyV", windowsVirtualKeyCode: 86, commands: [name] });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key: "v", code: "KeyV", windowsVirtualKeyCode: 86 });
  }
  // 클립보드에 표식 글을 넣는다(대화창이 닫힌 상태에서 임시 입력란을 선택해 복사).
  async seedClipboard(text) {
    await this.eval(`(() => { const i = document.createElement("textarea"); i.id = "__seed"; i.value = ${JSON.stringify(text)}; document.body.append(i); i.focus(); i.select(); })()`);
    await this.command("copy");
    await this.eval(`document.getElementById("__seed").remove()`);
  }
  // 실제로 붙여넣어지는 값(대화창이 닫힌 상태에서 임시 입력란에 붙여넣기).
  async pasted() {
    await this.eval(`(() => { const i = document.createElement("textarea"); i.id = "__paste"; document.body.append(i); i.focus(); })()`);
    await this.command("paste");
    return this.eval(`(() => { const i = document.getElementById("__paste"); const v = i.value; i.remove(); return v; })()`);
  }
  focused() {
    return this.eval(`(() => { const e = document.activeElement; return e ? (e.getAttribute("aria-label") || e.textContent.trim()) : null; })()`);
  }
}

const checks = [];
const check = (label, ok, detail) => {
  checks.push({ label, ok: Boolean(ok) });
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
};

const profile = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "tadak-room-menu-browsers-"));
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore" });

// 첫 화면 배치: 메뉴 버튼·방문이 스크롤 없이 화면 안, 44px 이상, 거실 화면(지도)·방향 패드·A 버튼과 겹치지 않음.
const LAYOUT = `(() => {
  scrollTo(0, 0);
  const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: Math.round(r.width), h: Math.round(r.height) }; };
  const items = [...document.querySelectorAll(".room-menu button"), document.querySelector(".room-door")].filter(Boolean);
  const menu = items.map((e) => ({ name: e.textContent.trim(), ...box(e) }));
  const hits = [document.querySelector(".winter-room__viewport"), ...document.querySelectorAll(".winter-room__pad-button, .winter-room__examine")].map(box);
  const meets = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  return {
    names: menu.map((m) => m.name),
    inView: menu.every((m) => m.top >= 0 && m.bottom <= innerHeight && m.left >= 0 && m.right <= innerWidth),
    big: menu.every((m) => m.w >= 44 && m.h >= 44),
    sizes: menu.map((m) => m.w + "x" + m.h),
    overlap: menu.some((m) => hits.some((h) => meets(m, h))),
    hscroll: document.documentElement.scrollWidth > innerWidth,
    viewportTop: Math.round(hits[0].top),
    lowestMenu: Math.round(Math.max(...menu.map((m) => m.bottom))),
    oldCards: document.querySelectorAll("main .card, main .home-link").length,
  };
})()`;

// 복사 버튼과 이웃 버튼·대화창의 자리(#34). 문구가 나타나고 사라져도 같아야 한다.
const RECTS = (panel) => `(() => { const p = ${PANEL(panel)}; const r = (e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map(Math.round).join(","); }; return JSON.stringify({ panel: r(p), buttons: [...p.querySelectorAll(".code-row button")].map(r) }); })()`;
const STATUS = (panel) => `${PANEL(panel)}?.querySelector(".code-row .copy-status [role=status]")?.textContent ?? ""`;

async function main() {
  let ws;
  for (let i = 0; i < 50 && !ws; i++) {
    try {
      ws = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl;
    } catch {
      await sleep(200);
    }
  }
  const cdp = await Cdp.connect(ws);
  console.log(`브라우저: ${(await cdp.send("Browser.getVersion")).product}`);
  const origin = new URL(base).origin;

  async function open(label, width, height, input, prefix) {
    const { browserContextId } = await cdp.send("Target.createBrowserContext", { disposeOnDetach: true });
    await cdp.send("Browser.grantPermissions", { origin, browserContextId, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(cdp, sessionId, label, input, prefix);
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
    if (input === "touch") await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    return page;
  }

  // 입장 화면의 구역 제목 sectionTitle 안 라벨 label 입력란에 글자를 넣는다.
  async function fill(page, sectionTitle, label, text) {
    const ok = await page.eval(`(() => { const s = [...document.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent.trim() === ${JSON.stringify(sectionTitle)}); const l = s && [...s.querySelectorAll("label")].find((l) => l.textContent.trim() === ${JSON.stringify(label)}); const i = l && document.getElementById(l.htmlFor); i?.focus(); return Boolean(i); })()`);
    if (!ok) throw new Error(`${page.label}: 입력란 없음 ${sectionTitle} › ${label}`);
    await page.send("Input.insertText", { text });
  }

  for (const size of [
    { w: 390, h: 844, owner: "touch", member: "keyboard" },
    { w: 320, h: 568, owner: "keyboard", member: "touch" },
  ]) {
    const tag = `${size.w}x${size.h}`;
    console.log(`\n== ${tag}: 방장 ${size.owner === "touch" ? "터치" : "키보드"}, 일반 ${size.member === "touch" ? "터치" : "키보드"} ==`);
    const owner = await open(`방장 ${tag} ${size.owner}`, size.w, size.h, size.owner, `${tag}-owner-${size.owner}`);
    const member = await open(`일반 ${tag} ${size.member}`, size.w, size.h, size.member, `${tag}-member-${size.member}`);
    const ownerName = "방장";
    const personalOf = {};
    const memberName = "친구";

    // 1. 입장 화면 폼으로 방 만들기(Enter로 제출).
    await owner.goto(base + "/");
    await owner.waitFor(`document.querySelector("h1")?.textContent === "타닥타닥"`);
    await fill(owner, "새 방 만들기", "방에서 쓸 이름", ownerName);
    await owner.press("Enter");
    const roomId = await owner.waitFor(`/^\\/rooms\\/([0-9a-f-]{36})$/.exec(location.pathname)?.[1] ?? null`);
    await owner.waitFor(HERO);
    await enterLivingRoom(owner, `${tag} 방장`);

    // 2. 방장: 초대하기에서 입장 코드를 읽는다.
    await owner.eval(`document.activeElement?.blur()`);
    await owner.activate(byText(".room-menu", "초대하기"), "초대하기");
    await owner.waitFor(`${PANEL("invite")}?.open`);
    const code = await owner.eval(`${PANEL("invite")}.querySelector(".room-code").textContent.replace(/\\D/g, "")`);
    check(`${tag} 방장: 초대하기에서 숫자 8자리 입장 코드를 4자리씩 띄워 보여 줌`, code.length === 8 && /^\d{4} \d{4}$/.test(await owner.eval(`${PANEL("invite")}.querySelector(".room-code").textContent`)));
    await owner.dismiss(".room-panel");
    await owner.waitFor(`!document.querySelector(".room-panel")`);

    // 3. 일반: 입장 코드로 들어가기(Enter로 제출).
    await member.goto(base + "/");
    await member.waitFor(`document.querySelector("h1")?.textContent === "타닥타닥"`);
    await fill(member, "입장 코드로 들어가기", "방 입장 코드 (숫자 8자리)", code);
    await fill(member, "입장 코드로 들어가기", "방에서 쓸 이름", memberName);
    await member.press("Enter");
    await member.waitFor(`location.pathname === ${JSON.stringify(`/rooms/${roomId}`)}`);
    await member.waitFor(`${HERO} && !!${byText(".room-menu", "참여자 2명")}`);
    await enterLivingRoom(member, `${tag} 일반`);
    // 방장의 열린 거실은 3초 재조회로 친구를 받는다.
    await owner.waitFor(`!!${byText(".room-menu", "참여자 2명")}`, 6000);

    for (const [who, page, role] of [["방장", owner, "owner"], ["일반", member, "member"]]) {
      const P = `${tag} ${who}(${page.input === "touch" ? "터치" : "키보드"})`;
      await page.eval(`document.activeElement?.blur()`);

      // 4. 첫 화면 배치.
      const layout = await page.eval(LAYOUT);
      check(`${P}: 스크롤 없이 첫 화면에 초대하기·내 개인 코드·참여자 2명·처음 화면으로`, layout.inView && ["초대하기", "내 개인 코드", "참여자 2명", "처음 화면으로"].every((n) => layout.names.includes(n)), { names: layout.names, lowestMenu: layout.lowestMenu, viewportH: size.h });
      check(`${P}: 메뉴는 44px 이상이고 거실 화면·방향 패드·A 버튼과 겹치지 않음, 가로 넘침 없음`, layout.big && !layout.overlap && !layout.hscroll, { sizes: layout.sizes, viewportTop: layout.viewportTop });
      check(`${P}: 거실 아래 별도 카드(입장 코드·개인 코드·참여자·처음 화면 링크)가 없음`, layout.oldCards === 0, layout.oldCards);
      await page.shot("living-room-top");

      // 5. 초대하기.
      await page.eval(`document.activeElement?.blur()`);
      await page.activate(byText(".room-menu", "초대하기"), "초대하기");
      await page.waitFor(`${PANEL("invite")}?.open`);
      const invite = await page.eval(`(() => { const p = ${PANEL("invite")}; return { modal: p.matches(":modal"), title: p.querySelector("h2").textContent, firstFocus: document.activeElement.textContent.trim(), buttons: [...p.querySelectorAll("button")].map((b) => b.textContent.trim()), hint: p.textContent.includes(${JSON.stringify(role === "owner" ? "이전 코드로는" : "방장만 바꿀 수 있어요")}), fits: p.getBoundingClientRect().bottom <= innerHeight && p.getBoundingClientRect().right <= innerWidth }; })()`);
      check(`${P}: 초대하기 대화창(모달, 첫 초점 '닫기', 화면 안)`, invite.modal && invite.title === "초대하기" && invite.firstFocus === "닫기" && invite.fits, invite);
      check(`${P}: 코드 바꾸기는 ${role === "owner" ? "방장에게만 보임" : "일반에게 없음"}, 역할 안내`, invite.buttons.includes("코드 복사") && invite.buttons.includes("코드 바꾸기") === (role === "owner") && invite.hint, invite.buttons);

      // 복사: 성공 문구, 클립보드 값, 자리 고정, 초점 유지(키보드).
      const before = await page.eval(RECTS("invite"));
      await page.activate(byText(".room-panel--invite", "코드 복사"), "코드 복사");
      await page.waitFor(`${STATUS("invite")} === "입장 코드를 복사했어요."`);
      const during = await page.eval(RECTS("invite"));
      const clip = await page.eval(`navigator.clipboard.readText()`);
      const keepFocus = page.input === "keyboard" ? (await page.focused()) === "코드 복사" : true;
      await page.shot("invite-copied");
      await page.waitFor(`${STATUS("invite")} === ""`, 4000);
      const after = await page.eval(RECTS("invite"));
      check(`${P}: 코드 복사 → 성공 문구, 클립보드가 입장 코드, 2.5초 뒤 사라짐, 버튼·대화창 자리 그대로${page.input === "keyboard" ? ", 초점 유지" : ""}`, clip === code && before === during && during === after && keepFocus);
      if (role === "owner") {
        // 실패 문구도 같은 자리에서(#34). 이 탭의 클립보드 API를 잠시 막는다.
        await page.eval(`(() => { window.__clip = navigator.clipboard.writeText; navigator.clipboard.writeText = () => Promise.reject(new Error("blocked")); window.__exec = document.execCommand; document.execCommand = () => false; })()`);
        await page.activate(byText(".room-panel--invite", "코드 복사"), "코드 복사");
        await page.waitFor(`${STATUS("invite")}.startsWith("복사하지 못했어요")`);
        const failed = await page.eval(RECTS("invite"));
        await page.eval(`(() => { navigator.clipboard.writeText = window.__clip; document.execCommand = window.__exec; })()`);
        check(`${P}: 복사 실패 문구도 버튼·대화창 자리를 바꾸지 않음`, failed === before);
      }
      await page.dismiss(".room-panel");
      await page.waitFor(`!document.querySelector(".room-panel")`);
      check(`${P}: 초대하기를 ${page.input === "touch" ? "닫기 탭" : "Esc"}으로 닫으면 '초대하기'로 초점 복귀`, (await page.focused()) === "초대하기", await page.focused());

      // 6. 내 개인 코드.
      await page.activate(byText(".room-menu", "내 개인 코드"), "내 개인 코드");
      await page.waitFor(`${PANEL("personal")}?.open && !!${PANEL("personal")}.querySelector(".personal-code-value")`);
      const personal = await page.eval(`(() => { const p = ${PANEL("personal")}; const v = p.querySelector(".personal-code-value"); return { title: p.querySelector("h2").textContent, masked: v.textContent.includes("가려 둔 개인 코드") && !/[A-Z0-9]{4}-[A-Z0-9]{4}/i.test(v.textContent), notice: p.textContent.includes("개인 코드를 받았어요"), warn: p.textContent.includes("방 입장 코드와 달리 다른 사람에게 보내지 마세요"), border: getComputedStyle(v).borderTopStyle, font: getComputedStyle(v).fontFamily }; })()`);
      check(`${P}: 내 개인 코드 대화창의 첫 초점 '닫기'`, (await page.focused()) === "닫기", await page.focused());
      check(`${P}: 내 개인 코드는 처음에 가려 있고 공유하지 말라는 안내, 점선 칸·고정폭 글꼴, 환영 안내 중복 없음`, personal.title === "내 개인 코드" && personal.masked && !personal.notice && personal.warn && personal.border === "dashed" && /monospace/.test(personal.font), personal);
      await page.shot("personal-masked");
      await page.activate(byText(".room-panel--personal", "보기"), "보기");
      const shown = await page.waitFor(`(() => { const v = ${PANEL("personal")}.querySelector(".personal-code-value").textContent; return /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(v) ? v : null; })()`);
      check(`${P}: 보기 → 12자리 개인 코드, 버튼이 가리기`, Boolean(shown) && Boolean(await page.eval(`!!${byText(".room-panel--personal", "가리기")}`)));
      if (page.input === "touch") await page.tap(byText(".room-panel--personal", "가리기"), "가리기");
      else await page.press("Enter");
      await page.waitFor(`${PANEL("personal")}.querySelector(".personal-code-value").textContent.includes("가려 둔 개인 코드")`);
      const pBefore = await page.eval(RECTS("personal"));
      await page.activate(byText(".room-panel--personal", "개인 코드 복사"), "개인 코드 복사");
      await page.waitFor(`${STATUS("personal")} === "개인 코드를 복사했어요."`);
      const pDuring = await page.eval(RECTS("personal"));
      const pClip = await page.eval(`navigator.clipboard.readText()`);
      personalOf[role] = shown;
      check(`${P}: 가린 채 개인 코드 복사 → 클립보드가 개인 코드(입장 코드와 다름), 자리 그대로`, pClip === shown && pClip !== code && pBefore === pDuring);
      await page.dismiss(".room-panel");
      await page.waitFor(`!document.querySelector(".room-panel")`);
      check(`${P}: 내 개인 코드를 닫으면 '내 개인 코드'로 초점 복귀`, (await page.focused()) === "내 개인 코드", await page.focused());

      // 7. 참여자.
      await page.activate(byText(".room-menu", "참여자 2명"), "참여자 2명");
      await page.waitFor(`${PANEL("people")}?.open`);
      check(`${P}: 참여자 대화창의 첫 초점 '닫기'`, (await page.focused()) === "닫기", await page.focused());
      const people = await page.eval(`(() => { const p = ${PANEL("people")}; return { title: p.querySelector("h2").textContent, rows: [...p.querySelectorAll(".participants li")].map((li) => li.firstChild.textContent + [...li.querySelectorAll(".badge")].map((b) => "/" + b.textContent).join("")), remove: [...p.querySelectorAll("button[aria-label$='내보내기']")].map((b) => b.getAttribute("aria-label")) }; })()`);
      const meBadge = role === "owner" ? `${ownerName}/방장/나` : `${memberName}/나`;
      check(`${P}: 참여자 대화창 '함께 있는 사람 2명', 방장·나 표시`, people.title === "함께 있는 사람 2명" && people.rows.includes(meBadge) && people.rows.length === 2, people.rows);
      check(`${P}: 내보내기는 ${role === "owner" ? "방장에게 다른 참여자만" : "일반에게 없음"}`, role === "owner" ? people.remove.length === 1 && people.remove[0] === `${memberName} 님 내보내기` : people.remove.length === 0, people.remove);
      await page.shot("people");
      await page.dismiss(".room-panel");
      await page.waitFor(`!document.querySelector(".room-panel")`);
      check(`${P}: 참여자 대화창을 닫으면 '참여자 2명'으로 초점 복귀`, (await page.focused()) === "참여자 2명", await page.focused());

      // 8. 기존 거실 동선 회귀: 그 앞까지 걸어 A로 친구 양말(카드 쓰기), 내 양말(받은 카드 보기), 트리(장식 달기), 선물(선물 남기기).
      //    양말 칸은 방 상태의 참여자 순서대로다(시각 고정 서버에서는 같은 시각이라 실행마다 바뀔 수 있다).
      const other = role === "owner" ? memberName : ownerName;
      const mine = role === "owner" ? ownerName : memberName;
      const roomMap = createRoomMap(2);
      const { participants } = await page.eval(`fetch("/api" + location.pathname).then((r) => r.json())`);
      await page.eval(`document.activeElement?.blur()`);
      await page.examine(roomMap, spotOf(roomMap, stockingOf(participants, other)), `${other}의 양말`);
      await page.waitFor(`document.querySelector(".card-composer:not(.gift-composer)")?.open`);
      if (page.input === "touch") await page.tap(byText(".card-composer[open]", "닫기"), "카드 닫기");
      else await page.press("Escape");
      await page.waitFor(`!document.querySelector(".card-composer")`);
      const objectActions = {};
      for (const [target, name, what, action] of [
        [stockingOf(participants, mine), `${mine}의 양말 (나)`, "내 양말", "받은 카드 보기"],
        ["tree", "트리", "트리", "장식 달기"],
        ["gifts", "선물", "선물", "선물 남기기"],
      ]) {
        await page.eval(`document.activeElement?.blur()`);
        await page.examine(roomMap, spotOf(roomMap, target), name);
        await page.waitFor(`document.querySelector(".winter-room__dialog")?.open`);
        objectActions[what] = await page.eval(`[...document.querySelectorAll(".winter-room__dialog[open] button")].map((b) => b.textContent.trim()).includes(${JSON.stringify(action)})`);
        await page.dismiss(".winter-room__dialog");
        await page.waitFor(`!document.querySelector(".winter-room__dialog")?.open`);
      }
      check(`${P}: 기존 동선 그대로(친구 양말 → 카드 쓰기, 내 양말 → 받은 카드 보기, 트리 → 장식 달기, 선물 → 선물 남기기)`, Object.values(objectActions).every(Boolean), objectActions);
    }

    // 9. 방장: 복사 경로별 실제 붙여넣기 값. 정상·권한 거부(writeText 거절)·HTTP(navigator.clipboard 없음)에서
    //    성공 문구가 나오면 붙여넣기 값이 코드여야 하고, 아니면 실패 문구와 이전 값이어야 한다. 버튼·대화창 자리는 그대로다.
    const MODES = {
      normal: "",
      denied: `navigator.clipboard.writeText = () => Promise.reject(new DOMException("denied", "NotAllowedError"))`,
      http: `Object.defineProperty(navigator, "clipboard", { configurable: true, get: () => undefined })`,
    };
    for (const [mode, setup] of Object.entries(MODES)) {
      for (const [menu, kind, label, okText] of [["초대하기", "invite", "코드 복사", "입장 코드를 복사했어요."], ["내 개인 코드", "personal", "개인 코드 복사", "개인 코드를 복사했어요."]]) {
        await owner.goto(`${base}/rooms/${roomId}`);
        await owner.waitFor(HERO);
        // 새로 연 페이지는 Galmuri 글꼴이 늦게 적용돼 버튼 폭이 바뀐다. 글꼴이 다 들어온 뒤에 자리를 잰다.
        await owner.eval(`document.fonts.ready.then(() => true)`);
        if (setup) await owner.eval(setup);
        const seed = `seed-${mode}-${kind}`;
        await owner.seedClipboard(seed);
        await owner.eval(`document.activeElement?.blur()`);
        await owner.activate(byText(".room-menu", menu), menu);
        await owner.waitFor(`${PANEL(kind)}?.open && !!${byText(`.room-panel--${kind}`, label)}`);
        const value = kind === "invite" ? await owner.eval(`${PANEL("invite")}.querySelector(".room-code").textContent.replace(/\\D/g, "")`) : personalOf.owner;
        // 키보드는 Tab으로 버튼에 간 뒤(대화창이 스크롤될 수 있다) 자리를 잰다.
        const copyButton = byText(`.room-panel--${kind}`, label);
        let rectBefore;
        if (owner.input === "touch") {
          rectBefore = await owner.eval(RECTS(kind));
          await owner.tap(copyButton, label);
        } else {
          await owner.tabTo(copyButton, label);
          rectBefore = await owner.eval(RECTS(kind));
          await owner.press("Enter");
        }
        const text = await owner.waitFor(`(${STATUS(kind)}) || null`).catch(async (error) => {
          console.log(`진단 ${mode} ${kind}:`, JSON.stringify(await owner.eval(`({ open: !!${PANEL(kind)}?.open, focus: document.activeElement?.textContent.trim(), hasFocus: document.hasFocus(), button: !!(${copyButton}) })`)));
          throw error;
        });
        const rectAfter = await owner.eval(RECTS(kind));
        const focusAfter = await owner.focused();
        await owner.dismiss(".room-panel");
        await owner.waitFor(`!document.querySelector(".room-panel")`);
        const got = await owner.pasted();
        const ok = text === okText && got === value;
        check(`${tag} 방장 ${kind} 복사(${mode}): ${text === okText ? "성공 문구" : "실패 문구"}, 붙여넣기 ${got === value ? "코드" : got === seed ? "이전 값" : "다른 값"}, 자리 그대로${owner.input === "keyboard" ? ", 초점 유지" : ""}`,
          ok && rectBefore === rectAfter && (owner.input === "touch" || focusAfter === label), { layout: rectBefore === rectAfter, focusAfter, ...(rectBefore === rectAfter ? {} : { rectBefore, rectAfter }) });
      }
    }

    // 10. 일반: 처음 화면으로 → 입장 화면, 같은 브라우저로 재방문하면 개인 코드 안내는 없다.
    await member.eval(`document.activeElement?.blur()`);
    await member.activate(byText(".winter-room", "처음 화면으로", "a"), "처음 화면으로");
    await member.waitFor(`location.pathname === "/" && document.querySelector("h1")?.textContent === "타닥타닥"`);
    check(`${tag} 일반: 방문 '처음 화면으로' → 입장 화면`, true);
    await member.goto(`${base}/rooms/${roomId}`);
    await member.waitFor(HERO);
    check(`${tag} 일반: 재방문에는 환영창·조작 안내·배너·메뉴 표시가 없음`, await member.eval(`!document.querySelector(".room-panel--welcome, .winter-room__guide, .room-menu__notice, .room-menu [data-fresh]")`));

    // 11. 방장: 코드 바꾸기. 확인 창은 초대하기 위에 열리고 Esc는 확인 창만 닫는다.
    await owner.eval(`document.activeElement?.blur()`);
    await owner.activate(byText(".room-menu", "초대하기"), "초대하기");
    await owner.waitFor(`${PANEL("invite")}?.open`);
    await owner.activate(byText(".room-panel--invite", "코드 바꾸기"), "코드 바꾸기");
    await owner.waitFor(`document.querySelector(".room-management-dialog")?.open`);
    const stacked = await owner.eval(`({ panel: ${PANEL("invite")}.open, focus: document.activeElement.textContent.trim() })`);
    await owner.shot("rotate-confirm");
    await owner.press("Escape");
    await owner.waitFor(`!document.querySelector(".room-management-dialog")`);
    const afterEsc = await owner.eval(`({ panel: ${PANEL("invite")}?.open, focus: document.activeElement.textContent.trim() })`);
    check(`${tag} 방장: 코드 바꾸기 확인 창이 초대하기 위에 열리고(첫 초점 취소) Esc는 확인 창만 닫음, 초점은 코드 바꾸기`, stacked.panel && stacked.focus === "취소" && afterEsc.panel && afterEsc.focus === "코드 바꾸기", { stacked, afterEsc });
    if (owner.input === "touch") await owner.tap(byText(".room-panel--invite", "코드 바꾸기"), "코드 바꾸기");
    else await owner.press("Enter");
    await owner.waitFor(`document.querySelector(".room-management-dialog")?.open`);
    if (owner.input === "touch") await owner.tap(byText(".room-management-dialog[open]", "코드 바꾸기"), "확인 창 코드 바꾸기");
    else {
      await owner.tabTo(byText(".room-management-dialog[open]", "코드 바꾸기"), "확인 창 코드 바꾸기", 5);
      await owner.press("Enter");
    }
    await owner.waitFor(`!document.querySelector(".room-management-dialog") && ${PANEL("invite")}?.textContent.includes("입장 코드를 바꿨어요.")`);
    const newCode = await owner.eval(`${PANEL("invite")}.querySelector(".room-code").textContent.replace(/\\D/g, "")`);
    check(`${tag} 방장: 코드를 바꾸면 초대하기에 새 코드와 '입장 코드를 바꿨어요.'`, newCode.length === 8 && newCode !== code);
    await owner.shot("rotated");
    await owner.dismiss(".room-panel");
    await owner.waitFor(`!document.querySelector(".room-panel")`);

    // 12. 방장: 내보내기. 끝나면 참여자 제목으로 초점, 수가 줄고 일반 참여자는 거절된다.
    await owner.eval(`document.activeElement?.blur()`);
    await owner.activate(byText(".room-menu", "참여자 2명"), "참여자 2명");
    await owner.waitFor(`${PANEL("people")}?.open`);
    await owner.activate(byLabel(`${memberName} 님 내보내기`), "내보내기");
    await owner.waitFor(`document.querySelector(".room-management-dialog")?.open`);
    if (owner.input === "touch") await owner.tap(byText(".room-management-dialog[open]", "내보내기"), "확인 창 내보내기");
    else {
      await owner.tabTo(byText(".room-management-dialog[open]", "내보내기"), "확인 창 내보내기", 5);
      await owner.press("Enter");
    }
    await owner.waitFor(`!document.querySelector(".room-management-dialog") && ${PANEL("people")}?.textContent.includes("${memberName} 님을 내보냈어요.")`);
    const removed = await owner.eval(`({ focus: document.activeElement.tagName + ":" + document.activeElement.textContent, rows: ${PANEL("people")}.querySelectorAll(".participants li").length })`);
    check(`${tag} 방장: 내보내면 대화창에 알림, 초점은 '함께 있는 사람 1명' 제목, 목록 1명`, removed.focus === "H2:함께 있는 사람 1명" && removed.rows === 1, removed);
    await owner.shot("removed");
    await owner.dismiss(".room-panel");
    await owner.waitFor(`!document.querySelector(".room-panel")`);
    // 선반의 두 칸 앞에 차례로 서서 A 버튼 이름을 읽는다. 내 양말만 남고 둘째 칸 앞에는 살펴볼 것이 없어야 한다.
    const shelf = [];
    const twoStockings = createRoomMap(2);
    for (const slot of [0, 1]) {
      await walkTo(owner.walker(), twoStockings, spotOf(twoStockings, { stocking: slot }));
      shelf.push(await owner.facing());
    }
    const menuAfter = { people: !!(await owner.eval(`!!${byText(".room-menu", "참여자 1명")}`)), shelf };
    check(`${tag} 방장: 메뉴가 '참여자 1명', 내보낸 사람의 양말이 선반에서 사라짐(첫 칸 내 양말, 둘째 칸 빈 자리)`,
      menuAfter.people && shelf[0] === `${ownerName}의 양말 (나)` && shelf[1] === "", menuAfter);
    await member.waitFor(`document.querySelector("h1")?.textContent === "들어갈 수 없는 방"`, 6000);
    check(`${tag} 일반: 내보낸 뒤 열린 거실이 '들어갈 수 없는 방'`, true);
  }
}

let failed = false;
try {
  await main();
} catch (error) {
  failed = true;
  console.error("FAIL ", String(error));
} finally {
  chrome.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
if (failed || checks.some((c) => !c.ok)) process.exit(1);
console.log(`\n방 메뉴 여정 ${checks.length}개 모두 통과`);
