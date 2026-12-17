#!/usr/bin/env node
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { dismissWelcome } from "./dismiss-welcome.mjs";
import { createRoomMap, dismissControlsGuide, examine, examineName, keyboardDriver, spotOf, touchDriver, walkTo } from "./game-room.mjs";
import { setPhotoWriteStore, transferPhotoPage } from "../../../../scripts/lib/photo-storage.mjs";
import { isPixelPhoto, readPhotoDetail, PHOTO_BYTES, PHOTO_DETAIL_TYPE, PHOTO_LIMIT, PHOTO_TYPE } from "../../../../shared/photos.ts";

const [base, shots, samples] = process.argv.slice(2);
assert.ok(base && shots && samples && process.env.PLAYWRIGHT_CORE,
  "사용법: PLAYWRIGHT_CORE=<dir> node photo-engines.mjs <base> <증거 디렉터리> <합성 샘플 디렉터리>");
const { chromium, webkit } = await import(pathToFileURL(join(process.env.PLAYWRIGHT_CORE, "index.mjs")).href);
mkdirSync(shots, { recursive: true });
assert.ok(readFileSync(join(samples, "portrait.jpg")).includes("SYNTHETIC-EXIF-67"), "인물 JPEG의 합성 EXIF 확인");

const button = (page, name) => page.getByRole("button", { name, exact: true });
const gallery = (page) => page.getByRole("dialog", { name: "사진 액자", exact: true });
const preview = (page) => gallery(page).getByRole("img", { name: "걸기 전 픽셀 사진" });
const credit = (page, name) => gallery(page).getByRole("img", { name: `${name} 님이 건 픽셀 사진` });
// 거실 게임 화면(#111): 액자는 캐릭터가 액자 앞에 서서 A를 눌러 연다. 방장(터치)은 패드와 A를 탭하고,
// 친구(키보드)는 Tab으로 A에 초점을 둔 채 방향키로 걷고 Space로 A를 누른다. 닫으면 초점이 A로 돌아온다.
const MAP = createRoomMap(6);
const INPUT = new WeakMap();
const examineButton = (page) => button(page, examineName("액자"));
const driver = (page, input = INPUT.get(page)) => (input === "touch" ? touchDriver(page) : keyboardDriver(page));
async function openFrame(page, input = INPUT.get(page)) {
  if (input === "keyboard") {
    await page.locator(".winter-room__motion").focus();
    await page.keyboard.press("Shift+Tab");
    assert.equal(await page.locator(".winter-room__examine").evaluate((node) => node === document.activeElement), true, "Tab으로 A에 초점");
  }
  await examine(page, MAP, "photo", { input, name: "액자" });
  await gallery(page).waitFor();
}
const file = (name, mimeType = "image/jpeg") => ({ name: `SYNTHETIC-ORIGINAL-${name}`, mimeType, buffer: readFileSync(join(samples, name)) });
const dimensionsFile = (width, height) => ({ name: "SYNTHETIC-dimensions.svg", mimeType: "image/svg+xml",
  buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#342c46"/><circle cx="50%" cy="40%" r="25%" fill="#ffd592"/></svg>`),
});

function tracked(page) {
  const records = [];
  const originals = [];
  page.on("request", (request) => {
    const value = request.postDataBuffer();
    const type = request.headers()["content-type"];
    if (request.url().includes("SYNTHETIC-") || type?.startsWith("image/")
      || value?.includes("SYNTHETIC-") || (value?.[0] === 0xff && value?.[1] === 0xd8)) originals.push(true);
    if (!request.url().includes("/photos/")) return;
    records.push({
      method: request.method(),
      url: request.url(),
      type,
      bytes: value?.length,
      valid: value && isPixelPhoto(value.subarray(0, PHOTO_BYTES))
        && (type !== PHOTO_DETAIL_TYPE || Boolean(readPhotoDetail(value.subarray(PHOTO_BYTES)))),
      marker: value?.includes("SYNTHETIC-"),
    });
  });
  return { records, originals };
}

async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(shots, name + ".png"), scale: "css", style: `
    .room-code, .personal-code-value { visibility: hidden !important; }
    .room-ambience * { animation-play-state: paused !important; }
    * { -webkit-tap-highlight-color: transparent !important; }
  ` });
  const panel = gallery(page);
  if (await panel.isVisible()) writeFileSync(join(shots, name + ".txt"), await panel.ariaSnapshot());
}

