#!/usr/bin/env node
// 거실 게임 화면(#111)의 엔진별 여정: Chromium·WebKit × 390×844·320×568 × 참여자 2명·6명.
//   PLAYWRIGHT_CORE=<playwright-core 설치 디렉터리> node .agents/skills/verify-tadaktadak/scripts/game-room-engines.mjs <base-url> <증거-디렉터리>
// playwright-core는 저장소 의존성이 아니다. 임시 디렉터리에 설치하고 그 경로를 준다(features/game-living-room.md).
// 판정 기준은 features/game-living-room.md에 있다. 조합마다 방장 브라우저는 터치(hasTouch)로 패드·A·대화창 버튼을 탭하고,
// 첫 친구 브라우저는 키보드만으로 같은 물건을 모두 연다. 2명 방과 6명 방은 처음에 API로 한 번씩 만들고 모든 조합이 같이 쓴다
// (방 만들기·입장 제한 때문이다. 입장 화면은 entry-browsers.mjs가 증명한다).
// GAME_ROOM_ONLY=<정규식>을 주면 이름(예: chromium-390x844-2p)이 맞는 조합만 돈다. 판정에는 모든 조합을 쓴다.
// 판정: 모든 줄이 ok면 마지막 줄 `N ok, 0 FAIL`과 종료 코드 0. 입장 코드는 출력하지 않는다.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { colorOf, HERO_COLOR_IDS, HERO_COLORS } from "../../../../shared/hero-colors.ts";
import { FIXTURES, pathTo, step, TILE, YARD_FIXTURES } from "../../../../src/features/living-room/game/room-map.ts";
import {
  createRoomMap, dismissControlsGuide, examineName, GUIDE_TITLE, heroOf, KEYS, keyboardDriver, PAD, SPAWN, spotOf, touchDriver, walkTo, YARD,
} from "./game-room.mjs";

if (!process.env.PLAYWRIGHT_CORE) {
  console.error("PLAYWRIGHT_CORE에 playwright-core를 설치한 디렉터리(node_modules/playwright-core)를 지정하세요.");
  process.exit(2);
}
const playwright = await import(pathToFileURL(join(process.env.PLAYWRIGHT_CORE, "index.mjs")).href);
const [base, shots] = process.argv.slice(2);
if (!base || !shots) {
  console.error("사용법: PLAYWRIGHT_CORE=<dir> node .agents/skills/verify-tadaktadak/scripts/game-room-engines.mjs <base-url> <증거-디렉터리>");
  process.exit(2);
}
mkdirSync(shots, { recursive: true });

const results = [];
const check = (label, ok, detail) => {
  results.push(Boolean(ok));
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
};

const NAMES = ["눈사람", "별님", "솔방울", "고드름", "눈꽃", "방울"];
const FURNITURE = [
  ["plant", "화분", "잎이 반들반들한 화분이다. 한겨울에도 초록빛이 그대로다."],
  ["armchair", "안락의자", "푹신한 안락의자다. 한번 앉으면 일어나기 싫어질 것 같다."],
  ["sofa", "소파", "벽난로 쪽을 바라보는 소파다. 쿠션에 아직 온기가 남아 있다."],
  ["sideTable", "스탠드", "작은 탁자 위 스탠드가 노란 불빛을 둥글게 비춘다."],
  ["logs", "장작 바구니", "마른 장작이 가득 담겨 있다. 오늘 밤 불이 꺼질 걱정은 없겠다."],
];
const SCALE_UNIT = 18 * TILE; // 지도 너비(픽셀)
const EPS = 0.75;

const intersects = (a, b) => a.x < b.x + b.width - EPS && b.x < a.x + a.width - EPS && a.y < b.y + b.height - EPS && b.y < a.y + a.height - EPS;
const inside = (a, b) => a.x >= b.x - EPS && a.y >= b.y - EPS && a.x + a.width <= b.x + b.width + EPS && a.y + a.height <= b.y + b.height + EPS;
const noDialog = (page) => page.waitForFunction(() => !document.querySelector("dialog[open]"));
const focused = (page) => page.evaluate(() => {
  const e = document.activeElement;
  if (!e || e === document.body) return "BODY";
  return `${e.tagName}:${(e.getAttribute("aria-label") || e.textContent || "").trim()}`;
});

// 방과 참여자는 API로 준비한다. 참여자마다 쿠키만 담은 저장 상태를 만들어 조합마다 새 브라우저 컨텍스트에 넣는다.
async function prepareRoom(count) {
  const owner = await playwright.request.newContext({ baseURL: base });
  const created = await owner.post("/api/rooms", { data: { name: NAMES[0] } });
  if (created.status() >= 300) throw new Error(`방 만들기 ${created.status()}`);
  const { room } = await created.json();
  const members = [owner];
  for (const name of NAMES.slice(1, count)) {
    const member = await playwright.request.newContext({ baseURL: base });
    const joined = await member.post("/api/rooms/join", { data: { code: room.code, name } });
    if (joined.status() >= 300) throw new Error(`입장 ${joined.status()}`);
    members.push(member);
  }
  // 선반은 방 상태의 참여자 순서대로 채운다(들어온 시각이 같으면 ID 순이라 실행마다 다를 수 있다).
  const { participants } = await (await owner.get(`/api/rooms/${room.id}`)).json();
  const shelf = participants.map(({ name }) => name);
  return { id: room.id, count, members, shelf, states: await Promise.all(members.map((m) => m.storageState())) };
}

// 서 있는 자리에서 물건(벽에 걸린 것은 벽 줄 아래 바닥 쪽 일부)이 화면 안에 있고, 글상자가 캐릭터·물건을 가리지 않는지.
// 마당(yard)이면 마당 물건 자리와 마당 지도 너비로 잰다.
async function layoutAt(page, spot, { yard = false } = {}) {
  const view = await page.locator(".winter-room__viewport").boundingBox();
  const map = await page.locator(".winter-room__map").boundingBox();
  const s = map.width / (yard ? YARD.size.width : SCALE_UNIT);
  const rect = spot.target.kind === "stocking"
    ? { x: spot.x, y: 0, width: 1, height: 3 }
    : yard ? YARD_FIXTURES[spot.target.object]
      : FIXTURES[{ fireplace: "firebox", exit: "threshold" }[spot.target.object] ?? spot.target.object];
  const box = { x: map.x + rect.x * TILE * s, y: map.y + rect.y * TILE * s, width: rect.width * TILE * s, height: rect.height * TILE * s };
  // 트리는 지도 위 끝(벽 줄)부터 서 있어 아래쪽에 서면 꼭대기가 화면 밖으로 나갈 수 있다. 바닥에 닿은 부분만 본다.
  if (spot.target.kind === "object" && spot.target.object === "tree") {
    const floor = map.y + 3 * TILE * s;
    box.height -= Math.max(0, floor - box.y);
    box.y = Math.max(box.y, floor);
  }
  const hero = await page.locator(".winter-room__hero").boundingBox();
  const textbox = await page.locator(".winter-room__textbox").boundingBox();
  return {
    objectInView: inside(box, view),
    heroInView: inside(hero, view),
    textboxClear: Boolean(textbox) && !intersects(textbox, hero) && !intersects(textbox, box),
  };
}

// 열린 대화창의 버튼 가운데마다 맨 위 요소가 그 버튼인지(패드나 지도 층이 덮지 않는지). 작은 화면에서 창 안이 스크롤되면
// 사용자처럼 그 버튼까지 스크롤한 뒤 본다.
async function dialogOnTop(page, dialog) {
  return dialog.locator("button").evaluateAll((buttons) => buttons.every((b) => {
    b.scrollIntoView({ block: "nearest" });
    const r = b.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return top === b || b.contains(top);
  }));
}

async function namedAt(page, name) {
  await page.locator(".winter-room__textbox-name", { hasText: name }).waitFor();
  const button = await page.getByRole("button", { name: examineName(name), exact: true }).count();
  const live = await page.locator("[aria-live='polite']").textContent();
  return button === 1 && live === `${name} 앞`;
}

// 물건마다 무엇이 열리는지와 그 창을 닫는 버튼. 친구 양말은 카드 쓰기 창을 바로 연다. me는 이 브라우저 참여자의 이름이다.
function objectsFor(room, me) {
  const list = [
    { target: "window", name: "창문", dialog: (p) => p.getByRole("dialog", { name: "창문", exact: true }), close: "닫기" },
    { target: "photo", name: "액자", dialog: (p) => p.getByRole("dialog", { name: "사진 액자", exact: true }), close: "닫기" },
    { target: "fireplace", name: "벽난로", dialog: (p) => p.getByRole("dialog", { name: "벽난로", exact: true }), close: "닫기" },
  ];
  for (const [slot, name] of room.shelf.entries()) {
    const own = name === me;
    list.push({
      target: { stocking: slot },
      name: `${name}의 양말${own ? " (나)" : ""}`,
      dialog: own
        ? (p) => p.getByRole("dialog", { name: `내 양말 · ${name}`, exact: true })
        : (p) => p.locator("dialog.card-composer[open]", { hasText: name }),
      close: "닫기",
    });
  }
  list.push(
    { target: "tree", name: "트리", dialog: (p) => p.getByRole("dialog", { name: "트리", exact: true }), close: "닫기" },
    { target: "gifts", name: /^선물( \d+개)?$/, dialog: (p) => p.getByRole("dialog", { name: "선물", exact: true }), close: "닫기" },
  );
  for (const [target, name, line] of FURNITURE) {
    list.push({ target, name, line, dialog: (p) => p.getByRole("dialog", { name, exact: true }), close: "닫기" });
  }
  list.push({ target: "wardrobe", name: "옷장", dialog: (p) => p.getByRole("dialog", { name: "옷장", exact: true }), close: "닫기" });
  return list;
}

async function nameOf(page, expected) {
  if (typeof expected === "string") return expected;
  const text = (await page.locator(".winter-room__textbox-name").textContent()).trim();
  return expected.test(text) ? text : null;
}

