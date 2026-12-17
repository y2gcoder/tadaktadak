#!/usr/bin/env node
// 두 브라우저 선물 여정(#25, #57): node scripts/gift-browsers.mjs <base-url> <clock-file> [캡처-디렉터리]
// 대상은 scripts/clock-server.mjs(빌드한 Worker + 임시 SQLite, clock-file의 시각을 서버 시각으로 씀)다. 이 스크립트가 clock-file에
// 공개 1분 전·30초 전·정각을 차례로 써서 서버 시각을 바꾼다. Chrome·Chromium(CHROME_PATH, 없으면 PATH의 google-chrome·chromium 등)을
// 헤드리스로 띄우고 CDP로 쿠키 저장소가 분리된 브라우저 컨텍스트 둘을 조종한다.
//   A: 390×844 휴대폰, 터치 입력(탭)   B: 320×568 휴대폰, 키보드 입력만(Tab·Enter·글자 입력)
// 거실은 걷는 지도다(#111). 처음 뜨는 조작 안내를 닫고, A는 패드를 탭해 걷고 A 버튼을 탭하며, B는 방향키로 걷고 Enter로 살펴본다.
// 여정: 거실 → 선물 앞 → 선물 남기기(작성 화면에서 공개 대상·시각을 보고 바로 놓기) → 저장 직후 내 거실과 다른 사람의 열린 거실에 상자 → 공개 전 화면·응답에 글과 보낸 사람 없음
//       → 서버 시각 정각 → 두 브라우저에서 첫·다음 상자 개별 개봉. 이전 이동, 터치 닫기·Esc와 초점 복귀도 확인한다.
// 판정: 모든 항목이 ok면 종료 코드 0. 선물 글은 출력하지 않는다. 캡처에는 시험용 글만 담긴다.
import { spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { createRoomMap, GUIDE_TITLE, KEYS as ARROWS, PAD, spotOf, stockingOf, walkTo } from "../.agents/skills/verify-tadaktadak/scripts/game-room.mjs";

const [base, clockFile, shots] = process.argv.slice(2);
if (!base || !clockFile) {
  console.error("사용법: node scripts/gift-browsers.mjs <base-url> <clock-file> [캡처-디렉터리]");
  process.exit(2);
}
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

const OPENS_AT = "2026-12-24T15:00:00.000Z";
const PORT = Number(process.env.CDP_PORT ?? 9338);
const POLL_LIMIT_MS = 4000; // 3초 재조회 + 요청·그리기 여유
const MAP = createRoomMap(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function setClock(iso) {
  writeFileSync(clockFile + ".gift-browsers", iso);
  renameSync(clockFile + ".gift-browsers", clockFile);
}
const ITEMS = { A: "코코아", B: "쿠키" };
const BODIES = { A: "터치로 남긴 시험 선물 글 4b1c", B: "키보드로 남긴 시험 선물 글 8e2d" };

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

const KEYS = { Space: { key: " ", code: "Space", vk: 32, text: " " }, ArrowUp: { code: "ArrowUp", vk: 38 }, ArrowDown: { code: "ArrowDown", vk: 40 }, ArrowLeft: { code: "ArrowLeft", vk: 37 }, ArrowRight: { code: "ArrowRight", vk: 39 }, Enter: { code: "Enter", vk: 13, text: "\r" }, Tab: { code: "Tab", vk: 9 }, Escape: { code: "Escape", vk: 27 } };

class Page {
  constructor(cdp, sessionId, label) {
    this.cdp = cdp;
    this.s = sessionId;
    this.label = label;
  }
  send(m, p) {
    return this.cdp.send(m, p, this.s);
  }
  async eval(expr) {
    const r = await this.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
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
  async shot(name) {
    if (!shots) return;
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(shots, name), Buffer.from(data, "base64"));
  }
  async tapSelector(selector) {
    const r = await this.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!r) throw new Error(`${this.label}: 없음 ${selector}`);
    await this.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [r] });
    await this.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  // 열린 대화창 안에서 글자가 같은 버튼을 탭한다.
  async tapButton(dialog, text) {
    await this.tapSelector(`${dialog}[open] [data-tap="${await this.mark(dialog, text)}"]`);
  }
  mark(dialog, text) {
    return this.eval(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${dialog}[open] button`)})].find((b) => b.textContent.trim() === ${JSON.stringify(text)}); if (!b) return null; b.dataset.tap = String(Math.random()).slice(2); return b.dataset.tap; })()`);
  }
  async press(key) {
    const k = KEYS[key];
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", key: k.key ?? key, code: k.code, windowsVirtualKeyCode: k.vk, text: k.text });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key: k.key ?? key, code: k.code, windowsVirtualKeyCode: k.vk });
  }
  // Tab만으로 조건에 맞는 요소까지 초점을 옮긴다. 몇 번 눌렀는지 돌려준다.
  async tabTo(condition, limit = 40) {
    for (let i = 1; i <= limit; i++) {
      await this.press("Tab");
      if (await this.eval(`(() => { const e = document.activeElement; return Boolean(e && (${condition})); })()`)) return i;
    }
    throw new Error(`${this.label}: Tab ${limit}번 안에 초점이 닿지 않음 ${condition}`);
  }
  type(text) {
    return this.send("Input.insertText", { text });
  }
  // 걷기 손잡이(game-room.mjs의 walkTo에 넘긴다). 터치는 패드 버튼을 탭하고, 키보드는 방향키를 누른다.
  driver(touch) {
    return {
      hero: () => this.eval(`(() => { const h = document.querySelector(".winter-room__hero"); const [x, y] = h.dataset.tile.split(",").map(Number); return { x, y, facing: h.dataset.facing }; })()`),
      press: (direction) => touch ? this.tapSelector(`button[aria-label="${PAD[direction]}"]`) : this.press(ARROWS[direction]),
    };
  }
}

