import { memo } from "react";
import type { Direction } from "./room-map";

// 내 캐릭터(8×12 픽셀, 지도에는 두 배로 그려 한 칸 너비에 한 칸 반 높이). 털모자와 목도리는 내 양말 색이다. 걷는 동안에만 걷기 장면을 쓰고, 한 칸마다 발을 바꾼다.
// 글자 하나가 한 픽셀이다. T·t: 양말 색(밝은·어두운), W: 모자 띠, H: 머리카락, S: 피부, O: 눈, C: 외투, L: 다리, B: 신발.
const DOWN = [
  "..TTTT..",
  ".TTTTTT.",
  ".WWWWWW.",
  ".HSSSSH.",
  ".SOSSOS.",
  "..SSSS..",
  ".TTTTTT.",
  ".CCTtCC.",
  "SCCCCCCS",
  ".CCCCCC.",
  "..L..L..",
  ".BB..BB.",
];
const DOWN_WALK = [...DOWN.slice(0, 10), "..L..BB.", ".BB....."];
const UP = [
  "..TTTT..",
  ".TTTTTT.",
  ".WWWWWW.",
  ".HHHHHH.",
  ".HHHHHH.",
  "..HHHH..",
  ".TTTTTT.",
  ".CCCCCC.",
  "SCCtCCCS",
  ".CCtCCC.",
  "..L..L..",
  ".BB..BB.",
];
const UP_WALK = [...UP.slice(0, 10), "..L..BB.", ".BB....."];
const LEFT = [
  "..TTTT..",
  ".TTTTTT.",
  ".WWWWWW.",
  ".SSSHHH.",
  ".OSSHHH.",
  "..SSHH..",
  "..TTTTt.",
  "..CCCTt.",
  "..SCCC..",
  "..CCCC..",
  "...LL...",
  "..BBB...",
];
const LEFT_WALK = [...LEFT.slice(0, 10), "..L..L..", ".BB..BB."];

const mirror = (rows: readonly string[]) => rows.map((row) => [...row].reverse().join(""));

const FRAMES: Record<Direction, readonly [readonly string[], readonly string[]]> = {
  down: [DOWN, DOWN_WALK],
  up: [UP, UP_WALK],
  left: [LEFT, LEFT_WALK],
  right: [mirror(LEFT), mirror(LEFT_WALK)],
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

const FIXED: Record<string, string> = {
  W: "#fff0d5",
  H: "#432e30",
  S: "#e9c9ab",
  O: "#332831",
  C: "#273b61",
  L: "#37282d",
  B: "#261c27",
};

function pixels(rows: readonly string[], tint: HeroTint) {
  const [light, dark] = TINTS[tint];
  const colors: Record<string, string> = { ...FIXED, T: light, t: dark };
  return rows.flatMap((row, y) =>
    [...row].flatMap((cell, x) => (cell === "." ? [] : [<rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill={colors[cell]} />])),
  );
}

// stride: 지금까지 걸은 칸 수. 홀짝으로 발을 바꾼다. 위·아래는 걷기 장면을 좌우로 뒤집고, 옆은 걷기·서기 장면을 번갈아 쓴다.
export const Hero = memo(function Hero({ facing, walking, stride, tint }: {
  facing: Direction;
  walking: boolean;
  stride: number;
  tint: HeroTint;
}) {
  const [stand, walk] = FRAMES[facing];
  const odd = stride % 2 === 1;
  const vertical = facing === "up" || facing === "down";
  const rows = !walking ? stand : vertical ? (odd ? mirror(walk) : walk) : odd ? walk : stand;
  return (
    <svg viewBox="0 0 8 12" width="100%" height="100%" shapeRendering="crispEdges" aria-hidden="true" focusable="false">
      {pixels(rows, tint)}
    </svg>
  );
});
