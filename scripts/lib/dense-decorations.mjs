// #38: 같은 좌표 배치를 두 화면에서 비교하고, 겹친 유효 영역을 실제 터치로 누른다.
import assert from "node:assert/strict";

const canvas = ".tree-editor__canvas";
const layer = ".tree-decorations";
const item = (id) => `.tree-editor__item[data-decoration-id="${id}"]`;
const labels = ["방울", "별", "종", "하트"];

async function tapElement(page, expression) {
  const point = await page.waitFor(`(async () => {
    const e = ${expression};
    if (!e) return null;
    e.scrollIntoView({ block: "nearest" });
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const r = e.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await page.tap(point.x, point.y);
}

const button = (page, label, scope = "dialog[open]") => tapElement(page,
  `[...document.querySelectorAll(${JSON.stringify(scope + " button")})].find(b => b.textContent.trim() === ${JSON.stringify(label)})`);

async function fill(page, selector, value) {
  await tabTo(page, selector);
  await page.send("Input.insertText", { text: value });
}

async function tabTo(page, selector) {
  for (let i = 0; i < 30; i++) {
    if (await page.eval(`document.activeElement.matches(${JSON.stringify(selector)})`)) return;
    await page.press("Tab");
  }
  throw new Error("Tab으로 도달하지 못함: " + selector);
}

async function point(page, x, y) {
  await page.eval(`document.querySelector("${canvas}").scrollIntoView({ block: "nearest" })`);
  const r = await page.rect(canvas);
  return { x: r.left + (x + 0.5 - 72) * r.w / 56, y: r.top + (y + 0.5 - 30) * r.h / 76 };
}

// 화면에서 잰 중심을 장식 좌표로 역산한다. 꾸미기 창은 트리 칸(장식 좌표 72,30부터 56칸 너비)으로,
// 거실 지도는 장식 레이어 SVG의 화면 변환(viewBox가 장식 좌표, 지도 이동 포함)으로 되돌린다. 테두리 모양·그림 크기에 의존하지 않는다.
async function measure(page, rows, editing) {
  const parent = editing ? canvas : layer;
  const r = await page.rect(parent);
  const m = editing
    ? { a: r.w / 56, d: r.h / 76, e: r.left - 72 * r.w / 56, f: r.top - 30 * r.h / 76 }
    : await page.eval(`(() => { const c = document.querySelector("${layer}").getScreenCTM(); return { a: c.a, d: c.d, e: c.e, f: c.f }; })()`);
  assert.ok(Math.abs(m.a - m.d) < 0.01, "가로세로 같은 배율");
  const scale = m.a;
  let width;
  for (const d of rows) {
    const b = await page.rect(`${parent} [data-decoration-id="${d.id}"]`);
    const x = (b.x - m.e) / scale - 0.5;
    const y = (b.y - m.f) / scale - 0.5;
    assert.ok(Math.abs(x - d.x) < 0.03 && Math.abs(y - d.y) < 0.03, "저장 위치와 그림 중심");
    width = b.w;
  }
  return { cssPx: +width.toFixed(2), scenePx: +(width / scale).toFixed(2) };
}

// openEditor: 트리 앞까지 걸어가 A → '장식 달기'로 꾸미기 창을 연다. dismissGuide: 처음 연 거실의 조작 안내를 닫는다.
export async function verifyDenseDecorations({ open, base, check, openEditor, dismissGuide }) {
  const pages = [await open("320", 320, 568, true), await open("390", 390, 844, true)];
  const [owner, friend] = pages;
  await owner.goto(base + "/#entry-create");
  await owner.waitFor('document.activeElement.matches("#entry-create h2")');
  await fill(owner, "#entry-create input", "방장");
  await owner.press("Enter");
  await button(owner, "거실 둘러보기", ".room-panel--welcome[open]");
  await owner.waitFor('!document.querySelector(".room-panel--welcome")');
  await dismissGuide(owner);
  // 입장 코드는 거실 방 메뉴의 "초대하기" 대화창에서 읽는다(#33).
  await button(owner, "초대하기", ".room-menu");
  const code = await owner.waitFor('document.querySelector(".room-panel--invite[open] .room-code")?.textContent.replace(/\\D/g, "")');
  await button(owner, "닫기", ".room-panel--invite[open]");
  await owner.waitFor('!document.querySelector(".room-panel")');
  await friend.goto(base + "/#entry-join");
  await friend.waitFor('document.activeElement.matches("#entry-join h2")');
  await fill(friend, "#entry-join input[inputmode=numeric]", code);
  await fill(friend, "#entry-join input[autocomplete=nickname]", "친구");
  await friend.press("Enter");
  await button(friend, "거실 둘러보기", ".room-panel--welcome[open]");
  await friend.waitFor('!document.querySelector(".room-panel--welcome")');
  await dismissGuide(friend);
  // 친구가 들어온 것을 방장 화면이 알아야 두 사람의 장식 색이 갈린다.
  await owner.waitFor(`document.querySelector(".winter-room__header")?.textContent.includes("참여자 2명")`);
  const list = 'fetch("/api" + location.pathname + "/decorations").then(r => r.json()).then(b => b.decorations)';
  function savedAt(page, x, y, id) {
    const identity = id ? ` && d.id === ${JSON.stringify(id)}` : "";
    return page.waitFor(`${list}.then(rows => rows.find(d => d.x === ${x} && d.y === ${y}${identity}))`);
  }
  const rows = [];
  for (const [i, page] of pages.entries()) {
    await openEditor(page);
    const outside = await point(page, 74, 34);
    await page.tap(outside.x, outside.y);
    await page.waitFor('document.querySelector(".tree-editor__status")?.textContent.includes("초록 트리")');
    assert.equal((await owner.eval(list)).length, rows.length);
    for (const [j, label] of labels.entries()) {
      const x = 92 + j * 6, y = 82 + i * 6;
      if (j) await button(page, label, ".tree-editor__palette");
      const p = await point(page, x, y);
      await page.tap(p.x, p.y);
      const saved = await savedAt(page, x, y);
      rows.push(saved);
    }
    await button(page, "다 꾸몄어요");
  }
  for (const page of pages) {
    await page.goto(await page.eval("location.href"));
    await page.waitFor(`document.querySelector("${layer}")?.dataset.count === "8"`);
    await openEditor(page);
    await button(page, "다 꾸몄어요");
    await page.waitFor('!document.querySelector(".tree-editor")?.open');
    const roomSize = await measure(page, rows, false);
    await page.shot(page.label + "-room.png", ".winter-room__viewport");
    await openEditor(page);
    const editorSize = await measure(page, rows, true);
    await page.shot(page.label + "-editor.png", ".tree-editor");
    assert.equal(roomSize.scenePx, 5);
    assert.equal(editorSize.scenePx, 5);
    assert.deepEqual(rows.map(d => d.kind), ["ball", "star", "bell", "heart", "ball", "star", "bell", "heart"]);
    const colors = await page.eval(`[...new Set([...document.querySelectorAll("${layer} [data-decoration-id]")].map(g => g.querySelectorAll("path")[1].getAttribute("fill")))]`);
    // 옷장 색을 고르지 않은 두 사람은 옷장 이전과 같은 선반 순서의 색이다(방장 장미, 친구 청록).
    assert.deepEqual(colors.sort(), ["#6a9c99", "#ce666c"]);
    check(page.label + " 두 색·네 모양 8개 재방문 좌표와 크기", true, { roomSize, editorSize, colors });
  }

  // 옷장 색(#116): 친구가 색을 고르면 방장 화면의 친구 장식만 4초 안에 그 색이 되고, 기본 색으로 되돌리면 다시 청록이다.
  const friendItems = rows.slice(4).map(d => `${layer} [data-decoration-id="${d.id}"] path`).join(", ");
  const ownerItems = rows.slice(0, 4).map(d => `${layer} [data-decoration-id="${d.id}"] path`).join(", ");
  const fillsIn = (selector) => `[...new Set([...document.querySelectorAll(${JSON.stringify(selector)})].map(e => e.getAttribute("fill")))]`;
  for (const [color, fill] of [["navy", "#4a5a94"], [null, "#6a9c99"]]) {
    const at = Date.now();
    const status = await friend.eval(`fetch("/api" + location.pathname + "/color", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ color: ${JSON.stringify(color)} }) }).then(r => r.status)`);
    const shown = await owner.waitFor(`${fillsIn(friendItems)}.includes("${fill}") ? Date.now() : null`, 8000);
    const ownerFills = await owner.eval(fillsIn(ownerItems));
    check(`${owner.label} 친구 옷장 색 ${color ?? "기본"} → 친구 장식만 ${shown - at}ms 만에 ${fill}`,
      status === 200 && shown - at <= 4000 && ownerFills.includes("#ce666c") && !ownerFills.includes(fill), { status, ms: shown - at, ownerFills });
  }

  for (const [i, page] of pages.entries()) {
    const other = pages[1 - i];
    const [first, second, third, fourth] = rows.slice(i * 4, i * 4 + 4);
    const center = await point(page, first.x, first.y);
    const edge = { x: center.x - 21, y: center.y - 21 };
    const hits = (p) => page.eval(`document.elementsFromPoint(${p.x}, ${p.y}).filter(e => e.matches(".tree-editor__item--own")).map(e => e.dataset.decorationId)`);
    const size = await page.eval(`(() => {
      const halo = getComputedStyle(document.querySelector('${item(first.id)}'), "::before");
      return [halo.width, halo.height];
    })()`);
    assert.deepEqual(size, ["44px", "44px"]);
    assert.ok((await hits(edge)).includes(first.id));
    assert.ok(!(await hits({ x: center.x - 24, y: center.y - 24 })).includes(first.id));
    await page.tap(edge.x, edge.y);
    await page.waitFor(`document.querySelector('${item(first.id)}').getAttribute("aria-pressed") === "true"`);
    await button(page, "선택 해제");
    const probe = await point(page, first.x + 2.45, first.y);
    const candidates = [...new Set(await hits(probe))];
    assert.ok(candidates.includes(first.id) && candidates.includes(second.id));
    await page.tap(probe.x, probe.y);
    const winner = await page.eval('document.querySelector(".tree-editor__item--own[aria-pressed=true]")?.dataset.decorationId');
    check(page.label + " 44px 영역 모서리와 겹친 영역에서 더 가까운 장식 선택", winner === first.id,
      { candidates: candidates.length, expected: "방울", selected: winner === first.id ? "방울" : "다른 장식" });
    await page.shot(page.label + "-overlap.png", ".tree-editor");
    const closerToSecond = await point(page, second.x - 2.45, second.y);
    await page.tap(closerToSecond.x, closerToSecond.y);
    await page.waitFor(`document.querySelector('${item(second.id)}').getAttribute("aria-pressed") === "true"`);
    const from = await point(page, first.x + 2.45, first.y);
    const to = await point(page, second.x + 2.45, second.y);
    await page.drag(from, to);
    await savedAt(page, second.x, second.y, first.id);
    await page.shot(page.label + "-drag-stack.png", ".tree-editor");
    await button(page, "겹친 다음 장식 고르기");
    await page.waitFor(`document.querySelector('${item(second.id)}').getAttribute("aria-pressed") === "true"`);
    await page.shot(page.label + "-switch.png", ".tree-editor");
    await button(page, "떼기");
    await other.waitFor(`!document.querySelector('${layer} [data-decoration-id="${second.id}"]')`, 4000);
    await tabTo(page, item(third.id));
    await page.press("Enter");
    await page.press("ArrowLeft");
    await savedAt(page, third.x - 1, third.y, third.id);
    await page.shot(page.label + "-keyboard-move.png", ".tree-editor");
    await page.press("Delete");
    await other.waitFor(`!document.querySelector('${layer} [data-decoration-id="${third.id}"]')`, 4000);
    await page.shot(page.label + "-removed.png", ".tree-editor");
    const remaining = await owner.eval(list);
    assert.ok(remaining.some(d => d.id === first.id && d.x === second.x && d.y === second.y));
    assert.ok(remaining.some(d => d.id === fourth.id && d.x === fourth.x && d.y === fourth.y));
    check(page.label + " 겹침 드래그·동일 좌표에서 바꿔 떼기·Tab/Enter/방향키/Delete·친구 반영", true);
  }
}
