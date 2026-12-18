// 거실 게임 화면(#111)의 지도 둘(거실과 현관 밖 앞마당, #118). 화면(React)과 떨어진 순수 모델이다.
// 위에서 비스듬히 내려다본 곳을 16픽셀 칸으로 나눈다. 두 지도 모두 맨 위 세 줄은 벽이고 맨 아래 줄은 막혀 있다.
// 거실은 맨 위 세 줄이 안쪽 벽이고(창문·액자·벽난로가 걸린다), 맨 아래 줄은 앞쪽 벽이며, 그 바로 안쪽 매트(mat)가 출발점이고
// 매트에서 앞쪽 벽을 보면 나가는 곳(마당으로 나간다)이다. 마당은 맨 위 세 줄이 집 바깥벽과 현관문, 맨 아래 줄이 울타리와 대문이다.
// 물건 자리(Layout.fixtures)에서 막힌 칸과 살펴보는 자리를 모두 끌어낸다. 걷기·살펴보기·길 찾기·카메라는 지도(GameMap)를 받아 두 지도에 같게 동작한다.

export const TILE = 16;
export const COLUMNS = 18;
export const ROWS = 14;
// 화면에 보이는 칸 수(10×9칸, 160×144픽셀).
export const VIEW = { width: 10 * TILE, height: 9 * TILE } as const;
export const WALL_ROWS = 3;

export type Direction = "up" | "down" | "left" | "right";
// 살펴볼 수 있는 물건. 가구는 대화창에 한두 문장만 보여 준다.
export type RoomObject =
  | "window" | "photo" | "tree" | "fireplace" | "gifts"
  | "plant" | "wardrobe" | "armchair" | "sofa" | "sideTable" | "logs" | "exit";
// 마당에서 살펴볼 수 있는 것. 현관문은 거실로 들어가고, 대문은 방을 나갈지 묻는다.
export type YardObject = "door" | "gate" | "snowman" | "mailbox" | "lamp" | "woodpile";
export type MapObject = RoomObject | YardObject;
export type Target = { kind: "object"; object: MapObject } | { kind: "stocking"; slot: number };
export type Hero = { x: number; y: number; facing: Direction };
// 칸 단위 사각형.
export type Rect = { x: number; y: number; width: number; height: number };

// 서서 바라보면 그 물건을 살펴볼 수 있는 칸.
export type Spot = { x: number; y: number; facing: Direction; target: Target };

export type Fixture =
  | "window" | "photo" | "fireplace" | "firebox" | "tree" | "gifts"
  | "plant" | "wardrobe" | "armchair" | "sofa" | "sideTable" | "logs" | "rug" | "mat" | "threshold";

// 벽에 걸린 것(창문·액자·벽난로)은 벽 줄 안에 있고, 나머지는 바닥에 놓인다. 깔개(rug)와 현관 매트(mat)는 밟을 수 있다.
// 문턱(threshold)은 매트 뒤 앞쪽 벽 칸이고, 매트에서 그쪽을 보면 밖으로 나간다.
// 선물(gifts)은 트리와 한 줄을 띄운 리본 깔개이고, 남긴 상자가 그 위에 쌓인다.
export const FIXTURES: Readonly<Record<Fixture, Rect>> = {
  window: { x: 1, y: 0, width: 2, height: 3 },
  photo: { x: 4, y: 0, width: 2, height: 3 },
  fireplace: { x: 6, y: 0, width: 8, height: 3 },
  firebox: { x: 9, y: 0, width: 2, height: 3 },
  tree: { x: 15, y: 0, width: 3, height: 5 },
  gifts: { x: 15, y: 8, width: 3, height: 1 },
  plant: { x: 0, y: 3, width: 1, height: 1 },
  // 옷장은 왼쪽 벽에 붙어 화분과 안락의자 사이에 선다(2×2칸). 위 줄(4)과 아래 줄(7)이 비어 있어 화분 아래 자리와
  // 안락의자 위 자리, 그리고 그리로 가는 길을 막지 않는다. 오른쪽(2열)에서 살펴본다.
  wardrobe: { x: 0, y: 5, width: 2, height: 2 },
  armchair: { x: 0, y: 8, width: 2, height: 1 },
  sofa: { x: 3, y: 10, width: 4, height: 1 },
  sideTable: { x: 0, y: 11, width: 1, height: 1 },
  logs: { x: 16, y: 11, width: 2, height: 1 },
  rug: { x: 5, y: 6, width: 8, height: 3 },
  mat: { x: 8, y: 12, width: 2, height: 1 },
  threshold: { x: 8, y: 13, width: 2, height: 1 },
};

