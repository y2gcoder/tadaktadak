#!/usr/bin/env node
// 방 정원(6명)과 벽난로 선반의 양말(#111 거실 게임 화면)을 Chromium·WebKit 320×568·390×844에서 판정한다. 판정 기준은 features/room-capacity.md에 있다.
//   PLAYWRIGHT_CORE=<dir> node .agents/skills/verify-tadaktadak/scripts/room-capacity-engines.mjs <base-url> <증거-디렉터리> <clock-file>
// 양말은 선반의 열(STOCKING_COLUMNS)마다 하나씩 걸리고, 캐릭터가 그 열 아래에서 위를 보면 A가 그 양말을 가리킨다.
// 터치는 패드와 A를 탭하고, 키보드는 Tab으로 A에 초점을 둔 채 방향키로 걷고 Enter·Space로 A를 누른다.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { CARDS_OPEN_AT } from "../../../../shared/cards.ts";
import { PHOTO_BYTES, PHOTO_TYPE } from "../../../../shared/photos.ts";
import { STOCKING_COLUMNS, TILE } from "../../../../src/features/living-room/game/room-map.ts";
import { dismissWelcome } from "./dismiss-welcome.mjs";
import { createRoomMap, dismissControlsGuide, examine, examineName, keyboardDriver, spotOf, touchDriver, walkTo } from "./game-room.mjs";

const [base, evidence, clockFile] = process.argv.slice(2);
const core = process.env.PLAYWRIGHT_CORE;
assert.ok(base && evidence && clockFile && core,
  "사용법: PLAYWRIGHT_CORE=<dir> node room-capacity-engines.mjs <base-url> <증거-디렉터리> <clock-file>");
assert.equal(new URL(base).hostname, "127.0.0.1");
const clockRun = dirname(clockFile);
assert.equal(new URL(base).port, readFileSync(join(clockRun, "port"), "utf8").trim());
const serverPid = readFileSync(join(clockRun, "server.pid"), "utf8").trim();
const dbFile = execFileSync("lsof", ["-p", serverPid, "-Fn"], { encoding: "utf8" }).split("\n")
  .find((line) => /^n.*\/tadak-clock\.[^/]+\/d1\.sqlite$/.test(line))?.slice(1);
assert.ok(dbFile && realpathSync(dbFile).startsWith(realpathSync(tmpdir()) + sep + "tadak-clock."));
mkdirSync(evidence, { recursive: true });
const { chromium, webkit } = await import(pathToFileURL(join(core, "index.mjs")).href);
const objects = ".tree-decorations__item, .gift-boxes__box, .photo-frame__picture > canvas";
// 공개 전 시각. k번째 입장(방장 0)마다 1초씩 늦춰 입장 시각 순서가 입장 순서와 같게 한다(같은 시각이면 선반 순서를 참여자 ID가 정한다).
const joinClock = (k) => new Date(Date.parse(CARDS_OPEN_AT) - 1000 * (20 - k)).toISOString();
const names = [
  "하얀겨울방에모인작은별빛",
  "겨울아침창가의붉은열매빛",
  "눈송이따라걷는푸른여우들",
  "새벽창가에앉은흰고양이들",
  "🌙".repeat(12),
  "🌟".repeat(12),
];
assert.ok(names.every((name) => [...name].length === 12));
const legacyName = "기존 일곱 번째";
const MAP = createRoomMap(STOCKING_COLUMNS.length);
const SLOTS = STOCKING_COLUMNS.map((_, slot) => spotOf(MAP, { stocking: slot }));
const results = [];
const button = (page, name) => page.getByRole("button", { name, exact: true });
const dialogs = (page) => page.locator("dialog[open]");
const joinForm = (page) => page.getByRole("form", { name: "입장 코드로 들어가기", exact: true });
const stockingName = (name, own = false) => `${name}의 양말${own ? " (나)" : ""}`;
const examineButton = (page) => page.locator(".winter-room__examine");

