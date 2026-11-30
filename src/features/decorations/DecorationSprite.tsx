import type { CSSProperties } from "react";
import type { DecorationKind } from "../../../shared/decorations.ts";
import { SPRITE_SIZE, SPRITES, toneColor, type Palette, type Pixel } from "./sprites.ts";

const TONES: Pixel["tone"][] = ["outline", "fill", "shade", "highlight"];

// 픽셀마다 사각형 하나. 같은 색끼리 path 하나로 묶는다.
export function DecorationSprite({
  kind,
  palette,
  className,
  style,
  decorationId,
}: {
  kind: DecorationKind;
  palette: Palette;
  className?: string;
  style?: CSSProperties;
  decorationId?: string;
}) {
  const pixels = SPRITES[kind];
  return (
    <svg
      className={className}
      style={style}
      data-decoration-id={decorationId}
      viewBox={`0 0 ${SPRITE_SIZE} ${SPRITE_SIZE}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      {TONES.map((tone) => {
        const d = pixels
          .filter((p) => p.tone === tone)
          .map((p) => `M${p.x} ${p.y}h1v1h-1z`)
          .join("");
        return d ? <path key={tone} d={d} fill={toneColor(tone, palette)} /> : null;
      })}
    </svg>
  );
}
