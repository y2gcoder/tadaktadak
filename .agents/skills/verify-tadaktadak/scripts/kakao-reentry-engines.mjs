#!/usr/bin/env node
// 카카오톡 인앱 브라우저 재입장 여정(#81)을 쿠키 저장소가 분리된 브라우저 컨텍스트로 재현한다.
// 카카오톡은 사용자 에이전트만 흉내 낸다. 실제 카카오톡의 쿠키 유지·메뉴 이동·주소 전달은 실기기에서 따로 판정한다.
// 코드·URL·쿠키 원문은 메모리 안에서만 비교하고 단계 이름만 출력한다.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { dismissWelcome } from "./dismiss-welcome.mjs";
import { dismissControlsGuide, standAtOwnStocking } from "./game-room.mjs";

const [base, shots, serverLog] = process.argv.slice(2);
if (!base || !shots || !serverLog || !process.env.PLAYWRIGHT_CORE) {
  console.error("사용법: PLAYWRIGHT_CORE=<dir> node kakao-reentry-engines.mjs <base-url> <캡처-디렉터리> <server.log>");
  process.exit(2);
}
const { chromium, webkit } = await import(pathToFileURL(join(process.env.PLAYWRIGHT_CORE, "index.mjs")));
mkdirSync(shots, { recursive: true });

// 합성 사용자 에이전트(버전 숫자는 임의). 실제 문자열은 실기기에서 확인한다.
const KAKAO_UA = {
  ios: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.9.0",
  android: "Mozilla/5.0 (Linux; Android 15; SM-S921N Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 KAKAOTALK 10.9.0",
};

const button = (page, name) => page.getByRole("button", { name, exact: true });
const codeField = (page) => page.getByLabel("방 입장 코드 (숫자 8자리)");
const personalField = (page) => page.getByLabel("내 개인 코드 (영문·숫자 12자리)");
const nameField = (page, section) => page.locator(section).getByLabel("방에서 쓸 이름");
const notice = (page) => page.locator(".kakao-notice");
const denied = (page) => page.getByRole("heading", { level: 1, name: "들어갈 수 없는 방" });

let failures = 0;
const secrets = new Set();

async function clipboardRead(page) {
  await page.evaluate(() => {
    const field = document.createElement("textarea");
    field.id = "clipboard-probe";
    field.style.cssText = "position:fixed;top:0;left:0;font-size:16px";
    (document.querySelector("dialog[open]") ?? document.body).append(field);
    field.focus({ preventScroll: true });
  });
  await page.keyboard.press("ControlOrMeta+V");
  return page.locator("#clipboard-probe").evaluate((field) => {
    const value = field.value;
    field.remove();
    return value;
  });
}

async function clipboardWrite(page, value) {
  await page.evaluate((text) => {
    const field = document.createElement("textarea");
    field.id = "clipboard-seed";
    field.value = text;
    field.style.cssText = "position:fixed;top:0;left:0;font-size:16px";
    document.body.append(field);
    field.focus({ preventScroll: true });
    field.select();
  }, value);
  await page.keyboard.press("ControlOrMeta+C");
  await page.locator("#clipboard-seed").evaluate((field) => field.remove());
}

// 지금 세션으로 본 방 상태. 참여자 수와 '나'를 비교한다.
const roomState = (page, roomId) => page.evaluate(async (id) => {
  const res = await fetch(`/api/rooms/${id}`);
  if (!res.ok) return { status: res.status };
  const body = await res.json();
  return { status: res.status, me: body.me.id, count: body.participants.length };
}, roomId);

