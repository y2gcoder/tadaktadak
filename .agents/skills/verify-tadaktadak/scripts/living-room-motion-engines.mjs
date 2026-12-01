#!/usr/bin/env node
// 거실 벽난로 불빛·창밖 눈의 움직임(#59)을 Chromium·WebKit(Playwright)에서 320×568·390×844로 판정한다.
//   PLAYWRIGHT_CORE=<playwright-core 설치 디렉터리> node .agents/skills/verify-tadaktadak/scripts/living-room-motion-engines.mjs <base-url> <캡처-디렉터리>
// playwright-core는 저장소 의존성이 아니다. 임시 디렉터리에 설치하고 그 경로를 준다(features/living-room-motion.md).
// 엔진·크기마다 입장 화면 폼으로 새 방을 만들고(방장 터치) 친구가 입장 코드로 들어온다(키보드). 한 서버에서 방 4개·입장 4번을 쓴다.
// 판정: 모든 줄이 ok면 종료 코드 0. 입장 코드는 출력하지 않는다. 캡처는 거실 화면만 찍고 코드가 보이는 대화창은 찍지 않는다.
// 움직임은 레이어(눈 두 겹·왼쪽/오른쪽 불꽃 끝·불티 둘)마다 getAnimations()와 캡처 픽셀로 따로 판정한다. 한 레이어만 멈춰도 실패한다.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { dismissWelcome } from "./dismiss-welcome.mjs";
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
// 일부만 다시 돌릴 때: MOTION_ENGINES=webkit MOTION_SIZES=320x568 (기본은 두 엔진·두 크기 전부).
const ENGINES = (process.env.MOTION_ENGINES ?? "chromium,webkit").split(",");
const SIZES = (process.env.MOTION_SIZES ?? "390x844,320x568").split(",").map((s) => s.split("x").map(Number));
const results = [];
const check = (label, ok, detail) => {
  results.push(Boolean(ok));
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
};

// PNG(8비트 RGB/RGBA, 비인터레이스) 디코더. 원본 그림과 캡처를 그림 격자(128×144) 칸 단위로 비교한다.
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
  return { w, h, data: px, at: (x, y) => { const i = y * stride + x * bpp; return px[i] * 65536 + px[i + 1] * 256 + px[i + 2]; } };
}


// 원본 거실 그림. 오버레이의 창 유리 마스크·불꽃 칸을 이 그림과 맞춰 보고, 캡처의 각 칸이 원래 색인지 본다.
const ART = decodePng(readFileSync(new URL("../../../../src/features/living-room/assets/winter-room.png", import.meta.url)));
const GLASS_COLORS = new Set(["273b61", "b7c8cb", "ead8b7", "355474", "96b2bc", "536e86", "2e4e62", "345564", "7894a6", "bccace"].map((h) => parseInt(h, 16)));
const FIREBOX_COLORS = new Set(["261c27", "cf5939", "f29249", "ffd47d", "ffeab1", "f4af5f", "e28a53"].map((h) => parseInt(h, 16)));
const EMPTY_FIREBOX = 0x261c27;
const key = (x, y) => `${x},${y}`;
const near = (a, b) => [16, 8, 0].every((s) => Math.abs(((a >> s) & 255) - ((b >> s) & 255)) <= 6);
// 캡처의 한 칸: 칸 가운데 픽셀(경계 반올림을 피한다). 그림 상자가 소수 좌표에 있으면 요소 캡처는 정수 경계로 넓어지므로
// 캡처 원점과 그림 원점의 차이(ox, oy)와 그림 크기(sx, sy: 기기 픽셀/칸)로 옮긴다.
const cell = (img, x, y) => img.at(Math.floor(img.ox + (x + 0.5) * img.sx), Math.floor(img.oy + (y + 0.5) * img.sy));
const DPR = 2;
const cellsOf = (rects) => rects.flatMap((r) => Array.from({ length: r.w * r.h }, (_, i) => [r.x + (i % r.w), r.y + Math.floor(i / r.w)]));

