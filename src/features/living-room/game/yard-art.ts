import { sprite, type Pixel } from "./pixels.ts";
import { CLAY, CREAM, GOLD, GREEN, INK, NIGHT, outline, PAPER, ROSE, STONE, TEAL, WOOD } from "./room-art.ts";
import { fixtureDepth, TILE, VIEW, WALL_ROWS, YARD, YARD_FIXTURES, type Direction, type Rect, type YardFixture } from "./room-map.ts";

// 앞마당 지도 전체의 픽셀 그림(256×256, #118). 그리는 규칙은 ART.md(마당 절)에 있고 색은 거실과 같은 팔레트다.
// 바닥 눈·집 바깥벽·현관문·옆 울타리는 한 장(YARD_BACKDROP)이고, 키가 있는 물건과 앞 울타리는 줄마다 앞뒤가 정해지는 층(YARD_PROPS)이다.

const WIDTH = YARD.size.width;
const HEIGHT = YARD.size.height;
const WALL_BOTTOM = WALL_ROWS * TILE;
const FENCE_TOP = HEIGHT - TILE;
// 눈 바닥의 단: 바탕, 볼록한 눈 더미의 밝은 윗면, 그늘. 물건 그림자는 눈 위라 갈색(SHADOW) 대신 눈의 가장 어두운 단이다.
const SNOW = { hi: NIGHT.snow, base: NIGHT.drift, shade: TEAL.hi, deep: TEAL.light } as const;

const px = (rect: Rect): [number, number, number, number] => [rect.x * TILE, rect.y * TILE, rect.width * TILE, rect.height * TILE];
const snowShadow = (x: number, y: number, width: number, height: number): Pixel => [x + 2, y + 2, width, height, SNOW.deep];

// 눈 바닥: 바탕 위에 낮은 눈 더미(밝은 윗줄과 그늘 아랫줄)를 엇갈려 흩뿌린다. 대비는 물건보다 낮다.
function ground(): Pixel[] {
  const pixels: Pixel[] = [[0, WALL_BOTTOM, WIDTH, HEIGHT - WALL_BOTTOM, SNOW.base]];
  for (let y = WALL_BOTTOM + 6, row = 0; y < FENCE_TOP; y += 9, row++) {
    for (let x = (row * 13) % 29, i = 0; x < WIDTH - 6; x += 23 + ((row + i) % 3) * 6, i++) {
      const length = 4 + ((row * 3 + i) % 3) * 2;
      pixels.push([x, y, length, 1, SNOW.hi], [x + 1, y + 1, length, 1, SNOW.shade]);
    }
  }
  return pixels;
}

// 현관문에서 대문까지 눈에 반쯤 묻힌 디딤돌 길. 돌마다 윗면이 밝고 앞 가장자리가 어둡고, 윗가장자리에 눈이 얹혀 있다.
function path(): Pixel[] {
  const x0 = YARD_FIXTURES.door.x * TILE;
  const pixels: Pixel[] = [];
  for (let y = WALL_BOTTOM + 4, row = 0; y < FENCE_TOP - 6; y += 10, row++) {
    for (const dx of row % 2 ? [2, 18] : [6, 20]) {
      const width = row % 2 ? 12 : 10;
      pixels.push(
        [x0 + dx, y, width, 6, STONE.mid], [x0 + dx, y + 5, width, 1, STONE.dark], [x0 + dx, y + 1, 1, 4, STONE.light],
        [x0 + dx + 1, y, width - 3, 2, SNOW.hi],
      );
    }
  }
  return pixels;
}

