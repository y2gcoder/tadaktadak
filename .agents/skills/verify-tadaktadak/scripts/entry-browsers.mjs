#!/usr/bin/env node
// 입장 화면 두 상태(처음 방문·재방문) 여정: node .agents/skills/verify-tadaktadak/scripts/entry-browsers.mjs <base-url> <증거-디렉터리>
// 대상은 clock.sh start로 띄운 시각 고정 서버(시각은 실제 시각이어도 된다). 이 스크립트는 서버 시각을 건드리지 않는다.
// Chrome(CHROME_PATH, 없으면 PATH의 google-chrome·chromium 등)을 헤드리스로 띄우고 CDP로 쿠키 저장소가 분리된 컨텍스트를
// 320×568·390×844 터치 두 화면 크기로 조종한다. 화면 크기마다 새 컨텍스트로 처음부터 한다.
// 여정(모두 화면 조작): 처음 방문(쿠키 없음)의 입장 화면 → 방 만들기 → 방 화면의 "처음 화면으로" → 재방문 입장 화면(이어서 들어가기)
//   → 안내의 "개인 코드로 다시 들어가기" 바로가기 → 이어서 들어가기 목록으로 같은 방 다시 열기(참여자 수 그대로)
//   → 쿠키가 분리된 다른 브라우저는 목록이 없고 개인 코드만으로 같은 방·같은 참여자로 들어간다.
// 판정: 모든 항목이 ok면 종료 코드 0. 입장 코드·개인 코드·쿠키는 출력하지 않는다. 캡처는 입장 화면(코드가 없는 화면)만 남긴다.
import { spawn } from "node:child_process";
import { accessSync, constants, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

const [base, evidence] = process.argv.slice(2);
if (!base || !evidence) {
  console.error("사용법: node entry-browsers.mjs <base-url> <증거-디렉터리>");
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

const PORT = Number(process.env.CDP_PORT ?? 9336);
const SIZES = [
  { tag: "320x568", width: 320, height: 568 },
  { tag: "390x844", width: 390, height: 844 },
];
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
  async shot(name, full = false) {
    const { data } = await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: full });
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

const profile = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "tadak-entry-browsers-"));
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore" });

