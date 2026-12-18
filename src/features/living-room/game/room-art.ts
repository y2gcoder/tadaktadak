import { TREE_AREA, TREE_BOUNDS, treeHalfWidth } from "../../../../shared/decorations.ts";
import { HERO_COLORS, type HeroColor } from "../../../../shared/hero-colors.ts";
import { sprite, type Pixel } from "./pixels.ts";
import { FIXTURES, fixtureDepth, MAP_SIZE, ROWS, STOCKING_COLUMNS, TILE, WALL_ROWS, type Fixture, type Rect } from "./room-map.ts";

// 거실 지도 전체의 픽셀 그림(288×224). 그리는 규칙은 ART.md에 있다. 좌표는 지도 픽셀이고, 가구 자리는 room-map의 FIXTURES를 따른다.
// 바닥·벽·벽에 걸린 것은 한 장(BACKDROP)이고, 키가 있는 바닥 물건은 줄마다 앞뒤가 정해지는 층(PROPS)이다.

// 팔레트: 예전 거실 그림(assets/winter-room.png)에서 뽑은 색. 재질마다 밝은 쪽부터 어두운 쪽으로. 마당 그림(yard-art)도 같은 팔레트를 쓴다.
export const INK = "#261c27";
export const SHADOW = "#482f36";
export const PAPER = "#fff0d5";
export const CREAM = "#e9c9ab";
export const GOLD = { hi: "#fff3c7", light: "#ffe2a1", mid: "#ffd47d", dark: "#dfa85d", deep: "#a98851" } as const;
export const WOOD = { hi: "#daa17a", light: "#c08b64", mid: "#966049", dark: "#75504a", deep: "#523a36" } as const;
const FLOOR = { planks: ["#62423a", "#69483f", "#5e3b39"], seam: "#513837", grain: "#6b4940", contact: "#432e30" } as const;
const WALL = { cap: "#372b31", lip: "#4b3539", paper: "#234541", stripe: "#294944", shadow: "#172f30", panel: "#62423a", board: "#5e3b39", base: "#432e30" } as const;
const BRICK = { hi: "#c58168", light: "#b47860", mid: "#9b5f4e", alt: "#a75d56", dark: "#8e5043", mortar: "#62423a" } as const;
export const STONE = { hi: "#d4a077", light: "#ba875f", mid: "#9f735b", dark: "#744c43" } as const;
export const ROSE = { hi: "#ce777e", light: "#aa555f", mid: "#8c4851", dark: "#734856", deep: "#482f36" } as const;
export const GREEN = { hi: "#5e9c5a", light: "#388462", mid: "#2b694a", dark: "#22553f", deep: "#183f33" } as const;
export const TEAL = { hi: "#7dadaa", light: "#6a9c99", mid: "#527c81", dark: "#345564", deep: "#294944" } as const;
const WICKER = { hi: "#eac187", light: "#d4a077", mid: "#a98851", dark: "#875939", deep: "#563931" } as const;
export const CLAY = { light: "#cf5939", mid: "#a14f40", dark: "#824637" } as const;
export const NIGHT = { high: "#273b61", mid: "#2e4e62", low: "#355474", deep: "#18282b", tree: "#3b5b68", snow: "#bccace", drift: "#96b2bc" } as const;

const WIDTH = MAP_SIZE.width;
const WALL_BOTTOM = WALL_ROWS * TILE;
const FRONT_TOP = (ROWS - 1) * TILE;

const px = (rect: Rect): [number, number, number, number] => [rect.x * TILE, rect.y * TILE, rect.width * TILE, rect.height * TILE];

// 바닥 물건의 바깥 윤곽: 모서리를 1픽셀 깎은 INK 테두리. 부품마다 윤곽을 먼저 다 깔고 나서 칠하면 부품 사이 윤곽은 사라진다.
export const outline = (x: number, y: number, width: number, height: number): Pixel[] => [
  [x - 1, y, width + 2, height, INK],
  [x, y - 1, width, height + 2, INK],
];
// 물건 바닥 면을 오른쪽 아래로 2픽셀 민 그림자(물건보다 먼저 칠한다).
export const castShadow = (x: number, y: number, width: number, height: number): Pixel => [x + 2, y + 2, width, height, SHADOW];

// 바닥: 4픽셀 줄(판 3 + 이음 1)의 가로 널. 널 길이와 색은 줄마다 엇갈린다.
function floor(): Pixel[] {
  const pixels: Pixel[] = [[0, WALL_BOTTOM, WIDTH, FRONT_TOP - WALL_BOTTOM, FLOOR.seam]];
  const lengths = [32, 24, 40, 28, 36] as const;
  for (let y = WALL_BOTTOM, row = 0; y < FRONT_TOP; y += 4, row++) {
    for (let x = -((row * 11) % 24), i = 0; x < WIDTH; i++) {
      const length = lengths[(row * 3 + i) % lengths.length]!;
      const start = Math.max(0, x);
      const end = Math.min(WIDTH, x + length - 1);
      pixels.push([start, y, end - start, 3, FLOOR.planks[(row * 2 + i) % 3]!]);
      if ((row + i) % 3 === 0 && x + 14 < WIDTH) pixels.push([Math.max(0, x + 8), y + 1, 5, 1, FLOOR.grain]);
      x += length;
    }
  }
  // 벽이 서 있는 자리는 바닥 첫 두 줄을 눌러 어둡게.
  pixels.push([0, WALL_BOTTOM, WIDTH, 1, FLOOR.contact], [0, WALL_BOTTOM + 1, WIDTH, 1, FLOOR.seam]);
  return pixels;
}

// 안쪽 벽: 벽 윗면(4), 줄무늬 벽지, 허리 몰딩(윗면·앞면·그림자), 나무 판벽, 걸레받이.
function backWall(): Pixel[] {
  const pixels: Pixel[] = [
    [0, 0, WIDTH, 3, WALL.cap], [0, 3, WIDTH, 1, WALL.lip], [0, 4, WIDTH, 1, WALL.shadow],
    [0, 5, WIDTH, 23, WALL.paper],
  ];
  for (let x = 3; x < WIDTH; x += 8) pixels.push([x, 5, 2, 23, WALL.stripe]);
  for (let x = 7; x < WIDTH; x += 16) pixels.push([x, 12, 1, 1, TEAL.deep], [x + 8, 20, 1, 1, TEAL.deep]);
  pixels.push(
    [0, 28, WIDTH, 1, WOOD.light], [0, 29, WIDTH, 1, WOOD.mid], [0, 30, WIDTH, 1, WALL.shadow],
    [0, 31, WIDTH, 14, WALL.board],
  );
  for (let x = 2; x < WIDTH; x += 16) {
    pixels.push(
      [x, 33, 12, 10, WALL.panel],
      [x, 33, 12, 1, WOOD.dark], [x, 33, 1, 10, WOOD.dark],
      [x, 42, 12, 1, WALL.base], [x + 11, 34, 1, 9, WALL.base],
    );
  }
  pixels.push([0, 45, WIDTH, 1, WOOD.dark], [0, 46, WIDTH, 2, WALL.base]);
  return pixels;
}