const checks = [];
const timings = {};
const check = (label, ok, detail) => {
  checks.push({ label, ok: Boolean(ok) });
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
};

// 상자 레이어의 상자 수가 바뀐 시각을 남긴다.
const INIT = `
window.__boxes = [];
const __watch = () => {
  const layer = document.querySelector(".gift-boxes");
  if (!layer) return setTimeout(__watch, 20);
  window.__boxes.push([layer.children.length, Date.now()]);
  new MutationObserver(() => window.__boxes.push([layer.children.length, Date.now()])).observe(layer, { childList: true });
};
__watch();
`;

const profile = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "tadak-gift-browsers-"));
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore" });

async function main() {
  setClock(new Date(Date.parse(OPENS_AT) - 60_000).toISOString());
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

  async function open(label, width, height, touch) {
    const { browserContextId } = await cdp.send("Target.createBrowserContext", { disposeOnDetach: true });
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(cdp, sessionId, label);
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
    if (touch) await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: INIT });
    return page;
  }
  const A = await open("A(방장·터치 390×844)", 390, 844, true);
  const B = await open("B(친구·키보드 320×568)", 320, 568, false);

  await A.goto(base + "/");
  const room = await A.eval(`fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "선물 방장" }) }).then((r) => r.json())`);
  await B.goto(base + "/");
  const joined = await B.eval(`fetch("/api/rooms/join", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: "${room.room.code}", name: "선물 친구" }) }).then((r) => r.json())`);
  check("두 브라우저가 같은 방의 다른 참여자", joined.room.id === room.room.id && joined.me.id !== room.me.id);
  const roomId = room.room.id;
  await A.goto(`${base}/rooms/${roomId}`);
  await B.goto(`${base}/rooms/${roomId}`);
  for (const p of [A, B]) await p.waitFor(`document.querySelector(".gift-boxes")?.dataset.count === "0" && !!document.querySelector(".tree-decorations")`);
  // 새 브라우저라 거실 조작 안내가 한 번 뜬다. A는 '알겠어요'를 탭하고, B는 초점이 '알겠어요'에 있는 것을 보고 Enter로 닫는다.
  for (const p of [A, B]) await p.waitFor(`document.querySelector("dialog[open] h2")?.textContent === ${JSON.stringify(GUIDE_TITLE)}`);
  await A.tapButton("dialog", "알겠어요");
  check("B: 조작 안내가 뜨면 초점이 '알겠어요'", await B.waitFor(`document.activeElement?.textContent.trim() === "알겠어요"`));
  await B.press("Enter");
  for (const p of [A, B]) await p.waitFor(`!document.querySelector("dialog[open]")`);
  // 선물 이름표는 선물 앞에 섰을 때 A 버튼에 붙는 이름이다. A는 패드를 탭해, B는 방향키로 선물 앞까지 걷는다.
  const label = (p) => p.eval(`document.querySelector(".winter-room__examine-caption").textContent.trim().replace(/^살펴보기 · /, "")`);
  await walkTo(A.driver(true), MAP, spotOf(MAP, "gifts"));
  timings.keysToGifts = await walkTo(B.driver(false), MAP, spotOf(MAP, "gifts"));
  check("처음 거실: 두 브라우저 모두 선물 앞에서 이름표 '선물', 상자 0개", (await label(A)) === "선물" && (await label(B)) === "선물");
  await A.shot("01-a-living-room.png");
  await B.shot("01-b-living-room.png");

  // A: 터치로 선물 앞 A → 선물 남기기 → 아이템·한마디 → 트리 아래에 놓기(확인 단계 없음, #37)
  await A.tapSelector(".winter-room__examine");
  await A.waitFor(`document.querySelector(".winter-room__dialog")?.open`);
  const beforeActions = await A.eval(`[...document.querySelectorAll(".winter-room__dialog[open] button")].map((b) => b.textContent.trim())`);
  check("공개 전 빈 선물의 대화창: '선물 남기기'가 있고 '선물 열어 보기' 없음", beforeActions.includes("선물 남기기") && !beforeActions.includes("선물 열어 보기"), beforeActions);
  await A.tapButton(".winter-room__dialog", "선물 남기기");
  await A.waitFor(`document.querySelector(".gift-composer")?.open`);
  await A.tapSelector('.gift-composer__choice:has([value="cocoa"])');
  check("A: 코코아를 탭해 하나만 선택", await A.eval('document.querySelector(".gift-composer input:checked")?.value === "cocoa"'));
  await A.tapSelector(".gift-composer textarea");
  await A.type(BODIES.A);
  await A.shot("02-a-compose.png");
  const composeA = await A.eval(`(() => { const d = document.querySelector(".gift-composer"); return { summary: d.querySelector(".card-composer__summary")?.textContent ?? "", buttons: [...d.querySelectorAll("button")].map((b) => b.textContent.trim()) }; })()`);
  check("A: 작성 화면의 '트리 아래에 놓기' 위에 공개 대상(이 방의 모두)·시각(12월 25일 0시), 확인 단계 버튼 없음",
    composeA.summary.includes("이 방의 모두") && composeA.summary.includes("12월 25일 0시") && composeA.buttons.includes("트리 아래에 놓기") && !composeA.buttons.includes("내용 확인"), composeA.buttons);
  await A.tapButton(".gift-composer", "트리 아래에 놓기");
  const sentAtA = await A.eval(`(async () => { for (;;) { if (document.querySelector(".gift-composer h2")?.textContent === "선물을 놓았어요") return Date.now(); await new Promise((r) => setTimeout(r, 10)); } })()`);
  const boxA = await A.waitFor(`window.__boxes.find(([n]) => n === 1)?.[1] ?? null`, 2000);
  timings.localBoxAfterSaveMs = Math.max(0, boxA - sentAtA);
  check("A: 저장하자마자 자기 거실에 상자 1개(재조회를 기다리지 않음)", boxA - sentAtA < 500, timings.localBoxAfterSaveMs);
  await A.shot("03-a-sent.png");
  await A.tapButton(".gift-composer", "거실로");
  await A.waitFor(`!document.querySelector(".gift-composer")`);
  check("A: 거실로 돌아오면 이름표 '선물 1개'", (await label(A)) === "선물 1개");

  const boxB = await B.waitFor(`window.__boxes.find(([n]) => n === 1)?.[1] ?? null`, POLL_LIMIT_MS + 2000);
  timings.otherRoomBoxMs = boxB - sentAtA;
  check(`B: 열어 둔 거실에 ${POLL_LIMIT_MS}ms 안에 상자가 나타남`, timings.otherRoomBoxMs <= POLL_LIMIT_MS, timings.otherRoomBoxMs);
  const hiddenInB = await B.eval(`(async () => {
    const r = await fetch("/api/rooms/${roomId}/gifts").then((r) => r.text());
    return { response: r.includes('"item"') || r.includes(${JSON.stringify(BODIES.A)}) || r.includes("${room.me.id}") || r.includes("선물 방장"), page: !!document.querySelector(".gift-item-art") || document.documentElement.innerHTML.includes(${JSON.stringify(BODIES.A)}) };
  })()`);
  check("공개 전: B의 선물 응답에 아이템·글·보낸 사람 ID·이름 없음, 화면에도 아이템·글 없음", !hiddenInB.response && !hiddenInB.page, hiddenInB);
  await B.shot("04-b-box-appeared.png");

  // 남긴 순서가 서버 시각으로 정해지도록 B는 30초 뒤에 남긴다.
  setClock(new Date(Date.parse(OPENS_AT) - 30_000).toISOString());
  // B: 키보드만으로 선물 앞 Enter(A) → 선물 남기기 → 아이템·한마디 → 트리 아래에 놓기
  await B.press("Enter");
  await B.waitFor(`document.querySelector(".winter-room__dialog")?.open`);
  await B.tabTo(`e.textContent.trim() === "선물 남기기"`, 10);
  await B.press("Enter");
  await B.waitFor(`document.querySelector(".gift-composer")?.open`);
  await B.tabTo(`e.type === "radio" && e.value === "cocoa"`, 5);
  await B.press("Space");
  await B.press("ArrowRight");
  check("B: Tab·Space·방향키로 쿠키를 선택", await B.eval('document.activeElement.value === "cookie" && document.activeElement.checked'));
  await B.tabTo(`e.tagName === "TEXTAREA"`, 5);
  await B.type(BODIES.B);
  await B.tabTo(`e.textContent.trim() === "트리 아래에 놓기"`, 5);
  const fits = await B.eval(`(() => { const r = document.activeElement.getBoundingClientRect(); return r.bottom <= innerHeight && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; })()`);
  check("B 320×568: 작성 화면의 '트리 아래에 놓기'가 화면 안, 가로 스크롤 없음", fits);
  await B.shot("05-b-compose.png");
  await B.press("Enter");
  const sentAtB = await B.eval(`(async () => { for (;;) { if (document.querySelector(".gift-composer h2")?.textContent === "선물을 놓았어요") return Date.now(); await new Promise((r) => setTimeout(r, 10)); } })()`);
  check("B: 키보드로 선물을 놓고 상자 2개", (await B.waitFor(`window.__boxes.find(([n]) => n === 2)?.[1] ?? null`, 2000)) - sentAtB < 500);
  await B.tabTo(`e.textContent.trim() === "거실로"`, 5);
  await B.press("Enter");
  await B.waitFor(`!document.querySelector(".gift-composer")`);
  const boxA2 = await A.waitFor(`window.__boxes.find(([n]) => n === 2)?.[1] ?? null`, POLL_LIMIT_MS + 2000);
  check(`A: B의 선물 상자가 ${POLL_LIMIT_MS}ms 안에 나타남`, boxA2 - sentAtB <= POLL_LIMIT_MS, boxA2 - sentAtB);
  const placed = await A.eval(`(() => { const s = document.querySelector(".winter-room__viewport").getBoundingClientRect(); const l = document.querySelector(".winter-room__textbox").getBoundingClientRect(); return [...document.querySelectorAll(".gift-boxes__box")].every((b) => { const r = b.getBoundingClientRect(); const underLabel = r.left < l.right && r.right > l.left && r.top < l.bottom && r.bottom > l.top; return !underLabel && r.left >= s.left && r.right <= s.right + 1 && r.bottom <= s.bottom + 1 && r.width > 10; }); })()`);
  check("선물 앞에 서면 상자가 거실 화면 안 선물 깔개에 보이고 이름 글상자에 가리지 않으며 휴대폰 화면에서 보이는 크기", placed);
  await A.shot("06-a-two-boxes.png");
  await B.shot("06-b-two-boxes.png");

  // 카드·트리 장식: 친구 양말 앞 A는 카드 쓰기, 트리 앞 A는 장식 달기 동작이 그대로 있다. 끝나면 선물 앞으로 돌아온다.
  const { participants } = await A.eval(`fetch("/api/rooms/${roomId}").then((r) => r.json())`);
  await walkTo(A.driver(true), MAP, spotOf(MAP, stockingOf(participants, "선물 친구")));
  await A.tapSelector(".winter-room__examine");
  await A.waitFor(`document.querySelector(".card-composer:not(.gift-composer)")?.open`);
  await A.tapButton(".card-composer", "닫기");
  await A.waitFor(`!document.querySelector(".card-composer")`);
  await walkTo(A.driver(true), MAP, spotOf(MAP, "tree"));
  await A.tapSelector(".winter-room__examine");
  await A.waitFor(`document.querySelector(".winter-room__dialog")?.open`);
  const treeActions = await A.eval(`[...document.querySelectorAll(".winter-room__dialog[open] button")].map((b) => b.textContent.trim())`);
  await A.tapButton(".winter-room__dialog", "닫기");
  check("카드 쓰기(친구 양말)와 장식 달기(트리) 동작이 그대로", treeActions.includes("장식 달기"), treeActions);
  await A.waitFor(`!document.querySelector("dialog[open]")`);
  await walkTo(A.driver(true), MAP, spotOf(MAP, "gifts"));

  // 선물 앞에서 A(터치는 A 탭, 키보드는 Enter)로 선물 대화창을 열어 버튼 글자를 읽고 닫는다(터치는 닫기 탭, 키보드는 Esc).
  async function giftActions(p, touch) {
    if (touch) await p.tapSelector(".winter-room__examine");
    else await p.press("Enter");
    await p.waitFor(`document.querySelector(".winter-room__dialog")?.open`);
    const actions = await p.eval(`[...document.querySelectorAll(".winter-room__dialog[open] button")].map((b) => b.textContent.trim())`);
    if (touch) await p.tapButton(".winter-room__dialog", "닫기");
    else await p.press("Escape");
    await p.waitFor(`!document.querySelector("dialog[open]")`);
    return actions;
  }

  // 서버 시각을 공개 정각으로. 다음 재조회에서 두 거실 모두 열린 상태가 된다.
  setClock(OPENS_AT);
  const openedAt = Date.now();
  const opened = {};
  for (const [p, touch, name] of [[A, true, "A"], [B, false, "B"]]) {
    while (!(opened[name] = (await giftActions(p, touch)).includes("선물 열어 보기")) && Date.now() - openedAt < POLL_LIMIT_MS + 2000) await sleep(100);
  }
  timings.openedWithinMs = Date.now() - openedAt;
  check(`공개 정각 뒤 ${POLL_LIMIT_MS + 2000}ms 안에 두 거실 모두 '선물 열어 보기'`, opened.A && opened.B, timings.openedWithinMs);

  const shelf = ".gift-shelf";
  const examineButton = ".winter-room__examine";
  const heading = (p, text) => p.waitFor(`document.querySelector("${shelf}[open] h2")?.textContent === ${JSON.stringify(text)}`);
  const popup = (p) => p.waitFor(`document.querySelector("${shelf}")?.open`);
  const keyButton = async (p, text) => {
    await p.tabTo(`e.tagName === "BUTTON" && e.textContent.trim() === ${JSON.stringify(text)}`, 12);
    await p.press("Enter");
  };
  const wrapped = (p, slot) => p.eval(`(() => {
    const d = document.querySelector("${shelf}[open]");
    const box = d.querySelector(".gift-shelf__box");
    const roomBox = document.querySelectorAll(".gift-boxes__box")[${slot}];
    return box?.getAttribute("aria-hidden") === "true" && !!roomBox && box.dataset.color === roomBox.dataset.color &&
      !d.querySelector(".gift-item-art, .card-inbox__from, .card-inbox__body") &&
      !d.innerHTML.includes(${JSON.stringify(BODIES.A)}) && !d.innerHTML.includes(${JSON.stringify(BODIES.B)}) &&
      !d.innerHTML.includes("선물 방장") && !d.innerHTML.includes("선물 친구");
  })()`);
  const reads = (p, name, body, item) => p.eval(`(() => {
    const d = document.querySelector("${shelf}[open]");
    return d.querySelector(".gift-shelf__item h3")?.textContent === ${JSON.stringify(item)} &&
      d.querySelector(".card-inbox__from strong")?.textContent === ${JSON.stringify(name)} &&
      d.querySelector(".card-inbox__body")?.textContent === ${JSON.stringify(body)} &&
      ![...d.querySelectorAll("button")].some((b) => b.textContent === "선물 열기");
  })()`);

  await A.tapSelector(examineButton);
  await A.waitFor(`document.querySelector(".winter-room__dialog")?.open`);
  await A.tapButton(".winter-room__dialog", "선물 열어 보기");
  await popup(A);
  await heading(A, "선물 1 / 2");
  const firstWrapped = await wrapped(A, 0);
  check("A(터치): 정각에 첫 상자가 닫혀 있고 글·보낸 사람은 DOM에 없음", firstWrapped);
  await A.shot("07-a-wrapped-1.png");
  if (!firstWrapped) throw new Error("첫 상자가 열린 채로 표시됨");
  await A.tapButton(shelf, "선물 열기");
  check("A: 열기를 눌러 첫 선물 글과 보낸 사람을 읽음", await reads(A, "선물 방장", BODIES.A, ITEMS.A));
  await A.shot("08-a-opened-1.png");
  await A.tapButton(shelf, "다음 선물");
  await heading(A, "선물 2 / 2");
  check("A: 다음 선물의 상자도 열기 전까지 닫혀 있음", await wrapped(A, 1));
  await A.shot("09-a-wrapped-2.png");
  await A.tapButton(shelf, "선물 열기");
  check("A: 두 번째 선물도 개별 개봉", await reads(A, "선물 친구", BODIES.B, ITEMS.B));
  await A.shot("10-a-opened-2.png");
  await A.tapButton(shelf, "이전 선물");
  await heading(A, "선물 1 / 2");
  check("A: 이전으로 가면 이미 연 선물의 글을 다시 읽음", await reads(A, "선물 방장", BODIES.A, ITEMS.A));
  await A.tapButton(shelf, "거실로");
  check("A: 거실로 닫으면 A 버튼으로 초점 복귀",
    await A.waitFor(`!document.querySelector("${shelf}") && document.activeElement.matches("${examineButton}")`));

  // 방장의 개봉과 별개로 친구도 두 선물을 각각 열어야 한다.
  await B.press("Enter");
  await B.waitFor(`document.querySelector(".winter-room__dialog")?.open`);
  await keyButton(B, "선물 열어 보기");
  await popup(B);
  await heading(B, "선물 1 / 2");
  check("B(키보드 320×568): 첫 상자는 닫혀 있음", await wrapped(B, 0));
  await B.shot("11-b-wrapped-1.png");
  await keyButton(B, "선물 열기");
  check("B: 키보드로 첫 상자를 개봉", await reads(B, "선물 방장", BODIES.A, ITEMS.A));
  await B.shot("12-b-opened-1.png");
  await keyButton(B, "다음 선물");
  await heading(B, "선물 2 / 2");
  check("B: 키보드로 다음 포장 상자, 가로 스크롤 없음",
    await wrapped(B, 1) && await B.eval(`document.documentElement.scrollWidth <= innerWidth`));
  await B.shot("13-b-wrapped-2.png");
  await keyButton(B, "선물 열기");
  check("B: 키보드로 두 번째 상자를 개봉", await reads(B, "선물 친구", BODIES.B, ITEMS.B));
  await B.shot("14-b-opened-2.png");
  await B.press("Escape");
  // 키보드는 페이지 어디서나 걷고 살펴보므로, 닫은 뒤 초점이 대화창 밖 거실(창을 열기 전 자리)에 있고 Enter가 다시 선물을 연다.
  check("B: Esc로 닫으면 초점이 거실로 돌아오고 Enter로 선물 창을 다시 엶",
    await B.waitFor(`!document.querySelector("${shelf}") && !document.activeElement.closest("dialog") && (document.activeElement === document.body || !!document.activeElement.closest(".winter-room"))`)
      && (await giftActions(B, false)).includes("선물 열어 보기"));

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
console.log(JSON.stringify({ timings }, null, 2));
if (failed || checks.some((c) => !c.ok)) process.exit(1);
console.log("선물 두 브라우저 여정 모두 통과");
