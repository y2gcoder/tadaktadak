#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { CARDS_OPEN_AT } from "../../../../shared/cards.ts";
import { PHOTO_BYTES, PHOTO_TYPE } from "../../../../shared/photos.ts";
import { dismissWelcome } from "./dismiss-welcome.mjs";

const [base, evidence, clockFile, mainClient] = process.argv.slice(2);
const core = process.env.PLAYWRIGHT_CORE;
assert.ok(base && evidence && clockFile && mainClient && core,
  "사용법: PLAYWRIGHT_CORE=<dir> node room-capacity-engines.mjs <base-url> <증거-디렉터리> <clock-file> <main-dist/client>");
assert.equal(new URL(base).hostname, "127.0.0.1");
const clockRun = dirname(clockFile);
assert.equal(new URL(base).port, readFileSync(join(clockRun, "port"), "utf8").trim());
const serverPid = readFileSync(join(clockRun, "server.pid"), "utf8").trim();
const dbFile = execFileSync("lsof", ["-p", serverPid, "-Fn"], { encoding: "utf8" }).split("\n")
  .find((line) => /^n.*\/tadak-clock\.[^/]+\/d1\.sqlite$/.test(line))?.slice(1);
assert.ok(dbFile && realpathSync(dbFile).startsWith(realpathSync(tmpdir()) + sep + "tadak-clock."));
const mainDir = resolve(mainClient);
assert.ok(existsSync(join(mainDir, "index.html")));
mkdirSync(evidence, { recursive: true });
const { chromium, webkit } = await import(pathToFileURL(join(core, "index.mjs")).href);
const scene = ".winter-room__scene";
const mantel = ".winter-room__mantel";
const stock = ".winter-room__stocking";
const objects = ".tree-decorations__item, .gift-boxes__box, .photo-frame__picture > canvas";
const before = new Date(Date.parse(CARDS_OPEN_AT) - 1000).toISOString();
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
const results = [];
const button = (page, name) => page.getByRole("button", { name, exact: true });
const dialogs = (page) => page.locator("dialog[open]");
const joinForm = (page) => page.getByRole("form", { name: "입장 코드로 들어가기", exact: true });
const stocking = (page, name, own = false) => button(page, `${name}의 양말${own ? " (나)" : ""}`);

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

async function stable(page, count, height) {
  await page.getByRole("heading", { name: "겨울 거실", exact: true }).waitFor();
  await page.waitForFunction(([scene, mantel, stock, count, height]) => {
    const img = document.querySelector(`${scene} > img`);
    return img?.naturalHeight === height && document.querySelectorAll(`${mantel} ${stock}`).length === count;
  }, [scene, mantel, stock, count, height]);
  await page.evaluate(() => document.fonts.ready);
}

async function measurements(page) {
  return page.locator(scene).evaluate((room, objects) => {
    const rect = (el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x, y, width, height };
    };
    const elements = (sel) => [...room.querySelectorAll(sel)].map(rect);
    const roomRect = rect(room);
    const animations = room.querySelector(".room-ambience").getAnimations({ subtree: true });
    const sparks = [...room.querySelectorAll(".room-ambience__spark")].map((spark) => {
      const { e, f } = spark.getCTM();
      return { x: e, y: f };
    });
    return {
      room: roomRect, image: elements(":scope > img")[0],
      stocks: elements(".winter-room__stocking"), names: elements(".winter-room__stocking-name"),
      objects: elements(".winter-room__object, .photo-frame"),
      panes: elements(".tree-decorations, .gift-boxes, .room-ambience"),
      items: elements(objects),
      glass: room.querySelector(".room-ambience clipPath").innerHTML,
      sparks,
      animationStates: animations.map(({ playState }) => playState),
    };
  }, objects);
}

async function compareMain(owner, roomUrl, count, tag) {
  const reference = await owner.context().newPage();
  try {
    await reference.route("**/*", async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname.startsWith("/api/")) return route.continue();
      const relative = pathname.startsWith("/rooms/") ? "index.html" : pathname.slice(1);
      const path = resolve(mainDir, relative);
      if (!path.startsWith(mainDir + sep) || !existsSync(path)) return route.abort();
      await route.fulfill({ path });
    });
    await reference.goto(roomUrl);
    await stable(reference, count, 144);
    if (count === 4) await waitForSavedObjects(reference);
    const a = await measurements(reference);
    const b = await measurements(owner);
    // 동일한 방·브라우저 세션에서 main 정적 빌드와 좌표 및 거실 캡처를 대조한다.
    assert.deepEqual(b, a, `${count}명 main 기하`);
    const main = await reference.locator(scene).screenshot({ path: join(evidence, `${tag}-main-${count}.png`) });
    const candidate = await owner.locator(scene).screenshot({ path: join(evidence, `${tag}-room-${count}.png`) });
    assert.ok(candidate.equals(main), `${count}명 main 정지 거실 PNG 일치`);
    return b;
  } finally {
    await reference.close();
    await owner.bringToFront();
  }
}