function clock(at) {
  writeFileSync(clockFile + ".next", at);
  renameSync(clockFile + ".next", clockFile);
}

async function request(context, method, path, status, data, headers) {
  const response = await context.request.fetch(new URL(path, base).href, { method, data, headers });
  assert.equal(response.status(), status, `${method} ${path.split("/").at(-1)}`);
  return response.json();
}

async function submitJoin(page, name, status) {
  const form = joinForm(page);
  const field = form.getByLabel("방에서 쓸 이름");
  await field.fill(name);
  const [response] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/rooms/join"
      && response.request().method() === "POST"),
    field.press("Enter"),
  ]);
  assert.equal(response.status(), status, "입장 폼 응답 상태");
}

// 선반에 그린 양말 수: 지도 그림의 마지막 층(양말)이 끝나는 x가 count번째 열의 양말 끝(열 + 2 + 12픽셀)과 같다.
const drawnRight = (count) => (count ? STOCKING_COLUMNS[count - 1] * TILE + 14 : 0);
async function stable(page, count) {
  await page.getByRole("heading", { name: "겨울 거실", exact: true }).waitFor();
  await page.waitForFunction((right) => {
    const layer = document.querySelector(".winter-room__tiles")?.lastElementChild;
    if (!layer) return false;
    const box = layer.getBBox();
    return (box.width ? box.x + box.width : 0) === right;
  }, drawnRight(count));
  await page.evaluate(() => document.fonts.ready);
}

// 선반 여섯 열을 차례로 걸어가 A와 글상자가 가리키는 이름을 읽는다. 걸린 양말은 이름 전체가 잘리지 않고 보여야 한다.
async function mantel(page, input = "touch") {
  const driver = input === "touch" ? touchDriver(page) : keyboardDriver(page);
  const read = [];
  for (const spot of SLOTS) {
    await walkTo(driver, MAP, spot);
    await page.waitForFunction(() => !document.querySelector("dialog[open]"));
    read.push(await page.evaluate(() => {
      const caption = document.querySelector(".winter-room__examine-caption");
      const box = document.querySelector(".winter-room__textbox-name");
      const full = (el) => el.scrollWidth <= el.clientWidth + 0.5;
      const name = caption.textContent.startsWith("살펴보기 · ") ? caption.textContent.slice("살펴보기 · ".length) : null;
      return { name, textbox: box?.textContent ?? null, captionFull: full(caption), textboxFull: box ? full(box) : null,
        captionWidth: [caption.scrollWidth, caption.clientWidth], textboxWidth: box ? [box.scrollWidth, box.clientWidth] : null };
    }));
  }
  return read;
}

// viewer가 본 선반: 참여자 순서(입장 시각, 같으면 ID)대로 앞 열부터 양말이 걸리고 나머지 열은 비어 있다.
async function verifyMantel(page, order, viewer, tag, step) {
  const read = await mantel(page);
  const expected = SLOTS.map((_, slot) => (order[slot] ? stockingName(order[slot], order[slot] === viewer) : null));
  assert.deepEqual(read.map(({ name }) => name), expected, `${step}: 선반 열마다 A가 가리키는 양말`);
  assert.deepEqual(read.map(({ textbox }) => textbox), expected, `${step}: 글상자 이름`);
  const clipped = read.filter(({ name, captionFull, textboxFull }) => name && !(captionFull && textboxFull));
  assert.deepEqual(clipped, [], `${step}: 긴 이름이 A와 글상자에서 잘리지 않음`);
  await page.locator(".winter-room__viewport").screenshot({ path: join(evidence, `${tag}-${step}.png`) });
  return read;
}

async function waitClosed(page) {
  await dialogs(page).waitFor({ state: "hidden" });
  await page.locator(".card-composer").waitFor({ state: "detached" });
}

async function close(page, name = "닫기") {
  await dialogs(page).getByRole("button", { name, exact: true }).tap();
  await waitClosed(page);
}

