import assert from "node:assert/strict";
import { test } from "node:test";
import {
  camera, COLUMNS, createRoomMap, facingTarget, pathTo, FIXTURES, fixtureDepth, heroDepth, isWalkable, MAP_SIZE, ROWS, SPAWN, step, STOCKING_COLUMNS, TILE, VIEW, WALL_ROWS,
  YARD, YARD_FIXTURES, YARD_SPAWN,
  type Direction, type GameMap, type Hero, type Rect, type Target, type YardFixture,
} from "../src/features/living-room/game/room-map.ts";

const DIRECTIONS: readonly Direction[] = ["up", "down", "left", "right"];
const STOCKING_COUNTS = [1, 2, 3, 4, 5, 6] as const;

// 출발점에서 목적지 칸까지 걸을 방향 목록(너비 우선 탐색). 길이 없으면 null.
function route(map: GameMap, from: Hero, to: { x: number; y: number }): Direction[] | null {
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
function walk(map: GameMap, hero: Hero, directions: readonly Direction[]): Hero {
  for (const direction of directions) {
    if (hero.facing !== direction) hero = step(hero, direction, map);
    hero = step(hero, direction, map);
  }
  return hero;
}

function reachSpot(map: GameMap, spot: { x: number; y: number; facing: Direction }): Hero {
  const path = route(map, map.spawn, spot);
  assert.ok(path, `cannot reach ${JSON.stringify(spot)}`);
  const arrived = walk(map, map.spawn, path);
  assert.deepEqual([arrived.x, arrived.y], [spot.x, spot.y]);
  return arrived.facing === spot.facing ? arrived : step(arrived, spot.facing, map);
}

function reach(map: GameMap, target: Target): Hero {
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
    "##................",
    "##................",
    "..................",
    "##.............###",
    "..................",
    "...####...........",
    "#...............##",
    "..................",
    "##################",
  ]);
  assert.deepEqual(createRoomMap(1).rows, createRoomMap(6).rows, "양말 수와 상관없이 같은 방");
  assert.deepEqual(SPAWN, { x: 8, y: 12, facing: "up" }, "출발점은 앞쪽 벽 바로 안 현관 매트 위");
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
    ["앞쪽 벽", { ...SPAWN, facing: "down" }],
    ["안쪽 벽", { x: 3, y: 3, facing: "up" }],
    ["왼쪽 끝", { x: 0, y: 9, facing: "left" }],
    ["오른쪽 끝", { x: COLUMNS - 1, y: 6, facing: "right" }],
    ["트리", { x: 14, y: 3, facing: "right" }],
    ["선물 깔개", { x: 16, y: 9, facing: "up" }],
    ["트리 아래", { x: 16, y: 5, facing: "up" }],
    ["소파", { x: 4, y: 9, facing: "down" }],
    ["소파 옆에서", { x: 7, y: 10, facing: "left" }],
    ["화분", { x: 1, y: 3, facing: "left" }],
    ["옷장", { x: 2, y: 5, facing: "left" }],
    ["옷장 위에서", { x: 1, y: 4, facing: "down" }],
    ["옷장 아래에서", { x: 1, y: 7, facing: "up" }],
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

const OBJECTS = [
  "window", "photo", "tree", "fireplace", "gifts", "plant", "wardrobe", "armchair", "sofa", "sideTable", "logs", "exit",
] as const satisfies readonly Extract<Target, { kind: "object" }>["object"][];

test("1~6명 모두, 출발점에서 걸어가 모든 물건·가구와 걸린 양말마다 마주 볼 수 있다", () => {
  for (const count of STOCKING_COUNTS) {
    const map = createRoomMap(count);
    const targets: Target[] = [
      ...OBJECTS.map(object),
      ...Array.from({ length: count }, (_, slot): Target => ({ kind: "stocking", slot })),
    ];
    for (const target of targets) assert.deepEqual(facingTarget(reach(map, target), map), target, `${count}명 ${JSON.stringify(target)}`);
    for (const spot of map.spots) assert.deepEqual(facingTarget(reachSpot(map, spot), map), spot.target, `${count}명 ${JSON.stringify(spot)}`);
  }
});