// 집 바깥벽(위 세 줄): 눈 쌓인 처마, 짙은 청록 판자벽, 돌 기초와 그 앞에 쌓인 눈. 양쪽 창은 거실 불빛으로 노랗고, 창 아래 눈에 그 빛이 번진다.
const HOUSE_WINDOWS = [50, 176] as const;
function houseWall(): Pixel[] {
  const pixels: Pixel[] = [
    [0, 0, WIDTH, 4, SNOW.hi], [0, 4, WIDTH, 1, SNOW.shade],
    [0, 5, WIDTH, 3, WOOD.deep], [0, 8, WIDTH, 1, INK],
  ];
  // 처마 끝 고드름
  for (let x = 5; x < WIDTH; x += 11 + (x % 3)) pixels.push([x, 9, 1, 2 + (x % 4), SNOW.hi]);
  for (let y = 9; y < WALL_BOTTOM - 6; y += 4) {
    pixels.push([0, y, WIDTH, 3, TEAL.dark], [0, y, WIDTH, 1, TEAL.mid], [0, y + 3, WIDTH, 1, TEAL.deep]);
  }
  pixels.push([0, WALL_BOTTOM - 6, WIDTH, 6, STONE.dark], [0, WALL_BOTTOM - 6, WIDTH, 1, STONE.mid]);
  for (let x = 3; x < WIDTH; x += 12) pixels.push([x, WALL_BOTTOM - 4, 1, 3, INK]);
  for (const wx of HOUSE_WINDOWS) {
    pixels.push(
      // 창 아래 눈에 번진 불빛(바닥 첫 줄)
      [wx + 2, WALL_BOTTOM, 28, 5, SNOW.hi], [wx + 6, WALL_BOTTOM + 5, 20, 3, SNOW.hi], [wx + 8, WALL_BOTTOM, 16, 3, CREAM],
      // 창틀·유리·창살·창턱의 눈
      [wx + 1, 14, 30, 24, TEAL.deep],
      [wx, 13, 30, 24, WOOD.mid], [wx, 13, 30, 1, WOOD.hi], [wx, 13, 1, 24, WOOD.light],
      [wx + 3, 16, 24, 18, GOLD.light], [wx + 3, 16, 24, 3, GOLD.hi], [wx + 3, 30, 24, 4, GOLD.mid],
      [wx + 14, 16, 2, 18, WOOD.dark], [wx + 3, 24, 24, 2, WOOD.dark],
      [wx - 2, 36, 34, 2, SNOW.hi], [wx - 2, 38, 34, 1, SNOW.shade],
    );
  }
  return pixels;
}

// 현관문: 나무 문틀 안의 붉은 문(판 두 개), 금색 손잡이, 초록 화환과 붉은 리본, 문 위 작은 등. 문 앞 돌 디딤판에 눈이 쓸려 있다.
function frontDoor(): Pixel[] {
  const [x, , width] = px(YARD_FIXTURES.door);
  const left = x + 4;
  const doorWidth = width - 8;
  return [
    [left - 3, 10, doorWidth + 6, WALL_BOTTOM - 10, WOOD.light], [left - 3, 10, doorWidth + 6, 1, WOOD.hi],
    [left + doorWidth + 2, 11, 1, WALL_BOTTOM - 11, WOOD.dark],
    [left, 13, doorWidth, WALL_BOTTOM - 13, ROSE.mid], [left, 13, doorWidth, 1, ROSE.hi], [left, 13, 1, WALL_BOTTOM - 13, ROSE.light],
    [left + 3, 26, doorWidth - 6, 7, ROSE.dark], [left + 3, 36, doorWidth - 6, 8, ROSE.dark],
    [left + 4, 27, doorWidth - 8, 5, ROSE.mid], [left + 4, 37, doorWidth - 8, 6, ROSE.mid],
    [left + doorWidth - 5, 33, 2, 2, GOLD.mid], [left + doorWidth - 5, 33, 1, 1, GOLD.hi],
    // 문 위 등
    [x + width / 2 - 2, 9, 4, 3, GOLD.hi],
    // 화환
    ...sprite(
      [
        "..gGGg..",
        ".gG..Gg.",
        "gG....Gg",
        "g......g",
        ".g....g.",
        "..gRRg..",
        "...RR...",
      ],
      { g: GREEN.mid, G: GREEN.hi, R: ROSE.hi },
      x + width / 2 - 4, 15,
    ),
    // 문 앞 디딤판
    [left - 4, WALL_BOTTOM, doorWidth + 8, 3, STONE.light], [left - 4, WALL_BOTTOM + 3, doorWidth + 8, 1, STONE.dark],
  ];
}

// 옆 울타리(맨 왼쪽·오른쪽 열): 위에서 내려다본 가로대 위로 기둥이 16픽셀마다 서고, 기둥 머리에 눈이 얹혀 있다.
function sideFences(): Pixel[] {
  const pixels: Pixel[] = [];
  for (const fixture of ["fenceLeft", "fenceRight"] as const) {
    const [x, y, , height] = px(YARD_FIXTURES[fixture]);
    const rail = x + 6;
    pixels.push([rail + 1, y, 3, height + 2, SNOW.deep], [rail, y, 3, height, WOOD.dark], [rail, y, 1, height, WOOD.mid]);
    for (let py = y + 4; py < y + height; py += 16) {
      pixels.push(
        ...outline(rail - 1, py, 5, 8),
        [rail - 1, py, 5, 8, WOOD.mid], [rail - 1, py, 1, 8, WOOD.light], [rail + 3, py, 1, 8, WOOD.deep],
        [rail - 1, py - 1, 5, 3, SNOW.hi],
      );
    }
  }
  return pixels;
}