async function verify(browser, engine, width, height, platform) {
  const tag = `${engine} ${width}x${height} ${platform}`;
  const contexts = [];
  const requests = [];
  const keyboard = width === 320;
  let stage = "준비";
  const check = (label, pass) => {
    if (!pass) failures += 1;
    console.log(`${pass ? "ok  " : "FAIL"}  ${tag} ${label}`);
  };
  const makePage = async (userAgent) => {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, ...(userAgent ? { userAgent } : {}) });
    contexts.push(context);
    if (engine === "Chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("request", (request) => requests.push({ url: request.url(), referer: request.headers().referer ?? "" }));
    return page;
  };
  const activate = async (target) => {
    if (keyboard) {
      await target.focus();
      await target.press("Enter");
    } else await target.tap();
  };
  // 코드가 보일 수 있는 입력란·코드 칸은 회색으로 가려 찍는다.
  const snap = (page, name, mask = []) =>
    page.screenshot({ path: join(shots, `${engine}-${width}x${height}-${name}.png`), mask, maskColor: "#5a5a5a" });
  // 요소 전체가 지금 화면(스크롤 없이) 안에 있는지.
  const inView = (locator) => locator.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth;
  });

  try {
    stage = "방장: 일반 브라우저에는 안내 없음";
    const owner = await makePage();
    await owner.goto(base);
    await owner.getByRole("heading", { name: "입장 코드로 들어가기" }).waitFor();
    check("일반 브라우저 입장 화면에 카카오톡 안내가 없다", (await notice(owner).count()) === 0);
    await nameField(owner, "#entry-create").fill("테스트방장");
    await activate(button(owner, "방 만들기"));
    await dismissWelcome(owner, activate);
    await dismissControlsGuide(owner, activate);
    const roomUrl = owner.url();
    const roomId = new URL(roomUrl).pathname.split("/").pop();
    await activate(button(owner, "초대하기"));
    const code = (await owner.locator(".room-panel--invite .room-code").textContent()).replaceAll(" ", "");
    secrets.add(code);
    await activate(button(owner, "닫기"));
    const inviteLink = `${base}/#invite=${code}`;

    // ① 첫 입장 전: 카카오톡에서 초대 링크를 열고, 링크를 복사해 기본 브라우저로 옮긴다.
    stage = "① 카카오톡 초대 링크";
    const kakaoA = await makePage(KAKAO_UA[platform]);
    await kakaoA.goto(inviteLink);
    await notice(kakaoA).waitFor();
    await kakaoA.evaluate(() => document.fonts.ready);
    check("① 카카오톡 입장 화면에 안내가 보이고 코드가 채워진다", (await codeField(kakaoA).inputValue()) === code);
    check("① 펼치기 전 첫 화면에 안내 제목·링크 복사·입장 코드 입력란이 모두 보인다",
      (await inView(notice(kakaoA).locator(".kakao-notice__title"))) && (await inView(button(kakaoA, "초대 링크 복사")))
        && (await inView(codeField(kakaoA))) && (await notice(kakaoA).locator("details").evaluate((el) => !el.open)));
    check("① 링크 복사와 펼침 줄의 누름 영역이 44px 이상이다",
      (await button(kakaoA, "초대 링크 복사").boundingBox()).height >= 44
        && (await notice(kakaoA).locator("summary").boundingBox()).height >= 44);
    check("① 가로 넘침이 없다", await kakaoA.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    check("① 주소에서 초대 코드가 지워진다(#65 동작 유지)", !kakaoA.url().includes(code));
    const menuText = await notice(kakaoA).locator("details").textContent();
    check(`① 메뉴 안내가 ${platform} 문구만 담는다`, platform === "ios"
      ? menuText.includes("iPhone") && !menuText.includes("Android")
      : menuText.includes("Android") && !menuText.includes("iPhone"));
    await snap(kakaoA, "01-kakao-notice", [codeField(kakaoA)]);
    await activate(notice(kakaoA).locator("summary"));
    check("① '옮기는 방법'을 누르면 플랫폼 메뉴 안내가 펼쳐진다",
      await notice(kakaoA).locator("details li").first().isVisible());
    await snap(kakaoA, "01b-kakao-notice-open", [codeField(kakaoA)]);
    await activate(button(kakaoA, "초대 링크 복사"));
    await kakaoA.getByText("복사했어요. 주소창에 붙여넣어 주세요.", { exact: true }).last().waitFor();
    const copiedInvite = await clipboardRead(kakaoA);
    check("① 복사한 링크가 원래 초대 링크와 같다", copiedInvite === inviteLink);

    stage = "① 기본 브라우저로 옮겨 입장";
    const safariA = await makePage();
    await safariA.goto(copiedInvite);
    await codeField(safariA).waitFor();
    check("① 기본 브라우저에서 코드가 채워지고 카카오톡 안내는 없다",
      (await codeField(safariA).inputValue()) === code && (await notice(safariA).count()) === 0);
    await nameField(safariA, "#entry-join").fill("링크친구");
    await activate(button(safariA, "들어가기"));
    await dismissWelcome(safariA, activate);
    await dismissControlsGuide(safariA, activate);
    const afterA = await roomState(safariA, roomId);
    check("① 기본 브라우저에서 새 참여자로 들어가고 카카오톡 쪽은 참여자가 아니다",
      afterA.count === 2 && (await roomState(kakaoA, roomId)).status === 404);

    stage = "① 메뉴로 옮긴 경우(현재 주소)";
    const movedA = await makePage();
    await movedA.goto(kakaoA.url());
    await codeField(movedA).waitFor();
    check("① 메뉴로 옮긴 주소에는 코드가 없어 입력란이 비고 직접 입력해야 한다(안내 문구의 전제)",
      (await codeField(movedA).inputValue()) === "");

    // ② 카카오톡에서 입장 → 세션이 남아 있는 동안 개인 코드를 복사해 기본 브라우저로 같은 참여자를 잇는다.
    stage = "② 카카오톡에서 입장";
    const kakaoB = await makePage(KAKAO_UA[platform]);
    await kakaoB.goto(inviteLink);
    await nameField(kakaoB, "#entry-join").fill("카톡친구");
    await activate(button(kakaoB, "들어가기"));
    const welcome = kakaoB.getByRole("dialog", { name: "겨울 거실에 온 걸 환영해요", exact: true });
    await welcome.waitFor();
    check("② 환영창에 기본 브라우저로 잇는 방법이 보인다",
      await welcome.getByText("Safari나 Chrome에서 이어 쓰려면", { exact: false }).isVisible());
    await activate(welcome.getByRole("button", { name: "개인 코드 복사", exact: true }));
    await welcome.getByText("복사했어요. 나만 보는 곳에 붙여넣어 두세요.", { exact: true }).last().waitFor();
    const personal = (await clipboardRead(kakaoB)).trim();
    secrets.add(personal);
    secrets.add(personal.replaceAll("-", ""));
    check("② 개인 코드를 복사했다(12자리)", personal.replaceAll("-", "").length === 12);
    await snap(kakaoB, "02-kakao-welcome-masked", [kakaoB.locator(".personal-code-value")]);
    await dismissWelcome(kakaoB, activate);
    await dismissControlsGuide(kakaoB, activate);
    const kakaoMe = await roomState(kakaoB, roomId);
    check("② 카카오톡 쪽이 새 참여자다(3명)", kakaoMe.count === 3);

    stage = "② 카카오톡 세션 유지 중 재방문";
    await kakaoB.goto(inviteLink);
    await kakaoB.getByRole("heading", { name: "이어서 들어가기" }).waitFor();
    check("② 같은 카카오톡 세션으로 링크를 다시 열면 목록과 개인 코드 안내가 보인다",
      await kakaoB.locator("#entry-my-rooms").getByText("‘내 개인 코드’를 복사해 두세요", { exact: false }).isVisible());
    await nameField(kakaoB, "#entry-join").fill("아무이름");
    await activate(button(kakaoB, "들어가기"));
    await kakaoB.waitForURL(roomUrl);
    const again = await roomState(kakaoB, roomId);
    check("② 같은 세션의 코드 입장은 기존 참여자로 이어진다(참여자 수 그대로)", again.me === kakaoMe.me && again.count === 3);
    await activate(button(kakaoB, "내 개인 코드"));
    const personalPanel = kakaoB.locator(".room-panel--personal");
    check("② 방 메뉴의 개인 코드 창에도 기본 브라우저 안내가 보인다",
      await personalPanel.getByText("Safari나 Chrome에서 이어 쓰려면", { exact: false }).isVisible());
    await activate(button(kakaoB, "닫기"));

    stage = "② 메뉴로 방 주소를 기본 브라우저에 옮김";
    const safariB = await makePage();
    await safariB.goto(kakaoB.url());
    await denied(safariB).waitFor();
    check("② 옮긴 방 주소가 '들어갈 수 없는 방'과 개인 코드 입력란을 보여 준다", await personalField(safariB).isVisible());
    await snap(safariB, "03-denied-reentry");
    await clipboardWrite(safariB, personal);
    await personalField(safariB).focus();
    await safariB.keyboard.press("ControlOrMeta+V");
    await activate(button(safariB, "내 양말 찾기"));
    // 새 브라우저라 거실을 처음 열어 조작 안내가 뜬다. 닫고 선반의 내 양말 앞까지 패드로 걷는다.
    await dismissControlsGuide(safariB, activate);
    await standAtOwnStocking(safariB, "카톡친구");
    const moved = await roomState(safariB, roomId);
    check("② 붙여넣은 개인 코드로 같은 참여자·같은 방에 들어간다(선반에 내 양말, 참여자 수 그대로, 주소 그대로)",
      moved.me === kakaoMe.me && moved.count === 3 && safariB.url() === roomUrl);
    check("② 재입장에는 환영창이 열리지 않는다",
      (await safariB.getByRole("dialog", { name: "겨울 거실에 온 걸 환영해요" }).count()) === 0);
    check("② 카카오톡 세션도 그대로 같은 참여자다", (await roomState(kakaoB, roomId)).me === kakaoMe.me);

    stage = "충돌: 이미 다른 참여자인 브라우저";
    await safariA.goto(base);
    await personalField(safariA).fill(personal);
    await activate(button(safariA, "내 양말 찾기"));
    await safariA.locator("#entry-reenter [role=alert], #entry-reenter .field-error, #entry-reenter [id$=-error]").first().waitFor();
    check("충돌: 같은 방의 다른 참여자 브라우저는 그 코드로 바뀌지 않는다", (await roomState(safariA, roomId)).me === afterA.me);

    // ③ 세션과 코드를 모두 잃은 경우: 이름과 방 입장 코드로는 기존 양말을 받지 못한다.
    stage = "③ 세션·코드 모두 잃음";
    const lost = await makePage();
    await lost.goto(roomUrl);
    await denied(lost).waitFor();

    stage = "8자리 방 입장 코드를 개인 코드 칸에";
    await personalField(lost).fill(code);
    await activate(button(lost, "내 양말 찾기"));
    const joinLink = lost.getByRole("link", { name: "처음 화면의 입장 코드로 들어가기", exact: true });
    await joinLink.waitFor();
    const roomPageError = await lost.locator('[id$="-personal-code-error"]').textContent();
    check("8자리: 방 화면 오류는 위 폼이 아니라 처음 화면의 입장 코드 폼을 안내하고 링크를 준다",
      roomPageError.includes("처음 화면의") && !roomPageError.includes("위 ") && (await denied(lost).isVisible())
        && (await joinLink.boundingBox()).height >= 44);
    await snap(lost, "04-eight-digit-room-error", [personalField(lost)]);
    await activate(joinLink);
    await lost.getByRole("heading", { name: "입장 코드로 들어가기" }).waitFor();
    await lost.waitForFunction(() => document.activeElement?.textContent === "입장 코드로 들어가기");
    check("8자리: 링크가 처음 화면의 입장 코드 구역 제목으로 초점을 옮기고 입력란이 보인다",
      new URL(lost.url()).pathname === "/" && new URL(lost.url()).hash === "#entry-join" && (await inView(codeField(lost))));
    await personalField(lost).fill(code);
    await activate(button(lost, "내 양말 찾기"));
    await lost.locator('#entry-reenter [id$="-personal-code-error"]').waitFor();
    const homeError = await lost.locator('#entry-reenter [id$="-personal-code-error"]').textContent();
    const above = await lost.evaluate(() =>
      document.getElementById("entry-join").getBoundingClientRect().top < document.getElementById("entry-reenter").getBoundingClientRect().top);
    check("8자리: 처음 화면의 개인 코드 폼은 실제로 위에 있는 입장 코드 폼을 안내한다",
      homeError.includes("위 ") && above && (await lost.getByRole("link", { name: "처음 화면의 입장 코드로 들어가기" }).count()) === 0);
    await lost.goto(roomUrl);
    await denied(lost).waitFor();
    await personalField(lost).fill("ABCD-EFGH-JKLM");
    await activate(button(lost, "내 양말 찾기"));
    await lost.locator('input[aria-invalid="true"]').waitFor();
    check("③ 틀린 개인 코드는 입력란 오류로 거절되고 방은 그대로 막혀 있다",
      (await denied(lost).isVisible()) && (await roomState(lost, roomId)).status === 404);
    await lost.goto(inviteLink);
    await nameField(lost, "#entry-join").fill("카톡친구");
    await activate(button(lost, "들어가기"));
    await dismissWelcome(lost, activate);
    await dismissControlsGuide(lost, activate);
    const lostState = await roomState(lost, roomId);
    check("③ 같은 이름과 방 입장 코드는 기존 양말이 아니라 새 참여자가 된다", lostState.me !== kakaoMe.me && lostState.count === 4);

    stage = "내보낸 참여자";
    const removed = await owner.evaluate(async ([id, participant]) =>
      (await fetch(`/api/rooms/${id}/participants/${participant}`, { method: "DELETE" })).status, [roomId, kakaoMe.me]);
    check("내보내기: 방장이 카카오톡 참여자를 내보냈다", removed === 200);
    const late = await makePage();
    await late.goto(roomUrl);
    await denied(late).waitFor();
    await personalField(late).fill(personal);
    await activate(button(late, "내 양말 찾기"));
    await late.locator('input[aria-invalid="true"]').waitFor();
    check("내보내기: 내보낸 참여자의 개인 코드는 '들어갈 수 없는 방'에서도 거절된다",
      (await denied(late).isVisible()) && (await roomState(late, roomId)).status === 404);
    check("내보내기: 옮겨 둔 기본 브라우저 세션도 막힌다", (await roomState(safariB, roomId)).status === 404);

    stage = "노출";
    const leaked = requests.filter(({ url, referer }) => [...secrets].some((secret) => url.includes(secret) || referer.includes(secret)));
    check("노출: 요청 URL·Referer에 입장 코드·개인 코드가 없다", leaked.length === 0);
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${tag} ${stage}에서 중단 (${error?.name ?? "Error"})`);
  } finally {
    for (const context of contexts) await context.close().catch(() => {});
  }
}

for (const [engine, type, platform] of [["Chromium", chromium, "android"], ["WebKit", webkit, "ios"]]) {
  const browser = await type.launch();
  try {
    for (const [width, height] of [[390, 844], [320, 568]]) await verify(browser, engine, width, height, platform);
  } finally {
    await browser.close();
  }
}

const log = readFileSync(serverLog, "utf8");
const logLeak = [...secrets].some((secret) => log.includes(secret));
if (logLeak) failures += 1;
console.log(`${logLeak ? "FAIL" : "ok  "}  서버 로그에 입장 코드·개인 코드가 없다`);
console.log(`${failures} FAIL`);
process.exit(failures ? 1 : 0);