const OVERLAY = `(() => {
  const svg = document.querySelector(".room-ambience");
  const rects = (sel) => [...svg.querySelectorAll(sel)].map((r) => ({ x: +r.getAttribute("x"), y: +r.getAttribute("y"), w: +r.getAttribute("width"), h: +r.getAttribute("height"), fill: r.getAttribute("fill") }));
  return { glass: rects("clipPath rect"), left: rects(".room-ambience__flame--left rect"), right: rects(".room-ambience__flame--right rect"),
    sparks: rects(".room-ambience__spark"), slow: rects(".room-ambience__snow--slow rect"), fast: rects(".room-ambience__snow--fast rect") };
})()`;

// 레이어별 애니메이션: 개수·상태·지속 시간·반복.
const LAYERS = `(() => {
  const els = [["눈(느림)", document.querySelector(".room-ambience__snow--slow")], ["눈(빠름)", document.querySelector(".room-ambience__snow--fast")],
    ["왼쪽 불꽃", document.querySelector(".room-ambience__flame--left")], ["오른쪽 불꽃", document.querySelector(".room-ambience__flame--right")],
    ...[...document.querySelectorAll(".room-ambience__spark")].map((e, i) => ["불티 " + (i + 1), e])];
  return els.map(([name, e]) => { const a = e.getAnimations(); const t = a[0]?.effect.getComputedTiming(); return { name, count: a.length, state: a[0]?.playState ?? null, duration: t?.duration ?? 0, iterations: t?.iterations ?? 0 }; });
})()`;
const layersAre = (layers, state) => layers.length === 6 && layers.every((l) => l.count === 1 && l.state === state && l.duration > 0 && l.iterations === Infinity);
const layerSummary = (layers) => layers.map((l) => `${l.name}:${l.count}/${l.state}/${l.duration}`);

// 오버레이 기하를 원본 그림과 맞춘다: 마스크는 창 영역의 유리 색 칸과 정확히 같고, 불꽃·불티는 화구 안이며, 색은 그림 팔레트에 있다.
function checkGeometry(geom) {
  const mask = new Set(cellsOf(geom.glass).map(([x, y]) => key(x, y)));
  const wrong = [];
  for (let y = 15; y <= 55; y++) for (let x = 5; x <= 65; x++) if (GLASS_COLORS.has(ART.at(x, y)) !== mask.has(key(x, y))) wrong.push(key(x, y));
  const palette = new Set();
  for (let y = 0; y < 144; y++) for (let x = 0; x < 128; x++) palette.add(ART.at(x, y));
  const flame = [...geom.left, ...geom.right];
  const sparkPaths = geom.sparks.flatMap((s) => [0, 1, 2, 3].map((d) => [s.x, s.y - d]));
  return {
    mask, wrong,
    flameInFirebox: flame.every((c) => FIREBOX_COLORS.has(ART.at(c.x, c.y))),
    sparkOverEmpty: sparkPaths.every(([x, y]) => ART.at(x, y) === EMPTY_FIREBOX),
    paletteOk: [...flame, ...geom.sparks].every((c) => palette.has(parseInt(c.fill.slice(1), 16))),
    allowed: new Set([...mask, ...flame.map((c) => key(c.x, c.y)), ...sparkPaths.map(([x, y]) => key(x, y))]),
    sparkPaths,
  };
}