const SECTION = (title) => `[...document.querySelectorAll("main section")].find((s) => s.querySelector("h2")?.textContent.trim() === ${JSON.stringify(title)})`;
const NAV_NAMES = `[...document.querySelectorAll('nav[aria-label="입장 방법 바로가기"] a')].map((a) => a.textContent.trim())`;
// 가로 넘침(문서·장면)과 첫 화면(스크롤 전)에서 입장 코드 입력란과 들어가기 버튼이 보이는지.
const LAYOUT = `(() => {
  const de = document.documentElement;
  const join = [...document.querySelectorAll("main section")].find((s) => s.querySelector("h2")?.textContent.trim() === "입장 코드로 들어가기");
  const input = join?.querySelector("input");
  const rect = input?.getBoundingClientRect();
  const scene = document.querySelector(".title-scene")?.getBoundingClientRect();
  return { scrollY: Math.round(scrollY), overflowX: de.scrollWidth - de.clientWidth, viewportH: innerHeight, sceneH: Math.round(scene?.height ?? 0), sceneRight: Math.round(scene?.right ?? 0), codeInputBottom: Math.round(rect?.bottom ?? 0) };
})()`;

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
  console.log(`브라우저: ${(await cdp.send("Browser.getVersion")).product}, 터치 화면 ${SIZES.map((s) => s.tag).join("·")}`);

  async function open(label, size) {
    const { browserContextId } = await cdp.send("Target.createBrowserContext", { disposeOnDetach: true });
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(cdp, sessionId, label);
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width: size.width, height: size.height, deviceScaleFactor: 2, mobile: true });
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    return page;
  }

  for (const size of SIZES) {
    const t = size.tag;
    console.log(`--- ${t} ---`);
    const owner = await open(`방장 ${t}`, size);
    const other = await open(`다른 기기 ${t}`, size);

    // 1. 처음 방문: 쿠키 없음
    await owner.goto(base + "/");
    await owner.waitFor(`document.querySelector("h1")?.textContent === "타닥타닥"`);
    await owner.waitFor(`document.fonts.ready.then(() => true)`);
    await sleep(400);
    const first = await owner.eval(`(${LAYOUT})`);
    check(`${t} 처음 방문: 가로 넘침 없음`, first.overflowX <= 0, first);
    check(`${t} 처음 방문: 장면 안에 제목과 크리스마스 카운트다운`, await owner.eval(`/^크리스마스까지 \\d+일$|^메리 크리스마스$|^겨울 거실$/.test(document.querySelector(".title-scene .title-scene-count")?.textContent ?? "") && document.querySelector(".title-scene svg")?.getAttribute("aria-hidden") === "true"`));
    check(`${t} 처음 방문: 바로가기 3개(이어서 들어가기 없음), '이어서 들어가기' 구역 없음`,
      JSON.stringify(await owner.eval(NAV_NAMES)) === JSON.stringify(["받은 코드로", "개인 코드로", "방 만들기"]) && !(await owner.eval(`!!(${SECTION("이어서 들어가기")})`)));
    check(`${t} 처음 방문: 스크롤 없이 입장 코드 입력란이 보임`, first.codeInputBottom > 0 && first.codeInputBottom <= first.viewportH, { bottom: first.codeInputBottom, viewport: first.viewportH });
    await owner.shot(`${t}-01-first-visit.png`);
    await owner.shot(`${t}-01-first-visit-full.png`, true);

    // 2. 방 만들기
    await owner.fill("새 방 만들기", "방에서 쓸 이름", "방장");
    await owner.tapButton("방 만들기", "main");
    const roomId = await owner.waitFor(`/^\\/rooms\\/([0-9a-f-]{36})$/.exec(location.pathname)?.[1] ?? null`);
    await owner.waitFor(`!!document.querySelector('button[aria-label="방장의 양말 (나)"]')`);
    check(`${t} 방 만들기 → 방 화면, 내 양말`, true);
    // 개인 코드는 화면에서 보기를 눌러 읽는다(출력하지 않는다).
    await owner.waitFor(`![...document.querySelectorAll(".personal-code button")].every((b) => b.textContent.trim() !== "보기")`);
    await owner.tap(`[...document.querySelectorAll(".personal-code button")].find((b) => b.textContent.trim() === "보기")`, "개인 코드 보기");
    const personal = await owner.waitFor(`(() => { const v = document.querySelector(".personal-code-value")?.textContent ?? ""; return /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(v) ? v : null; })()`);

    // 3. 재방문: 방 화면의 처음 화면으로
    await owner.tap(`[...document.querySelectorAll("a")].find((a) => a.textContent.trim() === "처음 화면으로")`, "처음 화면으로");
    await owner.waitFor(`location.pathname === "/" && !!(${SECTION("이어서 들어가기")})`);
    await sleep(400);
    const again = await owner.eval(`(${LAYOUT})`);
    const revisit = await owner.eval(`(() => { const s = ${SECTION("이어서 들어가기")}; return { hint: s.querySelector("p.hint")?.textContent.trim(), links: [...s.querySelectorAll("li a")].map((a) => [...a.childNodes].filter((n) => n.nodeName !== "SMALL").map((n) => n.textContent).join("").trim()), note: s.querySelector(".entry-note")?.textContent.trim(), first: s === document.querySelector("main section") }; })()`);
    check(`${t} 재방문: 가로 넘침 없음`, again.overflowX <= 0, again);
    check(`${t} 재방문: 방 화면에서 돌아와도 화면 맨 위에서 시작(제목 장면이 보임)`, again.scrollY === 0);
    check(`${t} 재방문: '이어서 들어가기'가 첫 구역이고 용도 안내('이 브라우저에서 전에 들어간 방')`, revisit.first && revisit.hint.includes("이 브라우저에서 전에 들어간 방"), revisit.hint);
    check(`${t} 재방문: 목록 항목 '방장 이름으로 들어간 방 · 방장'`, revisit.links.length === 1 && revisit.links[0] === "방장 이름으로 들어간 방 · 방장", revisit.links);
    check(`${t} 재방문: 다른 기기 안내(개인 코드 경로)`, revisit.note.includes("다른 휴대폰이나 브라우저에서는 이 목록이 보이지 않아요") && revisit.note.includes("개인 코드가 필요해요") && revisit.note.includes("개인 코드로 다시 들어가기"), revisit.note);
    check(`${t} 재방문: 바로가기 4개`, JSON.stringify(await owner.eval(NAV_NAMES)) === JSON.stringify(["이어서 들어가기", "받은 코드로", "개인 코드로", "방 만들기"]));
    await owner.shot(`${t}-02-revisit.png`);
    await owner.shot(`${t}-02-revisit-full.png`, true);

    // 4. 안내의 개인 코드 바로가기: 구역 제목으로 초점이 가고 구역이 화면에 들어온다
    await owner.tap(`document.querySelector(".entry-note a")`, "개인 코드로 다시 들어가기 바로가기");
    const jumped = await owner.waitFor(`(() => { const h = document.activeElement; const s = ${SECTION("개인 코드로 다시 들어가기")}; if (h?.tagName !== "H2" || h.textContent.trim() !== "개인 코드로 다시 들어가기" || !s) return null; const r = s.getBoundingClientRect(); return { top: Math.round(r.top), viewportH: innerHeight }; })()`);
    await sleep(600);
    const settled = await owner.eval(`(() => { const r = ${SECTION("개인 코드로 다시 들어가기")}.getBoundingClientRect(); return { top: Math.round(r.top), viewportH: innerHeight, path: location.pathname + location.hash }; })()`);
    check(`${t} 바로가기: 초점이 '개인 코드로 다시 들어가기' 제목으로, 구역이 화면 위쪽에 보임, 주소 그대로`, jumped && settled.top >= 0 && settled.top < settled.viewportH / 2 && settled.path === "/", settled);
    await owner.shot(`${t}-03-after-jump.png`);

    // 5. 같은 브라우저: 목록으로 같은 방 다시 열기
    await owner.eval(`scrollTo(0, 0)`);
    await owner.tap(`document.querySelector("#entry-my-rooms li a")`, "이어서 들어가기 목록 항목");
    await owner.waitFor(`location.pathname === ${JSON.stringify(`/rooms/${roomId}`)}`);
    await owner.waitFor(`!!document.querySelector('button[aria-label="방장의 양말 (나)"]')`);
    check(`${t} 같은 브라우저: 목록에서 같은 방, 같은 이름·내 양말`, true);

    // 6. 쿠키가 분리된 다른 브라우저: 목록 없음, 개인 코드만으로 같은 방
    await other.goto(base + "/");
    await other.waitFor(`document.querySelector("h1")?.textContent === "타닥타닥"`);
    await sleep(600);
    check(`${t} 다른 브라우저: '이어서 들어가기' 목록 없음, 바로가기 3개`,
      !(await other.eval(`!!(${SECTION("이어서 들어가기")})`)) && JSON.stringify(await other.eval(NAV_NAMES)) === JSON.stringify(["받은 코드로", "개인 코드로", "방 만들기"]));
    await other.fill("개인 코드로 다시 들어가기", "내 개인 코드 (영문·숫자 12자리)", personal);
    await other.tapButton("내 양말 찾기", "main");
    await other.waitFor(`location.pathname === ${JSON.stringify(`/rooms/${roomId}`)}`);
    await other.waitFor(`!!document.querySelector('button[aria-label="방장의 양말 (나)"]')`);
    const participants = await other.eval(`document.querySelectorAll(".participants li").length`);
    check(`${t} 다른 브라우저: 개인 코드만으로 같은 방, 같은 참여자(참여자 수 1명)`, participants === 1, { participants });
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
console.log("입장 화면 처음 방문·재방문 여정 모두 통과");