// 터치 여정(방장): 안내, 화면 배치, 카메라, 충돌, 누르고 있기, 물건 모두 열고 닫기, 이어진 화면, 카드 보내기, 다시 읽기, 나가는 곳.
async function touchJourney(engineName, browser, viewport, room, tag) {
  const context = await browser.newContext({
    viewport, deviceScaleFactor: 2, hasTouch: true, isMobile: engineName === "chromium" ? true : undefined, storageState: room.states[0],
  });
  context.setDefaultTimeout(10_000);
  const page = await context.newPage();
  const map = createRoomMap(room.count);
  const touch = touchDriver(page);
  const url = `${base}/rooms/${room.id}`;
  try {
    await page.goto(url);
    await page.locator(".winter-room__viewport").waitFor();

    // 처음 안내
    const guide = page.getByRole("dialog", { name: GUIDE_TITLE, exact: true });
    await guide.waitFor();
    const guideText = await guide.innerText();
    const keysShown = await guide.locator(".winter-room__guide-keys").isVisible();
    const ok = await guide.getByRole("button", { name: "알겠어요" }).boundingBox();
    const guideFocus = await focused(page);
    const padBox = await page.getByRole("button", { name: PAD.up, exact: true }).boundingBox();
    await page.touchscreen.tap(padBox.x + padBox.width / 2, padBox.y + padBox.height / 2);
    const heldStill = await heroOf(page);
    await page.screenshot({ path: join(shots, `${tag}-guide.png`) });
    check(`${tag} 터치: 처음 연 거실에 조작 안내(패드·A·닫기), 휴대폰에는 키보드 줄 없음, 알겠어요 44px, 초점은 알겠어요, 열린 동안 패드를 눌러도 그대로`,
      /방향 패드/.test(guideText) && /A\(살펴보기\)/.test(guideText) && /닫기/.test(guideText) && !keysShown
        && ok.height >= 44 && ok.width >= 44 && guideFocus === "BUTTON:알겠어요"
        && heldStill.x === SPAWN.x && heldStill.y === SPAWN.y && heldStill.facing === SPAWN.facing,
      { keysShown, ok, guideFocus, heldStill });
    await dismissControlsGuide(page);
    await page.reload();
    await page.locator(".winter-room__viewport").waitFor();
    await page.waitForTimeout(500);
    check(`${tag} 터치: 알겠어요로 닫은 안내는 다시 열어도 나오지 않음`, (await guide.count()) === 0);

    // 화면 배치
    const view = await page.locator(".winter-room__viewport").boundingBox();
    const mapBox = await page.locator(".winter-room__map").boundingBox();
    const controls = [];
    for (const name of [...Object.values(PAD), /^A 살펴보기/]) controls.push(await page.getByRole("button", { name }).first().boundingBox());
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    check(`${tag} 터치: 지도가 화면보다 크고, 패드 네 개와 A가 44px 이상이며 지도 화면과 겹치지 않고, 가로로 넘치지 않음`,
      mapBox.width > view.width + 1 && mapBox.height > view.height + 1
        && controls.every((b) => b.width >= 44 && b.height >= 44 && !intersects(b, view)) && !overflow,
      { view, mapBox, controls, overflow });

    // 출발점
    const start = await heroOf(page);
    const aName = await page.locator(".winter-room__examine").evaluate((b) => b.textContent.trim());
    await page.locator(".winter-room__examine").tap();
    await page.waitForTimeout(200);
    check(`${tag} 터치: 출발점(현관 매트, 위를 봄)에서는 글상자가 없고 A를 눌러도 아무것도 열리지 않음`,
      start.x === SPAWN.x && start.y === SPAWN.y && start.facing === "up" && aName === "A살펴보기"
        && (await page.locator(".winter-room__textbox").count()) === 0 && (await page.locator("dialog[open]").count()) === 0,
      { start, aName });

    // 누르고 있으면 계속 걷고, 떼면 멈춘다. Chromium은 CDP 터치, WebKit은 Playwright에 손가락 누르기가 없어 마우스로 누른다.
    {
      const up = await page.getByRole("button", { name: PAD.up, exact: true }).boundingBox();
      const point = { x: up.x + up.width / 2, y: up.y + up.height / 2 };
      let how;
      if (engineName === "chromium") {
        const cdp = await context.newCDPSession(page);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
        await page.waitForTimeout(1000);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        how = "손가락";
      } else {
        await page.mouse.move(point.x, point.y);
        await page.mouse.down();
        await page.waitForTimeout(1000);
        await page.mouse.up();
        how = "마우스";
      }
      const released = await heroOf(page);
      await page.waitForTimeout(450);
      const later = await heroOf(page);
      check(`${tag} 터치: 위 패드를 1초 ${how}로 누르고 있으면 세 칸 넘게 걷고, 떼면 멈춤`,
        released.x === SPAWN.x && SPAWN.y - released.y >= 3 && later.y === released.y, { released, later });
    }

    // 누르는 중 끊김: 누른 채로 포인터가 취소되거나(pointercancel) 붙잡기를 잃으면(lostpointercapture) 손을 떼기 전에도 걷기를 멈춘다.
    // 브라우저가 이 이벤트를 보내게 할 방법이 없어, 같은 손가락(WebKit은 마우스)을 누른 채로 그 이벤트를 패드에 보낸다.
    // 걷는 줄은 윗벽 아래 (1,3)부터 오른쪽으로 13칸 열려 있다.
    {
      await walkTo(touch, map, { x: 1, y: 3, facing: "right" });
      const pad = page.getByRole("button", { name: PAD.right, exact: true });
      const box = await pad.boundingBox();
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await pad.evaluate((b) => b.addEventListener("pointerdown", (e) => { b.dataset.pointer = e.pointerId; }));
      const cdp = engineName === "chromium" ? await context.newCDPSession(page) : null;
      const down = async () => {
        if (cdp) await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
        else await page.mouse.move(point.x, point.y).then(() => page.mouse.down());
      };
      const up = () => cdp ? cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }) : page.mouse.up();
      const stops = {};
      for (const kind of ["pointercancel", "lostpointercapture"]) {
        const start = await heroOf(page);
        await down();
        await page.waitForTimeout(250);
        await pad.evaluate((b, kind) => b.dispatchEvent(new PointerEvent(kind, { pointerId: Number(b.dataset.pointer), isPrimary: true, bubbles: true })), kind);
        const cutAt = await heroOf(page);
        await page.waitForTimeout(450);
        const held = await heroOf(page);
        await up();
        await page.waitForTimeout(200);
        stops[kind] = { walked: cutAt.x - start.x, afterCut: held.x - cutAt.x };
      }
      check(`${tag} 터치: 오른쪽 패드를 누른 채로 pointercancel이 오거나 붙잡기를 잃으면 손을 떼기 전에도 걷기를 멈춤`,
        Object.values(stops).every((s) => s.walked >= 1 && s.afterCut === 0), stops);

      // 손가락 종류(pointerType "touch")의 누르고 있기. Playwright WebKit에는 손가락을 누른 채로 두는 입력이 없어 터치 포인터 이벤트를
      // 패드에 직접 보낸다. 붙잡기(setPointerCapture)는 살아 있는 포인터에만 되므로 늘 있는 마우스 포인터 번호(1)를 쓴다.
      // 실제 휴대폰의 길게 누르기(복사 메뉴·글자 선택 없음)는 기기에서 손으로 본다(features/game-living-room.md).
      const init = { pointerId: 1, pointerType: "touch", isPrimary: true, button: 0, buttons: 1, bubbles: true, cancelable: true };
      const touchHold = await pad.evaluate(async (b, init) => {
        const x = () => Number(document.querySelector(".winter-room__hero").dataset.tile.split(",")[0]);
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const start = x();
        b.dispatchEvent(new PointerEvent("pointerdown", init));
        await wait(500);
        const held = x();
        b.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0 }));
        b.dispatchEvent(new PointerEvent("click", { ...init, buttons: 0 }));
        await wait(50);
        const released = x();
        await wait(400);
        return { walked: held - start, afterRelease: x() - released };
      }, init);
      check(`${tag} 터치: 오른쪽 패드에 터치 포인터(pointerType touch)를 0.5초 누르고 있으면 두 칸 넘게 걷고, 떼면 멈춤`,
        touchHold.walked >= 2 && touchHold.afterRelease === 0, touchHold);

      // 화면 읽기 프로그램: 누르기가 취소된(pointercancel, 뒤따르는 click 없음) 다음, 포인터 없이 온 click 한 번은 한 칸을 걷는다.
      const assistive = await pad.evaluate(async (b, init) => {
        const x = () => Number(document.querySelector(".winter-room__hero").dataset.tile.split(",")[0]);
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        b.dispatchEvent(new PointerEvent("pointerdown", init));
        b.dispatchEvent(new PointerEvent("pointercancel", { ...init, buttons: 0 }));
        await wait(50);
        const before = x();
        b.click();
        await wait(400);
        return x() - before;
      }, init);
      check(`${tag} 터치: 취소된 누르기 다음 포인터 없는 click(화면 읽기 프로그램의 두 번 탭)은 정확히 한 칸 걸음`, assistive === 1, assistive);

      // 붙잡기를 잃은 누르기: 패드 밖에서 떼면 click이 오지 않으므로 다음 포인터 없는 click은 한 칸을 걷는다.
      // 패드 위에서 떼면 click이 따라오고, 그 click은 이미 걸은 누르기의 것이라 더 걷지 않는다.
      await walkTo(touch, map, { x: 1, y: 3, facing: "right" });
      const lost = await pad.evaluate(async (b, init) => {
        const x = () => Number(document.querySelector(".winter-room__hero").dataset.tile.split(",")[0]);
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const press = async (releaseOn) => {
          const start = x();
          b.dispatchEvent(new PointerEvent("pointerdown", init));
          b.dispatchEvent(new PointerEvent("lostpointercapture", { ...init, buttons: 0 }));
          releaseOn.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0 }));
          if (releaseOn === b) b.dispatchEvent(new PointerEvent("click", { ...init, buttons: 0 }));
          await wait(400);
          const pressed = x() - start;
          b.click();
          await wait(400);
          return { pressed, assistive: x() - start - pressed };
        };
        return { offPad: await press(document.body), onPad: await press(b) };
      }, init);
      check(`${tag} 터치: 붙잡기를 잃고 패드 밖에서 뗀 누르기 다음 포인터 없는 click은 한 칸 걷고, 패드 위에서 떼면 그 click으로 더 걷지 않음`,
        lost.offPad.pressed === 1 && lost.offPad.assistive === 1 && lost.onPad.pressed === 1 && lost.onPad.assistive === 1, lost);

      // 붙잡기를 잃고 브라우저 밖에서 뗀 누르기(pointerup이 오지 않음): 창이 초점을 잃거나 화면이 바뀌면 그 누르기를 잊어,
      // 다음 포인터 없는 click은 한 칸을 걷는다.
      await walkTo(touch, map, { x: 1, y: 3, facing: "right" });
      const forgotten = await pad.evaluate(async (b, init) => {
        const x = () => Number(document.querySelector(".winter-room__hero").dataset.tile.split(",")[0]);
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const press = async (away) => {
          const start = x();
          b.dispatchEvent(new PointerEvent("pointerdown", init));
          b.dispatchEvent(new PointerEvent("lostpointercapture", { ...init, buttons: 0 }));
          away();
          await wait(400);
          const pressed = x() - start;
          b.click();
          await wait(400);
          return { pressed, assistive: x() - start - pressed };
        };
        return {
          blur: await press(() => { dispatchEvent(new FocusEvent("blur")); dispatchEvent(new FocusEvent("focus")); }),
          hidden: await press(() => document.dispatchEvent(new Event("visibilitychange"))),
        };
      }, init);
      check(`${tag} 터치: 붙잡기를 잃고 pointerup 없이 창이 초점을 잃거나 화면이 바뀐 누르기 다음 포인터 없는 click은 한 칸 걸음`,
        Object.values(forgotten).every((r) => r.pressed === 1 && r.assistive === 1), forgotten);

      // 휴대폰에서 길게 눌러도 글자가 골라지지 않고(-webkit-user-select) 패드는 스크롤·확대를 가로채지 않음(touch-action).
      // -webkit-touch-callout은 iOS에서만 읽는 속성이라 이 엔진들의 계산된 스타일에는 없다. 내보낸 CSS에 선언됐는지만 본다.
      const styles = await page.evaluate(async () => {
        const computed = (selector) => {
          const style = getComputedStyle(document.querySelector(selector));
          return { select: style.webkitUserSelect, touchAction: style.touchAction };
        };
        const sheets = await Promise.all([...document.querySelectorAll("link[rel=stylesheet]")].map((link) => fetch(link.href).then((r) => r.text())));
        const css = sheets.join("\n");
        return {
          pad: computed(".winter-room__pad-button"),
          examine: computed(".winter-room__examine"),
          padCallout: /\.winter-room__pad-button\{[^}]*-webkit-touch-callout:none/.test(css),
          controlsCallout: /\.winter-room__controls[^{]*\{[^}]*-webkit-touch-callout:none/.test(css),
        };
      });
      check(`${tag} 터치: 패드와 A는 계산된 -webkit-user-select가 none, 패드는 touch-action이 none, 내보낸 CSS에 패드·조작 줄의 -webkit-touch-callout: none 선언`,
        styles.pad.select === "none" && styles.examine.select === "none" && styles.pad.touchAction === "none"
          && styles.padCallout && styles.controlsCallout, styles);
    }

    // 충돌과 카메라
    {
      const blocked = [];
      for (const [x, y, facing] of [[9, 3, "up"], [14, 4, "right"], [7, 10, "left"], [8, 12, "down"]]) {
        await walkTo(touch, map, { x, y, facing });
        await touch.press(facing);
        const after = await heroOf(page);
        blocked.push(after.x === x && after.y === y);
      }
      check(`${tag} 터치: 벽(윗벽·앞쪽 벽)과 가구(트리·소파)를 향해 걸어도 그 칸에 들어가지 않음`, blocked.every(Boolean), blocked);
      const edges = async () => {
        const v = await page.locator(".winter-room__viewport").boundingBox();
        const m = await page.locator(".winter-room__map").boundingBox();
        return { left: m.x - v.x, top: m.y - v.y, right: v.x + v.width - (m.x + m.width), bottom: v.y + v.height - (m.y + m.height) };
      };
      await walkTo(touch, map, spotOf(map, "window"));
      await page.waitForTimeout(250);
      const topLeft = await edges();
      await walkTo(touch, map, spotOf(map, "logs", "up"));
      await page.waitForTimeout(250);
      const bottomRight = await edges();
      await walkTo(touch, map, { x: 9, y: 7, facing: "down" });
      await page.waitForTimeout(250);
      const middle = await edges();
      const hero = await page.locator(".winter-room__hero").boundingBox();
      const v = await page.locator(".winter-room__viewport").boundingBox();
      const centered = Math.abs(hero.x + hero.width / 2 - (v.x + v.width / 2)) <= hero.width;
      check(`${tag} 터치: 카메라가 왼쪽 위·오른쪽 아래 지도 끝에서 멈추고, 가운데에서는 캐릭터를 따라감`,
        Math.abs(topLeft.left) < 1 && Math.abs(topLeft.top) < 1 && Math.abs(bottomRight.right) < 1 && Math.abs(bottomRight.bottom) < 1
          && middle.left < -1 && middle.top < -1 && centered,
        { topLeft, bottomRight, middle, centered });
    }

    // 물건 모두: 걸어가 이름(글상자·A 버튼·알림), 배치, A 탭, 열린 창, 패드가 창을 가리지 않음, 열린 동안 걷지 않음, 닫기 탭, 초점은 A, 다시 걷기.
    for (const item of objectsFor(room, NAMES[0])) {
      const spot = spotOf(map, item.target);
      await walkTo(touch, map, spot);
      await page.waitForTimeout(250); // 지도·캐릭터 옮김(150ms)이 끝난 뒤 잰다
      const name = await nameOf(page, item.name);
      const named = name !== null && await namedAt(page, name);
      const layout = await layoutAt(page, spot);
      await page.screenshot({ path: join(shots, `${tag}-touch-at-${name}.png`) });
      await page.locator(".winter-room__examine").tap();
      const dialog = item.dialog(page);
      await dialog.waitFor();
      const line = item.line ? (await dialog.locator("p").first().textContent()) === item.line
        && JSON.stringify(await dialog.getByRole("button").allTextContents()) === JSON.stringify(["닫기"]) : true;
      const onTop = await dialogOnTop(page, dialog);
      const before = await heroOf(page);
      // 열린 창 밖(패드 자리)을 탭하면 방 메뉴식 창은 바깥 누르기로 닫히므로, 걷지 않는지는 키로 본다.
      await page.keyboard.press(KEYS.left);
      const stayed = await heroOf(page);
      await page.screenshot({ path: join(shots, `${tag}-touch-open-${name}.png`) });
      await dialog.getByRole("button", { name: item.close, exact: true }).tap();
      await noDialog(page);
      const focus = await focused(page);
      const turn = spot.facing === "down" ? "up" : "down";
      await touch.press(turn);
      const resumed = (await heroOf(page)).facing === turn;
      check(`${tag} 터치 ${name}: 걸어가면 글상자·A 버튼·알림이 이름을 알리고, 물건과 캐릭터가 화면 안이며 글상자가 가리지 않고, A 탭으로 열린 창을 패드가 가리지 않고, 열린 동안 걷지 않고, 닫기 탭 뒤 초점은 A이고 다시 걸음`,
        named && layout.objectInView && layout.heroInView && layout.textboxClear && line && onTop
          && JSON.stringify(before) === JSON.stringify(stayed) && /^BUTTON:A ?살펴보기/.test(focus) && resumed,
        { named, layout, line, onTop, stayed, focus, resumed });
    }

    // 빈 양말 칸(2명 방)
    if (room.count < 6) {
      await walkTo(touch, map, { x: [6, 7, 8, 11, 12, 13][room.count], y: 3, facing: "up" });
      await page.locator(".winter-room__examine").tap();
      await page.waitForTimeout(200);
      check(`${tag} 터치: 빈 양말 칸 앞에서는 글상자가 없고 A가 아무것도 열지 않음`,
        (await page.locator(".winter-room__textbox").count()) === 0 && (await page.locator("dialog[open]").count()) === 0);
    }

    // A가 여는 이어진 화면: 받은 카드, 장식 달기, 선물 남기기. 모두 탭으로 열고 탭으로 닫는다.
    for (const [target, first, button, screen, close] of [
      [{ stocking: room.shelf.indexOf(NAMES[0]) }, `내 양말 · ${NAMES[0]}`, "받은 카드 보기", "dialog.card-inbox[open]", "거실로"],
      ["tree", "트리", "장식 달기", "dialog.tree-editor[open]", "다 꾸몄어요"],
      ["gifts", "선물", "선물 남기기", "dialog.gift-composer[open]", "닫기"],
    ]) {
      await walkTo(touch, map, spotOf(map, target));
      await page.locator(".winter-room__examine").tap();
      await page.getByRole("dialog", { name: first, exact: true }).getByRole("button", { name: button, exact: true }).tap();
      const opened = page.locator(screen);
      await opened.waitFor();
      const onTop = await dialogOnTop(page, opened);
      await page.screenshot({ path: join(shots, `${tag}-touch-screen-${button}.png`) });
      await opened.getByRole("button", { name: close, exact: true }).tap();
      await noDialog(page);
      check(`${tag} 터치: '${first}' 대화창의 ${button}이 연 화면의 버튼이 가려지지 않고 ${close} 탭으로 거실에 돌아옴`, onTop);
    }

    // 친구 양말에 카드 한 장(탭으로 입력 칸·보내기·닫기)
    {
      await walkTo(touch, map, spotOf(map, { stocking: room.shelf.indexOf(NAMES[1]) }));
      await page.locator(".winter-room__examine").tap();
      const composer = page.locator("dialog.card-composer[open]", { hasText: NAMES[1] });
      await composer.locator("textarea").tap();
      await page.keyboard.type("패드로 걸어와 쓴 카드");
      const posted = page.waitForResponse((r) => r.url().includes("/cards") && r.request().method() === "POST");
      await composer.getByRole("button", { name: "카드 보내기", exact: true }).tap();
      const status = (await posted).status();
      await composer.getByRole("button", { name: "거실로", exact: true }).tap();
      await noDialog(page);
      check(`${tag} 터치: 친구 양말 앞에서 A로 연 카드 쓰기 창에서 입력·보내기·거실로를 탭으로 마침`, status < 300, status);
    }

    // 3초 다시 읽기: 친구가 단 장식이 몇 초 안에 보이고, 뗀 장식은 사라짐. 6명 방은 친구가 남긴 선물도.
    {
      const friend = room.members[1];
      const count = async (selector) => Number(await page.locator(selector).getAttribute("data-count"));
      const decorations = await count(".tree-decorations");
      const id = crypto.randomUUID();
      const started = Date.now();
      await friend.post(`/api/rooms/${room.id}/decorations`, { data: { id, kind: "star", x: 100, y: 75 } });
      await page.locator(`.tree-decorations[data-count='${decorations + 1}']`).waitFor({ timeout: 8000 });
      const shown = (Date.now() - started) / 1000;
      await friend.delete(`/api/rooms/${room.id}/decorations/${id}`);
      await page.locator(`.tree-decorations[data-count='${decorations}']`).waitFor({ timeout: 8000 });
      let gift = true;
      if (room.count === 6) {
        const boxes = await count(".gift-boxes");
        const giver = room.members[1 + (room.giftsGiven++ % 5)];
        await giver.post(`/api/rooms/${room.id}/gifts/items`, { data: { giftId: crypto.randomUUID().replaceAll("-", ""), item: "star" } });
        gift = await page.locator(`.gift-boxes[data-count='${Math.min(12, boxes + 1)}']`).waitFor({ timeout: 8000 }).then(() => true, () => false);
      }
      check(`${tag} 터치: 친구가 단 장식이 ${shown.toFixed(1)}초 만에 지도에 보이고 떼면 사라짐${room.count === 6 ? ", 친구가 남긴 선물 상자도 보임" : ""}`,
        shown < 6 && gift, { shown, gift });
    }
  } finally {
    await context.close();
  }
}

// 키보드 여정(첫 친구): 페이지를 누르지 않고 바로 키로 걷고, 모든 물건을 Space(한 번은 Enter)로 열고 Esc로 닫는다.
async function keyboardJourney(engineName, browser, viewport, room, tag) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, storageState: room.states[1] });
  context.setDefaultTimeout(10_000);
  await context.addInitScript(() => {
    window.__modals = 0;
    const original = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function () { window.__modals++; return original.call(this); };
  });
  const page = await context.newPage();
  const map = createRoomMap(room.count);
  try {
    await page.goto(`${base}/rooms/${room.id}`);
    const guide = page.getByRole("dialog", { name: GUIDE_TITLE, exact: true });
    await guide.waitFor();
    const keysShown = await guide.locator(".winter-room__guide-keys").isVisible();
    await page.keyboard.press(KEYS.up);
    const still = await heroOf(page);
    await page.keyboard.press("Escape");
    // 역할 로케이터는 창이 닫히는 즉시 사라지므로, 닫힘 처리(기억 저장) 뒤 지워지는 안내 요소를 기다린다.
    await page.locator(".winter-room__guide").waitFor({ state: "detached" });
    await page.reload();
    await page.locator(".winter-room__viewport").waitFor();
    await page.waitForTimeout(500);
    check(`${tag} 키보드: 정밀 포인터 기기의 안내에는 키보드 줄도 보이고, 열린 동안 방향키로 걷지 않고, Esc로 닫으면 다시 나오지 않음`,
      keysShown && JSON.stringify(still) === JSON.stringify(SPAWN) && (await guide.count()) === 0, { keysShown, still });

    let wasd = false;
    let first = true;
    for (const item of objectsFor(room, NAMES[1])) {
      const spot = spotOf(map, item.target);
      await walkTo(keyboardDriver(page, { wasd }), map, spot);
      wasd = !wasd;
      const name = await nameOf(page, item.name);
      const named = name !== null && await namedAt(page, name);
      const scroll = await page.evaluate(() => scrollY);
      await page.keyboard.press(first ? "Enter" : " ");
      const dialog = item.dialog(page);
      await dialog.waitFor();
      const scrolled = (await page.evaluate(() => scrollY)) !== scroll;
      await page.keyboard.press(KEYS.left);
      const stayed = await heroOf(page);
      await page.keyboard.press("Escape");
      await noDialog(page);
      const turn = spot.facing === "down" ? "up" : "down";
      await page.keyboard.press(KEYS[turn]);
      const resumed = (await heroOf(page)).facing === turn;
      check(`${tag} 키보드 ${name}: 방향키·WASD로 걸어가 이름을 듣고 ${first ? "Enter" : "Space"}로 열고(스크롤 없음), 열린 동안 걷지 않고, Esc로 닫은 뒤 다시 걸음`,
        named && !scrolled && stayed.x === spot.x && stayed.y === spot.y && stayed.facing === spot.facing && resumed,
        { named, scrolled, stayed, resumed });
      first = false;
    }
    // 빠른 입력: 카드 쓰기 창을 닫자마자(닫기 이벤트가 오기 전, 같은 작업 안에서) 다시 Space를 눌러도 창이 다시 열린다.
    {
      const owner = room.shelf[0] === NAMES[1] ? room.shelf[1] : room.shelf[0];
      await walkTo(keyboardDriver(page), map, spotOf(map, { stocking: room.shelf.indexOf(owner) }));
      await page.keyboard.press(" ");
      const composer = page.locator("dialog.card-composer[open]", { hasText: owner });
      await composer.waitFor();
      await page.evaluate(() => {
        document.querySelector("dialog.card-composer[open]").close();
        // 닫으면 초점이 A로 돌아온다. 만든 keydown은 버튼을 누르지 않으므로 초점을 빼고 페이지가 받는 Space로 다시 연다.
        document.activeElement?.blur();
        dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
      });
      const reopened = await composer.waitFor({ timeout: 3000 }).then(() => true, () => false);
      await page.waitForTimeout(300);
      const still = await composer.count();
      await page.keyboard.press("Escape");
      await noDialog(page);
      check(`${tag} 키보드: 카드 쓰기 창을 닫는 순간 Space를 다시 눌러도 같은 친구의 창이 다시 열리고 늦은 닫기 이벤트에 닫히지 않음`,
        reopened && still === 1, { reopened, still });
    }
    // 같은 빠른 다시 열기를 A가 여는 다른 화면에도: 화면을 닫자마자(닫기 이벤트가 오기 전, 같은 작업 안에서) A를 누르고
    // 대화창 버튼까지 누른다. 화면이 다시 열리고 늦은 닫기 이벤트에 닫히지 않아야 한다. 선물함 보기는 선물이 있는 방에서만 있다.
    {
      const screens = [
        ["photo", null, "dialog.room-panel--photos"],
        [{ stocking: room.shelf.indexOf(NAMES[1]) }, "받은 카드 보기", "dialog.card-inbox:not(.gift-shelf)"],
        ["tree", "장식 달기", "dialog.tree-editor"],
        ["gifts", "선물 남기기", "dialog.gift-composer"],
        ["gifts", "선물함 보기", "dialog.gift-shelf"],
      ];
      const races = {};
      for (const [target, button, screen] of screens) {
        await walkTo(keyboardDriver(page), map, spotOf(map, target));
        await page.locator(".winter-room__examine").click();
        if (button) {
          const action = page.locator(".winter-room__dialog[open]").getByRole("button", { name: button, exact: true });
          await page.locator(".winter-room__dialog[open]").waitFor();
          if (!(await action.count())) {
            await page.keyboard.press("Escape");
            await noDialog(page);
            continue;
          }
          await action.click();
        }
        const opened = page.locator(`${screen}[open]`);
        await opened.waitFor();
        const found = await page.evaluate(async ({ screen, button }) => {
          document.querySelector(`${screen}[open]`).close();
          document.querySelector(".winter-room__examine").click();
          if (!button) return true;
          for (let i = 0; i < 10; i++) await Promise.resolve();
          const action = [...document.querySelectorAll(".winter-room__dialog[open] button")].find((b) => b.textContent.trim() === button);
          action?.click();
          return Boolean(action);
        }, { screen, button });
        const reopened = found && await opened.waitFor({ timeout: 3000 }).then(() => true, () => false);
        await page.waitForTimeout(300);
        races[button ?? "액자"] = { found, reopened, still: await opened.count() };
        for (let i = 0; i < 3 && await page.locator("dialog[open]").count(); i++) await page.keyboard.press("Escape");
        await noDialog(page);
      }
      check(`${tag} 키보드: 사진 액자·받은 카드·트리 꾸미기·선물 쓰기(·선물함)를 닫는 순간 A로 다시 열어도 그 화면이 열리고 늦은 닫기 이벤트에 닫히지 않음`,
        Object.values(races).every((r) => r.found && r.reopened && r.still === 1), races);
    }
    // A를 누른 채로 두기: Enter·Space를 누르고 있다가(자동 반복 keydown 뒤 keyup) 떼면, A가 연 창이나 화면만 열리고 그 안의 버튼은 눌리지
    // 않는다. 떼고 한 번 더 누르면 평소대로 처음 초점의 버튼이 눌린다. A 버튼에 초점이 있을 때(버튼이 받음)와 없을 때(페이지가 받음) 모두 본다.
    {
      const friend = room.shelf[0] === NAMES[1] ? room.shelf[1] : room.shelf[0];
      const holds = [
        { target: "tree", opens: (p) => p.getByRole("dialog", { name: "트리", exact: true }),
          second: (p) => p.locator("dialog.tree-editor[open]").waitFor().then(() => true, () => false) },
        { target: "gifts", opens: (p) => p.getByRole("dialog", { name: "선물", exact: true }),
          second: (p) => p.locator("dialog.gift-composer[open]").waitFor().then(() => true, () => false) },
        { target: "photo", opens: (p) => p.getByRole("dialog", { name: "사진 액자", exact: true }),
          second: (p) => noDialog(p).then(() => true, () => false) },
        { target: { stocking: room.shelf.indexOf(friend) }, opens: (p) => p.locator("dialog.card-composer[open]", { hasText: friend }),
          inside: (p) => p.locator("dialog.card-composer[open] textarea").inputValue(),
          second: async (p) => (await p.locator("dialog[open]").count()) === 1 && (await focused(p)) === "H2:카드 쓰기" },
      ];
      const modes = [["Enter", "A"], ["Enter", "페이지"], [" ", "페이지"], [" ", "A"]];
      for (const item of holds) {
        await walkTo(keyboardDriver(page), map, spotOf(map, item.target));
        const runs = {};
        for (const [key, where] of modes) {
          if (where === "A") await page.locator(".winter-room__examine").focus();
          else await page.evaluate(() => document.activeElement?.blur());
          const posted = [];
          const onRequest = (r) => { if (r.method() !== "GET" && r.url().includes("/api/")) posted.push(r.url()); };
          page.on("request", onRequest);
          await page.keyboard.down(key);
          await page.waitForTimeout(100);
          for (let i = 0; i < 5; i++) {
            await page.keyboard.down(key);
            await page.waitForTimeout(35);
          }
          await page.keyboard.up(key);
          const opened = await item.opens(page).waitFor({ timeout: 3000 }).then(() => true, () => false);
          await page.waitForTimeout(250);
          const only = opened && (await page.locator("dialog[open]").count()) === 1 && await item.opens(page).isVisible();
          const inside = item.inside ? await item.inside(page) : "";
          const stayed = new URL(page.url()).pathname === `/rooms/${room.id}`;
          page.off("request", onRequest);
          await page.keyboard.press(key);
          const second = await item.second(page);
          for (let i = 0; i < 3 && await page.locator("dialog[open]").count(); i++) await page.keyboard.press("Escape");
          await noDialog(page);
          runs[`${key === " " ? "Space" : key}@${where}`] = { only, inside, stayed, posted: posted.length, second };
        }
        const name = typeof item.target === "string" ? item.target : `${friend}의 양말`;
        check(`${tag} 키보드 길게 ${name}: Enter·Space를 누르고 있다 떼면 A가 연 창만 열리고 그 안의 버튼은 눌리지 않으며, 한 번 더 누르면 평소대로 눌림`,
          Object.values(runs).every((r) => r.only && r.inside === "" && r.stayed && r.posted === 0 && r.second), runs);
      }
    }
    // 누르고 있는 중 창이 초점을 잃었다 돌아와도(blur) A가 연 키의 자동 반복은 여전히 창 안의 버튼을 누르지 않는다.
    {
      await walkTo(keyboardDriver(page), map, spotOf(map, "tree"));
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.down("Enter");
      const opened = await page.getByRole("dialog", { name: "트리", exact: true }).waitFor({ timeout: 3000 }).then(() => true, () => false);
      await page.evaluate(() => { dispatchEvent(new FocusEvent("blur")); dispatchEvent(new FocusEvent("focus")); });
      for (let i = 0; i < 5; i++) {
        await page.keyboard.down("Enter");
        await page.waitForTimeout(35);
      }
      await page.keyboard.up("Enter");
      await page.waitForTimeout(250);
      const editor = await page.locator("dialog.tree-editor[open]").count();
      const still = await page.getByRole("dialog", { name: "트리", exact: true }).isVisible();
      for (let i = 0; i < 3 && await page.locator("dialog[open]").count(); i++) await page.keyboard.press("Escape");
      await noDialog(page);
      check(`${tag} 키보드 길게: Enter를 누르고 있는 중 창이 초점을 잃었다 돌아와도 자동 반복이 트리 대화창의 장식 달기를 누르지 않음`,
        opened && still && editor === 0, { opened, still, editor });
    }
    // Enter를 누른 채로 연 창을 Esc로 닫고, Enter를 떼기 전에 A 버튼에서 Space로 다시 열어도 Enter의 자동 반복은 막힌 채로 남는다.
    {
      await walkTo(keyboardDriver(page), map, spotOf(map, "tree"));
      await page.evaluate(() => document.activeElement?.blur());
      const posted = [];
      const onRequest = (r) => { if (r.method() !== "GET" && r.url().includes("/api/")) posted.push(r.url()); };
      page.on("request", onRequest);
      await page.keyboard.down("Enter");
      const opened = await page.getByRole("dialog", { name: "트리", exact: true }).waitFor({ timeout: 3000 }).then(() => true, () => false);
      await page.keyboard.press("Escape");
      await noDialog(page);
      const focus = await focused(page);
      await page.keyboard.press(" ");
      const reopened = await page.getByRole("dialog", { name: "트리", exact: true }).waitFor({ timeout: 3000 }).then(() => true, () => false);
      for (let i = 0; i < 8; i++) {
        await page.keyboard.down("Enter");
        await page.waitForTimeout(35);
      }
      await page.keyboard.up("Enter");
      await page.waitForTimeout(300);
      page.off("request", onRequest);
      const editor = await page.locator("dialog.tree-editor[open]").count();
      const still = await page.getByRole("dialog", { name: "트리", exact: true }).isVisible();
      for (let i = 0; i < 3 && await page.locator("dialog[open]").count(); i++) await page.keyboard.press("Escape");
      await noDialog(page);
      check(`${tag} 키보드 길게: Enter로 연 트리 창을 Esc로 닫고 Enter를 누른 채 A에서 Space로 다시 열어도 Enter 자동 반복이 장식 달기를 누르지 않음`,
        opened && /^BUTTON:A ?살펴보기/.test(focus) && reopened && still && editor === 0 && posted.length === 0, { opened, focus, reopened, still, editor, posted: posted.length });
    }
    // 초점이 없을 때(페이지가 받음) Space·Enter로 연 대화창이나 화면을 닫으면 초점은 A 버튼으로 돌아오고, 다음 Tab은 A 다음으로 간다.
    {
      const returns = {};
      for (const [target, dialog] of [["window", '.winter-room__dialog[open]'], ["photo", "dialog.room-panel--photos[open]"]]) {
        await walkTo(keyboardDriver(page), map, spotOf(map, target));
        await page.evaluate(() => document.activeElement?.blur());
        await page.keyboard.press(" ");
        await page.locator(dialog).waitFor();
        await page.keyboard.press("Escape");
        await noDialog(page);
        await page.waitForTimeout(100);
        const focus = await focused(page);
        await page.keyboard.press("Tab");
        const next = await page.evaluate(() => document.activeElement?.closest(".winter-room__controls, .winter-room__footer") !== null);
        returns[target] = { focus, next };
        await page.evaluate(() => document.activeElement?.blur());
      }
      check(`${tag} 키보드: 초점 없이 Space로 연 창문 대화창·사진 액자를 Esc로 닫으면 초점이 A 버튼으로 돌아오고 다음 Tab은 그 뒤로 감`,
        Object.values(returns).every((r) => /^BUTTON:A ?살펴보기/.test(r.focus) && r.next), returns);
    }
    {
      await walkTo(keyboardDriver(page), map, spotOf(map, "window"));
      await page.locator(".winter-room__examine").focus();
      const before = await page.evaluate(() => window.__modals);
      await page.keyboard.press(" ");
      await page.getByRole("dialog", { name: "창문", exact: true }).waitFor();
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
      const opened = (await page.evaluate(() => window.__modals)) - before;
      const reopen = await page.locator("dialog[open]").count();
      const focus = await focused(page);
      await page.keyboard.press(KEYS.down);
      const walked = (await heroOf(page)).facing === "down";
      const motion = page.getByRole("button", { name: "움직임 멈추기", exact: true });
      await motion.focus();
      await page.keyboard.press(" ");
      const toggled = await page.getByRole("button", { name: "움직임 다시 켜기", exact: true }).count();
      const examined = await page.locator("dialog[open]").count();
      await page.keyboard.press(" ");
      check(`${tag} 키보드: A 버튼에 초점이 있으면 Space가 창을 한 번만 열고 Esc 뒤 초점은 A, 방향키는 그대로 걷고, 움직임 버튼에 초점이 있으면 Space는 그 버튼을 누름`,
        opened === 1 && reopen === 0 && /^BUTTON:A ?살펴보기/.test(focus) && walked && toggled === 1 && examined === 0,
        { opened, reopen, focus, walked, toggled, examined });
    }
  } finally {
    await context.close();
  }
}

