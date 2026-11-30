#!/usr/bin/env node
// 선물함 모바일 여정(#57). 사용법과 판정은 features/gifts-midnight.md를 본다.
import assert from "node:assert/strict";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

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
const BODY = [LONG, "시험 두 번째 선물", "자정 뒤 시험 선물"];
const CARD = "시험 양말에 넣은 카드";
const SELECTOR = { gift: ".winter-room__object--gifts", menu: ".winter-room__dialog[open]", shelf: ".gift-shelf[open]" };
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const dialog = (page) => page.locator("dialog[open]").last();
const focusIs = (locator) => locator.evaluate((el) => el === document.activeElement);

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

async function createRoom(page, name) {
  await page.goto(base + "/");
  const form = page.locator("#entry-create");
  await form.getByLabel("방에서 쓸 이름").fill(name);
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/rooms\//);
}

async function placeGift(page, body) {
  await page.locator(SELECTOR.gift).tap();
  await button(dialog(page), "선물 남기기").tap();
  const form = page.locator(".gift-composer[open]");
  await form.getByLabel("선물에 담을 글").fill(body);
  await button(form, "트리 아래에 놓기").tap();
  await form.getByRole("heading", { name: "선물을 놓았어요" }).waitFor();
  await button(form, "거실로").tap();
  await form.waitFor({ state: "hidden" });
}

async function assertWrapped(shelf, position) {
  const box = shelf.locator(".gift-shelf__box");
  assert.equal(await box.isVisible(), true, "닫힌 픽셀 상자");
  assert.equal(await box.getAttribute("aria-hidden"), "true", "꾸밈 상자는 접근성 트리에서 숨김");
  assert.equal(await box.getAttribute("focusable"), "false", "꾸밈 상자는 키보드 초점을 받지 않음");
  const html = await shelf.innerHTML();
  assert.equal([...AUTHOR, ...BODY].some((text) => html.includes(text)), false, "미개봉 발신자·본문 DOM 비노출");
  assert.equal(await shelf.getByRole("img").count(), 0, "접근성 트리에 상자 이미지 없음");
  assert.equal(await button(shelf, "선물 열기").count(), position === "locked" ? 0 : 1);
}