// 앞쪽 벽(맨 아래 줄)은 위에서 본 벽 윗면만 보인다. 그 바로 안쪽, 출발점에 현관 매트(mat)를 깐다.
// 매트 뒤 벽 윗면(threshold)은 돌 문턱이고, 안쪽 가장자리로 바깥의 찬 빛이 가늘게 스며 나가는 곳임을 알린다.
function frontWall(): Pixel[] {
  const top = FRONT_TOP;
  const [x, , width] = px(FIXTURES.threshold);
  return [
    [0, top, WIDTH, 1, WALL.lip], [0, top + 1, WIDTH, 7, WALL.cap], [0, top + 8, WIDTH, TILE - 8, INK],
    [x + 2, top - 1, width - 4, 1, TEAL.dark],
    [x + 2, top, width - 4, 1, NIGHT.drift],
    [x + 2, top + 1, width - 4, 5, STONE.dark], [x + 3, top + 1, width - 6, 1, STONE.mid],
  ];
}

// 현관 매트: 평평하게 짠 천(가로 줄무늬), 앞 가장자리 1픽셀 두께.
function doormat(): Pixel[] {
  const [x, y, width] = px(FIXTURES.mat);
  const matX = x + 2;
  const matY = y + 5;
  const pixels: Pixel[] = [[matX, matY, width - 4, 9, WICKER.dark], [matX, matY + 9, width - 4, 1, WICKER.deep]];
  [WICKER.hi, WICKER.mid, WICKER.light, WICKER.dark, WICKER.light, WICKER.mid, WICKER.mid].forEach((fill, row) => pixels.push([matX + 1, matY + 1 + row, width - 6, 1, fill]));
  return pixels;
}

// 창문: 커튼, 깊은 창틀, 밤하늘과 눈 덮인 숲, 창턱(윗면·앞면). 유리 영역(GLASS)에서 창살을 뺀 칸이 내리는 눈의 클립이다.
export const WINDOW_X = FIXTURES.window.x * TILE;
export const GLASS: readonly Rect[] = [
  { x: WINDOW_X + 6, y: 9, width: 9, height: 21 },
  { x: WINDOW_X + 17, y: 9, width: 9, height: 21 },
];
// 가로 창살이 지나는 줄. 내리는 눈은 이 줄 뒤로 지나가므로 눈의 클립(SNOW_PANES)은 유리에서 이 줄을 뺀 네 칸이다.
const MULLION_Y = 18;
export const SNOW_PANES: readonly Rect[] = GLASS.flatMap((glass) => [
  { ...glass, height: MULLION_Y - glass.y },
  { ...glass, y: MULLION_Y + 1, height: glass.y + glass.height - MULLION_Y - 1 },
]);
function windowPixels(): Pixel[] {
  const x = WINDOW_X;
  const pixels: Pixel[] = [
    [x + 5, 8, 24, 25, WALL.shadow],
    [x + 4, 7, 24, 25, WOOD.dark], [x + 4, 7, 24, 1, WOOD.hi], [x + 4, 7, 1, 25, WOOD.light],
    [x + 5, 8, 22, 23, WOOD.deep],
  ];
  for (const glass of GLASS) {
    pixels.push(
      [glass.x, glass.y, glass.width, glass.height, NIGHT.high],
      [glass.x, glass.y + 8, glass.width, 6, NIGHT.mid],
      [glass.x, glass.y + 14, glass.width, 7, NIGHT.low],
    );
  }
  pixels.push(
    // 달과 별
    [x + 8, 11, 3, 3, GOLD.light], [x + 8, 11, 1, 1, GOLD.hi], [x + 10, 13, 1, 1, GOLD.mid],
    [x + 13, 10, 1, 1, NIGHT.snow], [x + 20, 12, 1, 1, NIGHT.snow], [x + 24, 10, 1, 1, NIGHT.drift],
    // 멀리 보이는 눈 덮인 나무
    [x + 7, 22, 3, 5, NIGHT.tree], [x + 8, 20, 1, 2, NIGHT.tree], [x + 7, 22, 1, 1, NIGHT.snow], [x + 8, 20, 1, 1, NIGHT.snow],
    [x + 12, 23, 3, 4, NIGHT.tree], [x + 13, 21, 1, 2, NIGHT.tree], [x + 13, 21, 1, 1, NIGHT.snow],
    [x + 18, 21, 3, 6, NIGHT.tree], [x + 19, 19, 1, 2, NIGHT.tree], [x + 18, 21, 1, 1, NIGHT.snow], [x + 19, 19, 1, 1, NIGHT.snow],
    [x + 23, 23, 3, 4, NIGHT.tree], [x + 24, 22, 1, 1, NIGHT.tree],
    // 눈밭
    [GLASS[0]!.x, 27, 9, 3, NIGHT.drift], [GLASS[1]!.x, 26, 9, 4, NIGHT.drift],
    [GLASS[0]!.x, 27, 9, 1, NIGHT.snow], [GLASS[1]!.x, 26, 9, 1, NIGHT.snow],
    // 창틀이 유리에 드리운 그늘(위·왼쪽)
    [GLASS[0]!.x, 9, 9, 1, NIGHT.deep], [GLASS[0]!.x, 9, 1, 21, NIGHT.deep],
    [GLASS[1]!.x, 9, 9, 1, NIGHT.deep], [GLASS[1]!.x, 9, 1, 21, NIGHT.deep],
    // 창살
    [x + 15, 8, 2, 23, WOOD.mid], [x + 15, 8, 1, 23, WOOD.light], [x + 5, MULLION_Y, 22, 1, WOOD.mid],
    // 창턱: 윗면(밝음)·앞면·벽 그림자
    [x + 2, 30, 28, 1, WOOD.hi], [x + 2, 31, 28, 1, WOOD.light], [x + 2, 32, 28, 2, WOOD.mid], [x + 2, 33, 28, 1, WOOD.dark],
    [x + 3, 34, 28, 1, WALL.base],
    // 커튼 봉과 끝 장식
    [x + 1, 4, 30, 1, WOOD.light], [x + 1, 5, 30, 1, WOOD.dark],
    [x, 3, 2, 3, GOLD.dark], [x, 3, 1, 1, GOLD.mid], [x + 30, 3, 2, 3, GOLD.dark], [x + 30, 3, 1, 1, GOLD.mid],
  );
  // 커튼: 주름마다 밝은·어두운 세로줄. 금색 끈으로 묶은 자리는 바깥쪽으로 좁아지고 아래는 조금 퍼진다.
  const folds = [ROSE.light, ROSE.hi, ROSE.mid, ROSE.light, ROSE.mid, ROSE.dark, ROSE.deep] as const;
  for (let y = 6; y < 35; y++) {
    const width = y >= 17 && y <= 22 ? 4 : y >= 31 ? 7 : 6;
    for (let i = 0; i < width; i++) {
      const fold = folds[Math.min(folds.length - 1, Math.max(0, i + 6 - width))]!;
      pixels.push([x + 1 + i, y, 1, 1, fold], [x + 31 - width + i, y, 1, 1, folds[Math.max(0, i - 1)]!]);
    }
  }
  pixels.push(
    [x + 1, 19, 4, 2, GOLD.dark], [x + 1, 19, 4, 1, GOLD.mid],
    [x + 27, 19, 4, 2, GOLD.dark], [x + 27, 19, 4, 1, GOLD.mid],
  );
  return pixels;
}

