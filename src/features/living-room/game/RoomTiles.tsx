import { memo, useId } from "react";
import { TREE_AREA, TREE_BOUNDS, treeHalfWidth } from "../../../../shared/decorations";
import { TINTS, type HeroTint } from "./Hero";
import { FIXTURES, MAP_SIZE, ROWS, STOCKING_COLUMNS, TILE, type Rect } from "./room-map";

// 거실 지도 전체를 그린 픽셀 그림(288×224). 좌표는 지도 픽셀이고 색은 예전 거실 그림(winter-room.png)의 팔레트다.
// 가구 자리는 room-map의 FIXTURES를 따른다. 사진·장식·선물 상자는 LivingRoom이 이 그림 위의 정해진 자리(SLOTS)에 얹는다.

type Pixel = readonly [x: number, y: number, width: number, height: number, fill: string];

const INK = "#261c27";
const OUTLINE = "#332831";
const PAPER = "#fff0d5";
const CREAM = "#e9c9ab";
const GOLD = "#ffd47d";
const WOOD = { light: "#c08b64", mid: "#966049", dark: "#75504a", deep: "#523a36" } as const;
const BRICK = { light: "#b47860", mid: "#9b5f4e", mortar: "#62423a" } as const;
const ROSE = { light: "#aa555f", mid: "#8c4851", dark: "#734856", pale: "#9b5863" } as const;
const GREEN = { light: "#388462", mid: "#2b694a", dark: "#22553f", deep: "#183f33" } as const;

const px = (rect: Rect, inset = 0): [number, number, number, number] => [
  rect.x * TILE + inset, rect.y * TILE + inset, rect.width * TILE - 2 * inset, rect.height * TILE - 2 * inset,
];

// 글자 하나가 한 픽셀인 그림을 (x, y)에 놓는다. '.'은 비운다.
function sprite(rows: readonly string[], colors: Readonly<Record<string, string>>, x: number, y: number): Pixel[] {
  return rows.flatMap((row, dy) => [...row].flatMap((cell, dx): Pixel[] => (cell === "." ? [] : [[x + dx, y + dy, 1, 1, colors[cell]!]])));
}

// 칠하는 순서를 지키며, 이어서 나오는 같은 색 사각형을 path 하나로 묶는다.
function Pixels({ pixels, className }: { pixels: readonly Pixel[]; className?: string }) {
  const runs: Array<{ fill: string; d: string }> = [];
  for (const [x, y, width, height, fill] of pixels) {
    const last = runs.at(-1);
    const d = `M${x} ${y}h${width}v${height}h${-width}z`;
    if (last?.fill === fill) last.d += d;
    else runs.push({ fill, d });
  }
  return <g className={className}>{runs.map(({ fill, d }, index) => <path key={index} d={d} fill={fill} />)}</g>;
}

const WIDTH = MAP_SIZE.width;
const WALL_BOTTOM = 3 * TILE;

function floor(): Pixel[] {
  const pixels: Pixel[] = [];
  const planks = ["#69483f", "#765044", "#62423a"] as const;
  for (let y = WALL_BOTTOM, row = 0; y < MAP_SIZE.height; y += 8, row++) {
    pixels.push([0, y, WIDTH, 7, planks[row % planks.length]!], [0, y + 7, WIDTH, 1, "#432e30"]);
    for (let x = [5, 21, 13][row % 3]!; x < WIDTH; x += 32) pixels.push([x, y, 1, 7, "#513837"], [x + 6, y + 3, 6, 1, "#6b4940"]);
  }
  return pixels;
}

// 안쪽 벽: 위 몰딩, 세로 줄무늬 벽지, 허리 몰딩, 나무 판벽, 걸레받이.
function backWall(): Pixel[] {
  const pixels: Pixel[] = [[0, 0, WIDTH, WALL_BOTTOM, "#234541"]];
  for (let x = 3; x < WIDTH; x += 8) pixels.push([x, 4, 2, 29, "#294944"]);
  pixels.push(
    [0, 0, WIDTH, 3, "#432e30"], [0, 3, WIDTH, 1, "#172f30"],
    [0, 33, WIDTH, 1, "#172f30"], [0, 34, WIDTH, 2, WOOD.mid], [0, 34, WIDTH, 1, WOOD.light],
    [0, 36, WIDTH, 9, "#62423a"],
  );
  for (let x = 6; x < WIDTH; x += 16) pixels.push([x, 37, 10, 7, "#69483f"], [x, 43, 10, 1, "#523a36"]);
  pixels.push([0, 45, WIDTH, 3, "#432e30"], [0, 45, WIDTH, 1, WOOD.dark]);
  return pixels;
}

