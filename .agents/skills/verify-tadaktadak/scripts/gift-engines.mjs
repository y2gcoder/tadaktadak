#!/usr/bin/env node
// 선물함 모바일 여정(#57). 사용법과 판정은 features/gifts-midnight.md를 본다.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRoomMap, dismissControlsGuide, examine, spotOf, stockingIn, touchDriver, walkTo } from "./game-room.mjs";

const [base, clockFile, evidence] = process.argv.slice(2);
if (!base || !clockFile || !evidence || !process.env.PLAYWRIGHT_CORE) {
  console.error("사용법: PLAYWRIGHT_CORE=<dir> node gift-engines.mjs <base-url> <clock-file> <증거-디렉터리>");
  process.exit(2);
}
const { chromium, webkit } = await import(pathToFileURL(join(process.env.PLAYWRIGHT_CORE, "index.mjs")).href);
mkdirSync(evidence, { recursive: true });
const PRE = "2026-12-24T14:59:59.999Z";
const OPEN = "2026-12-24T15:00:00.000Z";
const AFTER = "2026-12-24T15:00:00.001Z";
const AUTHOR = ["시험별", "시험눈"];
// 200자 안에서 두 화면 높이 모두 세로 스크롤이 생기도록 줄을 나눈다.
const LONG = ["시험 첫 선물", ...Array.from({ length: 40 }, (_, i) => `줄${i + 1}`)].join("\n");
const BODY = [LONG, "", "기존 글 전용 시험 선물", "자정 뒤 시험 선물"];
const ITEMS = ["코코아", "쿠키", "별"];
const CARD = "시험 양말에 넣은 카드";
// 거실은 걷는 지도다(#111). 물건과 양말은 그 앞에 서서 A로 연다. 양말 칸은 방 상태의 참여자 순서로 찾으니(stockingIn)
// 여섯 칸 지도 하나로 걷는다. 터치 입력은 A 버튼이 초점을 받아 창을 닫으면 그리로 돌아온다(examine 버튼).
const MAP = createRoomMap(6);
const SELECTOR = { examine: ".winter-room__examine", menu: ".winter-room__dialog[open]", shelf: ".gift-shelf[open]" };
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const dialog = (page) => page.locator("dialog[open]").last();
const focusIs = (locator) => locator.evaluate((el) => el === document.activeElement);
// 키보드로 연 창을 닫은 뒤: 초점이 대화창 밖 거실(문서, 거실 제목, A 버튼 등 창을 열기 전 자리)에 돌아와 다음 키가 거실로 간다.
const focusInRoom = (page) => page.evaluate(() => {
  const active = document.activeElement;
  return !active.closest("dialog") && (active === document.body || !!active.closest(".winter-room"));
});

function clock(iso) {
  writeFileSync(clockFile + ".gift-engines", iso);
  renameSync(clockFile + ".gift-engines", clockFile);
}

async function keyboardClick(page, target) {
  await target.waitFor();
  // 포커스를 강제로 옮기지 않고 Tab 순서에서 버튼을 찾아 Enter로 누른다.
  for (let i = 0; i < 24; i += 1) {
    if (await focusIs(target)) {
      await page.keyboard.press("Enter");
      return;
    }
    await page.keyboard.press("Tab");
  }
  throw new Error("Tab 순서에서 버튼에 닿지 못했어요");
}

async function giftList(page) {
  return page.evaluate(async () => {
    const response = await fetch(`/api${location.pathname}/gifts`, { cache: "no-store" });
    return { status: response.status, data: await response.json() };
  });
}

async function createRoom(page, name, { guide = true } = {}) {
  await page.goto(base + "/");
  const form = page.locator("#entry-create");
  await form.getByLabel("방에서 쓸 이름").fill(name);
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/rooms\//);
  await button(page, "거실 둘러보기").tap();
  // 이 브라우저에서 거실을 처음 열면 환영창 다음에 조작 안내가 뜬다. 같은 브라우저의 두 번째 방에서는 뜨지 않는다.
  if (guide) await dismissControlsGuide(page);
}