const pixels = (canvas) => canvas.evaluate((node) =>
  Array.from(node.getContext("2d").getImageData(0, 0, node.width, node.height).data));
const dimensions = (canvas) => canvas.evaluate(({ width, height }) => [width, height]);
const frameCanvas = (page) => page.locator(".photo-frame canvas");
const detailRequest = ({ url }) => url.endsWith("/detail");

function waitForFrame(page, expected) {
  return page.waitForFunction((values) => {
    const canvas = document.querySelector(".photo-frame canvas");
    return canvas && canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data
      .every((value, i) => value === values[i]);
  }, expected);
}

async function pictureLayout(canvas, width, height) {
  const geometry = await canvas.evaluate((node) => {
    const dialog = node.closest("dialog");
    const box = node.getBoundingClientRect();
    const frame = node.closest(".photo-gallery__picture").getBoundingClientRect();
    const body = dialog.querySelector(".room-panel__body").getBoundingClientRect();
    return { w: box.width, h: box.height, left: box.left, right: box.right, top: box.top, bottom: box.bottom,
      frameLeft: frame.left, frameRight: frame.right, bodyLeft: body.left, bodyRight: body.right, available: body.width,
      rem: parseFloat(getComputedStyle(document.documentElement).fontSize), overflow: dialog.scrollWidth > dialog.clientWidth };
  });
  const leftGap = geometry.frameLeft - geometry.bodyLeft;
  const rightGap = geometry.bodyRight - geometry.frameRight;
  assert.ok(leftGap >= -0.5 && rightGap >= -0.5, `사진 프레임이 본문 좌우 안에 들어옴 (좌 ${leftGap}px, 우 ${rightGap}px)`);
  assert.ok(Math.abs(leftGap - rightGap) < 1, `사진 프레임이 본문 중앙에 놓임 (좌 ${leftGap}px, 우 ${rightGap}px)`);
  const maxHeight = Math.min(28 * geometry.rem, Math.max(10 * geometry.rem, height - 20.5 * geometry.rem));
  assert.ok(geometry.h <= maxHeight + 0.5, `사진 높이 ${geometry.h}px ≤ 상한 ${maxHeight}px`);
  assert.equal(geometry.overflow, false);
  assert.ok(geometry.left >= 0 && geometry.right <= width && geometry.top >= 0 && geometry.bottom <= height);
  const [w, h] = await dimensions(canvas);
  assert.ok(Math.abs(geometry.w - geometry.h * w / h) < 1, "캔버스 비율 보존");
  if (w > h) assert.ok(geometry.w >= geometry.available - 14, "가로 사진이 대화창 너비를 사용");
  if (h > w) assert.ok(geometry.h >= (height === 568 ? 220 : 350), "세로 사진이 읽을 수 있는 높이를 사용");
  return [geometry.w, geometry.h];
}

function sameSize(size, expected) {
  assert.ok(size.every((value, i) => Math.abs(value - expected[i]) < 1), "열람과 미리보기 표시 크기 일치");
}

async function reachableControls(page, names) {
  for (const name of names) {
    const fits = await button(gallery(page), name).evaluate((node) => {
      const box = node.getBoundingClientRect();
      const panel = node.closest("dialog").getBoundingClientRect();
      return box.width >= 44 && box.height >= 44 && box.top >= panel.top && box.bottom <= panel.bottom;
    });
    assert.ok(fits, `${name}의 44px 버튼이 대화창 안에 보임`);
  }
}

async function choose(page, payload, tap) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), tap(button(gallery(page), "사진 고르기"))]);
  await chooser.setFiles(payload);
}

async function closePhoto(page, tap) {
  await tap(button(gallery(page), "닫기"));
  await gallery(page).waitFor({ state: "hidden" });
  assert.equal(await examineButton(page).evaluate((node) => node === document.activeElement), true);
}