// 앞쪽 벽(맨 아래 줄)은 위에서 본 벽 윗면이고, 문 자리만 터서 문턱과 매트를 둔다.
function frontWall(): Pixel[] {
  const top = (ROWS - 1) * TILE;
  const [doorX, , doorWidth] = px(FIXTURES.door);
  return [
    [0, top, WIDTH, TILE, "#432e30"], [0, top, WIDTH, 2, "#69483f"], [0, top + 2, WIDTH, 1, INK],
    [doorX, top, doorWidth, TILE, "#172f30"], [doorX + 2, top, doorWidth - 4, 3, BRICK.mid],
    [doorX - 1, top, 1, TILE, INK], [doorX + doorWidth, top, 1, TILE, INK],
    // 현관 매트
    [doorX + 2, top - 10, doorWidth - 4, 9, "#a98851"], [doorX + 2, top - 10, doorWidth - 4, 1, "#dfa85d"],
    [doorX + 4, top - 7, doorWidth - 8, 1, "#956142"], [doorX + 4, top - 4, doorWidth - 8, 1, "#956142"],
  ];
}

// 창문: 커튼, 창틀, 밤하늘과 눈 덮인 숲, 창턱. 유리 영역(GLASS)은 내리는 눈의 클립에도 쓴다.
const [WINDOW_X] = px(FIXTURES.window);
const GLASS: readonly Rect[] = [
  { x: WINDOW_X + 6, y: 9, width: 9, height: 21 },
  { x: WINDOW_X + 17, y: 9, width: 9, height: 21 },
];
function windowPixels(): Pixel[] {
  const x = WINDOW_X;
  const pixels: Pixel[] = [[x + 4, 7, 24, 25, WOOD.light], [x + 5, 8, 22, 23, WOOD.dark]];
  for (const glass of GLASS) {
    pixels.push(
      [glass.x, glass.y, glass.width, glass.height, "#273b61"],
      [glass.x, glass.y + 9, glass.width, 6, "#2e4e62"],
      [glass.x, glass.y + 15, glass.width, 6, "#355474"],
    );
  }
  pixels.push(
    [x + 8, 11, 3, 3, "#ffe2a1"], [x + 9, 11, 1, 1, "#fff3c7"],
    // 멀리 보이는 눈 덮인 나무와 눈밭
    [x + 7, 22, 3, 5, "#3b5b68"], [x + 8, 20, 1, 2, "#3b5b68"], [x + 7, 22, 1, 1, "#bccace"],
    [x + 12, 23, 3, 4, "#3b5b68"], [x + 13, 21, 1, 2, "#3b5b68"],
    [x + 19, 21, 3, 6, "#3b5b68"], [x + 20, 19, 1, 2, "#3b5b68"], [x + 19, 21, 1, 1, "#bccace"],
    [x + 23, 23, 3, 4, "#3b5b68"], [x + 24, 22, 1, 1, "#3b5b68"],
    [GLASS[0]!.x, 27, 9, 3, "#96b2bc"], [GLASS[1]!.x, 27, 9, 3, "#96b2bc"],
    [GLASS[0]!.x, 27, 9, 1, "#bccace"], [GLASS[1]!.x, 27, 9, 1, "#bccace"],
    // 창살
    [x + 15, 8, 2, 23, WOOD.light], [x + 5, 18, 22, 1, WOOD.mid],
    // 창턱
    [x + 2, 31, 28, 3, WOOD.light], [x + 2, 33, 28, 1, WOOD.mid], [x + 3, 34, 26, 1, "#172f30"],
    // 커튼과 봉
    [x + 1, 4, 30, 2, WOOD.mid], [x + 1, 4, 30, 1, WOOD.light],
    [x + 1, 6, 5, 28, ROSE.mid], [x + 1, 6, 2, 28, ROSE.light], [x + 5, 6, 1, 28, ROSE.dark],
    [x + 26, 6, 5, 28, ROSE.mid], [x + 29, 6, 2, 28, ROSE.light], [x + 26, 6, 1, 28, ROSE.dark],
    [x + 1, 20, 5, 2, "#dfa85d"], [x + 26, 20, 5, 2, "#dfa85d"],
  );
  return pixels;
}

