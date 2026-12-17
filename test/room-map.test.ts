import assert from "node:assert/strict";
import { test } from "node:test";
import {
  camera, COLUMNS, createRoomMap, facingTarget, FIXTURES, isWalkable, MAP_SIZE, ROWS, SPAWN, step, STOCKING_COLUMNS, TILE, VIEW,
  type Direction, type Hero, type RoomMap, type Target,
} from "../src/features/living-room/game/room-map.ts";

const DIRECTIONS: readonly Direction[] = ["up", "down", "left", "right"];
const STOCKING_COUNTS = [1, 2, 3, 4, 5, 6] as const;

// 출발점에서 목적지 칸까지 걸을 방향 목록(너비 우선 탐색). 길이 없으면 null.
function route(map: RoomMap, from: Hero, to: { x: number; y: number }): Direction[] | null {
  const key = (x: number, y: number) => `${x},${y}`;
  const previous = new Map<string, { from: string; direction: Direction } | null>([[key(from.x, from.y), null]]);
  const queue = [[from.x, from.y] as const];
  while (queue.length) {
    const [x, y] = queue.shift()!;
    if (x === to.x && y === to.y) {
      const path: Direction[] = [];
      for (let at = previous.get(key(x, y)); at; at = previous.get(at.from)) path.unshift(at.direction);
      return path;
    }
    for (const direction of DIRECTIONS) {
      const next = step({ x, y, facing: direction }, direction, map);
      if (next.x === x && next.y === y) continue;
      if (previous.has(key(next.x, next.y))) continue;
      previous.set(key(next.x, next.y), { from: key(x, y), direction });
      queue.push([next.x, next.y]);
    }
  }
  return null;
}

// 방향 패드를 누르듯 step만으로 걷는다. 돌아서는 데 한 번, 한 칸에 한 번.
function walk(map: RoomMap, hero: Hero, directions: readonly Direction[]): Hero {
  for (const direction of directions) {
    if (hero.facing !== direction) hero = step(hero, direction, map);
    hero = step(hero, direction, map);
  }
  return hero;
}

function reachSpot(map: RoomMap, spot: { x: number; y: number; facing: Direction }): Hero {
  const path = route(map, map.spawn, spot);
  assert.ok(path, `cannot reach ${JSON.stringify(spot)}`);
  const arrived = walk(map, map.spawn, path);
  assert.deepEqual([arrived.x, arrived.y], [spot.x, spot.y]);
  return arrived.facing === spot.facing ? arrived : step(arrived, spot.facing, map);
}

function reach(map: RoomMap, target: Target): Hero {
  const spot = map.spots.find((s) => JSON.stringify(s.target) === JSON.stringify(target));
  assert.ok(spot, `no spot for ${JSON.stringify(target)}`);
  return reachSpot(map, spot);
}

const object = (object: Extract<Target, { kind: "object" }>["object"]): Target => ({ kind: "object", object });

test("지도는 18×14칸이고 막힌 칸은 벽과 가구 자리다", () => {
  assert.deepEqual(createRoomMap(6).rows, [
    "##################",
    "##################",
    "##################",
    "#..............###",
    "...............###",
    "...............###",
    "..................",
    "..................",
    "##................",
    "..................",
    "...####...........",
    "#...............##",
    "..................",
    "##################",
  ]);
  assert.deepEqual(createRoomMap(1).rows, createRoomMap(6).rows, "양말 수와 상관없이 같은 방");
});

test("돌아서기가 먼저이고, 같은 쪽을 다시 누르면 한 칸 걷는다", () => {
  const map = createRoomMap(4);
  const turned = step(map.spawn, "left", map);
  assert.deepEqual(turned, { ...map.spawn, facing: "left" });
  assert.deepEqual(step(turned, "left", map), { x: map.spawn.x - 1, y: map.spawn.y, facing: "left" });
});

test("벽·가구·지도 가장자리는 지나가지 못한다", () => {
  const map = createRoomMap(4);
  const blocked: Array<[string, Hero]> = [
    ["앞쪽 벽(문)", { ...SPAWN, facing: "down" }],
    ["안쪽 벽", { x: 3, y: 3, facing: "up" }],
    ["왼쪽 끝", { x: 0, y: 6, facing: "left" }],
    ["오른쪽 끝", { x: COLUMNS - 1, y: 6, facing: "right" }],
    ["트리", { x: 14, y: 3, facing: "right" }],
    ["선물", { x: 16, y: 6, facing: "up" }],
    ["소파", { x: 4, y: 9, facing: "down" }],
    ["소파 옆에서", { x: 7, y: 10, facing: "left" }],
    ["화분", { x: 1, y: 3, facing: "left" }],
    ["안락의자", { x: 1, y: 7, facing: "down" }],
    ["장작 바구니", { x: 15, y: 11, facing: "right" }],
  ];
  for (const [name, hero] of blocked) assert.deepEqual(step(hero, hero.facing, map), hero, name);
  const onRug: Hero = { x: 8, y: 6, facing: "down" };
  assert.deepEqual(step(onRug, "down", map), { x: 8, y: 7, facing: "down" }, "깔개는 밟는다");
});