async function makeRoom(page, guest) {
  await page.goto(base);
  const create = page.locator("section", { has: page.getByRole("heading", { name: "새 방 만들기", exact: true }) });
  await create.getByLabel("방에서 쓸 이름").fill("겨울이");
  await button(create, "방 만들기").click();
  await dismissWelcome(page);
  await dismissGuideOnce(page);
  await page.locator(".winter-room__hero").waitFor();
  await button(page, "초대하기").click();
  const invite = page.getByRole("dialog", { name: "초대하기" });
  const code = (await invite.locator(".room-code").textContent()).replace(/\D/g, "");
  assert.ok(await button(invite, "링크 복사").isVisible());
  await button(invite, "닫기").click();
  await guest.goto(base);
  const joinRoom = guest.locator("section", { has: guest.getByRole("heading", { name: "입장 코드로 들어가기", exact: true }) });
  await joinRoom.getByLabel("방 입장 코드 (숫자 8자리)").fill(code);
  await joinRoom.getByLabel("방에서 쓸 이름").fill("눈송이");
  await button(joinRoom, "들어가기").click();
  await guest.waitForURL(page.url());
  await dismissWelcome(guest);
  await dismissGuideOnce(guest);
  await button(page, "참여자 2명").waitFor();
}

// 이 브라우저(페이지)에서 거실을 처음 열 때만 뜨는 조작 안내를 닫는다.
const guided = new WeakSet();
async function dismissGuideOnce(page) {
  if (guided.has(page)) return;
  await dismissControlsGuide(page, (target) => target.click());
  guided.add(page);
}

// 액자 앞 두 칸 모두에서 A가 '액자'를 가리키고, 그 자리에서 액자 그림(썸네일)이 화면 창 안에 글상자와 겹치지 않게 보이며 A가 44px 이상이다.
async function frameInView(page) {
  for (const spot of MAP.spots.filter((s) => s.target.kind === "object" && s.target.object === "photo")) {
    await walkTo(driver(page), MAP, spot);
    await examineButton(page).waitFor();
  }
  await page.waitForTimeout(300);
  return page.evaluate(() => {
    const box = (selector) => document.querySelector(selector)?.getBoundingClientRect();
    const a = box(".photo-frame"), view = box(".winter-room__viewport"), text = box(".winter-room__textbox"), act = box(".winter-room__examine");
    const meets = (p, q) => p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom;
    return a.width > 0 && a.left >= view.left && a.right <= view.right && a.top >= view.top && a.bottom <= view.bottom
      && !(text && meets(a, text)) && act.width >= 44 && act.height >= 44 && act.top >= 0 && act.bottom <= innerHeight;
  });
}

