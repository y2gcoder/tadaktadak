#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PHOTO_BYTES, PHOTO_COLORS, PHOTO_LIMIT, PHOTO_TYPE } from "../../../../shared/photos.ts";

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
const frame = (page) => button(page, "액자");
const file = (name, mimeType = "image/jpeg") => ({ name: `SYNTHETIC-ORIGINAL-${name}`, mimeType, buffer: readFileSync(join(samples, name)) });

function tracked(page) {
  const records = [];
  page.on("request", (request) => {
    if (!request.url().includes("/photos/")) return;
    const value = request.postDataBuffer();
    records.push({
      method: request.method(),
      url: request.url(),
      type: request.headers()["content-type"],
      bytes: value?.length,
      valid: value?.every((index) => index < PHOTO_COLORS),
      marker: value?.includes("SYNTHETIC-"),
    });
  });
  return records;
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
const frameCanvas = (page) => page.locator(".photo-frame canvas");

async function choose(page, payload, tap) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), tap(button(gallery(page), "사진 고르기"))]);
  await chooser.setFiles(payload);
}

async function closePhoto(page, tap) {
  await tap(button(gallery(page), "닫기"));
  await gallery(page).waitFor({ state: "hidden" });
  assert.equal(await frame(page).evaluate((node) => node === document.activeElement), true);
}

async function makeRoom(page, guest) {
  await page.goto(base);
  const create = page.locator("section", { has: page.getByRole("heading", { name: "새 방 만들기", exact: true }) });
  await create.getByLabel("방에서 쓸 이름").fill("겨울이");
  await button(create, "방 만들기").click();
  await frame(page).waitFor();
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
  await button(page, "참여자 2명").waitFor();
}

async function overlapsNeither(page) {
  return frame(page).evaluate((node) => {
    const a = node.getBoundingClientRect();
    const scene = node.parentElement;
    const neighbors = scene.querySelectorAll(".winter-room__object, .winter-room__stocking");
    return a.width >= 44 && a.height >= 44 && a.top >= 0 && a.bottom <= innerHeight
      && node.contains(document.elementFromPoint(a.x + a.width / 2, a.y + a.height / 2))
      && [...neighbors].every((neighbor) => {
        const b = neighbor.getBoundingClientRect();
        return a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
      });
  });
}