test("가구는 다가갈 수 있는 쪽 어디서든 마주 보면 살펴볼 수 있다", () => {
  const map = createRoomMap(2);
  const cases: Array<[Hero, Target]> = [
    [{ x: 1, y: 3, facing: "left" }, object("plant")],
    [{ x: 0, y: 4, facing: "up" }, object("plant")],
    [{ x: 2, y: 5, facing: "left" }, object("wardrobe")],
    [{ x: 2, y: 6, facing: "left" }, object("wardrobe")],
    [{ x: 1, y: 7, facing: "down" }, object("armchair")],
    [{ x: 0, y: 9, facing: "up" }, object("armchair")],
    [{ x: 2, y: 8, facing: "left" }, object("armchair")],
    [{ x: 4, y: 9, facing: "down" }, object("sofa")],
    [{ x: 5, y: 11, facing: "up" }, object("sofa")],
    [{ x: 2, y: 10, facing: "right" }, object("sofa")],
    [{ x: 7, y: 10, facing: "left" }, object("sofa")],
    [{ x: 0, y: 10, facing: "down" }, object("sideTable")],
    [{ x: 1, y: 11, facing: "left" }, object("sideTable")],
    [{ x: 0, y: 12, facing: "up" }, object("sideTable")],
    [{ x: 15, y: 11, facing: "right" }, object("logs")],
    [{ x: 17, y: 12, facing: "up" }, object("logs")],
  ];
  for (const [hero, target] of cases) assert.deepEqual(facingTarget(hero, map), target, JSON.stringify(hero));
  assert.equal(facingTarget({ x: 8, y: 7, facing: "down" }, map), null, "깔개 위에서는 살펴볼 것이 없다");
});

test("옷장(2×2칸)은 화분과 안락의자의 살펴보는 자리와 그 사이 길을 막지 않고, 오른쪽 두 칸에서만 왼쪽을 보면 옷장이다", () => {
  const map = createRoomMap(6);
  const wardrobe = map.spots.filter((s) => JSON.stringify(s.target) === JSON.stringify(object("wardrobe")));
  assert.deepEqual(wardrobe.map(({ x, y, facing }) => [x, y, facing]), [[2, 5, "left"], [2, 6, "left"]]);
  assert.deepEqual(facingTarget({ x: 0, y: 4, facing: "up" }, map), object("plant"), "화분 아래 자리는 그대로");
  assert.deepEqual(facingTarget({ x: 1, y: 3, facing: "left" }, map), object("plant"), "화분 오른쪽 자리는 그대로");
  for (const x of [0, 1]) {
    assert.deepEqual(facingTarget({ x, y: 7, facing: "down" }, map), object("armchair"), "안락의자 위 자리는 그대로");
    assert.equal(facingTarget({ x, y: 4, facing: "down" }, map), null, "옷장은 옆에서만 연다");
    assert.equal(facingTarget({ x, y: 7, facing: "up" }, map), null);
  }
  // 화분 아래 자리와 안락의자 위 자리 사이는 옷장 오른쪽(2열)으로 돌아간다.
  assert.ok(route(map, { x: 0, y: 4, facing: "down" }, { x: 0, y: 7 }), "옷장을 돌아 화분 아래에서 안락의자 위로 간다");
});

