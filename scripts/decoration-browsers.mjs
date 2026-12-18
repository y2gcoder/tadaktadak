#!/usr/bin/env node
// 두 브라우저 트리 장식 여정과 실제 갱신 시각(#8): node scripts/decoration-browsers.mjs <base-url> [캡처-디렉터리] [--dense]
// Chrome·Chromium(CHROME_PATH, 없으면 PATH의 google-chrome·chromium 등)을 헤드리스로 띄우고 CDP로 쿠키 저장소가 분리된
// 브라우저 컨텍스트를 조종한다.
//   A: 390×844 휴대폰, 터치 입력(탭·끌기)   B: 320×568 휴대폰, 키보드 입력만(Tab·방향키·Enter·Delete)
//   C: 390×844, A와 같은 참여자로 개인 코드 재입장한 다른 기기(A는 끝에서 기기 시계를 7일 앞당긴다)
// --dense: 두 화면 모두 터치와 키보드를 사용해 가까운 8개 장식의 표시·선택·이동·떼기를 확인한다.
// 거실은 걸어 다니는 지도(#111)다. 트리 꾸미기는 캐릭터를 트리 앞까지 걸려 A(터치는 A 버튼, 키보드는 Space)로 연다.
// 시각은 같은 기기의 Date.now()다. 한쪽이 저장 응답을 받은 시각부터 다른 쪽 거실 장식 레이어에 DOM 변화가 생긴 시각(MutationObserver)까지를 잰다.
// 네트워크 끊김은 CDP 오프라인 흉내, 응답 유실·무응답은 CDP Fetch로 응답(서버 저장 뒤)이나 요청(서버 도착 전)을 붙잡아 만든다.
// 판정: 모든 항목이 ok면 종료 코드 0, 하나라도 어긋나면 1. 측정값은 마지막에 JSON으로 출력한다.
// 대상 서버는 먼저 띄워 둔다(예: 임시 D1로 vite preview 또는 mise run dev). 실제 Cloudflare 리소스는 쓰지 않는다.

import { verifyDenseDecorations } from "./lib/dense-decorations.mjs";
import { createRoomMap, examineName, GUIDE_TITLE, KEYS as WALK_KEYS, PAD, spotOf, walkTo } from "../.agents/skills/verify-tadaktadak/scripts/game-room.mjs";
import { spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

const args = process.argv.slice(2);
const [base, shots] = args.filter((arg) => arg !== "--dense");
if (!base) {
  console.error("사용법: node scripts/decoration-browsers.mjs <base-url> [캡처-디렉터리] [--dense]");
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
const PORT = Number(process.env.CDP_PORT ?? 9337);
const POLL_LIMIT_MS = 4000; // 3초 재조회 + 요청·그리기 여유("수 초 안에")
const WRITE_TIMEOUT_MS = 10_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- 최소 CDP 클라이언트 ---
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
    return () => (this.handlers = this.handlers.filter((x) => x !== h));
  }
}