async function verifyStockings(page, expected) {
  const layout = await page.locator(mantel).evaluate((group) => {
    const windowWidth = document.documentElement.clientWidth;
    const windowHeight = window.innerHeight;
    const scene = group.closest(".winter-room__scene");
    const mantel = group.getBoundingClientRect();
    const controls = [...scene.querySelectorAll(".winter-room__object, .photo-frame"),
      ...document.querySelectorAll(".room-menu__button, .room-door")].map((el) => el.getBoundingClientRect());
    const buttons = [...group.querySelectorAll("button")];
    const boxes = buttons.map((button) => button.getBoundingClientRect());
    const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    return buttons.map((button, i) => {
      const box = boxes[i];
      const label = button.querySelector(".winter-room__stocking-name");
      const range = document.createRange();
      range.selectNodeContents(label);
      const text = [...range.getClientRects()];
      const line = getComputedStyle(button, "::before");
      const labelBounds = label.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const rope = { left: x - parseFloat(line.width) / 2, right: x + parseFloat(line.width) / 2,
        top: mantel.top, bottom: box.top };
      const hits = [2, box.width / 2, box.width - 2].flatMap((dx) =>
        [2, box.height / 2, box.height - 2].map((dy) =>
          document.elementFromPoint(box.left + dx, box.top + dy)?.closest("button") === button));
      const blockers = [...controls, ...boxes.filter((_, j) => i !== j)];
      const otherArt = group.querySelectorAll(".winter-room__stocking-name, .winter-room__stocking-sprite");
      return {
        name: label.textContent, x, y: box.top, width: box.width, height: box.height,
        inView: box.left >= 0 && box.top >= 0 && box.right <= windowWidth && box.bottom <= windowHeight,
        fullName: text.length > 0 && text.every((r) => r.left >= labelBounds.left - 0.5 && r.right <= labelBounds.right + 0.5
          && r.top >= box.top && r.bottom <= box.bottom + 3),
        hits, overlap: blockers.some((r) => overlap(box, r)),
        ropeClear: line.pointerEvents === "none" && [...otherArt].every((el) =>
          !overlap(rope, el.getBoundingClientRect())),
        ropeStart: mantel.top,
      };
    });
  });
  const picture = await page.locator(scene + " > img").boundingBox();
  assert.ok(picture.y >= 0 && picture.y + picture.height <= page.viewportSize().height, "첫 화면에 확장 그림 전체");
  assert.deepEqual(layout.map(({ name }) => name), expected);
  for (const { name, width, height, fullName, inView, hits, overlap, ropeClear } of layout) {
    assert.ok(width >= 44 && height >= 44 && fullName && inView && !overlap && ropeClear && hits.every(Boolean),
      JSON.stringify({ name, width, height, fullName, inView, hits, overlap, ropeClear }));
  }
  assert.ok(layout.every(({ x, y, ropeStart }, i) => y === layout[i % 2].y && (i === 0 || x > layout[i - 1].x)
    && ropeStart === layout[0].ropeStart));
  assert.ok(layout[0].y < layout[1].y);
  return layout;
}

async function waitForSavedObjects(page) {
  await Promise.all(objects.split(", ").map((selector) => page.locator(selector).waitFor({ state: "attached" })));
}