test("트리와 선물은 따로 떨어져 있고, 서는 자리가 겹치거나 맞닿지 않는다", () => {
  const map = createRoomMap(6);
  const spotsOf = (name: "tree" | "gifts") => map.spots.filter((s) => JSON.stringify(s.target) === JSON.stringify(object(name)));
  const tree = spotsOf("tree");
  const gifts = spotsOf("gifts");
  assert.deepEqual(tree.map(({ x, y, facing }) => [x, y, facing]), [
    [14, 3, "right"], [14, 4, "right"], [15, 5, "up"], [16, 5, "up"], [17, 5, "up"],
  ]);
  assert.deepEqual(gifts.map(({ x, y, facing }) => [x, y, facing]), [
    [14, 8, "right"], [15, 7, "down"], [16, 7, "down"], [17, 7, "down"], [15, 9, "up"], [16, 9, "up"], [17, 9, "up"],
  ]);
  for (const t of tree) {
    for (const g of gifts) assert.ok(Math.max(Math.abs(t.x - g.x), Math.abs(t.y - g.y)) >= 2, `${JSON.stringify(t)} ${JSON.stringify(g)}`);
  }
  // 상자가 그려지는 깔개 칸에 위·아래·왼쪽 어디서 다가가도 선물이다.
  for (const x of [15, 16, 17]) {
    assert.deepEqual(facingTarget({ x, y: 7, facing: "down" }, map), object("gifts"));
    assert.deepEqual(facingTarget({ x, y: 9, facing: "up" }, map), object("gifts"));
  }
});