// 가로등 아래 눈에 번진 둥근 불빛.
function lampGlow(): Pixel[] {
  const [x, y] = px(YARD_FIXTURES.lamp);
  const cx = x + 8;
  const cy = y + 12;
  const pixels: Pixel[] = [];
  for (let dy = -9; dy <= 9; dy++) {
    const half = Math.round(Math.sqrt(1 - (dy / 10) ** 2) * 22);
    pixels.push([cx - half, cy + dy, half * 2, 1, SNOW.hi]);
  }
  for (let dy = -4; dy <= 4; dy++) {
    const half = Math.round(Math.sqrt(1 - (dy / 5) ** 2) * 10);
    pixels.push([cx - half, cy + dy, half * 2, 1, CREAM]);
  }
  return pixels;
}

export const YARD_BACKDROP: readonly Pixel[] = [...ground(), ...lampGlow(), ...path(), ...houseWall(), ...frontDoor(), ...sideFences()];

// 앞 울타리(맨 아래 줄): 끝이 뾰족한 말뚝과 두 가로대, 말뚝 머리의 눈. 가운데 대문은 조금 더 높은 두 짝 문이고 금색 빗장이 있다.
// 맨 아래 줄이라 바로 위 칸에 선 캐릭터의 발을 가린다(캐릭터보다 앞 층).
function frontFence(): Pixel[] {
  const [gateX, , gateWidth] = px(YARD_FIXTURES.gate);
  const top = FENCE_TOP;
  const pixels: Pixel[] = [];
  const picket = (x: number, height: number, face: string, edge: string) => {
    const y = top + 15 - height;
    pixels.push(
      [x - 1, y + 1, 6, height, INK], [x, y, 4, height + 1, INK],
      [x, y + 1, 4, height - 1, face], [x + 3, y + 2, 1, height - 2, edge], [x + 1, y, 2, 1, face],
      [x, y + 1, 4, 2, SNOW.hi],
    );
  };
  for (let x = 2; x < WIDTH - 4; x += 7) {
    if (x + 5 > gateX - 4 && x < gateX + gateWidth + 4) continue;
    picket(x, 12, WOOD.light, WOOD.dark);
  }
  // 가로대(대문 자리는 비운다)
  for (const ry of [top + 6, top + 11]) {
    pixels.push([0, ry, gateX - 4, 2, WOOD.mid], [0, ry + 1, gateX - 4, 1, WOOD.deep]);
    pixels.push([gateX + gateWidth + 4, ry, WIDTH - gateX - gateWidth - 4, 2, WOOD.mid], [gateX + gateWidth + 4, ry + 1, WIDTH - gateX - gateWidth - 4, 1, WOOD.deep]);
  }
  for (let x = 2; x < WIDTH - 4; x += 7) {
    if (x + 5 > gateX - 4 && x < gateX + gateWidth + 4) continue;
    pixels.push([x, top + 6, 4, 2, WOOD.light], [x, top + 11, 4, 2, WOOD.light]);
  }
  // 대문 기둥(양쪽)과 문짝
  for (const postX of [gateX - 4, gateX + gateWidth - 1]) {
    pixels.push(...outline(postX, top - 4, 5, 19), [postX, top - 4, 5, 19, WOOD.mid], [postX, top - 4, 1, 19, WOOD.hi], [postX + 4, top - 3, 1, 18, WOOD.deep],
      [postX - 1, top - 6, 7, 3, SNOW.hi]);
  }
  for (let x = gateX + 2; x < gateX + gateWidth - 3; x += 5) picket(x, 14, WOOD.hi, WOOD.mid);
  pixels.push(
    [gateX + 1, top + 5, gateWidth - 2, 2, WOOD.dark], [gateX + 1, top + 11, gateWidth - 2, 2, WOOD.dark],
    [gateX + gateWidth / 2, top + 1, 1, 14, INK],
    [gateX + gateWidth / 2 - 2, top + 8, 4, 2, GOLD.mid], [gateX + gateWidth / 2 - 2, top + 8, 4, 1, GOLD.hi],
  );
  return pixels;
}