// 눈송이는 34칸 주기로 위에 한 벌을 더 그려, 한 주기 동안 그만큼 내려오면 처음 모양과 같아 끊김 없이 이어진다.
export const FLAKE_PERIOD = 34;
export const SLOW_FLAKES: ReadonlyArray<readonly [number, number]> = [[8, 10], [12, 26], [19, 15], [24, 30], [22, 5]];
export const FAST_FLAKES: ReadonlyArray<readonly [number, number]> = [[10, 18], [20, 24], [14, 2]];

// 그림 위에 HTML로 얹는 자리(지도 픽셀). 사진은 액자 안쪽, 장식은 트리 위, 선물 상자는 선물 천 위다.
export const TREE_OFFSET = { x: FIXTURES.tree.x * TILE + 24 - TREE_BOUNDS.apexX, y: -28 } as const;
export const SLOTS = {
  photo: { x: FIXTURES.photo.x * TILE + 4, y: 11, width: 24, height: 18 },
  decorations: { ...TREE_AREA, x: TREE_AREA.x + TREE_OFFSET.x, y: TREE_AREA.y + TREE_OFFSET.y },
  // 앞줄 상자는 천 아래 칸에 선 캐릭터의 머리(그 칸 위 8픽셀)보다 위에서 끝난다.
  gifts: { x: FIXTURES.gifts.x * TILE, y: FIXTURES.gifts.y * TILE - 10, width: 48, height: 18 },
} as const;

// 액자: 못과 끈, 왼쪽·위가 밝은 나무틀, 벽 그림자. 안쪽 사진 자리(SLOTS.photo)에는 가장 최근 사진이 얹힌다.
function photoPixels(): Pixel[] {
  const { x, y, width, height } = SLOTS.photo;
  const mid = x + width / 2;
  const pixels: Pixel[] = [[mid - 1, 3, 2, 2, GOLD.dark], [mid - 1, 3, 1, 1, GOLD.mid]];
  for (let i = 1; i <= 6; i++) pixels.push([mid - 1 - i * 2, 4 + i, 2, 1, GOLD.deep], [mid + 1 + (i - 1) * 2, 4 + i, 2, 1, GOLD.deep]);
  pixels.push(
    [x - 2, y - 2, width + 6, height + 6, WALL.shadow],
    [x - 3, y - 3, width + 6, height + 6, WOOD.deep],
    [x - 2, y - 2, width + 4, height + 4, WOOD.mid],
    [x - 2, y - 2, width + 4, 1, WOOD.hi], [x - 2, y - 2, 1, height + 4, WOOD.light],
    [x - 2, y + height + 1, width + 4, 1, WOOD.dark], [x + width + 1, y - 1, 1, height + 2, WOOD.dark],
    [x - 1, y - 1, width + 2, height + 2, WOOD.deep],
    [x, y, width, height, "#413036"],
  );
  return pixels;
}

