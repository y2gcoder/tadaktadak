import assert from "node:assert/strict";
import { test } from "node:test";
import {
  camera, COLUMNS, createRoomMap, ENTRANCE_MAT, facingTarget, FURNITURE, isWalkable, mapSize, step, VIEW,
  type Direction, type Hero, type RoomMap, type Target,
} from "../src/features/living-room/game/room-map.ts";

const DIRECTIONS: readonly Direction[] = ["up", "down", "left", "right"];
const MANTEL_COUNTS = [1, 2, 3, 4, 5, 6] as const;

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

function reach(map: RoomMap, target: Target): Hero {
  const spot = map.spots.find((s) => JSON.stringify(s.target) === JSON.stringify(target));
  assert.ok(spot, `no spot for ${JSON.stringify(target)}`);
  const path = route(map, map.spawn, spot);
  assert.ok(path, `cannot reach ${JSON.stringify(target)}`);
  const arrived = walk(map, map.spawn, path);
  assert.deepEqual([arrived.x, arrived.y], [spot.x, spot.y]);
  return arrived.facing === spot.facing ? arrived : step(arrived, spot.facing, map);
}

test("돌아서기가 먼저이고, 같은 쪽을 다시 누르면 한 칸 걷는다", () => {
  const map = createRoomMap(4);
  const turned = step(map.spawn, "left", map);
  assert.deepEqual(turned, { ...map.spawn, facing: "left" });
  assert.deepEqual(step(turned, "left", map), { x: map.spawn.x - 1, y: map.spawn.y, facing: "left" });
});

test("벽·가구·지도 가장자리는 지나가지 못한다", () => {
  const map = createRoomMap(4);
  const facingWall = step(map.spawn, "down", map);
  assert.deepEqual(step(facingWall, "down", map), facingWall, "현관 벽");
  const leftEdge: Hero = { x: 0, y: 17, facing: "left" };
  assert.deepEqual(step(leftEdge, "left", map), leftEdge, "왼쪽 끝");
  const rightEdge: Hero = { x: COLUMNS - 1, y: 17, facing: "right" };
  assert.deepEqual(step(rightEdge, "right", map), rightEdge, "오른쪽 끝");
  const belowHearth: Hero = { x: 4, y: 14, facing: "up" };
  assert.deepEqual(step(belowHearth, "up", map), belowHearth, "벽난로");
  const beforeGifts: Hero = { x: 9, y: 15, facing: "right" };
  assert.deepEqual(step(beforeGifts, "right", map), beforeGifts, "선물 더미");
  const [sofaX, sofaY] = FURNITURE.sofa;
  const aboveSofa: Hero = { x: sofaX, y: map.lowerRow + sofaY - 1, facing: "down" };
  assert.deepEqual(step(aboveSofa, "down", map), aboveSofa, "소파");
});

test("가구와 현관 매트 자리가 칸 표와 맞는다", () => {
  for (const count of [4, 6]) {
    const map = createRoomMap(count);
    for (const [name, [x, y, width, height]] of Object.entries(FURNITURE)) {
      for (let dy = 0; dy < height; dy++) {
        for (let dx = 0; dx < width; dx++) assert.equal(isWalkable(map, x + dx, map.lowerRow + y + dy), false, `${name} ${count}`);
      }
    }
    const [matX, matY, matWidth] = ENTRANCE_MAT;
    for (let dx = 0; dx < matWidth; dx++) assert.ok(isWalkable(map, matX + dx, map.lowerRow + matY));
    assert.ok(map.rows.every((row) => row.length === COLUMNS));
  }
});

test("맵이 화면보다 크고, 바닥은 그림 아래에서 시작한다", () => {
  for (const [count, sceneHeight, height] of [[4, 144, 240], [6, 186, 288]] as const) {
    const map = createRoomMap(count);
    assert.equal(map.sceneHeight, sceneHeight);
    assert.deepEqual(mapSize(map), { width: 128, height });
    assert.ok(map.lowerRow * 8 >= sceneHeight);
    assert.ok(128 > VIEW.width && height > VIEW.height);
  }
});

test("모든 물건과 선반의 양말마다 출발점에서 걸어가 마주 볼 수 있다", () => {
  for (const count of MANTEL_COUNTS) {
    const map = createRoomMap(count);
    const targets: Target[] = [
      ...(["window", "photo", "tree", "fireplace", "gifts"] as const).map((object): Target => ({ kind: "object", object })),
      ...Array.from({ length: count }, (_, slot): Target => ({ kind: "stocking", slot })),
    ];
    for (const target of targets) assert.deepEqual(facingTarget(reach(map, target), map), target, `${count}명 ${JSON.stringify(target)}`);
    const stockingSpots = map.spots.filter((s) => s.target.kind === "stocking");
    assert.equal(stockingSpots.length, count, `${count}명이면 양말 자리도 ${count}개`);
    assert.equal(new Set(stockingSpots.map((s) => s.x)).size, count, "양말마다 다른 열");
  }
});

test("살펴보는 자리는 걸을 수 있는 칸이고, 바라보는 칸은 막혀 있다", () => {
  for (const count of MANTEL_COUNTS) {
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
  const tree = reach(map, { kind: "object", object: "tree" });
  assert.equal(facingTarget(step(tree, "down", map), map), null);
});

test("카메라는 캐릭터를 따라가고 지도 가장자리에서 멈춘다", () => {
  for (const count of [4, 6]) {
    const map = createRoomMap(count);
    const { height } = mapSize(map);
    assert.deepEqual(camera(map.spawn, map), { x: 12, y: height - VIEW.height }, "출발점은 아래 끝");
    assert.deepEqual(camera({ x: 0, y: 2, facing: "up" }, map), { x: 0, y: 0 }, "왼쪽 위 끝");
    assert.deepEqual(camera({ x: COLUMNS - 1, y: 17, facing: "up" }, map), { x: 32, y: 17 * 8 + 4 - 56 }, "오른쪽 끝, 세로는 가운데");
    const window = reach(map, { kind: "object", object: "window" });
    assert.equal(camera(window, map).x, 0);
  }
});