const FLOOR_OBSTACLES: readonly Fixture[] = ["tree", "gifts", "plant", "wardrobe", "armchair", "sofa", "sideTable", "logs"];

// 벽난로 선반에 양말을 거는 열. 왼쪽 세 칸, 화구 두 칸을 건너 오른쪽 세 칸이고 왼쪽부터 채운다.
export const STOCKING_COLUMNS = [6, 7, 8, 11, 12, 13] as const;
export const SPAWN: Hero = { x: FIXTURES.mat.x, y: FIXTURES.mat.y, facing: "up" };
// 거실 지도 크기(픽셀). 거실 그림(room-art)이 이 크기로 그려진다.
export const MAP_SIZE = { width: COLUMNS * TILE, height: ROWS * TILE } as const;

export type GameMap = {
  // '#'은 못 가는 칸, '.'은 걸을 수 있는 칸.
  rows: readonly string[];
  spawn: Hero;
  spots: readonly Spot[];
  // 지도 전체 크기(픽셀).
  size: { width: number; height: number };
};

function covers(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
}

// 물건마다 다가가 바라볼 수 있는 쪽. 그 쪽에 닿은 칸 가운데 걸을 수 있는 칸이 살펴보는 자리가 된다.
type Side = "below" | "above" | "left" | "right";
type Layout<F extends string> = {
  columns: number;
  rows: number;
  fixtures: Readonly<Record<F, Rect>>;
  // 바닥에 놓여 지나갈 수 없는 것. 위 세 줄(벽)과 맨 아래 줄은 늘 막혀 있다.
  obstacles: readonly F[];
  approaches: ReadonlyArray<readonly [MapObject, F, readonly Side[]]>;
  spawn: Hero;
};

const columnsOf = (rect: Rect) => Array.from({ length: rect.width }, (_, dx) => rect.x + dx);
const rowsOf = (rect: Rect) => Array.from({ length: rect.height }, (_, dy) => rect.y + dy);

function sideSpots(rect: Rect, side: Side, target: Target): Spot[] {
  switch (side) {
    case "below": return columnsOf(rect).map((x) => ({ x, y: rect.y + rect.height, facing: "up", target }));
    case "above": return columnsOf(rect).map((x) => ({ x, y: rect.y - 1, facing: "down", target }));
    case "left": return rowsOf(rect).map((y) => ({ x: rect.x - 1, y, facing: "right", target }));
    case "right": return rowsOf(rect).map((y) => ({ x: rect.x + rect.width, y, facing: "left", target }));
  }
}

function buildMap<F extends string>(layout: Layout<F>): GameMap {
  const rows = Array.from({ length: layout.rows }, (_, y) =>
    Array.from({ length: layout.columns }, (_, x) => {
      const wall = y < WALL_ROWS || y === layout.rows - 1;
      return wall || layout.obstacles.some((name) => covers(layout.fixtures[name], x, y)) ? "#" : ".";
    }).join(""),
  );
  const spots = layout.approaches.flatMap(([object, fixture, sides]) =>
    sides.flatMap((side) => sideSpots(layout.fixtures[fixture], side, { kind: "object", object })),
  ).filter(({ x, y }) => rows[y]?.[x] === ".");
  return { rows, spawn: layout.spawn, spots, size: { width: layout.columns * TILE, height: layout.rows * TILE } };
}

