// 장식 픽셀 그림. 꾸미기 창은 5×5 마스크에 둘레 1px 테두리를 붙인 7×7, 거실 지도의 트리는 3×3 마스크에 테두리를 붙인 5×5다.
// 색은 단 사람의 양말 색(거실 stockings.png와 같은 값)이라 누가 단 장식인지 알 수 있다.
import type { DecorationKind } from "../../../shared/decorations.ts";

export const SPRITE_SIZE = 7;

// F: 바탕, S: 그늘, H: 반짝임
const masks: Record<DecorationKind, string[]> = {
  ball: [".FFF.", "FHFFF", "FFFFF", "FFFFS", ".FSS."],
  star: ["..H..", ".FFF.", "FFFFF", ".FFS.", ".F.S."],
  bell: ["..F..", ".HFF.", ".FFF.", "FFFFS", "..S.."],
  heart: [".F.F.", "FHFFF", "FFFFS", ".FFS.", "..S.."],
};

export type Palette = { fill: string; shade: string };

// LivingRoom의 양말 순서(rose, teal, gold, plum)와 같다. 참여자 목록의 순서로 고른다.
export const PARTICIPANT_PALETTES: readonly Palette[] = [
  { fill: "#ce666c", shade: "#9d4657" },
  { fill: "#6a9c99", shade: "#417883" },
  { fill: "#dfa364", shade: "#a56e52" },
  { fill: "#aa88ab", shade: "#755d8d" },
];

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

// 거실 지도의 트리에 다는 작은 그림. 지도 1픽셀이 장식 좌표 1이라, 촘촘히 달려도 종류마다 실루엣이 다르게 3×3에 줄였다.
// 방울은 둥글게 꽉 차고, 별은 위 꼭짓점과 두 다리, 종은 위 고리에서 아래로 퍼지고, 하트는 위가 패고 아래가 뾰족하다.
export const MAP_SPRITE_SIZE = 5;
const mapMasks: Record<DecorationKind, string[]> = {
  ball: ["HFF", "FFF", "FFS"],
  star: [".H.", "FFF", "F.S"],
  bell: [".F.", "HFF", "FFS"],
  heart: ["H.F", "FFF", ".S."],
};
export const MAP_SPRITES: Record<DecorationKind, Pixel[]> = {
  ball: buildPixels(mapMasks.ball),
  star: buildPixels(mapMasks.star),
  bell: buildPixels(mapMasks.bell),
  heart: buildPixels(mapMasks.heart),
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

export function paletteFor(participantId: string, participantIds: readonly string[]): Palette {
  const index = participantIds.indexOf(participantId);
  return index === -1 ? UNKNOWN_PALETTE : PARTICIPANT_PALETTES[index % PARTICIPANT_PALETTES.length]!;
}

export const KIND_LABELS: Record<DecorationKind, string> = {
  ball: "방울",
  star: "별",
  bell: "종",
  heart: "하트",
};