// 벽난로: 벽돌 굴뚝과 몸체, 윗면·앞면이 있는 나무 선반과 갈랜드, 돌 테두리 아치 화구, 돌 바닥판.
const [FIRE_X, , FIRE_WIDTH] = px(FIXTURES.fireplace);
const [BOX_X, , BOX_WIDTH] = px(FIXTURES.firebox);
const MANTEL_Y = 9;
function bricks(left: number, right: number, top: number, bottom: number): Pixel[] {
  const pixels: Pixel[] = [[left, top, right - left, bottom - top, BRICK.mortar]];
  for (let y = top, row = 0; y < bottom; y += 4, row++) {
    for (let x = left - (row % 2 ? 4 : 0), i = 0; x < right; x += 8, i++) {
      const start = Math.max(left, x);
      const end = Math.min(right, x + 7);
      if (end <= start) continue;
      const kind = (row * 5 + i * 3) % 7;
      const body = kind === 0 ? BRICK.dark : kind === 3 ? BRICK.alt : BRICK.mid;
      pixels.push([start, y, end - start, Math.min(3, bottom - y), body], [start, y, end - start, 1, kind === 5 ? BRICK.hi : BRICK.light]);
    }
  }
  return pixels;
}
function fireplacePixels(): Pixel[] {
  const right = FIRE_X + FIRE_WIDTH;
  const pixels: Pixel[] = [
    // 굴뚝(선반 위)과 몸체. 튀어나온 면의 오른쪽 옆면은 어둡고 왼쪽 모서리는 밝다.
    [right - 7, 0, 2, MANTEL_Y, WALL.shadow], [right + 1, MANTEL_Y, 1, WALL_BOTTOM - MANTEL_Y - 4, WALL.shadow],
    ...bricks(FIRE_X + 8, right - 8, 0, MANTEL_Y),
    ...bricks(FIRE_X, right, MANTEL_Y, WALL_BOTTOM - 4),
    [FIRE_X + 8, 0, 1, MANTEL_Y, BRICK.hi], [right - 9, 0, 1, MANTEL_Y, BRICK.dark],
    [FIRE_X, MANTEL_Y, 1, WALL_BOTTOM - MANTEL_Y - 4, BRICK.hi], [right - 1, MANTEL_Y, 1, WALL_BOTTOM - MANTEL_Y - 4, BRICK.dark],
  ];
  // 화구: 돌 테두리(맨 위 쐐기돌), 둥근 아치, 어두운 안쪽과 그 안 벽돌, 장작과 받침, 불.
  const top = 22;
  pixels.push(
    [BOX_X - 4, top - 3, BOX_WIDTH + 8, WALL_BOTTOM - 4 - top + 3, STONE.mid],
    [BOX_X - 4, top - 3, BOX_WIDTH + 8, 1, STONE.hi], [BOX_X - 4, top - 3, 1, WALL_BOTTOM - top - 1, STONE.light],
    [BOX_X + BOX_WIDTH + 3, top - 2, 1, WALL_BOTTOM - top - 2, STONE.dark],
    [BOX_X - 4, top + 6, 4, 1, STONE.dark], [BOX_X + BOX_WIDTH, top + 6, 4, 1, STONE.dark],
    [BOX_X - 4, top + 14, 4, 1, STONE.dark], [BOX_X + BOX_WIDTH, top + 14, 4, 1, STONE.dark],
    [BOX_X + 6, top - 3, 1, 3, STONE.dark], [BOX_X + 25, top - 3, 1, 3, STONE.dark],
    [BOX_X, top, BOX_WIDTH, WALL_BOTTOM - 4 - top, INK],
    [BOX_X + 2, top + 2, BOX_WIDTH - 4, 12, "#37282d"],
    [BOX_X + 13, top - 4, 6, 5, STONE.light], [BOX_X + 13, top - 4, 6, 1, STONE.hi], [BOX_X + 18, top - 3, 1, 4, STONE.dark],
    // 아치 모서리
    [BOX_X, top, 3, 1, STONE.mid], [BOX_X, top + 1, 1, 2, STONE.mid], [BOX_X + 1, top + 1, 1, 1, STONE.mid],
    [BOX_X + BOX_WIDTH - 3, top, 3, 1, STONE.dark], [BOX_X + BOX_WIDTH - 1, top + 1, 1, 2, STONE.dark], [BOX_X + BOX_WIDTH - 2, top + 1, 1, 1, STONE.dark],
  );
  for (let y = top + 3; y < top + 14; y += 4) pixels.push([BOX_X + 2, y, BOX_WIDTH - 4, 1, "#432932"]);
  pixels.push(
    [BOX_X + 4, top + 12, BOX_WIDTH - 8, 4, "#432932"],
    [BOX_X + 9, 38, 14, 2, "#62423a"], [BOX_X + 9, 38, 14, 1, "#765044"], [BOX_X + 21, 38, 2, 2, WOOD.hi],
    [BOX_X + 6, 40, 20, 3, "#765044"], [BOX_X + 6, 40, 20, 1, WOOD.mid],
    [BOX_X + 6, 40, 2, 3, WOOD.hi], [BOX_X + 24, 40, 2, 3, WOOD.light],
    [BOX_X + 4, 43, BOX_WIDTH - 8, 1, "#a14f40"],
    ...FLAME,
  );
  // 돌 바닥판: 윗면(밝음)과 앞면, 이음매.
  pixels.push(
    [FIRE_X - 6, WALL_BOTTOM - 4, FIRE_WIDTH + 12, 2, STONE.light], [FIRE_X - 6, WALL_BOTTOM - 4, FIRE_WIDTH + 12, 1, STONE.hi],
    [FIRE_X - 6, WALL_BOTTOM - 2, FIRE_WIDTH + 12, 2, STONE.mid], [FIRE_X - 6, WALL_BOTTOM - 1, FIRE_WIDTH + 12, 1, STONE.dark],
  );
  for (let x = FIRE_X + 6; x < right + 6; x += 16) pixels.push([x, WALL_BOTTOM - 2, 1, 2, STONE.dark]);
  // 선반: 윗면(밝음)·앞면·벽돌에 진 그림자, 양 끝 받침.
  pixels.push(
    [FIRE_X - 4, MANTEL_Y + 6, FIRE_WIDTH + 8, 1, "#432e30"],
    [FIRE_X + 2, MANTEL_Y + 6, 4, 4, WOOD.dark], [FIRE_X + 2, MANTEL_Y + 6, 1, 4, WOOD.mid], [FIRE_X + 2, MANTEL_Y + 10, 4, 1, "#432e30"],
    [right - 6, MANTEL_Y + 6, 4, 4, WOOD.dark], [right - 6, MANTEL_Y + 6, 1, 4, WOOD.mid], [right - 6, MANTEL_Y + 10, 4, 1, "#432e30"],
    [FIRE_X - 4, MANTEL_Y, FIRE_WIDTH + 8, 1, WOOD.hi], [FIRE_X - 4, MANTEL_Y + 1, FIRE_WIDTH + 8, 2, WOOD.light],
    [FIRE_X - 4, MANTEL_Y + 3, FIRE_WIDTH + 8, 2, WOOD.mid], [FIRE_X - 4, MANTEL_Y + 5, FIRE_WIDTH + 8, 1, WOOD.dark],
    [FIRE_X - 4, MANTEL_Y, 1, 6, WOOD.light], [right + 3, MANTEL_Y, 1, 6, WOOD.deep],
  );
  // 갈랜드: 선반 윗면에 얹은 잎 뭉치와 작은 불빛, 군데군데 앞면으로 늘어진 잎.
  for (let x = FIRE_X - 2, i = 0; x < right + 1; x += 3, i++) {
    pixels.push([x, MANTEL_Y - 2, 3, 3, i % 2 ? GREEN.mid : GREEN.dark], [x + (i % 2), MANTEL_Y - 3, 1, 1, GREEN.light], [x + 2, MANTEL_Y, 1, 1, GREEN.deep]);
  }
  for (let x = FIRE_X + 6; x < right - 4; x += 16) pixels.push([x, MANTEL_Y + 1, 3, 2, GREEN.mid], [x + 1, MANTEL_Y + 3, 1, 1, GREEN.dark]);
  for (let x = FIRE_X + 2, i = 0; x < right; x += 10, i++) pixels.push([x, MANTEL_Y - 2, 1, 1, [GOLD.mid, CLAY.light, TEAL.hi][i % 3]!]);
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
export const FLAME_LEFT: Pixel[] = [
  [BOX_X + 15, 31, 1, 1, FIRE.EMBER], [BOX_X + 14, 31, 1, 1, FIRE.RED], [BOX_X + 13, 32, 1, 1, FIRE.RED],
  [BOX_X + 20, 32, 1, 1, FIRE.EMBER], [BOX_X + 18, 32, 1, 1, FIRE.RED], [BOX_X + 15, 36, 1, 1, FIRE.CORE],
];
export const FLAME_RIGHT: Pixel[] = [
  [BOX_X + 15, 31, 1, 1, FIRE.EMBER], [BOX_X + 16, 31, 1, 1, FIRE.RED], [BOX_X + 21, 32, 1, 1, FIRE.RED],
  [BOX_X + 10, 33, 1, 1, FIRE.EMBER], [BOX_X + 22, 33, 1, 1, FIRE.RED], [BOX_X + 17, 36, 1, 1, FIRE.CORE],
];
export const SPARKS: ReadonlyArray<readonly [number, number, string, number]> = [
  [BOX_X + 12, 32, "#e28a53", 0], [BOX_X + 19, 31, "#f4af5f", 1.4],
];

// 양말(12×16): 선반 앞면의 금색 고리에 건다. 윤곽은 INK로 둘러 벽돌 위에서도 또렷하다.
// F·S: 양말 색(밝은·어두운), W·w: 흰 털(밝은·그늘), h: 뒤꿈치·발끝 덧댄 천, o: 윤곽, *: 내 양말 표시(금색).
const STOCKING = [
  ".oooooooooo.",
  "oWWWWWWWWwwo",
  "oWWWW*WWwwwo",
  "owWwWwWwwwwo",
  ".oooooooooo.",
  "..oFFFFFSo..",
  "..oFFFFFSo..",
  "..oFFFFFSo..",
  "..oFFFFFSo..",
  "..ohFFFFFSo.",
  "..ohFFFFFFSo",
  ".ohhFFFFFFSo",
  ".ohFFFFFFhho",
  ".oFFFFFFhhho",
  "..oSSSSShho.",
  "...ooooooo..",
];
const STOCKING_TOP = MANTEL_Y + 7;

// id: 양말 주인(참여자 ID). 화면은 양말마다 따로 묶어 그 주인을 표시한다.
export type MapStocking = { id: string; color: HeroColor; own: boolean };

// 선반 slot번째 칸에 건 양말 하나(고리와 양말).
export function stockingPixels({ color, own }: MapStocking, slot: number): Pixel[] {
  const x = STOCKING_COLUMNS[slot]! * TILE + 2;
  const [light, dark] = HERO_COLORS[color].tint;
  return [
    [x + 5, MANTEL_Y + 5, 2, 2, GOLD.dark],
    [x + 5, MANTEL_Y + 5, 1, 1, GOLD.mid],
    ...sprite(STOCKING, { F: light, S: dark, W: PAPER, w: CREAM, h: CREAM, o: INK, "*": own ? GOLD.dark : PAPER }, x, STOCKING_TOP),
  ];
}

// 선물 자리: 붉은 리본 테두리를 두른 초록 누빔 천(평평함, 앞 가장자리 1픽셀 두께)과 뒤쪽 가장자리의 금색 나비매듭.
// 남긴 상자(SLOTS.gifts)가 그 위에 쌓이고, 상자가 없어도 자리가 보인다.
function giftCloth(): Pixel[] {
  const [x, y, width] = px(FIXTURES.gifts);
  const top = y - 1;
  const pixels: Pixel[] = [
    [x + 1, top, width - 2, 16, ROSE.deep],
    [x + 1, top, width - 2, 15, ROSE.mid], [x + 1, top, width - 2, 1, ROSE.light],
    [x + 4, top + 3, width - 8, 9, GREEN.mid], [x + 4, top + 3, width - 8, 1, GREEN.dark], [x + 4, top + 3, 1, 9, GREEN.dark],
  ];
  // 체크무늬: 어두운 세로·가로 줄이 만나는 곳은 더 어둡다.
  for (let dx = 4; dx < width - 9; dx += 8) pixels.push([x + 4 + dx, top + 4, 2, 8, GREEN.dark]);
  for (let dy = 3; dy < 9; dy += 4) {
    pixels.push([x + 5, top + 3 + dy, width - 9, 1, GREEN.dark]);
    for (let dx = 4; dx < width - 9; dx += 8) pixels.push([x + 4 + dx, top + 3 + dy, 2, 1, GREEN.deep]);
  }
  const mid = x + width / 2;
  pixels.push(...sprite(
    [
      ".oo.....oo.",
      "oGGo...oGGo",
      "oGYGo.oGYGo",
      ".oGGoooGGo.",
      "oGGoGYGoGGo",
      "oo.oGGGo.oo",
      "....ooo....",
    ],
    { o: INK, G: GOLD.dark, Y: GOLD.light },
    mid - 5, top - 4,
  ));
  return pixels;
}

// 깔개: 평평하다. 앞(아래) 가장자리에만 1픽셀 두께, 짧은 두 끝(왼쪽·오른쪽)에 술. 무늬는 16픽셀마다 되풀이한다.
function rug(): Pixel[] {
  const [x0, y0, w0, h0] = px(FIXTURES.rug);
  const x = x0 + 3;
  const y = y0 + 2;
  const width = w0 - 6;
  const height = h0 - 5;
  const pixels: Pixel[] = [
    [x, y, width, height + 1, ROSE.deep],
    [x, y, width, height, ROSE.dark],
    [x + 2, y + 2, width - 4, height - 4, ROSE.light],
    [x + 3, y + 3, width - 6, height - 6, ROSE.dark],
    [x + 5, y + 5, width - 10, height - 10, ROSE.mid],
  ];
  for (let fx = x + 4; fx < x + width - 4; fx += 4) pixels.push([fx, y + 1, 2, 1, GOLD.dark], [fx, y + height - 2, 2, 1, GOLD.dark]);
  const cy = y + Math.floor(height / 2);
  for (let k = 0, cx = x + 13; cx < x + width - 8; k++, cx += 16) {
    const radius = k % 2 ? 3 : 6;
    for (let dy = -radius; dy <= radius; dy++) {
      const half = radius - Math.abs(dy);
      pixels.push([cx - half, cy + dy, 2 * half + 1, 1, k % 2 ? GOLD.dark : ROSE.light]);
    }
    if (k % 2 === 0) {
      for (let dy = -3; dy <= 3; dy++) {
        const half = 3 - Math.abs(dy);
        pixels.push([cx - half, cy + dy, 2 * half + 1, 1, ROSE.dark]);
      }
      pixels.push([cx, cy - 1, 1, 3, GOLD.dark], [cx - 1, cy, 3, 1, GOLD.dark], [cx, cy, 1, 1, GOLD.light]);
    }
  }
  for (let fy = y + 1; fy < y + height; fy += 2) pixels.push([x - 2, fy, 2, 1, CREAM], [x + width, fy, 2, 1, CREAM]);
  return pixels;
}

// 트리: 장식 좌표(예전 거실 그림의 TREE_BOUNDS)를 그대로 쓰도록 TREE_OFFSET만큼 옮겨 그린다.
// 세 층 가지를 아래층부터 칠하고, 윗층 가장자리가 아래층에 드리운 그늘을 먼저 깐다. 층마다 왼쪽이 밝고 오른쪽이 어둡다.
const TREE_TIERS = [[38, 62], [56, 82], [74, 102]] as const;
// 층마다 위는 좁고 아래로 벌어지되, 어느 줄에서도 장식 범위(treeHalfWidth)보다 두 칸 넓어 지도 장식 그림(5×5)의 테두리까지 잎 위에 놓인다.
const tierHalf = (y: number, top: number, bottom: number) => Math.min(23, treeHalfWidth(y) + 2 + Math.round((4 * (y - top)) / (bottom - top - 1)));
function treePixels(): Pixel[] {
  const pixels: Pixel[] = [];
  const cx = TREE_BOUNDS.apexX + TREE_OFFSET.x;
  const [, lastBottom] = TREE_TIERS.at(-1)!;
  const base = lastBottom + TREE_OFFSET.y;
  // 바닥 그림자, 치마(평평한 천), 줄기
  pixels.push(
    [cx - 18, base + 3, 40, 4, SHADOW],
    [cx - 18, base - 1, 36, 1, ROSE.dark], [cx - 21, base, 42, 5, ROSE.dark], [cx - 19, base + 5, 38, 1, ROSE.deep],
    [cx - 20, base, 40, 4, ROSE.mid], [cx - 17, base - 1, 34, 1, ROSE.light],
  );
  for (let x = cx - 18; x < cx + 18; x += 4) pixels.push([x, base + 3, 2, 1, PAPER]);
  pixels.push([cx - 4, base - 4, 8, 6, INK], [cx - 3, base - 4, 6, 5, WOOD.dark], [cx - 3, base - 4, 2, 5, WOOD.mid]);
  for (let tier = TREE_TIERS.length - 1; tier >= 0; tier--) {
    const [top, bottom] = TREE_TIERS[tier]!;
    for (let y = top; y < bottom; y++) {
      const half = tierHalf(y, top, bottom);
      const row = y + TREE_OFFSET.y;
      const lit = Math.ceil(half * 0.7);
      pixels.push(
        [cx - half - 1, row, 2 * half + 2, 1, INK],
        [cx - half, row, 2 * half, 1, GREEN.mid],
        [cx - half, row, lit, 1, GREEN.light],
        [cx + Math.floor(half * 0.4), row, half - Math.floor(half * 0.4), 1, GREEN.dark],
      );
      // 잎 결: 몇 줄마다 비스듬한 짧은 획(밝은 쪽은 더 밝게, 어두운 쪽은 더 어둡게).
      if ((y - top) % 4 === 2 && half > 3) {
        for (let x = cx - half + 2 + ((y >> 2) % 3); x < cx + half - 2; x += 6) {
          const fill = x < cx - half / 3 ? GREEN.hi : x < cx + half / 3 ? GREEN.light : GREEN.deep;
          pixels.push([x, row, 2, 1, fill], [x + 1, row + 1, 1, 1, fill]);
        }
      }
    }
    // 가지 끝: 아래 가장자리를 톱니로 끊는다.
    const half = tierHalf(bottom - 1, top, bottom);
    const row = bottom + TREE_OFFSET.y;
    pixels.push([cx - half - 1, row, 2 * half + 2, 1, INK]);
    for (let x = cx - half; x < cx + half - 1; x += 4) {
      const tip = x < cx - 2 ? GREEN.light : x < cx + half / 2 ? GREEN.mid : GREEN.dark;
      pixels.push([x, row, 2, 1, tip], [x, row + 1, 2, 1, INK]);
    }
    // 이 층이 바로 아래층 윗부분에 드리운 그늘(다음 반복에서 이 층보다 먼저 칠해지도록 아래층 칠 뒤, 이 층 칠 앞에 넣는다).
    if (tier > 0) {
      const [, upperBottom] = TREE_TIERS[tier - 1]!;
      for (let y = upperBottom + 1; y < upperBottom + 3 && y < bottom; y++) {
        const shade = tierHalf(y, top, bottom);
        pixels.push([cx - shade, y + TREE_OFFSET.y, 2 * shade, 1, GREEN.deep]);
      }
    }
  }
  pixels.push(...sprite(
    [
      "...o...",
      "..oYo..",
      "ooyYyoo",
      "oyyyyyo",
      ".oyyyo.",
      ".oyoyo.",
      ".oo.oo.",
    ],
    { o: INK, y: GOLD.mid, Y: GOLD.hi },
    cx - 3, 5,
  ));
  return pixels;
}

// 화분: 둥근 테두리(윗면)와 흙, 아래로 좁아지는 몸통, 위로 넘치는 잎.
function plant(): Pixel[] {
  const [x, y] = px(FIXTURES.plant);
  return [
    castShadow(x + 3, y + 7, 10, 7),
    ...sprite(
      [
        "......oo........",
        ".....oGgo..oo...",
        "..oo.oGgo.oGgo..",
        ".oGgooGgo.oGgdo.",
        ".oGggoGgooGgddo.",
        "..oGgdoGooggdo..",
        "...ogddoGogddo..",
        ".oo.oddoGoddooo.",
        "oGgooodoGodoGdo.",
        "oGgggdoogoodgddo",
        ".oggddoogodddoo.",
        "..ooddoogoddo...",
        "..ooooooooooooo.",
        "..oLLLLLLLLLLMo.",
        "..oMeeeeeeeeeMo.",
        "...oLMMMMMMMDo..",
        "...oLMMMMMMMDo..",
        "....oLMMMMMDo...",
        "....oLMMMMMDo...",
        ".....ooooooo....",
      ],
      { o: INK, G: GREEN.hi, g: GREEN.light, d: GREEN.mid, L: CLAY.light, M: CLAY.mid, D: CLAY.dark, e: "#432e30" },
      x, y - 5,
    ),
  ];
}

// 옷장(32×40): 왼쪽 벽에 붙어 이쪽(아래)을 보는 키 큰 두 문짜리 나무 옷장. 자리(2×2칸)보다 8픽셀 높아 위 칸에 선 캐릭터의 발을
// 가린다(그 캐릭터는 옷장 뒤에 선다). 윗면이 밝은 처마, 문마다 들어간 판 두 개(그늘진 위·왼쪽, 빛 받는 아래·오른쪽),
// 문틈 양옆 금색 손잡이, 아래 서랍 하나(손잡이 둘), 받침과 짧은 다리 둘. 문틈으로 목도리 끝(ROSE)이 늘어져 옷장임을 알린다.
// o: 윤곽, H·L·M·D·E: 나무(밝은 쪽부터), K: 손잡이, R·r: 목도리(밝은·어두운).
const WARDROBE = [
  "..oooooooooooooooooooooooooooo..",
  ".oHHHHHHHHHHHHHHHHHHHHHHHHHHHHo.",
  "oHLLLLLLLLLLLLLLLLLLLLLLLLLLLLLo",
  "oLMMMMMMMMMMMMMMMMMMMMMMMMMMMMDo",
  "oooooooooooooooooooooooooooooooo",
  ".oLMMMMMMMMMMMMDLMMMMMMMMMMMMDo.",
  ".oLMDDDDDDDDDDMDLMDDDDDDDDDDMDo.",
  ".oLMDMMMMMMMMLMDLMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMDLMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMDLMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMDLMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMDLMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMDLMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMDLMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMDLMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMDLMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMDLMDMMMMMMMMLMDo.",
  ".oLMDLLLLLLLLLMDLMDLLLLLLLLLMDo.",
  ".oLMMMMMMMMMMMKDLKMMMMMMMMMMMDo.",
  ".oLMMMMMMMMMMMMRrMMMMMMMMMMMMDo.",
  ".oLMDDDDDDDDDDMRrMDDDDDDDDDDMDo.",
  ".oLMDMMMMMMMMLMRrMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMRrMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMrRMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMrRMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMRrMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMRRMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMDLMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMDLMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMDLMDMMMMMMMMLMDo.",
  ".oLMDMMMMMMMMLMDLMDMMMMMMMMLMDo.",
  ".oLMDLLLLLLLLLMDLMDLLLLLLLLLMDo.",
  ".oLMMMMMMMMMMMMDLMMMMMMMMMMMMDo.",
  ".oLDDDDDDDDDDDDDDDDDDDDDDDDDDDo.",
  ".oLMMMMMMMMMMMMKKMMMMMMMMMMMMDo.",
  ".oLLLLLLLLLLLLLLLLLLLLLLLLLLLDo.",
  ".oEEEEEEEEEEEEEEEEEEEEEEEEEEEEo.",
  ".oooooooooooooooooooooooooooooo.",
  ".oLDo......................oLDo.",
  "..oo........................oo..",
];
function wardrobe(): Pixel[] {
  const [x, y, , height] = px(FIXTURES.wardrobe);
  const top = y + height - WARDROBE.length;
  return [
    castShadow(x + 1, y + height - 8, 30, 8),
    ...sprite(WARDROBE, {
      o: INK, H: WOOD.hi, L: WOOD.light, M: WOOD.mid, D: WOOD.dark, E: WOOD.deep, K: GOLD.mid, R: ROSE.light, r: ROSE.mid,
    }, x, top),
  ];
}

// 안락의자(32×26): 이쪽(아래)을 보고 앉는 의자. 위가 둥근 등받이(세로 골 누빔),
// 둥글게 말린 양 팔걸이(앞면에 소용돌이), 도톰한 방석(윗면·앞면), 받침, 받침 아래 나무 다리 둘.
// o: 윤곽, H·L·M·D·E: 천(밝은 쪽부터), K·k·d: 다리(밝은 쪽부터).
const ARMCHAIR = [
  "........oooHHHHHHHHHHooo........",
  ".......oHHHHHHHHHHHHHHHHo.......",
  "......oHLLHLLLLLLLLLLHMMHo......",
  ".....oHLLLMHLLLMHLLLMHLMMHo.....",
  "....oHLLLLMHLLLMHLLLMHLLMMHo....",
  "....oLLLLLMHLLLMHLLLMHLLMMMo....",
  "....oLLLLLMHLLLMHLLLMHLLMMMo....",
  "...oHLLLLLMHLLLMHLLLMHLLLMMHo...",
  "..ooHELLLLMHLLLMHLLLMHLLMMELoo..",
  ".oHHHHHELLMHLLLMHLLLMHLLELLLLLo.",
  ".oLLLLLELLMHLLLMHLLLMHLLEMMMMMo.",
  "oLLLLLLLELMHLLLMHLLLMHLEMMMMMMMo",
  "oMMDDDMMEDDDDDDDDDDDDDDEDDEEEDDo",
  "oMDHLLDMEHHHHHHHHHHHHHHEDELMMEDo",
  "oMDLDLDMELLLLLLLLLLLLLLEDEMEMEDo",
  "oMDLLLDMELLLLLLLLLLLLLLEDEMMMEDo",
  "oMMDDDMMELLLLLLLLLLLLLLEDDEEEDDo",
  "oMMMMMMMEDDDDDDDDDDDDDDEDDDDDDDo",
  "oDMMMMMDEMMMMMMMMMMMMMMEEDDDDDEo",
  ".oMMMMMEMMMMMMMMMMMMMMDDEDDDDDo.",
  ".oEEDEEDDEEEEEEEEEEEEEEDDEEEEEo.",
  "..oEEEEEEEEEEEEEEEEEEEEEEEEEEo..",
  "...oKkdooooooooooooooooooKkdo...",
  "...oKkdo................oKkdo...",
  "...oKkdo................oKkdo...",
  "....ooo..................ooo....",
];
function armchair(): Pixel[] {
  const [x, y] = px(FIXTURES.armchair);
  return [
    castShadow(x + 1, y + 2, 30, 13),
    ...sprite(ARMCHAIR, {
      o: INK, H: TEAL.hi, L: TEAL.light, M: TEAL.mid, D: TEAL.dark, E: TEAL.deep,
      K: WOOD.light, k: WOOD.mid, d: WOOD.deep,
    }, x, y - 10),
  ];
}

// 소파: 벽난로를 보고 놓여 등받이 뒷면이 이쪽을 본다. 위쪽에 방석 윗면이 조금, 등받이 윗면, 큰 뒷면, 양 끝 팔걸이.
function sofa(): Pixel[] {
  const [x, y, width] = px(FIXTURES.sofa);
  const pixels: Pixel[] = [
    castShadow(x, y, width, 15),
    ...outline(x + 1, y - 8, 8, 22), ...outline(x + width - 9, y - 8, 8, 22), ...outline(x + 8, y - 6, width - 16, 20),
    // 방석 윗면(등받이 너머, 그늘), 등받이 쿠션 세 개의 둥근 윗면, 등받이 뒷면
    [x + 8, y - 6, width - 16, 3, ROSE.dark],
    [x + 8, y - 3, width - 16, 3, ROSE.light], [x + 8, y, width - 16, 12, ROSE.mid], [x + 8, y + 11, width - 16, 3, ROSE.dark],
    // 팔걸이: 윗면과 바깥 앞면
    [x + 1, y - 8, 8, 1, ROSE.hi], [x + 1, y - 7, 8, 3, ROSE.light], [x + 1, y - 4, 8, 18, ROSE.mid], [x + 8, y - 4, 1, 18, ROSE.dark],
    [x + width - 9, y - 8, 8, 1, ROSE.hi], [x + width - 9, y - 7, 8, 3, ROSE.light], [x + width - 9, y - 4, 8, 18, ROSE.dark], [x + width - 2, y - 4, 1, 18, ROSE.deep],
    [x + 1, y + 12, 8, 2, ROSE.dark], [x + width - 9, y + 12, 8, 2, ROSE.deep],
    [x + 3, y + 15, 2, 1, INK], [x + width - 5, y + 15, 2, 1, INK],
  ];
  // 등받이 쿠션: 위가 둥글고 왼쪽 위가 밝다. 쿠션 사이는 깊게 파이고, 뒷면에는 쿠션마다 누빔 단추.
  for (let cushion = x + 8; cushion < x + width - 9; cushion += 16) {
    pixels.push(
      [cushion + 1, y - 4, 14, 1, INK], [cushion + 2, y - 4, 12, 1, ROSE.hi], [cushion + 1, y - 3, 1, 1, ROSE.hi],
      [cushion + 14, y - 3, 1, 3, ROSE.mid], [cushion, y - 3, 1, 3, ROSE.dark], [cushion + 15, y - 3, 1, 3, ROSE.dark],
      [cushion + 7, y + 5, 2, 1, ROSE.dark],
    );
    if (cushion > x + 8) pixels.push([cushion, y, 1, 11, ROSE.dark]);
  }
  return pixels;
}

// 스탠드: 서랍 하나 달린 작은 탁자(윗면·앞면) 위에 등갓이 노란 스탠드.
function sideTable(): Pixel[] {
  const [x, y] = px(FIXTURES.sideTable);
  return [
    castShadow(x + 1, y + 1, 14, 14),
    ...outline(x + 1, y + 1, 14, 13), ...outline(x + 6, y - 3, 4, 4), ...outline(x + 7, y - 11, 2, 8), ...outline(x + 3, y - 20, 10, 9),
    // 탁자
    [x + 1, y + 1, 14, 1, WOOD.hi], [x + 1, y + 2, 14, 2, WOOD.light], [x + 1, y + 4, 14, 9, WOOD.mid], [x + 14, y + 4, 1, 9, WOOD.dark],
    [x + 2, y + 6, 11, 4, WOOD.dark], [x + 3, y + 7, 9, 2, WOOD.mid], [x + 7, y + 7, 2, 1, GOLD.mid],
    [x + 1, y + 13, 14, 1, WOOD.deep], [x + 2, y + 14, 2, 1, INK], [x + 12, y + 14, 2, 1, INK],
    // 받침과 기둥
    [x + 6, y - 3, 4, 4, GOLD.deep], [x + 6, y - 3, 4, 1, GOLD.dark], [x + 7, y - 11, 2, 8, GOLD.deep], [x + 7, y - 11, 1, 8, GOLD.dark],
    // 등갓: 위가 좁은 사다리꼴, 왼쪽이 밝다.
    ...sprite(
      [
        "..oooooo..",
        ".oYYyyyso.",
        ".oYyyyyso.",
        "oYyyyyyyso",
        "oYyyyyyyso",
        "oyyyyyysso",
        "oyyyyyysso",
        "ossssssddo",
        "oooooooooo",
      ],
      { o: INK, Y: GOLD.hi, y: GOLD.light, s: "#f2bd7f", d: "#d99c69" },
      x + 3, y - 20,
    ),
    [x + 5, y - 12, 6, 1, GOLD.hi],
  ];
}

// 장작 바구니(32×30): 낮은 엮은 바구니(테두리 윗면, 엮음 몸통) 위로 쪼갠 장작이 세 단으로 쌓여 있다.
// 이쪽을 보는 마구리는 굵기가 제각각이고, 둘은 길게 누웠으며, 하나는 쪼갠 채 세워 두었다.
// 맨 앞 단(길게 누운 굵은 장작과 가는 장작)은 바구니 테두리 위에 온전히 올라 있어 테두리에 가리지 않는다.
// o: 윤곽, B·b·k: 껍질(밝은·면·어두운), P: 밝은 단면, r: 나이테·심, W·w·m·d·e: 바구니 엮음(밝은 쪽부터).
const LOG_BASKET = [
  "................................",
  "................................",
  "....oooooooooooooooooooooo......",
  "...oBBBBBBBBBBBBBBBBBBBPPBo.....",
  "...obooooobbkbbbbbbkbbPrrPo.....",
  "...ooBBBBBobbbbkbbbboooooro.....",
  "...oBBPPPBkobbooobkboBBBooo.....",
  "..oBBPrrrPkkooBBBookoPPPBBoo....",
  "..oBPrPPPrPkoBPPPkoooPPPPkko....",
  "..oBPrPrPrPoBPrPrPkoorrrPPkoo...",
  "..oBPrPPPrPoBPPrPPkooPPrrPPko...",
  "..oBBPrrrPkoBPrPrPkooPPPrPPko...",
  "...okkPPPkkookPPPko.orPPrPPko...",
  "...oooooooooooooooooooooooooo...",
  "..oBPPBkBBBBBBBBBBBBBooo........",
  ".oBPrrPkbbkbbbbbbkbbboooooo.....",
  ".oPrPPrPbbbbbkbbbbbbkoooBBBo....",
  ".oPrPPrPbkbbbbbbkbbbbooBBPkko...",
  ".okPrrPkbbbbkbbbbbbkbooBPrPko...",
  "..okPPkkkkkkkkkkkkkkkooBkPkko...",
  "oooooooooooooooooooooooooooooooo",
  "oWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWo",
  "owwwdwwwdwwwdwwwdwwwdwwwdwwwdweo",
  "ommmemmmemmmemmmemmmemmmemmmemeo",
  "owdwwwdwwwdwwwdwwwdwwwdwwwdwwwdo",
  "omemmmemmmemmmemmmemmmemmmemmmeo",
  "owwwdwwwdwwwdwwwdwwwdwwwdwwwdwwo",
  "oeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeo",
  ".oooooooooooooooooooooooooooooo.",
  "................................",
];
function logs(): Pixel[] {
  const [x, y] = px(FIXTURES.logs);
  return [
    castShadow(x + 1, y + 4, 30, 11),
    ...sprite(LOG_BASKET, {
      o: INK, B: WOOD.light, b: WOOD.mid, k: WOOD.dark, P: WOOD.hi, r: WOOD.mid,
      W: WICKER.hi, w: WICKER.light, m: WICKER.mid, d: WICKER.dark, e: WICKER.deep,
    }, x, y - 14),
  ];
}

export const BACKDROP: readonly Pixel[] = [
  ...floor(), ...rug(), ...doormat(), ...giftCloth(), ...backWall(), ...windowPixels(), ...photoPixels(), ...fireplacePixels(), ...frontWall(),
];

// 키가 있는 바닥 물건. 앞뒤(depth)는 물건이 차지한 맨 아래 줄로 정해, 캐릭터가 위 줄에 서면 물건 뒤로, 아래 줄에 서면 앞으로 간다.
const prop = (fixture: Fixture, pixels: Pixel[]) => ({ fixture, depth: fixtureDepth(FIXTURES[fixture]), pixels });
export const PROPS: ReadonlyArray<{ fixture: Fixture; depth: number; pixels: readonly Pixel[] }> = [
  prop("tree", treePixels()),
  prop("plant", plant()),
  prop("wardrobe", wardrobe()),
  prop("armchair", armchair()),
  prop("sofa", sofa()),
  prop("sideTable", sideTable()),
  prop("logs", logs()),
];