function verifyShift(small, large) {
  assert.equal(large.image.width, small.image.width);
  assert.ok(Math.abs(large.image.height - small.image.height - 42 * small.image.width / 128) < 0.1);
  assert.equal(large.glass, small.glass);
  assert.deepEqual(large.animationStates, Array(6).fill("paused"));
  const shift = 42 * small.image.width / 128;
  function compare(previous, current, dy, keepHeight = true) {
    assert.ok(Math.abs(current.x - large.image.x - (previous.x - small.image.x)) < 0.1);
    assert.ok(Math.abs(current.y - large.image.y - (previous.y - small.image.y) - dy) < 0.1);
    assert.ok(Math.abs(current.width - previous.width) < 0.1);
    assert.ok(!keepHeight || Math.abs(current.height - previous.height) < 0.1);
  }
  small.objects.forEach((r, i) => compare(r, large.objects[i], i < 2 ? 0 : shift));
  small.panes.forEach((r, i) => compare(r, large.panes[i], i ? shift : 0, i !== 0));
  assert.equal(large.items.length, small.items.length);
  small.items.forEach((r, i) => compare(r, large.items[i], i === 2 ? 0 : shift));
  small.sparks.forEach(({ x, y }, i) => {
    assert.ok(Math.abs(x - large.sparks[i].x) < 0.1 && Math.abs(y + shift - large.sparks[i].y) < 0.1);
  });
}

async function verifyExpandedMotion(page) {
  const ambience = page.locator(".room-ambience");
  const animations = () => ambience.evaluate((svg) => svg.getAnimations({ subtree: true }).map(({ playState, currentTime }) => ({
    playState, currentTime,
  })));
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
    throw new Error(`${name} 양말 활성화 — ${error.message}`);
  });
  if (!own) assert.equal(await dialog.locator(".card-composer__recipient strong").textContent(), name);
  return dialog;
}

async function showcase(page, count) {
  for (const [i, name] of names.slice(0, count).entries()) {
    const target = stocking(page, name, i === 0);
    await target.tap({ position: { x: 3, y: 3 } });
    await openStocking(page, name, i === 0);
    await close(page);
    assert.ok(await target.evaluate((el) => document.activeElement === el), `${name} 터치 후 초점 복귀`);
  }
  await button(page, "트리").focus();
  for (const [i, name] of names.slice(0, count).entries()) {
    const target = stocking(page, name, i === 0);
    await page.keyboard.press("Tab");
    assert.ok(await target.evaluate((el) => document.activeElement === el && el.matches(":focus-visible")
      && getComputedStyle(el).outlineStyle !== "none"), `${name} Tab 초점 표시`);
    for (const key of ["Enter", "Space"]) {
      await page.keyboard.press(key);
      await openStocking(page, name, i === 0);
      await page.keyboard.press("Escape");
      await waitClosed(page);
      assert.ok(await target.evaluate((el) => document.activeElement === el), `${name} ${key} 후 초점 복귀`);
    }
  }
}

function seedLegacy(roomId) {
  const db = new DatabaseSync(dbFile);
  const id = randomUUID();
  try {
    db.prepare("insert into participants (id, room_id, name, role, joined_at) values (?, ?, ?, 'member', ?)").run(
      id, roomId, legacyName, new Date().toISOString(),
    );
  } finally {
    db.close();
  }
  return id;
}

