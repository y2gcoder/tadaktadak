#!/usr/bin/env node
// 카드 가상 자정 두 브라우저 여정: node .agents/skills/verify-tadaktadak/scripts/card-browsers.mjs <base-url> <clock-file> <증거-디렉터리>
// 대상은 clock.sh start로 띄운 scripts/clock-server.mjs다. 이 스크립트가 clock-file을 공개 1분 전 → 30초 전 → 정각으로 바꾼다(임시 파일에 쓰고 rename).
// Chrome(CHROME_PATH, 없으면 PATH의 google-chrome·chromium 등)을 chrome-group.mjs로 헤드리스·자기 프로세스 그룹으로 띄우고 CDP로 쿠키 저장소가 분리된 컨텍스트 둘을 390×844 터치로 조종한다.
// 거실은 게임 화면(#111)이다. 양말은 패드 버튼을 탭해 선반 앞까지 걸어가(game-room.mjs의 walkTo) A 버튼을 탭해 연다. 조작 안내는 `알겠어요`로 닫는다.
// 여정(모두 화면 조작): 입장 화면에서 방장이 방 만들기 → 친구가 입장 코드로 들어가기 → 방장이 친구 양말로 카드 2장 보내기
//   → 친구 양말 잠김(화면·응답에 카드 수·보낸 사람·본문 없음) → 방장이 세 번째 카드를 쓰고 보내기 직전에 서버 시각 정각
//   → 세 번째 카드 보내기 거절(마감 문구, 쓴 글 그대로) → 친구가 받은 카드 2장을 보낸 순서대로 열기 → 방장 양말은 받은 카드 없음.
// 판정: 모든 항목이 ok면 종료 코드 0. 입장 코드·카드 본문·쿠키는 출력하지 않는다. 캡처는 증거 디렉터리에 거실·대화창만 남긴다.
import { accessSync, constants, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { launchChrome, runWithChrome } from "./chrome-group.mjs";
import { createRoomMap, PAD, spotOf, walkTo } from "./game-room.mjs";

const [base, clockFile, evidence] = process.argv.slice(2);
if (!base || !clockFile || !evidence) {
  console.error("사용법: node card-browsers.mjs <base-url> <clock-file> <증거-디렉터리>");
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
const SECOND_CARD = "2026-12-24T14:59:30.000Z";
const OPEN = "2026-12-24T15:00:00.000Z";
const BODIES = ["자정 전 첫 번째 시험 카드 7a1e", "자정 전 두 번째 시험 카드 3c9f", "자정에 늦은 시험 카드 5d20"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function setClock(value) {
  const next = join(dirname(clockFile), ".clock.card-browsers");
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

// 거실 캐릭터의 자리와 방향("x,y facing").
const HERO = `(() => { const h = document.querySelector(".winter-room__hero"); return h ? h.dataset.tile + " " + h.dataset.facing : null; })()`;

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
  // 대화창(selector)을 그 안의 버튼(text)으로 닫는다. 대화창은 렌더 뒤 effect에서 showModal로 열리므로 열린 뒤 누르고,
  // 바로 앞 탭과 가까워 더블 탭으로 묶여 클릭이 생기지 않으면 닫힐 때까지 다시 누른다(최대 3번).
  async dismissDialog(selector, text) {
    await this.waitFor(`document.querySelector(${JSON.stringify(selector)})?.open`);
    for (let attempt = 1; ; attempt++) {
      if (await this.eval(`!document.querySelector(${JSON.stringify(selector)})?.open`)) return true;
      await this.tapButton(text, selector);
      try {
        return await this.waitFor(`!document.querySelector(${JSON.stringify(selector)})?.open`, 1500);
      } catch (error) {
        if (attempt === 3) throw error;
      }
    }
  }
  // 첫 입장 환영창(`거실 둘러보기`)을 닫으면 이 브라우저에서 거실을 처음 연 사람에게 조작 안내(`알겠어요`)가 이어 뜬다.
  dismissWelcome() {
    return this.dismissDialog(".room-panel--welcome", "거실 둘러보기");
  }
  dismissGuide() {
    return this.dismissDialog(".winter-room__guide", "알겠어요");
  }
  // 거실 게임(#111): game-room.mjs의 walkTo에 넘기는 드라이버. 패드 버튼을 손가락으로 탭하고, 화면이 그 걸음을 그릴 때까지 기다린다.
  async press(direction) {
    const before = await this.eval(HERO);
    await this.tapLabel(PAD[direction]);
    await this.waitFor(`(${HERO}) !== ${JSON.stringify(before)}`, 1000).catch(() => {});
  }
  async hero() {
    const [tile, facing] = (await this.eval(HERO)).split(" ");
    const [x, y] = tile.split(",").map(Number);
    return { x, y, facing };
  }
  // 캐릭터가 마주 본 물건의 이름(A 버튼 `A 살펴보기 · <이름>`의 이름). 아무것도 마주 보지 않으면 "".
  facing() {
    return this.eval(`document.querySelector(".winter-room__examine-caption")?.textContent.replace(/^살펴보기( · )?/, "") ?? null`);
  }
  // 선반의 양말 칸을 차례로 걸어 A 버튼 이름이 name인 칸 앞에 선다. 칸 순서를 가정하지 않고 이름으로 찾는다.
  async findStocking(name) {
    if ((await this.facing()) === name) return true;
    const count = Number(await this.eval(`/참여자 (\\d+)명/.exec(document.querySelector(".room-menu")?.textContent ?? "")?.[1] ?? 0`));
    const map = createRoomMap(Math.min(count, 6));
    for (let slot = 0; slot < Math.min(count, 6); slot++) {
      await walkTo(this, map, spotOf(map, { stocking: slot }));
      if ((await this.facing()) === name) return true;
    }
    throw new Error(`${this.label}: 선반에서 '${name}'을 찾지 못함(참여자 ${count}명)`);
  }
  // 그 양말 앞으로 걸어가 A 버튼을 탭한다. 대화창이 열리지 않으면(더블 탭으로 묶임) 다시 탭한다(최대 3번).
  async examineStocking(name) {
    await this.findStocking(name);
    for (let attempt = 1; ; attempt++) {
      await this.tap(`document.querySelector(".winter-room__examine")`, `A 살펴보기 · ${name}`);
      try {
        return await this.waitFor(`!!document.querySelector("dialog[open]")`, 1500);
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

const browser = launchChrome(CHROME, "card-browsers");

async function main() {
  setClock(PRE);
  const cdp = await Cdp.connect(await browser.debuggerUrl());
  console.log(`브라우저: ${(await cdp.send("Browser.getVersion")).product}, 390×844 터치 두 컨텍스트`);

  async function open(label) {
    const { browserContextId } = await cdp.send("Target.createBrowserContext", { disposeOnDetach: true });
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(cdp, sessionId, label);
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    return page;
  }
  const owner = await open("방장");
  const friend = await open("친구");

  // 1. 입장 화면에서 방 만들기
  await owner.goto(base + "/");
  await owner.waitFor(`document.querySelector("h1")?.textContent === "타닥타닥"`);
  await owner.fill("새 방 만들기", "방에서 쓸 이름", "방장");
  await owner.shot("01-owner-entry.png");
  await owner.tapButton("방 만들기", "main");
  const roomId = await owner.waitFor(`/^\\/rooms\\/([0-9a-f-]{36})$/.exec(location.pathname)?.[1] ?? null`);
  await owner.waitFor(HERO);
  await owner.dismissWelcome();
  await owner.dismissGuide();
  // 입장 코드는 거실 방 메뉴의 "초대하기" 대화창에서 읽는다(#33).
  await owner.tapButton("초대하기", ".room-menu");
  await owner.waitFor(`document.querySelector(".room-panel--invite")?.open`);
  const code = await owner.eval(`document.querySelector(".room-panel--invite .room-code")?.textContent.replace(/\\D/g, "") ?? ""`);
  await owner.tapButton("닫기", ".room-panel--invite");
  await owner.waitFor(`!document.querySelector(".room-panel")`);
  await owner.findStocking("방장의 양말 (나)");
  check("방장: 방 만들기 → 방 화면, 선반의 내 양말(A 살펴보기 · 방장의 양말 (나)), 숫자 8자리 입장 코드", code.length === 8);
  await owner.eval(`scrollTo(0, 0)`);
  await owner.shot("02-owner-living-room.png");

  // 2. 친구가 입장 코드로 들어가기
  await friend.goto(base + "/");
  await friend.fill("입장 코드로 들어가기", "방 입장 코드 (숫자 8자리)", code);
  await friend.fill("입장 코드로 들어가기", "방에서 쓸 이름", "친구");
  await friend.tapButton("들어가기", "main");
  await friend.waitFor(`location.pathname === ${JSON.stringify(`/rooms/${roomId}`)}`);
  await friend.waitFor(HERO);
  await friend.dismissWelcome();
  await friend.dismissGuide();
  await friend.findStocking("친구의 양말 (나)");
  await friend.findStocking("방장의 양말");
  check("친구: 입장 코드로 같은 방, 선반에 내 양말과 방장 양말", true);
  const seenAt = Date.now();
  // 3초 재조회로 방장 거실에도 참여자가 늘면, 선반 앞을 걸어 친구 양말이 걸렸는지 A 버튼 이름으로 확인한다.
  await owner.waitFor(`[...document.querySelectorAll(".room-menu button")].some((b) => b.textContent.trim() === "참여자 2명")`, 5000);
  const seenMs = Date.now() - seenAt;
  await owner.findStocking("친구의 양말");
  check("방장 거실에 친구 양말이 나타남(선반 앞 A 살펴보기 · 친구의 양말)", true, { ms: seenMs });

  // 3. 공개 전: 방장이 친구에게 카드 2장
  for (const [i, body] of BODIES.slice(0, 2).entries()) {
    // 두 카드의 created_at이 달라야 목록에서 전송 순서를 검증할 수 있다.
    if (i === 1) {
      setClock(SECOND_CARD);
      console.log(`서버 시각 → ${SECOND_CARD}`);
    }
    await owner.examineStocking("친구의 양말");
    await owner.waitTitle("카드 쓰기");
    const recipient = await owner.eval(`document.querySelector(".card-composer__recipient strong")?.textContent`);
    await owner.tap(`document.querySelector("dialog[open] textarea")`, "카드 내용");
    await owner.send("Input.insertText", { text: body });
    // 확인 단계 없이 작성 화면에서 보낸다(#37). 보내기 버튼 바로 위에 받는 사람과 여는 시각이 보여야 한다.
    const before = await owner.eval(`(() => { const d = document.querySelector("dialog[open]"); return { written: d.querySelector("textarea")?.value, summary: d.querySelector(".card-composer__summary")?.textContent ?? "", buttons: [...d.querySelectorAll("button")].map((b) => b.textContent.trim()) }; })()`);
    if (i === 0) await owner.shot("03-owner-card-write.png");
    await owner.tapButton("카드 보내기");
    await owner.waitTitle("카드를 보냈어요");
    check(`방장: 친구 양말 → 카드 쓰기 → 받는 사람·여는 시각 보고 바로 보냄 (${i + 1}장째)`,
      recipient === "친구" && before.written === body && before.summary.includes("친구") && before.summary.includes("12월 25일 0시") && !before.buttons.includes("내용 확인"));
    if (i === 1) await owner.shot("04-owner-card-sent.png");
    await owner.tapButton("거실로");
    await owner.waitFor(`!document.querySelector("dialog[open]")`);
  }

  // 4. 공개 전: 친구 양말 잠김. 화면과 응답 모두 카드 수·보낸 사람·본문 없음
  await friend.examineStocking("친구의 양말 (나)");
  await friend.waitTitle("내 양말 · 친구");
  await friend.tapButton("받은 카드 보기");
  await friend.waitTitle("아직 잠겨 있어요");
  const lockedView = await friend.eval(`(() => { const d = document.querySelector("dialog[open]"); return { text: d.textContent, html: document.documentElement.innerHTML }; })()`);
  const lockedApi = await friend.eval(`fetch("/api/rooms/${roomId}/cards").then(async (r) => ({ status: r.status, text: await r.text() }))`);
  const lockedJson = JSON.parse(lockedApi.text);
  check("공개 전 친구 양말: '아직 잠겨 있어요', 대화창에 카드 수·보낸 사람·본문 없음",
    !BODIES.some((b) => lockedView.html.includes(b)) && !lockedView.text.includes("방장") && !/\d+\s*장/.test(lockedView.text));
  // 키를 open·opensAt 둘로 못 박아 카드 수(count 등) 같은 새 필드도 막는다.
  check("공개 전 카드 목록 응답: 200, 키는 open=false·opensAt뿐(카드 배열·카드 수 없음), 본문·보낸 사람 이름 없음",
    lockedApi.status === 200 && lockedJson.open === false && Object.keys(lockedJson).sort().join() === "open,opensAt" && !BODIES.some((b) => lockedApi.text.includes(b)) && !lockedApi.text.includes("방장"),
    { status: lockedApi.status, keys: Object.keys(lockedJson) });
  await friend.shot("05-friend-locked.png");
  await friend.tapButton("거실로");

  // 5. 방장이 세 번째 카드를 써 두고 보내기 직전에 서버 시각을 정각으로
  await owner.examineStocking("친구의 양말");
  await owner.waitTitle("카드 쓰기");
  await owner.tap(`document.querySelector("dialog[open] textarea")`, "카드 내용");
  await owner.send("Input.insertText", { text: BODIES[2] });
  setClock(OPEN);
  console.log(`서버 시각 → ${OPEN}`);
  await owner.tapButton("카드 보내기");
  const closed = await owner.waitFor(`[...document.querySelectorAll("dialog[open] [role=alert]")].map((e) => e.textContent.trim()).find((t) => t.includes("마감")) ?? null`);
  const keptLate = await owner.eval(`document.querySelector("dialog[open] textarea")?.value`);
  const sendDisabled = await owner.eval(`[...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent.trim() === "카드 보내기")?.getAttribute("aria-disabled") ?? null`);
  check("정각 뒤 '카드 보내기' 거절: 마감 문구, 쓴 글 그대로, '카드 보내기' aria-disabled=true",
    closed === "카드 보내기는 12월 25일 0시(한국 시간)에 마감됐어요." && keptLate === BODIES[2] && sendDisabled === "true", { closed, sendDisabled });
  await owner.shot("06-owner-send-closed.png");
  await owner.eval(`document.querySelector("dialog[open]")?.close()`);

  // 6. 공개 뒤: 친구가 받은 카드 2장을 보낸 순서대로 연다
  await friend.waitFor(`!document.querySelector("dialog[open]")`);
  await friend.examineStocking("친구의 양말 (나)");
  await friend.waitTitle("내 양말 · 친구");
  await friend.tapButton("받은 카드 보기");
  await friend.waitTitle("받은 카드 1 / 2");
  const card = () => friend.eval(`(() => { const d = document.querySelector("dialog[open]"); return { from: d.querySelector(".card-inbox__from strong")?.textContent, label: d.querySelector(".card-inbox__card")?.getAttribute("aria-label"), body: d.querySelector(".card-inbox__body")?.textContent ?? null }; })()`);
  const sealed = await card();
  await friend.shot("07-friend-inbox-sealed.png");
  await friend.tapButton("카드 열기");
  await friend.waitFor(`!!document.querySelector("dialog[open] .card-inbox__body")`);
  const first = await card();
  await friend.shot("08-friend-card-1.png");
  await friend.tapButton("다음 카드");
  await friend.waitTitle("받은 카드 2 / 2");
  await friend.tapButton("카드 열기");
  await friend.waitFor(`!!document.querySelector("dialog[open] .card-inbox__body")`);
  const second = await card();
  await friend.shot("09-friend-card-2.png");
  const lateLeaked = await friend.eval(`document.documentElement.innerHTML.includes(${JSON.stringify(BODIES[2])})`);
  check("공개 뒤 친구: '받은 카드 1 / 2'는 열기 전 본문 없이 '방장의 카드'",
    sealed.label === "방장의 카드" && sealed.from === "방장" && sealed.body === null);
  check("공개 뒤 친구: 보낸 순서대로 1장·2장 본문, 보낸 사람 '방장', 마감 뒤 카드는 없음",
    first.body === BODIES[0] && second.body === BODIES[1] && second.from === "방장" && !lateLeaked);
  await friend.tapButton("거실로");

  // 7. 보낸 사람(방장) 양말: 받은 카드 없음
  await owner.waitFor(`!document.querySelector("dialog[open]")`);
  await owner.examineStocking("방장의 양말 (나)");
  await owner.waitTitle("내 양말 · 방장");
  await owner.tapButton("받은 카드 보기");
  await owner.waitTitle("받은 카드가 없어요");
  const ownerView = await owner.eval(`document.documentElement.innerHTML`);
  check("공개 뒤 방장 양말: '받은 카드가 없어요', 친구에게 보낸 본문이 보이지 않음", !BODIES.some((b) => ownerView.includes(b)));
  await owner.shot("10-owner-inbox-empty.png");
}

const ok = await runWithChrome(browser, main);
if (!ok || checks.some((c) => !c.ok)) process.exit(1);
console.log("카드 자정 두 브라우저 여정 모두 통과");
