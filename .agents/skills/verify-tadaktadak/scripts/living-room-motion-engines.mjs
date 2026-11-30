#!/usr/bin/env node
// 거실 벽난로 불빛·창밖 눈의 움직임(#59)을 Chromium·WebKit(Playwright)에서 320×568·390×844로 판정한다.
//   PLAYWRIGHT_CORE=<playwright-core 설치 디렉터리> node .agents/skills/verify-tadaktadak/scripts/living-room-motion-engines.mjs <base-url> <캡처-디렉터리>
// playwright-core는 저장소 의존성이 아니다. 임시 디렉터리에 설치하고 그 경로를 준다(features/living-room-motion.md).
// 엔진·크기마다 입장 화면 폼으로 새 방을 만들고(방장 터치) 친구가 입장 코드로 들어온다(키보드). 한 서버에서 방 4개·입장 4번을 쓴다.
// 판정: 모든 줄이 ok면 종료 코드 0. 입장 코드는 출력하지 않는다. 캡처는 거실 화면만 찍고 코드가 보이는 대화창은 찍지 않는다.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { inflateSync } from "node:zlib";

if (!process.env.PLAYWRIGHT_CORE) {
  console.error("PLAYWRIGHT_CORE에 playwright-core를 설치한 디렉터리(node_modules/playwright-core)를 지정하세요.");
  process.exit(2);
}
const { chromium, webkit } = await import(pathToFileURL(join(process.env.PLAYWRIGHT_CORE, "index.mjs")).href);
const [base, shots] = process.argv.slice(2);
if (!base || !shots) {
  console.error("사용법: PLAYWRIGHT_CORE=<dir> node .agents/skills/verify-tadaktadak/scripts/living-room-motion-engines.mjs <base-url> <캡처-디렉터리>");
  process.exit(2);
}
mkdirSync(shots, { recursive: true });
const results = [];
const check = (label, ok, detail) => {
  results.push(Boolean(ok));
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
};

// PNG(8비트 RGB/RGBA, 비인터레이스) 디코더. 캡처 두 장의 픽셀 차이를 거실 그림 격자(128×144)로 옮겨 본다.
function decodePng(buf) {
  let o = 8, w, h, type;
  const idat = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o);
    const t = buf.toString("ascii", o + 4, o + 8);
    const d = buf.subarray(o + 8, o + 8 + len);
    if (t === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); type = d[9]; }
    if (t === "IDAT") idat.push(d);
    o += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const a = raw[y * (stride + 1) + 1 + x];
      const L = x >= bpp ? px[y * stride + x - bpp] : 0;
      const U = y > 0 ? px[(y - 1) * stride + x] : 0;
      const UL = y > 0 && x >= bpp ? px[(y - 1) * stride + x - bpp] : 0;
      let v = a;
      if (f === 1) v = a + L;
      else if (f === 2) v = a + U;
      else if (f === 3) v = a + ((L + U) >> 1);
      else if (f === 4) { const p = L + U - UL, pa = Math.abs(p - L), pb = Math.abs(p - U), pc = Math.abs(p - UL); v = a + (pa <= pb && pa <= pc ? L : pb <= pc ? U : UL); }
      px[y * stride + x] = v & 255;
    }
  }
  return { w, h, at: (x, y) => { const i = y * stride + x * bpp; return px[i] * 65536 + px[i + 1] * 256 + px[i + 2]; } };
}