// 바로가기(방장, 터치): 목록을 탭으로 열고 닫고, 내 양말·친구 양말·밖으로를 골라 한 칸씩 걸어간 뒤 A로 연다.
// 걷는 중 패드를 누르거나 창을 열면 멈추고, 막힌 쪽을 누르면 한 번만 "막혔어요"를 알린다. 동작 줄이기는 바로 옮기고 키보드로 고른다.
const GOTO = "바로가기";
const LIVE = "[aria-live='polite']";
const liveText = (page) => page.locator(LIVE).textContent().then((t) => t.replaceAll("​", ""));

// 고른 뒤 도착 알림이 올 때까지 캐릭터가 거친 칸들. 고르기(choose) 전에 지켜보기를 건다.
async function trailWhile(page, choose) {
  // 지켜보기를 다 건 뒤에 고른다. 동작 줄이기는 고르는 순간 옮겨지므로 고르기와 지켜보기가 엇갈리면 도착을 놓친다.
  await page.evaluate(() => { window.__trail = new Promise((resolve) => {
    const hero = document.querySelector(".winter-room__hero");
    const live = document.querySelector("[aria-live='polite']");
    const tiles = [hero.dataset.tile];
    const done = (timeout) => { observer.disconnect(); resolve({ tiles, timeout }); };
    const observer = new MutationObserver(() => {
      if (tiles.at(-1) !== hero.dataset.tile) tiles.push(hero.dataset.tile);
      if (live.textContent.includes("앞에 도착")) done(false);
    });
    observer.observe(hero, { attributes: true });
    observer.observe(live, { childList: true, subtree: true, characterData: true });
    setTimeout(() => done(true), 9000);
  }); });
  await choose();
  const { tiles, timeout } = await page.evaluate(() => window.__trail);
  const points = tiles.map((t) => t.split(",").map(Number));
  const adjacent = points.every(([x, y], i) => i === 0 || Math.abs(x - points[i - 1][0]) + Math.abs(y - points[i - 1][1]) === 1);
  return { tiles, timeout, adjacent };
}

// 캐릭터가 그 물건(spotOf와 같은 target)을 살펴보는 자리 가운데 하나에 서서 바라보는지. 목록은 가장 가까운 자리로 간다.
function standsAt(map, target, hero) {
  const wanted = JSON.stringify(spotOf(map, target).target);
  return map.spots.some((spot) => JSON.stringify(spot.target) === wanted && spot.x === hero.x && spot.y === hero.y && spot.facing === hero.facing);
}

function gotoNames(room, me) {
  const stocking = (name) => `${name}의 양말${name === me ? " (나)" : ""}`;
  return [
    stocking(me), "창문", "액자", "벽난로", ...room.shelf.filter((n) => n !== me).map(stocking),
    "트리", /^선물( \d+개)?$/, "화분", "옷장", "안락의자", "소파", "스탠드", "장작 바구니", "밖으로",
  ];
}

async function gotoJourney(engineName, browser, viewport, room, tag) {
  const context = await browser.newContext({
    viewport, deviceScaleFactor: 2, hasTouch: true, isMobile: engineName === "chromium" ? true : undefined, storageState: room.states[0],
  });
  context.setDefaultTimeout(10_000);
  await context.addInitScript(() => localStorage.setItem("tadaktadak:living-room-guide", "seen"));
  const page = await context.newPage();
  const map = createRoomMap(room.count);
  const me = NAMES[0];
  const friend = room.shelf.find((n) => n !== me);
  const opener = page.getByRole("button", { name: GOTO, exact: true });
  const list = page.getByRole("dialog", { name: GOTO, exact: true });
  const item = (name) => list.getByRole("button", { name, exact: true });
  const arrivedAt = async (target) => standsAt(map, target, await heroOf(page));
  try {
    await page.goto(`${base}/rooms/${room.id}`);
    await page.locator(".winter-room__viewport").waitFor();

    // 여는 버튼과 목록: 이름·역할·크기·순서, 처음 초점, 닫기와 Esc 뒤 초점.
    {
      const view = await page.locator(".winter-room__viewport").boundingBox();
      const box = await opener.boundingBox();
      const popup = await opener.getAttribute("aria-haspopup");
      await opener.tap();
      await list.waitFor();
      const lists = await list.getByRole("list").count();
      const labels = await list.getByRole("listitem").getByRole("button").allTextContents();
      const expected = gotoNames(room, me);
      const order = labels.length === expected.length && labels.every((l, i) => (typeof expected[i] === "string" ? l === expected[i] : expected[i].test(l)));
      const sizes = await list.getByRole("button").evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect()).map((r) => [r.width, r.height]));
      const initial = await focused(page);
      const onTop = await dialogOnTop(page, list);
      await list.evaluate((d) => { d.scrollTop = 0; });
      await page.screenshot({ path: join(shots, `${tag}-goto-list.png`) });
      await list.getByRole("button", { name: "닫기", exact: true }).tap();
      await noDialog(page);
      const afterClose = await focused(page);
      await opener.tap();
      await list.waitFor();
      await page.keyboard.press("Escape");
      await noDialog(page);
      const afterEsc = await focused(page);
      const still = await heroOf(page);
      check(`${tag} 바로가기: 여는 버튼(aria-haspopup=dialog) 44px·지도와 안 겹침, 목록 창 '${GOTO}'·목록 역할, 항목 ${expected.length}개(내 양말 먼저, 친구 양말 이름, 나가는 곳까지) 44px, 처음 초점은 내 양말, 버튼을 패드가 가리지 않음, 닫기·Esc 뒤 초점은 여는 버튼, 캐릭터 그대로`,
        box.width >= 44 && box.height >= 44 && !intersects(box, view) && popup === "dialog" && lists === 1 && order
          && sizes.every(([w, h]) => w >= 44 && h >= 44) && initial === `BUTTON:${expected[0]}` && onTop
          && afterClose === `BUTTON:${GOTO}` && afterEsc === `BUTTON:${GOTO}` && JSON.stringify(still) === JSON.stringify(SPAWN),
        { box, popup, lists, labels, sizes: sizes.filter(([w, h]) => w < 44 || h < 44), initial, onTop, afterClose, afterEsc, still });
    }

    // 내 양말: 한 칸씩 걸어가 바라보고, 초점은 A, 도착 알림, A 탭으로 내 양말 창.
    {
      const name = `${me}의 양말 (나)`;
      const target = { stocking: room.shelf.indexOf(me) };
      await opener.tap();
      const trail = await trailWhile(page, () => item(name).tap());
      const focus = await focused(page);
      const arrived = await arrivedAt(target);
      const live = await liveText(page);
      const aNamed = await page.getByRole("button", { name: examineName(name), exact: true }).count();
      await page.screenshot({ path: join(shots, `${tag}-goto-arrived.png`) });
      await page.locator(".winter-room__examine").tap();
      const opened = await page.getByRole("dialog", { name: `내 양말 · ${me}`, exact: true }).waitFor().then(() => true, () => false);
      await page.getByRole("dialog", { name: `내 양말 · ${me}`, exact: true }).getByRole("button", { name: "닫기", exact: true }).tap();
      await noDialog(page);
      check(`${tag} 바로가기: 내 양말을 고르면 목록이 닫히고 초점은 A, ${trail.tiles.length - 1}칸을 한 칸씩 걸어(순간이동 없음) 그 양말을 바라보고, 알림 '${name} 앞에 도착', A 탭으로 내 양말 창`,
        !trail.timeout && trail.adjacent && trail.tiles.length > 3 && focus.startsWith("BUTTON:A살펴보기") && arrived
          && live === `${name} 앞에 도착` && aNamed === 1 && opened,
        { trail, focus, arrived, live, aNamed, opened });
    }

    // 친구 양말: A 탭으로 카드 쓰기 창.
    {
      const name = `${friend}의 양말`;
      const target = { stocking: room.shelf.indexOf(friend) };
      await opener.tap();
      const trail = await trailWhile(page, () => item(name).tap());
      const arrived = await arrivedAt(target);
      const live = await liveText(page);
      await page.locator(".winter-room__examine").tap();
      const composer = page.locator("dialog.card-composer[open]", { hasText: friend });
      const opened = await composer.waitFor().then(() => true, () => false);
      await composer.getByRole("button", { name: "닫기", exact: true }).tap();
      await noDialog(page);
      check(`${tag} 바로가기: 친구 양말(${friend})을 고르면 걸어가 바라보고 알림 '${name} 앞에 도착', A 탭으로 카드 쓰기 창`,
        !trail.timeout && trail.adjacent && arrived && live === `${name} 앞에 도착` && opened, { trail, arrived, live, opened });
    }

    // 걷는 중 끊기: 패드 탭, 그리고 목록을 다시 열기(창 열기). 둘 다 그 자리에서 멈추고 도착하지 않는다.
    {
      const stops = {};
      for (const how of ["pad", "dialog"]) {
        await opener.tap();
        await item("장작 바구니").tap();
        await page.waitForTimeout(450);
        if (how === "pad") await touchDriver(page).press("up");
        else {
          await opener.tap();
          await list.waitFor();
        }
        await page.waitForTimeout(200);
        const cut = await heroOf(page);
        await page.waitForTimeout(900);
        const later = await heroOf(page);
        if (how === "dialog") {
          await list.getByRole("button", { name: "닫기", exact: true }).tap();
          await noDialog(page);
          await page.waitForTimeout(450);
        }
        const after = await heroOf(page);
        stops[how] = { cut, later, after, arrived: await arrivedAt("logs"), live: await liveText(page) };
      }
      const held = (s) => JSON.stringify(s.cut) === JSON.stringify(s.later) && JSON.stringify(s.later) === JSON.stringify(s.after)
        && !s.arrived && !s.live.includes("도착");
      check(`${tag} 바로가기: 걷는 중 패드를 탭하거나 창(목록)을 열면 그 자리에서 멈추고 다시 걷지 않음`, held(stops.pad) && held(stops.dialog), stops);
    }

    // 밖으로: 걸어가 아래를 보고, A 탭이면 창 없이 마당으로 나간다. 현관문으로 돌아와 매트에서 다시 아래(앞쪽 벽)를 본다.
    {
      await opener.tap();
      const trail = await trailWhile(page, () => item("밖으로").tap());
      const arrived = await arrivedAt("exit");
      const live = await liveText(page);
      await page.locator(".winter-room__examine").tap();
      const out = await page.locator(".winter-room__viewport[data-map='yard']").waitFor().then(() => true, () => false);
      const dialogs = await page.locator("dialog[open]").count();
      const outside = await heroOf(page);
      const outLive = await liveText(page);
      await touchDriver(page).press("up");
      await page.locator(".winter-room__examine").tap();
      await page.locator(".winter-room__viewport[data-map='room']").waitFor();
      await touchDriver(page).press("down");
      check(`${tag} 바로가기: 밖으로를 고르면 매트까지 걸어가 아래를 보고 알림 '밖으로 앞에 도착', A 탭이면 창 없이 마당의 현관문 앞(아래를 봄)과 알림 '마당으로 나왔어요'`,
        !trail.timeout && trail.adjacent && arrived && live === "밖으로 앞에 도착" && out && dialogs === 0
          && JSON.stringify(outside) === JSON.stringify(YARD.spawn) && outLive === "마당으로 나왔어요",
        { trail, arrived, live, out, dialogs, outside, outLive });
    }

    // 막혔어요: 매트에서 아래(앞쪽 벽)를 탭할 때마다 한 번씩 알리고(같은 문장도 다시 읽게 바뀜), 누르고 있어도 한 번만 알린다.
    {
      const changes = () => page.evaluate(() => {
        const live = document.querySelector("[aria-live='polite']");
        window.__liveChanges = 0;
        new MutationObserver(() => window.__liveChanges++).observe(live, { childList: true, subtree: true, characterData: true });
      });
      await touchDriver(page).press("down");
      await page.waitForTimeout(150);
      const first = await page.locator(LIVE).textContent();
      await touchDriver(page).press("down");
      await page.waitForTimeout(150);
      const second = await page.locator(LIVE).textContent();
      await changes();
      await page.keyboard.down(KEYS.down);
      await page.waitForTimeout(800);
      await page.keyboard.up(KEYS.down);
      await page.waitForTimeout(150);
      const heldChanges = await page.evaluate(() => window.__liveChanges);
      const heldText = await liveText(page);
      await touchDriver(page).press("up");
      await page.waitForTimeout(250);
      const moved = await liveText(page);
      check(`${tag} 바로가기: 막힌 쪽을 탭하면 '막혔어요'를 누를 때마다 다시 알리고, 1초 가까이 누르고 있으면 한 번만 알림, 걸으면 알림이 사라짐`,
        first.replaceAll("​", "") === "막혔어요" && second.replaceAll("​", "") === "막혔어요" && first !== second
          && heldChanges === 1 && heldText === "막혔어요" && moved === "",
        { first, second, heldChanges, heldText, moved });
    }
  } finally {
    await context.close();
  }

  // 동작 줄이기와 키보드: 여는 버튼을 Enter로 열고 Esc로 닫은 뒤, 트리를 Enter로 고르면 걷기 없이 바로 옮겨지고 Enter(A)로 트리 창.
  const reduced = await browser.newContext({ viewport, deviceScaleFactor: 2, reducedMotion: "reduce", storageState: room.states[0] });
  await reduced.addInitScript(() => localStorage.setItem("tadaktadak:living-room-guide", "seen"));
  const rpage = await reduced.newPage();
  try {
    await rpage.goto(`${base}/rooms/${room.id}`);
    await rpage.locator(".winter-room__viewport").waitFor();
    const ropener = rpage.getByRole("button", { name: GOTO, exact: true });
    const rlist = rpage.getByRole("dialog", { name: GOTO, exact: true });
    await ropener.focus();
    await rpage.keyboard.press("Enter");
    await rlist.waitFor();
    await rpage.keyboard.press("Escape");
    await noDialog(rpage);
    const afterEsc = await focused(rpage);
    await rpage.keyboard.press("Enter");
    await rlist.waitFor();
    await rlist.getByRole("button", { name: "트리", exact: true }).focus();
    const trail = await trailWhile(rpage, () => rpage.keyboard.press("Enter"));
    const hero = await heroOf(rpage);
    const focus = await focused(rpage);
    const live = await liveText(rpage);
    await rpage.keyboard.press("Enter");
    const opened = await rpage.getByRole("dialog", { name: "트리", exact: true }).waitFor().then(() => true, () => false);
    const dialogs = await rpage.locator("dialog[open]").count();
    check(`${tag} 바로가기(동작 줄이기·키보드): Enter로 열고 Esc로 닫으면 초점은 여는 버튼, 트리를 Enter로 고르면 걷지 않고 바로 트리 앞(${trail.tiles.length}칸 기록), 초점은 A, 알림 '트리 앞에 도착', Enter로 트리 창 하나`,
      afterEsc === `BUTTON:${GOTO}` && !trail.timeout && trail.tiles.length <= 2 && standsAt(map, "tree", hero)
        && focus.startsWith("BUTTON:A살펴보기") && live === "트리 앞에 도착" && opened && dialogs === 1,
      { afterEsc, trail, hero, focus, live, opened, dialogs });
  } finally {
    await reduced.close();
  }
}

