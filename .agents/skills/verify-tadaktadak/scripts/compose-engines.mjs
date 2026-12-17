#!/usr/bin/env node
// 카드·선물 작성 창의 작은 화면 판정을 WebKit과 Chromium에서 같은 순서로 본다(#37):
//   PLAYWRIGHT_CORE=<playwright-core 디렉터리> node .agents/skills/verify-tadaktadak/scripts/compose-engines.mjs <base-url> <clock-file> <증거-디렉터리> [webkit,chromium]
// 저장소 의존성이 아니다. playwright-core는 저장소 밖에 설치하고 그 디렉터리를 PLAYWRIGHT_CORE로 넘긴다(브라우저는 `playwright-core install webkit chromium`).
// 대상은 clock.sh start로 띄운 scripts/clock-server.mjs다. clock-file은 공개 1분 전으로 두고 마감 단계에서만 정각으로 바꾼다(임시 파일에 쓰고 rename).
//
// 화면 키보드 근사: 보이는 크기(390×844, 320×568)에서 입력란을 탭해 초점을 준 다음, 초점을 다시 주거나(blur/focus) 스크롤하지 않고
// 뷰포트 높이만 키보드만큼 줄인다(390×508, 320×315). 그 상태에서 짧은 글·긴 글을 치고, 응답 유실·마감 오류가 창에 남은 채로도 잰다.
// 판정(모두 보이는 영역 기준): 입력란 초점 유지, 입력란이 버튼 줄 위로 40px 이상 보임, 커서 줄이 입력란·버튼 줄 위에 보이고 그 자리를 누르면
// 입력란이 맞음(hit-test), 보내기·닫기 버튼이 통째로 보이고 가운데를 누르면 그 버튼이 맞음, 요약·오류 문구가 보임, 가로 스크롤 없음.
// 헤드리스 엔진은 레이아웃 뷰포트째 줄이므로 실제 iOS·Android 가상 키보드 확인을 대신하지 않는다.
// 거실은 걷는 지도다(#111). 조작 안내를 탭으로 닫고, 패드를 탭해 친구 양말·선물 앞까지 걸어가 A를 탭해 작성 창을 연다.
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createRoomMap, dismissControlsGuide, examine, stockingIn } from "./game-room.mjs";

const [base, clockFile, evidence, engineList = "webkit,chromium"] = process.argv.slice(2);
if (!base || !clockFile || !evidence || !process.env.PLAYWRIGHT_CORE) {
  console.error("사용법: PLAYWRIGHT_CORE=<playwright-core 디렉터리> node compose-engines.mjs <base-url> <clock-file> <증거-디렉터리> [webkit,chromium]");
  process.exit(2);
}
mkdirSync(evidence, { recursive: true });
const playwright = createRequire(join(process.env.PLAYWRIGHT_CORE, "package.json"))(process.env.PLAYWRIGHT_CORE);