async function placeGift(page, item, body, { keyboard = false, capture } = {}) {
  const activate = (target) => keyboard ? keyboardClick(page, target) : target.tap();
  await examine(page, MAP, "gifts", { input: keyboard ? "keyboard" : "touch" });
  await activate(button(dialog(page), "선물 남기기"));
  const form = page.locator(".gift-composer[open]");
  const choices = form.getByRole("radio");
  assert.equal(await choices.count(), 3);
  assert.equal(await form.locator("input:checked").count(), 0);
  const labels = form.locator(".gift-composer__choice");
  assert.deepEqual(await labels.allTextContents(), ITEMS);
  await form.waitFor({ state: "visible" });
  await page.waitForFunction(() => [...document.querySelectorAll(".gift-composer__choice img")].every((img) => img.naturalWidth === 12));
  const sprites = await labels.evaluateAll((all) => all.map((label) => {
    const img = label.querySelector("img");
    const { width, height } = label.getBoundingClientRect();
    return { src: img.getAttribute("src"), meetsTarget: width >= 48 && height >= 48, crisp: getComputedStyle(img).imageRendering === "pixelated" };
  }));
  assert.equal(new Set(sprites.map(({ src }) => src)).size, 3, "서로 다른 세 픽셀 그림");
  assert.equal(sprites.every(({ meetsTarget, crisp }) => meetsTarget && crisp), true, "48px 이상 선택 영역과 픽셀 렌더링");

  if (keyboard) {
    await page.keyboard.press("Tab");
    assert.equal(await focusIs(choices.first()), true, "Tab으로 첫 아이템에 초점");
    await page.keyboard.press("Space");
    assert.equal(await choices.first().isChecked(), true, "Space로 코코아 선택");
    await page.keyboard.press("ArrowRight");
    assert.equal(await focusIs(form.getByRole("radio", { name: item })), true, "방향키로 다음 아이템에 초점");
  } else {
    await button(form, "트리 아래에 놓기").tap();
    await form.getByText("선물을 하나 골라 주세요.", { exact: true }).waitFor();
    assert.equal(await focusIs(choices.first()), true, "선택 누락 시 첫 아이템으로 초점");
    await labels.getByText(item, { exact: true }).tap();
  }
  assert.equal(await form.getByRole("radio", { name: item }).isChecked(), true);
  assert.equal(await form.locator("input:checked").count(), 1);
  const message = form.getByLabel("한마디 (선택)");
  assert.equal(await message.getAttribute("required"), null);
  if (body) await message.fill(body);
  await capture?.(form);
  await activate(button(form, "트리 아래에 놓기"));
  await form.getByRole("heading", { name: "선물을 놓았어요" }).waitFor();
  await activate(button(form, "거실로"));
  await form.waitFor({ state: "hidden" });
  if (keyboard) assert.equal(await focusInRoom(page), true, "키보드로 작성 창을 닫으면 초점이 거실로 돌아옴");
  else assert.equal(await focusIs(page.locator(SELECTOR.examine)), true, "작성 창을 닫으면 A 버튼에 초점");
}

async function placeLegacyGift(page) {
  const status = await page.evaluate(async (body) => {
    const giftId = crypto.randomUUID().replaceAll("-", "");
    const response = await fetch(`/api${location.pathname}/gifts`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ giftId, body }),
    });
    return response.status;
  }, BODY[2]);
  assert.equal(status, 201, "이전 브라우저의 글 선물 경로");
}

async function assertWrapped(shelf, position) {
  const box = shelf.locator(".gift-shelf__box");
  assert.equal(await box.isVisible(), true, "닫힌 픽셀 상자");
  assert.equal(await box.getAttribute("aria-hidden"), "true", "꾸밈 상자는 접근성 트리에서 숨김");
  assert.equal(await box.getAttribute("focusable"), "false", "꾸밈 상자는 키보드 초점을 받지 않음");
  const html = await shelf.innerHTML();
  assert.equal([...AUTHOR, ...BODY, ...ITEMS].filter(Boolean).some((text) => html.includes(text)), false, "미개봉 아이템·발신자·본문 DOM 비노출");
  assert.equal(await shelf.locator(".gift-item-art").count(), 0);
  const tree = await shelf.ariaSnapshot();
  assert.equal([...AUTHOR, ...BODY, ...ITEMS].filter(Boolean).some((text) => tree.includes(text)), false, "미개봉 접근성 트리 비노출");
  assert.equal(await shelf.getByRole("img").count(), 0, "접근성 트리에 상자 이미지 없음");
  assert.equal(await button(shelf, "선물 열기").count(), position === "locked" ? 0 : 1);
}