// 바로가기와 바뀌는 참여자(방장, 터치, 3명 방). 방장만 있는 방을 처음에 한 번 만들고, 조합마다 친구 둘을 API로 들여
// 여정 안에서 모두 내보낸다. 첫째, 첫 양말을 고르고 걷는 동안 A를 계속 탭(과 화면 읽기의 두 번 탭인 click)해도 지나가는
// 다른 양말이 열리지 않는다. 둘째, 고른 친구 앞 칸의 친구를 걷는 중에 내보내 양말 칸이 바뀌어도 같은 친구 앞에 도착해 그 친구의
// 카드 쓰기 창을 연다. 셋째, 고른 친구를 걷는 중에 내보내면 멈추고 찾을 수 없다고 알린다.
const OWNER = "다람쥐";

async function prepareKickRoom() {
  const owner = await playwright.request.newContext({ baseURL: base });
  const created = await owner.post("/api/rooms", { data: { name: OWNER } });
  if (created.status() >= 300) throw new Error(`방 만들기 ${created.status()}`);
  const { room } = await created.json();
  return { id: room.id, code: room.code, owner, state: await owner.storageState(), joined: 0 };
}

async function shelfOf(room) {
  const { participants } = await (await room.owner.get(`/api/rooms/${room.id}`)).json();
  return participants.map(({ id, name }) => ({ id, name }));
}

async function kick(room, participant) {
  const response = await room.owner.delete(`/api/rooms/${room.id}/participants/${participant.id}`);
  if (response.status() !== 200) throw new Error(`내보내기 ${response.status()}`);
}

// 고른 뒤 도착하거나 찾을 수 없다고 알릴 때까지: 열린 창, 글상자 이름, 알림, A 버튼(이름·aria-disabled)의 바뀜을 모두 적는다.
async function watchTrip(page) {
  await page.evaluate(() => {
    const live = document.querySelector("[aria-live='polite']");
    const a = document.querySelector(".winter-room__examine");
    const hero = document.querySelector(".winter-room__hero");
    // 고르기 전 알림(앞선 도착 등)은 끝으로 보지 않는다. 고르면 알림이 먼저 비워진다.
    let cleared = false;
    const seen = { dialogs: [], textbox: [], live: [], a: [], ended: null, clicks: [], openedEnRoute: false };
    a.addEventListener("click", () => seen.clicks.push(`${hero.dataset.tile},${hero.dataset.facing}`), { capture: true });
    const record = () => {
      const text = live.textContent.replaceAll("​", "");
      if (text === "") cleared = true;
      // 도착 알림과 같은 묶음에 열린 창은 도착 뒤 A로 연 것이다(도착과 A 풀림은 한 번에 그려진다).
      if (!seen.ended && cleared && /앞에 도착|찾을 수 없어요/.test(text)) seen.ended = text;
      if (seen.live.at(-1) !== text) seen.live.push(text);
      const name = document.querySelector(".winter-room__textbox-name")?.textContent ?? null;
      if (name !== null && seen.textbox.at(-1) !== name) seen.textbox.push(name);
      const state = `${a.textContent}|${a.getAttribute("aria-disabled")}`;
      if (seen.a.at(-1) !== state) seen.a.push(state);
      for (const d of document.querySelectorAll("dialog[open]")) {
        const label = d.getAttribute("aria-label") || d.querySelector("h2")?.textContent || d.className;
        if (!seen.dialogs.includes(label)) seen.dialogs.push(label);
        if (!seen.ended) seen.openedEnRoute = true;
      }
    };
    window.__tripObserver?.disconnect();
    window.__tripObserver = new MutationObserver(record);
    window.__tripObserver.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    window.__trip = seen;
  });
  return {
    ended: () => page.waitForFunction(() => window.__trip.ended, null, { timeout: 9000 }).then(() => true, () => false),
    seen: () => page.evaluate(() => window.__trip),
  };
}

async function gotoRosterJourney(engineName, browser, viewport, room, tag) {
  for (let i = 0; i < 2; i++) {
    const guest = await playwright.request.newContext({ baseURL: base });
    const joined = await guest.post("/api/rooms/join", { data: { code: room.code, name: `토끼${++room.joined}` } });
    if (joined.status() >= 300) throw new Error(`입장 ${joined.status()}`);
    await guest.dispose();
  }
  const context = await browser.newContext({
    viewport, deviceScaleFactor: 2, hasTouch: true, isMobile: engineName === "chromium" ? true : undefined, storageState: room.state,
  });
  context.setDefaultTimeout(10_000);
  await context.addInitScript(() => localStorage.setItem("tadaktadak:living-room-guide", "seen"));
  const page = await context.newPage();
  const opener = page.getByRole("button", { name: GOTO, exact: true });
  const list = page.getByRole("dialog", { name: GOTO, exact: true });
  const a = page.locator(".winter-room__examine");
  const label = (p) => `${p.name}의 양말${p.name === OWNER ? " (나)" : ""}`;
  // 친구 양말은 카드 쓰기 창, 내 양말은 내 양말 창. 열린 창이 그 참여자의 것인지.
  const opensFor = async (p) => {
    const dialog = p.name === OWNER
      ? page.getByRole("dialog", { name: `내 양말 · ${OWNER}`, exact: true })
      : page.locator("dialog.card-composer[open]", { hasText: p.name });
    const opened = await dialog.waitFor({ timeout: 3000 }).then(() => true, () => false);
    const others = await page.locator("dialog[open]").count();
    await closeAll();
    return opened && others === 1;
  };
  // 잘못 열린 창이 있어도 다음 판정으로 넘어가도록 열린 창을 모두 Esc로 닫는다.
  const closeAll = async () => {
    for (let i = 0; i < 5 && await page.locator("dialog[open]").count(); i++) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(100);
    }
    await noDialog(page);
  };
  const choose = async (p) => {
    await opener.tap();
    const trip = await watchTrip(page);
    await list.getByRole("button", { name: label(p), exact: true }).tap();
    return trip;
  };
  const refreshRoom = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  // 매트로 돌아가 다음 판정이 선반까지 충분히 걷게 한다.
  const backToMat = async () => {
    await opener.tap();
    await list.getByRole("button", { name: "밖으로", exact: true }).tap();
    await page.waitForFunction(() => document.querySelector("[aria-live='polite']").textContent.includes("밖으로 앞에 도착")).catch(() => {});
  };
  try {
    await page.goto(`${base}/rooms/${room.id}`);
    await page.locator(".winter-room__viewport").waitFor();
    await page.locator(".winter-room__hero").waitFor();
    let shelf = await shelfOf(room);

    // 첫째: 첫 양말까지 걷는 동안 A를 탭하고 click해도(지나가는 셋째 양말을 바라볼 때 포함) 아무것도 열리지 않는다.
    {
      const first = shelf[0];
      const trip = await choose(first);
      const box = await a.boundingBox();
      const until = Date.now() + 9000;
      for (let i = 0; Date.now() < until; i++) {
        const state = await page.evaluate(() => ({ ended: window.__trip.ended, open: document.querySelectorAll("dialog[open]").length }));
        if (state.ended || state.open) break;
        if (i % 3 === 1) await a.evaluate((b) => b.click());
        else if (i % 3 === 2) await page.keyboard.press("Enter");
        else await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      }
      const ended = await trip.ended();
      const seen = await trip.seen();
      const tapped = seen.clicks;
      const passedOther = tapped.includes("8,3,up");
      const hero = await heroOf(page);
      const arrivedName = await page.getByRole("button", { name: examineName(label(first)), exact: true }).count();
      if (!seen.dialogs.length) await a.tap();
      const opened = await opensFor(first);
      const enRoute = seen.a.slice(seen.a[0] === "A살펴보기|null" ? 1 : 0, -1);
      check(`${tag} 바로가기(3명): 첫 양말(${label(first)})까지 걷는 동안 A를 ${tapped.length}번 탭·click·Enter해도(셋째 양말을 지나며 포함) 도착 전에는 아무 창도 안 열리고, A는 '이동 중…'·aria-disabled, 글상자와 알림은 도착 전까지 비어 있다가 '${label(first)} 앞에 도착', 도착 뒤 A 탭으로 그 양말`,
        ended && passedOther && !seen.openedEnRoute && enRoute.length > 0 && enRoute.every((s) => s === "A이동 중…|true")
          && seen.a.at(-1) === `A살펴보기 · ${label(first)}|null`
          && seen.textbox.every((n) => n === label(first)) && seen.live.every((t) => t === "" || t === `${label(first)} 앞에 도착`)
          && seen.ended === `${label(first)} 앞에 도착` && hero.x === 6 && hero.y === 3 && arrivedName === 1 && opened,
        { tapped: tapped.length, passedOther, seen, hero, arrivedName, opened });
    }

    // 둘째: 친구 B를 고르고, 걷는 중 B보다 앞 칸의 친구 X를 내보낸다. B 양말이 한 칸 당겨져도 B 앞에 도착하고 A는 B를 연다.
    {
      const friends = shelf.filter((p) => p.name !== OWNER);
      const [x, b] = friends;
      await backToMat();
      const trip = await choose(b);
      await page.waitForTimeout(300);
      const before = (await trip.seen()).ended;
      await kick(room, x);
      await refreshRoom();
      const ended = await trip.ended();
      const seen = await trip.seen();
      shelf = await shelfOf(room);
      const slot = shelf.findIndex((p) => p.id === b.id);
      const hero = await heroOf(page);
      const named = await page.getByRole("button", { name: examineName(label(b)), exact: true }).count();
      await a.tap();
      const opened = await opensFor(b);
      check(`${tag} 바로가기(3명): ${label(b)}로 걷는 중 앞 칸 친구를 내보내 양말 칸이 바뀌어도 바뀐 칸(${slot})의 ${label(b)} 앞에 도착, 알림·A 이름이 그 친구, A 탭으로 그 친구의 카드 쓰기 창`,
        !before && ended && seen.ended === `${label(b)} 앞에 도착` && shelf.length === 2 && slot >= 0
          && hero.x === [6, 7][slot] && hero.y === 3 && hero.facing === "up" && named === 1 && opened && seen.dialogs.length === 0,
        { before, seen, slot, hero, named, opened });

      // 셋째: B를 다시 고르고 걷는 중 B를 내보낸다. 멈추고 알림 '<B>의 양말을 찾을 수 없어요', A는 다시 평소대로이고 B 창은 없다.
      await backToMat();
      const gone = await choose(b);
      await page.waitForTimeout(300);
      const midway = (await gone.seen()).ended;
      await kick(room, b);
      await refreshRoom();
      const cancelled = await gone.ended();
      const cut = await heroOf(page);
      await page.waitForTimeout(600);
      const later = await heroOf(page);
      const after = await gone.seen();
      const aState = await a.evaluate((e) => `${e.textContent}|${e.getAttribute("aria-disabled")}`);
      const faced = await page.locator(".winter-room__textbox-name").count() ? await page.locator(".winter-room__textbox-name").textContent() : null;
      await page.touchscreen.tap(...(await a.boundingBox().then((r) => [r.x + r.width / 2, r.y + r.height / 2])));
      await page.waitForTimeout(300);
      const openedNames = await page.locator("dialog[open]").evaluateAll((ds) => ds.map((d) => d.textContent));
      await closeAll();
      check(`${tag} 바로가기(3명): ${label(b)}로 걷는 중 그 친구를 내보내면 그 자리에서 멈추고 알림 '${b.name}의 양말을 찾을 수 없어요', A는 평소대로(aria-disabled 없음), A가 그 친구를 가리키지 않고 A 탭으로 그 친구 창이 열리지 않음`,
        !midway && cancelled && after.ended === `${b.name}의 양말을 찾을 수 없어요` && JSON.stringify(cut) === JSON.stringify(later)
          && !aState.startsWith("A이동 중") && aState.endsWith("|null")
          && faced !== label(b) && openedNames.every((t) => !t.includes(b.name)),
        { midway, after, cut, later, aState, faced, openedNames });
    }

    // 넷째: 친구 P 앞에 도착한 뒤(A를 누르기 전) P를 내보내 다음 친구 Q의 양말이 그 칸으로 당겨지면,
    // 알림이 'Q의 양말'로 바뀐 것을 알리고 A 이름도 Q다. 도착 알림의 P만 믿고 A를 눌러도 P가 아닌, 알린 Q의 창이 열린다.
    {
      for (let i = 0; i < 2; i++) {
        const guest = await playwright.request.newContext({ baseURL: base });
        const joined = await guest.post("/api/rooms/join", { data: { code: room.code, name: `토끼${++room.joined}` } });
        if (joined.status() >= 300) throw new Error(`입장 ${joined.status()}`);
        await guest.dispose();
      }
      await refreshRoom();
      shelf = await shelfOf(room);
      const [p, q] = shelf.filter((x) => x.name !== OWNER);
      await page.waitForTimeout(300);
      await backToMat();
      const trip = await choose(p);
      const arrived = await trip.ended();
      const hero = await heroOf(page);
      await kick(room, p);
      await refreshRoom();
      const shifted = await page.waitForFunction(
        (text) => document.querySelector("[aria-live='polite']").textContent.replaceAll("​", "") === text,
        `양말 주인이 바뀌었어요. 지금 앞은 ${label(q)}`, { timeout: 5000 },
      ).then(() => true, () => false);
      const named = await page.getByRole("button", { name: examineName(label(q)), exact: true }).count();
      const stayed = JSON.stringify(await heroOf(page)) === JSON.stringify(hero);
      await a.tap();
      const opened = await opensFor(q);
      check(`${tag} 바로가기(3명): ${label(p)} 앞에 도착한 뒤 A를 누르기 전에 그 친구가 나가 ${label(q)}가 그 칸으로 당겨지면 알림 '양말 주인이 바뀌었어요. 지금 앞은 ${label(q)}', A 이름도 ${label(q)}, A 탭으로 알린 그 친구의 창`,
        arrived && (await trip.seen()).ended === `${label(p)} 앞에 도착` && stayed && shifted && named === 1 && opened,
        { arrived, hero, stayed, shifted, named, opened });
    }
  } finally {
    await context.close();
    for (const p of await shelfOf(room)) if (p.name !== OWNER) await kick(room, p);
  }
}

// 동작 줄이기: 걷기 장면 없이 한 칸씩 옮긴다(캐릭터 그림이 서 있는 그림 그대로, 옮김 애니메이션 없음). 비교로 줄이지 않은 화면은 걷는 장면을 쓴다.
async function motionJourney(engineName, browser, viewport, room, tag) {
  const frames = {};
  for (const reducedMotion of ["reduce", "no-preference"]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, reducedMotion, storageState: room.states[1] });
    const page = await context.newPage();
    try {
      await page.addInitScript(() => localStorage.setItem("tadaktadak:living-room-guide", "seen"));
      await page.goto(`${base}/rooms/${room.id}`);
      await page.locator(".winter-room__viewport").waitFor();
      const sprite = () => page.locator(".winter-room__hero svg").innerHTML();
      // 출발점에서 위를 보고 서 있는 그림과, 위로 한 칸 걷는 순간의 그림을 비교한다(옆걸음은 두 장면 중 하나가 서 있는 그림이라 위로 본다).
      const standing = await sprite();
      await page.keyboard.down(KEYS.up);
      const during = await sprite();
      const transition = await page.locator(".winter-room__hero").evaluate((e) => getComputedStyle(e).transitionDuration);
      await page.keyboard.up(KEYS.up);
      const moved = (await heroOf(page)).y < SPAWN.y;
      frames[reducedMotion] = { same: standing === during, transition, moved };
    } finally {
      await context.close();
    }
  }
  const { reduce, "no-preference": normal } = frames;
  check(`${tag} 동작 줄이기: 한 칸 걸을 때 걷기 장면과 옮김 애니메이션이 없고(줄이지 않으면 걷기 장면), 한 칸은 옮김`,
    reduce.same && reduce.transition === "0s" && reduce.moved && !normal.same && normal.moved, frames);
}

