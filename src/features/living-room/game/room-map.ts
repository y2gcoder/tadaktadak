// 거실 게임 화면(#111)의 지도. 화면(React)과 떨어진 순수 모델이다.
// 위에서 비스듬히 내려다본 방을 16픽셀 칸으로 나눈다. 맨 위 세 줄은 안쪽 벽이고(창문·액자·벽난로가 걸린다),
// 맨 아래 줄은 문이 난 앞쪽 벽이다. 가구 자리(FIXTURES)에서 막힌 칸과 살펴보는 자리를 모두 끌어낸다.

export const TILE = 16;
export const COLUMNS = 18;
export const ROWS = 14;
// 화면에 보이는 칸 수(10×9칸, 160×144픽셀).
export const VIEW = { width: 10 * TILE, height: 9 * TILE } as const;
export const WALL_ROWS = 3;

export type Direction = "up" | "down" | "left" | "right";
export type RoomObject = "window" | "photo" | "tree" | "fireplace" | "gifts";
export type Target = { kind: "object"; object: RoomObject } | { kind: "stocking"; slot: number };
export type Hero = { x: number; y: number; facing: Direction };
// 칸 단위 사각형.
export type Rect = { x: number; y: number; width: number; height: number };

// 서서 바라보면 그 물건을 살펴볼 수 있는 칸.
export type Spot = { x: number; y: number; facing: Direction; target: Target };

export type Fixture =
  | "window" | "photo" | "fireplace" | "firebox" | "tree" | "gifts"
  | "plant" | "armchair" | "sofa" | "sideTable" | "logs" | "rug" | "door";

// 벽에 걸린 것(창문·액자·벽난로)은 벽 줄 안에 있고, 나머지는 바닥에 놓인다. 깔개(rug)와 문은 밟을 수 있다.
export const FIXTURES: Readonly<Record<Fixture, Rect>> = {
  window: { x: 1, y: 0, width: 2, height: 3 },
  photo: { x: 4, y: 0, width: 2, height: 3 },
  fireplace: { x: 6, y: 0, width: 8, height: 3 },
  firebox: { x: 9, y: 0, width: 2, height: 3 },
  tree: { x: 15, y: 0, width: 3, height: 5 },
  gifts: { x: 15, y: 5, width: 3, height: 1 },
  plant: { x: 0, y: 3, width: 1, height: 1 },
  armchair: { x: 0, y: 8, width: 2, height: 1 },
  sofa: { x: 3, y: 10, width: 4, height: 1 },
  sideTable: { x: 0, y: 11, width: 1, height: 1 },
  logs: { x: 16, y: 11, width: 2, height: 1 },
  rug: { x: 5, y: 6, width: 8, height: 3 },
  door: { x: 8, y: 13, width: 2, height: 1 },
};

const FLOOR_OBSTACLES: readonly Fixture[] = ["tree", "gifts", "plant", "armchair", "sofa", "sideTable", "logs"];

// 벽난로 선반에 양말을 거는 열. 왼쪽 세 칸, 화구 두 칸을 건너 오른쪽 세 칸이고 왼쪽부터 채운다.
export const STOCKING_COLUMNS = [6, 7, 8, 11, 12, 13] as const;
export const SPAWN: Hero = { x: FIXTURES.door.x, y: ROWS - 2, facing: "up" };

export type RoomMap = {
  // '#'은 못 가는 칸, '.'은 걸을 수 있는 칸.
  rows: readonly string[];
  spawn: Hero;
  spots: readonly Spot[];
};

function covers(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
}

const COLLISION_ROWS: readonly string[] = Array.from({ length: ROWS }, (_, y) =>
  Array.from({ length: COLUMNS }, (_, x) => {
    const wall = y < WALL_ROWS || y === ROWS - 1;
    return wall || FLOOR_OBSTACLES.some((name) => covers(FIXTURES[name], x, y)) ? "#" : ".";
  }).join(""),
);

const columnsOf = (rect: Rect) => Array.from({ length: rect.width }, (_, dx) => rect.x + dx);

// stockingCount: 벽난로 선반에 걸린 양말 수(0~6). 빈 양말 열 앞에서는 살펴볼 것이 없다.
export function createRoomMap(stockingCount: number): RoomMap {
  const object = (object: RoomObject): Target => ({ kind: "object", object });
  const below = (fixture: Fixture, target: Target): Spot[] =>
    columnsOf(FIXTURES[fixture]).map((x) => ({ x, y: WALL_ROWS, facing: "up", target }));
  const { tree, gifts } = FIXTURES;
  const beside = tree.x - 1;
  const spots: Spot[] = [
    ...below("window", object("window")),
    ...below("photo", object("photo")),
    ...below("firebox", object("fireplace")),
    ...STOCKING_COLUMNS.slice(0, stockingCount).map((x, slot): Spot => ({ x, y: WALL_ROWS, facing: "up", target: { kind: "stocking", slot } })),
    ...Array.from({ length: tree.y + tree.height - WALL_ROWS }, (_, dy): Spot => ({ x: beside, y: WALL_ROWS + dy, facing: "right", target: object("tree") })),
    { x: beside, y: gifts.y, facing: "right", target: object("gifts") },
    ...columnsOf(gifts).map((x): Spot => ({ x, y: gifts.y + 1, facing: "up", target: object("gifts") })),
  ];
  return { rows: COLLISION_ROWS, spawn: SPAWN, spots };
}

const MOVES: Record<Direction, readonly [number, number]> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

export function isWalkable(map: RoomMap, x: number, y: number): boolean {
  return map.rows[y]?.[x] === ".";
}

// 다른 쪽을 보고 있으면 먼저 돌아서고, 이미 그쪽을 보고 있으면 한 칸 걷는다. 막힌 칸이면 그대로다.
export function step(hero: Hero, direction: Direction, map: RoomMap): Hero {
  if (hero.facing !== direction) return { ...hero, facing: direction };
  const [dx, dy] = MOVES[direction];
  const x = hero.x + dx;
  const y = hero.y + dy;
  return isWalkable(map, x, y) ? { x, y, facing: direction } : hero;
}

export function facingTarget(hero: Hero, map: RoomMap): Target | null {
  return map.spots.find((spot) => spot.x === hero.x && spot.y === hero.y && spot.facing === hero.facing)?.target ?? null;
}

export const MAP_SIZE = { width: COLUMNS * TILE, height: ROWS * TILE } as const;

// 화면(VIEW)의 왼쪽 위가 지도에서 놓이는 자리(픽셀). 캐릭터를 가운데 두되 지도 가장자리에서 멈춘다.
export function camera(hero: Hero): { x: number; y: number } {
  const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value));
  return {
    x: clamp(hero.x * TILE + TILE / 2 - VIEW.width / 2, MAP_SIZE.width - VIEW.width),
    y: clamp(hero.y * TILE + TILE / 2 - VIEW.height / 2, MAP_SIZE.height - VIEW.height),
  };
}