// 장작더미(32×24): 바깥벽에 기대 쌓은 쪼갠 장작. 마구리는 껍질 테·밝은 단면·나이테로 그리고 위에 눈이 소복하다.
function woodpile(): Pixel[] {
  const [x, y, width] = px(YARD_FIXTURES.woodpile);
  const pixels: Pixel[] = [snowShadow(x + 1, y + 6, width - 2, 9)];
  const logs: Array<readonly [number, number]> = [
    [1, 15], [9, 15], [17, 15], [25, 15],
    [5, 9], [13, 9], [21, 9],
    [9, 3], [17, 3],
  ];
  for (const [dx, dy] of logs) pixels.push(...outline(x + dx, y - 8 + dy, 7, 7));
  for (const [dx, dy] of logs) {
    const lx = x + dx;
    const ly = y - 8 + dy;
    pixels.push(
      [lx, ly, 7, 7, WOOD.mid], [lx + 1, ly + 1, 5, 5, WOOD.hi], [lx + 2, ly + 2, 3, 3, WOOD.light], [lx + 3, ly + 3, 1, 1, WOOD.mid],
      [lx + 6, ly + 1, 1, 6, WOOD.dark], [lx + 1, ly + 6, 6, 1, WOOD.dark],
    );
  }
  pixels.push(
    // 위에 쌓인 눈
    [x + 9, y - 7, 15, 2, SNOW.hi], [x + 8, y - 5, 17, 1, SNOW.shade],
    [x + 4, y - 1, 7, 2, SNOW.hi], [x + 21, y - 1, 7, 2, SNOW.hi],
    [x + 1, y + 5, 4, 2, SNOW.hi], [x + 28, y + 5, 3, 2, SNOW.hi],
  );
  return pixels;
}

// 눈사람(16×26): 큰 몸통과 작은 머리, 검은 모자, 숯 눈과 단추, 당근 코, 붉은 목도리, 나뭇가지 팔.
// 빛은 왼쪽 위라 눈덩이의 왼쪽 위가 밝고 오른쪽 아래가 어둡다.
// o: 윤곽, H·S·D·E: 눈(밝은 쪽부터), k: 숯·모자, N: 당근, R·r: 목도리, t: 나뭇가지.
const SNOWMAN = [
  "......oooo......",
  ".....okkkko.....",
  ".....okkkko.....",
  "...oooooooooo...",
  "....oHHSSSSo....",
  "...oHSkSSkSDo...",
  "...oHSSSNNNDo...",
  "...oSSSSSSDDo...",
  "...oRRRRRRrRo...",
  "..oHHSSRrSSSDo..",
  "t.oHSSSRrSSSDo.t",
  ".toHSSSSSkSSDot.",
  "..oSSSSSSSSDDo..",
  "..oSSSSSkSSDDo..",
  "...oSSSSSSDDo...",
  "..ooDSSSSSDDoo..",
  ".oHHSSSSSSSDDDo.",
  "oHSSSSSSSSSSDDDo",
  "oHSSSSSSSSSSDDDo",
  "oSSSSSSSSSSDDDEo",
  "oSSSSSSSSSDDDDEo",
  "oDSSSSSSSSDDDEEo",
  ".oDDSSSSDDDDEEo.",
  "..ooEEEEEEEEoo..",
  "....oooooooo....",
];
function snowman(): Pixel[] {
  const [x, y] = px(YARD_FIXTURES.snowman);
  return [
    snowShadow(x + 1, y + 9, 14, 6),
    ...sprite(SNOWMAN, {
      o: INK, H: PAPER, S: NIGHT.snow, D: NIGHT.drift, E: TEAL.light, k: INK, N: CLAY.light, R: ROSE.light, r: ROSE.mid, t: WOOD.dark,
    }, x, y + TILE - SNOWMAN.length),
  ];
}