// 연속 캡처를 칸 단위로 분석한다. 크기가 다른 캡처가 섞이면 실패로 본다.
function analyze(frames, geom, allowed) {
  const sizes = new Set(frames.map((f) => `${f.w}x${f.h}`));
  const color = (f, c) => cell(f, c.x, c.y);
  const per = frames.map((f) => ({
    left: geom.left.every((c) => near(color(f, c), parseInt(c.fill.slice(1), 16))),
    right: geom.right.every((c) => near(color(f, c), parseInt(c.fill.slice(1), 16))),
    base: [...geom.left, ...geom.right].every((c) => near(color(f, c), ART.at(c.x, c.y))),
    sparks: geom.sparks.map((s) => [0, 1, 2, 3].some((d) => !near(cell(f, s.x, s.y - d), ART.at(s.x, s.y - d)))),
  }));
  const slowCols = new Set(geom.slow.map((r) => r.x)), fastCols = new Set(geom.fast.map((r) => r.x));
  let slowMoved = false, fastMoved = false, pixelsChanged = false;
  const outside = new Set();
  for (let i = 1; i < frames.length && sizes.size === 1; i++) {
    const a = frames[i - 1], b = frames[i];
    if (!a.data.equals(b.data)) pixelsChanged = true;
    for (let y = 0; y < 144; y++) for (let x = 0; x < 128; x++) {
      if (near(cell(a, x, y), cell(b, x, y))) continue;
      if (!allowed.has(key(x, y))) outside.add(key(x, y));
      if (y <= 52 && slowCols.has(x)) slowMoved = true;
      if (y <= 52 && fastCols.has(x)) fastMoved = true;
    }
  }
  return {
    sameSize: sizes.size === 1, sizes: [...sizes],
    frames: per.map((p) => (p.left ? "L" : p.right ? "R" : p.base ? "0" : "?") + p.sparks.map((v) => (v ? "*" : ".")).join("")).join(" "),
    leftSeen: per.some((p) => p.left), rightSeen: per.some((p) => p.right), baseSeen: per.some((p) => p.base),
    // 불티는 하나씩: 각각 나타난 장면과 사라진 장면이 있어야 한다.
    sparkSeen: geom.sparks.every((_, i) => per.some((p) => p.sparks[i])), sparkGone: geom.sparks.every((_, i) => per.some((p) => !p.sparks[i])),
    slowMoved, fastMoved, pixelsChanged, outside: [...outside].slice(0, 8), outsideCount: outside.size,
  };
}
const allMoving = (r) => r.sameSize && r.leftSeen && r.rightSeen && r.baseSeen && r.sparkSeen && r.sparkGone && r.slowMoved && r.fastMoved && r.outsideCount === 0;
const allStill = (r) => r.sameSize && !r.pixelsChanged;

const focused = (page) => page.evaluate(() => {
  const e = document.activeElement;
  if (!e || e === document.body) return "BODY";
  return e.tagName + ":" + (e.getAttribute("aria-label") || e.querySelector(".winter-room__object-label")?.textContent.trim() || e.textContent.trim());
});
const motionButton = (page) => page.locator(".winter-room__motion");

