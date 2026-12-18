// 거실 게임 화면(#111)을 모는 검증 스크립트가 함께 쓰는 손잡이. 판정 기준은 features/game-living-room.md에 있다.
// 지도 모델(room-map.ts)을 그대로 읽어 길을 찾으므로 가구 자리가 바뀌어도 이 파일은 고치지 않는다.
// walkTo는 하네스와 무관하다. press(방향)와 hero()만 주면 Playwright든 CDP든 같은 길로 걷는다.
import { createRoomMap, SPAWN, step, YARD } from "../../../../src/features/living-room/game/room-map.ts";

export { createRoomMap, SPAWN, YARD };

// 방향 패드 버튼의 접근 가능한 이름과 키보드 키.
export const PAD = { up: "위로 걷기", down: "아래로 걷기", left: "왼쪽으로 걷기", right: "오른쪽으로 걷기" };
export const KEYS = { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" };
export const GUIDE_TITLE = "거실 둘러보는 법";
export const examineName = (name) => `A 살펴보기 · ${name}`;

// target: 물건 이름("tree", "gifts", "photo", "window", "fireplace", "exit", 가구, 마당의 "door"·"gate"·"snowman" 등) 또는 { stocking: 선반 칸 번호 }.
// map은 거실(createRoomMap) 또는 마당(YARD)이다.
// facing을 주면 그쪽을 보는 자리만 고른다. 여러 자리가 있으면 지도에 먼저 나온 자리다.
export function spotOf(map, target, facing) {
  const matches = (spot) => (typeof target === "string"
    ? spot.target.kind === "object" && spot.target.object === target
    : spot.target.kind === "stocking" && spot.target.slot === target.stocking)
    && (!facing || spot.facing === facing);
  const spot = map.spots.find(matches);
  if (!spot) throw new Error(`살펴볼 자리 없음: ${JSON.stringify(target)} ${facing ?? ""}`);
  return spot;
}

// 이름이 name인 참여자의 양말 칸. 선반은 방 상태(GET /api/rooms/<id>)의 participants 순서(들어온 시각, 같으면 ID)대로 채운다.
// 시각 고정 서버에서는 모두 같은 시각에 들어오므로 칸이 실행마다 바뀐다. 칸 번호를 박아 두지 말고 이것으로 찾는다.
export function stockingOf(participants, name) {
  const stocking = participants.findIndex((participant) => participant.name === name);
  if (stocking < 0) throw new Error(`참여자 없음: ${name}`);
  return { stocking };
}

// Playwright 페이지에서 지금 방의 참여자 순서를 읽어 stockingOf로 칸을 찾는다.
export async function stockingIn(page, name) {
  const { participants } = await page.evaluate(() => fetch(`/api${location.pathname}`, { cache: "no-store" }).then((r) => r.json()));
  return stockingOf(participants, name);
}

// 지금 자리에서 그 칸까지 걸을 방향들(너비 우선, 가장 짧은 길).
function route(map, from, to) {
  const key = (x, y) => `${x},${y}`;
  const previous = new Map([[key(from.x, from.y), null]]);
  const queue = [[from.x, from.y]];
  while (queue.length) {
    const [x, y] = queue.shift();
    if (x === to.x && y === to.y) {
      const path = [];
      for (let at = previous.get(key(x, y)); at; at = previous.get(at.from)) path.unshift(at.direction);
      return path;
    }
    for (const direction of ["up", "down", "left", "right"]) {
      const next = step({ x, y, facing: direction }, direction, map);
      if ((next.x === x && next.y === y) || previous.has(key(next.x, next.y))) continue;
      previous.set(key(next.x, next.y), { from: key(x, y), direction });
      queue.push([next.x, next.y]);
    }
  }
  throw new Error(`${key(from.x, from.y)}에서 ${key(to.x, to.y)}로 가는 길 없음`);
}

// 한 번 누를 때마다 화면의 캐릭터 자리를 다시 읽고 남은 길을 새로 잡는다. 누르기가 씹혀도 다음 누르기가 바로잡고,
// 다른 쪽을 보고 있으면 첫 누르기는 돌아서기만 한다(지도 모델의 step과 같다). 끝나면 자리와 방향이 spot과 같아야 한다.
export async function walkTo(driver, map, spot, limit = 80) {
  for (let presses = 0; presses < limit; presses++) {
    const hero = await driver.hero();
    if (hero.x === spot.x && hero.y === spot.y) {
      if (hero.facing === spot.facing) return presses;
      await driver.press(spot.facing);
      continue;
    }
    await driver.press(route(map, hero, spot)[0]);
  }
  throw new Error(`${limit}번 눌러도 ${spot.x},${spot.y}(${spot.facing})에 닿지 못함: ${JSON.stringify(await driver.hero())}`);
}

// Playwright 페이지의 캐릭터 자리(.winter-room__hero의 data-tile·data-facing).
export async function heroOf(page) {
  const hero = page.locator(".winter-room__hero");
  const [x, y] = (await hero.getAttribute("data-tile")).split(",").map(Number);
  return { x, y, facing: await hero.getAttribute("data-facing") };
}

// 터치: 패드 버튼 가운데를 손가락으로 한 번 탭한다(누르고 바로 떼면 한 칸).
export function touchDriver(page) {
  return {
    hero: () => heroOf(page),
    async press(direction) {
      const box = await page.getByRole("button", { name: PAD[direction], exact: true }).boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    },
  };
}

// 키보드: 페이지 어디서나 방향키를 받는다. wasd를 주면 같은 방향의 W·A·S·D를 쓴다.
export function keyboardDriver(page, { wasd = false } = {}) {
  const WASD = { up: "w", down: "s", left: "a", right: "d" };
  return {
    hero: () => heroOf(page),
    press: (direction) => page.keyboard.press(wasd ? WASD[direction] : KEYS[direction]),
  };
}

// 물건 앞까지 걸어가 A를 누른다. 터치면 A 버튼을 탭하고, 키보드면 Space를 누른다. name을 주면 A 버튼 이름부터 확인한다.
export async function examine(page, map, target, { input = "touch", facing, name } = {}) {
  const spot = typeof target === "object" && "x" in target ? target : spotOf(map, target, facing);
  await walkTo(input === "touch" ? touchDriver(page) : keyboardDriver(page), map, spot);
  const button = page.getByRole("button", { name: name ? examineName(name) : /^A 살펴보기 · /, exact: Boolean(name) });
  await button.waitFor();
  if (input === "touch") await button.tap();
  else await page.keyboard.press(" ");
  return spot;
}

// 이 브라우저의 참여자 name이 자기 양말 앞까지 걸어가 A 버튼 이름이 `<name>의 양말 (나)`인지 본다(A는 누르지 않는다).
// 선반에 내 양말이 걸린 거실에 그 참여자로 들어왔다는 화면 증거다.
export async function standAtOwnStocking(page, name, driver = touchDriver(page)) {
  await page.locator(".winter-room__hero").waitFor();
  const map = createRoomMap(6);
  await walkTo(driver, map, spotOf(map, await stockingIn(page, name)));
  await page.getByRole("button", { name: examineName(`${name}의 양말 (나)`), exact: true }).waitFor();
}

// 이 브라우저에서 거실을 처음 열면 뜨는 조작 안내를 닫는다. 닫은 기억이 저장된 뒤(대화창이 사라진 뒤) 돌아온다.
export async function dismissControlsGuide(page, activate = (button) => button.tap()) {
  const guide = page.getByRole("dialog", { name: GUIDE_TITLE, exact: true });
  await activate(guide.getByRole("button", { name: "알겠어요", exact: true }));
  await page.locator(".winter-room__guide").waitFor({ state: "detached" });
}
