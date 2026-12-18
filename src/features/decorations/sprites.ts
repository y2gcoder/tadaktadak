// 장식 픽셀 그림. 꾸미기 창은 5×5 마스크에 둘레 1px 테두리를 붙인 7×7, 거실 지도의 트리는 테두리까지 그린 5×5다.
// 색은 단 사람의 양말 색(옷장에서 고른 색, 없으면 선반 순서의 기본 색, shared/hero-colors.ts)이라 누가 단 장식인지 알 수 있다.
import type { DecorationKind } from "../../../shared/decorations.ts";
import { colorOf, HERO_COLORS, type HeroColor } from "../../../shared/hero-colors.ts";

export const SPRITE_SIZE = 7;

// F: 바탕, S: 그늘, H: 반짝임
const masks: Record<DecorationKind, string[]> = {
  ball: [".FFF.", "FHFFF", "FFFFF", "FFFFS", ".FSS."],
  star: ["..H..", ".FFF.", "FFFFF", ".FFS.", ".F.S."],
  bell: ["..F..", ".HFF.", ".FFF.", "FFFFS", "..S.."],
  heart: [".F.F.", "FHFFF", "FFFFS", ".FFS.", "..S.."],
};

export type Palette = { fill: string; shade: string };

// 참여자 목록에 아직 없는 사람(방 상태를 다시 읽기 전에 들어온 친구)의 장식.
export const UNKNOWN_PALETTE: Palette = { fill: "#e9c9ab", shade: "#d0a480" };

const OUTLINE = "#332831";
const HIGHLIGHT = "#fff0d5";

export type Pixel = { x: number; y: number; tone: "fill" | "shade" | "highlight" | "outline" };

function buildPixels(mask: string[]): Pixel[] {
  const size = mask.length + 2;
  const filled = (x: number, y: number) => mask[y - 1]?.[x - 1] !== undefined && mask[y - 1]![x - 1] !== ".";
  const pixels: Pixel[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cell = mask[y - 1]?.[x - 1];
      if (cell && cell !== ".") {
        pixels.push({ x, y, tone: cell === "H" ? "highlight" : cell === "S" ? "shade" : "fill" });
      } else if (filled(x - 1, y) || filled(x + 1, y) || filled(x, y - 1) || filled(x, y + 1)) {
        pixels.push({ x, y, tone: "outline" });
      }
    }
  }
  return pixels;
}

export const SPRITES: Record<DecorationKind, Pixel[]> = {
  ball: buildPixels(masks.ball),
  star: buildPixels(masks.star),
  bell: buildPixels(masks.bell),
  heart: buildPixels(masks.heart),
};

// 거실 지도의 트리에 다는 작은 그림(테두리까지 그린 5×5). 지도 1픽셀이 장식 좌표 1이라 휴대폰에서 한 그림이 12px쯤이다.
// 촘촘히 달려도 실루엣만으로 갈리게 했다. 방울은 둥글게 꽉 차고, 별은 마름모 꼴 네 갈래에 가운데가 반짝이고,
// 종은 위가 뾰족하고 아래 테두리가 넓게 퍼지며 그 가운데로 추(그늘색)가 나오고, 하트는 위가 패고 아래가 뾰족하다.
// o: 테두리, F: 바탕, S: 그늘, H: 반짝임
export const MAP_SPRITE_SIZE = 5;
const mapGrids: Record<DecorationKind, string[]> = {
  ball: [".ooo.", "oHFFo", "oFFFo", "oFSSo", ".ooo."],
  star: ["..o..", ".oFo.", "oFHFo", ".oFo.", "..o.."],
  bell: ["..o..", ".oHo.", "oFFFo", "oFFSo", "ooSoo"],
  heart: [".o.o.", "oHoFo", "oFFFo", ".oSo.", "..o.."],
};
const GRID_TONES: Record<string, Pixel["tone"]> = { o: "outline", F: "fill", S: "shade", H: "highlight" };
const gridPixels = (rows: string[]): Pixel[] =>
  rows.flatMap((row, y) => [...row].flatMap((cell, x) => (cell === "." ? [] : [{ x, y, tone: GRID_TONES[cell]! }])));
export const MAP_SPRITES: Record<DecorationKind, Pixel[]> = {
  ball: gridPixels(mapGrids.ball),
  star: gridPixels(mapGrids.star),
  bell: gridPixels(mapGrids.bell),
  heart: gridPixels(mapGrids.heart),
};

const TONES: Pixel["tone"][] = ["outline", "fill", "shade", "highlight"];

// 같은 색 픽셀을 path 하나로 묶는다. (x, y)는 그림 왼쪽 위가 놓일 자리다.
export function spritePaths(pixels: readonly Pixel[], palette: Palette, x = 0, y = 0): Array<{ fill: string; d: string }> {
  return TONES.flatMap((tone) => {
    const d = pixels.filter((p) => p.tone === tone).map((p) => `M${x + p.x} ${y + p.y}h1v1h-1z`).join("");
    return d ? [{ fill: toneColor(tone, palette), d }] : [];
  });
}

export function toneColor(tone: Pixel["tone"], palette: Palette): string {
  switch (tone) {
    case "fill":
      return palette.fill;
    case "shade":
      return palette.shade;
    case "highlight":
      return HIGHLIGHT;
    case "outline":
      return OUTLINE;
  }
}

// participants는 방 상태의 참여자 순서(선반 순서)다. 고른 색이 바뀌면 다음 방 상태 다시 읽기에서 장식 색도 바뀐다.
export function paletteFor(participantId: string, participants: ReadonlyArray<{ id: string; color: HeroColor | null }>): Palette {
  const index = participants.findIndex(({ id }) => id === participantId);
  if (index === -1) return UNKNOWN_PALETTE;
  const [fill, shade] = HERO_COLORS[colorOf(participants[index]!.color, index)].tint;
  return { fill, shade };
}

export const KIND_LABELS: Record<DecorationKind, string> = {
  ball: "방울",
  star: "별",
  bell: "종",
  heart: "하트",
};