async function assertRead(shelf, person, body) {
  const names = shelf.locator(".card-inbox__from strong");
  const message = shelf.locator(".card-inbox__body");
  assert.equal(await names.count(), 1);
  assert.equal((await names.textContent()) === person, true, "선택한 선물의 발신자");
  assert.equal((await message.textContent()) === body, true, "선택한 선물의 본문");
  const html = await shelf.innerHTML();
  assert.equal(BODY.some((other) => other !== body && html.includes(other)), false, "다른 선물 본문은 DOM에 없음");
  assert.equal(await shelf.locator(".gift-shelf__box").count(), 0);
  const tree = await shelf.ariaSnapshot();
  assert.equal(tree.split(person).length - 1, 1, "접근성 스냅샷에 발신자 한 번");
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
  const shot = async (page, name) => {
    const filename = join(evidence, `${tag}-${name}`);
    await page.screenshot({ path: filename + ".png", mask: [page.locator(".room-code, .personal-code-value, input")] });
    const active = page.locator(SELECTOR.shelf);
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
    pass();

    step = "작성·동기화와 카드·장식 저장";
    await boxCount(owner, 0);
    await placeGift(owner, BODY[0]);
    await boxCount(friend, 1);
    setTime("2026-12-24T14:59:30.000Z");
    await placeGift(friend, BODY[1]);
    await boxCount(owner, 2);
    await button(owner, `${AUTHOR[1]}의 양말`).tap();
    await dialog(owner).getByLabel("카드 내용").fill(CARD);
    await button(dialog(owner), "카드 보내기").tap();
    await dialog(owner).getByRole("heading", { name: "카드를 보냈어요" }).waitFor();
    await button(dialog(owner), "거실로").tap();
    await button(owner, "트리").tap();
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
      assert.equal(data.gifts.length, 2);
      assert.equal(data.gifts.every((gift) => Object.keys(gift).join() === "id"), true, "상자 ID만 응답");
    }
    await owner.locator(SELECTOR.gift).tap();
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
    assert.equal(opened.gifts.length, 2);
    assert.equal(opened.gifts.every(({ from, body }, i) => from.name === AUTHOR[i] && body === BODY[i]), true);
    const first = await heading(shelf, "선물 1 / 2");
    assert.equal(await focusIs(first), true);
    await assertWrapped(shelf, "first");
    await shot(owner, "03-wrapped-first");
    await button(shelf, "선물 열기").tap();
    await assertRead(shelf, AUTHOR[0], BODY[0]);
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
    await heading(shelf, "선물 2 / 2");
    assert.equal(await shelf.evaluate((el) => el.scrollTop), 0, "다음 상자는 읽기 시작 위치");
    await assertWrapped(shelf, "next");
    await shot(owner, "06-wrapped-next");
    await button(shelf, "이전 선물").tap();
    await heading(shelf, "선물 1 / 2");
    await assertRead(shelf, AUTHOR[0], BODY[0]);
    await button(shelf, "거실로").tap();
    await shelf.waitFor({ state: "hidden" });
    assert.equal(await focusIs(owner.locator(SELECTOR.gift)), true, "터치 닫기 뒤 거실 선물 버튼에 초점");
    assert.equal(await owner.evaluate(() => scrollY), beforeScroll, "닫은 뒤 거실 위치가 그대로");
    pass();

    step = "1ms 뒤 키보드 탐색·개봉·Esc";
    setTime(AFTER);
    const friendShelf = friend.locator(SELECTOR.shelf);
    await keyboardClick(friend, friend.locator(SELECTOR.gift));
    await keyboardClick(friend, button(friend.locator(SELECTOR.menu), "선물 열어 보기"));
    await heading(friendShelf, "선물 1 / 2");
    await assertWrapped(friendShelf, "first");
    await keyboardClick(friend, button(friendShelf, "다음 선물"));
    await heading(friendShelf, "선물 2 / 2");
    await assertWrapped(friendShelf, "next");
    await keyboardClick(friend, button(friendShelf, "선물 열기"));
    await assertRead(friendShelf, AUTHOR[1], BODY[1]);
    await shot(friend, "07-opened-next-keyboard");
    await keyboardClick(friend, button(friendShelf, "이전 선물"));
    await heading(friendShelf, "선물 1 / 2");
    await assertWrapped(friendShelf, "first");
    await friend.keyboard.press("Escape");
    await friendShelf.waitFor({ state: "hidden" });
    assert.equal(await focusIs(friend.locator(SELECTOR.gift)), true, "Esc 뒤 거실 선물 버튼에 초점");
    pass();

    step = "자정 뒤 새 선물·선택·초점 유지·다른 선물 DOM 비노출";
    await owner.locator(SELECTOR.gift).tap();
    await button(owner.locator(SELECTOR.menu), "선물 열어 보기").tap();
    await heading(shelf, "선물 1 / 2");
    await assertWrapped(shelf, "first");
    await button(shelf, "다음 선물").tap();
    await heading(shelf, "선물 2 / 2");
    await button(shelf, "이전 선물").focus();
    await placeGift(friend, BODY[2]);
    await heading(shelf, "선물 2 / 3");
    assert.equal(await focusIs(button(shelf, "이전 선물")), true, "목록 갱신은 초점을 가져가지 않음");
    await assertWrapped(shelf, "next");
    await button(shelf, "다음 선물").tap();
    await heading(shelf, "선물 3 / 3");
    await assertWrapped(shelf, "new");
    await shot(owner, "08-wrapped-new");
    await button(shelf, "선물 열기").tap();
    await assertRead(shelf, AUTHOR[1], BODY[2]);
    await shot(owner, "09-opened-new");
    pass();

    step = "받은 카드 열람 회귀";
    await button(friend, `${AUTHOR[1]}의 양말 (나)`).tap();
    await button(dialog(friend), "받은 카드 보기").tap();
    await button(dialog(friend), "카드 열기").tap();
    await dialog(friend).getByText(CARD, { exact: true }).waitFor();
    await button(dialog(friend), "거실로").tap();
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
    await heading(shelf, "선물 1 / 1");
    await boxCount(owner, 1);
    await assertWrapped(shelf, "first");
    await friend.getByRole("heading", { name: "들어갈 수 없는 방" }).waitFor();
    assert.equal((await giftList(friend)).status, 404);
    await shot(owner, "10-wrapped-after-removal");
    pass();

    step = "공개 뒤 빈 선물함";
    await createRoom(owner, AUTHOR[0]);
    assert.equal((await giftList(owner)).data.gifts.length, 0);
    await boxCount(owner, 0);
    await owner.locator(SELECTOR.gift).tap();
    await button(owner.locator(SELECTOR.menu), "선물 열어 보기").tap();
    await heading(shelf, "남긴 선물이 없어요");
    assert.equal(await shelf.getByRole("button").count(), 1, "빈 선물함에는 거실로만 표시");
    await shot(owner, "11-empty");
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