// 움직임 캡처: 초점을 빼고 거실 그림(img 상자. 그 위에 그려진 오버레이·이름표 포함)만 gap 간격으로 찍는다. 장면 div는 그림보다 몇 픽셀 커서 칸이 어긋난다.
// 간격은 가장 짧은 장면(불꽃 0.6초)보다 짧게 두고, 최소 n장을 찍되 minMs가 지날 때까지 계속 찍는다.
async function capture(page, n, gap, path, minMs = 0) {
  await page.evaluate(() => document.activeElement?.blur());
  const img = page.locator(".winter-room__scene > img");
  const r = await img.evaluate((e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
  const place = { ox: (r.x - Math.floor(r.x)) * DPR, oy: (r.y - Math.floor(r.y)) * DPR, sx: (r.w * DPR) / 128, sy: (r.h * DPR) / 144 };
  const frames = [];
  const start = Date.now();
  for (let i = 0; i < n || Date.now() - start < minMs; i++) {
    if (i > 0) await page.waitForTimeout(gap);
    const buf = await img.screenshot({ animations: "allow", caret: "initial", ...(i === 0 && path ? { path } : {}) });
    frames.push({ ...decodePng(buf), ...place });
  }
  return { frames, ms: Date.now() - start };
}

// 모든 레이어가 한 주기 전부를 보일 때까지의 시간: 레이어마다 남은 시작 지연 + 한 주기. 새로고침 뒤 시각 0에서 재개하면
// 두 번째 불티는 지연 1.4초 + 주기 2.8초가 지나야 한 주기(나타남·사라짐)를 다 보인다. 고정 장수로 찍으면 이걸 놓친다.
const CYCLE_MS = `(() => Math.max(0, ...[...document.querySelectorAll(".room-ambience *")].flatMap((e) => e.getAnimations()).map((a) => {
  const delay = a.effect.getTiming().delay, now = Number(a.currentTime ?? 0), duration = a.effect.getComputedTiming().duration;
  return Math.max(0, delay - now) + duration;
})))()`;
async function moving(page, geo, path) {
  const cycle = await page.evaluate(CYCLE_MS);
  const { frames, ms } = await capture(page, 10, 230, path, cycle + 300);
  return { ...analyze(frames, geo.geom, geo.allowed), observedMs: ms, cycleMs: Math.round(cycle), count: frames.length };
}
const still = (page, geo, path) => capture(page, 5, 500, path).then(({ frames }) => analyze(frames, geo.geom, geo.allowed));

// 거실 물건·양말·이름표가 오버레이에 가리지 않는지: 각 누르는 영역의 가운데와 이름표 가운데를 elementFromPoint로 짚는다.
const HIT_TEST = `(() => {
  const targets = [...document.querySelectorAll(".winter-room__object, .photo-frame, .winter-room__stocking")];
  const out = [];
  for (const t of targets) {
    const name = t.getAttribute("aria-label") || t.querySelector(".winter-room__object-label")?.textContent.trim() || t.textContent.trim();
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
    buttonInFirstView: btn.bottom <= innerHeight,
    hscroll: document.documentElement.scrollWidth > innerWidth,
    sceneTop: Math.round(scene.top), sceneBottom: Math.round(scene.bottom), buttonBottom: Math.round(btn.bottom), viewport: innerHeight,
  };
})()`;

// 오버레이 DOM이 그대로인지(반복 렌더링 없음): 변경 기록.
const WATCH = `(() => { window.__ambienceMutations = 0; new MutationObserver((m) => { window.__ambienceMutations += m.length; }).observe(document.querySelector(".room-ambience"), { subtree: true, childList: true, attributes: true, characterData: true }); })()`;
// 거실을 보는 동안 허락된 요청: 기존 거실 다시 읽기 세 가지(GET)뿐.
const ALLOWED_IDLE = new Set(["GET /api/rooms/:id", "GET /api/rooms/:id/gifts", "GET /api/rooms/:id/decorations"]);
const route = (r) => `${r.method} ${r.path.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ":id")}`;

async function newPage(browser, engineName, w, h, touch, extra = {}) {
  const opts = { viewport: { width: w, height: h }, deviceScaleFactor: DPR, hasTouch: touch, ...extra };
  if (engineName === "chromium") opts.isMobile = touch;
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const requests = [];
  page.on("request", (r) => requests.push({ method: r.method(), path: new URL(r.url()).pathname }));
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  return { ctx, page, requests, errors };
}

async function createRoom(page, name) {
  await page.goto(base + "/");
  await page.locator("section", { has: page.locator("h2", { hasText: /^새 방 만들기$/ }) }).getByLabel("방에서 쓸 이름").fill(name);
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/rooms\//);
  await dismissWelcome(page, (button) => button.tap());
  await page.getByRole("button", { name: `${name}의 양말 (나)` }).waitFor();
}

async function joinRoom(page, code, name, roomUrl) {
  await page.goto(base + "/");
  const join = page.locator("section", { has: page.locator("h2", { hasText: /^입장 코드로 들어가기$/ }) });
  await join.getByLabel("방 입장 코드 (숫자 8자리)").fill(code);
  await join.getByLabel("방에서 쓸 이름").fill(name);
  await page.keyboard.press("Enter");
  await page.waitForURL(roomUrl);
  await dismissWelcome(page, (button) => button.press("Enter"));
  await page.getByRole("button", { name: `${name}의 양말 (나)` }).waitFor();
}

let geometryChecked = false;
async function geometry(page, tag) {
  const geom = await page.evaluate(OVERLAY);
  const g = checkGeometry(geom);
  if (!geometryChecked) {
    geometryChecked = true;
    check(`${tag}: 창 유리 마스크가 원본 그림의 유리 칸과 칸마다 같음(커튼·창틀·창살 제외), 불꽃은 화구 안, 불티 길은 빈 화구, 색은 그림 팔레트`,
      g.wrong.length === 0 && g.mask.size > 0 && g.flameInFirebox && g.sparkOverEmpty && g.paletteOk && geom.left.length > 0 && geom.right.length > 0 && geom.sparks.length === 2,
      { maskCells: g.mask.size, wrong: g.wrong.slice(0, 8), flameInFirebox: g.flameInFirebox, sparkOverEmpty: g.sparkOverEmpty, paletteOk: g.paletteOk });
  }
  return { geom, allowed: g.allowed };
}

async function run(engineName, engine) {
  const browser = await engine.launch(engineName === "chromium" && process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  console.log(`\n=== ${engineName} ${browser.version()} ===`);
  for (const [w, h] of SIZES) {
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
    const geo = await geometry(page, tag);

    // 1. 장면 위치와 배치.
    const layout = await page.evaluate(LAYOUT);
    check(`${tag}: 오버레이가 거실 그림과 같은 자리·크기이고 누르기·초점·낭독을 받지 않음`, layout.overlayMatchesImage && layout.overlayInert, layout);
    check(`${tag}: 움직임 버튼 44px 이상, 거실 그림·안내 문구와 겹치지 않고 가로 넘침 없음`, layout.buttonBig && layout.buttonOutsideScene && layout.buttonClearOfHint && layout.buttonInPage && !layout.hscroll, layout);
    console.log(`info  ${tag}: 움직임 버튼이 첫 화면 안에 ${layout.buttonInFirstView ? "있음" : `없음(아래 ${layout.buttonBottom - layout.viewport}px, 스크롤·Tab으로 도달)`}`);

    // 2. 레이어마다 재생 중이고, 캡처에서 왼쪽·오른쪽 불꽃 끝, 원래 불꽃, 불티, 눈 두 겹이 모두 보이며 바뀐 칸은 유리·불꽃·불티 칸뿐.
    const label0 = (await motionButton(page).textContent()).trim();
    const layers0 = await page.evaluate(LAYERS);
    check(`${tag}: 처음엔 버튼 '움직임 멈추기', 여섯 레이어(눈 두 겹·좌우 불꽃·불티 둘)가 각각 지속 시간 있는 무한 애니메이션으로 running`, label0 === "움직임 멈추기" && layersAre(layers0, "running"), { label0, layers: layerSummary(layers0) });
    const run1 = await moving(page, geo, shot("02-running"));
    check(`${tag}: 모든 레이어의 남은 지연 + 한 주기 이상 캡처에서 왼쪽·오른쪽 불꽃 끝과 원래 불꽃, 불티 나타남·사라짐, 느린·빠른 눈 이동이 각각 보이고 다른 칸은 그대로`, allMoving(run1), run1);
    await page.waitForTimeout(3000);
    const run2 = await moving(page, geo, shot("03-running-after-6s"));
    check(`${tag}: 6초 넘게 지나도 모든 레이어가 계속 움직임(5초 넘는 자동 움직임 → 정지 버튼 필요)`, allMoving(run2), run2);

    // 3. 오버레이가 물건·양말·이름표를 가리지 않는다.
    const hits = await page.evaluate(HIT_TEST);
    check(`${tag}: 창문·액자·트리·벽난로·선물·양말의 누르는 영역과 이름표 가운데가 오버레이가 아닌 그 버튼`, hits.length >= 14 && hits.every((x) => x.ok), hits.filter((x) => !x.ok));

    // 4. 터치(방장): 창문·액자·벽난로·트리·선물·내 양말을 탭하면 대화창이 열리고 닫힌다(움직이는 중).
    const tapped = {};
    for (const name of ["창문", "액자", "벽난로", "트리", "선물", "방장의 양말 (나)"]) {
      await page.getByRole("button", { name, exact: true }).tap();
      const dialog = page.locator("dialog[open]");
      await dialog.first().waitFor({ timeout: 3000 }).catch(() => {});
      tapped[name] = (await dialog.count()) === 1 ? (await dialog.locator("h2").first().textContent()).trim() : null;
      if (tapped[name]) await page.locator("dialog[open] button", { hasText: /^닫기$/ }).first().tap();
      await page.locator("dialog[open]").first().waitFor({ state: "detached" }).catch(() => {});
      await page.waitForFunction(() => !document.querySelector("dialog[open]"));
    }
    check(`${tag}: 터치로 창문·액자·벽난로·트리·선물·내 양말 대화창 열고 닫기`, Object.values(tapped).every(Boolean), tapped);

    // 5. 터치로 멈춤 → 모든 레이어 정지, 다시 켜기 → 모든 레이어 재개. 버튼은 요청을 보내지 않는다.
    const beforeToggle = owner.requests.length;
    await motionButton(page).tap();
    const pausedLabel = (await motionButton(page).textContent()).trim();
    const pausedLayers = await page.evaluate(LAYERS);
    const stop1 = await still(page, geo, shot("04-paused"));
    check(`${tag}: 터치로 '움직임 멈추기' → '움직임 다시 켜기', 여섯 레이어 paused, 2초 동안 같은 크기 캡처 5장이 픽셀까지 같음`, pausedLabel === "움직임 다시 켜기" && layersAre(pausedLayers, "paused") && allStill(stop1), { pausedLabel, layers: layerSummary(pausedLayers), ...stop1 });
    const toggleRequests = owner.requests.slice(beforeToggle).filter((r) => !ALLOWED_IDLE.has(route(r)));
    check(`${tag}: 멈춤 버튼은 거실 다시 읽기 밖의 요청을 보내지 않음`, toggleRequests.length === 0, toggleRequests.map(route));

    // 6. 새로고침해도 멈춤 선택이 남고, 원래 불꽃 그림에서 멈춘다.
    await page.reload();
    await page.getByRole("button", { name: "방장의 양말 (나)" }).waitFor();
    const reloadLabel = (await motionButton(page).textContent()).trim();
    const reloadLayers = await page.evaluate(LAYERS);
    const stop2 = await still(page, geo, shot("05-paused-after-reload"));
    check(`${tag}: 새로고침 뒤에도 '움직임 다시 켜기', 여섯 레이어 paused, 원래 불꽃 그림에서 정지`, reloadLabel === "움직임 다시 켜기" && layersAre(reloadLayers, "paused") && allStill(stop2) && stop2.frames.split(" ").every((f) => f === "0.."), { reloadLabel, ...stop2 });
    await motionButton(page).tap();
    const resumedLayers = await page.evaluate(LAYERS);
    const run3 = await moving(page, geo, shot("06-resumed"));
    check(`${tag}: 터치로 '움직임 다시 켜기' → '움직임 멈추기', 여섯 레이어 running, 각 레이어가 다시 움직임`, (await motionButton(page).textContent()).trim() === "움직임 멈추기" && layersAre(resumedLayers, "running") && allMoving(run3), run3);

    // 7. 거실이 다시 읽혀도(3초마다) 오버레이 DOM은 바뀌지 않고, 요청은 기존 거실 다시 읽기뿐.
    await page.evaluate(WATCH);
    const idleStart = owner.requests.length;
    await page.waitForTimeout(7000);
    const idle = owner.requests.slice(idleStart).map(route);
    const mutations = await page.evaluate(() => window.__ambienceMutations);
    check(`${tag}: 움직이는 7초 동안 오버레이 DOM 변경 0, 요청은 GET 방·선물·장식 다시 읽기뿐`, mutations === 0 && idle.length > 0 && idle.every((r) => ALLOWED_IDLE.has(r)), { mutations, requests: [...new Set(idle)], count: idle.length });
    check(`${tag}: 방장 페이지 오류 없음`, owner.errors.length === 0, owner.errors);

    // 8. 키보드(친구): 거실 물건부터의 Tab 순서가 정확히 창문→액자→트리→양말 둘→벽난로→선물→움직임 버튼이고, 초점 표시가 가려지지 않으며, Enter/Space로 멈추고 켠다.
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
    const sceneOrder = order.slice(order.indexOf("BUTTON:창문"));
    const wanted = ["BUTTON:창문", "BUTTON:액자", "BUTTON:트리", "BUTTON:방장의 양말", "BUTTON:친구의 양말 (나)", "BUTTON:벽난로", "BUTTON:선물", "BUTTON:움직임 멈추기"];
    check(`${tag}: 키보드 Tab 순서가 창문→액자→트리→방장 양말→내 양말→벽난로→선물→움직임 버튼이고 초점 표시가 가려지지 않음`, JSON.stringify(sceneOrder) === JSON.stringify(wanted) && covered.length === 0, { sceneOrder, covered });
    await fp.keyboard.press("Enter");
    const kbPaused = { label: (await motionButton(fp).textContent()).trim(), focus: await focused(fp), layers: await fp.evaluate(LAYERS) };
    const kbStill = await still(fp, geo, shot("07-keyboard-paused"));
    await motionButton(fp).focus();
    await fp.keyboard.press("Space");
    const kbResumed = { label: (await motionButton(fp).textContent()).trim(), focus: await focused(fp), layers: await fp.evaluate(LAYERS) };
    const kbMoving = await moving(fp, geo);
    check(`${tag}: 키보드 Enter로 멈춤(초점 유지, 모든 레이어 정지), Space로 다시 켬(모든 레이어 움직임)`,
      kbPaused.label === "움직임 다시 켜기" && kbPaused.focus === "BUTTON:움직임 다시 켜기" && layersAre(kbPaused.layers, "paused") && allStill(kbStill) && kbResumed.label === "움직임 멈추기" && layersAre(kbResumed.layers, "running") && allMoving(kbMoving),
      { paused: kbPaused.label, resumed: kbResumed.label, still: kbStill.pixelsChanged, moving: kbMoving.frames });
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
    const blockedLabel = (await motionButton(blocked.page).textContent()).trim();
    const blockedStill = await still(blocked.page, geo, shot("08-storage-blocked-paused"));
    await motionButton(blocked.page).tap();
    const blockedMoving = await moving(blocked.page, geo, shot("09-storage-blocked-resumed"));
    check(`${tag}: localStorage가 막혀도 멈춤·다시 켜기가 화면에서 동작(모든 레이어)하고 오류 없음`, blockedLabel === "움직임 다시 켜기" && allStill(blockedStill) && allMoving(blockedMoving) && blocked.errors.length === 0, { blockedLabel, still: blockedStill.pixelsChanged, moving: blockedMoving.frames, errors: blocked.errors });

    // 10. 동작 줄이기: 처음부터 원래 불꽃 그림에서 정지, 버튼은 꺼진 상태로 비활성. 실행 중 설정이 바뀌어도 따라간다.
    const reduced = await newPage(browser, engineName, w, h, true, { reducedMotion: "reduce" });
    await reduced.ctx.addCookies(await friend.ctx.cookies());
    await reduced.page.goto(roomUrl);
    await reduced.page.getByRole("button", { name: "친구의 양말 (나)" }).waitFor();
    const rb = motionButton(reduced.page);
    const reducedState = { label: (await rb.textContent()).trim(), disabled: await rb.isDisabled(), layers: await reduced.page.evaluate(LAYERS) };
    const reducedStill = await still(reduced.page, geo, shot("10-reduced-motion"));
    check(`${tag}: 동작 줄이기에서 버튼 '움직임 꺼짐(기기 설정)' 비활성, 여섯 레이어 paused, 원래 불꽃 그림에서 2초 동안 픽셀까지 같음`,
      reducedState.label === "움직임 꺼짐(기기 설정)" && reducedState.disabled && layersAre(reducedState.layers, "paused") && allStill(reducedStill) && reducedStill.frames.split(" ").every((f) => f === "0.."),
      { label: reducedState.label, disabled: reducedState.disabled, layers: layerSummary(reducedState.layers), ...reducedStill });
    await reduced.page.emulateMedia({ reducedMotion: "no-preference" });
    await reduced.page.waitForTimeout(200);
    const liveOn = { label: (await rb.textContent()).trim(), layers: await reduced.page.evaluate(LAYERS), result: await moving(reduced.page, geo) };
    await reduced.page.emulateMedia({ reducedMotion: "reduce" });
    await reduced.page.waitForTimeout(200);
    const liveOff = { label: (await rb.textContent()).trim(), layers: await reduced.page.evaluate(LAYERS), result: await still(reduced.page, geo) };
    check(`${tag}: 화면을 연 채 기기 설정을 끄면 모든 레이어가 움직이고 다시 켜면 즉시 멈춤(버튼과 화면 일치)`,
      liveOn.label === "움직임 멈추기" && layersAre(liveOn.layers, "running") && allMoving(liveOn.result) && liveOff.label === "움직임 꺼짐(기기 설정)" && layersAre(liveOff.layers, "paused") && allStill(liveOff.result),
      { on: liveOn.result.frames, off: liveOff.result.pixelsChanged });
    await reduced.page.screenshot({ path: shot("11-reduced-motion-room") });

    for (const p of [owner, friend, blocked, reduced]) await p.ctx.close();
  }
  await browser.close();
}

if (ENGINES.includes("chromium")) await run("chromium", chromium);
if (ENGINES.includes("webkit")) await run("webkit", webkit);
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} ok, ${failed} FAIL`);
process.exit(failed ? 1 : 0);
