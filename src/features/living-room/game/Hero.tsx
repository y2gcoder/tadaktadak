import { memo } from "react";
import { HERO_SIZE, heroFrame, heroPixels, type HeroTint } from "./hero-art";
import { toPaths } from "./pixels";
import type { Direction } from "./room-map";

export { STOCKING_TINTS, type HeroTint } from "./hero-art";

// 내 캐릭터(16×24, 그림은 hero-art). 걷는 동안에만 걷기 장면을 쓰고, 한 칸마다 발을 바꾼다.
export const Hero = memo(function Hero({ facing, walking, stride, tint }: {
  facing: Direction;
  walking: boolean;
  stride: number;
  tint: HeroTint;
}) {
  return (
    <svg viewBox={`0 0 ${HERO_SIZE.width} ${HERO_SIZE.height}`} width="100%" height="100%" shapeRendering="crispEdges" aria-hidden="true" focusable="false">
      {toPaths(heroPixels(heroFrame(facing, walking, stride), tint)).map(({ fill, d }, index) => <path key={index} d={d} fill={fill} />)}
    </svg>
  );
});