async function assertRead(shelf, person, body, item) {
  const names = shelf.locator(".card-inbox__from strong");
  const message = shelf.locator(".card-inbox__body");
  assert.equal(await names.count(), 1);
  assert.equal((await names.textContent()) === person, true, "선택한 선물의 발신자");
  if (body) assert.equal((await message.textContent()) === body, true, "선택한 선물의 본문");
  else assert.equal(await message.count(), 0, "한마디 없는 선물은 본문 영역도 없음");
  const art = shelf.locator(".gift-item-art");
  if (item) {
    await shelf.getByRole("heading", { name: item, exact: true }).waitFor();
    assert.equal(await art.evaluate((img) => img.naturalWidth), 12);
  } else {
    assert.equal(await art.count(), 0, "기존 글 선물에는 아이템 그림 없음");
  }
  const html = await shelf.innerHTML();
  assert.equal(BODY.some((other) => other && other !== body && html.includes(other)), false, "다른 선물 본문은 DOM에 없음");
  assert.equal(await shelf.locator(".gift-shelf__box").count(), 0);
  const tree = await shelf.ariaSnapshot();
  assert.equal(tree.split(person).length - 1, 1, "접근성 스냅샷에 발신자 한 번");
}

async function fillRoomForCapacity(browser, owner) {
  const roomPath = "/api" + new URL(owner.url()).pathname;
  const { room } = await (await owner.request.get(base + roomPath)).json();
  const names = ["한별", "두별", "세별", "네별", "다섯별"];
  const guests = await Promise.all(names.map(() => browser.newContext()));
  try {
    for (const [i, context] of guests.entries()) {
      assert.equal((await context.request.post(base + "/api/rooms/join", { data: { code: room.code, name: names[i] } })).status(), 201);
    }
    for (const context of [owner.context(), ...guests]) {
      for (const item of ["cocoa", "star"]) {
        const giftId = randomUUID().replaceAll("-", "");
        assert.equal((await context.request.post(base + roomPath + "/gifts/items", { data: { giftId, item } })).status(), 201);
      }
    }
    for (const [x, y] of [[100, 53], [94, 66], [106, 66], [89, 82], [100, 82], [111, 82]]) {
      const data = { id: randomUUID(), kind: "ball", x, y };
      assert.equal((await owner.request.post(base + roomPath + "/decorations", { data })).status(), 201);
    }
  } finally {
    await Promise.all(guests.map((context) => context.close()));
  }
  return names;
}

async function assertTwelveBoxes(page) {
  const boxes = page.locator(".gift-boxes__box");
  assert.equal(await boxes.count(), 12);
  await boxes.evaluateAll(async (items) => {
    await Promise.allSettled(items.flatMap((item) => item.getAnimations().map((animation) => animation.finished)));
  });
  const layout = await boxes.evaluateAll((items) => {
    const scene = document.querySelector(".winter-room__viewport").getBoundingClientRect();
    const label = document.querySelector(".winter-room__textbox").getBoundingClientRect();
    const rects = items.map((item) => item.getBoundingClientRect());
    const overlaps = (a, b) => Math.min(a.right, b.right) > Math.max(a.left, b.left)
      && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top);
    return items.every((item, i) => {
      const r = rects[i];
      return r.width > 0 && r.height > 0 && r.top >= scene.top && r.bottom <= scene.bottom
        && r.left >= scene.left && r.right <= scene.right && !overlaps(r, label)
        && !rects.slice(i + 1).some((other) => overlaps(r, other))
        && item.getAttribute("aria-hidden") === "true" && getComputedStyle(item).pointerEvents === "none";
    });
  });
  assert.equal(layout, true, "선물 앞에 서면 상자 12개가 거실 화면 안에서 서로 또는 선물 이름 글상자와 겹치지 않음");
}