async function scenario(browser, engine, width, height) {
  const tag = `${engine}-${width}x${height}`;
  const ok = (message) => console.log(`ok    ${tag} ${message}`);
  const owner = await browser.newPage({ viewport: { width, height }, hasTouch: true, isMobile: engine === "chromium" });
  const guest = await browser.newPage({ viewport: { width, height }, hasTouch: false, isMobile: engine === "chromium" });
  const touch = (target) => target.tap();
  const key = async (target) => { await target.focus(); await target.press("Enter"); };
  const ownerNet = tracked(owner);
  const guestNet = tracked(guest);

  try {
    await makeRoom(owner, guest);
    await owner.evaluate(() => document.fonts.ready);
    assert.equal(await overlapsNeither(owner), true);
    assert.deepEqual(ownerNet, []);
    assert.deepEqual(guestNet, []);
    await touch(frame(owner));
    assert.ok(await gallery(owner).getByText("아직 걸린 사진이 없어요.").isVisible());
    assert.equal(await button(gallery(owner), "닫기").evaluate((node) => node === document.activeElement), true);
    await shot(owner, tag + "-01-empty");
    ok("빈 기존 거실, 사진 네트워크 0건, 44px 이상·다른 물건과 영역 분리");

    await choose(owner, { name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("invalid") }, touch);
    await gallery(owner).getByRole("alert").filter({ hasText: "사진으로 열 수 없어요" }).waitFor();
    await choose(owner, file("too-many-pixels.jpg"), touch);
    await gallery(owner).getByRole("alert").filter({ hasText: "사진이 너무 커요" }).waitFor();
    await choose(owner, { name: "too-heavy.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(20 * 1024 * 1024 + 1) }, touch);
    await gallery(owner).getByRole("alert").filter({ hasText: "사진이 너무 커요" }).waitFor();
    await choose(owner, file("large.jpg"), touch);
    const large = await pixels(preview(owner));
    assert.equal(large.length, PHOTO_BYTES * 4);
    assert.equal(large[3], 255);
    await touch(button(gallery(owner), "미리보기 닫기"));
    await choose(owner, file("portrait.heic", "image/heic"), touch);
    const heicResult = await preview(owner).or(gallery(owner).getByRole("alert")).first().waitFor().then(() => preview(owner).isVisible());
    if (heicResult) await touch(button(gallery(owner), "미리보기 닫기"));
    else assert.match(await gallery(owner).getByRole("alert").textContent(), /HEIC.*JPEG나 PNG/);
    ok(`24MP 변환·32MP/20MiB 초과·깨진 JPEG 안내, 합성 HEIC ${heicResult ? "디코딩" : "미지원 안내"}`);

    await choose(owner, file("rotated.jpg"), touch);
    const rotated = await pixels(preview(owner));
    assert.equal(await gallery(owner).getByRole("heading", { name: "픽셀 미리보기" }).evaluate((node) => node === document.activeElement), true);
    await touch(button(gallery(owner), "미리보기 닫기"));
    await choose(owner, file("portrait.jpg"), touch);
    const portrait = await pixels(preview(owner));
    const average = portrait.reduce((sum, value, i) => sum + Math.abs(value - rotated[i]), 0) / portrait.length;
    assert.ok(average < 12, `EXIF 회전 뒤 기준과 픽셀 평균 차이 ${average}`);
    assert.deepEqual(ownerNet, []);
    await shot(owner, tag + "-02-portrait-preview");
    await touch(button(gallery(owner), "액자에 걸기"));
    await gallery(owner).getByText("사진을 걸었어요.").waitFor();
    assert.deepEqual(await pixels(frameCanvas(owner)), portrait);
    assert.equal(ownerNet.length, 1);
    assert.equal(ownerNet[0].method, "PUT");
    assert.equal(ownerNet[0].type, PHOTO_TYPE);
    assert.equal(ownerNet[0].bytes, PHOTO_BYTES);
    assert.equal(ownerNet[0].valid, true);
    assert.equal(ownerNet[0].marker, false);
    assert.doesNotMatch(ownerNet[0].url, /[?#]|SYNTHETIC|\.(jpg|heic)/i);
    await closePhoto(owner, touch);

    await frameCanvas(guest).waitFor();
    assert.deepEqual(await pixels(frameCanvas(guest)), portrait);
    await button(guest, "창문").focus();
    await guest.keyboard.press("Tab");
    assert.equal(await frame(guest).evaluate((node) => node === document.activeElement), true);
    await guest.keyboard.press("Tab");
    assert.equal(await button(guest, "트리").evaluate((node) => node === document.activeElement), true);
    await guest.keyboard.press("Shift+Tab");
    await guest.keyboard.press("Enter");
    await credit(guest, "겨울이").waitFor();
    assert.equal(await button(gallery(guest), "사진 내리기").count(), 0);
    await choose(guest, file("group.jpg"), key);
    const group = await pixels(preview(guest));
    assert.notDeepEqual(group, portrait);
    const previewBox = await preview(guest).boundingBox();
    assert.ok(previewBox.width >= 200 && previewBox.y >= 0 && previewBox.y + previewBox.height <= height);
    await shot(guest, tag + "-03-group-preview");
    await key(button(gallery(guest), "액자에 걸기"));
    await gallery(guest).getByText("사진을 걸었어요.").waitFor();
    await credit(guest, "눈송이").waitFor();
    assert.deepEqual(await pixels(frameCanvas(guest)), group);
    await key(button(gallery(guest), "다음 사진"));
    await credit(guest, "겨울이").waitFor();
    assert.equal(await button(gallery(guest), "사진 내리기").count(), 0);
    await key(button(gallery(guest), "이전 사진"));
    assert.ok(await button(gallery(guest), "사진 내리기").isVisible());
    await guest.keyboard.press("Escape");
    await gallery(guest).waitFor({ state: "hidden" });
    assert.equal(await frame(guest).evaluate((node) => node === document.activeElement), true);
    await shot(guest, tag + "-04-latest-room");
    await touch(frame(owner));
    await credit(owner, "눈송이").waitFor();
    assert.deepEqual(await pixels(frameCanvas(owner)), group);
    await shot(owner, tag + "-05-gallery");
    ok("세로·가로·EXIF 방향, 미리보기 전송 0건, 명시적 걸기 3072바이트만, 두 세션 최신 사진과 넘기기·Esc");

    // 본인 삭제로 최신 액자가 즉시 이전 사진을 가리킨다. 방장 삭제와 내보내기는 아래에서 확인한다.
    await key(frame(guest));
    await key(button(gallery(guest), "사진 내리기"));
    assert.equal(await button(gallery(guest), "취소").evaluate((node) => node === document.activeElement), true);
    await key(button(gallery(guest), "내리기"));
    await gallery(guest).getByText("사진을 내렸어요.").waitFor();
    assert.deepEqual(await pixels(frameCanvas(guest)), portrait);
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
    assert.deepEqual(await pixels(frameCanvas(guest)), portrait);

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
    await key(frame(guest));
    await gallery(guest).getByText("6장이 모두 걸려 있어요.", { exact: false }).waitFor();
    assert.ok(await button(gallery(guest), "사진 고르기").isDisabled());
    await shot(guest, tag + "-06-full");
    // Wait for the writer's normal poll to include the stored photo even though its PUT response was lost.
    await owner.waitForFunction((expected) => {
      const canvas = document.querySelector(".photo-frame canvas");
      return canvas && canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data
        .every((value, i) => value === expected[i]);
    }, group);
    await touch(button(gallery(owner), "액자에 걸기"));
    await gallery(owner).getByText("사진을 걸었어요.").waitFor();
    const attempts = ownerNet.filter(({ method }) => method === "PUT").slice(-2);
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0].url, attempts[1].url);
    assert.deepEqual(await pixels(frameCanvas(owner)), group);
    ok("새로고침 시 최신 한 장만 다운로드, 마지막 저장 응답 유실 뒤 같은 요청 재시도, 6장에서 안내·입력 제한");

    await touch(button(gallery(owner), "사진 내리기"));
    await touch(button(gallery(owner), "내리기"));
    await gallery(owner).getByText("사진을 내렸어요.").waitFor();
    assert.deepEqual(await pixels(frameCanvas(owner)), portrait);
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

    assert.equal(await overlapsNeither(owner), true);
    for (const [name, action, title = name] of [
      ["창문", null], ["트리", "장식 달기"], ["벽난로", null], ["선물", "선물 남기기"],
      ["겨울이의 양말 (나)", "받은 카드 보기", "내 양말 · 겨울이"], ["초대하기", "링크 복사"],
    ]) {
      await touch(button(owner, name));
      const dialog = owner.getByRole("dialog", { name: title, exact: true });
      await dialog.waitFor();
      if (action) assert.ok(await button(dialog, action).isVisible());
      await touch(button(dialog, "닫기"));
      await dialog.waitFor({ state: "hidden" });
    }
    ok("창문·트리·벽난로·선물·양말·초대 열기, 키보드 창문→액자→트리와 초점 복귀");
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

let failures = 0;
for (const [name, engine] of [["chromium", chromium], ["webkit", webkit]]) {
  const browser = await engine.launch(name === "chromium" ? { executablePath: process.env.CHROME_PATH } : {});
  console.log(`=== ${name} ${browser.version()} ===`);
  try {
    for (const [width, height] of [[390, 844], [320, 568]]) {
      try {
        await scenario(browser, name, width, height);
      } catch {
        failures++;
      }
    }
  } finally {
    await browser.close();
  }
}
console.log(`${failures} FAIL`);
if (failures) process.exitCode = 1;