// 두 캡처가 다른 칸을 그림 격자 좌표로 모은다.
function changedCells(a, b) {
  const A = decodePng(a), B = decodePng(b);
  const cells = new Set();
  if (A.w !== B.w || A.h !== B.h) return { sizeMismatch: true, cells: [] };
  for (let y = 0; y < A.h; y++) for (let x = 0; x < A.w; x++) {
    if (A.at(x, y) !== B.at(x, y)) cells.add(`${Math.floor((x * 128) / A.w)},${Math.floor((y * 144) / A.h)}`);
  }
  return { cells: [...cells].map((c) => c.split(",").map(Number)) };
}
// 움직임이 허락된 곳: 창 유리(커튼·창틀 안쪽)와 벽난로 화구. 캡처 반올림으로 1칸 여유를 둔다.
const WINDOW = { x0: 16, x1: 54, y0: 20, y1: 52 };
const FIRE = { x0: 32, x1: 46, y0: 85, y1: 97 };
const inside = ([x, y], r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;

const focused = (page) => page.evaluate(() => {
  const e = document.activeElement;
  if (!e || e === document.body) return "BODY";
  return e.tagName + ":" + (e.getAttribute("aria-label") || e.textContent.trim());
});
const motionButton = (page) => page.locator(".winter-room__motion");
const animations = (page) => page.evaluate(() => [...document.querySelectorAll(".room-ambience *")].flatMap((e) => e.getAnimations()).map((a) => a.playState));
const sceneShot = (page, path) => page.locator(".winter-room__scene").screenshot({ path, animations: "allow", caret: "initial" });

// 거실 물건·양말·이름표가 오버레이에 가리지 않는지: 각 누르는 영역의 가운데와 이름표 가운데를 elementFromPoint로 짚는다.
const HIT_TEST = `(() => {
  const targets = [...document.querySelectorAll(".winter-room__object, .winter-room__stocking")];
  const out = [];
  for (const t of targets) {
    const name = t.getAttribute("aria-label") || t.textContent.trim();
    for (const part of [t, t.querySelector(".winter-room__object-label, .winter-room__stocking-name")]) {
      if (!part) continue;
      const r = part.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      out.push({ name, part: part === t ? "area" : "label", ok: Boolean(hit && t.contains(hit)), hit: hit ? hit.tagName + "." + hit.getAttribute("class") : null });
    }
  }
  return out;
})()`;

const LAYOUT = `(() => {
  const box = (e) => e.getBoundingClientRect();
  const scene = box(document.querySelector(".winter-room__scene"));
  const svg = box(document.querySelector(".room-ambience"));
  const img = box(document.querySelector(".winter-room__scene > img"));
  const btn = box(document.querySelector(".winter-room__motion"));
  const hint = box(document.querySelector(".winter-room__hint"));
  const svgEl = document.querySelector(".room-ambience");
  const style = getComputedStyle(svgEl);
  const meets = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  return {
    overlayMatchesImage: ["left", "top", "width", "height"].every((k) => Math.abs(svg[k] - img[k]) < 0.6),
    overlayInert: style.pointerEvents === "none" && svgEl.getAttribute("aria-hidden") === "true" && svgEl.getAttribute("focusable") === "false",
    buttonSize: [Math.round(btn.width), Math.round(btn.height)],
    buttonBig: btn.width >= 44 && btn.height >= 44,
    buttonOutsideScene: !meets(btn, scene),
    buttonClearOfHint: !meets(btn, hint),
    buttonInPage: btn.left >= 0 && btn.right <= innerWidth,
    hscroll: document.documentElement.scrollWidth > innerWidth,
    sceneTop: Math.round(scene.top), sceneBottom: Math.round(scene.bottom), buttonBottom: Math.round(btn.bottom), viewport: innerHeight,
  };
})()`;

// 오버레이 DOM이 그대로인지(반복 렌더링 없음): 변경 기록.
const WATCH = `(() => { window.__ambienceMutations = 0; new MutationObserver((m) => { window.__ambienceMutations += m.length; }).observe(document.querySelector(".room-ambience"), { subtree: true, childList: true, attributes: true, characterData: true }); })()`;

async function newPage(browser, engineName, w, h, touch, extra = {}) {
  const opts = { viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: touch, ...extra };
  if (engineName === "chromium") opts.isMobile = touch;
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const requests = [];
  page.on("request", (r) => requests.push({ at: Date.now(), method: r.method(), path: new URL(r.url()).pathname }));
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  return { ctx, page, requests, errors };
}

async function createRoom(page, name) {
  await page.goto(base + "/");
  await page.locator("section", { has: page.locator("h2", { hasText: /^새 방 만들기$/ }) }).getByLabel("방에서 쓸 이름").fill(name);
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/rooms\//);
  await page.getByRole("button", { name: `${name}의 양말 (나)` }).waitFor();
}

async function joinRoom(page, code, name, roomUrl) {
  await page.goto(base + "/");
  const join = page.locator("section", { has: page.locator("h2", { hasText: /^입장 코드로 들어가기$/ }) });
  await join.getByLabel("방 입장 코드 (숫자 8자리)").fill(code);
  await join.getByLabel("방에서 쓸 이름").fill(name);
  await page.keyboard.press("Enter");
  await page.waitForURL(roomUrl);
  await page.getByRole("button", { name: `${name}의 양말 (나)` }).waitFor();
}

// 움직임 여부: 1.3초 간격 두 캡처(눈은 0.22~0.3초, 불은 0.6초마다 바뀐다). 멈춤이면 2초 간격도 같아야 한다.
async function sample(page, path, gap) {
  await page.evaluate(() => document.activeElement?.blur());
  const a = await sceneShot(page, path);
  await page.waitForTimeout(gap);
  const b = await sceneShot(page);
  return changedCells(a, b);
}

async function run(engineName, engine) {
  const browser = await engine.launch(engineName === "chromium" && process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  console.log(`\n=== ${engineName} ${browser.version()} ===`);
  for (const [w, h] of [[390, 844], [320, 568]]) {
    const tag = `${engineName} ${w}x${h}`;
    const shot = (name) => join(shots, `${engineName}-${w}x${h}-${name}.png`);
    const owner = await newPage(browser, engineName, w, h, true);
    await createRoom(owner.page, "방장");
    const roomUrl = owner.page.url();
    await owner.page.locator(".room-menu button", { hasText: "초대하기" }).tap();
    const code = (await owner.page.locator(".room-panel--invite .room-code").textContent()).replace(/\D/g, "");
    await owner.page.locator(".room-panel--invite[open] button", { hasText: /^닫기$/ }).tap();
    const friend = await newPage(browser, engineName, w, h, false);
    await joinRoom(friend.page, code, "친구", roomUrl);
    await owner.page.getByRole("button", { name: "친구의 양말" }).waitFor({ timeout: 8000 });
    const page = owner.page;
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: shot("01-room") });

    // 1. 장면 위치와 배치.
    const layout = await page.evaluate(LAYOUT);
    check(`${tag}: 오버레이가 거실 그림과 같은 자리·크기이고 누르기·초점·낭독을 받지 않음`, layout.overlayMatchesImage && layout.overlayInert, layout);
    check(`${tag}: 움직임 버튼 44px 이상, 거실 그림·안내 문구와 겹치지 않고 가로 넘침 없음`, layout.buttonBig && layout.buttonOutsideScene && layout.buttonClearOfHint && layout.buttonInPage && !layout.hscroll, layout);

    // 2. 움직이는 곳은 창 유리와 벽난로 화구뿐이고, 5초가 지나도 계속 움직인다.
    const label0 = (await motionButton(page).textContent()).trim();
    const states0 = await animations(page);
    const moving = await sample(page, shot("02-running"), 1300);
    const outside = moving.cells.filter((c) => !inside(c, WINDOW) && !inside(c, FIRE));
    check(`${tag}: 처음엔 움직임 버튼 '움직임 멈추기', 애니메이션 ${states0.length}개 모두 running`, label0 === "움직임 멈추기" && states0.length > 0 && states0.every((s) => s === "running"), { label0, states0 });
    check(`${tag}: 1.3초 사이 화면이 바뀌고 바뀐 칸은 창 유리·벽난로 안뿐`, moving.cells.length > 0 && outside.length === 0,
      { changed: moving.cells.length, window: moving.cells.filter((c) => inside(c, WINDOW)).length, fire: moving.cells.filter((c) => inside(c, FIRE)).length, outside: outside.slice(0, 8) });
    await page.waitForTimeout(4000);
    const later = await sample(page, shot("03-running-after-6s"), 1300);
    check(`${tag}: 6초 넘게 지나도 계속 움직임(5초 넘는 자동 움직임 → 정지 버튼 필요)`, later.cells.length > 0 && later.cells.every((c) => inside(c, WINDOW) || inside(c, FIRE)), { changed: later.cells.length });

    // 3. 오버레이가 물건·양말·이름표를 가리지 않는다.
    const hits = await page.evaluate(HIT_TEST);
    check(`${tag}: 창문·트리·벽난로·선물·양말의 누르는 영역과 이름표 가운데가 오버레이가 아닌 그 버튼`, hits.length >= 12 && hits.every((x) => x.ok), hits.filter((x) => !x.ok));

    // 4. 터치(방장): 창문·벽난로·트리·선물·내 양말을 탭하면 대화창이 열리고 닫힌다(움직이는 중).
    await page.evaluate(WATCH);
    const reqStart = owner.requests.length;
    const tapped = {};
    for (const name of ["창문", "벽난로", "트리", "선물", "방장의 양말 (나)"]) {
      await page.getByRole("button", { name, exact: true }).tap();
      const dialog = page.locator(".winter-room__dialog[open]");
      await dialog.waitFor({ timeout: 3000 }).catch(() => {});
      tapped[name] = (await dialog.count()) === 1 ? (await dialog.locator("h2").textContent()).trim() : null;
      if (tapped[name]) await page.locator(".winter-room__dialog[open] button", { hasText: /^닫기$/ }).tap();
      await page.locator(".winter-room__dialog[open]").waitFor({ state: "detached" });
    }
    check(`${tag}: 터치로 창문·벽난로·트리·선물·내 양말 대화창 열고 닫기`, Object.values(tapped).every(Boolean), tapped);

    // 5. 터치로 멈춤 → 실제 정지, 다시 켜기 → 재개. 버튼은 요청을 보내지 않는다.
    const beforeToggle = owner.requests.length;
    await motionButton(page).tap();
    const pausedLabel = (await motionButton(page).textContent()).trim();
    const pausedStates = await animations(page);
    const still = await sample(page, shot("04-paused"), 2000);
    check(`${tag}: 터치로 '움직임 멈추기' → 버튼 '움직임 다시 켜기', 애니메이션 paused, 2초 동안 화면 그대로`, pausedLabel === "움직임 다시 켜기" && pausedStates.every((s) => s === "paused") && still.cells.length === 0, { pausedLabel, pausedStates: [...new Set(pausedStates)], changed: still.cells.length });
    await page.waitForTimeout(500);
    const togglesRequests = owner.requests.slice(beforeToggle).filter((r) => r.path.startsWith("/api/") && r.method !== "GET");
    check(`${tag}: 멈춤 버튼은 쓰기 요청을 보내지 않음`, togglesRequests.length === 0, togglesRequests);

    // 6. 새로고침해도 멈춤 선택이 남는다.
    await page.reload();
    await page.getByRole("button", { name: "방장의 양말 (나)" }).waitFor();
    const reloadLabel = (await motionButton(page).textContent()).trim();
    const reloadStill = await sample(page, shot("05-paused-after-reload"), 2000);
    check(`${tag}: 새로고침 뒤에도 '움직임 다시 켜기'이고 화면이 멈춰 있음`, reloadLabel === "움직임 다시 켜기" && reloadStill.cells.length === 0 && (await animations(page)).every((s) => s === "paused"), { reloadLabel, changed: reloadStill.cells.length });
    await motionButton(page).tap();
    const resumed = await sample(page, shot("06-resumed"), 1300);
    check(`${tag}: 터치로 '움직임 다시 켜기' → '움직임 멈추기', 다시 움직임`, (await motionButton(page).textContent()).trim() === "움직임 멈추기" && resumed.cells.length > 0 && (await animations(page)).every((s) => s === "running"), { changed: resumed.cells.length });

    // 7. 거실이 다시 읽혀도(3초마다) 오버레이 DOM은 바뀌지 않고, 움직임 때문에 새 요청이 생기지 않는다.
    await page.evaluate(WATCH);
    const idleStart = owner.requests.length;
    await page.waitForTimeout(7000);
    const idle = owner.requests.slice(idleStart);
    const mutations = await page.evaluate(() => window.__ambienceMutations);
    check(`${tag}: 움직이는 7초 동안 오버레이 DOM 변경 0, 요청은 기존 거실 다시 읽기(GET /api)뿐`, mutations === 0 && idle.every((r) => r.method === "GET" && r.path.startsWith("/api/rooms/")), { mutations, requests: [...new Set(idle.map((r) => `${r.method} ${r.path.replace(/[0-9a-f-]{36}/g, ":id")}`))], count: idle.length });
    check(`${tag}: 방장 페이지 오류 없음`, owner.errors.length === 0, owner.errors);
    void reqStart;

    // 8. 키보드(친구): Tab으로 거실 물건·양말·움직임 버튼에 차례로 닿고, 초점 표시가 가려지지 않으며, Enter/Space로 멈추고 켠다.
    const fp = friend.page;
    await fp.evaluate(() => { scrollTo(0, 0); document.activeElement?.blur(); });
    const order = [];
    const covered = [];
    for (let i = 0; i < 30; i++) {
      await fp.keyboard.press("Tab");
      const name = await focused(fp);
      order.push(name);
      const visible = await fp.evaluate(() => {
        const e = document.activeElement;
        if (!e?.closest(".winter-room__scene, .winter-room__footer")) return true;
        const r = e.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return Boolean(hit && e.contains(hit)) && getComputedStyle(e).outlineStyle !== "none";
      });
      if (!visible) covered.push(name);
      if (name.includes("움직임")) break;
    }
    const wanted = ["BUTTON:창문", "BUTTON:트리", "BUTTON:방장의 양말", "BUTTON:친구의 양말 (나)", "BUTTON:벽난로", "BUTTON:선물", "BUTTON:움직임 멈추기"];
    check(`${tag}: 키보드 Tab으로 창문·트리·양말·벽난로·선물·움직임 버튼에 닿고 초점 표시가 가려지지 않음`, wanted.every((n) => order.includes(n)) && covered.length === 0 && !order.some((n) => n.startsWith("svg")), { order: order.slice(-9), covered });
    await fp.keyboard.press("Enter");
    const kbPaused = { label: (await motionButton(fp).textContent()).trim(), focus: await focused(fp), states: [...new Set(await animations(fp))] };
    const kbStill = await sample(fp, shot("07-keyboard-paused"), 2000);
    await motionButton(fp).focus();
    await fp.keyboard.press("Space");
    const kbResumed = { label: (await motionButton(fp).textContent()).trim(), focus: await focused(fp), states: [...new Set(await animations(fp))] };
    check(`${tag}: 키보드 Enter로 멈춤(초점 유지, 화면 정지), Space로 다시 켬`, kbPaused.label === "움직임 다시 켜기" && kbPaused.focus === "BUTTON:움직임 다시 켜기" && kbPaused.states.join() === "paused" && kbStill.cells.length === 0 && kbResumed.label === "움직임 멈추기" && kbResumed.states.join() === "running", { kbPaused, kbResumed, changed: kbStill.cells.length });
    for (const name of ["창문", "벽난로"]) {
      await fp.getByRole("button", { name, exact: true }).focus();
      await fp.keyboard.press("Enter");
      await fp.locator(".winter-room__dialog[open]").waitFor();
      await fp.keyboard.press("Escape");
      await fp.locator(".winter-room__dialog[open]").waitFor({ state: "detached" });
      check(`${tag}: 키보드로 '${name}' 대화창을 열고 Esc로 닫으면 '${name}'로 초점 복귀`, (await focused(fp)) === `BUTTON:${name}`, await focused(fp));
    }

    // 9. 저장소가 막힌 브라우저: 버튼은 이번 화면에서 동작한다.
    const blocked = await newPage(browser, engineName, w, h, true);
    await blocked.ctx.addInitScript(() => {
      const deny = () => { throw new DOMException("blocked", "SecurityError"); };
      Object.defineProperty(window, "localStorage", { configurable: true, get: deny });
    });
    await blocked.ctx.addCookies(await friend.ctx.cookies());
    await blocked.page.goto(roomUrl);
    await blocked.page.getByRole("button", { name: "친구의 양말 (나)" }).waitFor();
    await motionButton(blocked.page).tap();
    const blockedStill = await sample(blocked.page, shot("08-storage-blocked-paused"), 2000);
    const blockedLabel = (await motionButton(blocked.page).textContent()).trim();
    await motionButton(blocked.page).tap();
    const blockedMoving = await sample(blocked.page, shot("09-storage-blocked-resumed"), 1300);
    check(`${tag}: localStorage가 막혀도 멈춤·다시 켜기가 화면에서 동작하고 오류 없음`, blockedLabel === "움직임 다시 켜기" && blockedStill.cells.length === 0 && blockedMoving.cells.length > 0 && blocked.errors.length === 0, { blockedLabel, still: blockedStill.cells.length, moving: blockedMoving.cells.length, errors: blocked.errors });

    // 10. 동작 줄이기: 처음부터 정지, 버튼은 꺼진 상태로 비활성. 실행 중 설정이 바뀌어도 따라간다.
    const reduced = await newPage(browser, engineName, w, h, true, { reducedMotion: "reduce" });
    await reduced.ctx.addCookies(await friend.ctx.cookies());
    await reduced.page.goto(roomUrl);
    await reduced.page.getByRole("button", { name: "친구의 양말 (나)" }).waitFor();
    const rb = motionButton(reduced.page);
    const reducedState = { label: (await rb.textContent()).trim(), disabled: await rb.isDisabled(), states: [...new Set(await animations(reduced.page))] };
    const reducedStill = await sample(reduced.page, shot("10-reduced-motion"), 2500);
    check(`${tag}: 동작 줄이기에서 버튼 '움직임 꺼짐(기기 설정)' 비활성, 애니메이션 paused, 2.5초 동안 화면 그대로`, reducedState.label === "움직임 꺼짐(기기 설정)" && reducedState.disabled && reducedState.states.join() === "paused" && reducedStill.cells.length === 0, { ...reducedState, changed: reducedStill.cells.length });
    await reduced.page.emulateMedia({ reducedMotion: "no-preference" });
    await reduced.page.waitForTimeout(200);
    const liveOn = { label: (await rb.textContent()).trim(), states: [...new Set(await animations(reduced.page))], moving: (await sample(reduced.page, undefined, 1300)).cells.length };
    await reduced.page.emulateMedia({ reducedMotion: "reduce" });
    await reduced.page.waitForTimeout(200);
    const liveOff = { label: (await rb.textContent()).trim(), states: [...new Set(await animations(reduced.page))], moving: (await sample(reduced.page, undefined, 2000)).cells.length };
    check(`${tag}: 화면을 연 채 기기 설정을 끄면 움직이고 다시 켜면 즉시 멈춤(버튼과 화면 일치)`, liveOn.label === "움직임 멈추기" && liveOn.moving > 0 && liveOff.label === "움직임 꺼짐(기기 설정)" && liveOff.states.join() === "paused" && liveOff.moving === 0, { liveOn, liveOff });
    await reduced.page.screenshot({ path: shot("11-reduced-motion-room") });

    for (const p of [owner, friend, blocked, reduced]) await p.ctx.close();
  }
  await browser.close();
}

await run("chromium", chromium);
await run("webkit", webkit);
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} ok, ${failed} FAIL`);
process.exit(failed ? 1 : 0);