async function openStocking(page, name, own) {
  const heading = own ? `내 양말 · ${name}` : "카드 쓰기";
  const dialog = page.getByRole("dialog", { name: heading, exact: true });
  await dialog.waitFor().catch((error) => {
    throw new Error(`${name} 양말 열기 — ${error.message}`);
  });
  if (!own) assert.equal(await dialog.locator(".card-composer__recipient strong").textContent(), name);
  return dialog;
}

const focusedOn = (page, name) => button(page, examineName(name)).evaluate((el) => document.activeElement === el);

// Tab으로 A에 초점을 둔다(방 메뉴 마지막 버튼 다음 칸. 동작 줄이기에서는 그 뒤 움직임 버튼이 비활성이다). 초점 표시가 보여야 한다.
async function focusExamine(page) {
  await page.locator(".room-menu__button").last().focus();
  await page.keyboard.press("Tab");
  assert.ok(await examineButton(page).evaluate((el) => document.activeElement === el && el.matches(":focus-visible")
    && getComputedStyle(el).outlineStyle !== "none"), "Tab으로 A에 초점 표시");
}

// 걸린 양말마다 터치(패드로 걷고 A 탭)와 키보드(방향키로 걷고 Enter·Space)로 열고, 닫으면 초점이 A로 돌아온다.
async function showcase(page, order, viewer) {
  for (const [slot, name] of order.entries()) {
    const label = stockingName(name, name === viewer);
    await examine(page, MAP, { stocking: slot }, { input: "touch", name: label });
    await openStocking(page, name, name === viewer);
    await close(page);
    assert.ok(await focusedOn(page, label), `${name} 터치 후 초점 복귀`);
  }
  await focusExamine(page);
  for (const [slot, name] of order.entries()) {
    const label = stockingName(name, name === viewer);
    await walkTo(keyboardDriver(page), MAP, SLOTS[slot]);
    for (const key of ["Enter", "Space"]) {
      await button(page, examineName(label)).waitFor();
      await page.keyboard.press(key);
      await openStocking(page, name, name === viewer);
      await page.keyboard.press("Escape");
      await waitClosed(page);
      assert.ok(await focusedOn(page, label), `${name} ${key} 후 초점 복귀`);
    }
  }
}

async function verifyMotion(page) {
  const animations = () => page.locator(".winter-room__tiles").evaluate((svg) => svg.getAnimations({ subtree: true })
    .map(({ playState, currentTime }) => ({ playState, currentTime })));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await button(page, "움직임 멈추기").waitFor();
  const start = await animations();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const running = await animations();
  assert.equal(running.length, 6);
  assert.ok(running.every(({ playState, currentTime }, i) => playState === "running" && currentTime > start[i].currentTime));
  await button(page, "움직임 멈추기").tap();
  assert.ok((await animations()).every(({ playState }) => playState === "paused"));
  await button(page, "움직임 다시 켜기").tap();
  await page.emulateMedia({ reducedMotion: "reduce" });
}

async function waitForSavedObjects(page) {
  await Promise.all(objects.split(", ").map((selector) => page.locator(selector).waitFor({ state: "attached" })));
}

// 새로 연 거실(움직임은 동작 줄이기로 첫 장면에 멈춤)에서 마지막 양말 열 아래에 서서 화면 창을 찍는다.
// 트리 장식과 선물 상자, 선반 오른쪽이 보이는 자리다. 4명 방의 처음과 5·6명을 거쳐 돌아온 뒤가 픽셀까지 같아야 한다.
async function roomPicture(page, count, path) {
  await page.reload();
  await stable(page, count);
  await waitForSavedObjects(page);
  await walkTo(touchDriver(page), MAP, SLOTS.at(-1));
  await page.waitForTimeout(300);
  return page.locator(".winter-room__viewport").screenshot({ path });
}

function seedLegacy(roomId) {
  const db = new DatabaseSync(dbFile);
  const id = randomUUID();
  try {
    db.prepare("insert into participants (id, room_id, name, role, joined_at) values (?, ?, ?, 'member', ?)").run(
      id, roomId, legacyName, joinClock(6),
    );
  } finally {
    db.close();
  }
  return id;
}

