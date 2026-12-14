#!/usr/bin/env node
// 입장 화면 두 상태(처음 방문·재방문) 여정: node .agents/skills/verify-tadaktadak/scripts/entry-browsers.mjs <base-url> <증거-디렉터리>
// 대상은 clock.sh start로 띄운 시각 고정 서버(시각은 실제 시각이어도 된다). 이 스크립트는 서버 시각을 건드리지 않는다.
// Chrome(CHROME_PATH, 없으면 PATH의 google-chrome·chromium 등)을 헤드리스로 띄우고 CDP로 쿠키 저장소가 분리된 컨텍스트를
// 320×568·390×844 터치 두 화면 크기로 조종한다. 화면 크기마다 새 컨텍스트로 처음부터 한다.
// 여정(모두 화면 조작): 처음 방문(쿠키 없음)의 입장 화면 → 방 만들기 → 방 화면의 "처음 화면으로" → 재방문 입장 화면(이어서 들어가기)
//   → 안내의 "개인 코드로 다시 들어가기" 바로가기 → 이어서 들어가기 목록으로 같은 방 다시 열기(참여자 수 그대로)
//   → 쿠키가 분리된 다른 브라우저는 목록이 없고, 방 메뉴 `내 개인 코드` 대화창에서 보기·복사한 코드만으로 같은 방·같은 참여자로 들어간다.
// 판정: 모든 항목이 ok면 종료 코드 0. 입장 코드·개인 코드·쿠키는 출력하지 않는다. 캡처는 입장 화면(코드가 없는 화면)만 남긴다.
import { spawn } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
    // 같은 문서 안의 해시 이동은 load 이벤트가 없어 기다림이 끝나지 않는다. 새 탭처럼 새로 열도록 빈 문서를 거친다.
    if (url.includes("#") && !url.startsWith("about:")) await this.goto("about:blank");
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
  // 첫 입장 환영창을 `거실 둘러보기`로 닫는다. 환영창은 렌더 뒤 effect에서 showModal로 열리므로 열린 뒤 누르고,
  // 바로 앞 탭(방 만들기·들어가기)과 가까워 더블 탭으로 묶여 클릭이 생기지 않으면 닫힐 때까지 다시 누른다(최대 3번).
  async dismissWelcome() {
    await this.waitFor(`document.querySelector(".room-panel--welcome")?.open`);
    for (let attempt = 1; ; attempt++) {
      if (await this.eval(`!document.querySelector(".room-panel--welcome")`)) return true;
      await this.tapButton("거실 둘러보기", ".room-panel--welcome");
      try {
        return await this.waitFor(`!document.querySelector(".room-panel--welcome")`, 1500);
      } catch (error) {
        if (attempt === 3) throw error;
      }
    }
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

// 이 스크립트가 띄운 Chrome만 다룬다. 디버깅 포트는 Chrome이 빈 포트를 고르게 하고(--remote-debugging-port=0) 프로필의
// DevToolsActivePort에서 읽으므로, 이미 떠 있는 다른 Chrome에 잘못 붙지 않는다. 자기 프로세스 그룹(detached)으로 띄워
// 종료할 때 그 그룹에만 신호를 보내고, 실제로 끝난 것을 확인한 뒤 임시 프로필을 지운다.
const profile = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "tadak-entry-browsers-"));
let spawnError = null;
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore", detached: true });
chrome.once("error", (error) => {
  spawnError = error;
});
const chromeExited = new Promise((resolve) => {
  chrome.once("exit", resolve);
  chrome.once("error", resolve);
});
const hasExited = () => spawnError !== null || chrome.exitCode !== null || chrome.signalCode !== null;
const signalGroup = (signal) => {
  if (!chrome.pid) return;
  try {
    process.kill(-chrome.pid, signal);
  } catch {
    // 그룹이 이미 없다
  }
};
let shuttingDown = null;
function shutdown() {
  shuttingDown ??= (async () => {
    if (!hasExited()) {
      signalGroup("SIGTERM");
      await Promise.race([chromeExited, sleep(5000)]);
    }
    // 대표 프로세스가 끝나도 남은 자식이 있으면 같은 그룹에서 마저 끝낸다.
    signalGroup("SIGKILL");
    for (let i = 0; i < 5; i++) {
      try {
        rmSync(profile, { recursive: true, force: true });
      } catch {
        // Chrome이 마지막 파일을 쓰는 중이면 잠시 뒤 다시
      }
      if (!existsSync(profile)) break;
      await sleep(200);
    }
    if (existsSync(profile)) console.error("임시 프로필을 지우지 못했습니다.");
  })();
  return shuttingDown;
}
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
  process.on(signal, () => {
    console.error(`${signal}: 이 스크립트가 띄운 Chrome을 종료합니다`);
    shutdown().finally(() => process.exit(code));
  });
}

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