// 눈송이는 34칸 주기로 위에 한 벌을 더 그려, 한 주기 동안 그만큼 내려오면 처음 모양과 같아 끊김 없이 이어진다.
const FLAKE_PERIOD = 34;
const SLOW_FLAKES: ReadonlyArray<readonly [number, number]> = [[8, 10], [12, 26], [19, 15], [24, 30], [22, 5]];
const FAST_FLAKES: ReadonlyArray<readonly [number, number]> = [[10, 18], [20, 24], [14, 2]];
const flakes = (list: ReadonlyArray<readonly [number, number]>) =>
  list.flatMap(([x, y]) => [0, 1].map((k) => <rect key={`${x}-${y}-${k}`} x={WINDOW_X + x} y={y - k * FLAKE_PERIOD} width="1" height="1" />));

// 액자: 끈, 나무틀. 안쪽 사진 자리(SLOTS.photo)에는 가장 최근 사진이 얹힌다.
function photoPixels(): Pixel[] {
  const { x, y, width, height } = SLOTS.photo;
  const mid = x + width / 2;
  return [
    [mid - 1, 5, 2, 2, "#a98851"], [mid - 7, 7, 6, 1, "#a98851"], [mid + 1, 7, 6, 1, "#a98851"],
    [x - 3, y - 3, width + 6, height + 6, INK],
    [x - 2, y - 2, width + 4, height + 4, "#daa17a"], [x - 2, y + height, width + 4, 2, WOOD.mid], [x + width, y - 2, 2, height + 4, WOOD.mid],
    [x - 1, y - 1, width + 2, height + 2, WOOD.dark],
    [x, y, width, height, "#413036"],
    [x - 2, y + height + 2, width + 4, 1, "#172f30"],
  ];
}

// 벽난로: 위까지 이어진 벽돌 굴뚝, 초록 갈랜드를 얹은 선반, 가운데 화구(FIXTURES.firebox).
const [FIRE_X, , FIRE_WIDTH] = px(FIXTURES.fireplace);
const [BOX_X, , BOX_WIDTH] = px(FIXTURES.firebox);
const MANTEL_Y = 13;
function fireplacePixels(): Pixel[] {
  const pixels: Pixel[] = [[FIRE_X + 8, 0, FIRE_WIDTH - 16, WALL_BOTTOM, BRICK.mortar], [FIRE_X, MANTEL_Y, FIRE_WIDTH, WALL_BOTTOM - MANTEL_Y, BRICK.mortar]];
  for (let y = 0, row = 0; y < WALL_BOTTOM; y += 4, row++) {
    const left = y < MANTEL_Y ? FIRE_X + 8 : FIRE_X;
    const right = y < MANTEL_Y ? FIRE_X + FIRE_WIDTH - 8 : FIRE_X + FIRE_WIDTH;
    for (let x = left - (row % 2 ? 4 : 0); x < right; x += 8) {
      const start = Math.max(left, x);
      const end = Math.min(right, x + 7);
      if (end > start) pixels.push([start, y, end - start, 3, (row + x / 8) % 3 === 0 ? BRICK.light : BRICK.mid]);
    }
  }
  // 화구: 어두운 안쪽, 아치, 장작과 불, 바닥돌.
  const top = 22;
  pixels.push(
    [BOX_X - 2, top - 2, BOX_WIDTH + 4, WALL_BOTTOM - top + 2, "#432932"],
    [BOX_X, top, BOX_WIDTH, WALL_BOTTOM - top, INK],
    [BOX_X + 2, top + 2, BOX_WIDTH - 4, WALL_BOTTOM - top - 2, "#37282d"],
    [BOX_X - 2, top - 3, BOX_WIDTH + 4, 2, BRICK.light],
    [BOX_X + 6, 40, 20, 3, "#765044"], [BOX_X + 6, 40, 2, 3, WOOD.light], [BOX_X + 24, 40, 2, 3, WOOD.light],
    [BOX_X + 9, 38, 14, 2, "#62423a"],
    ...FLAME,
    [FIRE_X - 2, 44, FIRE_WIDTH + 4, 4, "#563b38"], [FIRE_X - 2, 44, FIRE_WIDTH + 4, 1, "#9f735b"],
  );
  // 선반과 갈랜드(작은 불빛 몇 개).
  pixels.push(
    [FIRE_X - 3, MANTEL_Y - 3, FIRE_WIDTH + 6, 4, WOOD.light], [FIRE_X - 3, MANTEL_Y - 3, FIRE_WIDTH + 6, 1, "#daa17a"],
    [FIRE_X - 3, MANTEL_Y + 1, FIRE_WIDTH + 6, 2, WOOD.dark], [FIRE_X - 1, MANTEL_Y + 3, FIRE_WIDTH + 2, 1, INK],
  );
  for (let x = FIRE_X - 2; x < FIRE_X + FIRE_WIDTH + 2; x += 4) {
    pixels.push([x, MANTEL_Y - 5, 4, 2, x % 8 ? GREEN.mid : GREEN.dark], [x + 1, MANTEL_Y - 6, 2, 1, GREEN.light]);
  }
  for (let x = FIRE_X + 4, i = 0; x < FIRE_X + FIRE_WIDTH; x += 12, i++) pixels.push([x, MANTEL_Y - 5, 1, 1, ["#ffd47d", "#cf5939", "#79a9a7"][i % 3]!]);
  return pixels;
}