test("맵이 화면보다 크다", () => {
  assert.deepEqual(MAP_SIZE, { width: 288, height: 224 });
  assert.deepEqual(VIEW, { width: 160, height: 144 });
  assert.ok(MAP_SIZE.width > VIEW.width && MAP_SIZE.height > VIEW.height);
});

test("1~6명 모두, 출발점에서 걸어가 모든 물건과 걸린 양말마다 마주 볼 수 있다", () => {
  for (const count of STOCKING_COUNTS) {
    const map = createRoomMap(count);
    const targets: Target[] = [
      ...(["window", "photo", "tree", "fireplace", "gifts"] as const).map(object),
      ...Array.from({ length: count }, (_, slot): Target => ({ kind: "stocking", slot })),
    ];
    for (const target of targets) assert.deepEqual(facingTarget(reach(map, target), map), target, `${count}명 ${JSON.stringify(target)}`);
    for (const spot of map.spots) assert.deepEqual(facingTarget(reachSpot(map, spot), map), spot.target, `${count}명 ${JSON.stringify(spot)}`);
  }
});

test("양말은 선반 왼쪽부터 한 칸에 하나씩 걸리고, 빈 양말 칸 앞에는 살펴볼 것이 없다", () => {
  for (const count of [0, ...STOCKING_COUNTS]) {
    const map = createRoomMap(count);
    const stockings = map.spots.filter((s) => s.target.kind === "stocking");
    assert.deepEqual(stockings.map((s) => [s.x, s.y]), STOCKING_COLUMNS.slice(0, count).map((x) => [x, 3]), `${count}명`);
    for (const x of STOCKING_COLUMNS.slice(count)) assert.equal(facingTarget({ x, y: 3, facing: "up" }, map), null, `${count}명 빈 ${x}열`);
  }
  assert.deepEqual(STOCKING_COLUMNS, [6, 7, 8, 11, 12, 13]);
  const map = createRoomMap(6);
  assert.deepEqual(facingTarget({ x: 9, y: 3, facing: "up" }, map), object("fireplace"), "화구 앞은 벽난로");
  assert.deepEqual(facingTarget({ x: 10, y: 3, facing: "up" }, map), object("fireplace"));
});

test("살펴보는 자리는 걸을 수 있는 칸이고, 바라보는 칸은 막혀 있다", () => {
  for (const count of STOCKING_COUNTS) {
    const map = createRoomMap(count);
    for (const spot of map.spots) {
      assert.ok(isWalkable(map, spot.x, spot.y), `${count}명 ${JSON.stringify(spot)}`);
      const ahead = step({ ...spot }, spot.facing, map);
      assert.deepEqual([ahead.x, ahead.y], [spot.x, spot.y], `${count}명 ${JSON.stringify(spot)} 앞이 열려 있다`);
    }
  }
});

test("물건 앞이 아니거나 다른 쪽을 보면 살펴볼 것이 없다", () => {
  const map = createRoomMap(4);
  assert.equal(facingTarget(map.spawn, map), null);
  const tree = reach(map, object("tree"));
  assert.equal(facingTarget(step(tree, "down", map), map), null);
  assert.equal(facingTarget({ x: 3, y: 3, facing: "up" }, map), null, "창문과 액자 사이 벽");
});

test("카메라는 캐릭터를 따라가고 지도 가장자리에서 멈춘다", () => {
  const right = MAP_SIZE.width - VIEW.width;
  const bottom = MAP_SIZE.height - VIEW.height;
  assert.deepEqual(camera(SPAWN), { x: SPAWN.x * TILE + 8 - 80, y: bottom }, "출발점은 아래 끝");
  assert.deepEqual(camera({ x: 0, y: 3, facing: "up" }), { x: 0, y: 0 }, "왼쪽 위 끝");
  assert.deepEqual(camera({ x: COLUMNS - 1, y: 6, facing: "up" }), { x: right, y: 6 * TILE + 8 - 72 }, "오른쪽 끝, 세로는 가운데");
  assert.deepEqual(camera({ x: 9, y: ROWS - 2, facing: "up" }), { x: 9 * TILE + 8 - 80, y: bottom });
});

test("살펴보는 자리에 서면 그 물건 전체가 화면 안에 있다", () => {
  const map = createRoomMap(6);
  const boxes = {
    window: FIXTURES.window,
    photo: FIXTURES.photo,
    fireplace: FIXTURES.firebox,
    tree: FIXTURES.tree,
    gifts: FIXTURES.gifts,
  } as const;
  for (const spot of map.spots) {
    const view = camera(spot);
    const box = spot.target.kind === "stocking" ? { x: spot.x, y: 0, width: 1, height: 3 } : boxes[spot.target.object];
    const inside = box.x * TILE >= view.x && (box.x + box.width) * TILE <= view.x + VIEW.width
      && box.y * TILE >= view.y && (box.y + box.height) * TILE <= view.y + VIEW.height;
    assert.ok(inside, `${JSON.stringify(spot)} ${JSON.stringify(view)}`);
  }
});
