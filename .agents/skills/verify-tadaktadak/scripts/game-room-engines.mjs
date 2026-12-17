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
import { FIXTURES, TILE } from "../../../../src/features/living-room/game/room-map.ts";
import {
  createRoomMap, dismissControlsGuide, examineName, GUIDE_TITLE, heroOf, KEYS, keyboardDriver, PAD, SPAWN, spotOf, touchDriver, walkTo,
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
async function layoutAt(page, spot) {
  const view = await page.locator(".winter-room__viewport").boundingBox();
  const map = await page.locator(".winter-room__map").boundingBox();
  const s = map.width / SCALE_UNIT;
  const rect = spot.target.kind === "stocking"
    ? { x: spot.x, y: 0, width: 1, height: 3 }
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

    // 나가는 곳: 매트에서 아래를 보고 A, 처음 초점은 닫기, 닫기로 남기, 나가기로 처음 화면, 다시 들어오면 출발점.
    {
      await walkTo(touch, map, spotOf(map, "exit"));
      await page.waitForTimeout(250);
      const named = await namedAt(page, "밖으로");
      const layout = await layoutAt(page, spotOf(map, "exit"));
      await page.locator(".winter-room__examine").tap();
      const exit = page.getByRole("dialog", { name: "밖으로", exact: true });
      await exit.waitFor();
      const initial = await focused(page);
      const buttons = await exit.getByRole("button").allTextContents();
      await page.screenshot({ path: join(shots, `${tag}-touch-exit.png`) });
      await exit.getByRole("button", { name: "닫기", exact: true }).tap();
      await noDialog(page);
      const stayed = page.url() === url;
      await page.locator(".winter-room__examine").tap();
      await exit.getByRole("button", { name: "나가기", exact: true }).tap();
      await page.waitForURL((u) => u.pathname === "/");
      await page.locator("#my-rooms-title").waitFor();
      await page.locator(`a[href="/rooms/${room.id}"]`).first().tap();
      await page.waitForURL(url);
      await page.locator(".winter-room__viewport").waitFor();
      const back = await heroOf(page);
      check(`${tag} 터치: 현관 매트에서 아래를 보면 '밖으로', A로 연 창의 처음 초점은 닫기, 닫기 탭이면 방에 남고 나가기 탭이면 처음 화면, 다시 들어오면 출발점`,
        named && layout.objectInView && layout.textboxClear && initial === "BUTTON:닫기"
          && JSON.stringify(buttons) === JSON.stringify(["나가기", "닫기"]) && stayed && JSON.stringify(back) === JSON.stringify(SPAWN),
        { named, layout, initial, buttons, stayed, back });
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
    {
      await walkTo(keyboardDriver(page), map, spotOf(map, "exit"));
      await page.keyboard.press(" ");
      await page.getByRole("dialog", { name: "밖으로", exact: true }).waitFor();
      const initial = await focused(page);
      await page.keyboard.press("Enter");
      await noDialog(page);
      check(`${tag} 키보드: 나가는 곳은 처음 초점이 닫기라 Enter를 한 번 더 눌러도 방에 남음`,
        initial === "BUTTON:닫기" && new URL(page.url()).pathname === `/rooms/${room.id}`, { initial, url: page.url() });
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

const engines = [["chromium", playwright.chromium], ["webkit", playwright.webkit]];
const sizes = [{ width: 390, height: 844 }, { width: 320, height: 568 }];
try {
  const rooms = [await prepareRoom(2), await prepareRoom(6)];
  for (const room of rooms) room.giftsGiven = 0;
  for (const [engineName, engine] of engines) {
    const browser = await engine.launch(engineName === "chromium" && process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
    console.log(`\n=== ${engineName} ${browser.version()} ===`);
    for (const viewport of sizes) {
      for (const room of rooms) {
        const tag = `${engineName}-${viewport.width}x${viewport.height}-${room.count}p`;
        if (process.env.GAME_ROOM_ONLY && !new RegExp(process.env.GAME_ROOM_ONLY).test(tag)) continue;
        for (const journey of [touchJourney, keyboardJourney, motionJourney, blockedStorageJourney]) {
          try {
            await journey(engineName, browser, viewport, room, tag);
          } catch (error) {
            check(`${tag} ${journey.name} 중단`, false, error.message.split("\n").slice(0, 3).join(" "));
          }
        }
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