// 불: 원래 모양(FLAME)과 끝 몇 칸만 기운 두 장면(FLAME_LEFT·FLAME_RIGHT)이 번갈아 보인다.
const FIRE = { RED: "#cf5939", ORANGE: "#f29249", YELLOW: "#ffd47d", CORE: "#ffe2a1", EMBER: "#37282d" } as const;
const FLAME: Pixel[] = sprite(
  [
    "......r.......",
    ".....rr...r...",
    ".r...roo..rr..",
    ".rr.rooo.roo..",
    "roo.royyoroor.",
    "royoryyyyyoor.",
    "royyyyccyyyor.",
  ],
  { r: FIRE.RED, o: FIRE.ORANGE, y: FIRE.YELLOW, c: FIRE.CORE },
  BOX_X + 9, 31,
);
const FLAME_LEFT: Pixel[] = [
  [BOX_X + 15, 31, 1, 1, FIRE.EMBER], [BOX_X + 14, 31, 1, 1, FIRE.RED], [BOX_X + 13, 32, 1, 1, FIRE.RED],
  [BOX_X + 20, 32, 1, 1, FIRE.EMBER], [BOX_X + 18, 32, 1, 1, FIRE.RED], [BOX_X + 15, 36, 1, 1, FIRE.CORE],
];
const FLAME_RIGHT: Pixel[] = [
  [BOX_X + 15, 31, 1, 1, FIRE.EMBER], [BOX_X + 16, 31, 1, 1, FIRE.RED], [BOX_X + 21, 32, 1, 1, FIRE.RED],
  [BOX_X + 10, 33, 1, 1, FIRE.EMBER], [BOX_X + 22, 33, 1, 1, FIRE.RED], [BOX_X + 17, 36, 1, 1, FIRE.CORE],
];
const SPARKS: ReadonlyArray<readonly [number, number, string, number]> = [
  [BOX_X + 12, 32, "#e28a53", 0], [BOX_X + 19, 31, "#f4af5f", 1.4],
];

// 양말(11×16). F·S: 양말 색(밝은·어두운), W·w: 흰 털, o: 테두리, *: 내 양말 표시(금색).
const STOCKING = [
  ".ooooooooo.",
  ".oWWWWWWWo.",
  ".oWWW*WWWo.",
  ".owwwwwwwo.",
  "..oFFFFFo..",
  "..oFFFFSo..",
  "..oFFFFSo..",
  "..oFFFFSo..",
  "..oFFFFSo..",
  "..oFFFFFSo.",
  "..oFFFFFFSo",
  ".oFFFFFFFSo",
  ".oFFFFFFFSo",
  ".oSFFFFFSSo",
  "..oSSSSSoo.",
  "...ooooo...",
];
const STOCKING_TOP = MANTEL_Y + 4;

