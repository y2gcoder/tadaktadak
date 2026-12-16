// 거실 게임 화면(#111)의 지도. 화면(React)과 떨어진 순수 모델이다.
// 지도는 거실 그림(128×144, 양말이 5명 이상이면 128×186)을 맨 위에 두고 그 아래에 새로 그린 바닥 12줄을 붙인다.
// 한 칸은 그림의 8픽셀이다. 칸 표에서 '#'은 못 가는 칸, '.'은 걸을 수 있는 칸이다.
// 위쪽 줄은 그림을 픽셀 단위로 재서 정했다: 벽과 바닥 경계 y=94~101, 벽난로 바닥돌 x=7~71·y=106~110,
// 트리 치마 y≤108, 트리 아래 선물 x=78~121·y=106~132. 넓은 그림은 벽난로부터 아래가 모두 42픽셀 내려간다.

export const TILE = 8;
export const COLUMNS = 16;
export const VIEW = { width: 96, height: 112 } as const;

export type Direction = "up" | "down" | "left" | "right";
export type RoomObject = "window" | "photo" | "tree" | "fireplace" | "gifts";
export type Target = { kind: "object"; object: RoomObject } | { kind: "stocking"; slot: number };
export type Hero = { x: number; y: number; facing: Direction };

// 서서 바라보면 그 물건을 살펴볼 수 있는 칸.
export type Spot = { x: number; y: number; facing: Direction; target: Target };

export type RoomMap = {
  rows: readonly string[];
  sceneHeight: number;
  // 새로 그린 바닥이 시작하는 줄. 가구 자리(FURNITURE)는 이 줄부터 센다.
  lowerRow: number;
  spawn: Hero;
  spots: readonly Spot[];
};

// 그림 아래에 붙인 바닥(12줄). 가구 자리는 FURNITURE와 같다(시험이 맞춰 본다). 맨 아래 줄은 현관 쪽 벽이다.
const LOWER_ROWS = [
  "................",
  "................",
  "................",
  ".....######.#...",
  ".....######.#...",
  "................",
  "..............##",
  "#...............",
  "................",
  "................",
  "................",
  "################",
] as const;

export type Furniture = "sofa" | "lamp" | "logs" | "plant";
// 새 바닥의 가구. [x, y, 너비, 높이] 칸 단위이고 y는 lowerRow부터 센다.
export const FURNITURE: Readonly<Record<Furniture, readonly [number, number, number, number]>> = {
  sofa: [5, 3, 6, 2],
  lamp: [12, 3, 1, 2],
  logs: [14, 6, 2, 1],
  plant: [0, 7, 1, 1],
};
// 들어오는 자리의 현관 매트. [x, y, 너비] 칸 단위이고 y는 lowerRow부터 센다.
export const ENTRANCE_MAT = [7, 10, 2] as const;

const WALL = "################";

// 128×144 그림: 0~11줄 벽, 12~13줄 왼쪽 끝만 바닥(벽난로 왼쪽 틈), 14~16줄 선물 더미, 17줄 바닥.
const STANDARD_ROWS = [
  ...Array<string>(12).fill(WALL),
  ".###############",
  ".###############",
  "..........#####.",
  "..........#####.",
  "..........#####.",
  "................",
  ...LOWER_ROWS,
];

// 128×186 그림: 같은 배치가 42픽셀(5칸 남짓) 내려간다. 23줄은 그림 끝 두 픽셀과 새 바닥이 만난다.
const EXTENDED_ROWS = [
  ...Array<string>(17).fill(WALL),
  ".###############",
  ".###############",
  "..........#####.",
  "..........#####.",
  "..........#####.",
  "................",
  "................",
  ...LOWER_ROWS,
];

type Layout = { rows: readonly string[]; sceneHeight: number; wallRow: number; frontRow: number };
const STANDARD: Layout = { rows: STANDARD_ROWS, sceneHeight: 144, wallRow: 12, frontRow: 14 };
const EXTENDED: Layout = { rows: EXTENDED_ROWS, sceneHeight: 186, wallRow: 17, frontRow: 19 };

// 벽난로 앞 칸(1~8열)에서 위를 보면 그 열에 걸린 양말, 양말이 없는 열은 벽난로다.
const FIREPLACE_COLUMNS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
const PHOTO_COLUMN = 9;
const TREE_COLUMN = 15;
const GIFT_COLUMNS = [10, 11, 12, 13, 14] as const;

// 양말 고리의 x(그림 픽셀). living-room.css의 선반 배치와 같은 값이다:
// 4명까지는 `.winter-room__mantel`의 inset 4%~68%를 나눠 갖고, 5·6명은 --first-hook(5명 17.9, 6명 12)부터 --hook-gap 11.8 간격이다.
function hookX(slot: number, count: number): number {
  if (count > 4) return (count === 5 ? 17.9 : 12) + slot * 11.8;
  return 128 * (0.04 + (0.64 * (slot + 0.5)) / count);
}

function stockingColumn(slot: number, count: number): number {
  return Math.min(8, Math.max(1, Math.floor(hookX(slot, count) / TILE)));
}

// mantelCount: 벽난로 선반에 걸린 양말 수(0~6). 5개 이상이면 넓은 그림을 쓴다.
export function createRoomMap(mantelCount: number): RoomMap {
  const layout = mantelCount > 4 ? EXTENDED : STANDARD;
  const { rows, wallRow, frontRow } = layout;
  const object = (object: RoomObject): Target => ({ kind: "object", object });
  const stockingColumns = Array.from({ length: mantelCount }, (_, slot) => stockingColumn(slot, mantelCount));
  const spots: Spot[] = [
    { x: 0, y: wallRow, facing: "up", target: object("window") },
    { x: PHOTO_COLUMN, y: frontRow, facing: "up", target: object("photo") },
    { x: TREE_COLUMN, y: frontRow, facing: "up", target: object("tree") },
    ...FIREPLACE_COLUMNS.map((x): Spot => {
      const slot = stockingColumns.indexOf(x);
      return { x, y: frontRow, facing: "up", target: slot < 0 ? object("fireplace") : { kind: "stocking", slot } };
    }),
    ...GIFT_COLUMNS.map((x): Spot => ({ x, y: frontRow + 3, facing: "up", target: object("gifts") })),
    ...[0, 1, 2].flatMap((dy): Spot[] => [
      { x: PHOTO_COLUMN, y: frontRow + dy, facing: "right", target: object("gifts") },
      { x: TREE_COLUMN, y: frontRow + dy, facing: "left", target: object("gifts") },
    ]),
  ];
  const lowerRow = rows.length - LOWER_ROWS.length;
  return {
    rows,
    sceneHeight: layout.sceneHeight,
    lowerRow,
    spawn: { x: ENTRANCE_MAT[0], y: lowerRow + ENTRANCE_MAT[1], facing: "up" },
    spots,
  };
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

export function mapSize(map: RoomMap): { width: number; height: number } {
  return { width: COLUMNS * TILE, height: map.rows.length * TILE };
}

// 화면(VIEW)의 왼쪽 위가 지도에서 놓이는 자리(그림 픽셀). 캐릭터를 가운데 두되 지도 가장자리에서 멈춘다.
export function camera(hero: Hero, map: RoomMap): { x: number; y: number } {
  const { width, height } = mapSize(map);
  const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value));
  return {
    x: clamp(hero.x * TILE + TILE / 2 - VIEW.width / 2, width - VIEW.width),
    y: clamp(hero.y * TILE + TILE / 2 - VIEW.height / 2, height - VIEW.height),
  };
}