async function scenario(browser, tag, width, height) {
  const contextOptions = { viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  const ownerContext = await browser.newContext(contextOptions);
  const friendContext = await browser.newContext(contextOptions);
  const owner = await ownerContext.newPage();
  const friend = await friendContext.newPage();
  owner.setDefaultTimeout(8000);
  friend.setDefaultTimeout(8000);
  const pages = [owner, friend];
  let step = "입장";
  let time = "2026-12-24T14:59:00.000Z";
  const setTime = (value) => { time = value; clock(value); };
  const pass = () => console.log(`ok  ${tag} ${time} ${step}`);
  const shot = async (page, name, active = page.locator(SELECTOR.shelf)) => {
    const filename = join(evidence, `${tag}-${name}`);
    await page.screenshot({ path: filename + ".png", mask: [page.locator(".room-code, .personal-code-value, #entry-create input, #entry-join input, #entry-reenter input")] });
    if (await active.isVisible()) writeFileSync(filename + ".txt", await active.ariaSnapshot() + "\n");
  };
  const shelf = owner.locator(SELECTOR.shelf);
  const heading = async (s, name) => {
    const title = s.getByRole("heading", { name, exact: true });
    await title.waitFor();
    return title;
  };
  const boxCount = (page, n) => page.locator(`.gift-boxes[data-count="${n}"]`).waitFor();

  try {
    setTime(time);
    await createRoom(owner, AUTHOR[0]);
    await button(owner, "초대하기").tap();
    const code = (await owner.locator(".room-panel--invite .room-code").textContent()).replace(/\D/g, "");
    await button(dialog(owner), "닫기").tap();
    await friend.goto(base + "/");
    const joinForm = friend.locator("#entry-join");
    await joinForm.getByLabel("방 입장 코드 (숫자 8자리)").fill(code);
    await joinForm.getByLabel("방에서 쓸 이름").fill(AUTHOR[1]);
    await friend.keyboard.press("Enter");
    await friend.waitForURL(owner.url());
    await button(friend, "거실 둘러보기").tap();
    await dismissControlsGuide(friend);
    pass();

    step = "작성·동기화와 카드·장식 저장";
    await boxCount(owner, 0);
    await placeGift(owner, ITEMS[0], BODY[0], { capture: (form) => shot(owner, "00-compose-cocoa", form) });
    await friend.locator('.gift-boxes[data-count="1"]').waitFor({ timeout: 4000 });
    setTime("2026-12-24T14:59:30.000Z");
    await placeGift(friend, ITEMS[1], BODY[1], { keyboard: true, capture: (form) => shot(friend, "00-compose-cookie", form) });
    await boxCount(owner, 2);
    setTime("2026-12-24T14:59:40.000Z");
    await placeLegacyGift(owner);
    await boxCount(owner, 3);
    await examine(owner, MAP, await stockingIn(owner, AUTHOR[1]), { name: `${AUTHOR[1]}의 양말` });
    await dialog(owner).getByLabel("카드 내용").fill(CARD);
    await button(dialog(owner), "카드 보내기").tap();
    await dialog(owner).getByRole("heading", { name: "카드를 보냈어요" }).waitFor();
    await button(dialog(owner), "거실로").tap();
    await examine(owner, MAP, "tree", { name: "트리" });
    await button(dialog(owner), "장식 달기").tap();
    await owner.locator(".tree-editor__palette button").first().tap();
    const canvas = owner.getByRole("application", { name: "장식을 달 자리 고르기" });
    await canvas.press("Enter");
    await button(dialog(owner), "다 꾸몄어요").tap();
    await friend.locator(".tree-decorations__item").waitFor();
    pass();

    step = "공개 1ms 전 거실·선물함과 두 세션의 잠긴 응답";
    setTime(PRE);
    for (const page of pages) {
      const { status, data } = await giftList(page);
      assert.equal(status, 200);
      assert.equal(data.open, false);
      assert.equal(data.gifts.length, 3);
      assert.equal(data.gifts.every((gift) => Object.keys(gift).join() === "id"), true, "상자 ID만 응답");
    }
    await examine(owner, MAP, "gifts");
    await shot(owner, "01-locked-room");
    assert.equal(await button(dialog(owner), "선물 열어 보기").count(), 0);
    await button(owner.locator(SELECTOR.menu), "선물함 보기").tap();
    await heading(shelf, "아직 포장돼 있어요");
    await assertWrapped(shelf, "locked");
    await shot(owner, "02-locked-shelf");
    pass();

    step = "정각 공개·첫 상자, 터치 개봉, 읽기 스크롤, 다음·이전 이동";
    setTime(OPEN);
    const opened = (await giftList(owner)).data;
    assert.equal(opened.open, true);
    assert.equal(opened.gifts.length, 3);
    assert.deepEqual(opened.gifts.map(({ item, from, body }) => [item, from.name, body]), [
      ["cocoa", AUTHOR[0], BODY[0]], ["cookie", AUTHOR[1], BODY[1]], [undefined, AUTHOR[0], BODY[2]],
    ]);
    const first = await heading(shelf, "선물 1 / 3");
    assert.equal(await focusIs(first), true);
    await assertWrapped(shelf, "first");
    await shot(owner, "03-wrapped-first");
    await button(shelf, "선물 열기").tap();
    await assertRead(shelf, AUTHOR[0], BODY[0], ITEMS[0]);
    assert.equal(await focusIs(first), true);
    await shot(owner, "04-opened-first");
    const beforeScroll = await owner.evaluate(() => scrollY);
    await owner.keyboard.press("PageDown");
    await owner.waitForFunction((selector) => {
      const el = document.querySelector(selector);
      return el.scrollTop > 0;
    }, SELECTOR.shelf);
    const fits = await shelf.evaluate((el) => {
      const close = [...el.querySelectorAll("button")].find((b) => b.textContent === "거실로");
      const r = close.getBoundingClientRect();
      return el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth
        && r.height >= 44 && r.bottom <= innerHeight && r.top >= 0
        && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === close;
    });
    assert.equal(fits, true, "스크롤 뒤에도 닫기 버튼이 화면 안에 있고 가로 넘침 없음");
    assert.equal(await owner.evaluate(() => scrollY), beforeScroll, "거실 스크롤은 그대로");
    await shot(owner, "05-scrolled-first");
    await button(shelf, "다음 선물").tap();
    await heading(shelf, "선물 2 / 3");
    assert.equal(await shelf.evaluate((el) => el.scrollTop), 0, "다음 상자는 읽기 시작 위치");
    await assertWrapped(shelf, "next");
    await shot(owner, "06-wrapped-next");
    await button(shelf, "이전 선물").tap();
    await heading(shelf, "선물 1 / 3");
    await assertRead(shelf, AUTHOR[0], BODY[0], ITEMS[0]);
    await button(shelf, "거실로").tap();
    await shelf.waitFor({ state: "hidden" });
    assert.equal(await focusIs(owner.locator(SELECTOR.examine)), true, "터치 닫기 뒤 A 버튼에 초점");
    assert.equal(await owner.evaluate(() => scrollY), beforeScroll, "닫은 뒤 거실 위치가 그대로");
    pass();

    step = "1ms 뒤 키보드 탐색·개봉·Esc";
    setTime(AFTER);
    const friendShelf = friend.locator(SELECTOR.shelf);
    await examine(friend, MAP, "gifts", { input: "keyboard" });
    await keyboardClick(friend, button(friend.locator(SELECTOR.menu), "선물 열어 보기"));
    await heading(friendShelf, "선물 1 / 3");
    await assertWrapped(friendShelf, "first");
    await keyboardClick(friend, button(friendShelf, "다음 선물"));
    await heading(friendShelf, "선물 2 / 3");
    await assertWrapped(friendShelf, "next");
    await keyboardClick(friend, button(friendShelf, "선물 열기"));
    await assertRead(friendShelf, AUTHOR[1], BODY[1], ITEMS[1]);
    await shot(friend, "07-opened-next-keyboard");
    await keyboardClick(friend, button(friendShelf, "다음 선물"));
    await heading(friendShelf, "선물 3 / 3");
    await assertWrapped(friendShelf, "next");
    await keyboardClick(friend, button(friendShelf, "선물 열기"));
    await assertRead(friendShelf, AUTHOR[0], BODY[2]);
    await shot(friend, "07-opened-legacy");
    await keyboardClick(friend, button(friendShelf, "이전 선물"));
    await heading(friendShelf, "선물 2 / 3");
    await keyboardClick(friend, button(friendShelf, "이전 선물"));
    await heading(friendShelf, "선물 1 / 3");
    await assertWrapped(friendShelf, "first");
    await friend.keyboard.press("Escape");
    await friendShelf.waitFor({ state: "hidden" });
    assert.equal(await focusInRoom(friend), true, "Esc 뒤 초점이 거실로 돌아옴");
    await friend.keyboard.press("Space");
    await friend.getByRole("dialog", { name: "선물", exact: true }).waitFor();
    await friend.keyboard.press("Escape");
    await friend.locator(SELECTOR.menu).waitFor({ state: "detached" });
    pass();

    step = "자정 뒤 새 선물·선택·초점 유지·다른 선물 DOM 비노출";
    await examine(owner, MAP, "gifts");
    await button(owner.locator(SELECTOR.menu), "선물 열어 보기").tap();
    await heading(shelf, "선물 1 / 3");
    await assertWrapped(shelf, "first");
    await button(shelf, "다음 선물").tap();
    await heading(shelf, "선물 2 / 3");
    await button(shelf, "이전 선물").focus();
    await placeGift(friend, ITEMS[2], BODY[3], { capture: (form) => shot(friend, "08-compose-star", form) });
    await heading(shelf, "선물 2 / 4");
    assert.equal(await focusIs(button(shelf, "이전 선물")), true, "목록 갱신은 초점을 가져가지 않음");
    await assertWrapped(shelf, "next");
    await button(shelf, "다음 선물").tap();
    await heading(shelf, "선물 3 / 4");
    await assertWrapped(shelf, "next");
    await button(shelf, "다음 선물").tap();
    await heading(shelf, "선물 4 / 4");
    await assertWrapped(shelf, "new");
    await shot(owner, "08-wrapped-new");
    await button(shelf, "선물 열기").tap();
    await assertRead(shelf, AUTHOR[1], BODY[3], ITEMS[2]);
    await shot(owner, "09-opened-new");
    pass();

    step = "받은 카드 열람 회귀";
    await examine(friend, MAP, await stockingIn(friend, AUTHOR[1]), { name: `${AUTHOR[1]}의 양말 (나)` });
    await button(dialog(friend), "받은 카드 보기").tap();
    await button(dialog(friend), "카드 열기").tap();
    await dialog(friend).getByText(CARD, { exact: true }).waitFor();
    await button(dialog(friend), "거실로").tap();
    pass();

    step = "선물 개봉 후 거실 움직임 멈춤·재개";
    await button(friend, "움직임 멈추기").tap();
    await friend.locator('.winter-room__tiles[data-motion="paused"]').waitFor();
    await button(friend, "움직임 다시 켜기").tap();
    await friend.locator('.winter-room__tiles[data-motion="running"]').waitFor();
    await button(friend, "움직임 멈추기").waitFor();
    pass();

    step = "내보낸 사람의 선물은 열린 선물함에서 사라짐";
    const admin = await ownerContext.newPage();
    admin.setDefaultTimeout(8000);
    await admin.goto(owner.url());
    await button(admin, "참여자 2명").tap();
    await button(admin, `${AUTHOR[1]} 님 내보내기`).tap();
    await button(admin.locator(".room-management-dialog[open]"), "내보내기").tap();
    await admin.getByRole("heading", { name: "함께 있는 사람 1명" }).waitFor();
    await admin.close();
    await heading(shelf, "선물 1 / 2");
    await boxCount(owner, 2);
    await assertWrapped(shelf, "first");
    await friend.getByRole("heading", { name: "들어갈 수 없는 방" }).waitFor();
    assert.equal((await giftList(friend)).status, 404);
    await shot(owner, "10-wrapped-after-removal");
    pass();

    step = "공개 뒤 빈 선물함";
    await createRoom(owner, AUTHOR[0], { guide: false });
    assert.equal((await giftList(owner)).data.gifts.length, 0);
    await boxCount(owner, 0);
    await examine(owner, MAP, "gifts");
    await button(owner.locator(SELECTOR.menu), "선물 열어 보기").tap();
    await heading(shelf, "남긴 선물이 없어요");
    assert.equal(await shelf.getByRole("button").count(), 1, "빈 선물함에는 거실로만 표시");
    await shot(owner, "11-empty");
    pass();

    step = "6인 방 상자 12개와 양말 조작, 참여자별 한도";
    await button(shelf, "거실로").tap();
    setTime(PRE);
    const names = await fillRoomForCapacity(browser, owner);
    await boxCount(owner, 12);
    await button(owner, "참여자 6명").waitFor();
    await walkTo(touchDriver(owner), MAP, spotOf(MAP, "gifts"));
    await owner.locator(".winter-room__viewport").scrollIntoViewIfNeeded();
    await assertTwelveBoxes(owner);
    await shot(owner, "12-twelve-boxes", owner.locator(".winter-room__viewport"));
    const stockings = [...names, AUTHOR[0]].map((name) => [{ participant: name }, `${name}의 양말${name === AUTHOR[0] ? " (나)" : ""}`]);
    for (const [target, name] of [...stockings, ["window", "창문"], ["fireplace", "벽난로"]]) {
      await examine(owner, MAP, target.participant ? await stockingIn(owner, target.participant) : target, { name });
      await button(dialog(owner), "닫기").tap();
      await owner.locator("dialog[open]").waitFor({ state: "detached" });
    }
    const wrappedFull = (await giftList(owner)).data;
    assert.equal(wrappedFull.open, false);
    assert.equal(wrappedFull.gifts.length, 12);
    assert.ok(wrappedFull.gifts.every((gift) => Object.keys(gift).join() === "id"));
    await examine(owner, MAP, "gifts");
    await button(dialog(owner), "선물 남기기").tap();
    const composer = owner.locator(".gift-composer[open]");
    await composer.getByText("한 사람당 선물을 최대 2개 놓을 수 있어요.", { exact: true }).waitFor();
    await composer.locator(".gift-composer__choice").first().tap();
    await button(composer, "트리 아래에 놓기").tap();
    await composer.getByRole("alert").filter({ hasText: "선물을 이미 2개" }).waitFor();
    await shot(owner, "13-gift-limit", composer);
    await button(composer, "닫기").tap();
    await examine(owner, MAP, "gifts");
    await button(owner.locator(SELECTOR.menu), "선물함 보기").tap();
    setTime(OPEN);
    await heading(shelf, "선물 1 / 12");
    for (let i = 1; i < 12; i++) await button(shelf, "다음 선물").tap();
    await heading(shelf, "선물 12 / 12");
    await button(shelf, "선물 열기").tap();
    await shelf.locator(".card-inbox__from").waitFor();
    await button(shelf, "거실로").tap();

    await examine(owner, MAP, "tree", { name: "트리" });
    await button(dialog(owner), "장식 달기").tap();
    const editor = owner.locator(".tree-editor[open]");
    await editor.getByText("내 장식 6개 (최대 6개) · 모두 6개", { exact: true }).waitFor();
    await editor.getByRole("application", { name: "장식을 달 자리 고르기" }).press("Enter");
    await editor.getByRole("status").filter({ hasText: "장식은 한 사람당 최대 6개" }).waitFor();
    await shot(owner, "14-decoration-limit", editor);
    await button(editor, "다 꾸몄어요").tap();
    pass();
  } catch (error) {
    for (const [i, page] of pages.entries()) {
      // 입장 실패 화면에도 방 코드 값이 남을 수 있으므로 폼과 코드 표시를 가린다.
      await shot(page, `failure-${i + 1}`).catch(() => {});
    }
    const detail = error.message.split("\n")[0].replace(/\b[0-9]{8}\b/g, "[가림]");
    throw new Error(`${tag} ${time} ${step} — ${detail}`);
  } finally {
    await ownerContext.close();
    await friendContext.close();
  }
}

let failures = 0;
for (const [engineName, engine] of Object.entries({ chromium, webkit })) {
  const browser = await engine.launch();
  console.log(`\n${engineName} ${browser.version()}`);
  try {
    for (const [width, height] of [[320, 568], [390, 844]]) {
      try {
        await scenario(browser, `${engineName}-${width}x${height}`, width, height);
      } catch (error) {
        failures += 1;
        console.error("FAIL " + error.message);
      }
    }
  } finally {
    await browser.close();
  }
}
console.log(`\n선물함 여정 ${4 - failures}/4 통과, ${failures} FAIL`);
process.exitCode = failures ? 1 : 0;