export type MapStocking = { tint: HeroTint; own: boolean };

function stockingPixels(stockings: readonly MapStocking[]): Pixel[] {
  return stockings.slice(0, STOCKING_COLUMNS.length).flatMap(({ tint, own }, slot) => {
    const x = STOCKING_COLUMNS[slot]! * TILE + 3;
    const [light, dark] = TINTS[tint];
    return [
      [x + 5, MANTEL_Y + 1, 1, 3, GOLD] as Pixel,
      ...sprite(STOCKING, { F: light, S: dark, W: PAPER, w: CREAM, o: OUTLINE, "*": own ? "#dfa85d" : PAPER }, x, STOCKING_TOP),
    ];
  });
}

// 트리: 장식 좌표(예전 거실 그림의 TREE_BOUNDS)를 그대로 쓰도록 TREE_OFFSET만큼 옮겨 그린다. 층마다 가지 끝을 조금씩 들인다.
export const TREE_OFFSET = { x: FIXTURES.tree.x * TILE + 24 - TREE_BOUNDS.apexX, y: -28 } as const;
function treePixels(): Pixel[] {
  const pixels: Pixel[] = [];
  const cx = TREE_BOUNDS.apexX + TREE_OFFSET.x;
  const tiers = [[38, 62], [56, 82], [74, 102]] as const;
  // 줄기와, 트리 칸 맨 아래에 깔린 치마
  pixels.push([cx - 4, 72, 8, 8, "#62423a"], [cx - 4, 72, 2, 8, "#765044"]);
  const skirtY = (FIXTURES.tree.y + FIXTURES.tree.height) * TILE - 7;
  pixels.push([cx - 21, skirtY, 42, 7, ROSE.dark], [cx - 19, skirtY + 1, 38, 5, ROSE.mid], [cx - 17, skirtY + 1, 34, 1, ROSE.light]);
  for (let x = cx - 16; x < cx + 16; x += 6) pixels.push([x, skirtY + 3, 2, 2, PAPER]);
  for (const [top, bottom] of tiers) {
    for (let y = top; y < bottom; y++) {
      const half = Math.min(22, Math.max(1, treeHalfWidth(y) + 3 - Math.floor((bottom - y) / 3)));
      const row = y + TREE_OFFSET.y;
      pixels.push(
        [cx - half - 1, row, 2 * half + 2, 1, GREEN.deep],
        [cx - half, row, 2 * half, 1, GREEN.mid],
        [cx - half, row, Math.ceil(half / 2), 1, GREEN.light],
        [cx + Math.floor(half / 2), row, Math.ceil(half / 2), 1, GREEN.dark],
      );
      if (y === bottom - 1) pixels.push([cx - half - 1, row + 1, 2 * half + 2, 1, GREEN.deep]);
    }
  }
  // 별
  pixels.push(...sprite(["..y..", ".yyy.", "yyYyy", ".y.y."], { y: GOLD, Y: "#fff3c7" }, cx - 2, 6));
  return pixels;
}

function plant(): Pixel[] {
  const [x, y] = px(FIXTURES.plant);
  return sprite(
    [
      "......gg........",
      "...g..gGg..g....",
      "..gGg.gGg.gGg...",
      "...gGggGggGg....",
      ".gg.gGgGgGg.gg..",
      "..gGGgGGgGgGGg..",
      "....gGgGgGg.....",
      "...ooooooooo....",
      "...pPPPPPPPpo...",
      "...oPPPPPPPpo...",
      "....oPPPPPpo....",
      "....oPPPPPpo....",
      ".....ooooooo....",
    ],
    { g: GREEN.mid, G: GREEN.light, o: INK, p: "#cf5939", P: "#a14f40" },
    x, y - 2,
  );
}

function armchair(): Pixel[] {
  const [x, y] = px(FIXTURES.armchair);
  return [
    [x + 2, y - 6, 26, 9, INK], [x + 3, y - 5, 24, 8, "#417883"], [x + 3, y - 5, 24, 2, "#6a9c99"],
    [x + 1, y + 2, 28, 12, INK], [x + 2, y + 3, 26, 10, "#527c81"], [x + 6, y + 3, 18, 6, "#6a9c99"],
    [x + 2, y + 3, 4, 10, "#417883"], [x + 24, y + 3, 4, 10, "#417883"],
    [x + 3, y + 14, 3, 2, INK], [x + 24, y + 14, 3, 2, INK],
  ];
}