const PRE = "2026-12-24T14:59:00.000Z";
const OPEN = "2026-12-24T15:00:00.000Z";
const KEYBOARD = { 844: 336, 568: 253 };
const SIZES = [[390, 844], [320, 568]];
const SHORT = "메리 크리스마스!";
// 짧은 글 뒤에 12줄을 더 쳐서 13줄로 만든다. 줄이 입력란 폭(320에서도) 안에서 끝나야 Shift+↑ 한 번이 정확히 한 줄이다.
const LONG = Array.from({ length: 12 }, (_, i) => `${i + 2}번째 줄 겨울`).join("\n");
// 13줄 끝에서 Shift+↑를 8번 → 5번째 줄까지 뒤로 늘린 선택(selectionDirection "backward").
const UP_PRESSES = 8;
const MAP = createRoomMap(2);
const TEXT = {
  card: {
    open: async (p) => examine(p, MAP, await stockingIn(p, "친구"), { name: "친구의 양말" }),
    title: "카드 쓰기",
    submit: "카드 보내기",
    summary: ["친구", "12월 25일 0시"],
    lost: "보낸 결과를 확인하지 못했어요. ‘카드 보내기’를 다시 누르면 한 번만 보내져요.",
    closed: "카드 보내기는 12월 25일 0시(한국 시간)에 마감됐어요.",
    path: "**/api/rooms/*/cards",
  },
  gift: {
    open: async (p) => {
      await examine(p, MAP, "gifts", { name: "선물" });
      await p.locator(".winter-room__dialog[open] button", { hasText: "선물 남기기" }).tap();
      await p.getByText("코코아", { exact: true }).tap();
    },
    title: "선물 남기기",
    submit: "트리 아래에 놓기",
    summary: ["이 방의 모두", "12월 25일 0시"],
    lost: "놓은 결과를 확인하지 못했어요. 다시 누르면 한 번만 놓여요.",
    path: "**/api/rooms/*/gifts/items",
  },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function setClock(value) {
  const next = join(dirname(clockFile), ".clock.compose-engines");
  writeFileSync(next, value);
  renameSync(next, clockFile);
}
const checks = [];
const check = (label, ok, detail) => {
  checks.push({ label, ok: Boolean(ok) });
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
};

// 보이는 영역 기준 판정. 페이지 안에서 잰다.
function measure([submitText, summaryWords, alertText]) {
  const vh = visualViewport.height;
  const vw = visualViewport.width;
  const d = document.querySelector("dialog[open]");
  const field = d.querySelector("textarea");
  const footer = d.querySelector(".card-composer__footer");
  const rect = (e) => e.getBoundingClientRect();
  const dr = rect(d);
  const fr = rect(footer);
  const tr = rect(field);
  const bandTop = Math.max(0, dr.top + d.clientTop);
  const bandBottom = Math.min(fr.top, vh, dr.top + d.clientTop + d.clientHeight);
  const fieldShown = Math.max(0, Math.min(tr.bottom, bandBottom) - Math.max(tr.top, bandTop));
  // 커서 위치: 같은 글꼴·폭·여백의 거울 상자에 커서 앞 글을 넣어 마지막 글자 위치를 잰다.
  const style = getComputedStyle(field);
  const mirror = document.createElement("div");
  // 줄바꿈 폭은 입력란의 실제 글 영역(clientWidth, 스크롤 막대 제외)과 같게 둔다.
  for (const p of ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "wordBreak", "overflowWrap", "tabSize"]) mirror.style[p] = style[p];
  const textWidth = field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  Object.assign(mirror.style, { position: "absolute", visibility: "hidden", whiteSpace: "pre-wrap", top: "0", left: "0", boxSizing: "content-box", width: `${textWidth}px`, border: "0" });
  // 커서는 선택에서 움직이는 끝이다: 뒤로 늘린 선택이면 시작점, 아니면 끝점.
  const caret = field.selectionDirection === "backward" ? field.selectionStart : field.selectionEnd;
  mirror.textContent = field.value.slice(0, caret);
  const marker = document.createElement("span");
  marker.textContent = "​";
  mirror.append(marker);
  document.body.append(mirror);
  const lineHeight = parseFloat(style.lineHeight) || 24;
  const caretTop = tr.top + field.clientTop + marker.offsetTop - field.scrollTop;
  const caretLeft = Math.min(tr.left + field.clientLeft + marker.offsetLeft + 1, tr.left + field.clientLeft + field.clientWidth - 8);
  mirror.remove();
  const hits = (element, x, y) => {
    const e = document.elementFromPoint(x, y);
    return !!e && (e === element || element.contains(e));
  };
  const whole = (e) => {
    if (!e) return false;
    const r = rect(e);
    return r.height > 0 && r.top >= -0.5 && r.bottom <= vh + 0.5 && r.left >= -0.5 && r.right <= vw + 0.5;
  };
  const button = (text) => [...d.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
  const pressable = (b) => !!b && whole(b) && hits(b, rect(b).left + rect(b).width / 2, rect(b).top + rect(b).height / 2);
  const caretY = caretTop + lineHeight / 2;
  // 커서 줄 전체(줄 상자)가 입력란 안쪽(테두리 안)이면서 버튼 줄 위의 보이는 띠 안에 있는지.
  const lineTopLimit = Math.max(bandTop, tr.top + field.clientTop);
  const lineBottomLimit = Math.min(bandBottom, tr.top + field.clientTop + field.clientHeight);
  const summary = d.querySelector(".card-composer__summary");
  const alertEl = [...d.querySelectorAll("[role=alert]")].find((a) => a.textContent.trim() === alertText);
  return {
    visible: `${Math.round(vw)}x${Math.round(vh)}`,
    focused: document.activeElement === field,
    fieldShownPx: Math.round(fieldShown),
    // 커서 줄의 가운데가 입력란 안이면서 버튼 줄 위의 보이는 띠 안에 있어야 한다.
    caretVisible: caretY >= Math.max(bandTop, tr.top) && caretY <= Math.min(bandBottom, tr.bottom),
    caretHit: hits(field, caretLeft, caretY),
    caretLineVisible: caretTop >= lineTopLimit - 1 && caretTop + lineHeight <= lineBottomLimit + 1,
    selection: { start: field.selectionStart, end: field.selectionEnd, direction: field.selectionDirection, line: field.value.slice(0, caret).split("\n").length, lines: field.value.split("\n").length },
    submit: pressable(button(submitText)),
    close: pressable(button("닫기")),
    summary: summaryWords === null ? !summary : !!summary && whole(summary) && summaryWords.every((w) => summary.textContent.includes(w)),
    alert: alertText === null ? true : whole(alertEl),
    hScroll: document.documentElement.scrollWidth > innerWidth || d.scrollWidth > d.clientWidth,
    geometry: {
      band: [Math.round(bandTop), Math.round(bandBottom)],
      field: [Math.round(tr.top), Math.round(tr.bottom), Math.round(field.scrollTop)],
      caret: Math.round(caretTop),
      footer: [Math.round(fr.top), Math.round(fr.bottom)],
      summary: summary ? [Math.round(rect(summary).top), Math.round(rect(summary).bottom)] : null,
      dialog: [Math.round(dr.top), Math.round(dr.bottom), Math.round(d.scrollTop)],
    },
  };
}
const passes = (m) => m.focused && m.fieldShownPx >= 40 && m.caretVisible && m.caretHit && m.submit && m.close && m.summary && m.alert && !m.hScroll;

async function scenario(browser, engine, width, height) {
  const small = height - KEYBOARD[height];
  const tag = `${engine}-${width}x${height}`;
  const contextOptions = { viewport: { width, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: engine !== "firefox" };
  const ownerContext = await browser.newContext(contextOptions);
  const friendContext = await browser.newContext(contextOptions);
  const owner = await ownerContext.newPage();
  const friend = await friendContext.newPage();
  setClock(PRE);
  await owner.goto(base + "/");
  await friend.goto(base + "/");
  const room = await owner.evaluate(() => fetch("/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "방장" }) }).then((r) => r.json()));
  await friend.evaluate((code) => fetch("/api/rooms/join", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, name: "친구" }) }).then((r) => r.json()), room.room.code);
  await owner.goto(`${base}/rooms/${room.room.id}`);
  await dismissControlsGuide(owner);
  let step = 0;
  const shot = (name) => owner.screenshot({ path: join(evidence, `${tag}-${String(++step).padStart(2, "0")}-${name}.png`) });
  const field = () => owner.locator("dialog[open] textarea");
  const title = () => owner.locator("dialog[open] h2");
  const press = (text) => owner.locator("dialog[open] button", { hasText: text }).tap();

  // 보이는 크기에서 입력란을 탭하고 → 키보드만큼 줄이고(열린 직후를 잰다) → 글을 넣고 다시 잰다. 초점을 다시 주거나 창을 스크롤하지 않는다.
  // 글은 프로그램 입력(insertText)으로 넣어 브라우저의 커서 따라가기 스크롤에 기대지 않는다. 긴 글만 마지막 한 글자를 실제 키로 쳐
  // 입력란 안이 커서 자리로 스크롤되게 한다(실제 타이핑과 같다).
  async function keyboardWrite(text, label, [submit, summary, alert], { realKey = false } = {}) {
    await owner.setViewportSize({ width, height });
    await sleep(150);
    // 입력란을 탭한다. 여러 줄을 덧붙일 때는 화면 폭과 글꼴에 상관없이 글 끝부터 시작한다.
    await field().tap();
    if (realKey) await owner.keyboard.press("Meta+ArrowDown");
    await owner.setViewportSize({ width, height: small });
    await sleep(300);
    const opened = await owner.evaluate(measure, [submit, summary, alert]);
    check(`${tag}→${width}x${small}: ${label} — 키보드가 열린 직후`, passes(opened), opened);
    await owner.keyboard.insertText(text);
    if (realKey) await owner.keyboard.type(".");
    await sleep(300);
    const typed = await owner.evaluate(measure, [submit, summary, alert]);
    await shot(label);
    check(`${tag}→${width}x${small}: ${label} — 입력 뒤`, passes(typed), typed);
  }

  // 보이는 크기에서 13줄 끝에 커서를 두고 브라우저 키(Shift+↑)로 뒤로 늘린 선택을 만든 뒤, 높이만 줄인다.
  // 판정: 초점·선택 범위·방향이 그대로이고, 움직이는 끝(시작점)의 줄 상자 전체가 입력란 안·버튼 줄 위에 보이며 그 자리를 누르면 입력란이다.
  // tapFirst면(오류 문구로 초점이 빠진 뒤) 입력란을 탭하고 Cmd+↓로 글 끝에 커서를 둔다.
  async function selectBackward(label, [submit, summary, alert], { tapFirst }) {
    await owner.setViewportSize({ width, height });
    await sleep(200);
    if (tapFirst) {
      await field().tap();
      await owner.keyboard.press("Meta+ArrowDown");
    }
    const atEnd = await owner.evaluate(() => { const t = document.querySelector("dialog[open] textarea"); return document.activeElement === t && t.selectionStart === t.value.length && t.selectionEnd === t.value.length; });
    for (let i = 0; i < UP_PRESSES; i++) await owner.keyboard.press("Shift+ArrowUp");
    await sleep(150);
    const before = await owner.evaluate(measure, [submit, summary, alert]);
    await owner.setViewportSize({ width, height: small });
    await sleep(300);
    const after = await owner.evaluate(measure, [submit, summary, alert]);
    await shot(label);
    const s0 = before.selection;
    const s1 = after.selection;
    const made = atEnd && s0.direction === "backward" && s0.lines === 13 && s0.line === 13 - UP_PRESSES && s0.end > s0.start;
    const kept = after.focused && s1.start === s0.start && s1.end === s0.end && s1.direction === s0.direction;
    check(`${tag}: ${label} — 글 끝에서 키로 만든 선택(13줄, 움직이는 끝 ${s0.line}번째 줄, backward)`, made, { atEnd, selection: s0 });
    check(`${tag}→${width}x${small}: ${label} — 높이 축소 뒤 초점·범위·방향 그대로, 움직이는 끝 줄 전체 보임`, made && kept && after.caretLineVisible && passes(after), after);
  }

  for (const kind of ["card", "gift"]) {
    const t = TEXT[kind];
    await owner.setViewportSize({ width, height });
    await t.open(owner);
    await owner.waitForFunction((x) => document.querySelector("dialog[open] h2")?.textContent === x, t.title);
    const looks = [t.submit, t.summary, null];
    await keyboardWrite(SHORT, `${kind} 짧은 글`, looks);
    await keyboardWrite("\n" + LONG, `${kind} 13줄 타이핑(커서 끝)`, looks, { realKey: true });
    await selectBackward(`${kind} 13줄 끝에서 Shift+↑×${UP_PRESSES} 역방향 선택`, looks, { tapFirst: false });

    // 응답 유실: 서버에는 저장되고 화면은 실패를 본다. 오류가 남은 채로 다시 입력란을 탭해 고친다.
    let drop = true;
    await owner.route(t.path, async (route) => {
      if (route.request().method() === "POST" && drop) {
        drop = false;
        await route.fetch();
        await route.abort("connectionreset");
      } else await route.continue();
    });
    await owner.setViewportSize({ width, height });
    await press(t.submit);
    await owner.locator("dialog[open] [role=alert]", { hasText: t.lost }).waitFor();
    await selectBackward(`${kind} 응답 유실 뒤 Shift+↑×${UP_PRESSES} 역방향 선택`, [t.submit, t.summary, t.lost], { tapFirst: true });
    await keyboardWrite(" 덧붙임", `${kind} 응답 유실 오류가 남은 채로 입력`, [t.submit, t.summary, t.lost]);
    await owner.unroute(t.path);
    await owner.setViewportSize({ width, height });
    if (kind === "card") {
      await press(t.submit);
      await owner.waitForFunction(() => document.querySelector("dialog[open] h2")?.textContent === "카드를 보냈어요");
      await press("한 장 더 쓰기");
      await owner.waitForFunction(() => document.querySelector("dialog[open] h2")?.textContent === "카드 쓰기");
      await field().tap();
      await owner.keyboard.insertText("자정에 늦은 카드");
      setClock(OPEN);
      await press(t.submit);
      await owner.locator("dialog[open] [role=alert]", { hasText: t.closed }).waitFor();
      await keyboardWrite(" 덧붙임", "card 마감 문구가 남은 채로 입력", [t.submit, null, t.closed]);
      setClock(PRE);
      await owner.setViewportSize({ width, height });
      await press("닫기");
      // 열린 거실은 3초마다 다시 읽는다. 선물 창의 공개 안내가 공개 전으로 돌아올 때까지 기다린다.
      await sleep(4000);
    } else {
      await press(t.submit);
      await owner.waitForFunction(() => document.querySelector("dialog[open] h2")?.textContent === "선물을 놓았어요");
      await press("거실로");
    }
    await owner.waitForFunction(() => !document.querySelector("dialog[open]"));
  }
  await ownerContext.close();
  await friendContext.close();
}

for (const engine of engineList.split(",")) {
  const browser = await playwright[engine].launch();
  console.log(`\n== ${engine} ${browser.version()} ==`);
  try {
    for (const [width, height] of SIZES) await scenario(browser, engine, width, height);
  } catch (error) {
    check(`${engine}: 여정 중단`, false, String(error).slice(0, 300));
  } finally {
    await browser.close();
  }
}
if (checks.some((c) => !c.ok)) {
  console.log(`\n실패 ${checks.filter((c) => !c.ok).length}/${checks.length}`);
  process.exit(1);
}
console.log(`\n작성 창 작은 화면 판정 모두 통과 (${checks.length})`);