// 가로등(16×40): 돌 받침, 가는 쇠기둥, 금빛 등을 담은 등갓과 그 위의 눈. 기둥 아래 눈에 불빛이 번진다(바닥 그림).
function lamp(): Pixel[] {
  const [x, y] = px(YARD_FIXTURES.lamp);
  const head = y - 28;
  return [
    snowShadow(x + 5, y + 10, 6, 3),
    ...outline(x + 7, head + 9, 2, 29), ...outline(x + 5, y + 8, 6, 5), ...outline(x + 4, head + 1, 8, 9), ...outline(x + 3, head - 1, 10, 2),
    [x + 7, head + 9, 2, 29, NIGHT.deep], [x + 7, head + 9, 1, 29, NIGHT.tree],
    [x + 5, y + 8, 6, 5, STONE.mid], [x + 5, y + 8, 6, 1, STONE.light], [x + 10, y + 9, 1, 4, STONE.dark],
    [x + 4, head + 1, 8, 9, NIGHT.deep], [x + 5, head + 2, 6, 7, GOLD.light], [x + 6, head + 3, 3, 4, GOLD.hi], [x + 10, head + 2, 1, 7, GOLD.dark],
    [x + 3, head - 1, 10, 2, NIGHT.deep], [x + 3, head - 2, 10, 2, SNOW.hi],
  ];
}

// 우체통(16×24): 나무 기둥 위의 둥근 붉은 통, 앞면의 투입구, 옆에 선 깃발, 위에 얹힌 눈.
function mailbox(): Pixel[] {
  const [x, y] = px(YARD_FIXTURES.mailbox);
  const box = y - 8;
  return [
    snowShadow(x + 6, y + 10, 4, 3),
    ...outline(x + 6, y + 1, 4, 13), ...outline(x + 2, box, 12, 10), ...outline(x + 13, box - 3, 2, 7),
    [x + 6, y + 1, 4, 13, WOOD.mid], [x + 6, y + 1, 1, 13, WOOD.light], [x + 9, y + 2, 1, 12, WOOD.dark],
    [x + 2, box, 12, 10, ROSE.mid], [x + 2, box, 12, 3, ROSE.light], [x + 2, box, 1, 10, ROSE.hi], [x + 13, box + 1, 1, 9, ROSE.dark],
    [x + 4, box + 5, 8, 1, ROSE.deep], [x + 4, box + 7, 8, 2, ROSE.dark],
    [x + 13, box - 3, 2, 4, CLAY.light], [x + 13, box + 1, 1, 3, WOOD.dark],
    [x + 2, box - 2, 11, 2, SNOW.hi], [x + 3, box - 3, 8, 1, SNOW.hi],
  ];
}

const prop = (fixture: YardFixture, pixels: Pixel[]) => ({ fixture, depth: fixtureDepth(YARD_FIXTURES[fixture]), pixels });
export const YARD_PROPS: ReadonlyArray<{ fixture: YardFixture; depth: number; pixels: readonly Pixel[] }> = [
  prop("woodpile", woodpile()),
  prop("snowman", snowman()),
  prop("lamp", lamp()),
  prop("mailbox", mailbox()),
  prop("gate", frontFence()),
];

// 내리는 눈(화면 160×144 기준, 지도와 함께 움직이지 않는다). 두 겹이 다른 빠르기로 한 줄씩 내려오고, 화면 높이만큼 내려오면
// 처음 모양과 같아 끊김 없이 이어진다. 작은 눈은 1픽셀, 큰 눈은 2픽셀이다.
export const SNOWFALL_PERIOD = VIEW.height;
function scatter(count: number, seed: number): Array<readonly [number, number]> {
  let state = seed;
  const next = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
  return Array.from({ length: count }, () => [Math.floor(next() * VIEW.width), Math.floor(next() * VIEW.height)] as const);
}
export const SNOWFALL_SMALL = scatter(26, 7);
export const SNOWFALL_LARGE = scatter(12, 29);
export const SNOWFLAKE = PAPER;

// 발자국(한 칸 16×16): 걸어온 방향으로 엇갈린 두 발. 눈의 가장 어두운 단으로 찍는다.
const PRINTS: Record<Direction, readonly Rect[]> = {
  up: [{ x: 4, y: 3, width: 2, height: 4 }, { x: 9, y: 9, width: 2, height: 4 }],
  down: [{ x: 9, y: 3, width: 2, height: 4 }, { x: 4, y: 9, width: 2, height: 4 }],
  left: [{ x: 3, y: 9, width: 4, height: 2 }, { x: 9, y: 4, width: 4, height: 2 }],
  right: [{ x: 9, y: 9, width: 4, height: 2 }, { x: 3, y: 4, width: 4, height: 2 }],
};
export const footprintPixels = (facing: Direction): Pixel[] => PRINTS[facing].map(({ x, y, width, height }) => [x, y, width, height, SNOW.deep]);
