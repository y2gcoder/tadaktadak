#!/usr/bin/env node
// 카드·선물 작성 화면 여정(#37): node .agents/skills/verify-tadaktadak/scripts/compose-browsers.mjs <base-url> <clock-file> <증거-디렉터리>
// 대상은 clock.sh start로 띄운 scripts/clock-server.mjs다. 이 스크립트가 clock-file을 공개 1분 전으로 두고, 마감 단계에서만 정각으로 바꾼다(임시 파일에 쓰고 rename).
// Chrome(CHROME_PATH, 없으면 PATH의 google-chrome·chromium 등)을 헤드리스로 띄우고 쿠키 저장소가 분리된 컨텍스트 둘(방장·친구)을
// 390×844·320×568에서 각각 터치(탭)와 키보드(Tab·Enter)로 조종한다. 방 만들기·입장은 페이지 안 fetch로 한다(입장 화면은 card-browsers.mjs가 본다).
// 거실은 걷는 지도다(#111). 처음 뜨는 조작 안내를 닫고, 터치는 패드를 탭해 걷고 A를 탭하며, 키보드는 방향키로 걷고 Space로 살펴본다.
// 크기·입력 방식마다: 카드 — 빈 글·501자 거절 → 받는 사람·여는 시각을 보고 '카드 보내기' → 완료 → 한 장 더(응답 유실 → 글 보존 → 다시 보내기 한 번만 저장)
//   → 정각에 보내기(마감 문구·글 보존·버튼 비활성·화면 안) → 공개 뒤 친구가 받은 카드 2장.
//   선물 — 아이템 미선택·201자 거절 → 공개 대상·시각을 보고 '트리 아래에 놓기' → 상대 거실 4초 안 → 하나 더(응답 유실 → 글 보존 → 한 번만 저장) → 상자 2개.
// 화면 키보드 근사: 보이는 크기에서 입력란에 초점을 준 다음(탭·Tab, 강제 blur/focus 없음) 보이는 높이를 키보드만큼 줄여(390×844 → 390×508,
//   320×568 → 320×315) 열린 직후와 글을 넣은 뒤에 입력란·커서·보내기 버튼·닫기·요약·오류 문구가 보이고 hit-test로 눌리는지 잰다.
//   응답 유실·마감 문구가 남은 상태도 같은 방식으로 잰다. WebKit은 compose-engines.mjs(Playwright)로 같은 판정을 한다.
//   헤드리스 Chrome은 레이아웃 뷰포트째 줄이므로(Android interactive-widget=resizes-content와 같은 모양) 실제 iOS·Android 가상 키보드 확인을 대신하지 않는다.
// 판정: 모든 항목이 ok면 종료 코드 0. 입장 코드·쿠키는 출력하지 않는다. 캡처는 작성 창이 열린 화면만 남긴다.
import { spawn } from "node:child_process";
import { accessSync, constants, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { createRoomMap, GUIDE_TITLE, PAD, spotOf, stockingOf, walkTo } from "./game-room.mjs";

const [base, clockFile, evidence] = process.argv.slice(2);
if (!base || !clockFile || !evidence) {
  console.error("사용법: node compose-browsers.mjs <base-url> <clock-file> <증거-디렉터리>");
  process.exit(2);
}
mkdirSync(evidence, { recursive: true });
const CHROME = process.env.CHROME_PATH || findOnPath(["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome"]);
if (!CHROME) {
  console.error("Chrome을 찾지 못했습니다. CHROME_PATH에 Chrome·Chromium 실행 파일 경로를 지정하세요.");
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

const PRE = "2026-12-24T14:59:00.000Z";
const OPEN = "2026-12-24T15:00:00.000Z";
const PORT = Number(process.env.CDP_PORT ?? 9336);
// 두 사람 방이라 선반에 양말이 둘이다. 어느 칸이 친구 것인지는 방 상태의 참여자 순서로 찾는다.
const MAP = createRoomMap(2);
const ARROWS = { up: ["ArrowUp", 38], down: ["ArrowDown", 40], left: ["ArrowLeft", 37], right: ["ArrowRight", 39] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function setClock(value) {
  const next = join(dirname(clockFile), ".clock.compose-browsers");
  writeFileSync(next, value);
  renameSync(next, clockFile);
}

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
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(evidence, name), Buffer.from(data, "base64"));
  }
  // 조건에 맞는 요소에 표식을 달고 그 가운데를 탭한다. find는 요소를 돌려주는 페이지 쪽 식이다.
  async tap(find, what) {
    const r = await this.eval(`(() => { const e = (${find}); if (!e) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!r) throw new Error(`${this.label}: 없음 ${what}`);
    await this.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [r] });
    await this.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  // 열린 대화창(없으면 문서) 안에서 글자가 같은 버튼.
  tapButton(text, scope = "dialog[open]") {
    return this.tap(`[...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find((b) => b.textContent.trim() === ${JSON.stringify(text)})`, `버튼 ${text}`);
  }
  tapLabel(label) {
    return this.tap(`document.querySelector(${JSON.stringify(`button[aria-label="${label}"]`)})`, `버튼 ${label}`);
  }
  // 제목이 sectionTitle인 구역 안의 라벨 label에 이어진 입력란에 글자를 넣는다.
  async fill(sectionTitle, label, text) {
    await this.tap(`(() => { const s = [...document.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent.trim() === ${JSON.stringify(sectionTitle)}); const l = s && [...s.querySelectorAll("label")].find((l) => l.textContent.trim() === ${JSON.stringify(label)}); return l && document.getElementById(l.htmlFor); })()`, `${sectionTitle} › ${label}`);
    await this.send("Input.insertText", { text });
  }
  async key(name, code, text) {
    const k = { key: name, code: name === " " ? "Space" : name, windowsVirtualKeyCode: code };
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", ...k, ...(text ? { text } : {}) });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...k });
  }
  // 걷기 손잡이(game-room.mjs의 walkTo에 넘긴다). 터치는 패드 버튼을 탭하고, 키보드는 방향키를 누른다.
  driver(mode) {
    return {
      hero: () => this.eval(`(() => { const h = document.querySelector(".winter-room__hero"); const [x, y] = h.dataset.tile.split(",").map(Number); return { x, y, facing: h.dataset.facing }; })()`),
      press: (direction) => mode === "touch" ? this.tapLabel(PAD[direction]) : this.key(...ARROWS[direction]),
    };
  }
  // 물건 앞까지 걸어가 A 버튼 이름이 name인지 보고 A를 누른다(터치는 A 탭, 키보드는 Space).
  async examine(target, name, mode) {
    await walkTo(this.driver(mode), MAP, spotOf(MAP, target));
    await this.waitFor(`document.querySelector(".winter-room__examine-caption")?.textContent.trim() === ${JSON.stringify(`살펴보기 · ${name}`)}`);
    if (mode === "touch") await this.tap(`document.querySelector(".winter-room__examine")`, "A");
    else await this.key(" ", 32, " ");
  }
  dialogTitle() {
    return this.eval(`document.querySelector("dialog[open] h2")?.textContent.trim() ?? null`);
  }
  waitTitle(text, timeout) {
    return this.waitFor(`document.querySelector("dialog[open] h2")?.textContent.trim() === ${JSON.stringify(text)}`, timeout);
  }
}


const checks = [];
const check = (label, ok, detail) => {
  checks.push({ label, ok: Boolean(ok) });
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
};

const CARD = {
  first: "메리 크리스마스!\n올해 같이 보낸 겨울 고마웠어.\n내년에도 잘 부탁해. 시험 카드 a1",
  retry: "응답을 못 받고 다시 보낸 시험 카드 b2",
  late: "자정에 늦은 시험 카드 c3",
  invalid: "카드 내용을 1~500자로 적어 주세요.",
  lost: "보낸 결과를 확인하지 못했어요. ‘카드 보내기’를 다시 누르면 한 번만 보내져요.",
  closed: "카드 보내기는 12월 25일 0시(한국 시간)에 마감됐어요.",
};
const GIFT = {
  first: "트리 아래 시험 선물 g1\n모두 따뜻한 겨울 보내요",
  retry: "응답을 못 받고 다시 놓은 시험 선물 g2",
  missing: "선물을 하나 골라 주세요.",
  invalid: "한마디를 200자 안으로 적어 주세요.",
  lost: "놓은 결과를 확인하지 못했어요. 다시 누르면 한 번만 놓여요.",
};
// 화면 키보드 높이(추천 막대 포함) 근사: iPhone 14급 390×844에서 336pt, iPhone SE 1세대 320×568에서 253pt.
const KEYBOARD = { 844: 336, 568: 253 };
const SCENARIOS = [[390, 844, "touch"], [390, 844, "keyboard"], [320, 568, "touch"], [320, 568, "keyboard"]];

const profile = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "tadak-compose-browsers-"));
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore" });

async function main() {
  let ws;
  for (let i = 0; i < 50 && !ws; i++) {
    try {
      ws = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl;
    } catch {
      await sleep(200);
    }
  }
  if (!ws) throw new Error(`Chrome CDP(127.0.0.1:${PORT})에 붙지 못했습니다`);
  const cdp = await Cdp.connect(ws);
  console.log(`브라우저: ${(await cdp.send("Browser.getVersion")).product}`);
  for (const [width, height, mode] of SCENARIOS) await scenario(cdp, width, height, mode);
}

async function scenario(cdp, width, height, mode) {
  const tag = `${width}x${height}-${mode}`;
  console.log(`\n== ${tag} ==`);
  setClock(PRE);
  const metrics = (h) => ({ width, height: h, deviceScaleFactor: 2, mobile: true });
  async function open(label) {
    const { browserContextId } = await cdp.send("Target.createBrowserContext", { disposeOnDetach: true });
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(cdp, sessionId, `${label} ${tag}`);
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Emulation.setDeviceMetricsOverride", metrics(height));
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    return page;
  }
  const owner = await open("방장");
  const friend = await open("친구");
  let step = 0;
  const shot = (name) => owner.shot(`${tag}-${String(++step).padStart(2, "0")}-${name}.png`);

  await owner.goto(base + "/");
  await friend.goto(base + "/");
  const room = await owner.eval(`fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "방장" }) }).then((r) => r.json())`);
  const roomId = room.room.id;
  await friend.eval(`fetch("/api/rooms/join", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: "${room.room.code}", name: "친구" }) }).then((r) => r.json())`);
  await owner.goto(`${base}/rooms/${roomId}`);
  await friend.goto(`${base}/rooms/${roomId}`);
  // 새 브라우저라 거실 조작 안내가 한 번 뜬다. 초점이 '알겠어요'에 있으니 터치는 탭, 키보드는 Enter로 닫는다.
  for (const [page, how] of [[owner, mode], [friend, "touch"]]) {
    await page.waitTitle(GUIDE_TITLE);
    if (how === "touch") await page.tapButton("알겠어요");
    else {
      await page.waitFor(`document.activeElement?.textContent.trim() === "알겠어요"`);
      await page.key("Enter", 13, "\r");
    }
    await page.waitFor(`!document.querySelector("dialog[open]")`);
  }

  // 작성 창의 버튼 누르기: 터치는 탭, 키보드는 Tab으로 초점을 옮긴 뒤 Enter.
  const key = (name, code, text) => owner.key(name, code, text);
  async function focusBy(test, what) {
    for (let i = 0; i < 12; i++) {
      if (await owner.eval(`(() => { const e = document.activeElement; return !!e && (${test}); })()`)) return;
      await key("Tab", 9);
    }
    throw new Error(`${tag}: 키보드로 ${what}에 닿지 못함`);
  }
  async function press(text) {
    if (mode === "touch") return owner.tapButton(text);
    await focusBy(`e.tagName === "BUTTON" && e.textContent.trim() === ${JSON.stringify(text)}`, text);
    await key("Enter", 13, "\r");
  }
  async function write(text) {
    if (mode === "touch") await owner.tap(`document.querySelector("dialog[open] textarea")`, "입력란");
    else await focusBy(`e.tagName === "TEXTAREA"`, "입력란");
    await owner.eval(`document.querySelector("dialog[open] textarea").select()`);
    await owner.send("Input.insertText", { text });
  }
  const value = () => owner.eval(`document.querySelector("dialog[open] textarea")?.value ?? null`);
  const alerts = () => owner.eval(`[...document.querySelectorAll("dialog[open] [role=alert]")].map((e) => e.textContent.trim())`);
  const waitAlert = (text) => owner.waitFor(`[...document.querySelectorAll("dialog[open] [role=alert]")].some((e) => e.textContent.trim() === ${JSON.stringify(text)})`);
  // 보이는 영역(visualViewport) 기준 판정. 대화창 스크롤 없이 지금 화면 그대로 잰다.
  //   입력란이 버튼 줄 위로 보이는 높이, 커서 줄 가운데가 그 띠 안에 있고 그 자리를 누르면 입력란이 맞는지(hit-test),
  //   보내기·닫기 버튼이 통째로 보이고 가운데를 누르면 그 버튼이 맞는지, 요약·오류 문구가 보이는지.
  function layout(buttonText, alertText = null, withSummary = true) {
    return owner.eval(`(() => {
      const vh = visualViewport.height, vw = visualViewport.width;
      const d = document.querySelector("dialog[open]");
      const r = (e) => e.getBoundingClientRect();
      const whole = (e) => { if (!e) return false; const b = r(e); return b.height > 0 && b.top >= -0.5 && b.bottom <= vh + 0.5 && b.left >= -0.5 && b.right <= vw + 0.5; };
      const hits = (e, x, y) => { const at = document.elementFromPoint(x, y); return !!at && (at === e || e.contains(at)); };
      const pressable = (b) => !!b && whole(b) && hits(b, r(b).left + r(b).width / 2, r(b).top + r(b).height / 2);
      const button = (text) => [...d.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
      const footer = d.querySelector(".card-composer__footer");
      const field = d.querySelector("textarea");
      const dr = r(d), fr = r(footer), tr = r(field);
      const bandTop = Math.max(0, dr.top + d.clientTop);
      const bandBottom = Math.min(fr.top, vh, dr.top + d.clientTop + d.clientHeight);
      const fieldShown = Math.max(0, Math.min(tr.bottom, bandBottom) - Math.max(tr.top, bandTop));
      // 커서 위치: 입력란의 글 영역과 같은 폭·글꼴의 거울 상자에 커서 앞 글을 넣어 잰다.
      const style = getComputedStyle(field);
      const mirror = document.createElement("div");
      for (const p of ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "wordBreak", "overflowWrap", "tabSize"]) mirror.style[p] = style[p];
      Object.assign(mirror.style, { position: "absolute", visibility: "hidden", whiteSpace: "pre-wrap", top: "0", left: "0", boxSizing: "content-box", border: "0",
        width: (field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) + "px" });
      // 커서는 선택에서 움직이는 끝이다: 뒤로 늘린 선택이면 시작점, 아니면 끝점.
      mirror.textContent = field.value.slice(0, field.selectionDirection === "backward" ? field.selectionStart : field.selectionEnd);
      const marker = document.createElement("span");
      marker.textContent = "\u200b";
      mirror.append(marker);
      document.body.append(mirror);
      const lineHeight = parseFloat(style.lineHeight) || 24;
      const caretY = tr.top + field.clientTop + marker.offsetTop - field.scrollTop + lineHeight / 2;
      const caretX = Math.min(tr.left + field.clientLeft + marker.offsetLeft + 1, tr.left + field.clientLeft + field.clientWidth - 8);
      mirror.remove();
      const summary = d.querySelector(".card-composer__summary");
      const alert = [...d.querySelectorAll("[role=alert]")].find((a) => a.textContent.trim() === ${JSON.stringify(alertText)});
      return {
        visible: Math.round(vw) + "x" + Math.round(vh),
        dialogInside: whole(d),
        focused: document.activeElement === field,
        fieldShownPx: Math.round(fieldShown),
        caretVisible: caretY >= Math.max(bandTop, tr.top) && caretY <= Math.min(bandBottom, tr.bottom),
        caretHit: hits(field, caretX, caretY),
        submit: pressable(button(${JSON.stringify(buttonText)})),
        close: pressable(button("닫기")),
        summary: ${withSummary} ? whole(summary) : !summary,
        alert: ${JSON.stringify(alertText)} === null ? true : whole(alert),
        hScroll: document.documentElement.scrollWidth > innerWidth || d.scrollWidth > d.clientWidth,
      };
    })()`);
  }
  const fits = (m) => m.dialogInside && m.focused && m.fieldShownPx >= 40 && m.caretVisible && m.caretHit && m.submit && m.close && m.summary && m.alert && !m.hScroll;
  // 화면 키보드 근사. 보이는 크기에서 입력란에 사용자처럼 초점을 주고(터치는 탭, 키보드는 Tab), 초점을 다시 주거나 창을 스크롤하지 않은 채
  // 보이는 높이를 키보드만큼 줄여 열린 직후를 재고, 글을 넣은 뒤 다시 잰다. 글은 프로그램 입력(insertText)이라 브라우저의 커서 따라가기 스크롤에 기대지 않는다.
  async function withKeyboard(buttonText, name, { text = null, alert = null, summary = true } = {}) {
    if (mode === "touch") await owner.tap(`document.querySelector("dialog[open] textarea")`, "입력란");
    else await focusBy(`e.tagName === "TEXTAREA"`, "입력란");
    await owner.send("Emulation.setDeviceMetricsOverride", metrics(height - KEYBOARD[height]));
    await sleep(300);
    const opened = await layout(buttonText, alert, summary);
    let typed = null;
    if (text !== null) {
      await owner.send("Input.insertText", { text });
      await sleep(200);
      typed = await layout(buttonText, alert, summary);
    }
    await shot(name);
    await owner.send("Emulation.setDeviceMetricsOverride", metrics(height));
    await sleep(200);
    return { opened, typed, ok: fits(opened) && (typed === null || fits(typed)) };
  }
  // 다음 POST 하나의 응답을 버린다(서버에는 저장되고 화면은 실패를 본다).
  async function dropNextPostResponse(pathEnd) {
    let done = false;
    await owner.send("Fetch.enable", { patterns: [{ urlPattern: `*${pathEnd}`, requestStage: "Response" }] });
    return new Promise((resolve, reject) => {
      setTimeout(() => !done && reject(new Error(`${tag}: ${pathEnd} POST를 가로채지 못함`)), 8000);
      cdp.on(async (m) => {
        if (done || m.sessionId !== owner.s || m.method !== "Fetch.requestPaused") return;
        const { requestId, request } = m.params;
        if (request.method === "POST") {
          done = true;
          await owner.send("Fetch.failRequest", { requestId, errorReason: "ConnectionReset" });
          await owner.send("Fetch.disable");
          resolve();
        } else {
          await owner.send("Fetch.continueResponse", { requestId }).catch(() => {});
        }
      });
    });
  }

  // ── 카드 ──
  const { participants } = await owner.eval(`fetch("/api/rooms/${roomId}").then((r) => r.json())`);
  await owner.examine(stockingOf(participants, "친구"), "친구의 양말", mode);
  await owner.waitTitle("카드 쓰기");
  const card = await owner.eval(`(() => { const d = document.querySelector("dialog[open]"); return { summary: d.querySelector(".card-composer__summary")?.textContent ?? "", buttons: [...d.querySelectorAll("button")].map((b) => b.textContent.trim()), described: d.querySelector("button[type=submit]")?.getAttribute("aria-describedby") === d.querySelector(".card-composer__summary")?.id }; })()`);
  check(`${tag}: 카드 쓰기 창 — 버튼 위 요약에 받는 사람·여는 시각, '카드 보내기'·'닫기'만, 버튼이 요약을 읽어 줌`,
    card.summary.includes("친구") && card.summary.includes("12월 25일 0시") && card.buttons.join() === "카드 보내기,닫기" && card.described, card.buttons);
  await shot("card-empty");
  await press("카드 보내기");
  await waitAlert(CARD.invalid);
  const emptyFocus = await owner.eval(`document.activeElement?.tagName === "TEXTAREA" && document.activeElement.getAttribute("aria-invalid") === "true"`);
  await write("가".repeat(501));
  await press("카드 보내기");
  await waitAlert(CARD.invalid);
  const longKept = (await value()) === "가".repeat(501);
  await shot("card-too-long");
  check(`${tag}: 빈 카드·501자 → 글자 수 안내, 입력란 초점, 쓴 글 그대로, 제목 그대로`, emptyFocus && longKept && (await owner.dialogTitle()) === "카드 쓰기");

  await write(CARD.first);
  const kb = await withKeyboard("카드 보내기", "card-keyboard", { text: " 고마워" });
  check(`${tag}: 키보드 근사(${kb.opened.visible}) 열린 직후·입력 뒤 — 입력란 초점·${kb.opened.fieldShownPx}px 보임, 커서 보이고 누르면 입력란, '카드 보내기'·'닫기' 보이고 누르면 그 버튼, 요약 보임`, kb.ok, kb);
  await press("카드 보내기");
  await owner.waitTitle("카드를 보냈어요");
  await shot("card-sent");
  check(`${tag}: 카드 보내기 → '카드를 보냈어요'`, true);

  await press("한 장 더 쓰기");
  await owner.waitTitle("카드 쓰기");
  const fresh = (await value()) === "";
  await write(CARD.retry);
  const dropped = dropNextPostResponse("/cards");
  await press("카드 보내기");
  await dropped;
  await waitAlert(CARD.lost);
  const lostKept = (await value()) === CARD.retry;
  const lostLayout = await layout("카드 보내기", CARD.lost);
  await shot("card-response-lost");
  // 오류가 남은 채로 입력란을 다시 누르고 키보드가 열려도 입력란·버튼·오류가 보인다(글은 바꾸지 않아 같은 ID로 다시 보낸다).
  const lostKb = await withKeyboard("카드 보내기", "card-lost-keyboard", { alert: CARD.lost });
  check(`${tag}: 응답 유실 오류가 남은 채로 키보드 근사(${lostKb.opened.visible}) — 입력란·커서·버튼·오류 문구 보이고 누를 수 있음`, lostKb.ok, lostKb);
  await press("카드 보내기");
  await owner.waitTitle("카드를 보냈어요");
  check(`${tag}: 한 장 더 쓰기(빈 입력란) → 응답 유실 안내·쓴 글 그대로·버튼 보임 → 다시 보내기 → 완료`, fresh && lostKept && lostLayout.submit && lostLayout.alert, lostLayout);

  await press("한 장 더 쓰기");
  await owner.waitTitle("카드 쓰기");
  await write(CARD.late);
  setClock(OPEN);
  await press("카드 보내기");
  await waitAlert(CARD.closed);
  const closed = await owner.eval(`(() => { const d = document.querySelector("dialog[open]"); const b = d.querySelector("button[type=submit]"); return { disabled: b.getAttribute("aria-disabled") === "true", summary: !!d.querySelector(".card-composer__summary") }; })()`);
  const closedKept = (await value()) === CARD.late;
  const closedLayout = await layout("카드 보내기", CARD.closed, false);
  await shot("card-closed");
  const closedKb = await withKeyboard("카드 보내기", "card-closed-keyboard", { text: " 늦었네", alert: CARD.closed, summary: false });
  check(`${tag}: 마감 문구가 남은 채로 키보드 근사(${closedKb.opened.visible})·입력 — 입력란·커서·버튼·마감 문구 보이고 누를 수 있음`, closedKb.ok, closedKb);
  await press("카드 보내기"); // 다시 눌러도 요청하지 않는다
  await sleep(300);
  check(`${tag}: 정각 뒤 보내기 → 마감 문구(요약 대신)·쓴 글 그대로·버튼 비활성, 문구·버튼·닫기가 화면 안`,
    closed.disabled && !closed.summary && closedKept && (await alerts()).join() === CARD.closed && closedLayout.alert && closedLayout.submit && closedLayout.close && !closedLayout.hScroll, closedLayout);
  const inbox = await friend.eval(`fetch("/api/rooms/${roomId}/cards").then((r) => r.json())`);
  check(`${tag}: 공개 뒤 친구가 받은 카드 2장(재전송 중복·마감 뒤 카드 없음)`, inbox.open === true && inbox.cards.length === 2, { cards: inbox.cards?.length });
  setClock(PRE);
  await press("닫기");
  await owner.waitFor(`!document.querySelector("dialog[open]")`);
  // 열린 거실은 3초마다 다시 읽는다. 정각을 본 거실이 공개 전으로 돌아올 때까지 기다려 선물 창 안내가 공개 전 문구가 되게 한다.
  await sleep(4000);

  // ── 선물 ──
  // 선물 이름표는 선물 앞에 섰을 때 A 버튼에 붙는 이름이다. 친구는 미리 선물 앞에 서서 이름표가 바뀌는지 본다.
  const label = (page) => page.eval(`document.querySelector(".winter-room__examine-caption")?.textContent.trim().replace(/^살펴보기 · /, "")`);
  await walkTo(friend.driver("touch"), MAP, spotOf(MAP, "gifts"));
  await owner.examine("gifts", "선물", mode);
  await owner.waitFor(`document.querySelector(".winter-room__dialog")?.open`);
  await owner.tapButton("선물 남기기", ".winter-room__dialog[open]");
  await owner.waitTitle("선물 남기기");
  const gift = await owner.eval(`(() => { const d = document.querySelector("dialog[open]"); return { summary: d.querySelector(".card-composer__summary")?.textContent ?? "", buttons: [...d.querySelectorAll("button")].map((b) => b.textContent.trim()) }; })()`);
  check(`${tag}: 선물 남기기 창 — 버튼 위 요약에 공개 대상(이 방의 모두)·시각, '트리 아래에 놓기'·'닫기'만`,
    gift.summary.includes("이 방의 모두") && gift.summary.includes("12월 25일 0시") && gift.buttons.join() === "트리 아래에 놓기,닫기", gift.buttons);
  await press("트리 아래에 놓기");
  await waitAlert(GIFT.missing);
  check(`${tag}: 아이템 미선택 → 오류와 첫 아이템에 초점`, await owner.eval('document.activeElement.value === "cocoa"'));
  async function selectGift(item) {
    if (mode === "touch") {
      await owner.tap(`document.querySelector('.gift-composer__choice:has(input[value="${item}"])')`, item);
    } else {
      await focusBy('e.type === "radio" && e.value === "cocoa"', "첫 아이템");
      await key(" ", 32, " ");
      if (item === "cookie") await key("ArrowRight", 39);
    }
    await owner.waitFor(`document.querySelector("dialog[open] input:checked")?.value === ${JSON.stringify(item)}`);
  }
  await selectGift("cocoa");
  await write("가".repeat(201));
  await press("트리 아래에 놓기");
  await waitAlert(GIFT.invalid);
  check(`${tag}: 한마디 201자 → 글자 수 안내, 쓴 글 그대로`, (await value()) === "가".repeat(201) && (await owner.dialogTitle()) === "선물 남기기");
  await write(GIFT.first);
  const gkb = await withKeyboard("트리 아래에 놓기", "gift-keyboard", { text: " 메리" });
  check(`${tag}: 키보드 근사(${gkb.opened.visible}) 열린 직후·입력 뒤 — 입력란 초점·${gkb.opened.fieldShownPx}px 보임, 커서 보이고 누르면 입력란, '트리 아래에 놓기'·'닫기' 보이고 누르면 그 버튼, 요약 보임`, gkb.ok, gkb);
  await press("트리 아래에 놓기");
  await owner.waitTitle("선물을 놓았어요");
  const t0 = Date.now();
  await friend.waitFor(`document.querySelector(".winter-room__examine-caption")?.textContent.trim() === "살펴보기 · 선물 1개"`, 4000);
  await shot("gift-left");
  check(`${tag}: 트리 아래에 놓기 → '선물을 놓았어요', 친구 거실 4초 안 '선물 1개'`, true, { ms: Date.now() - t0 });

  await press("하나 더 남기기");
  await owner.waitTitle("선물 남기기");
  await selectGift("cookie");
  await write(GIFT.retry);
  const gdropped = dropNextPostResponse("/gifts/items");
  await press("트리 아래에 놓기");
  await gdropped;
  await waitAlert(GIFT.lost);
  const gKept = (await value()) === GIFT.retry
    && (await owner.eval('document.querySelector("dialog[open] input:checked")?.value')) === "cookie";
  await shot("gift-response-lost");
  const gLostKb = await withKeyboard("트리 아래에 놓기", "gift-lost-keyboard", { alert: GIFT.lost });
  check(`${tag}: 선물 응답 유실 오류가 남은 채로 키보드 근사(${gLostKb.opened.visible}) — 입력란·커서·버튼·오류 문구 보이고 누를 수 있음`, gLostKb.ok, gLostKb);
  await press("트리 아래에 놓기");
  await owner.waitTitle("선물을 놓았어요");
  await friend.waitFor(`document.querySelector(".winter-room__examine-caption")?.textContent.trim() === "살펴보기 · 선물 2개"`, 4000);
  const gifts = await friend.eval(`fetch("/api/rooms/${roomId}/gifts").then((r) => r.json())`);
  check(`${tag}: 하나 더 남기기 → 응답 유실 안내·아이템과 글 유지 → 다시 놓기 → 상자 2개(중복 없음)`,
    gKept && (gifts.gifts ?? []).length === 2 && (await label(owner)) === "선물 2개", { gifts: gifts.gifts?.length });
  await press("거실로");

  for (const page of [owner, friend]) {
    const { targetInfo } = await page.send("Target.getTargetInfo");
    await cdp.send("Target.closeTarget", { targetId: targetInfo.targetId }).catch(() => {});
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
console.log("\n카드·선물 작성 화면 여정 모두 통과");