async function mixedStorage(owner, guest, touch, key, tag, { DB: db, PHOTO_DETAILS: bucket }) {
  await makeRoom(owner, guest);
  const room = new URL(owner.url()).pathname.split("/").at(-1);
  const legacy = randomUUID(), old = randomUUID();
  const oldSource = new Uint8Array(4 + 96 * 128).fill(43);
  oldSource.set([0, 96, 0, 128]);
  const seed = (id, color) => db.prepare(
    `insert into photos (id, room_id, author_id, pixels)
      select ?, room_id, id, ? from participants where room_id = ? and role = 'owner'`,
  ).bind(id, new Uint8Array(PHOTO_BYTES).fill(color), room);
  await db.batch([
    seed(legacy, 137),
    seed(old, 43),
    db.prepare(`insert into photo_details (photo_sequence, pixels)
      select sequence, ? from photos where room_id = ? and id = ?`).bind(oldSource, room, old),
  ]);

  await owner.reload();
  await openFrame(owner);
  await choose(owner, dimensionsFile(128, 96), touch);
  const newDetail = await pixels(preview(owner));
  await touch(button(gallery(owner), "액자에 걸기"));
  await gallery(owner).getByText("사진을 걸었어요.").waitFor();
  await closePhoto(owner, touch);

  const check = async (page, act, phase) => {
    await page.reload();
    await openFrame(page);
    const image = credit(page, "겨울이");
    await image.waitFor();
    assert.deepEqual(await dimensions(image), [128, 96]);
    assert.deepEqual(await pixels(image), newDetail);
    await act(button(gallery(page), "다음 사진"));
    await image.waitFor();
    assert.deepEqual(await dimensions(image), [96, 128]);
    assert.ok((await pixels(image)).every((value, index) => value === [54, 51, 56, 255][index % 4]));
    await shot(page, tag + "-" + phase + "-old-detail");
    await act(button(gallery(page), "다음 사진"));
    await image.waitFor();
    assert.deepEqual(await dimensions(image), [64, 48]);
    assert.ok((await pixels(image)).every((value, index) => value === [149, 195, 235, 255][index % 4]));
    await closePhoto(page, act);
  };

  const sequence = await db.prepare("select sequence from photos where room_id = ? and id = ?").bind(room, old).first("sequence");
  assert.equal((await db.prepare("select count(*) as n from photos where room_id = ? and detail_key is not null").bind(room).first("n")), 1);
  await check(guest, key, "10-before-copy");
  const copied = await transferPhotoPage(db, bucket, "copy", sequence - 1, 1);
  assert.equal(copied.totals.copied, 1);
  assert.equal(copied.totals.bytes, oldSource.length);
  assert.equal((await transferPhotoPage(db, bucket, "prune", sequence - 1, 1)).totals.pruned, 1);
  await check(owner, touch, "11-owner-after-copy");
  await check(guest, key, "12-guest-after-copy");

  const objectKey = await db.prepare("select detail_key from photos where room_id = ? order by sequence desc limit 1")
    .bind(room).first("detail_key");
  const original = await (await bucket.get(objectKey)).arrayBuffer();
  await frameCanvas(guest).waitFor();
  const thumbnail = await pixels(frameCanvas(guest));
  // Only this run's synthetic object. Give the real Worker valid-sized bytes with a bad digest.
  await bucket.put(objectKey, new Uint8Array(original.byteLength));
  try {
    await guest.reload();
    await frameCanvas(guest).waitFor();
    assert.deepEqual(await pixels(frameCanvas(guest)), thumbnail);
    const detail = guest.waitForResponse((response) => response.url().endsWith("/detail"));
    await openFrame(guest);
    assert.equal((await detail).status(), 503);
    await button(gallery(guest), "사진 다시 불러오기").waitFor();
    await shot(guest, tag + "-13-r2-detail-unavailable");
    await closePhoto(guest, key);
    await examine(guest, MAP, "tree", { input: "keyboard", name: "트리" });
    const tree = guest.getByRole("dialog", { name: "트리", exact: true });
    await tree.getByRole("button", { name: "장식 달기" }).waitFor();
    await key(button(tree, "닫기"));
    assert.deepEqual(await pixels(frameCanvas(guest)), thumbnail);
    await shot(guest, tag + "-14-r2-thumbnail");
    await openFrame(guest);
    await button(gallery(guest), "사진 다시 불러오기").waitFor();
  } finally {
    await bucket.put(objectKey, original);
  }
  await key(button(gallery(guest), "사진 다시 불러오기"));
  await credit(guest, "겨울이").waitFor();
  assert.deepEqual(await pixels(credit(guest, "겨울이")), newDetail);
  await shot(guest, tag + "-15-r2-detail-recovered");
  await closePhoto(guest, key);
  console.log(`ok    ${tag} R2 체크섬 오류 503, 거실 썸네일·트리 유지, 같은 액자에서 다시 불러와 픽셀 일치`);
}