// 벽난로 대화창: 선반에 다 걸지 못한 양말 수와 그 양말 버튼. extra가 null이면 버튼도 수 안내도 없다.
async function fireplace(page, extra) {
  await examine(page, MAP, "fireplace", { input: "touch", name: "벽난로" });
  const dialog = page.getByRole("dialog", { name: "벽난로", exact: true });
  await dialog.waitFor();
  if (extra) {
    await button(dialog, stockingName(extra)).waitFor();
    await dialog.getByText("선반에 다 걸지 못한 양말 1개", { exact: false }).waitFor();
  } else {
    assert.equal(await dialog.getByRole("button", { name: /의 양말/ }).count(), 0);
    assert.equal(await dialog.getByText("선반에 다 걸지 못한", { exact: false }).count(), 0);
  }
  return dialog;
}

async function run(browser, tag, viewport) {
  const contexts = [];
  const device = async (hasTouch = true) => {
    const context = await browser.newContext({ viewport, hasTouch, reducedMotion: "reduce" });
    context.setDefaultTimeout(10_000);
    contexts.push(context);
    return context;
  };
  clock(joinClock(0));
  try {
    const ownerContext = await device();
    const created = await request(ownerContext, "POST", "/api/rooms", 201, { name: names[0] });
    const { code, id } = created.room;
    const roomPath = `/api/rooms/${id}`;
    const roomUrl = new URL(`/rooms/${id}`, base).href;
    // 선반은 방 API의 참여자 순서(입장 시각, 같으면 ID)대로 건다. 입장마다 시각을 늦췄으므로 입장 순서와 같다.
    const order = async (count) => {
      const list = (await request(ownerContext, "GET", roomPath, 200)).participants.map(({ name }) => name);
      assert.deepEqual(list, names.slice(0, count), `${count}명 참여자 순서가 입장 순서`);
      return list;
    };
    const owner = await ownerContext.newPage();
    await owner.goto(roomUrl);
    await dismissControlsGuide(owner);
    await stable(owner, 1);
    const orders = { 1: await order(1) };
    const mantels = { 1: await verifyMantel(owner, orders[1], names[0], tag, "1") };
    for (const [index, name] of names.slice(1, 4).entries()) {
      const count = index + 2;
      clock(joinClock(count - 1));
      await request(await device(false), "POST", "/api/rooms/join", 201, { code, name });
      await stable(owner, count);
      orders[count] = await order(count);
      mantels[count] = await verifyMantel(owner, orders[count], names[0], tag, String(count));
    }

    await request(ownerContext, "POST", roomPath + "/decorations", 201, { id: randomUUID(), kind: "heart", x: 100, y: 75 });
    await request(ownerContext, "POST", roomPath + "/gifts/items", 201, { giftId: randomBytes(16).toString("hex"), item: "star" });
    await request(ownerContext, "PUT", roomPath + "/photos/" + randomUUID(), 201, Buffer.alloc(PHOTO_BYTES, 8), { "Content-Type": PHOTO_TYPE });
    const four = await roomPicture(owner, 4, join(evidence, `${tag}-4-room.png`));

    // 친구 양말의 카드 쓰기를 연 채 5번째가 들어와도 대화창과 받는 사람이 그대로이고, 닫으면 초점이 A로 돌아온다.
    const friend = orders[4].find((name) => name !== names[0]);
    const pinned = stockingName(friend);
    await focusExamine(owner);
    await walkTo(keyboardDriver(owner), MAP, SLOTS[orders[4].indexOf(friend)]);
    await button(owner, examineName(pinned)).waitFor();
    await owner.keyboard.press("Enter");
    await openStocking(owner, friend, false);
    clock(joinClock(4));
    const fifth = await device();
    const fifthPage = await fifth.newPage();
    await fifthPage.goto(new URL("/#entry-join", base).href);
    await joinForm(fifthPage).getByLabel(/방 입장 코드/).fill(code);
    await submitJoin(fifthPage, names[4], 201);
    await dismissWelcome(fifthPage, (target) => target.tap());
    await dismissControlsGuide(fifthPage);
    const { me: fifthMe } = await request(fifth, "GET", roomPath, 200);
    assert.equal(fifthMe.name, names[4]);
    await owner.bringToFront();
    await stable(owner, 5);
    await openStocking(owner, friend, false);
    await owner.keyboard.press("Escape");
    await waitClosed(owner);
    assert.ok(await focusedOn(owner, pinned), "5번째 입장 뒤 닫아도 초점이 A로 복귀");
    orders[5] = await order(5);
    mantels[5] = await verifyMantel(owner, orders[5], names[0], tag, "5");
    await showcase(owner, orders[5], names[0]);

    clock(joinClock(5));
    const sixContext = await device();
    const sixth = await sixContext.newPage();
    const invite = new URL(`/#invite=${code}`, base).href;
    await sixth.goto(invite);
    await submitJoin(sixth, names[5], 201);
    await dismissWelcome(sixth, (target) => target.tap());
    await dismissControlsGuide(sixth);
    await stable(sixth, 6);
    await owner.bringToFront();
    await stable(owner, 6);
    orders[6] = await order(6);
    mantels[6] = await verifyMantel(owner, orders[6], names[0], tag, "6");
    await showcase(owner, orders[6], names[0]);
    await verifyMotion(owner);

    const late = await (await device()).newPage();
    await late.goto(invite);
    await submitJoin(late, "늦은 친구", 409);
    const notice = "방장 포함 6명이 모두 들어와서 방이 가득 찼어요.";
    await joinForm(late).getByRole("alert").getByText(notice).waitFor();
    // 같은 브라우저에서 링크 대신 직접 코드를 넣어도 같은 안내가 나온다.
    await late.reload();
    await joinForm(late).getByLabel(/방 입장 코드/).fill(code);
    await submitJoin(late, "늦은 친구", 409);
    await joinForm(late).getByRole("alert").getByText(notice).waitFor();
    await late.close();
    await owner.bringToFront();

    // 정원 전에 6명을 넘은 방: 일곱 번째 양말은 선반에 걸리지 않고 벽난로 대화창의 버튼으로 연다.
    const extra = seedLegacy(id);
    const legacyDialog = await fireplace(owner, legacyName);
    await stable(owner, 6);
    await button(legacyDialog, stockingName(legacyName)).tap();
    await openStocking(owner, legacyName, false);
    await close(owner);
    await request(ownerContext, "DELETE", roomPath + "/participants/" + extra, 200);
    await button(owner, "참여자 6명").waitFor();
    await fireplace(owner, null);
    await close(owner);

    await examine(owner, MAP, "tree", { input: "touch", name: "트리" });
    await button(owner, "장식 달기").tap();
    await owner.getByRole("dialog", { name: "트리 꾸미기", exact: true }).waitFor();
    await close(owner, "다 꾸몄어요");
    for (const [target, label, title] of [["window", "창문", "창문"], ["photo", "액자", "사진 액자"], ["fireplace", "벽난로", "벽난로"]]) {
      await examine(owner, MAP, target, { input: "touch", name: label });
      await owner.getByRole("dialog", { name: title, exact: true }).waitFor();
      if (target === "photo") await dialogs(owner).locator("canvas").waitFor();
      await close(owner);
    }
    await examine(owner, MAP, "gifts", { input: "touch" });
    await button(owner, "선물 남기기").tap();
    await owner.getByRole("dialog", { name: "선물 남기기", exact: true }).waitFor();
    await close(owner);
    for (const label of ["초대하기", "내 개인 코드", "참여자 6명"]) {
      const menu = button(owner, label);
      await menu.tap();
      await dialogs(owner).waitFor();
      await close(owner);
      assert.ok(await menu.evaluate((el) => document.activeElement === el));
    }

    const card = "긴 이름의 친구에게 보낸 겨울 인사";
    const sixthSlot = orders[6].indexOf(names[5]);
    await examine(owner, MAP, { stocking: sixthSlot }, { input: "touch", name: stockingName(names[5]) });
    const composer = await openStocking(owner, names[5], false);
    await composer.getByLabel("카드 내용").fill(card);
    await button(owner, "카드 보내기").tap();
    await owner.getByRole("heading", { name: "카드를 보냈어요" }).waitFor();
    await close(owner, "거실로");

    await sixth.bringToFront();
    await examine(sixth, MAP, { stocking: sixthSlot }, { input: "touch", name: stockingName(names[5], true) });
    await openStocking(sixth, names[5], true);
    await button(sixth, "받은 카드 보기").tap();
    await sixth.getByRole("heading", { name: "아직 잠겨 있어요" }).waitFor();
    assert.equal(await sixth.getByText(card, { exact: true }).count(), 0);
    clock(CARDS_OPEN_AT);
    await button(sixth, "다시 확인").tap();
    await button(sixth, "카드 열기").tap();
    await sixth.getByText(card, { exact: true }).waitFor();
    assert.equal(await sixth.locator(".card-inbox__from strong").textContent(), names[0]);
    await close(sixth, "거실로");

    await owner.bringToFront();
    async function remove(name, count) {
      await button(owner, `참여자 ${count}명`).tap();
      await button(owner, `${name} 님 내보내기`).tap();
      await button(owner, "내보내기").tap();
      await owner.getByRole("heading", { name: `함께 있는 사람 ${count - 1}명` }).waitFor();
      await close(owner);
    }
    await remove(names[5], 6);
    await stable(owner, 5);
    const back5 = await verifyMantel(owner, orders[5], names[0], tag, "6-to-5");
    await fifthPage.bringToFront();
    await stable(fifthPage, 5);
    await verifyMantel(fifthPage, orders[5], names[4], tag, "6-to-5-fifth");
    assert.equal((await request(fifth, "GET", roomPath, 200)).me.id, fifthMe.id);
    await owner.bringToFront();
    await remove(names[4], 5);
    await fifthPage.bringToFront();
    await stable(owner, 4);
    await fifthPage.getByRole("heading", { name: "들어갈 수 없는 방" }).waitFor();
    await owner.bringToFront();
    const back4 = await verifyMantel(owner, orders[4], names[0], tag, "5-to-4");
    assert.deepEqual(back4, mantels[4], "5→4에서 4명 선반 복원");
    assert.deepEqual(back5, mantels[5], "6→5에서 5명 선반 복원");
    const restored = await roomPicture(owner, 4, join(evidence, `${tag}-4-restored.png`));
    assert.ok(restored.equals(four), "5→4에서 4명 거실 화면(선반·장식·선물 상자) 픽셀까지 복원");
    results.push({ tag, engine: browser.version(), orders, mantels, back5, back4 });
    console.log(`ok    ${tag}: 1~6명 선반 열마다 양말, 4→5→6→5→4, 모든 양말의 긴 이름·터치·키보드·초점, 일곱 번째는 벽난로 대화창, 만석 안내, 카드와 물건`);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
}

let failures = 0;
for (const [name, engine] of Object.entries({ chromium, webkit })) {
  const browser = await engine.launch();
  try {
    for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
      const tag = `${name}-${viewport.width}x${viewport.height}`;
      if (process.env.CAPACITY_CASE && process.env.CAPACITY_CASE !== tag) continue;
      try {
        await run(browser, tag, viewport);
      } catch (error) {
        failures++;
        console.error(`FAIL  ${tag} — ${String(error.message).replace(/\b\d{8}\b/g, "[가림]")}`);
      }
    }
  } finally {
    await browser.close();
  }
}
writeFileSync(join(evidence, "geometry.json"), JSON.stringify(results, null, 2));
assert.equal(failures, 0);