// 저장소가 막힌 브라우저(localStorage 접근이 예외): 안내가 뜨고, 탭으로 닫히고, 그 뒤 걷는다. 기억할 곳이 없으니 새로 열면 다시 뜬다.
async function blockedStorageJourney(engineName, browser, viewport, room, tag) {
  const context = await browser.newContext({
    viewport, deviceScaleFactor: 2, hasTouch: true, isMobile: engineName === "chromium" ? true : undefined, storageState: room.states[0],
  });
  await context.addInitScript(() => Object.defineProperty(window, "localStorage", { get() { throw new DOMException("blocked", "SecurityError"); } }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(`${base}/rooms/${room.id}`);
    await page.getByRole("dialog", { name: GUIDE_TITLE, exact: true }).waitFor();
    await dismissControlsGuide(page);
    await touchDriver(page).press("down");
    const turned = (await heroOf(page)).facing === "down";
    await page.reload();
    const again = await page.getByRole("dialog", { name: GUIDE_TITLE, exact: true }).waitFor().then(() => true, () => false);
    check(`${tag} 저장소 차단: 안내가 뜨고 알겠어요 탭으로 닫힌 뒤 걷고, 기억할 곳이 없어 새로 열면 다시 뜸, 오류 없음`,
      turned && again && errors.length === 0, { turned, again, errors });
  } finally {
    await context.close();
  }
}

// 옷장(#116): 방장은 터치로 옷장까지 걸어가 A를 탭하고, 견본을 골라 미리 입혀 보고(닫기·Esc면 원래 색), 입기로 저장한다.
// 저장한 색은 캐릭터와 내 양말에 입혀지고 새로고침 뒤에도 남으며, 열어 둔 친구 화면의 선반에도 3초 다시 읽기로 보인다.
// 친구는 키보드로 옷장을 열고 Tab·Enter로 고른 뒤 Esc로 원래 색에 돌아온다. 판정은 features/game-living-room.md의 game-wardrobe다.
const WARDROBE_PICKS = ["mint", "lavender", "navy", "coral", "lemon", "berry"];
const lightOf = (color) => HERO_COLORS[color].tint[0];
const fills = (page, selector) => page.locator(`${selector} path`).evaluateAll((paths) => [...new Set(paths.map((p) => p.getAttribute("fill")))]);
const wears = async (page, color) => (await fills(page, ".winter-room__hero svg")).includes(lightOf(color));
// 그 참여자의 양말(선반 위 그 사람 칸)만 본다. 다른 사람 양말이 그 색이 되어도 통과하지 않게.
const stockingOf = (id) => `.winter-room__tiles [data-participant-id="${id}"]`;
const stockingHas = async (page, id, color) => (await fills(page, stockingOf(id))).includes(lightOf(color));
const othersOf = (page, ids) => Promise.all(ids.map((id) => fills(page, stockingOf(id)).then((f) => f.join())));
// 선택 표시와 초점 표시를 견주는 견본의 테두리 모양.
const ringOf = (locator) => locator.evaluate((e) => {
  const s = getComputedStyle(e);
  return `${s.outlineStyle} ${s.outlineColor} ${s.outlineWidth} ${s.outlineOffset} | ${s.boxShadow}`;
});
// 창은 close()로 바로 닫히고 닫기 이벤트(원래 색으로 돌리기)는 그 뒤에 온다. 옷장 창 요소가 사라질 때까지 기다린다.
const gone = (page) => page.locator(".winter-room__wardrobe").waitFor({ state: "detached" });
// saved: 저장된 색(null이면 기본 색), fallback: 선반 순서의 기본 색, label: 눌려 있을 견본의 이름.
async function colorsOf(room, member) {
  const { me, participants } = await (await room.members[member].get(`/api/rooms/${room.id}`)).json();
  const fallback = colorOf(null, participants.findIndex(({ id }) => id === me.id));
  const defaultLabel = `기본 색 · ${HERO_COLORS[fallback].name}`;
  return {
    id: me.id, others: participants.filter(({ id }) => id !== me.id).map(({ id }) => id),
    saved: me.color, fallback, worn: me.color ?? fallback, participants, defaultLabel,
    label: me.color ? HERO_COLORS[me.color].name : defaultLabel,
    labels: [defaultLabel, ...HERO_COLOR_IDS.map((c) => HERO_COLORS[c].name)],
  };
}
const ornamentFill = (page, id, color) => page.waitForFunction(([id, hex]) => [...document.querySelectorAll(`.tree-decorations [data-decoration-id="${id}"] path`)]
  .some((p) => p.getAttribute("fill") === hex), [id, lightOf(color)], { timeout: 8000 });

async function wardrobeJourney(engineName, browser, viewport, room, tag) {
  const owner = await browser.newContext({
    viewport, deviceScaleFactor: 2, hasTouch: true, isMobile: engineName === "chromium" ? true : undefined, storageState: room.states[0],
  });
  const friend = await browser.newContext({ viewport, deviceScaleFactor: 2, storageState: room.states[1] });
  for (const context of [owner, friend]) {
    context.setDefaultTimeout(10_000);
    await context.addInitScript(() => localStorage.setItem("tadaktadak:living-room-guide", "seen"));
  }
  const page = await owner.newPage();
  const watcher = await friend.newPage();
  const map = createRoomMap(room.count);
  const wardrobe = page.getByRole("dialog", { name: "옷장", exact: true });
  const swatch = (dialog, color) => dialog.getByRole("button", { name: HERO_COLORS[color].name, exact: true });
  try {
    const before = await colorsOf(room, 0);
    const taken = new Set(before.participants.map(({ color }, index) => colorOf(color, index)));
    const [kept, trial] = WARDROBE_PICKS.filter((color) => !taken.has(color));
    await watcher.goto(`${base}/rooms/${room.id}`);
    await watcher.locator(".winter-room__viewport").waitFor();
    await page.goto(`${base}/rooms/${room.id}`);
    await page.locator(".winter-room__viewport").waitFor();

    const open = async () => {
      await walkTo(touchDriver(page), map, spotOf(map, "wardrobe"));
      await page.getByRole("button", { name: examineName("옷장"), exact: true }).tap();
      await wardrobe.waitFor();
    };
    await open();
    await page.screenshot({ path: join(shots, `${tag}-wardrobe-open.png`) });
    // 견본 25개(첫 칸 `기본 색 · <색>`과 24색): 이름(화면 읽기 프로그램이 읽는 이름)이 순서대로 있고, 모두 44px 이상이며, 창을 스크롤하지 않아도
    // 화면 안에 있고 패드·지도가 덮지 않는다. 입기·닫기도 같다. 처음 초점과 눌린 견본은 지금 입은 색(고르지 않았으면 기본 색 칸)이다.
    const grid = await wardrobe.locator("button").evaluateAll((buttons) => buttons.map((b) => {
      const r = b.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return {
        name: b.getAttribute("aria-label") ?? b.textContent.trim(), pressed: b.getAttribute("aria-pressed"), width: r.width, height: r.height,
        visible: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth, onTop: top === b || b.contains(top),
      };
    }));
    const swatches = grid.slice(0, 25);
    const layout = {
      names: JSON.stringify(swatches.map(({ name }) => name)) === JSON.stringify(before.labels),
      big: swatches.every(({ width, height }) => width >= 44 && height >= 44),
      visible: grid.every(({ visible, onTop }) => visible && onTop),
      actions: JSON.stringify(grid.slice(25).map(({ name }) => name)) === JSON.stringify(["입기", "닫기"]),
      pressed: swatches.filter(({ pressed }) => pressed === "true").map(({ name }) => name),
      focus: await focused(page),
    };
    check(`${tag} 옷장: 옷장 앞에서 A를 탭하면 기본 색 칸과 24색 견본(색 이름, 44px 이상), 입기·닫기가 스크롤 없이 화면 안에 패드에 가리지 않고 보이며, 지금 입은 견본(${before.label})이 눌려 있고 처음 초점`,
      layout.names && layout.big && layout.visible && layout.actions
        && JSON.stringify(layout.pressed) === JSON.stringify([before.label]) && layout.focus === `BUTTON:${before.label}`,
      layout);

    // 미리 입혀 보기 → 닫기 탭이면 원래 색, Esc여도 원래 색. 저장 요청이 없고 초점은 A로 돌아온다.
    const posts = [];
    page.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith("/color")) posts.push(r.url()); });
    await swatch(wardrobe, trial).tap();
    const preview = {
      dialog: (await fills(page, ".winter-room__wardrobe-preview svg")).includes(lightOf(trial)),
      hero: await wears(page, trial),
      status: (await wardrobe.getByRole("status").textContent()).trim() === `고른 색: ${HERO_COLORS[trial].name}`,
    };
    await page.screenshot({ path: join(shots, `${tag}-wardrobe-preview.png`) });
    await wardrobe.getByRole("button", { name: "닫기", exact: true }).tap();
    await gone(page);
    const closed = { hero: await wears(page, before.worn) && !(await wears(page, trial)), focus: await focused(page) };
    await page.getByRole("button", { name: examineName("옷장"), exact: true }).tap();
    await swatch(wardrobe, trial).tap();
    await page.keyboard.press("Escape");
    await gone(page);
    const escaped = { hero: await wears(page, before.worn) && !(await wears(page, trial)), focus: await focused(page) };
    const unsaved = (await colorsOf(room, 0)).saved === before.saved && posts.length === 0;
    check(`${tag} 옷장: 견본을 탭하면 창 안 캐릭터와 거실 캐릭터에 바로 입혀지고, 닫기 탭·Esc면 원래 색으로 돌아오며 저장하지 않고 초점은 A`,
      Object.values(preview).every(Boolean) && closed.hero && escaped.hero && unsaved
        && /^BUTTON:A ?살펴보기/.test(closed.focus) && /^BUTTON:A ?살펴보기/.test(escaped.focus),
      { preview, closed, escaped, unsaved });

    // 입기: 저장되고 캐릭터와 내 양말이 그 색, 초점은 A. 열어 둔 친구 화면의 선반과 내가 단 트리 장식에도 몇 초 안에 보인다. 새로고침해도 남는다.
    const ornament = crypto.randomUUID();
    await room.members[0].post(`/api/rooms/${room.id}/decorations`, { data: { id: ornament, kind: "ball", x: 100, y: 75 } });
    const ornamentBefore = await ornamentFill(watcher, ornament, before.worn).then(() => true, () => false);
    const shelfBefore = await stockingHas(page, before.id, kept) || await stockingHas(watcher, before.id, kept);
    const othersBefore = await othersOf(watcher, before.others);
    await page.getByRole("button", { name: examineName("옷장"), exact: true }).tap();
    await swatch(wardrobe, kept).tap();
    const saved = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/color"));
    await wardrobe.getByRole("button", { name: "입기", exact: true }).tap();
    const status = (await saved).status();
    const started = Date.now();
    await gone(page);
    const worn = { hero: await wears(page, kept), shelf: await stockingHas(page, before.id, kept), focus: await focused(page), api: (await colorsOf(room, 0)).saved };
    const seen = await watcher.waitForFunction(([selector, hex]) => [...document.querySelectorAll(`${selector} path`)].some((p) => p.getAttribute("fill") === hex),
      [stockingOf(before.id), lightOf(kept)], { timeout: 8000 }).then(() => (Date.now() - started) / 1000, () => null);
    const othersKept = JSON.stringify(await othersOf(watcher, before.others)) === JSON.stringify(othersBefore);
    const recolored = await ornamentFill(watcher, ornament, kept).then(() => (Date.now() - started) / 1000, () => null);
    await page.screenshot({ path: join(shots, `${tag}-wardrobe-worn.png`) });
    await page.reload();
    await page.locator(".winter-room__viewport").waitFor();
    const reloaded = { hero: await wears(page, kept), shelf: await stockingHas(page, before.id, kept) };
    check(`${tag} 옷장: 입기 탭이면 저장(${status})되고 캐릭터와 내 양말이 그 색, 초점은 A, 친구 화면의 내 양말(다른 양말은 그대로)에 ${seen?.toFixed(1)}초, 내 트리 장식에 ${recolored?.toFixed(1)}초 만에 보이고, 새로고침 뒤에도 그 색`,
      status === 200 && !shelfBefore && ornamentBefore && worn.hero && worn.shelf && /^BUTTON:A ?살펴보기/.test(worn.focus) && worn.api === kept
        && seen !== null && seen < 6 && othersKept && recolored !== null && recolored < 6 && reloaded.hero && reloaded.shelf,
      { status, shelfBefore, ornamentBefore, worn, seen, othersKept, recolored, reloaded });

    // 기본 색 칸: 고른 색이 눌려 있고, 기본 색 칸을 탭하면 기본 색이 입혀지고, 입기면 저장 값이 null(고르지 않음)이 되며
    // 캐릭터·내 양말·친구 화면의 내 장식이 선반 순서의 기본 색으로 돌아간다.
    await open();
    const keptPressed = await swatch(wardrobe, kept).getAttribute("aria-pressed");
    await wardrobe.getByRole("button", { name: before.defaultLabel, exact: true }).tap();
    const defaultPicked = {
      pressed: await wardrobe.getByRole("button", { name: before.defaultLabel, exact: true }).getAttribute("aria-pressed"),
      hero: await wears(page, before.fallback),
      status: (await wardrobe.getByRole("status").textContent()).trim() === `고른 색: ${before.defaultLabel}`,
    };
    const cleared = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/color"));
    await wardrobe.getByRole("button", { name: "입기", exact: true }).tap();
    const clearedBody = (await cleared).request().postDataJSON();
    const resetAt = Date.now();
    await gone(page);
    const reverted = { api: (await colorsOf(room, 0)).saved, hero: await wears(page, before.fallback), shelf: await stockingHas(page, before.id, before.fallback) };
    const ornamentBack = await ornamentFill(watcher, ornament, before.fallback).then(() => (Date.now() - resetAt) / 1000, () => null);
    await room.members[0].delete(`/api/rooms/${room.id}/decorations/${ornament}`);
    check(`${tag} 옷장: 기본 색 칸을 탭하고 입기면 null을 저장하고 캐릭터·내 양말이 기본 색(${HERO_COLORS[before.fallback].name}), 친구 화면의 내 장식도 ${ornamentBack?.toFixed(1)}초 만에 기본 색`,
      keptPressed === "true" && Object.values(defaultPicked).every((v) => v === true || v === "true") && clearedBody.color === null
        && reverted.api === null && reverted.hero && reverted.shelf && ornamentBack !== null && ornamentBack < 6,
      { keptPressed, defaultPicked, clearedBody, reverted, ornamentBack });

    // 키보드(친구): 방향키로 걸어가 Space로 열고, 초점은 친구가 입은 색, Tab으로 다음 견본, Enter로 고르면 미리 입혀지고 Esc면 원래 색.
    const mine = await colorsOf(room, 1);
    await walkTo(keyboardDriver(watcher), map, spotOf(map, "wardrobe"));
    await watcher.keyboard.press(" ");
    const keyboardWardrobe = watcher.getByRole("dialog", { name: "옷장", exact: true });
    await keyboardWardrobe.waitFor();
    const first = await focused(watcher);
    const pressedSwatch = keyboardWardrobe.locator('[aria-pressed="true"]');
    const ringFocused = await ringOf(pressedSwatch);
    // 다음 견본으로 Tab. 지금 입은 색과 같은 색의 칸이면 미리 입혀도 달라 보이지 않으므로 한 칸 더 간다.
    let at = mine.labels.indexOf(mine.label);
    let next;
    do {
      at += 1;
      await watcher.keyboard.press("Tab");
      next = HERO_COLOR_IDS[at - 1];
    } while (next === mine.worn);
    const tabbed = await focused(watcher);
    const ringBlurred = await ringOf(pressedSwatch);
    const ringOther = await ringOf(keyboardWardrobe.locator(":focus"));
    await watcher.keyboard.press("Enter");
    const picked = await swatch(keyboardWardrobe, next).getAttribute("aria-pressed");
    const previewed = await wears(watcher, next);
    await watcher.keyboard.press("Escape");
    await gone(watcher);
    const restored = await wears(watcher, mine.worn) && !(await wears(watcher, next));
    const back = await focused(watcher);
    check(`${tag} 옷장 키보드: Space로 열면 초점은 입은 색, Tab으로 다음 견본, Enter로 고르면 미리 입혀지고, Esc면 원래 색이고 초점은 A`,
      first === `BUTTON:${mine.label}` && tabbed === `BUTTON:${HERO_COLORS[next].name}` && picked === "true" && previewed
        && restored && /^BUTTON:A ?살펴보기/.test(back) && (await colorsOf(room, 1)).saved === mine.saved,
      { first, tabbed, picked, previewed, restored, back });
    check(`${tag} 옷장 키보드: 눌린(입은) 견본에 초점이 있을 때와 없을 때 테두리가 다르고, 초점만 있는 견본과도 다르다`,
      ringFocused !== ringBlurred && ringOther !== ringBlurred && ringOther !== ringFocused, { ringFocused, ringBlurred, ringOther });

    // 창 안 닫기에서 Enter를 누른 채 있으면: 창이 닫히고 초점이 A로 와도 자동 반복이 A를 눌러 다시 열지 않는다. 가구 대화창도 같다.
    const holdEnterOnClose = async (dialog) => {
      await dialog.getByRole("button", { name: "닫기", exact: true }).focus();
      await watcher.keyboard.down("Enter");
      await watcher.waitForFunction(() => !document.querySelector("dialog[open]"));
      for (let i = 0; i < 4; i++) {
        await watcher.keyboard.down("Enter");
        await watcher.waitForTimeout(60);
      }
      await watcher.waitForTimeout(300);
      const reopened = await watcher.locator("dialog[open]").count();
      await watcher.keyboard.up("Enter");
      await watcher.waitForTimeout(100);
      return { reopened, afterUp: await watcher.locator("dialog[open]").count(), focus: await focused(watcher) };
    };
    await watcher.keyboard.press(" ");
    await keyboardWardrobe.waitFor();
    const heldWardrobe = await holdEnterOnClose(keyboardWardrobe);
    await gone(watcher);
    await walkTo(keyboardDriver(watcher), map, spotOf(map, "armchair"));
    await watcher.keyboard.press(" ");
    const armchair = watcher.getByRole("dialog", { name: "안락의자", exact: true });
    await armchair.waitFor();
    const heldArmchair = await holdEnterOnClose(armchair);
    check(`${tag} 키보드: 옷장·안락의자 창의 닫기에서 Enter를 누른 채 있어도 닫힌 뒤 자동 반복이 A로 창을 다시 열지 않고, 초점은 A`,
      [heldWardrobe, heldArmchair].every(({ reopened, afterUp, focus }) => reopened === 0 && afterUp === 0 && /^BUTTON:A ?살펴보기/.test(focus)),
      { heldWardrobe, heldArmchair });
  } finally {
    await owner.close();
    await friend.close();
  }
}