// 소파는 벽난로를 보고 놓여 있어 등받이가 보인다.
function sofa(): Pixel[] {
  const [x, y, width] = px(FIXTURES.sofa);
  const pixels: Pixel[] = [
    [x, y - 3, width, 4, INK], [x + 2, y - 2, width - 4, 3, ROSE.light],
    [x, y, width, 14, INK], [x + 1, y + 1, width - 2, 12, ROSE.mid], [x + 1, y + 1, width - 2, 2, ROSE.pale],
    [x + 1, y - 2, 6, 15, ROSE.dark], [x + width - 7, y - 2, 6, 15, ROSE.dark], [x + 1, y - 2, 6, 1, ROSE.pale], [x + width - 7, y - 2, 6, 1, ROSE.pale],
    [x + 3, y + 14, 3, 2, INK], [x + width - 6, y + 14, 3, 2, INK],
  ];
  for (let seam = x + 21; seam < x + width - 8; seam += 11) pixels.push([seam, y + 3, 1, 9, ROSE.dark]);
  return pixels;
}

function sideTable(): Pixel[] {
  const [x, y] = px(FIXTURES.sideTable);
  return [
    [x + 6, y - 14, 1, 8, "#a98851"], [x + 2, y - 20, 9, 7, "#f2bd7f"], [x + 2, y - 20, 9, 1, "#ffe2a1"], [x + 2, y - 14, 9, 1, "#d99c69"],
    [x + 1, y - 6, 13, 4, WOOD.light], [x + 1, y - 3, 13, 1, WOOD.mid],
    [x + 2, y - 2, 11, 14, WOOD.dark], [x + 3, y - 1, 9, 5, WOOD.mid], [x + 7, y + 1, 1, 1, GOLD],
    [x + 2, y + 12, 2, 2, INK], [x + 11, y + 12, 2, 2, INK],
  ];
}

function logs(): Pixel[] {
  const [x, y, width] = px(FIXTURES.logs);
  const pixels: Pixel[] = [];
  for (const [lx, ly] of [[4, -4], [12, -5], [20, -4], [8, -8], [16, -9]] as const) {
    pixels.push([x + lx, y + ly, 7, 6, INK], [x + lx + 1, y + ly + 1, 5, 4, WOOD.light], [x + lx + 2, y + ly + 2, 3, 2, "#daa17a"], [x + lx + 3, y + ly + 2, 1, 2, WOOD.mid]);
  }
  pixels.push([x + 2, y + 1, width - 4, 12, INK], [x + 3, y + 2, width - 6, 10, "#a98851"]);
  for (let bx = x + 5; bx < x + width - 4; bx += 4) pixels.push([bx, y + 2, 1, 10, "#956142"]);
  pixels.push([x + 3, y + 6, width - 6, 1, "#dfa85d"]);
  return pixels;
}

// 선물 자리: 붉은 리본을 두른 초록 천 깔개와, 뒤쪽 가장자리에 단 금색 나비매듭. 남긴 상자(SLOTS.gifts)가 그 위에 쌓이고, 상자가 없어도 자리가 보인다.
function giftMat(): Pixel[] {
  const [x, y, width] = px(FIXTURES.gifts);
  const mid = x + width / 2;
  const pixels: Pixel[] = [
    [x, y - 2, width, 17, INK], [x + 1, y - 1, width - 2, 15, ROSE.mid], [x + 1, y - 1, width - 2, 1, ROSE.light],
    [x + 3, y + 1, width - 6, 11, GREEN.mid], [x + 3, y + 1, width - 6, 1, GREEN.light], [x + 3, y + 11, width - 6, 1, GREEN.dark],
  ];
  for (let dx = 6; dx < width - 6; dx += 6) pixels.push([x + dx, y + 5, 1, 1, GREEN.light], [x + dx + 3, y + 8, 1, 1, GREEN.dark]);
  pixels.push(...sprite(
    [
      "oo.....oo",
      "oGGo.oGGo",
      "oGYGoGYGo",
      ".oGGGGGo.",
      "oGGoGoGGo",
      "oo..o..oo",
    ],
    { o: INK, G: GOLD, Y: "#fff3c7" },
    mid - 4, y - 5,
  ));
  return pixels;
}

