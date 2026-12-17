import type { CSSProperties } from "react";
import type { DecorationKind } from "../../../shared/decorations.ts";
import { SPRITE_SIZE, SPRITES, spritePaths, type Palette } from "./sprites.ts";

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
      {spritePaths(SPRITES[kind], palette).map(({ fill, d }) => (
        <path key={fill} d={d} fill={fill} />
      ))}
    </svg>
  );
}