// 벽난로는 화구(firebox) 앞만 벽난로이고, 선반 아래 나머지 칸은 양말 자리다. 깔개와 매트는 밟고 지나가므로 바라볼 수 없다.
const ROOM = buildMap<Fixture>({
  columns: COLUMNS,
  rows: ROWS,
  fixtures: FIXTURES,
  obstacles: FLOOR_OBSTACLES,
  spawn: SPAWN,
  approaches: [
    ["window", "window", ["below"]],
    ["photo", "photo", ["below"]],
    ["fireplace", "firebox", ["below"]],
    ["tree", "tree", ["left", "below"]],
    ["gifts", "gifts", ["left", "above", "below"]],
    ["plant", "plant", ["right", "below"]],
    ["wardrobe", "wardrobe", ["right"]],
    ["armchair", "armchair", ["above", "below", "right"]],
    ["sofa", "sofa", ["above", "below", "left", "right"]],
    ["sideTable", "sideTable", ["above", "below", "right"]],
    ["logs", "logs", ["left", "below"]],
    ["exit", "threshold", ["above"]],
  ],
});

// stockingCount: 벽난로 선반에 걸린 양말 수(0~6). 빈 양말 열 앞에서는 살펴볼 것이 없다.
export function createRoomMap(stockingCount: number): GameMap {
  const stockings = STOCKING_COLUMNS.slice(0, stockingCount)
    .map((x, slot): Spot => ({ x, y: WALL_ROWS, facing: "up", target: { kind: "stocking", slot } }));
  return { ...ROOM, spots: [...ROOM.spots, ...stockings] };
}

// 앞마당(#118): 16×16칸. 위 세 줄은 집 바깥벽이고 가운데 현관문(door)이 거실 매트와 이어진다. 양옆 끝 열은 울타리,
// 맨 아래 줄은 울타리이고 가운데 대문(gate)이 방을 나가는 곳이다. 그 사이 눈 덮인 마당에 장작더미·눈사람·가로등·우체통이 있다.
export type YardFixture = "door" | "gate" | "fenceLeft" | "fenceRight" | "woodpile" | "snowman" | "lamp" | "mailbox";
export const YARD_COLUMNS = 16;
export const YARD_ROWS = 16;
export const YARD_FIXTURES: Readonly<Record<YardFixture, Rect>> = {
  door: { x: 7, y: 0, width: 2, height: 3 },
  gate: { x: 7, y: 15, width: 2, height: 1 },
  fenceLeft: { x: 0, y: 3, width: 1, height: 12 },
  fenceRight: { x: 15, y: 3, width: 1, height: 12 },
  // 장작더미는 바깥벽과 오른쪽 울타리 모퉁이에 붙어 있어 아래·왼쪽에서만 다가간다.
  woodpile: { x: 13, y: 3, width: 2, height: 1 },
  snowman: { x: 3, y: 7, width: 1, height: 1 },
  // 가로등과 우체통은 대문으로 가는 길 양옆에 선다.
  lamp: { x: 5, y: 12, width: 1, height: 1 },
  mailbox: { x: 10, y: 12, width: 1, height: 1 },
};
// 마당에 나오면 현관문 바로 앞에서 마당 쪽(아래)을 보고 선다.
export const YARD_SPAWN: Hero = { x: YARD_FIXTURES.door.x, y: WALL_ROWS, facing: "down" };
const ALL_SIDES: readonly Side[] = ["above", "below", "left", "right"];
export const YARD: GameMap = buildMap<YardFixture>({
  columns: YARD_COLUMNS,
  rows: YARD_ROWS,
  fixtures: YARD_FIXTURES,
  obstacles: ["fenceLeft", "fenceRight", "woodpile", "snowman", "lamp", "mailbox"],
  spawn: YARD_SPAWN,
  approaches: [
    ["door", "door", ["below"]],
    ["woodpile", "woodpile", ["below", "left"]],
    ["snowman", "snowman", ALL_SIDES],
    ["lamp", "lamp", ALL_SIDES],
    ["mailbox", "mailbox", ALL_SIDES],
    ["gate", "gate", ["above"]],
  ],
});