function rug(): Pixel[] {
  const [x, y, width, height] = px(FIXTURES.rug, 2);
  const pixels: Pixel[] = [
    [x, y, width, height, ROSE.dark], [x + 2, y + 2, width - 4, height - 4, ROSE.mid],
    [x + 5, y + 5, width - 10, 1, "#dfa85d"], [x + 5, y + height - 6, width - 10, 1, "#dfa85d"],
    [x + 5, y + 5, 1, height - 10, "#dfa85d"], [x + width - 6, y + 5, 1, height - 10, "#dfa85d"],
  ];
  for (let dx = 16; dx < width - 10; dx += 16) {
    const cx = x + dx;
    const cy = y + height / 2;
    pixels.push([cx - 1, cy - 4, 2, 8, ROSE.light], [cx - 4, cy - 1, 8, 2, ROSE.light], [cx - 1, cy - 1, 2, 2, "#dfa85d"]);
  }
  for (let fx = x + 2; fx < x + width - 2; fx += 3) pixels.push([fx, y - 2, 1, 2, CREAM], [fx, y + height, 1, 2, CREAM]);
  return pixels;
}

// 그림 위에 HTML로 얹는 자리(지도 픽셀). 사진은 액자 안쪽, 장식은 트리 위, 선물 상자는 선물 깔개 위다.
export const SLOTS = {
  photo: { x: FIXTURES.photo.x * TILE + 4, y: 11, width: 24, height: 18 },
  decorations: { ...TREE_AREA, x: TREE_AREA.x + TREE_OFFSET.x, y: TREE_AREA.y + TREE_OFFSET.y },
  // 아래에서 다가선 캐릭터의 머리가 앞줄 상자를 가리지 않도록 깔개보다 조금 위로 올린다.
  gifts: { x: FIXTURES.gifts.x * TILE, y: FIXTURES.gifts.y * TILE - 8, width: 48, height: 18 },
} as const;

const STATIC_PIXELS: readonly Pixel[] = [
  ...floor(), ...rug(), ...giftMat(), ...backWall(), ...windowPixels(), ...photoPixels(), ...fireplacePixels(), ...treePixels(),
  ...plant(), ...armchair(), ...sofa(), ...sideTable(), ...logs(), ...frontWall(),
];

const Room = memo(function Room() {
  const clipId = useId();
  return (
    <>
      <Pixels pixels={STATIC_PIXELS} />
      <clipPath id={clipId}>
        {GLASS.map(({ x, y, width, height }) => <rect key={x} x={x} y={y} width={width} height={height} />)}
      </clipPath>
      <g clipPath={`url(#${clipId})`} fill="#bccace">
        <g className="room-ambience__snow room-ambience__snow--slow">{flakes(SLOW_FLAKES)}</g>
        <g className="room-ambience__snow room-ambience__snow--fast">{flakes(FAST_FLAKES)}</g>
      </g>
      <Pixels className="room-ambience__flame room-ambience__flame--left" pixels={FLAME_LEFT} />
      <Pixels className="room-ambience__flame room-ambience__flame--right" pixels={FLAME_RIGHT} />
      {SPARKS.map(([x, y, fill, delay]) => (
        <rect key={x} className="room-ambience__spark" x={x} y={y} width="1" height="1" fill={fill} style={{ animationDelay: `${delay}s` }} />
      ))}
    </>
  );
});

// 지도 전체 그림. 양말만 참여자에 따라 바뀐다.
export const RoomTiles = memo(function RoomTiles({ stockings, motion }: { stockings: readonly MapStocking[]; motion: "paused" | "running" }) {
  return (
    <svg
      className="winter-room__tiles"
      viewBox={`0 0 ${MAP_SIZE.width} ${MAP_SIZE.height}`}
      shapeRendering="crispEdges"
      data-motion={motion}
      aria-hidden="true"
      focusable="false"
    >
      <Room />
      <Pixels pixels={stockingPixels(stockings)} />
    </svg>
  );
});