// 옷장과 바뀌는 참여자(바로가기 3명 방을 다시 쓴다). 친구 둘을 들이고 셋째(브라우저, 터치)가 옷장을 연다.
// 첫째, 기본 색 칸을 미리 입힌 채 앞사람이 나가 선반 자리가 당겨지면 창 안 미리보기와 거실 캐릭터가 모두 새 기본 색이다.
// 둘째, 입기 요청이 응답 없이 멈추면 10초 안팎에 저장하지 못했다고 알리고 닫기·Esc로 나갈 수 있다.
// 셋째, 입기 요청이 서버에 닿은 뒤 응답이 늦는 사이 내보내져 들어갈 수 없는 화면이 되면, 늦게 온 응답이 거실을 되살리지 않는다.
async function wardrobeRosterJourney(engineName, browser, viewport, room, tag) {
  const guests = [];
  for (let i = 0; i < 3; i++) {
    const guest = await playwright.request.newContext({ baseURL: base });
    const joined = await guest.post("/api/rooms/join", { data: { code: room.code, name: `토끼${++room.joined}` } });
    if (joined.status() >= 300) throw new Error(`입장 ${joined.status()}`);
    guests.push({ context: guest, ...(await joined.json()).me });
  }
  const context = await browser.newContext({
    viewport, deviceScaleFactor: 2, hasTouch: true, isMobile: engineName === "chromium" ? true : undefined, storageState: await guests[1].context.storageState(),
  });
  context.setDefaultTimeout(10_000);
  await context.addInitScript(() => localStorage.setItem("tadaktadak:living-room-guide", "seen"));
  const page = await context.newPage();
  const wardrobe = page.getByRole("dialog", { name: "옷장", exact: true });
  const defaultOf = (slot) => `기본 색 · ${HERO_COLORS[colorOf(null, slot)].name}`;
  const open = async () => {
    await page.getByRole("button", { name: examineName("옷장"), exact: true }).tap();
    await wardrobe.waitFor();
  };
  try {
    await page.goto(`${base}/rooms/${room.id}`);
    await page.locator(".winter-room__viewport").waitFor();
    const map = createRoomMap(3);
    await walkTo(touchDriver(page), map, spotOf(map, "wardrobe"));
    await open();
    await wardrobe.getByRole("button", { name: HERO_COLORS.mint.name, exact: true }).tap();
    await wardrobe.getByRole("button", { name: defaultOf(2), exact: true }).tap();
    await kick(room, guests[0]);
    const moved = await wardrobe.getByRole("button", { name: defaultOf(1), exact: true }).waitFor({ timeout: 8000 }).then(() => true, () => false);
    const fallback = colorOf(null, 1);
    const after = {
      moved,
      pressed: await wardrobe.getByRole("button", { name: defaultOf(1), exact: true }).getAttribute("aria-pressed"),
      dialog: (await fills(page, ".winter-room__wardrobe-preview svg")).includes(lightOf(fallback)),
      hero: await wears(page, fallback) && !(await wears(page, colorOf(null, 2))),
    };
    check(`${tag} 옷장(3명): 기본 색 칸을 미리 입힌 채 앞사람이 나가 선반 자리가 당겨지면, 창 안 미리보기와 거실 캐릭터가 모두 새 기본 색(${HERO_COLORS[fallback].name})`,
      after.moved && after.pressed === "true" && after.dialog && after.hero, after);

    // 응답 없이 멈춘 입기: 10초 제한 뒤 알림, 닫기 버튼이 다시 눌리고 Esc로 닫힌다.
    await page.route("**/api/rooms/*/color", () => {});
    await wardrobe.getByRole("button", { name: HERO_COLORS.lime.name, exact: true }).tap();
    const stalledAt = Date.now();
    await wardrobe.getByRole("button", { name: "입기", exact: true }).tap();
    const alerted = await wardrobe.getByRole("alert").waitFor({ timeout: 14_000 }).then(() => (Date.now() - stalledAt) / 1000, () => null);
    const closable = await wardrobe.getByRole("button", { name: "닫기", exact: true }).isEnabled();
    await page.keyboard.press("Escape");
    const escaped = await page.locator(".winter-room__wardrobe").waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    check(`${tag} 옷장(3명): 입기 요청이 멈추면 ${alerted?.toFixed(1)}초 만에 저장하지 못했다고 알리고, 닫기가 다시 눌리며 Esc로 창이 닫힌다`,
      alerted !== null && alerted >= 9 && alerted <= 13 && closable && escaped, { alerted, closable, escaped });

    // 늦은 입기 응답을 붙잡아 두는 길. 서버에는 닿고(저장됨) 응답만 늦는다.
    const holdSave = async () => {
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      let reached;
      const atServer = new Promise((resolve) => { reached = resolve; });
      await page.route("**/api/rooms/*/color", async (route) => {
        const response = await route.fetch();
        reached(response.status());
        await held;
        await route.fulfill({ response }).catch(() => {});
      });
      return { atServer, release };
    };
    // 방 상태 다시 읽기(GET /api/rooms/<id>)를 붙잡는다. 200은 그대로 넘기고, 처음 온 404는 받아 두었다가 풀어 주며,
    // 그 뒤 다시 읽기는 끝까지 답하지 않는다(다음 다시 읽기가 대신 맞춰 주지 못하게).
    const holdPolls = async () => {
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      let first;
      const captured = new Promise((resolve) => { first = resolve; });
      let caught = false;
      await page.route((url) => new URL(url).pathname === `/api/rooms/${room.id}`, async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        if (caught) return;
        const response = await route.fetch();
        if (response.status() !== 404) return route.fulfill({ response }).catch(() => {});
        caught = true;
        first(response.status());
        await held;
        await route.fulfill({ response }).catch(() => {});
      });
      return { captured, release };
    };
    // 그 뒤 다시 읽기를 답하지 않고 붙잡는다. 풀 때는 붙잡은 요청을 끊어(네트워크 오류) 다음 다시 읽기가 곧 시작되게 한다.
    const hangPolls = async () => {
      const hung = [];
      await page.route((url) => new URL(url).pathname === `/api/rooms/${room.id}`, (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        hung.push(route);
      });
      return async () => {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        for (const route of hung) await route.abort().catch(() => {});
      };
    };
    const denied = page.getByRole("heading", { name: "들어갈 수 없는 방" });
    const wardrobeGone = () => page.locator(".winter-room__wardrobe").waitFor({ state: "detached", timeout: 5000 }).then(() => true, () => false);

    // 다른 기기(방장)가 입장 코드를 바꾼 뒤 늦게 온 입기 응답: 새 코드를 받은 거실이 옛 코드로 돌아가지 않는다.
    // 입기가 진행 중인 동안에는 다른 견본을 눌러도 고른 견본과 미리보기가 바뀌지 않는다.
    const rotateSave = await holdSave();
    await open();
    await wardrobe.getByRole("button", { name: HERO_COLORS.lime.name, exact: true }).tap();
    await wardrobe.getByRole("button", { name: "입기", exact: true }).tap();
    const rotateStatus = await rotateSave.atServer;
    // aria-disabled 견본도 사람은 누를 수 있다. Playwright의 누를 수 있는지 기다림을 건너뛰고 탭한다.
    await wardrobe.getByRole("button", { name: HERO_COLORS.navy.name, exact: true }).tap({ force: true });
    const locked = {
      navyPressed: await wardrobe.getByRole("button", { name: HERO_COLORS.navy.name, exact: true }).getAttribute("aria-pressed"),
      limePressed: await wardrobe.getByRole("button", { name: HERO_COLORS.lime.name, exact: true }).getAttribute("aria-pressed"),
      disabled: await wardrobe.getByRole("button", { name: HERO_COLORS.navy.name, exact: true }).getAttribute("aria-disabled"),
      hero: await wears(page, "lime") && !(await wears(page, "navy")),
    };
    check(`${tag} 옷장(3명): 입기 요청이 진행 중이면 견본이 aria-disabled이고, 다른 견본을 눌러도 고른 견본(연두)과 미리보기가 그대로`,
      locked.navyPressed === "false" && locked.limePressed === "true" && locked.disabled === "true" && locked.hero, locked);
    const rotated = await room.owner.post(`/api/rooms/${room.id}/invite-code`, { data: { code: room.code } });
    if (rotated.status() !== 200) throw new Error(`코드 바꾸기 ${rotated.status()}`);
    const oldCode = room.code;
    room.code = (await rotated.json()).room.code;
    // 코드를 바꾼 뒤 시작한 다시 읽기 하나를 기다려 거실이 새 코드를 받게 하고, 그 뒤 다시 읽기는 붙잡아 둔다.
    const fresh = await page.waitForRequest((r) => r.method() === "GET" && new URL(r.url()).pathname === `/api/rooms/${room.id}`, { timeout: 8000 });
    await fresh.response();
    await page.waitForTimeout(200);
    const unhangRotate = await hangPolls();
    rotateSave.release();
    const rotateClosed = await wardrobeGone();
    await page.getByRole("button", { name: "초대하기" }).tap();
    const shown = (await page.locator(".room-panel--invite .room-code").textContent()).replace(/\D/g, "");
    await page.getByRole("button", { name: "닫기", exact: true }).tap();
    await unhangRotate();
    check(`${tag} 옷장(3명): 다른 기기가 입장 코드를 바꾼 뒤 늦게 온 입기 응답(${rotateStatus})이 와도 초대하기의 코드는 새 코드다`,
      rotateStatus === 200 && rotateClosed && shown === room.code && shown !== oldCode, { rotateClosed, shown: shown === room.code ? "새 코드" : shown === oldCode ? "옛 코드" : shown });

    // 같은 참여자의 둘째 기기: 개인 코드로 다른 세션을 잇고(API), 이 기기와 번갈아 색을 저장한다.
    const { personalCode } = await (await guests[1].context.get(`/api/rooms/${room.id}/personal-code`)).json();
    const deviceB = await playwright.request.newContext({ baseURL: base });
    try {
      const reentered = await deviceB.post("/api/rooms/reenter", { data: { personalCode } });
      if (reentered.status() !== 200) throw new Error(`개인 코드 재입장 ${reentered.status()}`);
      const saveOnB = async (color) => {
        const r = await deviceB.post(`/api/rooms/${room.id}/color`, { data: { color } });
        if (r.status() !== 200) throw new Error(`둘째 기기 저장 ${r.status()}`);
      };
      const myStocking = (color) => page.waitForFunction(([selector, hex]) => [...document.querySelectorAll(`${selector} path`)].some((p) => p.getAttribute("fill") === hex),
        [stockingOf(guests[1].id), lightOf(color)], { timeout: 15_000 }).then(() => true, () => false);
      const shownNow = async (color) => ({ hero: await wears(page, color), stocking: await stockingHas(page, guests[1].id, color) });

      // 가) 이 기기의 민트 저장 응답이 늦는 사이 둘째 기기가 남색을 저장하고, 이 기기가 남색을 다시 읽은 뒤 민트 응답이 와도 남색이다.
      const mintSave = await holdSave();
      await open();
      await wardrobe.getByRole("button", { name: HERO_COLORS.mint.name, exact: true }).tap();
      await wardrobe.getByRole("button", { name: "입기", exact: true }).tap();
      const mintStatus = await mintSave.atServer;
      await saveOnB("navy");
      const navyRead = await myStocking("navy");
      const unhangMint = await hangPolls();
      mintSave.release();
      const mintClosed = await wardrobeGone();
      await page.waitForTimeout(500);
      const afterMint = { mintStatus, navyRead, mintClosed, navy: await shownNow("navy"), mint: await shownNow("mint") };
      await unhangMint();
      check(`${tag} 옷장(두 기기): 민트 저장 응답이 늦는 사이 둘째 기기가 남색을 저장해 남색을 다시 읽었으면, 늦은 민트 응답이 와도 캐릭터와 내 양말은 남색`,
        mintStatus === 200 && navyRead && mintClosed && afterMint.navy.hero && afterMint.navy.stocking && !afterMint.mint.hero && !afterMint.mint.stocking, afterMint);

      // 나) 저장 전에 읽기 시작한 다시 읽기(옛 색)가 저장 성공 뒤에 와도 새로 입은 색이 그대로다.
      await myStocking("navy");
      await open();
      await wardrobe.getByRole("button", { name: HERO_COLORS.coral.name, exact: true }).tap();
      let releaseOld;
      const oldHeld = new Promise((resolve) => { releaseOld = resolve; });
      let readOld;
      const oldRead = new Promise((resolve) => { readOld = resolve; });
      let first = true;
      const laterPolls = [];
      await page.route((url) => new URL(url).pathname === `/api/rooms/${room.id}`, async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        if (!first) return void laterPolls.push(route);
        first = false;
        const response = await route.fetch();
        readOld((await response.json()).me.color);
        await oldHeld;
        await route.fulfill({ response }).catch(() => {});
      });
      const oldColor = await oldRead;
      await wardrobe.getByRole("button", { name: "입기", exact: true }).tap();
      const coralClosed = await wardrobeGone();
      releaseOld();
      await page.waitForTimeout(600);
      const afterOld = { oldColor, coralClosed, coral: await shownNow("coral"), navy: await shownNow("navy") };
      await page.unrouteAll({ behavior: "ignoreErrors" });
      for (const route of laterPolls) await route.abort().catch(() => {});
      check(`${tag} 옷장(두 기기): 저장 전에 읽은 옛 다시 읽기(${oldColor})가 산호 저장 뒤에 와도 캐릭터와 내 양말은 산호`,
        oldColor === "navy" && coralClosed && afterOld.coral.hero && afterOld.coral.stocking && !afterOld.navy.stocking, afterOld);

      // 다) 아무 견본도 고르지 않은 옷장 창은 둘째 기기가 저장한 최신 색을 따라가고, 그대로 입기를 눌러도 쓰기를 보내지 않는다.
      await open();
      const posts = [];
      const onRequest = (r) => { if (r.method() === "POST" && r.url().endsWith("/color")) posts.push(r.url()); };
      page.on("request", onRequest);
      await saveOnB("lavender");
      const followed = await wardrobe.getByRole("button", { name: HERO_COLORS.lavender.name, exact: true })
        .evaluate((b) => new Promise((resolve) => {
          const done = () => b.getAttribute("aria-pressed") === "true";
          if (done()) return resolve(true);
          const observer = new MutationObserver(() => { if (done()) { observer.disconnect(); resolve(true); } });
          observer.observe(b, { attributes: true });
          setTimeout(() => { observer.disconnect(); resolve(false); }, 15_000);
        }));
      const untouched = {
        followed,
        preview: (await fills(page, ".winter-room__wardrobe-preview svg")).includes(lightOf("lavender")),
        status: (await wardrobe.getByRole("status").textContent()).trim() === `고른 색: ${HERO_COLORS.lavender.name}`,
      };
      await wardrobe.getByRole("button", { name: "입기", exact: true }).tap();
      untouched.closed = await wardrobeGone();
      await page.waitForTimeout(300);
      page.off("request", onRequest);
      untouched.posts = posts.length;
      untouched.saved = (await (await deviceB.get(`/api/rooms/${room.id}`)).json()).me.color;
      check(`${tag} 옷장(두 기기): 고르지 않은 옷장 창은 둘째 기기가 저장한 라벤더를 따라 눌림·미리보기·고른 색 글이 바뀌고, 그대로 입기를 누르면 쓰기 없이 닫혀 저장 색은 라벤더`,
        untouched.followed && untouched.preview && untouched.status && untouched.closed && untouched.posts === 0 && untouched.saved === "lavender", untouched);

      // 라) 복구를 흉내 낸다: 방 다시 읽기는 진짜 서버 응답이되 내 색은 자두·순번 0(옛 시점)으로 바꿔 돌려준다.
      //     저장한 연두가 그 뒤 순번을 가져도 참여자·입장 코드 변경은 바로 보이고, 내 색은 정해진 끝 뒤 서버 값(자두)이다.
      const restored = (body) => {
        const mine = (p) => p.id === guests[1].id ? { ...p, color: "plum", colorRevision: 0 } : p;
        return { ...body, me: mine(body.me), participants: body.participants.map(mine) };
      };
      await page.route((url) => new URL(url).pathname === `/api/rooms/${room.id}`, async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const response = await route.fetch();
        if (response.status() !== 200) return route.fulfill({ response });
        await route.fulfill({ response, json: restored(await response.json()) });
      });
      await open();
      await wardrobe.getByRole("button", { name: HERO_COLORS.lime.name, exact: true }).tap();
      const limeAt = Date.now();
      await wardrobe.getByRole("button", { name: "입기", exact: true }).tap();
      await wardrobeGone();
      const countBefore = (await shelfOf(room)).length;
      const extra = await playwright.request.newContext({ baseURL: base });
      const extraJoined = await extra.post("/api/rooms/join", { data: { code: room.code, name: `토끼${++room.joined}` } });
      if (extraJoined.status() >= 300) throw new Error(`입장 ${extraJoined.status()}`);
      await extra.dispose();
      const rotatedAgain = await room.owner.post(`/api/rooms/${room.id}/invite-code`, { data: { code: room.code } });
      if (rotatedAgain.status() !== 200) throw new Error(`코드 바꾸기 ${rotatedAgain.status()}`);
      room.code = (await rotatedAgain.json()).room.code;
      const header = page.locator(".winter-room__header");
      const countSeen = await page.waitForFunction((n) => document.querySelector(".winter-room__header")?.textContent.includes(`참여자 ${n}명`),
        countBefore + 1, { timeout: 8000 }).then(() => (Date.now() - limeAt) / 1000, () => null);
      const limeEarly = await stockingHas(page, guests[1].id, "lime");
      await page.getByRole("button", { name: "초대하기" }).tap();
      const codeShown = (await page.locator(".room-panel--invite .room-code").textContent()).replace(/\D/g, "");
      await page.getByRole("button", { name: "닫기", exact: true }).tap();
      const plumAt = await myStocking("plum").then((ok) => ok ? (Date.now() - limeAt) / 1000 : null);
      const restoredView = { countSeen, header: (await header.textContent()).match(/참여자 \d+명/)?.[0], code: codeShown === room.code, limeEarly, plumAt, hero: await wears(page, "plum") };
      await page.unrouteAll({ behavior: "ignoreErrors" });
      check(`${tag} 옷장(복구): 저장한 순번보다 낮은 순번의 방 상태가 와도 참여자 수(${countSeen?.toFixed(1)}초)·새 입장 코드는 바로 보이고, 내 색은 ${plumAt?.toFixed(1)}초 뒤 서버 값(자두)`,
        countSeen !== null && restoredView.code && plumAt !== null && plumAt <= 16 && restoredView.hero, restoredView);

      // 마) 다시 읽기가 계속 실패하는 동안에도 덧입힌 색은 정해진 시간 뒤 끝나고, 회복한 다시 읽기(옛 순번)의 서버 값을 따른다.
      await myStocking("plum");
      const failing = [];
      await page.route((url) => new URL(url).pathname === `/api/rooms/${room.id}`, (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        failing.push(1);
        return route.abort();
      });
      await open();
      await wardrobe.getByRole("button", { name: HERO_COLORS.berry.name, exact: true }).tap();
      const berryAt = Date.now();
      await wardrobe.getByRole("button", { name: "입기", exact: true }).tap();
      await wardrobeGone();
      const berryShown = await stockingHas(page, guests[1].id, "berry");
      const overlayEnded = await myStocking("plum").then((ok) => ok ? (Date.now() - berryAt) / 1000 : null);
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await page.route((url) => new URL(url).pathname === `/api/rooms/${room.id}`, async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const response = await route.fetch();
        if (response.status() !== 200) return route.fulfill({ response });
        await route.fulfill({ response, json: restored(await response.json()) });
      });
      await page.waitForTimeout(4000);
      const recovered = { berryShown, failedReads: failing.length, overlayEnded, plum: await stockingHas(page, guests[1].id, "plum"), berry: await stockingHas(page, guests[1].id, "berry") };
      await page.unrouteAll({ behavior: "ignoreErrors" });
      check(`${tag} 옷장(복구): 다시 읽기가 계속 실패해도(${failing.length}번) 덧입힌 산딸기는 ${overlayEnded?.toFixed(1)}초 뒤 끝나고, 회복한 다시 읽기의 서버 값(자두)을 따른다`,
        berryShown && failing.length > 0 && overlayEnded !== null && overlayEnded <= 16 && recovered.plum && !recovered.berry, recovered);
    } finally {
      await deviceB.dispose();
    }

    // 내보내진 뒤의 순서 둘. 가) 늦은 입기 200이 404 다시 읽기 바로 앞에 도착해도 들어갈 수 없는 화면이 된다.
    const beforeSave = await holdSave();
    await open();
    await wardrobe.getByRole("button", { name: HERO_COLORS.mint.name, exact: true }).tap();
    await wardrobe.getByRole("button", { name: "입기", exact: true }).tap();
    const beforeStatus = await beforeSave.atServer;
    const polls = await holdPolls();
    await kick(room, guests[1]);
    const pollStatus = await polls.captured;
    beforeSave.release();
    await page.waitForTimeout(400);
    const releasedAt = Date.now();
    polls.release();
    const deniedAfter = await denied.waitFor({ timeout: 2500 }).then(() => (Date.now() - releasedAt) / 1000, () => null);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    check(`${tag} 옷장(3명): 내보내진 뒤 늦은 입기 응답(${beforeStatus})이 404 다시 읽기(${pollStatus}) 바로 앞에 와도 ${deniedAfter?.toFixed(1)}초 만에 들어갈 수 없는 화면`,
      beforeStatus === 200 && pollStatus === 404 && deniedAfter !== null, { deniedAfter });

    // 나) 들어갈 수 없는 화면이 된 뒤 늦은 입기 응답이 와도 거실을 되살리지 않는다. 셋째 친구의 새 브라우저로 본다.
    const third = await browser.newContext({
      viewport, deviceScaleFactor: 2, hasTouch: true, isMobile: engineName === "chromium" ? true : undefined, storageState: await guests[2].context.storageState(),
    });
    third.setDefaultTimeout(10_000);
    await third.addInitScript(() => localStorage.setItem("tadaktadak:living-room-guide", "seen"));
    try {
      const other = await third.newPage();
      await other.goto(`${base}/rooms/${room.id}`);
      await other.locator(".winter-room__viewport").waitFor();
      const otherMap = createRoomMap((await shelfOf(room)).length);
      await walkTo(touchDriver(other), otherMap, spotOf(otherMap, "wardrobe"));
      await other.getByRole("button", { name: examineName("옷장"), exact: true }).tap();
      const otherWardrobe = other.getByRole("dialog", { name: "옷장", exact: true });
      await otherWardrobe.waitFor();
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      let reached;
      const atServer = new Promise((resolve) => { reached = resolve; });
      await other.route("**/api/rooms/*/color", async (route) => {
        const response = await route.fetch();
        reached(response.status());
        await held;
        await route.fulfill({ response }).catch(() => {});
      });
      await otherWardrobe.getByRole("button", { name: HERO_COLORS.lime.name, exact: true }).tap();
      await otherWardrobe.getByRole("button", { name: "입기", exact: true }).tap();
      const savedStatus = await atServer;
      await kick(room, guests[2]);
      const otherDenied = other.getByRole("heading", { name: "들어갈 수 없는 방" });
      const deniedShown = await otherDenied.waitFor({ timeout: 8000 }).then(() => true, () => false);
      release();
      await other.waitForTimeout(1500);
      const late = { savedStatus, deniedShown, stillDenied: await otherDenied.isVisible(), room: await other.locator(".winter-room__viewport").count() };
      await other.unrouteAll({ behavior: "ignoreErrors" });
      check(`${tag} 옷장(3명): 입기 응답(${savedStatus})이 늦는 사이 내보내져 들어갈 수 없는 화면이 된 뒤 응답이 와도 거실을 되살리지 않는다`,
        savedStatus === 200 && deniedShown && late.stillDenied && late.room === 0, late);
    } finally {
      await third.close();
    }
  } finally {
    await context.close();
    for (const guest of guests) await guest.context.dispose();
    // 실패로 남은 친구가 있으면 내보내 다음 조합을 3명 방으로 시작한다.
    for (const p of (await shelfOf(room)).filter(({ name }) => name !== OWNER)) await kick(room, p);
  }
}