async function debuggerUrl() {
  const portFile = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 100; i++) {
    if (spawnError) throw new Error(`Chrome을 시작하지 못했습니다(${spawnError.code ?? spawnError.message}). CHROME_PATH를 확인하세요.`);
    if (hasExited()) throw new Error("Chrome이 시작 직후 종료됐습니다.");
    if (existsSync(portFile)) {
      const [port] = readFileSync(portFile, "utf8").split("\n");
      try {
        return (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl;
      } catch {
        // 아직 듣기 전
      }
    }
    await sleep(100);
  }
  throw new Error("Chrome 디버깅 포트에 붙지 못했습니다.");
}

async function main() {
  const ws = await debuggerUrl();
  const cdp = await Cdp.connect(ws);
  console.log(`브라우저: ${(await cdp.send("Browser.getVersion")).product}, 터치 화면 ${SIZES.map((s) => s.tag).join("·")}`);

  async function open(label, size) {
    const { browserContextId } = await cdp.send("Target.createBrowserContext", { disposeOnDetach: true });
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(cdp, sessionId, label);
    await cdp.send("Browser.grantPermissions", { origin: new URL(base).origin, browserContextId, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width: size.width, height: size.height, deviceScaleFactor: 2, mobile: true });
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    // 컨텍스트마다 다른 사람이다. 로컬 Worker는 CF-Connecting-IP로 클라이언트를 가르므로(운영에서는 Cloudflare가 채운다)
    // 컨텍스트마다 문서용 주소(198.51.100.0/24)를 준다. 같은 주소로 두면 이 여정이 만드는 방이 IP당 1시간 10개 제한(CREATE_RULE)을 넘는다.
    await page.send("Network.enable");
    await page.send("Network.setExtraHTTPHeaders", { headers: { "CF-Connecting-IP": `198.51.100.${++clients}` } });
    return page;
  }
  let clients = 0;

  for (const size of SIZES) {
    const t = size.tag;
    console.log(`--- ${t} ---`);
    const owner = await open(`방장 ${t}`, size);
    const other = await open(`다른 기기 ${t}`, size);
    const visitor = await open(`새 탭 ${t}`, size);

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
    await owner.dismissWelcome();
    // 개인 코드: 거실 제목 아래 방 메뉴 `내 개인 코드` → 대화창에서 처음엔 가려 있다가 `보기` → `개인 코드 복사`(출력하지 않는다).
    await owner.tapButton("내 개인 코드", ".room-menu");
    await owner.waitFor(`!!document.querySelector(".room-panel--personal")?.open && !!document.querySelector(".room-panel--personal .personal-code-value")`);
    check(`${t} 방 메뉴 '내 개인 코드' 대화창: 처음엔 가려 있다`, await owner.eval(`document.querySelector(".room-panel--personal .personal-code-value").textContent.includes("가려 둔 개인 코드")`));
    await owner.tapButton("보기", ".room-panel--personal");
    const personal = await owner.waitFor(`(() => { const v = document.querySelector(".room-panel--personal .personal-code-value")?.textContent ?? ""; return /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(v) ? v : null; })()`);
    await owner.tapButton("개인 코드 복사", ".room-panel--personal");
    await owner.waitFor(`document.querySelector(".room-panel--personal .copy-status [role=status]")?.textContent === "개인 코드를 복사했어요."`);
    const copied = await owner.eval(`navigator.clipboard.readText()`);
    check(`${t} 방 메뉴 개인 코드: 보기 → 12자리, 복사 문구와 클립보드 값 일치`, copied === personal);
    await owner.tapButton("닫기", ".room-panel--personal");
    await owner.waitFor(`!document.querySelector(".room-panel--personal")?.open`);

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
    await other.fill("개인 코드로 다시 들어가기", "내 개인 코드 (영문·숫자 12자리)", copied);
    await other.tapButton("내 양말 찾기", "main");
    await other.waitFor(`location.pathname === ${JSON.stringify(`/rooms/${roomId}`)}`);
    await other.waitFor(`!!document.querySelector('button[aria-label="방장의 양말 (나)"]')`);
    // 방 메뉴의 `참여자 N명` 버튼 이름으로 참여자 수를 읽는다(같은 참여자로 들어왔으니 1명 그대로).
    const menuNames = await other.eval(`[...document.querySelectorAll(".room-menu button")].map((b) => b.textContent.trim())`);
    check(`${t} 다른 브라우저: 개인 코드만으로 같은 방, 같은 참여자(방 메뉴 '참여자 1명')`, menuNames.includes("참여자 1명"), { menuNames });

    // 7. 바로가기 주소(/#구역): 복사한 링크·새 탭·뒤로 가기에서도 렌더가 끝난 뒤 그 구역에 도착한다
    const view = (title) => `(() => { const s = ${SECTION(title)}; if (!s) return null; const r = s.getBoundingClientRect(); return { top: Math.round(r.top), viewportH: innerHeight, scrollY: Math.round(scrollY), focus: document.activeElement?.textContent?.trim() ?? null, path: location.pathname + location.hash }; })()`;
    const inView = (v, title) => v && v.focus === title && v.top >= 0 && v.top < v.viewportH && v.scrollY > 0;
    await owner.goto(base + "/");
    await owner.waitFor(`!!(${SECTION("이어서 들어가기")})`);
    check(`${t} 바로가기 링크 주소: 복사·새 탭용 /#구역`, JSON.stringify(await owner.eval(`[...document.querySelectorAll('nav[aria-label="입장 방법 바로가기"] a')].map((a) => new URL(a.href).pathname + new URL(a.href).hash)`)) === JSON.stringify(["/#entry-my-rooms", "/#entry-join", "/#entry-reenter", "/#entry-create"]));
    // Ctrl·Cmd 클릭은 막지 않는다(브라우저가 새 탭으로 연다). 문서에서 결과만 읽고 이동은 막는다.
    const modifierPrevented = await owner.eval(`new Promise((res) => { document.addEventListener("click", (e) => { const p = e.defaultPrevented; e.preventDefault(); res(p); }, { once: true }); document.querySelector('nav[aria-label="입장 방법 바로가기"] a').dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true })); })`);
    check(`${t} 바로가기: Ctrl 클릭(새 탭 열기)은 가로채지 않음`, modifierPrevented === false);
    // Enter: 키보드로 링크를 활성화해도 같은 구역 제목으로 초점이 간다.
    await owner.eval(`scrollTo(0, 0); [...document.querySelectorAll('nav[aria-label="입장 방법 바로가기"] a')].find((a) => a.textContent.trim() === "개인 코드로").focus()`);
    await owner.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await owner.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await owner.waitFor(`document.activeElement?.textContent?.trim() === "개인 코드로 다시 들어가기"`);
    check(`${t} 바로가기: Enter로 활성화해도 구역 제목으로 초점`, true);

    // 참여한 방이 있는 브라우저에서 새로 열기(목록은 늦게 도착한다)
    for (const [hash, title] of [["entry-create", "새 방 만들기"], ["entry-reenter", "개인 코드로 다시 들어가기"], ["entry-join", "입장 코드로 들어가기"], ["entry-my-rooms", "이어서 들어가기"]]) {
      await owner.goto(`${base}/#${hash}`);
      await owner.waitFor(`document.activeElement?.textContent?.trim() === ${JSON.stringify(title)}`);
      await owner.waitFor(`!!(${SECTION("이어서 들어가기")})`);
      await sleep(700);
      const v = await owner.eval(view(title));
      check(`${t} 방 있는 브라우저에서 /#${hash} 새로 열기 → '${title}' 구역에 도착(목록 도착 뒤에도)`, inView(v, title) || (hash === "entry-my-rooms" && v?.focus === title && v.top >= 0 && v.top < v.viewportH), v);
    }
    await owner.shot(`${t}-04-hash-create-with-rooms.png`);

    // 방 없는 새 브라우저(새 탭): 같은 해시, 조건부 구역·모르는 해시는 맨 위
    await visitor.goto(`${base}/#entry-create`);
    await visitor.waitFor(`document.querySelector("h1")?.textContent === "타닥타닥"`);
    await visitor.waitFor(`document.activeElement?.textContent?.trim() === "새 방 만들기"`);
    await sleep(700);
    const fresh = await visitor.eval(view("새 방 만들기"));
    check(`${t} 방 없는 새 탭에서 /#entry-create → '새 방 만들기' 구역에 도착`, inView(fresh, "새 방 만들기"), fresh);
    await visitor.shot(`${t}-04-hash-create-first-visit.png`);
    for (const hash of ["entry-my-rooms", "no-such-section", "%E0%A4%A"]) {
      await visitor.goto(`${base}/#${hash}`);
      await visitor.waitFor(`document.querySelector("h1")?.textContent === "타닥타닥"`);
      await sleep(900);
      const top = await visitor.eval(`({ scrollY: Math.round(scrollY), overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth })`);
      check(`${t} 방 없는 새 탭에서 /#${hash}(없는 구역·모르는 해시) → 맨 위, 오류 없음`, top.scrollY === 0 && top.overflowX <= 0, top);
    }

    // 뒤로/앞으로: /#entry-create에서 목록으로 방에 들어갔다가 뒤로 가면 그 구역, 앞으로 가면 방
    await owner.goto(`${base}/#entry-create`);
    await owner.waitFor(`document.activeElement?.textContent?.trim() === "새 방 만들기"`);
    await owner.waitFor(`!!(${SECTION("이어서 들어가기")})`);
    await owner.tap(`document.querySelector("#entry-my-rooms li a")`, "이어서 들어가기 목록 항목");
    await owner.waitFor(`location.pathname === ${JSON.stringify(`/rooms/${roomId}`)}`);
    await owner.waitFor(`!!document.querySelector('button[aria-label="방장의 양말 (나)"]')`);
    await owner.eval(`history.back()`);
    await owner.waitFor(`location.pathname === "/" && !!(${SECTION("이어서 들어가기")})`);
    await owner.waitFor(`document.activeElement?.textContent?.trim() === "새 방 만들기"`);
    await sleep(700);
    const back = await owner.eval(view("새 방 만들기"));
    check(`${t} 뒤로 가기: /#entry-create 입장 화면이 그 구역에서 열림`, inView(back, "새 방 만들기") && back.path === "/#entry-create", back);
    await owner.eval(`history.forward()`);
    await owner.waitFor(`location.pathname === ${JSON.stringify(`/rooms/${roomId}`)}`);
    await owner.waitFor(`!!document.querySelector('button[aria-label="방장의 양말 (나)"]')`);
    await owner.eval(`history.back()`);
    await owner.waitFor(`location.pathname === "/" && document.activeElement?.textContent?.trim() === "새 방 만들기"`);
    check(`${t} 앞으로 가기: 방 화면이 열리고 다시 뒤로 가면 같은 구역`, true);

    // 방 목록 응답이 850ms 늦어도 /#entry-create는 목록이 들어온 뒤 그 구역에 있다(조회 완료 뒤 재보정)
    await owner.send("Network.enable");
    await owner.send("Network.emulateNetworkConditions", { offline: false, latency: 850, downloadThroughput: -1, uploadThroughput: -1 });
    await owner.goto(`${base}/#entry-create`);
    await owner.waitFor(`document.activeElement?.textContent?.trim() === "새 방 만들기"`);
    await owner.waitFor(`!!(${SECTION("이어서 들어가기")})`, 10_000);
    await sleep(900);
    const slow = await owner.eval(view("새 방 만들기"));
    await owner.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    check(`${t} 방 있는 브라우저, 목록 응답 850ms 지연: /#entry-create가 목록 도착 뒤에도 그 구역`, inView(slow, "새 방 만들기"), slow);

    // 8. 해시 없는 일반 뒤로 가기: 방 만들기 뒤 돌아오면 목록이 늦게 들어와도 폼 제목과 입력란이 화면 안에 보인다.
    //    위치(y)가 아니라 화면 안 geometry로 판정한다. 마지막은 사용자가 만진 뒤에는 보정하지 않는 경계다.
    const FORM_IN_VIEW = `(() => { const s = ${SECTION("새 방 만들기")}; if (!s) return null; const h = s.querySelector("h2").getBoundingClientRect(); const i = s.querySelector("input").getBoundingClientRect(); return { headingTop: Math.round(h.top), inputBottom: Math.round(i.bottom), viewportH: innerHeight, scrollY: Math.round(scrollY), hasList: !!(${SECTION("이어서 들어가기")}), visible: h.top >= 0 && h.bottom <= innerHeight && i.top >= 0 && i.bottom <= innerHeight }; })()`;
    for (const mode of [{ latency: 0 }, { latency: 850 }, { latency: 850, touched: true }]) {
      const label = `조회 지연 ${mode.latency}ms${mode.touched ? ", 돌아온 뒤 사용자가 만짐" : ""}`;
      const plain = await open(`일반 뒤로 ${t} ${label}`, size);
      await plain.goto(base + "/");
      await plain.waitFor(`document.querySelector("h1")?.textContent === "타닥타닥"`);
      await sleep(1200); // 방 목록 조회가 끝난 뒤의 첫 화면에서 시작한다
      await plain.fill("새 방 만들기", "방에서 쓸 이름", "일반");
      await plain.tapButton("방 만들기", "main");
      await plain.waitFor(`/^\\/rooms\\/[0-9a-f-]{36}$/.test(location.pathname) && !!document.querySelector('button[aria-label="일반의 양말 (나)"]')`);
      await plain.dismissWelcome();
      if (mode.latency) {
        await plain.send("Network.enable");
        await plain.send("Network.emulateNetworkConditions", { offline: false, latency: mode.latency, downloadThroughput: -1, uploadThroughput: -1 });
      }
      await plain.eval(`history.back()`);
      await plain.waitFor(`location.pathname === "/" && !!document.querySelector("#entry-create")`);
      await sleep(300); // 브라우저의 스크롤 복원이 끝나는 몇 프레임
      const arrival = await plain.eval(FORM_IN_VIEW);
      if (mode.touched) {
        // 목록이 오기 전에 사용자가 화면을 만지고 맨 위로 스크롤했다면 앱이 다시 끌어내리지 않는다.
        await plain.tap(`document.querySelector("h1")`, "제목");
        await plain.eval(`scrollTo(0, 0)`);
      }
      await plain.waitFor(`!!(${SECTION("이어서 들어가기")})`, 10_000);
      await sleep(1200);
      const after = await plain.eval(FORM_IN_VIEW);
      if (mode.touched) check(`${t} 해시 없는 일반 뒤로 가기(${label}): 목록이 도착해도 사용자의 스크롤을 덮어쓰지 않음`, after.scrollY === 0, { arrival, after });
      else {
        check(`${t} 해시 없는 일반 뒤로 가기(${label}): 돌아온 직후와 목록 도착 뒤 모두 폼 제목·입력란이 화면 안`, arrival?.visible && after?.visible && after.hasList, { arrival, after });
        // 같은 history entry에서 뒤로 → 앞으로 → 뒤로를 거듭한다. 자동 스크롤 복원·이동은 기억한 구역을 바꾸지 않고, 매번 폼이 보인다.
        const remembered = () => plain.eval(`history.state?.entrySection ?? null`);
        const first = await remembered();
        const turns = [];
        for (let turn = 2; turn <= 3; turn++) {
          await plain.eval(`history.forward()`);
          await plain.waitFor(`/^\\/rooms\\/[0-9a-f-]{36}$/.test(location.pathname) && !!document.querySelector('button[aria-label="일반의 양말 (나)"]')`);
          await plain.eval(`history.back()`);
          await plain.waitFor(`location.pathname === "/" && !!document.querySelector("#entry-create")`);
          await sleep(300);
          const early = await plain.eval(FORM_IN_VIEW);
          const earlyState = await remembered();
          await plain.waitFor(`!!(${SECTION("이어서 들어가기")})`, 10_000);
          await sleep(1200);
          turns.push({ turn, early: early?.visible, late: (await plain.eval(FORM_IN_VIEW))?.visible, stateBefore: earlyState, stateAfter: await remembered() });
        }
        check(`${t} 일반 뒤로(${label}): 뒤로→앞으로→뒤로를 거듭해도 매번 폼이 보이고 기억한 구역(${first})이 자동 이동 전후 그대로`, first === "entry-create" && turns.every((x) => x.early && x.late && x.stateBefore === first && x.stateAfter === first), { first, turns });
      }
    }
  }
}

let failed = false;
try {
  await main();
} catch (error) {
  failed = true;
  console.error("FAIL ", String(error));
} finally {
  await shutdown();
}
if (failed || checks.some((c) => !c.ok)) process.exit(1);
console.log("입장 화면 처음 방문·재방문 여정 모두 통과");