async function run(browser, tag, viewport) {
  const contexts = [];
  const device = async (hasTouch = true) => {
    const context = await browser.newContext({ viewport, hasTouch, reducedMotion: "reduce" });
    context.setDefaultTimeout(10_000);
    contexts.push(context);
    return context;
  };
  clock(before);
  try {
    const ownerContext = await device();
    const created = await request(ownerContext, "POST", "/api/rooms", 201, { name: names[0] });
    const { code, id } = created.room;
    const roomPath = `/api/rooms/${id}`;
    const roomUrl = new URL(`/rooms/${id}`, base).href;
    const owner = await ownerContext.newPage();
    await owner.goto(roomUrl);
    await stable(owner, 1, 144);
    await compareMain(owner, roomUrl, 1, tag);
    for (const [index, name] of names.slice(1, 4).entries()) {
      await request(await device(false), "POST", "/api/rooms/join", 201, { code, name });
      const count = index + 2;
      await stable(owner, count, 144);
      if (count < 4) await compareMain(owner, roomUrl, count, tag);
    }

    await request(ownerContext, "POST", roomPath + "/decorations", 201, { id: randomUUID(), kind: "heart", x: 100, y: 75 });
    await request(ownerContext, "POST", roomPath + "/gifts/items", 201, { giftId: randomBytes(16).toString("hex"), item: "star" });
    await request(ownerContext, "PUT", roomPath + "/photos/" + randomUUID(), 201, Buffer.alloc(PHOTO_BYTES, 8), { "Content-Type": PHOTO_TYPE });
    await owner.reload();
    await stable(owner, 4, 144);
    await waitForSavedObjects(owner);
    const small = await compareMain(owner, roomUrl, 4, tag);

    const pinned = stocking(owner, names[1]);
    await pinned.press("Enter");
    await openStocking(owner, names[1], false);
    const fifth = await device();
    const fifthPage = await fifth.newPage();
    await fifthPage.goto(new URL("/#entry-join", base).href);
    await joinForm(fifthPage).getByLabel(/방 입장 코드/).fill(code);
    await submitJoin(fifthPage, names[4], 201);
    await dismissWelcome(fifthPage, (target) => target.tap());
    const { me: fifthMe } = await request(fifth, "GET", roomPath, 200);
    assert.equal(fifthMe.name, names[4]);
    await owner.bringToFront();
    await stable(owner, 5, 186);
    await openStocking(owner, names[1], false);
    await owner.keyboard.press("Escape");
    await waitClosed(owner);
    assert.ok(await pinned.evaluate((el) => document.activeElement === el));
    await owner.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });
    verifyShift(small, await measurements(owner));
    const five = await verifyStockings(owner, names.slice(0, 5));
    await owner.screenshot({ path: join(evidence, tag + "-5.png") });
    await showcase(owner, 5);

    const sixContext = await device();
    const sixth = await sixContext.newPage();
    const invite = new URL(`/#invite=${code}`, base).href;
    await sixth.goto(invite);
    await submitJoin(sixth, names[5], 201);
    await dismissWelcome(sixth, (target) => target.tap());
    await stable(sixth, 6, 186);
    await owner.bringToFront();
    await stable(owner, 6, 186);
    await owner.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });
    const six = await verifyStockings(owner, names);
    await owner.screenshot({ path: join(evidence, tag + "-6.png") });
    await showcase(owner, 6);
    await verifyExpandedMotion(owner);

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

    const extra = seedLegacy(id);
    const extraStocking = owner.locator(".winter-room__more-stockings").getByRole("button", { name: `${legacyName}의 양말` });
    await extraStocking.waitFor();
    await stable(owner, 6, 186);
    await extraStocking.tap();
    await openStocking(owner, legacyName, false);
    await close(owner);
    await request(ownerContext, "DELETE", roomPath + "/participants/" + extra, 200);
    await owner.locator(".winter-room__more-stockings").waitFor({ state: "detached" });

    await button(owner, "트리").tap();
    await button(owner, "장식 달기").tap();
    await owner.getByRole("dialog", { name: "트리 꾸미기", exact: true }).waitFor();
    await close(owner, "다 꾸몄어요");
    for (const [label, title] of [["창문", "창문"], ["액자", "사진 액자"], ["벽난로", "벽난로"]]) {
      await button(owner, label).tap();
      await owner.getByRole("dialog", { name: title, exact: true }).waitFor();
      if (label === "액자") await dialogs(owner).locator("canvas").waitFor();
      await close(owner);
    }
    await owner.getByRole("button", { name: /^선물/ }).tap();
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
    await stocking(owner, names[5]).tap();
    const composer = await openStocking(owner, names[5], false);
    await composer.getByLabel("카드 내용").fill(card);
    await button(owner, "카드 보내기").tap();
    await owner.getByRole("heading", { name: "카드를 보냈어요" }).waitFor();
    await close(owner, "거실로");

    await sixth.bringToFront();
    await stocking(sixth, names[5], true).tap();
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
    await stable(owner, 5, 186);
    await fifthPage.bringToFront();
    await stable(fifthPage, 5, 186);
    assert.equal((await request(fifth, "GET", roomPath, 200)).me.id, fifthMe.id);
    await owner.bringToFront();
    await remove(names[4], 5);
    await fifthPage.bringToFront();
    await stable(owner, 4, 144);
    await fifthPage.getByRole("heading", { name: "들어갈 수 없는 방" }).waitFor();
    await owner.bringToFront();
    await owner.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });
    const restored = await measurements(owner);
    assert.deepEqual(restored, small, "5→4에서 원본 그림·양말·물건·저장 콘텐츠 좌표 복원");
    await owner.screenshot({ path: join(evidence, tag + "-4-restored.png") });
    results.push({ tag, engine: browser.version(), four: small, five, six, restored });
    console.log(`ok    ${tag}: 1~4명 main 정지 장면, 4→5→6→5→4, 모든 양말·이름·입력·초점, 초과 방·만석 안내, 카드와 물건`);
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