// 앞마당(#118). 판정은 features/game-living-room.md의 game-exit와 game-yard-*다.
const YARD_THINGS = [
  ["woodpile", "장작더미", "처마 밑에 장작이 차곡차곡 쌓여 있다. 맨 위에 눈이 소복하다."],
  ["snowman", "눈사람", "누군가 만들어 둔 눈사람이다. 붉은 목도리가 제법 잘 어울린다."],
  ["lamp", "가로등", "노란 불빛 아래로 눈송이가 반짝이며 내려앉는다."],
  ["mailbox", "우체통", "빨간 우체통 위에 눈이 얹혀 있다. 카드는 거실의 양말에 넣으면 된다."],
];
const YARD_HINT = "현관문 앞에서 A를 누르면 거실로 들어가요.";
const YARD_GOTO = ["현관문", "장작더미", "눈사람", "가로등", "우체통", "대문"];
// 제목(h1)과 그 제목을 이름으로 쓰는 거실 영역(section), 문서 제목.
const headings = (page) => page.evaluate(() => {
  const h1 = document.querySelector(".winter-room h1");
  const section = document.querySelector("section.winter-room");
  return { heading: h1.textContent, landmark: document.getElementById(section.getAttribute("aria-labelledby"))?.textContent, title: document.title };
});
const inYard = (page) => page.locator(".winter-room__viewport[data-map='yard']").waitFor().then(() => true, () => false);
const inRoom = (page) => page.locator(".winter-room__viewport[data-map='room']").waitFor().then(() => true, () => false);
// 마당에 내리는 눈 두 겹의 지금 옮김(translateY)과 애니메이션 상태.
const snowState = (page) => page.evaluate(() => [...document.querySelectorAll(".winter-room__snowfall .yard-snow")].map((g) => ({
  transform: getComputedStyle(g).transform,
  states: g.getAnimations().map((a) => a.playState),
  flakes: g.querySelectorAll("rect").length,
})));
const sameTile = (hero, spot) => hero.x === spot.x && hero.y === spot.y && hero.facing === spot.facing;
const printOpacities = (page) => page.locator(".winter-room__print").evaluateAll((ps) => ps.map((p) => Number(getComputedStyle(p).opacity)));
const YARD_TARGETS = { 현관문: "door", 장작더미: "woodpile", 눈사람: "snowman", 가로등: "lamp", 우체통: "mailbox", 대문: "gate" };
// 초점을 받은 요소를 차례로 적는다. 대문 창의 나가기가 열리는 순간 잠깐이라도 초점을 받으면 Enter 한 번에 방을 떠날 수 있으므로,
// 연 뒤 한 번 보는 것으로는 모자라고 그사이 초점이 지나간 곳을 모두 본다.
const recordFocus = (page) => page.evaluate(() => {
  if (!window.__focusTrail) {
    document.addEventListener("focusin", (e) => window.__focusTrail.push(`${e.target.tagName}:${e.target.textContent.trim()}`), true);
  }
  window.__focusTrail = [];
});
const focusTrail = (page) => page.evaluate(() => window.__focusTrail);
// 캐릭터가 tile 칸에 닿는 바로 그 순간(걷기 자세가 남는 한 걸음 150ms 안) A를 눌러 다른 지도로 건너가고,
// 건너간 뒤 처음 그린 캐릭터와 0.5초 뒤(걷기 자세가 남았다면 이미 풀렸을 때) 캐릭터 그림을 비교한다. 같아야 서 있는 자세로 도착한 것이다.
const crossAtStep = (page, tile) => page.evaluate((tile) => new Promise((resolve) => {
  const hero = document.querySelector(".winter-room__hero");
  const observer = new MutationObserver(() => {
    if (hero.dataset.tile !== tile) return;
    observer.disconnect();
    document.querySelector(".winter-room__examine").click();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const now = hero.innerHTML;
      const arrived = { map: document.querySelector(".winter-room__viewport").dataset.map, tile: hero.dataset.tile, facing: hero.dataset.facing };
      setTimeout(() => resolve({ ...arrived, standing: now === hero.innerHTML }), 500);
    }));
  });
  observer.observe(hero, { attributes: true, attributeFilter: ["data-tile"] });
  setTimeout(() => { observer.disconnect(); resolve({ timeout: true }); }, 9000);
}), tile);
// 지금 화면의 카메라 가장자리(지도 끝과 화면 끝 사이 거리, 0이면 그쪽 끝에 멈춤).
async function edges(page) {
  const v = await page.locator(".winter-room__viewport").boundingBox();
  const m = await page.locator(".winter-room__map").boundingBox();
  return { left: m.x - v.x, top: m.y - v.y, right: v.x + v.width - (m.x + m.width), bottom: v.y + v.height - (m.y + m.height) };
}

// 터치(방장): 매트에서 창 없이 나가기, 마당 배치, 눈과 움직임 멈추기, 발자국, 카메라 네 모서리, 물건 모두, 대문 창, 바로가기,
// 현관문으로 들어오기, 걷는 동안 쓰기 요청 없음, 대문의 나가기와 다시 들어오기, 마당에서 제목 줄 처음 화면으로.
async function yardJourney(engineName, browser, viewport, room, tag) {
  const context = await browser.newContext({
    viewport, deviceScaleFactor: 2, hasTouch: true, isMobile: engineName === "chromium" ? true : undefined, storageState: room.states[0],
  });
  context.setDefaultTimeout(10_000);
  await context.addInitScript(() => localStorage.setItem("tadaktadak:living-room-guide", "seen"));
  const page = await context.newPage();
  const touch = touchDriver(page);
  const url = `${base}/rooms/${room.id}`;
  const roomMap = createRoomMap(room.count);
  const writes = [];
  const reads = [];
  page.on("request", (r) => {
    if (!r.url().includes("/api/")) return;
    if (r.method() === "GET") reads.push(new URL(r.url()).pathname);
    else writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  // 창(ms) 동안 들어온 GET을 경로별로 센다. during을 주면 그동안 그것을 하고, 창이 끝날 때까지 기다린다.
  const readsWhile = async (ms, during = async () => {}) => {
    const from = reads.length;
    const until = Date.now() + ms;
    await during(until);
    await page.waitForTimeout(Math.max(0, until - Date.now()));
    const counts = {};
    for (const path of reads.slice(from)) counts[path] = (counts[path] ?? 0) + 1;
    return counts;
  };
  try {
    await page.goto(url);
    await page.locator(".winter-room__viewport").waitFor();
    await page.waitForTimeout(1000);
    // 거실에서 3초 다시 읽기가 무엇을 읽는지 먼저 센다. 마당에서도 같은 것을 같은 빠르기로 읽어야 한다.
    const roomReads = await readsWhile(6500);

    // 거실의 아래 안내. 마당에서는 마당 안내로 바뀌었다가 거실로 들어오면 이 문구로 돌아와야 한다.
    const hintOf = () => page.locator(".winter-room__hint").textContent();
    const roomHint = await hintOf();

    // 매트에서 아래를 보고 A: 창 없이 마당의 현관문 앞, 아래를 봄, 알림.
    {
      await walkTo(touch, roomMap, spotOf(roomMap, "exit"));
      await page.waitForTimeout(250);
      const named = await namedAt(page, "밖으로");
      const layout = await layoutAt(page, spotOf(roomMap, "exit"));
      await page.locator(".winter-room__examine").tap();
      const out = await inYard(page);
      await page.waitForTimeout(300);
      const dialogs = await page.locator("dialog[open]").count();
      const hero = await heroOf(page);
      const live = await liveText(page);
      const focus = await focused(page);
      const textbox = await page.locator(".winter-room__textbox").count();
      const titles = await headings(page);
      const headingRole = await page.getByRole("heading", { name: "눈 내리는 마당", exact: true }).count();
      const hint = await hintOf();
      await page.screenshot({ path: join(shots, `${tag}-yard-arrive.png`) });
      check(`${tag} 마당 터치: 매트에서 아래를 보면 '밖으로', A 탭이면 창 없이 마당의 현관문 앞(7,3)에서 아래를 보고, 알림 '마당으로 나왔어요', 초점은 A, 앞에 살펴볼 것 없음, 제목과 영역 이름은 '눈 내리는 마당', 문서 제목은 그대로 '타닥타닥'`,
        named && layout.objectInView && layout.textboxClear && out && dialogs === 0 && JSON.stringify(hero) === JSON.stringify(YARD.spawn)
          && live === "마당으로 나왔어요" && /^BUTTON:A ?살펴보기/.test(focus) && textbox === 0
          && titles.heading === "눈 내리는 마당" && titles.landmark === "눈 내리는 마당" && titles.title === "타닥타닥" && headingRole === 1,
        { named, layout, out, dialogs, hero, live, focus, textbox, titles, headingRole });
      check(`${tag} 마당 터치: 마당에서 아래 안내는 거실 물건 대신 '${YARD_HINT}'(거실 안내 '${roomHint}'와 다름)`,
        hint === YARD_HINT && roomHint !== YARD_HINT, { hint, roomHint });
    }

    // 배치: 마당도 화면보다 크고, 패드·A·바로가기 44px 이상, 지도와 안 겹침, 가로로 안 넘침, 눈 층은 누르기를 가로채지 않음, 글자 선택 막기는 거실과 같음.
    {
      const view = await page.locator(".winter-room__viewport").boundingBox();
      const mapBox = await page.locator(".winter-room__map").boundingBox();
      const controls = [];
      for (const name of [...Object.values(PAD), /^A 살펴보기/, GOTO]) controls.push(await page.getByRole("button", { name }).first().boundingBox());
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      const snow = await page.locator(".winter-room__snowfall").evaluate((e) => {
        const r = e.getBoundingClientRect();
        const v = e.parentElement.getBoundingClientRect();
        return { pointer: getComputedStyle(e).pointerEvents, covers: Math.abs(r.width - v.width) < 1 && Math.abs(r.height - v.height) < 1, hidden: e.getAttribute("aria-hidden") };
      });
      const select = await page.evaluate(() => [".winter-room__pad-button", ".winter-room__examine", ".winter-room__goto"]
        .map((sel) => getComputedStyle(document.querySelector(sel)).webkitUserSelect));
      check(`${tag} 마당 터치: 마당 지도가 화면보다 크고, 패드·A·바로가기가 44px 이상이며 지도와 겹치지 않고, 가로로 넘치지 않으며, 내리는 눈 층은 화면을 덮되 누르기를 가로채지 않고(pointer-events none, aria-hidden), 글자 선택은 거실처럼 막힘`,
        mapBox.width > view.width + 1 && mapBox.height > view.height + 1
          && controls.every((b) => b.width >= 44 && b.height >= 44 && !intersects(b, view)) && !overflow
          && snow.pointer === "none" && snow.covers && snow.hidden === "true" && select.every((v) => v === "none"),
        { view, mapBox, controls, overflow, snow, select });
    }

    // 눈: 두 겹 모두 움직이고, 움직임 멈추기를 누르면 그 자리에 멈추며, 다시 켜면 움직인다.
    {
      const a = await snowState(page);
      await page.waitForTimeout(700);
      const b = await snowState(page);
      const motion = page.locator(".winter-room__motion");
      await motion.tap();
      await page.waitForTimeout(150);
      const c = await snowState(page);
      await page.waitForTimeout(700);
      const d = await snowState(page);
      await motion.tap();
      await page.waitForTimeout(700);
      const e = await snowState(page);
      const moving = a.every((layer, i) => layer.transform !== b[i].transform && layer.states.includes("running") && layer.flakes > 0);
      const paused = c.every((layer, i) => layer.transform === d[i].transform && layer.states.every((st) => st === "paused") && layer.flakes > 0);
      const resumed = d.every((layer, i) => layer.transform !== e[i].transform);
      check(`${tag} 마당 터치: 눈 두 겹이 내리고, 움직임 멈추기를 탭하면 눈송이가 보인 채 그 자리에 멈추고, 다시 켜면 다시 내림`,
        a.length === 2 && moving && paused && resumed, { a, b, c, d, e });
    }

    // 발자국: 걸은 칸에 남고(걸은 칸 수만큼), 4초쯤 지나면 모두 사라진다. 처음 화면 저장은 없다.
    {
      await touch.press("down");
      await touch.press("down");
      await touch.press("right");
      await touch.press("right");
      await page.waitForTimeout(250);
      const tiles = await page.locator(".winter-room__print").evaluateAll((ps) => ps.length);
      const fresh = await printOpacities(page);
      await page.screenshot({ path: join(shots, `${tag}-yard-prints.png`) });
      await page.waitForTimeout(4500);
      const later = await printOpacities(page);
      check(`${tag} 마당 터치: 걸은 칸마다 발자국이 남고(${tiles}개) 처음에는 보이다가 4초 뒤 모두 사라짐`,
        tiles === 3 && fresh.every((o) => o > 0.5) && later.every((o) => o === 0), { tiles, fresh, later });
    }

    // 카메라: 네 모서리에서 지도 끝에 멈추고, 가운데에서는 캐릭터를 따라간다.
    {
      const corners = {};
      for (const [name, spot] of [["왼쪽 위", { x: 1, y: 3, facing: "up" }], ["오른쪽 위", { x: 14, y: 4, facing: "up" }],
        ["오른쪽 아래", { x: 14, y: 14, facing: "down" }], ["왼쪽 아래", { x: 1, y: 14, facing: "down" }], ["가운데", { x: 8, y: 8, facing: "down" }]]) {
        await walkTo(touch, YARD, spot);
        await page.waitForTimeout(250);
        corners[name] = await edges(page);
      }
      const hero = await page.locator(".winter-room__hero").boundingBox();
      const v = await page.locator(".winter-room__viewport").boundingBox();
      const centered = Math.abs(hero.x + hero.width / 2 - (v.x + v.width / 2)) <= hero.width;
      const at = (e, keys) => keys.every((k) => Math.abs(e[k]) < 1);
      await page.screenshot({ path: join(shots, `${tag}-yard-middle.png`) });
      check(`${tag} 마당 터치: 카메라가 네 모서리에서 지도 끝에 멈추고, 가운데(8,8)에서는 캐릭터를 따라감`,
        at(corners["왼쪽 위"], ["left", "top"]) && at(corners["오른쪽 위"], ["right", "top"]) && at(corners["오른쪽 아래"], ["right", "bottom"])
          && at(corners["왼쪽 아래"], ["left", "bottom"]) && corners["가운데"].left < -1 && corners["가운데"].top < -1
          && corners["가운데"].right < -1 && corners["가운데"].bottom < -1 && centered,
        { corners, centered });
    }

    // 물건 모두: 걸어가 이름(글상자·A·알림), 배치, A 탭으로 한두 문장과 닫기만 있는 창, 열린 동안 걷지 않음, 닫기 탭 뒤 초점은 A이고 다시 걸음.
    for (const [target, name, line] of YARD_THINGS) {
      const spot = spotOf(YARD, target);
      await walkTo(touch, YARD, spot);
      await page.waitForTimeout(250);
      const named = await namedAt(page, name);
      const layout = await layoutAt(page, spot, { yard: true });
      await page.locator(".winter-room__examine").tap();
      const dialog = page.getByRole("dialog", { name, exact: true });
      await dialog.waitFor();
      const said = (await dialog.locator("p").first().textContent()) === line
        && JSON.stringify(await dialog.getByRole("button").allTextContents()) === JSON.stringify(["닫기"]);
      const onTop = await dialogOnTop(page, dialog);
      const before = await heroOf(page);
      await page.keyboard.press(KEYS.left);
      const stayed = await heroOf(page);
      await page.screenshot({ path: join(shots, `${tag}-yard-open-${target}.png`) });
      await dialog.getByRole("button", { name: "닫기", exact: true }).tap();
      await noDialog(page);
      const focus = await focused(page);
      const turn = spot.facing === "down" ? "up" : "down";
      await touch.press(turn);
      const resumed = (await heroOf(page)).facing === turn;
      check(`${tag} 마당 터치 ${name}: 걸어가면 글상자·A 버튼·알림이 이름을 알리고, 물건과 캐릭터가 화면 안이며 글상자가 가리지 않고, A 탭으로 한두 문장과 닫기만 있는 창, 패드가 창을 가리지 않고, 열린 동안 걷지 않고, 닫기 탭 뒤 초점은 A이고 다시 걸음`,
        named && layout.objectInView && layout.heroInView && layout.textboxClear && said && onTop
          && JSON.stringify(before) === JSON.stringify(stayed) && /^BUTTON:A ?살펴보기/.test(focus) && resumed,
        { named, layout, said, onTop, stayed, focus, resumed });
    }

    // 대문: 이름, A 탭으로 나가기 창(나가기·닫기, 처음 초점 닫기), 닫기 탭이면 마당에 남음.
    {
      const spot = spotOf(YARD, "gate");
      await walkTo(touch, YARD, spot);
      await page.waitForTimeout(250);
      const named = await namedAt(page, "대문");
      const layout = await layoutAt(page, spot, { yard: true });
      await recordFocus(page);
      await page.locator(".winter-room__examine").tap();
      const gate = page.getByRole("dialog", { name: "대문", exact: true });
      await gate.waitFor();
      const initial = await focused(page);
      const trail = await focusTrail(page);
      const buttons = await gate.getByRole("button").allTextContents();
      const onTop = await dialogOnTop(page, gate);
      await page.screenshot({ path: join(shots, `${tag}-yard-gate.png`) });
      await gate.getByRole("button", { name: "닫기", exact: true }).tap();
      await noDialog(page);
      const stayed = page.url() === url && await inYard(page) && sameTile(await heroOf(page), spot);
      const focus = await focused(page);
      check(`${tag} 마당 터치: 대문 앞에서 이름 '대문', A 탭으로 연 창은 나가기·닫기 순서이고 처음 초점은 닫기(여는 동안 나가기는 한 번도 초점을 받지 않음), 닫기 탭이면 마당에 남고 초점은 A`,
        named && layout.objectInView && layout.textboxClear && initial === "BUTTON:닫기" && trail.includes("BUTTON:닫기") && !trail.includes("BUTTON:나가기")
          && JSON.stringify(buttons) === JSON.stringify(["나가기", "닫기"]) && onTop && stayed && /^BUTTON:A ?살펴보기/.test(focus),
        { named, layout, initial, trail, buttons, onTop, stayed, focus });
    }

    // 다시 읽기: 마당에 서 있어도, 걸어 다녀도 거실과 같은 것을 3초마다 읽고, 걸음 수만큼 늘지 않는다.
    {
      const idle = await readsWhile(6500);
      // 돌길(7열)을 위아래로 오가며 실제로 칸을 옮긴다. 돌아서기만 하는 누르기는 걸음이 아니므로, 캐릭터 칸이 바뀐 횟수를 센다.
      await page.evaluate(() => {
        const hero = document.querySelector(".winter-room__hero");
        window.__moves = 0;
        new MutationObserver(() => { if (hero.dataset.tile !== window.__lastTile) { window.__moves++; window.__lastTile = hero.dataset.tile; } })
          .observe(hero, { attributes: true, attributeFilter: ["data-tile"] });
        window.__lastTile = hero.dataset.tile;
      });
      let leg = 0;
      const walking = await readsWhile(6500, async (until) => {
        while (Date.now() < until - 1200) await walkTo(touch, YARD, leg++ % 2 ? { x: 7, y: 12, facing: "down" } : { x: 7, y: 5, facing: "up" });
      });
      const steps = await page.evaluate(() => window.__moves);
      const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);
      const paths = Object.keys(roomReads);
      const kept = paths.length > 0 && paths.every((path) => (idle[path] ?? 0) >= 2 && (walking[path] ?? 0) >= 2);
      const flat = Object.keys(walking).every((path) => walking[path] <= (idle[path] ?? 0) + 1) && total(walking) <= total(idle) + paths.length;
      check(`${tag} 마당 터치: 마당에 서 있을 때와 돌길을 오가며 걸을 때(${steps}칸 옮김) 모두 거실과 같은 다시 읽기가 3초마다 이어지고(6.5초에 2번 이상), 걸음 수만큼 GET이 늘지 않음`,
        steps >= 10 && kept && flat, { roomReads, idle, walking, steps });
    }

    // 바로가기: 마당 물건만 위에서 아래 순서로, 고르면 한 칸씩 걸어가 바라보고 도착 알림. 현관문을 고르고 A면 거실 매트에서 위를 봄.
    {
      const opener = page.getByRole("button", { name: GOTO, exact: true });
      const list = page.getByRole("dialog", { name: GOTO, exact: true });
      await opener.tap();
      await list.waitFor();
      const labels = await list.getByRole("listitem").getByRole("button").allTextContents();
      const sizes = await list.getByRole("button").evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect()).map((r) => [r.width, r.height]));
      const initial = await focused(page);
      await page.screenshot({ path: join(shots, `${tag}-yard-goto-list.png`) });
      check(`${tag} 마당 바로가기: 목록은 ${YARD_GOTO.join("·")} 순서(44px 이상, 처음 초점 현관문)`,
        JSON.stringify(labels) === JSON.stringify(YARD_GOTO) && sizes.every(([w, h]) => w >= 44 && h >= 44) && initial === "BUTTON:현관문",
        { labels, sizes, initial });
      await list.getByRole("button", { name: "닫기", exact: true }).tap();

      // 여섯 항목을 모두 실제로 골라 도착하고 A까지 누른다. 현관문은 거실로 들어가므로 마지막이다.
      for (const name of [...YARD_GOTO.filter((n) => n !== "현관문"), "현관문"]) {
        const object = YARD_TARGETS[name];
        await opener.tap();
        await list.waitFor();
        const trail = await trailWhile(page, () => list.getByRole("button", { name, exact: true }).tap());
        const live = await liveText(page);
        const hero = await heroOf(page);
        const arrived = YARD.spots.some((sp) => sp.target.object === object && sameTile(hero, sp));
        const atName = await page.getByRole("button", { name: examineName(name), exact: true }).count();
        const walked = !trail.timeout && trail.adjacent && trail.tiles.length > 1 && live === `${name} 앞에 도착` && arrived && atName === 1;
        if (name === "현관문") {
          await page.locator(".winter-room__examine").tap();
          const back = await inRoom(page);
          await page.waitForTimeout(300);
          const inside = await heroOf(page);
          const backLive = await liveText(page);
          const dialogs = await page.locator("dialog[open]").count();
          const prints = await page.locator(".winter-room__print").count();
          const titles = await headings(page);
          const hint = await hintOf();
          check(`${tag} 마당 바로가기 현관문: 고르면 한 칸씩 걸어 '현관문 앞에 도착', A 탭이면 창 없이 거실 매트(8,12)에서 위를 보고 알림 '거실로 들어왔어요', 발자국은 지워지고 제목·영역 이름은 다시 '겨울 거실', 아래 안내도 거실 안내로 돌아옴`,
            walked && back && JSON.stringify(inside) === JSON.stringify(SPAWN) && backLive === "거실로 들어왔어요" && dialogs === 0 && prints === 0
              && titles.heading === "겨울 거실" && titles.landmark === "겨울 거실" && titles.title === "타닥타닥" && hint === roomHint,
            { trail, live, hero, atName, back, inside, backLive, dialogs, prints, titles, hint });
          continue;
        }
        await page.locator(".winter-room__examine").tap();
        const dialog = page.getByRole("dialog", { name, exact: true });
        const opened = await dialog.waitFor().then(() => true, () => false);
        const buttons = opened ? await dialog.getByRole("button").allTextContents() : [];
        const line = YARD_THINGS.find(([target]) => target === object)?.[2];
        const said = line ? (await dialog.locator("p").first().textContent()) === line : true;
        if (opened) await dialog.getByRole("button", { name: "닫기", exact: true }).tap();
        await noDialog(page);
        const stayed = await inYard(page);
        const want = name === "대문" ? ["나가기", "닫기"] : ["닫기"];
        check(`${tag} 마당 바로가기 ${name}: 고르면 한 칸씩 걸어 '${name} 앞에 도착'하고 ${name}을 바라보며, A 탭이면 ${name} 창(${want.join("·")})이 열리고 닫으면 마당에 남음`,
          walked && opened && said && JSON.stringify(buttons) === JSON.stringify(want) && stayed,
          { trail, live, hero, atName, opened, said, buttons, stayed });
      }
    }

    check(`${tag} 마당 터치: 마당을 걷고 살펴보는 동안 새 API 쓰기 요청이 없음(움직임 멈추기 저장도 기기에만)`, writes.length === 0, writes);

    // 대문의 나가기: 처음 화면으로 가고, 목록에서 다시 들어오면 거실 매트(출발점).
    {
      await walkTo(touch, roomMap, spotOf(roomMap, "exit"));
      await page.locator(".winter-room__examine").tap();
      await inYard(page);
      await walkTo(touch, YARD, spotOf(YARD, "gate"));
      await page.locator(".winter-room__examine").tap();
      await page.getByRole("dialog", { name: "대문", exact: true }).getByRole("button", { name: "나가기", exact: true }).tap();
      await page.waitForURL((u) => u.pathname === "/");
      await page.locator("#my-rooms-title").waitFor();
      await page.locator(`a[href="/rooms/${room.id}"]`).first().tap();
      await page.waitForURL(url);
      await page.locator(".winter-room__viewport").waitFor();
      const back = await heroOf(page);
      const place = await page.locator(".winter-room__viewport").getAttribute("data-map");
      check(`${tag} 마당 터치: 대문 창의 나가기 탭이면 처음 화면, 목록에서 다시 들어오면 거실 매트(출발점, 위를 봄)`,
        JSON.stringify(back) === JSON.stringify(SPAWN) && place === "room", { back, place });
    }

    // 제목 줄의 처음 화면으로는 마당에서도 된다. 새로고침하면 거실 매트에서 시작한다.
    {
      await walkTo(touch, roomMap, spotOf(roomMap, "exit"));
      await page.locator(".winter-room__examine").tap();
      await inYard(page);
      await touch.press("down");
      await page.reload();
      await page.locator(".winter-room__viewport").waitFor();
      const reloaded = { hero: await heroOf(page), place: await page.locator(".winter-room__viewport").getAttribute("data-map") };
      await walkTo(touch, roomMap, spotOf(roomMap, "exit"));
      await page.locator(".winter-room__examine").tap();
      await inYard(page);
      await page.getByRole("link", { name: "처음 화면으로" }).tap();
      await page.waitForURL((u) => u.pathname === "/");
      const home = new URL(page.url()).pathname;
      check(`${tag} 마당 터치: 마당에서 새로고침하면 거실 매트에서 시작하고, 마당에서 제목 줄 '처음 화면으로'를 탭하면 처음 화면`,
        JSON.stringify(reloaded.hero) === JSON.stringify(SPAWN) && reloaded.place === "room" && home === "/", { reloaded, home });
    }
  } finally {
    await context.close();
  }
}