const KEYS = {
  Enter: { code: "Enter", vk: 13, text: "\r" },
  " ": { code: "Space", vk: 32, text: " " },
  Tab: { code: "Tab", vk: 9 },
  Delete: { code: "Delete", vk: 46 },
  ArrowLeft: { code: "ArrowLeft", vk: 37 },
  ArrowUp: { code: "ArrowUp", vk: 38 },
  ArrowRight: { code: "ArrowRight", vk: 39 },
  ArrowDown: { code: "ArrowDown", vk: 40 },
  Escape: { code: "Escape", vk: 27 },
};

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
  async shot(name, selector) {
    if (!shots) return;
    const clip = selector && await this.eval(`(() => {
      const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height, scale: 1 };
    })()`);
    const { data } = await this.send("Page.captureScreenshot", { format: "png", ...(clip && { clip }) });
    writeFileSync(join(shots, name), Buffer.from(data, "base64"));
    if (selector) {
      const { root } = await this.send("DOM.getDocument");
      const { nodeId } = await this.send("DOM.querySelector", { nodeId: root.nodeId, selector });
      const { node } = await this.send("DOM.describeNode", { nodeId });
      const { nodes } = await this.send("Accessibility.getFullAXTree");
      const byId = new Map(nodes.map(n => [n.nodeId, n]));
      const lines = [];
      function visit(n) {
        if (!n) return;
        if (!n.ignored && n.name?.value) {
          const pressed = n.properties?.find(p => p.name === "pressed");
          lines.push([n.role.value, n.name.value, pressed && ("pressed=" + pressed.value.value)].filter(Boolean).join(" "));
        }
        for (const child of n.childIds ?? []) visit(byId.get(child));
      }
      visit(nodes.find(n => n.backendDOMNodeId === node.backendNodeId));
      writeFileSync(join(shots, name.replace(/\.png$/, ".txt")), lines.join("\n"));
    }
  }
  rect(selector) {
    return this.eval(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, left: r.left, top: r.top }; })()`);
  }
  async tap(x, y) {
    await this.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await this.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  async drag(from, to, steps = 8, stepMs = 0) {
    await this.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
    for (let i = 1; i <= steps; i++) {
      if (stepMs) await sleep(stepMs);
      const p = { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps };
      await this.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [p] });
    }
    await this.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  async press(key, times = 1, modifiers = 0) {
    const k = KEYS[key];
    for (let i = 0; i < times; i++) {
      await this.send("Input.dispatchKeyEvent", { type: "keyDown", key, code: k.code, windowsVirtualKeyCode: k.vk, text: k.text, modifiers });
      await this.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: k.code, windowsVirtualKeyCode: k.vk, modifiers });
    }
  }
  active() {
    return this.eval(`(() => { const e = document.activeElement; return { tag: e?.tagName, cls: e?.className?.baseVal ?? e?.className ?? "", text: e?.textContent?.trim().slice(0, 20), label: e?.getAttribute?.("aria-label") }; })()`);
  }
}

const center = (page, expression) => page.eval(`(() => {
  const e = ${expression};
  if (!e) return null;
  const r = e.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
})()`);

// 게임 거실의 캐릭터를 CDP로 모는 walkTo용 손잡이. 터치는 패드 버튼을 탭하고, 키보드는 방향키를 누른다.
// 한 번 누를 때마다 캐릭터 자리나 방향이 바뀔 때까지 기다려 다음 누르기가 같은 칸에서 두 번 걷지 않게 한다.
function gameDriver(page, input) {
  const hero = () => page.eval(`(() => {
    const h = document.querySelector(".winter-room__hero");
    const [x, y] = h.dataset.tile.split(",").map(Number);
    return { x, y, facing: h.dataset.facing };
  })()`);
  return {
    hero,
    async press(direction) {
      const before = JSON.stringify(await hero());
      if (input === "touch") {
        const pt = await center(page, `document.querySelector('.winter-room__pad button[aria-label="${PAD[direction]}"]')`);
        await page.tap(pt.x, pt.y);
      } else {
        await page.press(WALK_KEYS[direction]);
      }
      for (let i = 0; i < 20 && JSON.stringify(await hero()) === before; i++) await sleep(25);
    },
  };
}

// 처음 연 거실의 조작 안내를 화면으로 닫는다(터치는 '알겠어요' 탭, 키보드는 초점이 있는 '알겠어요'에서 Enter).
async function dismissGuide(page, input) {
  const title = JSON.stringify(GUIDE_TITLE);
  await page.waitFor(`[...document.querySelectorAll("dialog[open] h2")].some((h) => h.textContent === ${title})`);
  if (input === "touch") {
    const pt = await center(page, `[...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent.trim() === "알겠어요")`);
    await page.tap(pt.x, pt.y);
  } else {
    await page.waitFor(`document.activeElement?.textContent?.trim() === "알겠어요"`);
    await page.press("Enter");
  }
  await page.waitFor(`!document.querySelector(".winter-room__guide")`);
}

// 트리 앞(아래 칸에서 위를 봄)까지 걸어가 A로 트리 대화창을 연다. 열린 대화창의 제목을 돌려준다.
async function examineTree(page, input, participants) {
  const map = createRoomMap(participants);
  await walkTo(gameDriver(page, input), map, spotOf(map, "tree", "up"));
  const name = await page.waitFor(`document.querySelector(".winter-room__examine")?.textContent.replace(/^A/, "A ").trim()`);
  if (name !== examineName("트리")) throw new Error(`${page.label}: 트리 앞이 아님(${name})`);
  if (input === "touch") {
    const pt = await center(page, `document.querySelector(".winter-room__examine")`);
    await page.tap(pt.x, pt.y);
  } else {
    await page.press(" ");
  }
  return page.waitFor(`document.querySelector(".winter-room__dialog")?.open && document.querySelector(".winter-room__dialog h2").textContent`);
}

// 페이지마다 fetch 기록과 거실 장식 레이어의 DOM 변화 시각을 남긴다.
const INIT = `
window.__log = [];
const __fetch = window.fetch;
window.fetch = async (input, init) => {
  const start = Date.now(); const method = init?.method ?? "GET"; const url = String(input);
  try { const r = await __fetch(input, init); window.__log.push({ url, method, status: r.status, start, end: Date.now() }); return r; }
  catch (e) { window.__log.push({ url, method, error: String(e), start, end: Date.now() }); throw e; }
};
window.__events = [];
for (const type of ["pointerdown", "pointerup", "click", "keydown"]) {
  addEventListener(type, (e) => window.__events.push([type, Date.now(), String(e.target?.className?.baseVal ?? e.target?.className ?? e.target?.tagName).slice(0, 40), e.key ?? ""]), true);
}
window.__seen = {};
const __watch = () => {
  const layer = document.querySelector(".tree-decorations");
  if (!layer) return setTimeout(__watch, 20);
  const rec = (id) => (window.__seen[id] ??= { moved: [], added: [], removed: [] });
  for (const n of layer.children) if (n.dataset?.decorationId) rec(n.dataset.decorationId).added.push(Date.now());
  new MutationObserver((muts) => {
    const now = Date.now();
    for (const m of muts) {
      if (m.type === "childList") {
        for (const n of m.addedNodes) if (n.dataset?.decorationId) rec(n.dataset.decorationId).added.push(now);
        for (const n of m.removedNodes) if (n.dataset?.decorationId) rec(n.dataset.decorationId).removed.push(now);
      } else {
        const id = m.target.closest?.("[data-decoration-id]")?.dataset.decorationId;
        if (id) rec(id).moved.push(now);
      }
    }
  }).observe(layer, { childList: true, attributes: true, attributeFilter: ["style", "d"], subtree: true });
};
__watch();
`;

const results = { checks: [], timings: {} };
const pages = [];
const check = (label, ok, detail) => {
  results.checks.push({ label, ok: Boolean(ok), detail });
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
};

const profile = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "tadak-browsers-"));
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
  const cdp = await Cdp.connect(ws);
  results.browser = (await cdp.send("Browser.getVersion")).product;

  async function open(label, width, height, touch) {
    const { browserContextId } = await cdp.send("Target.createBrowserContext", { disposeOnDetach: true });
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(cdp, sessionId, label);
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Network.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
    if (touch) await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: INIT });
    pages.push(page);
    return page;
  }
  // 터치로 트리 앞까지 걸어 A → '장식 달기'를 탭해 꾸미기 창을 연다.
  const openEditorByTouch = async (p, participants = 2) => {
    await examineTree(p, "touch", participants);
    const btn = await center(p, `[...document.querySelectorAll(".winter-room__dialog button")].find((b) => b.textContent === "장식 달기")`);
    await p.tap(btn.x, btn.y);
    await p.waitFor(`document.querySelector(".tree-editor")?.open && !document.querySelector(".tree-editor__palette button").disabled`);
  };
  if (args.includes("--dense")) {
    return verifyDenseDecorations({ open, base, check, openEditor: openEditorByTouch, dismissGuide: (p) => dismissGuide(p, "touch") });
  }
  const A = await open("A(방장·터치 390×844)", 390, 844, true);
  const B = await open("B(친구·키보드 320×568)", 320, 568, false);
  const offline = (p, on) => p.send("Network.emulateNetworkConditions", { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

  await A.goto(base + "/");
  const room = await A.eval(`fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "방장" }) }).then((r) => r.json())`);
  await B.goto(base + "/");
  const joined = await B.eval(`fetch("/api/rooms/join", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: "${room.room.code}", name: "친구" }) }).then((r) => r.json())`);
  check("두 브라우저가 같은 방의 다른 참여자", joined.room.id === room.room.id && joined.me.id !== room.me.id);
  const roomId = room.room.id;
  const roomUrl = `${base}/rooms/${roomId}`;
  const serverList = (p) => p.eval(`fetch("/api/rooms/${roomId}/decorations").then((r) => r.json()).then((b) => b.decorations)`);
  await A.goto(roomUrl);
  await B.goto(roomUrl);
  for (const p of [A, B]) await p.waitFor(`!!document.querySelector(".tree-decorations")?.dataset.syncedAt`);
  await dismissGuide(A, "touch");
  await dismissGuide(B, "keyboard");
  check("두 페이지 모두 화면이 보이는 상태", (await A.eval("document.visibilityState")) === "visible" && (await B.eval("document.visibilityState")) === "visible");

  const lastWrite = (p, method, after) => p.waitFor(`window.__log.findLast((l) => l.method === "${method}" && l.url.includes("/decorations") && l.end >= ${after}) ?? null`, WRITE_TIMEOUT_MS + 5000);
  const seen = (p, id, kind, after = 0, timeout = 15_000) =>
    p.waitFor(`(() => { const s = window.__seen[${JSON.stringify(id)}]; return s?.${kind}.find((t) => t >= ${after}) ?? null; })()`, timeout);
  const layerIds = (p) => p.eval(`[...document.querySelectorAll(".tree-decorations [data-decoration-id]")].map((e) => e.dataset.decorationId)`);
  const status = (p) => p.eval(`document.querySelector(".tree-editor__status")?.textContent ?? ""`);

  const canvasPoint = async (p, ax, ay) => {
    const c = await p.rect(".tree-editor__canvas");
    return { x: c.left + ((ax + 0.5 - 72) / 56) * c.w, y: c.top + ((ay + 0.5 - 30) / 76) * c.h };
  };
  const editorAt = (id, x, y) => `(() => {
    const canvas = document.querySelector(".tree-editor__canvas").getBoundingClientRect();
    const item = document.querySelector('.tree-editor__item[data-decoration-id="${id}"]').getBoundingClientRect();
    const cx = 72 + ((item.left + item.width / 2 - canvas.left) / canvas.width) * 56 - 0.5;
    const cy = 30 + ((item.top + item.height / 2 - canvas.top) / canvas.height) * 76 - 0.5;
    return Math.abs(cx - ${x}) < 0.03 && Math.abs(cy - ${y}) < 0.03;
  })()`;
  const tapPalette = async (p, label) => {
    const pt = await p.eval(`(() => { const b = [...document.querySelectorAll(".tree-editor__palette button")].find((b) => b.textContent.includes("${label}")); if (!b || b.getAttribute("aria-pressed") === "true") return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (pt) await p.tap(pt.x, pt.y);
  };
  const tapAdd = async (p, label, ax, ay) => {
    await tapPalette(p, label);
    const pt = await canvasPoint(p, ax, ay);
    const at = Date.now();
    await p.tap(pt.x, pt.y);
    const post = await lastWrite(p, "POST", at);
    const id = (await serverList(p)).at(-1)?.id;
    return { at, post, id };
  };

  // 1. A(터치) 달기·끌어 옮기기·떼기 → B 화면에 나타나는 시각
  await openEditorByTouch(A);
  await A.shot("01-a-editor.png");
  const addDelays = [];
  const aIds = [];
  for (const [label, ax, ay] of [["방울", 100, 60], ["별", 92, 82], ["종", 108, 90]]) {
    await sleep(500 + Math.random() * 2500); // 재조회 주기 안의 여러 위상
    const { at, post, id } = await tapAdd(A, label, ax, ay);
    aIds.push(id);
    const shownAt = await seen(B, id, "added");
    addDelays.push({ kind: label, status: post.status, tapToSaved: post.end - at, savedToShownOnB: shownAt - post.end });
  }
  results.timings.touchAddAtoB = addDelays;
  check("A 터치 달기 3번 → 201, B 화면에 4초 안에 나타남", addDelays.every((d) => d.status === 201 && d.savedToShownOnB <= POLL_LIMIT_MS), addDelays.map((d) => d.savedToShownOnB));

  await sleep(1200);
  const from = await A.rect(`.tree-editor__item--own[data-decoration-id="${aIds[0]}"]`);
  const dragAt = Date.now();
  await A.drag({ x: from.x, y: from.y }, await canvasPoint(A, 96, 74));
  const patch = await lastWrite(A, "PATCH", dragAt);
  const movedAt = await seen(B, aIds[0], "moved", patch.end - 50);
  const moved = (await serverList(B)).find((d) => d.id === aIds[0]);
  results.timings.touchMoveAtoB = { status: patch.status, savedToShownOnB: movedAt - patch.end, position: [moved.x, moved.y] };
  check("A 끌어서 옮기기 → 200, 서버 (96,74), B에서 4초 안에 옮겨짐", patch.status === 200 && moved.x === 96 && moved.y === 74 && movedAt - patch.end <= POLL_LIMIT_MS, results.timings.touchMoveAtoB);

  await sleep(800);
  const sel = await A.rect(`.tree-editor__item--own[data-decoration-id="${aIds[2]}"]`);
  await A.tap(sel.x, sel.y);
  await A.waitFor(`!!document.querySelector(".tree-editor__danger")`);
  const del = await A.rect(".tree-editor__danger");
  const delAt = Date.now();
  await A.tap(del.x, del.y);
  const delReq = await lastWrite(A, "DELETE", delAt);
  const removedAt = await seen(B, aIds[2], "removed");
  results.timings.touchRemoveAtoB = { status: delReq.status, savedToShownOnB: removedAt - delReq.end };
  check("A 골라서 떼기 → 204, B에서 4초 안에 사라짐", delReq.status === 204 && removedAt - delReq.end <= POLL_LIMIT_MS, results.timings.touchRemoveAtoB);

  // 1-1. 옷장 색(#116): A가 색을 고르면 B 거실의 A 장식과 A 꾸미기 창의 모양 견본이 3초 다시 읽기로 그 색이 되고, 기본 색으로 되돌리면 예전 색이다.
  //      고르지 않은 두 사람의 장식은 옷장 이전과 같은 색(방장 장미, 친구 청록)이다.
  const fillsOf = (p, selector) => p.eval(`[...new Set([...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.getAttribute("fill")))]`);
  const aOnB = `.tree-decorations [data-decoration-id="${aIds[0]}"] path`;
  const recolor = async (color, fill) => {
    const at = Date.now();
    const saved = await A.eval(`fetch("/api/rooms/${roomId}/color", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ color: ${JSON.stringify(color)} }) }).then((r) => r.status)`);
    const shownOnB = await B.waitFor(`[...document.querySelectorAll(${JSON.stringify(aOnB)})].some((e) => e.getAttribute("fill") === "${fill}") ? Date.now() : null`, 8000);
    const editorOnA = await A.waitFor(`[...document.querySelectorAll(".tree-editor__palette path, .tree-editor__item--own path")].some((e) => e.getAttribute("fill") === "${fill}") ? Date.now() : null`, 8000);
    return { saved, savedToShownOnB: shownOnB - at, savedToEditorOnA: editorOnA - at };
  };
  const defaults = { a: await fillsOf(B, aOnB), b: await fillsOf(A, ".tree-decorations [data-decoration-id] path") };
  const picked = await recolor("navy", "#4a5a94");
  const reset = await recolor(null, "#ce666c");
  results.timings.colorAtoB = { picked, reset };
  check("고르지 않은 방장 장식은 장미색(#ce666c), A가 옷장 색(남색)을 고르면 B 거실의 A 장식과 A 꾸미기 창이 4초 안에 그 색, 기본 색으로 되돌리면 다시 장미색",
    defaults.a.includes("#ce666c") && [picked, reset].every((r) => r.saved === 200 && r.savedToShownOnB <= POLL_LIMIT_MS && r.savedToEditorOnA <= POLL_LIMIT_MS),
    { defaults, picked, reset });

  // 2. B(키보드만) 방향키로 트리 앞까지 걸어 Space로 살펴보기 → 방향키로 자리 고르고 Enter로 달기 → 내 장식 골라 방향키로 옮기기 → Delete로 떼기
  const bDialog = await examineTree(B, "keyboard", 2);
  check("키보드: 방향키로 트리 앞까지 걸어가 Space로 '트리' 대화창을 연다", bDialog === "트리", bDialog);
  let guard = 0;
  while ((await B.active()).text !== "장식 달기" && guard++ < 5) await B.press("Tab");
  check("키보드: 트리 대화창에서 Tab으로 '장식 달기'에 닿는다", (await B.active()).text === "장식 달기");
  await B.press("Enter");
  await B.waitFor(`document.querySelector(".tree-editor")?.open && !document.querySelector(".tree-editor__palette button").disabled`);
  const firstFocus = await B.active();
  check("키보드: 꾸미기 창이 열리면 트리 칸에 초점이 있고 이름과 안내가 붙어 있다", firstFocus.cls.includes("tree-editor__canvas") && firstFocus.label === "장식을 달 자리 고르기" &&
    (await B.eval(`document.getElementById(document.querySelector(".tree-editor__canvas").getAttribute("aria-describedby"))?.textContent.includes("방향키")`)), firstFocus);
  const bOthers = await B.eval(`({ items: document.querySelectorAll(".tree-editor__item").length, own: document.querySelectorAll(".tree-editor__item--own").length })`);
  check("B 꾸미기 창: A 장식 2개는 보이지만 누를 수 있는 내 장식은 0개", bOthers.items === 2 && bOthers.own === 0, bOthers);
  await B.press("ArrowRight", 4);
  await B.press("ArrowDown", 6);
  const spoken = await status(B);
  const cursorShown = await B.eval(`getComputedStyle(document.querySelector(".tree-editor__cursor")).display !== "none"`);
  await B.shot("02-b-keyboard-cursor.png");
  check("키보드: 방향키로 고른 자리를 화면 표시와 상태 문구로 알린다", cursorShown && spoken.includes("오른쪽 4칸") && spoken.includes("꼭대기에서 38칸 아래"), { cursorShown, spoken });
  const kAddAt = Date.now();
  await B.press("Enter");
  const kPost = await lastWrite(B, "POST", kAddAt);
  const kList = await serverList(B);
  const kDeco = kList.at(-1);
  const kShownOnA = await seen(A, kDeco.id, "added");
  results.timings.keyboardAddBtoA = { status: kPost.status, position: [kDeco.x, kDeco.y], savedToShownOnA: kShownOnA - kPost.end, said: await status(B) };
  check("키보드: Enter로 (104,81)에 방울을 달고(201) A에 4초 안에 보임", kPost.status === 201 && kDeco.x === 104 && kDeco.y === 81 && kDeco.kind === "ball" && kShownOnA - kPost.end <= POLL_LIMIT_MS && (await status(B)).includes("달았어요"), results.timings.keyboardAddBtoA);

  await B.press("Tab"); // 트리 칸 다음은 내 장식 버튼
  const ownFocus = await B.active();
  await B.press("Enter");
  const selectedSaid = await status(B);
  check("키보드: Tab으로 내 장식에 가서 Enter로 고른다", ownFocus.label?.startsWith("내 방울") && (await B.eval(`document.querySelector(".tree-editor__item--own")?.getAttribute("aria-pressed")`)) === "true" && selectedSaid.includes("떼기"), { ownFocus, selectedSaid });
  const kMoveAt = Date.now();
  await B.press("ArrowLeft", 3);
  const kPatch = await lastWrite(B, "PATCH", kMoveAt);
  const kMoved = (await serverList(B)).find((d) => d.id === kDeco.id);
  const kMovedOnA = await seen(A, kDeco.id, "moved", kPatch.end - 50);
  results.timings.keyboardMoveBtoA = { status: kPatch.status, position: [kMoved.x, kMoved.y], savedToShownOnA: kMovedOnA - kPatch.end };
  check("키보드: 방향키 3번으로 옮기면 멈춘 뒤 한 번 저장(101,81)되고 A에 4초 안에 반영", kPatch.status === 200 && kMoved.x === 101 && kMoved.y === 81 &&
    (await B.eval(`window.__log.filter((l) => l.method === "PATCH" && l.start >= ${kMoveAt}).length`)) === 1 && kMovedOnA - kPatch.end <= POLL_LIMIT_MS, results.timings.keyboardMoveBtoA);
  await B.shot("03-b-keyboard-selected.png");
  const kDelAt = Date.now();
  await B.press("Delete");
  const kDel = await lastWrite(B, "DELETE", kDelAt);
  const kRemovedOnA = await seen(A, kDeco.id, "removed");
  results.timings.keyboardRemoveBtoA = { status: kDel.status, savedToShownOnA: kRemovedOnA - kDel.end };
  check("키보드: Delete로 떼면(204) A에서 4초 안에 사라짐", kDel.status === 204 && kRemovedOnA - kDel.end <= POLL_LIMIT_MS, results.timings.keyboardRemoveBtoA);

  // 3. 소유권: B 브라우저에서 A 장식을 바꾸는 요청은 거절
  const stolen = await B.eval(`fetch("/api/rooms/${roomId}/decorations/${aIds[0]}", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ x: 100, y: 90, version: 2 }) }).then(async (r) => ({ status: r.status, body: await r.json() }))`);
  const stolenDel = await B.eval(`fetch("/api/rooms/${roomId}/decorations/${aIds[0]}", { method: "DELETE" }).then((r) => r.status)`);
  check("B에서 A 장식 옮기기 → 403 not_owner, 떼기 → 403", stolen.status === 403 && stolen.body.error === "not_owner" && stolenDel === 403, [stolen.status, stolenDel]);

  // 4. 두 사람이 같은 순간 달기 3회 반복(A 터치, B 키보드)
  // B는 떼기 뒤 고른 모양이 없으므로 Tab으로 모양 칸에 가서 Enter로 '방울'을 고르고 Shift+Tab으로 트리 칸에 돌아온다.
  guard = 0;
  while (!(await B.active()).text?.includes("방울") && guard++ < 8) await B.press("Tab");
  await B.press("Enter");
  const toolPicked = await B.eval(`[...document.querySelectorAll(".tree-editor__palette button")].find((b) => b.textContent.includes("방울"))?.getAttribute("aria-pressed")`);
  await B.press("Tab", 1, 8);
  check("키보드: Tab으로 모양을 고르고 Shift+Tab으로 트리 칸에 돌아온다", toolPicked === "true" && (await B.active()).cls.includes("tree-editor__canvas"), { toolPicked, active: await B.active() });
  const rounds = [];
  await tapPalette(A, "하트");
  for (let round = 0; round < 3; round++) {
    // 방금 단 내 장식의 44px 터치 영역과 겹치지 않게 12칸씩 떨어뜨린다.
    const pa = await canvasPoint(A, 82 + round * 12, 98);
    await B.press(round === 0 ? "ArrowUp" : "ArrowRight", 2);
    const at = Date.now();
    await Promise.all([A.tap(pa.x, pa.y), B.press("Enter")]);
    const [pA, pB] = await Promise.all([lastWrite(A, "POST", at), lastWrite(B, "POST", at)]);
    rounds.push([pA.status, pB.status]);
  }
  await sleep(4000);
  const final = await serverList(A);
  const countA = (await layerIds(A)).length;
  const countB = (await layerIds(B)).length;
  check("동시 달기 3회 → 모두 201, 4초 뒤 두 화면·서버 장식 수가 같다(덮어쓰기 없음)", rounds.every(([a, b]) => a === 201 && b === 201) && countA === final.length && countB === final.length && final.length === 2 + 6, { rounds, countA, countB, server: final.length });

  // 5. 응답 유실: A의 달기 요청은 서버에 저장됐지만 응답을 붙잡아 버린다 → 10초 뒤 끊고 서버 상태로 맞춘다(같은 ID로 하나)
  await A.send("Fetch.enable", { patterns: [{ urlPattern: "*/decorations", requestStage: "Response" }] });
  const heldResponses = [];
  const holdHandler = (m) => {
    if (m.sessionId === A.s && m.method === "Fetch.requestPaused") {
      if (m.params.request.method === "POST") heldResponses.push(m.params.requestId);
      else void A.send("Fetch.continueRequest", { requestId: m.params.requestId }).catch(() => {});
    }
  };
  const offHold = cdp.on(holdHandler);
  const lostAt = Date.now();
  const lostPt = await canvasPoint(A, 108, 66); // 내 장식들의 터치 영역 밖
  await A.tap(lostPt.x, lostPt.y);
  await sleep(1500);
  const savedOnServer = (await serverList(B)).at(-1);
  // 응답을 기다리는 동안에도 B가 단 장식은 무응답이 끝난 뒤 A에 들어와야 한다.
  await B.press("ArrowUp", 8);
  const bDuringAt = Date.now();
  await B.press("Enter");
  const bDuringPost = await lastWrite(B, "POST", bDuringAt);
  const bDuring = (await serverList(B)).findLast((d) => d.participantId === joined.me.id);
  const lost = await lastWrite(A, "POST", lostAt);
  const notice = await status(A);
  await A.shot("04-a-response-lost.png");
  await A.send("Fetch.disable");
  offHold();
  const settledAt = await seen(A, bDuring.id, "added", 0, 8000);
  await sleep(500);
  const aIdsNow = await layerIds(A);
  results.timings.responseLost = {
    requestEndedAfter: lost.end - lostAt,
    outcome: lost.error ? "aborted" : lost.status,
    notice,
    savedIdShownOnce: aIdsNow.filter((id) => id === savedOnServer.id).length,
    otherParticipantSavedWhileWaiting: bDuringPost.status,
    otherParticipantShownAfterTimeout: settledAt - lost.end,
  };
  check(
    "응답 유실: 10초에 끊고 '응답을 받지 못했어요' 안내, 서버에 저장된 장식은 같은 ID로 한 번만, 그동안 막힌 B 장식도 바로 들어옴",
    lost.error && lost.end - lostAt >= WRITE_TIMEOUT_MS - 200 && lost.end - lostAt <= WRITE_TIMEOUT_MS + 1500 && notice.includes("응답을 받지 못했어요") &&
      results.timings.responseLost.savedIdShownOnce === 1 && savedOnServer.participantId === room.me.id && bDuringPost.status === 201 &&
      bDuring.id !== savedOnServer.id && aIdsNow.includes(bDuring.id) && settledAt >= lost.end && settledAt - lost.end <= POLL_LIMIT_MS,
    results.timings.responseLost,
  );

  // 6. 무응답(요청이 서버에 닿기 전 멈춤): A의 옮기기 → 10초에 끊고 원래 자리로 되돌린 뒤 서버 위치로 맞춘다.
  //    붙잡았다가 늦게 풀어 준 옛 이동은 9번에서 확인한다.
  await A.send("Fetch.enable", { patterns: [{ urlPattern: "*/decorations/*", requestStage: "Request" }] });
  const heldRequests = [];
  const offHang = cdp.on((m) => {
    if (m.sessionId === A.s && m.method === "Fetch.requestPaused") {
      if (m.params.request.method === "PATCH") heldRequests.push(m.params);
      else void A.send("Fetch.continueRequest", { requestId: m.params.requestId }).catch(() => {});
    }
  });
  const hangAt = Date.now();
  const hangFrom = await A.rect(`.tree-editor__item--own[data-decoration-id="${aIds[1]}"]`);
  await A.drag({ x: hangFrom.x, y: hangFrom.y }, await canvasPoint(A, 100, 92));
  const hung = await lastWrite(A, "PATCH", hangAt);
  await A.send("Fetch.disable");
  offHang();
  await sleep(4000);
  const afterHang = (await serverList(A)).find((d) => d.id === aIds[1]);
  const shownAfterHang = await A.eval(editorAt(aIds[1], afterHang.x, afterHang.y));
  results.timings.writeHang = { requestEndedAfter: hung.end - hangAt, outcome: hung.error ? "aborted" : hung.status, serverPosition: [afterHang.x, afterHang.y] };
  check(
    "무응답 옮기기: 10초에 끊고 서버 위치(92,82)를 유지, 화면도 서버 위치로 돌아옴",
    hung.error && hung.end - hangAt >= WRITE_TIMEOUT_MS - 200 && afterHang.x === 92 && afterHang.y === 82 && shownAfterHang === true,
    results.timings.writeHang,
  );

  // 6-1. B(키보드) 응답 유실 → 목록 재조회 지연 → 같은 자리에서 다시 Enter: 같은 장식 ID로 보내 한 번만 저장된다
  await B.send("Fetch.enable", { patterns: [{ urlPattern: "*/decorations", requestStage: "Response" }] });
  const bHold = { firstPost: true, gets: true, heldGets: [], postIds: [] };
  const offRetry = cdp.on((m) => {
    if (m.sessionId !== B.s || m.method !== "Fetch.requestPaused") return;
    const { requestId, request } = m.params;
    if (request.method === "POST") {
      bHold.postIds.push(JSON.parse(request.postData ?? "{}").id);
      if (bHold.firstPost) {
        bHold.firstPost = false; // 서버는 저장했지만 응답을 돌려주지 않는다
        return;
      }
    } else if (request.method === "GET" && bHold.gets) {
      bHold.heldGets.push(requestId); // 목록 재조회가 늦어진다
      return;
    }
    void B.send("Fetch.continueRequest", { requestId }).catch(() => {});
  });
  await B.press("ArrowLeft", 6); // (102,71)
  const retryAt = Date.now();
  await B.press("Enter");
  await B.waitFor(`document.querySelector(".tree-editor__status").textContent.includes("응답을 받지 못했어요")`, WRITE_TIMEOUT_MS + 3000);
  const firstTry = await lastWrite(B, "POST", retryAt);
  const shownBeforeRetry = (await layerIds(B)).filter((id) => id === bHold.postIds[0]).length;
  await B.press("Enter");
  await B.waitFor(`window.__log.filter((l) => l.method === "POST" && l.start >= ${retryAt}).length >= 2 && !!window.__log.findLast((l) => l.method === "POST").end`);
  const secondTry = await B.eval(`window.__log.filter((l) => l.method === "POST" && l.start >= ${retryAt}).at(-1)`);
  await B.shot("08-b-retry-same-id.png");
  bHold.gets = false;
  for (const requestId of bHold.heldGets) await B.send("Fetch.continueRequest", { requestId }).catch(() => {});
  await B.send("Fetch.disable");
  offRetry();
  await sleep(POLL_LIMIT_MS);
  const atSpot = (await serverList(B)).filter((d) => d.participantId === joined.me.id && d.x === 102 && d.y === 71);
  const retryShown = (await layerIds(B)).filter((id) => id === bHold.postIds[0]).length;
  results.timings.retryAfterLostResponse = {
    firstPost: firstTry.error ? "aborted" : firstTry.status,
    shownBeforeRetry,
    secondPost: secondTry.status,
    sameId: bHold.postIds[0] === bHold.postIds[1],
    rowsAtSpot: atSpot.length,
    shownAfter: retryShown,
  };
  check(
    "키보드 응답 유실 → 목록 지연 중 같은 자리 Enter: 같은 장식 ID로 다시 보내 200, 서버·화면 모두 하나",
    firstTry.error && shownBeforeRetry === 0 && bHold.postIds.length === 2 && bHold.postIds[0] && bHold.postIds[0] === bHold.postIds[1] &&
      secondTry.status === 200 && atSpot.length === 1 && atSpot[0].id === bHold.postIds[0] && retryShown === 1,
    results.timings.retryAfterLostResponse,
  );
  await B.press("ArrowDown", 3); // (102,74): 확인된 뒤 이어 달기는 새 장식
  const nextAt = Date.now();
  await B.press("Enter");
  const nextPost = await lastWrite(B, "POST", nextAt);
  const nextList = await serverList(B);
  check("이어서 다른 자리에 달면 새 장식(201)으로 저장된다", nextPost.status === 201 && nextList.some((d) => d.x === 102 && d.y === 74 && d.id !== bHold.postIds[0]), nextPost.status);

  const cleanupIds = nextList.filter((d) => d.participantId === joined.me.id).slice(0, 2).map((d) => d.id);
  const clearSlots = (page, ids) => page.eval(`Promise.all(${JSON.stringify(ids)}.map((id) => fetch("/api/rooms/${roomId}/decorations/" + id, { method: "DELETE" }).then((r) => r.status)))`);
  const released = [...await clearSlots(B, cleanupIds), ...await clearSlots(A, [savedOnServer.id])];
  check("이후 경합·연결 복구 여정용으로 앞서 단 장식을 뗀다", released.length === 3 && released.every((status) => status === 204), released);

  // 6-2. 전송이 늦어진 첫 달기: 요청을 서버에 닿기 전에 붙잡아 오류 → 아직 비어 있는 목록을 받음 → 같은 자리 Enter
  //      → 늦어진 첫 요청이 나중에 도착(같은 본문을 그대로 보내 흉내) → 같은 자리에는 한 행만. 확정 뒤 Enter는 새 장식.
  await B.press("ArrowLeft", 4); // (98,74)
  await B.send("Fetch.enable", { patterns: [{ urlPattern: "*/decorations", requestStage: "Request" }] });
  const delayed = { body: null, requestId: null, postIds: [] };
  const offDelay = cdp.on((m) => {
    if (m.sessionId !== B.s || m.method !== "Fetch.requestPaused") return;
    const { requestId, request } = m.params;
    if (request.method === "POST") delayed.postIds.push(JSON.parse(request.postData ?? "{}").id);
    if (request.method === "POST" && delayed.body === null) {
      delayed.body = request.postData; // 서버에 아직 보내지 않는다
      delayed.requestId = requestId;
      return;
    }
    void B.send("Fetch.continueRequest", { requestId }).catch(() => {});
  });
  const delayAt = Date.now();
  await B.press("Enter");
  await B.waitFor(`document.querySelector(".tree-editor__status").textContent.includes("응답을 받지 못했어요")`, WRITE_TIMEOUT_MS + 3000);
  const erroredAt = Date.now();
  // 오류 뒤 목록을 실제로 받아 둔다(이 ID는 아직 서버에 없다).
  await B.waitFor(`Number(document.querySelector(".tree-decorations")?.dataset.syncedAt) > ${erroredAt}`, POLL_LIMIT_MS + 2000);
  const emptyBefore = (await serverList(B)).filter((d) => d.x === 98 && d.y === 74).length;
  await B.press("Enter");
  const retryPost = await lastWrite(B, "POST", erroredAt);
  await B.send("Fetch.failRequest", { requestId: delayed.requestId, errorReason: "Aborted" }).catch(() => {});
  await B.send("Fetch.disable");
  offDelay();
  const lateArrival = await B.eval(`fetch("/api/rooms/${roomId}/decorations", { method: "POST", headers: { "Content-Type": "application/json" }, body: ${JSON.stringify(delayed.body)} }).then((r) => r.status)`);
  const rowsAfterLate = (await serverList(B)).filter((d) => d.x === 98 && d.y === 74);
  await sleep(POLL_LIMIT_MS);
  const shownAfterLate = (await layerIds(B)).filter((id) => id === delayed.postIds[0]).length;
  const intendedAt = Date.now();
  await B.press("Enter");
  const intendedPost = await lastWrite(B, "POST", intendedAt);
  const rowsAfterIntended = (await serverList(B)).filter((d) => d.x === 98 && d.y === 74);
  results.timings.delayedFirstAdd = {
    emptyListBeforeRetry: emptyBefore === 0,
    retry: retryPost.status,
    sameId: delayed.postIds[0] === delayed.postIds[1],
    lateArrival,
    rowsAfterLate: rowsAfterLate.length,
    shownAfterLate,
    intended: intendedPost.status,
    rowsAfterIntended: rowsAfterIntended.length,
  };
  check(
    "전송이 늦어진 첫 달기: 빈 목록을 받은 뒤 같은 자리 Enter도 같은 ID(201), 늦게 도착한 첫 요청은 200, 같은 자리 한 행·한 번 표시",
    emptyBefore === 0 && retryPost.status === 201 && delayed.postIds[0] && delayed.postIds[0] === delayed.postIds[1] &&
      lateArrival === 200 && rowsAfterLate.length === 1 && shownAfterLate === 1,
    results.timings.delayedFirstAdd,
  );
  check(
    "결과가 확정된 뒤 같은 자리 Enter는 의도한 새 장식(새 ID, 201)",
    intendedPost.status === 201 && delayed.postIds.length === 2 && rowsAfterIntended.length === 2 && rowsAfterIntended.some((d) => d.id !== delayed.postIds[0]),
    results.timings.delayedFirstAdd,
  );

  // 7. B 네트워크 끊김과 복구, A 끊긴 채 저장
  const clear = await A.eval(`(() => { const b = [...document.querySelectorAll(".tree-editor__actions button")].find((b) => b.textContent === "선택 해제"); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (clear) await A.tap(clear.x, clear.y);
  const offAt = Date.now();
  await offline(B, true);
  await B.waitFor(`!!document.querySelector(".tree-decorations__status")`, 8000);
  const badgeAt = Date.now();
  await B.shot("05-b-offline.png");
  const { id: offlineAddId } = await tapAdd(A, "별", 100, 84);
  await sleep(3000);
  const missingWhileOffline = !(await layerIds(B)).includes(offlineAddId);
  const onAt = Date.now();
  await offline(B, false);
  const recoveredAt = await seen(B, offlineAddId, "added", 0, 40_000);
  await B.waitFor(`!document.querySelector(".tree-decorations__status")`);
  results.timings.offline = { offlineToBadge: badgeAt - offAt, offlineSeconds: (onAt - offAt) / 1000, onlineToRecovered: recoveredAt - onAt };
  check("B 끊김: '다시 불러오는 중' 표시, 복구 즉시(4초 이내) 놓친 장식 반영", missingWhileOffline && recoveredAt - onAt <= POLL_LIMIT_MS, results.timings.offline);

  await offline(A, true);
  const before = (await layerIds(A)).length;
  const p3 = await canvasPoint(A, 96, 66);
  await A.tap(p3.x, p3.y);
  await A.waitFor(`document.querySelector(".tree-editor__status").textContent.includes("응답을 받지 못했어요")`);
  await A.shot("06-a-offline-save.png");
  await offline(A, false);
  await sleep(4000);
  const after = (await layerIds(A)).length;
  const serverCount = (await serverList(A)).length;
  check("A 끊긴 채 달기: 안내 후 되돌리고, 연결 뒤 서버 상태(저장 안 됨)와 같다", before === after && after === serverCount, { before, after, serverCount });

  // 8. 재방문과 재조회 간격
  await B.goto(roomUrl);
  await B.waitFor(`!!document.querySelector(".tree-decorations")?.dataset.syncedAt`);
  const revisit = await layerIds(B);
  const truth = await serverList(A);
  check("B 새로 고침 뒤 서버의 장식을 그대로 읽는다", revisit.length === truth.length && truth.every((d) => revisit.includes(d.id)), { revisit: revisit.length, server: truth.length });
  await sleep(10_000);
  const steady = await B.eval(`window.__log.filter((l) => l.method === "GET" && l.url.endsWith("/decorations")).slice(-4)`);
  const intervals = steady.slice(1).map((g, i) => g.start - steady[i].start);
  results.timings.steadyPoll = { intervals, statuses: steady.map((g) => g.status) };
  check("변화가 없을 때 약 3초마다 다시 읽고 304", intervals.every((d) => d >= 2900 && d <= 3600) && steady.slice(1).every((g) => g.status === 304), results.timings.steadyPoll);

  // 9. 순서는 서버 버전으로만 정한다: A의 기기 시계를 7일 앞당겨 옮긴 뒤, 같은 참여자로 개인 코드 재입장한 C(정상 시계)가 옮긴다
  await A.eval(`(() => { const real = Date.now.bind(Date); Date.now = () => real() + 7 * 24 * 60 * 60 * 1000; return true; })()`);
  const skewAt = await A.eval("Date.now()");
  const skewFrom = await A.rect(`.tree-editor__item--own[data-decoration-id="${aIds[0]}"]`);
  await A.drag({ x: skewFrom.x, y: skewFrom.y }, await canvasPoint(A, 100, 60));
  const skewPatch = await lastWrite(A, "PATCH", skewAt);
  const afterSkew = (await serverList(A)).find((d) => d.id === aIds[0]);
  check("시계가 7일 앞선 A의 옮기기 → 200, 서버 (100,60)", skewPatch.status === 200 && afterSkew.x === 100 && afterSkew.y === 60, { status: skewPatch.status, at: [afterSkew.x, afterSkew.y], version: afterSkew.version });

  const C = await open("C(A의 다른 기기·터치 390×844)", 390, 844, true);
  const { personalCode } = await A.eval(`fetch("/api/rooms/${roomId}/personal-code").then((r) => r.json())`);
  await C.goto(base + "/");
  const reentered = await C.eval(`fetch("/api/rooms/reenter", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ personalCode: "${personalCode}" }) }).then((r) => r.json())`);
  await C.goto(roomUrl);
  await C.waitFor(`!!document.querySelector(".tree-decorations")?.dataset.syncedAt`);
  await dismissGuide(C, "touch");
  await openEditorByTouch(C);
  const cFrom = await C.rect(`.tree-editor__item--own[data-decoration-id="${aIds[0]}"]`);
  const cAt = Date.now();
  await C.drag({ x: cFrom.x, y: cFrom.y }, await canvasPoint(C, 104, 88));
  const cPatch = await lastWrite(C, "PATCH", cAt);
  const afterC = (await serverList(C)).find((d) => d.id === aIds[0]);
  const cShownOnB = await seen(B, aIds[0], "moved", cPatch.end - 50);
  results.timings.reentryMove = { reenteredAs: reentered.me?.id === room.me.id, status: cPatch.status, position: [afterC.x, afterC.y], version: afterC.version, savedToShownOnB: cShownOnB - cPatch.end };
  check(
    "정상 시계 C가 개인 코드로 같은 참여자에 재입장해 옮기기 → 200, 실제 좌표 (104,88), B에 4초 안에 반영",
    reentered.me?.id === room.me.id && cPatch.status === 200 && afterC.x === 104 && afterC.y === 88 && afterC.version === afterSkew.version + 1 && cShownOnB - cPatch.end <= POLL_LIMIT_MS,
    results.timings.reentryMove,
  );

  // 9-1. 늦게 도착한 옛 이동: A의 옮기기 요청을 서버에 닿기 전에 붙잡은 사이 C가 먼저 옮기고, 그 뒤 A 요청을 풀어 준다
  await A.waitFor(editorAt(aIds[0], 104, 88), POLL_LIMIT_MS + 2000);
  await A.send("Fetch.enable", { patterns: [{ urlPattern: "*/decorations/*", requestStage: "Request" }] });
  const heldMoves = [];
  const offLate = cdp.on((m) => {
    if (m.sessionId !== A.s || m.method !== "Fetch.requestPaused") return;
    if (m.params.request.method === "PATCH") heldMoves.push(m.params.requestId);
    else void A.send("Fetch.continueRequest", { requestId: m.params.requestId }).catch(() => {});
  });
  const lateAt = await A.eval("Date.now()");
  const lateFrom = await A.rect(`.tree-editor__item--own[data-decoration-id="${aIds[0]}"]`);
  await A.drag({ x: lateFrom.x, y: lateFrom.y }, await canvasPoint(A, 96, 96));
  for (let i = 0; i < 40 && heldMoves.length === 0; i++) await sleep(50);
  const cFrom2 = await C.rect(`.tree-editor__item--own[data-decoration-id="${aIds[0]}"]`);
  const c2At = Date.now();
  await C.drag({ x: cFrom2.x, y: cFrom2.y }, await canvasPoint(C, 100, 70));
  const c2Patch = await lastWrite(C, "PATCH", c2At);
  for (const requestId of heldMoves) await A.send("Fetch.continueRequest", { requestId });
  await A.send("Fetch.disable");
  offLate();
  const latePatch = await lastWrite(A, "PATCH", lateAt);
  const conflictSaid = await A.waitFor(`document.querySelector(".tree-editor__status").textContent.includes("다른 곳에서 먼저 옮긴") && document.querySelector(".tree-editor__status").textContent`);
  await A.shot("09-a-late-move-conflict.png");
  await sleep(1500);
  const finalPos = (await serverList(A)).find((d) => d.id === aIds[0]);
  const aShowsFinal = await A.eval(editorAt(aIds[0], 100, 70));
  results.timings.lateOldMove = { cMove: c2Patch.status, lateMove: latePatch.status, serverPosition: [finalPos.x, finalPos.y], aShowsServer: aShowsFinal, said: conflictSaid };
  check(
    "늦게 도착한 A의 옛 이동 → 409, 서버는 C의 새 이동 (100,70) 유지, A 화면은 안내 후 서버 위치로 맞춤",
    heldMoves.length === 1 && c2Patch.status === 200 && latePatch.status === 409 && finalPos.x === 100 && finalPos.y === 70 && aShowsFinal,
    results.timings.lateOldMove,
  );

  // 10. 창을 닫아도 화면에서 옮긴 자리는 저장한다: 끌어 놓자마자, 방향키로 옮기자마자 Esc로 닫고 새로 고친다
  const closeRightAway = async (move) => {
    const at = await A.eval("Date.now()");
    const escAfterMs = await move();
    await A.waitFor(`!document.querySelector(".tree-editor").open`, 2000);
    await sleep(1500);
    const patches = await A.eval(`window.__log.filter((l) => l.method === "PATCH" && l.start >= ${at}).map((l) => l.status)`);
    await A.goto(roomUrl);
    await A.waitFor(`!!document.querySelector(".tree-decorations")?.dataset.syncedAt`);
    const saved = (await serverList(A)).find((d) => d.id === aIds[0]);
    return { escAfterMs, patches, at: [saved.x, saved.y] };
  };
  const dragClose = await closeRightAway(async () => {
    const start = await A.rect(`.tree-editor__item--own[data-decoration-id="${aIds[0]}"]`);
    await A.drag({ x: start.x, y: start.y }, await canvasPoint(A, 96, 74));
    const released = Date.now();
    await A.press("Escape");
    return Date.now() - released;
  });
  check("끌어 놓자마자 Esc로 닫아도 (96,74)가 한 번 저장되고 새로 고친 뒤에도 그 자리", dragClose.escAfterMs < 100 && dragClose.patches.join() === "200" && dragClose.at.join() === "96,74", dragClose);
  await openEditorByTouch(A);
  const nudgeClose = await closeRightAway(async () => {
    await A.eval(`document.querySelector('.tree-editor__item--own[data-decoration-id="${aIds[0]}"]').focus()`);
    await A.press("ArrowLeft");
    const nudged = Date.now();
    await A.press("Escape");
    return Date.now() - nudged;
  });
  check("방향키로 옮기자마자(0.5초 저장 대기 중) Esc로 닫아도 (95,74)가 한 번 저장되고 새로 고친 뒤에도 그 자리", nudgeClose.escAfterMs < 100 && nudgeClose.patches.join() === "200" && nudgeClose.at.join() === "95,74", nudgeClose);

  // 11. 방향키 옮기기를 기다리는 동안 같은 장식을 다시 옮기면 마지막 옮기기만 저장한다: 트리 누르기, 빠르게 끌기, 0.5초를 넘겨 천천히 끌기
  const nudgeThen = async (move) => {
    await openEditorByTouch(A);
    return closeRightAway(async () => {
      await A.eval(`document.querySelector('.tree-editor__item--own[data-decoration-id="${aIds[0]}"]').focus()`);
      await A.press("ArrowLeft");
      await move(await A.rect(`.tree-editor__item--own[data-decoration-id="${aIds[0]}"]`));
      const moved = Date.now();
      await A.press("Escape");
      return Date.now() - moved;
    });
  };
  const nudgeTap = await nudgeThen(async () => {
    const to = await canvasPoint(A, 100, 70);
    await A.tap(to.x, to.y);
  });
  check("방향키로 옮긴 뒤 0.5초 안에 트리를 눌러 옮기고 바로 Esc로 닫으면 누른 자리 (100,70)만 저장되고 새로 고친 뒤에도 그 자리", nudgeTap.escAfterMs < 50 && nudgeTap.patches.join() === "200" && nudgeTap.at.join() === "100,70", nudgeTap);
  const nudgeQuickDrag = await nudgeThen(async (from) => {
    await A.drag(from, await canvasPoint(A, 104, 88));
    await sleep(800);
  });
  check("방향키로 옮긴 뒤 0.5초 안에 끌어 놓으면 저장 대기가 지난 뒤에도 끌어 놓은 자리 (104,88)만 저장된다", nudgeQuickDrag.patches.join() === "200" && nudgeQuickDrag.at.join() === "104,88", nudgeQuickDrag);
  const nudgeSlowDrag = await nudgeThen(async (from) => {
    await A.drag(from, await canvasPoint(A, 96, 96), 10, 90);
  });
  check("방향키로 옮긴 뒤 0.5초 안에 시작해 0.5초 넘게 끌어도 끌기가 끊기지 않고 끌어 놓은 자리 (96,96)만 저장된다", nudgeSlowDrag.patches.join() === "200" && nudgeSlowDrag.at.join() === "96,96", nudgeSlowDrag);
  await A.shot("07-a-room.png");
}

try {
  await main();
} catch (e) {
  console.error(e);
  results.checks.push({ label: "스크립트 오류", ok: false, detail: String(e) });
  // 실패한 순간의 두 화면과 상태 문구를 남긴다.
  for (const [i, page] of pages.entries()) {
    await page.shot(`failure-${i}.png`).catch(() => {});
    console.error(page.label, await page.eval(`document.querySelector(".tree-editor__status")?.textContent ?? ""`).catch(() => "?"));
    console.error(page.label, await page.eval(`JSON.stringify({ log: window.__log.filter((l) => l.method !== "GET").slice(-4), events: window.__events.slice(-14), now: Date.now(), pending: [...document.querySelectorAll(".tree-editor__item--own")].map((b) => [b.dataset.decorationId.slice(0, 8), b.dataset.pending, b.dataset.selected]) })`).catch(() => "?"));
  }
} finally {
  chrome.kill();
  await sleep(500);
  rmSync(profile, { recursive: true, force: true });
  console.log(JSON.stringify({ browser: results.browser, timings: results.timings }, null, 1));
  const failed = results.checks.filter((c) => !c.ok).length;
  console.log(failed ? `실패 ${failed}개` : `모두 통과 (${results.checks.length}개)`);
  process.exit(failed ? 1 : 0);
}