const MOVES: Record<Direction, readonly [number, number]> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

export function isWalkable(map: GameMap, x: number, y: number): boolean {
  return map.rows[y]?.[x] === ".";
}

// 다른 쪽을 보고 있으면 먼저 돌아서고, 이미 그쪽을 보고 있으면 한 칸 걷는다. 막힌 칸이면 그대로다.
export function step(hero: Hero, direction: Direction, map: GameMap): Hero {
  if (hero.facing !== direction) return { ...hero, facing: direction };
  const [dx, dy] = MOVES[direction];
  const x = hero.x + dx;
  const y = hero.y + dy;
  return isWalkable(map, x, y) ? { x, y, facing: direction } : hero;
}

export function facingTarget(hero: Hero, map: GameMap): Target | null {
  return map.spots.find((spot) => spot.x === hero.x && spot.y === hero.y && spot.facing === hero.facing)?.target ?? null;
}

export const sameTarget = (a: Target, b: Target) =>
  a.kind === "stocking" ? b.kind === "stocking" && a.slot === b.slot : b.kind === "object" && a.object === b.object;

// 지금 자리에서 그 물건을 살펴보는 가장 가까운 자리까지 갈 때 패드를 누르는 순서(돌아서기도 한 번으로 센다).
// 누를 때마다 step을 부르면 그 자리에서 물건을 바라보고 멈춘다. 지도에 그 물건의 자리가 없거나 닿을 수 없으면 null.
export function pathTo(map: GameMap, from: Hero, target: Target): Direction[] | null {
  const goals = map.spots.filter((spot) => sameTarget(spot.target, target));
  const columns = map.size.width / TILE;
  const key = (x: number, y: number) => y * columns + x;
  const previous = new Map<number, { from: number; direction: Direction } | null>([[key(from.x, from.y), null]]);
  const queue: Array<readonly [number, number]> = [[from.x, from.y]];
  for (const [x, y] of queue) {
    const goal = goals.find((spot) => spot.x === x && spot.y === y);
    if (goal) {
      const moves: Direction[] = [];
      for (let at = previous.get(key(x, y)); at; at = previous.get(at.from)) moves.unshift(at.direction);
      const presses: Direction[] = [];
      let facing = from.facing;
      for (const direction of moves) {
        if (facing !== direction) presses.push(direction);
        presses.push(direction);
        facing = direction;
      }
      if (facing !== goal.facing) presses.push(goal.facing);
      return presses;
    }
    for (const [direction, [dx, dy]] of Object.entries(MOVES) as Array<[Direction, readonly [number, number]]>) {
      const next = key(x + dx, y + dy);
      if (!isWalkable(map, x + dx, y + dy) || previous.has(next)) continue;
      previous.set(next, { from: key(x, y), direction });
      queue.push([x + dx, y + dy]);
    }
  }
  return null;
}

// 겹치는 순서(z): 키가 있는 바닥 물건은 차지한 맨 아래 줄로, 캐릭터는 서 있는 줄로 정한다. 같은 줄이면 캐릭터가 앞이다.
export const fixtureDepth = (rect: Rect) => 2 * (rect.y + rect.height - 1);
export const heroDepth = (hero: Hero) => 2 * hero.y + 1;

// 화면(VIEW)의 왼쪽 위가 지도에서 놓이는 자리(픽셀). 캐릭터를 가운데 두되 지도 가장자리에서 멈춘다.
export function camera(hero: Hero, map: GameMap): { x: number; y: number } {
  const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value));
  return {
    x: clamp(hero.x * TILE + TILE / 2 - VIEW.width / 2, map.size.width - VIEW.width),
    y: clamp(hero.y * TILE + TILE / 2 - VIEW.height / 2, map.size.height - VIEW.height),
  };
}