// 키보드(첫 친구): 매트에서 Space로 나가고, 방향키·WASD로 마당의 모든 물건과 현관문·대문에 닿아 Enter·Space로 연다.
// 대문은 처음 초점이 닫기라 Enter를 한 번 더 눌러도 마당에 남고, Enter를 누르고 있다 떼도 나가기가 눌리지 않는다.
// 매트·현관문에서 Enter를 누르고 있어도 한 번만 오간다.
async function yardKeyboardJourney(engineName, browser, viewport, room, tag) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, storageState: room.states[1] });
  context.setDefaultTimeout(10_000);
  await context.addInitScript(() => localStorage.setItem("tadaktadak:living-room-guide", "seen"));
  const page = await context.newPage();
  const roomMap = createRoomMap(room.count);
  const holdEnter = async () => {
    await page.keyboard.down("Enter");
    await page.waitForTimeout(100);
    for (let i = 0; i < 5; i++) {
      await page.keyboard.down("Enter");
      await page.waitForTimeout(35);
    }
    await page.keyboard.up("Enter");
    await page.waitForTimeout(250);
  };
  try {
    await page.goto(`${base}/rooms/${room.id}`);
    await page.locator(".winter-room__viewport").waitFor();
    await walkTo(keyboardDriver(page), roomMap, spotOf(roomMap, "exit"));
    await holdEnter();
    const out = { place: await page.locator(".winter-room__viewport").getAttribute("data-map"), hero: await heroOf(page), live: await liveText(page), ...(await headings(page)) };
    check(`${tag} 마당 키보드: 매트에서 Enter를 누르고 있다 떼도 한 번만 나가 마당의 현관문 앞, 알림 '마당으로 나왔어요', 제목 '눈 내리는 마당'`,
      out.place === "yard" && JSON.stringify(out.hero) === JSON.stringify(YARD.spawn) && out.live === "마당으로 나왔어요" && out.heading === "눈 내리는 마당", out);

    let wasd = false;
    let first = true;
    for (const [target, name] of YARD_THINGS) {
      const spot = spotOf(YARD, target);
      await walkTo(keyboardDriver(page, { wasd }), YARD, spot);
      wasd = !wasd;
      const named = await namedAt(page, name);
      const scroll = await page.evaluate(() => scrollY);
      await page.keyboard.press(first ? "Enter" : " ");
      const dialog = page.getByRole("dialog", { name, exact: true });
      await dialog.waitFor();
      const scrolled = (await page.evaluate(() => scrollY)) !== scroll;
      await page.keyboard.press(KEYS.left);
      const stayed = await heroOf(page);
      await page.keyboard.press("Escape");
      await noDialog(page);
      const focus = await focused(page);
      check(`${tag} 마당 키보드 ${name}: 방향키·WASD로 걸어가 이름을 듣고 ${first ? "Enter" : "Space"}로 열고(스크롤 없음), 열린 동안 걷지 않고, Esc 뒤 초점은 A`,
        named && !scrolled && sameTile(stayed, spot) && /^BUTTON:A ?살펴보기/.test(focus),
        { named, scrolled, stayed, focus });
      first = false;
    }

    {
      await walkTo(keyboardDriver(page), YARD, spotOf(YARD, "gate"));
      const named = await namedAt(page, "대문");
      await recordFocus(page);
      await page.keyboard.press(" ");
      const gate = page.getByRole("dialog", { name: "대문", exact: true });
      await gate.waitFor();
      const initial = await focused(page);
      const trail = await focusTrail(page);
      await page.keyboard.press("Enter");
      await noDialog(page);
      const stayed = new URL(page.url()).pathname === `/rooms/${room.id}` && await inYard(page);
      const runs = {};
      for (const where of ["A", "페이지"]) {
        if (where === "A") await page.locator(".winter-room__examine").focus();
        else await page.evaluate(() => document.activeElement?.blur());
        await holdEnter();
        const only = (await page.locator("dialog[open]").count()) === 1 && await gate.isVisible();
        const still = new URL(page.url()).pathname === `/rooms/${room.id}`;
        await page.keyboard.press("Enter");
        await noDialog(page);
        runs[where] = { only, still, after: new URL(page.url()).pathname === `/rooms/${room.id}` && await inYard(page) };
      }
      check(`${tag} 마당 키보드: 대문 앞에서 Space로 연 창의 처음 초점은 닫기라 Enter를 한 번 더 눌러도 마당에 남고, Enter를 누르고 있다 떼면(A 초점·페이지 모두) 창만 열리고 나가기는 눌리지 않음`,
        named && initial === "BUTTON:닫기" && trail.includes("BUTTON:닫기") && !trail.includes("BUTTON:나가기") && stayed
          && Object.values(runs).every((r) => r.only && r.still && r.after), { named, initial, trail, stayed, runs });

      // 창 안에서 누른 키: 대문 창의 닫기에서 Enter를 누른 채 있으면 창이 닫히고 초점이 A로 와도 자동 반복이 대문 창을 다시 열지 않고,
      // 떼어도 나가기가 눌리지 않는다(옷장 창과 같은 가드).
      await page.keyboard.press(" ");
      await gate.waitFor();
      await page.keyboard.down("Enter");
      await page.waitForFunction(() => !document.querySelector("dialog[open]"));
      for (let i = 0; i < 4; i++) {
        await page.keyboard.down("Enter");
        await page.waitForTimeout(60);
      }
      await page.waitForTimeout(300);
      const reopened = await page.locator("dialog[open]").count();
      await page.keyboard.up("Enter");
      await page.waitForTimeout(150);
      const held = {
        reopened, afterUp: await page.locator("dialog[open]").count(), focus: await focused(page),
        home: new URL(page.url()).pathname === `/rooms/${room.id}` && await inYard(page),
      };
      check(`${tag} 마당 키보드: 대문 창의 닫기에서 Enter를 누른 채 있어도 닫힌 뒤 자동 반복이 대문 창을 다시 열지 않고, 마당에 남으며 초점은 A`,
        held.reopened === 0 && held.afterUp === 0 && held.home && /^BUTTON:A ?살펴보기/.test(held.focus), held);
    }

    {
      await walkTo(keyboardDriver(page, { wasd: true }), YARD, spotOf(YARD, "door"));
      const named = await namedAt(page, "현관문");
      const before = await page.evaluate(() => scrollY);
      await holdEnter();
      const back = { place: await page.locator(".winter-room__viewport").getAttribute("data-map"), hero: await heroOf(page), live: await liveText(page), ...(await headings(page)) };
      const scroll = (await page.evaluate(() => scrollY)) - before;
      check(`${tag} 마당 키보드: WASD로 현관문 앞에 가서 이름을 듣고, Enter를 누르고 있다 떼도 한 번만 들어와 거실 매트에서 위를 보고 알림 '거실로 들어왔어요', 제목 '겨울 거실'(스크롤 없음)`,
        named && back.place === "room" && JSON.stringify(back.hero) === JSON.stringify(SPAWN) && back.live === "거실로 들어왔어요" && back.heading === "겨울 거실" && scroll === 0,
        { named, back, scroll });
    }

    // 걷는 중 건너기: 위 방향키를 누른 채 현관문 앞 칸(7,3)에 닿는 바로 그 걸음에 A를 누르면, 걷기 자세를 들고 가지 않고
    // 거실 매트에서 위를 보고 서 있는 자세로 바로 그려진다. 반대로 매트에서 아래로 걸어 나가도 마찬가지다.
    {
      await walkTo(keyboardDriver(page), roomMap, spotOf(roomMap, "exit"));
      await page.keyboard.press(" ");
      await inYard(page);
      await walkTo(keyboardDriver(page), YARD, { x: 7, y: 7, facing: "up" });
      const crossing = crossAtStep(page, "7,3");
      await page.keyboard.down(KEYS.up);
      const inward = await crossing;
      await page.keyboard.up(KEYS.up);
      await walkTo(keyboardDriver(page), roomMap, { x: 8, y: 9, facing: "down" });
      const leaving = crossAtStep(page, "8,12");
      await page.keyboard.down(KEYS.down);
      const outward = await leaving;
      await page.keyboard.up(KEYS.down);
      check(`${tag} 마당 키보드: 걷는 중 현관문·매트에 닿는 바로 그 걸음에 A를 누르면 건너간 뒤 처음 그린 캐릭터부터 서 있는 자세(거실 매트 8,12 위·마당 현관문 앞 7,3 아래)`,
        inward.map === "room" && inward.tile === "8,12" && inward.facing === "up" && inward.standing
          && outward.map === "yard" && outward.tile === "7,3" && outward.facing === "down" && outward.standing,
        { inward, outward });
    }
  } finally {
    await context.close();
  }
}

// 동작 줄이기: 마당의 눈은 보이되 움직이지 않고, 발자국은 옅어지는 움직임 없이 남았다가 4초 뒤 한 번에 사라진다.
async function yardReducedJourney(engineName, browser, viewport, room, tag) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, reducedMotion: "reduce", storageState: room.states[1] });
  context.setDefaultTimeout(10_000);
  await context.addInitScript(() => localStorage.setItem("tadaktadak:living-room-guide", "seen"));
  const page = await context.newPage();
  const roomMap = createRoomMap(room.count);
  try {
    await page.goto(`${base}/rooms/${room.id}`);
    await page.locator(".winter-room__viewport").waitFor();
    await walkTo(keyboardDriver(page), roomMap, spotOf(roomMap, "exit"));
    await page.keyboard.press(" ");
    await inYard(page);
    const button = await page.locator(".winter-room__motion").textContent();
    const a = await snowState(page);
    await page.waitForTimeout(800);
    const b = await snowState(page);
    await page.keyboard.press(KEYS.down);
    await page.keyboard.press(KEYS.down);
    await page.waitForTimeout(1500);
    const early = await printOpacities(page);
    await page.screenshot({ path: join(shots, `${tag}-yard-reduced.png`) });
    await page.waitForTimeout(3000);
    const late = await printOpacities(page);
    const still = a.every((layer, i) => layer.transform === b[i].transform && layer.flakes > 0 && layer.states.every((st) => st === "paused"));
    check(`${tag} 마당 동작 줄이기: 눈송이는 보이되 움직이지 않고(버튼 '${button}'), 걸은 두 칸의 발자국은 1.5초에 그대로 진하다가 4초 뒤 모두 사라짐`,
      a.length === 2 && still && early.length === 2 && early.every((o) => o === 1) && late.every((o) => o === 0),
      { a, b, early, late, button });

    // 바로가기를 잇달아 골라 먼 길을 한 번에 옮겨도(동작 줄이기는 고르는 순간 옮긴다) 4초가 안 된 발자국은 하나도 지워지지 않는다.
    // 왼쪽 아래(1,14)에서 장작더미, 이어서 대문을 고르면 수십 칸을 걷는다. 발자국 수는 걸은 칸 수와 같아야 한다.
    {
      await walkTo(keyboardDriver(page), YARD, { x: 1, y: 14, facing: "down" });
      await page.waitForTimeout(4200);
      const before = await page.locator(".winter-room__print").count();
      const opener = page.getByRole("button", { name: GOTO, exact: true });
      const list = page.getByRole("dialog", { name: GOTO, exact: true });
      const tiles = [];
      for (const name of ["장작더미", "대문"]) {
        await opener.click();
        await list.waitFor();
        // 동작 줄이기는 한 번에 옮겨 화면에서 거친 칸을 볼 수 없으므로, 같은 길(pathTo)을 지도 모형으로 걸어 옮긴 칸 수를 센다.
        let hero = await heroOf(page);
        let moved = 0;
        for (const direction of pathTo(YARD, hero, { kind: "object", object: YARD_TARGETS[name] }) ?? []) {
          const next = step(hero, direction, YARD);
          if (next.x !== hero.x || next.y !== hero.y) moved++;
          hero = next;
        }
        await trailWhile(page, () => list.getByRole("button", { name, exact: true }).click());
        tiles.push(moved);
      }
      const walked = tiles[0] + tiles[1];
      const fresh = await printOpacities(page);
      const visible = fresh.filter((o) => o === 1).length;
      await page.waitForTimeout(4500);
      const later = await printOpacities(page);
      check(`${tag} 마당 동작 줄이기: 바로가기로 장작더미(${tiles[0]}칸)와 대문(${tiles[1]}칸)을 잇달아 골라도 걸은 칸마다 발자국이 남아 모두 보이고(${visible}개), 4초 뒤 모두 사라짐`,
        walked > 24 && visible === walked && later.every((o) => o === 0), { before, tiles, walked, visible, count: fresh.length, later });
    }
  } finally {
    await context.close();
  }
}

const engines = [["chromium", playwright.chromium], ["webkit", playwright.webkit]];
const sizes = [{ width: 390, height: 844 }, { width: 320, height: 568 }];
try {
  const rooms = [await prepareRoom(2), await prepareRoom(6)];
  for (const room of rooms) room.giftsGiven = 0;
  const kickRoom = await prepareKickRoom();
  for (const [engineName, engine] of engines) {
    const browser = await engine.launch(engineName === "chromium" && process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
    console.log(`\n=== ${engineName} ${browser.version()} ===`);
    for (const viewport of sizes) {
      for (const room of rooms) {
        const tag = `${engineName}-${viewport.width}x${viewport.height}-${room.count}p`;
        if (process.env.GAME_ROOM_ONLY && !new RegExp(process.env.GAME_ROOM_ONLY).test(tag)) continue;
        for (const journey of [touchJourney, gotoJourney, keyboardJourney, motionJourney, blockedStorageJourney, wardrobeJourney, yardJourney, yardKeyboardJourney, yardReducedJourney]) {
          // GAME_ROOM_ONLY(조합 이름)와 GAME_ROOM_JOURNEYS(여정 함수 이름) 정규식으로 일부만 돌릴 수 있다. 판정은 전부 돌린 결과로 한다.
          if (process.env.GAME_ROOM_JOURNEYS && !new RegExp(process.env.GAME_ROOM_JOURNEYS).test(journey.name)) continue;
          try {
            await journey(engineName, browser, viewport, room, tag);
          } catch (error) {
            check(`${tag} ${journey.name} 중단`, false, error.message.split("\n").slice(0, 3).join(" "));
          }
        }
      }
      const tag = `${engineName}-${viewport.width}x${viewport.height}-3p`;
      if (process.env.GAME_ROOM_ONLY && !new RegExp(process.env.GAME_ROOM_ONLY).test(tag)) continue;
      try {
        await gotoRosterJourney(engineName, browser, viewport, kickRoom, tag);
      } catch (error) {
        check(`${tag} gotoRosterJourney 중단`, false, error.message.split("\n").slice(0, 3).join(" "));
      }
      try {
        await wardrobeRosterJourney(engineName, browser, viewport, kickRoom, tag);
      } catch (error) {
        check(`${tag} wardrobeRosterJourney 중단`, false, error.message.split("\n").slice(0, 3).join(" "));
      }
    }
    await browser.close();
  }
} catch (error) {
  check("준비", false, error.message.split("\n")[0]);
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed} ok, ${failed} FAIL`);
process.exit(failed ? 1 : 0);
