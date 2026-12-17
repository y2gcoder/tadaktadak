import { mirror, sprite, type Pixel } from "./pixels.ts";
import type { Direction } from "./room-map.ts";

// 내 캐릭터(16×24, 한 칸 너비에 한 칸 반 높이). 그리는 규칙은 ART.md를 따른다(빛은 왼쪽 위, 바깥 윤곽만 INK).
// 털모자와 목도리, 장갑은 내 양말 색이다. 글자 하나가 한 픽셀이다.
// o: 윤곽, T·t: 양말 색(밝은·어두운), W·w: 흰 털, H·h: 머리카락, S·s: 피부, R: 볼, C·c: 외투, L: 바지, B·b: 신발.
export const HERO_SIZE = { width: 16, height: 24 } as const;

const HAT = [
  "......oooo......",
  ".....oWWWwo.....",
  "....ooWwwwoo....",
  "...oTTTTTTTto...",
  "..oTTTTTTTTtto..",
  "..oTTTTTTTTtto..",
  "..oWWWWWWWWwwo..",
];
const BOOTS = [
  "...oLLLooLLLo...",
  "..oBBBBooBBBbo..",
  "..obbbboobbbbo..",
  "...oooo..oooo...",
];
// 걸을 때 오른발을 든 장면. 다른 발은 좌우로 뒤집어 쓴다.
const BOOTS_WALK = [
  "...oLLLooBBBo...",
  "..oBBBBoobbbo...",
  "..obbbbo.ooo....",
  "...oooo.........",
];

const DOWN = [
  ...HAT,
  "..oHHhHHHHHHHo..",
  ".oHSSSSSSSSSsHo.",
  ".oHSSoSSSSoSsHo.",
  ".oHSSoSSSSoSsHo.",
  "..oSRSSSSSSRso..",
  "...ooSSSSSSoo...",
  "..oTTTTTTTTTto..",
  ".ocCTTTTTTTtCco.",
  ".ocCCCtTCCCCcco.",
  "ocCCCCtTCCCCCcco",
  "ocCCCCCCCCCCCcco",
  "oTCCCCCCCCCCCcto",
  ".oocCCCCCCCCcoo.",
];
const UP = [
  ...HAT,
  ".oHhhHHHHHHHHHo.",
  ".oHhHHHHHHHHHHo.",
  ".oHHHHHHHHHHHHo.",
  ".oHHHHHHHHHHHHo.",
  "..oHHHHHHHHHHo..",
  "...ooHHHHHHoo...",
  "..oTTTTTTTTTto..",
  ".ocCTTTTTTTtCco.",
  ".ocCCCCCCCCCcco.",
  "ocCCCCCTtCCCCcco",
  "ocCCCCCTtCCCCcco",
  "oTCCCCCCCCCCCcto",
  ".oocCCCCCCCCcoo.",
];
const LEFT = [
  ...HAT,
  "..oHHHHHHhHHHo..",
  ".oHSSSHHHHHHHo..",
  ".oSoSSsHHHHHHo..",
  "oSSSSSsHHHHHHo..",
  ".oRSSSsHHHHHo...",
  "...ooSSsHHoo....",
  "...oTTTTTTTto...",
  "...oTTTTTTttto..",
  "...ocCCCCCCctto.",
  "...oCCCcCCCco...",
  "...oCCCcCCCco...",
  "...oCCTtCCcco...",
  "....oocCCcoo....",
];
const LEFT_BOOTS = [
  ".....oLLLLo.....",
  "....oBBBBbo.....",
  "....obbbbbo.....",
  ".....ooooo......",
];
const LEFT_BOOTS_WALK = [
  "....oLLooLLo....",
  "...oBBBo.oBBo...",
  "...obbbo.obbo...",
  "....ooo...oo....",
];

// 서 있는 장면과 걷는 두 장면. 위·아래는 발만 바꾸고, 옆은 걷는 장면과 서 있는 장면을 번갈아 쓴다.
type Frames = { stand: readonly string[]; steps: readonly [readonly string[], readonly string[]] };
const front = (body: readonly string[]): Frames => ({
  stand: [...body, ...BOOTS],
  steps: [[...body, ...BOOTS_WALK], [...body, ...mirror(BOOTS_WALK)]],
});
const side = (flip: (rows: readonly string[]) => readonly string[]): Frames => {
  const stand = flip([...LEFT, ...LEFT_BOOTS]);
  return { stand, steps: [flip([...LEFT, ...LEFT_BOOTS_WALK]), stand] };
};
export const FRAMES: Readonly<Record<Direction, Frames>> = {
  down: front(DOWN),
  up: front(UP),
  left: side((rows) => rows),
  right: side(mirror),
};

// 양말의 밝은·어두운 색. 선반 순서(참여자 순서)대로 쓰고, 내 캐릭터의 모자와 목도리는 내 양말 색이다.
export const TINTS = {
  rose: ["#ce666c", "#9d4657"],
  teal: ["#6a9c99", "#417883"],
  gold: ["#dfa364", "#a56e52"],
  plum: ["#aa88ab", "#755d8d"],
  green: ["#5e9c5a", "#3f6e3d"],
  sky: ["#7894a6", "#536e86"],
} as const;
export type HeroTint = keyof typeof TINTS;
export const STOCKING_TINTS = Object.keys(TINTS) as HeroTint[];

const FIXED: Readonly<Record<string, string>> = {
  o: "#261c27",
  W: "#fff0d5",
  w: "#e9c9ab",
  H: "#432e30",
  h: "#69483f",
  S: "#f2bd7f",
  s: "#d99c69",
  R: "#ce777e",
  C: "#355474",
  c: "#273b61",
  L: "#37282d",
  B: "#75504a",
  b: "#523a36",
};

// stride: 지금까지 걸은 칸 수. 홀짝으로 걷는 장면을 바꾼다.
export function heroFrame(facing: Direction, walking: boolean, stride: number): readonly string[] {
  const { stand, steps } = FRAMES[facing];
  return walking ? steps[stride % 2]! : stand;
}

export function heroPixels(rows: readonly string[], tint: HeroTint, x = 0, y = 0): Pixel[] {
  const [light, dark] = TINTS[tint];
  return sprite(rows, { ...FIXED, T: light, t: dark }, x, y);
}