test("한 칸에서 한 방향은 물건 하나만 가리킨다", () => {
  for (const count of [0, ...STOCKING_COUNTS]) {
    const keys = createRoomMap(count).spots.map(({ x, y, facing }) => `${x},${y},${facing}`);
    assert.equal(new Set(keys).size, keys.length, `${count}명`);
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

test("나가는 곳은 현관 매트 두 칸에서 앞쪽 벽을 볼 때뿐이다", () => {
  for (const count of [0, ...STOCKING_COUNTS]) {
    const map = createRoomMap(count);
    const exits = map.spots.filter((s) => JSON.stringify(s.target) === JSON.stringify(object("exit")));
    assert.deepEqual(exits.map(({ x, y, facing }) => [x, y, facing]), [[8, 12, "down"], [9, 12, "down"]], `${count}명`);
    assert.equal(facingTarget(map.spawn, map), null, `${count}명 출발점에서 위를 보면 없다`);
    assert.deepEqual(facingTarget(step(map.spawn, "down", map), map), object("exit"), `${count}명 출발점에서 돌아서면 나가는 곳`);
  }
  const map = createRoomMap(2);
  assert.equal(facingTarget({ x: 7, y: 12, facing: "down" }, map), null, "매트 옆 앞쪽 벽");
  assert.equal(facingTarget({ x: 10, y: 12, facing: "down" }, map), null, "매트 옆 앞쪽 벽");
});

test("카메라는 캐릭터를 따라가고 지도 가장자리에서 멈춘다", () => {
  const map = createRoomMap(2);
  const right = MAP_SIZE.width - VIEW.width;
  const bottom = MAP_SIZE.height - VIEW.height;
  assert.deepEqual(map.size, MAP_SIZE);
  assert.deepEqual(camera(SPAWN, map), { x: SPAWN.x * TILE + 8 - 80, y: bottom }, "출발점은 아래 끝");
  assert.deepEqual(camera({ x: 0, y: 3, facing: "up" }, map), { x: 0, y: 0 }, "왼쪽 위 끝");
  assert.deepEqual(camera({ x: COLUMNS - 1, y: 6, facing: "up" }, map), { x: right, y: 6 * TILE + 8 - 72 }, "오른쪽 끝, 세로는 가운데");
  assert.deepEqual(camera({ x: 9, y: ROWS - 2, facing: "up" }, map), { x: 9 * TILE + 8 - 80, y: bottom });
});

// 벽 줄과 바닥에 걸친 트리는 바닥에 놓인 아래쪽(밑동과 치마)이 화면 안에 있으면 된다. 아래에서 올려다보면 별은 위로 잘린다.
function onScreenPart(rect: Rect): Rect {
  if (rect.y >= WALL_ROWS || rect.y + rect.height <= WALL_ROWS) return rect;
  return { ...rect, y: WALL_ROWS, height: rect.y + rect.height - WALL_ROWS };
}

test("살펴보는 자리에 서면 그 물건이 화면 안에 있다", () => {
  const map = createRoomMap(6);
  const fixtureOf = { window: "window", photo: "photo", fireplace: "firebox", tree: "tree", gifts: "gifts", plant: "plant", wardrobe: "wardrobe", armchair: "armchair", sofa: "sofa", sideTable: "sideTable", logs: "logs", exit: "threshold" } as const;
  for (const spot of map.spots) {
    const view = camera(spot, map);
    const box = spot.target.kind === "stocking" ? { x: spot.x, y: 0, width: 1, height: 3 } : onScreenPart(FIXTURES[fixtureOf[spot.target.object as keyof typeof fixtureOf]]);
    const inside = box.x * TILE >= view.x && (box.x + box.width) * TILE <= view.x + VIEW.width
      && box.y * TILE >= view.y && (box.y + box.height) * TILE <= view.y + VIEW.height;
    assert.ok(inside, `${JSON.stringify(spot)} ${JSON.stringify(view)}`);
  }
});

test("캐릭터는 바닥 물건보다 아래 줄에 서면 앞에, 위 줄에 서면 뒤에, 옆에 서면 앞에 그려진다", () => {
  for (const name of ["tree", "gifts", "plant", "wardrobe", "armchair", "sofa", "sideTable", "logs"] as const) {
    const rect = FIXTURES[name];
    const bottom = rect.y + rect.height - 1;
    assert.ok(heroDepth({ x: rect.x, y: bottom + 1, facing: "up" }) > fixtureDepth(rect), `${name} 아래`);
    assert.ok(heroDepth({ x: rect.x, y: rect.y - 1, facing: "down" }) < fixtureDepth(rect), `${name} 위`);
    assert.ok(heroDepth({ x: rect.x - 1, y: bottom, facing: "right" }) > fixtureDepth(rect), `${name} 옆`);
  }
});

// pathTo가 준 순서대로 패드를 누른다. 누를 때마다 돌아서거나 걸을 수 있는 칸으로 한 칸 옮겨야 한다(막혀서 그대로인 누르기가 없다).
function follow(map: GameMap, from: Hero, presses: readonly Direction[]): { hero: Hero; moves: number } {
  let hero = from;
  let moves = 0;
  for (const direction of presses) {
    const next = step(hero, direction, map);
    assert.notDeepEqual(next, hero, `막힌 누르기 ${direction} at ${JSON.stringify(hero)}`);
    assert.ok(isWalkable(map, next.x, next.y));
    if (next.x !== hero.x || next.y !== hero.y) moves++;
    hero = next;
  }
  return { hero, moves };
}

test("바로가기: 1~6명 모두 출발점과 방 곳곳에서 걸린 모든 물건까지 가장 가까운 자리로 가서 그 물건을 바라본다", () => {
  const starts: Hero[] = [SPAWN, { x: 0, y: 12, facing: "left" }, { x: 17, y: 5, facing: "down" }, { x: 9, y: 3, facing: "up" }];
  for (const count of STOCKING_COUNTS) {
    const map = createRoomMap(count);
    const targets: Target[] = [
      ...OBJECTS.map(object),
      ...Array.from({ length: count }, (_, slot): Target => ({ kind: "stocking", slot })),
    ];
    for (const from of starts) {
      for (const target of targets) {
        const label = `${count}명 ${JSON.stringify(from)} → ${JSON.stringify(target)}`;
        const presses = pathTo(map, from, target);
        assert.ok(presses, label);
        const { hero, moves } = follow(map, from, presses);
        assert.deepEqual(facingTarget(hero, map), target, label);
        const shortest = Math.min(...map.spots
          .filter((spot) => JSON.stringify(spot.target) === JSON.stringify(target))
          .map((spot) => route(map, from, spot)?.length ?? Infinity));
        assert.equal(moves, shortest, `가장 가까운 자리: ${label}`);
      }
    }
  }
});

test("바로가기: 이미 그 물건을 보고 있으면 누를 것이 없고, 그 자리에서 다른 쪽을 보면 돌아서기만 한다", () => {
  const map = createRoomMap(2);
  assert.deepEqual(pathTo(map, SPAWN, object("exit")), ["down"]);
  assert.deepEqual(pathTo(map, { ...SPAWN, facing: "down" }, object("exit")), []);
});

test("바로가기: 선반에 없는 양말 칸에는 길이 없다", () => {
  const map = createRoomMap(2);
  assert.equal(pathTo(map, SPAWN, { kind: "stocking", slot: 2 }), null);
  assert.ok(pathTo(map, SPAWN, { kind: "stocking", slot: 1 }));
});

const YARD_OBJECTS = ["door", "woodpile", "snowman", "lamp", "mailbox", "gate"] as const satisfies readonly Extract<Target, { kind: "object" }>["object"][];

test("마당은 16×16칸이고, 위 세 줄은 집 바깥벽, 양옆 끝은 울타리, 맨 아래 줄은 울타리와 대문이다", () => {
  assert.deepEqual(YARD.rows, [
    "################",
    "################",
    "################",
    "#............###",
    "#..............#",
    "#..............#",
    "#..............#",
    "#..#...........#",
    "#..............#",
    "#..............#",
    "#..............#",
    "#..............#",
    "#....#....#....#",
    "#..............#",
    "#..............#",
    "################",
  ]);
  assert.deepEqual(YARD.size, { width: 256, height: 256 });
  assert.ok(YARD.size.width > VIEW.width && YARD.size.height > VIEW.height, "마당도 화면보다 크다");
  assert.deepEqual(YARD_SPAWN, { x: 7, y: 3, facing: "down" }, "나오면 현관문 바로 앞에서 마당 쪽을 본다");
  assert.equal(YARD.spawn, YARD_SPAWN);
  assert.equal(facingTarget(YARD_SPAWN, YARD), null, "나온 자리에서는 앞에 살펴볼 것이 없다");
});

test("마당: 나온 자리에서 걸어가 모든 물건을 마주 볼 수 있고, 살펴보는 자리마다 막힘이 없다", () => {
  for (const name of YARD_OBJECTS) assert.deepEqual(facingTarget(reach(YARD, object(name)), YARD), object(name), name);
  for (const spot of YARD.spots) {
    assert.ok(isWalkable(YARD, spot.x, spot.y), JSON.stringify(spot));
    const ahead = step({ ...spot }, spot.facing, YARD);
    assert.deepEqual([ahead.x, ahead.y], [spot.x, spot.y], `${JSON.stringify(spot)} 앞이 열려 있다`);
    assert.deepEqual(facingTarget(reachSpot(YARD, spot), YARD), spot.target, JSON.stringify(spot));
  }
  const keys = YARD.spots.map(({ x, y, facing }) => `${x},${y},${facing}`);
  assert.equal(new Set(keys).size, keys.length, "한 칸에서 한 방향은 물건 하나만");
});

test("마당: 현관문은 문 앞 두 칸에서 위를, 대문은 대문 앞 두 칸에서 아래를 볼 때뿐이다", () => {
  const at = (name: string) => YARD.spots.filter((s) => JSON.stringify(s.target) === JSON.stringify(object(name as never)))
    .map(({ x, y, facing }) => [x, y, facing]);
  assert.deepEqual(at("door"), [[7, 3, "up"], [8, 3, "up"]]);
  assert.deepEqual(at("gate"), [[7, 14, "down"], [8, 14, "down"]]);
  assert.deepEqual(facingTarget(step(YARD_SPAWN, "up", YARD), YARD), object("door"), "나온 자리에서 돌아서면 현관문");
  assert.equal(facingTarget({ x: 6, y: 3, facing: "up" }, YARD), null, "문 옆 바깥벽");
  assert.equal(facingTarget({ x: 9, y: 14, facing: "down" }, YARD), null, "대문 옆 울타리");
});

test("마당: 바깥벽·울타리·물건은 지나가지 못한다", () => {
  const blocked: Array<[string, Hero]> = [
    ["현관문", { ...YARD_SPAWN, facing: "up" }],
    ["왼쪽 울타리", { x: 1, y: 8, facing: "left" }],
    ["오른쪽 울타리", { x: 14, y: 8, facing: "right" }],
    ["대문", { x: 7, y: 14, facing: "down" }],
    ["장작더미", { x: 13, y: 4, facing: "up" }],
    ["눈사람", { x: 3, y: 6, facing: "down" }],
    ["가로등", { x: 4, y: 12, facing: "right" }],
    ["우체통", { x: 10, y: 11, facing: "down" }],
  ];
  for (const [name, hero] of blocked) assert.deepEqual(step(hero, hero.facing, YARD), hero, name);
});

test("마당: 바로가기는 마당 곳곳에서 모든 물건까지 가장 가까운 자리로 막힘 없이 간다", () => {
  const starts: Hero[] = [YARD_SPAWN, { x: 1, y: 14, facing: "left" }, { x: 14, y: 4, facing: "up" }, { x: 8, y: 14, facing: "down" }];
  for (const from of starts) {
    for (const name of YARD_OBJECTS) {
      const target = object(name);
      const label = `${JSON.stringify(from)} → ${name}`;
      const presses = pathTo(YARD, from, target);
      assert.ok(presses, label);
      const { hero, moves } = follow(YARD, from, presses);
      assert.deepEqual(facingTarget(hero, YARD), target, label);
      const shortest = Math.min(...YARD.spots
        .filter((spot) => JSON.stringify(spot.target) === JSON.stringify(target))
        .map((spot) => route(YARD, from, spot)?.length ?? Infinity));
      assert.equal(moves, shortest, `가장 가까운 자리: ${label}`);
    }
  }
  assert.equal(pathTo(YARD, YARD_SPAWN, object("tree")), null, "거실 물건은 마당에 없다");
  assert.equal(pathTo(createRoomMap(2), SPAWN, object("gate")), null, "마당 물건은 거실에 없다");
});

test("마당: 카메라는 네 모서리에서 지도 끝에 멈추고 가운데에서는 캐릭터를 따라간다", () => {
  const right = YARD.size.width - VIEW.width;
  const bottom = YARD.size.height - VIEW.height;
  assert.deepEqual(camera({ x: 1, y: 3, facing: "up" }, YARD), { x: 0, y: 0 });
  assert.deepEqual(camera({ x: 14, y: 4, facing: "up" }, YARD), { x: right, y: 0 });
  assert.deepEqual(camera({ x: 1, y: 14, facing: "up" }, YARD), { x: 0, y: bottom });
  assert.deepEqual(camera({ x: 14, y: 14, facing: "up" }, YARD), { x: right, y: bottom });
  assert.deepEqual(camera({ x: 8, y: 8, facing: "up" }, YARD), { x: 8 * TILE + 8 - 80, y: 8 * TILE + 8 - 72 });
  for (const hero of [{ x: 1, y: 3 }, { x: 14, y: 4 }, { x: 1, y: 14 }, { x: 14, y: 14 }, { x: 8, y: 8 }]) {
    assert.ok(isWalkable(YARD, hero.x, hero.y), `${JSON.stringify(hero)} 에 설 수 있다`);
  }
});

test("마당: 살펴보는 자리에 서면 그 물건이 화면 안에 있고, 캐릭터는 물건 아래 줄이면 앞, 위 줄이면 뒤에 그려진다", () => {
  for (const spot of YARD.spots) {
    const view = camera(spot, YARD);
    const box = YARD_FIXTURES[(spot.target as Extract<Target, { kind: "object" }>).object as YardFixture];
    const inside = box.x * TILE >= view.x && (box.x + box.width) * TILE <= view.x + VIEW.width
      && box.y * TILE >= view.y && (box.y + box.height) * TILE <= view.y + VIEW.height;
    assert.ok(inside, `${JSON.stringify(spot)} ${JSON.stringify(view)}`);
  }
  for (const name of ["woodpile", "snowman", "lamp", "mailbox"] as const) {
    const rect = YARD_FIXTURES[name];
    assert.ok(heroDepth({ x: rect.x, y: rect.y + rect.height, facing: "up" }) > fixtureDepth(rect), `${name} 아래`);
    assert.ok(heroDepth({ x: rect.x, y: rect.y - 1, facing: "down" }) < fixtureDepth(rect), `${name} 위`);
  }
});