async function scenario(browser, engine, width, height, storage) {
  const tag = `${engine}-${width}x${height}`;
  const ok = (message) => console.log(`ok    ${tag} ${message}`);
  const owner = await browser.newPage({ viewport: { width, height }, hasTouch: true, isMobile: engine === "chromium" });
  const guest = await browser.newPage({ viewport: { width, height }, hasTouch: false, isMobile: engine === "chromium" });
  const touch = (target) => target.tap();
  const key = async (target) => { await target.focus(); await target.press("Enter"); };
  INPUT.set(owner, "touch");
  INPUT.set(guest, "keyboard");
  const { records: ownerNet, originals: ownerOriginals } = tracked(owner);
  const { records: guestNet, originals: guestOriginals } = tracked(guest);

  try {
    await makeRoom(owner, guest);
    await owner.evaluate(() => document.fonts.ready);
    assert.equal(await frameInView(owner), true);
    assert.deepEqual(ownerNet, []);
    assert.deepEqual(guestNet, []);
    await openFrame(owner);
    assert.ok(await gallery(owner).getByText("아직 걸린 사진이 없어요.").isVisible());
    assert.equal(await button(gallery(owner), "닫기").evaluate((node) => node === document.activeElement), true);
    await shot(owner, tag + "-01-empty");
    ok("빈 기존 거실, 사진 네트워크 0건, 액자 앞 두 칸의 A가 액자·액자 그림이 화면 창 안·A 44px 이상");

    await choose(owner, { name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("invalid") }, touch);
    await gallery(owner).getByRole("alert").filter({ hasText: "사진으로 열 수 없어요" }).waitFor();
    await choose(owner, file("too-many-pixels.jpg"), touch);
    await gallery(owner).getByRole("alert").filter({ hasText: "사진이 너무 커요" }).waitFor();
    await choose(owner, { name: "too-heavy.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(20 * 1024 * 1024 + 1) }, touch);
    await gallery(owner).getByRole("alert").filter({ hasText: "사진이 너무 커요" }).waitFor();
    await choose(owner, file("large.jpg"), touch);
    const large = await pixels(preview(owner));
    assert.deepEqual(await dimensions(preview(owner)), [256, 171]);
    assert.equal(large[3], 255);
    await touch(button(gallery(owner), "미리보기 닫기"));
    await choose(owner, file("portrait.heic", "image/heic"), touch);
    const heicResult = await preview(owner).or(gallery(owner).getByRole("alert")).first().waitFor().then(() => preview(owner).isVisible());
    if (heicResult) await touch(button(gallery(owner), "미리보기 닫기"));
    else assert.match(await gallery(owner).getByRole("alert").textContent(), /HEIC.*JPEG나 PNG/);
    ok(`24MP 변환·32MP/20MiB 초과·깨진 JPEG 안내, 합성 HEIC ${heicResult ? "디코딩" : "미지원 안내"}`);

    for (const [w, h, expected] of [[90, 160, [90, 160]], [400, 300, [256, 192]], [480, 640, [192, 256]], [360, 640, [144, 256]], [320, 320, [256, 256]]]) {
      await choose(owner, dimensionsFile(w, h), touch);
      assert.deepEqual(await dimensions(preview(owner)), expected);
      await pictureLayout(preview(owner), width, height);
      await touch(button(gallery(owner), "미리보기 닫기"));
    }
    ok("작은 원본·4:3·3:4·9:16·정사각형의 저장 크기, 프레임의 본문 좌우 경계·가운데 정렬·사진 높이 상한");

    await choose(owner, file("rotated.jpg"), touch);
    const rotated = await pixels(preview(owner));
    assert.deepEqual(await dimensions(preview(owner)), [188, 256]);
    assert.equal(await gallery(owner).getByRole("heading", { name: "픽셀 미리보기" }).evaluate((node) => node === document.activeElement), true);
    await touch(button(gallery(owner), "미리보기 닫기"));
    await choose(owner, file("portrait.jpg"), touch);
    const portrait = await pixels(preview(owner));
    assert.deepEqual(await dimensions(preview(owner)), [188, 256]);
    const portraitBox = await pictureLayout(preview(owner), width, height);
    const average = portrait.reduce((sum, value, i) => sum + Math.abs(value - rotated[i]), 0) / portrait.length;
    assert.ok(average < 12, `EXIF 회전 뒤 기준과 픽셀 평균 차이 ${average}`);
    assert.deepEqual(ownerNet, []);
    await reachableControls(owner, ["닫기", "미리보기 닫기", "액자에 걸기"]);
    await shot(owner, tag + "-02-portrait-preview");
    await touch(button(gallery(owner), "액자에 걸기"));
    await gallery(owner).getByText("사진을 걸었어요.").waitFor();
    const portraitThumb = await pixels(frameCanvas(owner));
    assert.deepEqual(await dimensions(frameCanvas(owner)), [64, 48]);
    sameSize(await pictureLayout(credit(owner, "겨울이"), width, height), portraitBox);
    assert.equal(ownerNet.length, 1);
    assert.equal(ownerNet[0].method, "PUT");
    assert.equal(ownerNet[0].type, PHOTO_DETAIL_TYPE);
    assert.equal(ownerNet[0].bytes, PHOTO_BYTES + 4 + 188 * 256);
    assert.equal(ownerNet[0].valid, true);
    assert.equal(ownerNet[0].marker, false);
    assert.doesNotMatch(ownerNet[0].url, /[?#]|SYNTHETIC|\.(jpg|heic)/i);
    await closePhoto(owner, touch);

    await frameCanvas(guest).waitFor();
    assert.deepEqual(await pixels(frameCanvas(guest)), portraitThumb);
    assert.equal(guestNet.filter(detailRequest).length, 0);
    await openFrame(guest);
    await credit(guest, "겨울이").waitFor();
    assert.equal(guestNet.filter(detailRequest).length, 1);
    assert.deepEqual(await pixels(credit(guest, "겨울이")), portrait);
    sameSize(await pictureLayout(credit(guest, "겨울이"), width, height), portraitBox);
    await shot(guest, tag + "-02b-portrait-detail");
    assert.equal(await button(gallery(guest), "사진 내리기").count(), 0);
    await choose(guest, file("group.jpg"), key);
    const group = await pixels(preview(guest));
    assert.deepEqual(await dimensions(preview(guest)), [256, 193]);
    assert.notDeepEqual(group, portrait);
    const groupBox = await pictureLayout(preview(guest), width, height);
    await shot(guest, tag + "-03-group-preview");
    await key(button(gallery(guest), "액자에 걸기"));
    await gallery(guest).getByText("사진을 걸었어요.").waitFor();
    await credit(guest, "눈송이").waitFor();
    const groupThumb = await pixels(frameCanvas(guest));
    sameSize(await pictureLayout(credit(guest, "눈송이"), width, height), groupBox);
    await key(button(gallery(guest), "다음 사진"));
    await credit(guest, "겨울이").waitFor();
    await reachableControls(guest, ["닫기", "이전 사진", "다음 사진", "사진 고르기"]);
    assert.equal(await button(gallery(guest), "다음 사진").evaluate((node) => node === document.activeElement), true);
    assert.equal(await button(gallery(guest), "사진 내리기").count(), 0);
    await key(button(gallery(guest), "이전 사진"));
    assert.ok(await button(gallery(guest), "사진 내리기").isVisible());
    await guest.keyboard.press("Escape");
    await gallery(guest).waitFor({ state: "hidden" });
    assert.equal(await examineButton(guest).evaluate((node) => node === document.activeElement), true);
    await shot(guest, tag + "-04-latest-room");
    await openFrame(owner);
    await credit(owner, "눈송이").waitFor();
    assert.deepEqual(await pixels(frameCanvas(owner)), groupThumb);
    assert.deepEqual(await pixels(credit(owner, "눈송이")), group);
    sameSize(await pictureLayout(credit(owner, "눈송이"), width, height), groupBox);
    await shot(owner, tag + "-05-gallery");
    ok("세로·가로·EXIF 방향, 미리보기와 상세 크기·픽셀 일치, 걸기 전 전송 0건, 변환본만 PUT, 두 세션 최신 사진·넘기기·Esc");

    // 본인 삭제로 최신 액자가 즉시 이전 사진을 가리킨다. 방장 삭제와 내보내기는 아래에서 확인한다.
    await openFrame(guest);
    await key(button(gallery(guest), "사진 내리기"));
    assert.equal(await button(gallery(guest), "취소").evaluate((node) => node === document.activeElement), true);
    await key(button(gallery(guest), "내리기"));
    await gallery(guest).getByText("사진을 내렸어요.").waitFor();
    assert.deepEqual(await pixels(frameCanvas(guest)), portraitThumb);
    await credit(owner, "겨울이").waitFor();
    await choose(guest, file("group.jpg"), key);
    await key(button(gallery(guest), "액자에 걸기"));
    await gallery(guest).getByText("사진을 걸었어요.").waitFor();
    await closePhoto(guest, key);
    await credit(owner, "눈송이").waitFor();

    for (let i = 2; i < PHOTO_LIMIT - 1; i++) {
      await choose(owner, file("portrait.jpg"), touch);
      await touch(button(gallery(owner), "액자에 걸기"));
      await gallery(owner).getByText("사진을 걸었어요.").waitFor();
    }
    guestNet.length = 0;
    await guest.reload();
    await frameCanvas(guest).waitFor();
    assert.deepEqual(guestNet.map(({ method }) => method), ["GET"]);
    assert.equal(guestNet.filter(detailRequest).length, 0);
    assert.deepEqual(await pixels(frameCanvas(guest)), portraitThumb);

    let accepted;
    const match = /\/photos\/[^/]+$/;
    async function loseSave(route) {
      if (route.request().method() !== "PUT") return route.continue();
      accepted = (await route.fetch()).status();
      await route.abort();
    }
    await owner.route(match, loseSave);
    await choose(owner, file("group.jpg"), touch);
    await touch(button(gallery(owner), "액자에 걸기"));
    await gallery(owner).getByRole("alert").filter({ hasText: "걸었는지 확인하지 못했어요" }).waitFor();
    assert.equal(accepted, 201);
    await owner.unroute(match, loseSave);
    // Verify the closed room has polled the new photo before opening the now-current selection.
    await waitForFrame(guest, groupThumb);
    assert.equal(guestNet.filter(detailRequest).length, 0);
    await openFrame(guest);
    await gallery(guest).getByText("6장이 모두 걸려 있어요.", { exact: false }).waitFor();
    await credit(guest, "겨울이").waitFor();
    assert.equal(guestNet.filter(detailRequest).length, 1);
    await key(button(gallery(guest), "다음 사진"));
    await credit(guest, "겨울이").waitFor();
    assert.equal(guestNet.filter(detailRequest).length, 2);
    assert.ok(await button(gallery(guest), "사진 고르기").isDisabled());
    await shot(guest, tag + "-06-full");
    // Wait for the writer's normal poll to include the stored photo even though its PUT response was lost.
    await waitForFrame(owner, groupThumb);
    await touch(button(gallery(owner), "액자에 걸기"));
    await gallery(owner).getByText("사진을 걸었어요.").waitFor();
    const attempts = ownerNet.filter(({ method }) => method === "PUT").slice(-2);
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0].url, attempts[1].url);
    assert.deepEqual(await pixels(frameCanvas(owner)), groupThumb);
    ok("새로고침·폴링의 상세 요청 0건, 마지막 저장 응답 유실 뒤 같은 요청 재시도, 6장에서 안내·입력 제한");

    await touch(button(gallery(owner), "사진 내리기"));
    await touch(button(gallery(owner), "내리기"));
    await gallery(owner).getByText("사진을 내렸어요.").waitFor();
    assert.deepEqual(await pixels(frameCanvas(owner)), portraitThumb);
    await gallery(guest).getByText("사진은 6장까지 걸 수 있어요.").waitFor();
    assert.ok(await button(gallery(guest), "사진 고르기").isEnabled());
    // 다섯 장 중 방장 구경: 4번째는 친구가 건 단체 사진, 마지막은 방장의 첫 사진이다.
    for (let i = 0; i < 3; i++) await touch(button(gallery(owner), "다음 사진"));
    await credit(owner, "눈송이").waitFor();
    await touch(button(gallery(owner), "사진 내리기"));
    await touch(button(gallery(owner), "내리기"));
    await gallery(owner).getByText("사진을 내렸어요.").waitFor();
    await closePhoto(owner, touch);
    await touch(button(owner, "참여자 2명"));
    await touch(button(owner, "눈송이 님 내보내기"));
    await touch(button(owner.getByRole("dialog", { name: "눈송이 님을 내보낼까요?" }), "내보내기"));
    await owner.getByText("눈송이 님을 내보냈어요.").waitFor();
    await touch(button(owner, "닫기"));
    await guest.getByRole("heading", { name: "들어갈 수 없는 방" }).waitFor();
    ok("작성자·방장 내리기 직후 액자와 빈자리 갱신, 다른 브라우저에서도 반영, 내보낸 브라우저 거절");

    // An already-open v1 client can still hang a v1 payload, then the new gallery can open it.
    const legacy = await owner.evaluate(async ({ type, count }) => {
      const response = await fetch(`/api${location.pathname}/photos/${crypto.randomUUID()}`, {
        method: "PUT", headers: { "Content-Type": type }, body: new Uint8Array(count).fill(137),
      });
      return response.status;
    }, { type: PHOTO_TYPE, count: PHOTO_BYTES });
    assert.equal(legacy, 201);
    await owner.reload();
    await frameCanvas(owner).waitFor();
    await openFrame(owner);
    await credit(owner, "겨울이").waitFor();
    assert.deepEqual(await dimensions(credit(owner, "겨울이")), [64, 48]);
    assert.deepEqual(await pixels(credit(owner, "겨울이")), await pixels(frameCanvas(owner)));
    await pictureLayout(credit(owner, "겨울이"), width, height);
    await shot(owner, tag + "-07-v1-detail");
    await touch(button(gallery(owner), "다음 사진"));
    await credit(owner, "겨울이").waitFor();
    assert.deepEqual(await dimensions(credit(owner, "겨울이")), [188, 256]);
    await pictureLayout(credit(owner, "겨울이"), width, height);
    ok("v1 클라이언트로 건 64×48 사진과 새 사진을 섞어 원래 픽셀로 열람");

    await choose(owner, dimensionsFile(360, 640), touch);
    const tallSize = await pictureLayout(preview(owner), width, height);
    const tallPixels = await pixels(preview(owner));
    await shot(owner, tag + "-08-9x16-preview");
    await touch(button(gallery(owner), "액자에 걸기"));
    await gallery(owner).getByText("사진을 걸었어요.").waitFor();
    await owner.reload();
    await frameCanvas(owner).waitFor();
    await openFrame(owner, "keyboard");
    const tallPhoto = credit(owner, "겨울이");
    assert.deepEqual(await dimensions(tallPhoto), [144, 256]);
    assert.deepEqual(await pixels(tallPhoto), tallPixels);
    sameSize(await pictureLayout(tallPhoto, width, height), tallSize);
    await shot(owner, tag + "-09-9x16-detail");
    await closePhoto(owner, touch);
    ok(`9:16 미리보기·새로고침 뒤 상세의 프레임 경계·중앙 정렬·크기 일치 (${tallSize.map(Math.round).join("×")} CSS px)`);
    assert.deepEqual([...ownerOriginals, ...guestOriginals], []);

    assert.equal(await frameInView(owner), true);
    for (const [target, name, action, title = name] of [
      ["window", "창문", null], ["tree", "트리", "장식 달기"], ["fireplace", "벽난로", null], ["gifts", "선물", "선물 남기기"],
      [{ stocking: 0 }, "겨울이의 양말 (나)", "받은 카드 보기", "내 양말 · 겨울이"], [null, "초대하기", "링크 복사"],
    ]) {
      if (target) await examine(owner, MAP, target, { input: "touch", name });
      else await touch(button(owner, name));
      const dialog = owner.getByRole("dialog", { name: title, exact: true });
      await dialog.waitFor();
      if (action) assert.ok(await button(dialog, action).isVisible());
      await touch(button(dialog, "닫기"));
      await dialog.waitFor({ state: "hidden" });
    }
    ok("액자 앞에서 다시 액자 확인, 창문·트리·벽난로·선물·내 양말 앞으로 걸어가 A로 열기와 초대 열기, 키보드 A·Esc 초점 복귀");
    if (storage) {
      await mixedStorage(owner, guest, touch, key, tag, storage);
      ok("실제 로컬 D1·R2에서 v1·기존 BLOB·신규 R2 혼합 열람, BLOB 복사·정리 뒤 두 브라우저 픽셀·순서 일치");
    }
  } catch (error) {
    await shot(owner, tag + "-FAIL-owner").catch(() => {});
    await shot(guest, tag + "-FAIL-guest").catch(() => {});
    // Playwright error traces may include the local room URL or typed input. Print the assertion or step only.
    console.log(`FAIL  ${tag} ${String(error.message).split("\n")[0]}`);
    console.log(String(error.stack).split("\n").flatMap((line) => line.match(/photo-engines\.mjs:\d+:\d+/) ?? []).join(", "));
    throw new Error(`${tag} 사진 여정 실패`);
  } finally {
    await owner.close();
    await guest.close();
  }
}

const storageState = process.env.PHOTO_STORAGE_STATE;
let platform;
if (storageState) {
  assert.equal(new URL(base).hostname, "127.0.0.1");
  const { getPlatformProxy } = await import("wrangler");
  platform = await getPlatformProxy({
    configPath: "wrangler.jsonc", envFiles: [], remoteBindings: false, persist: { path: join(storageState, "v3") },
  });
}

let failures = 0;
try {
  if (platform) await setPhotoWriteStore(platform.env.DB, true);
  for (const [name, engine] of [["chromium", chromium], ["webkit", webkit]]) {
    const browser = await engine.launch(name === "chromium" ? { executablePath: process.env.CHROME_PATH } : {});
    console.log(`=== ${name} ${browser.version()} ===`);
    try {
      for (const [width, height] of [[390, 844], [320, 568]]) {
        try {
          await scenario(browser, name, width, height, platform?.env);
        } catch {
          failures++;
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await platform?.dispose();
}
console.log(`${failures} FAIL`);
if (failures) process.exitCode = 1;
