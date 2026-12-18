import { memo } from "react";
import type { HeroColor } from "../../../../shared/hero-colors";
import { HERO_SIZE, heroFrame, heroPixels } from "./hero-art";
import { toPaths } from "./pixels";
import type { Direction } from "./room-map";

// 내 캐릭터(16×24, 그림은 hero-art). 걷는 동안에만 걷기 장면을 쓰고, 한 칸마다 발을 바꾼다.
export const Hero = memo(function Hero({ facing, walking, stride, color }: {
  facing: Direction;
  walking: boolean;
  stride: number;
  color: HeroColor;
}) {
  return (
    <svg viewBox={`0 0 ${HERO_SIZE.width} ${HERO_SIZE.height}`} width="100%" height="100%" shapeRendering="crispEdges" aria-hidden="true" focusable="false">
      {toPaths(heroPixels(heroFrame(facing, walking, stride), color)).map(({ fill, d }, index) => <path key={index} d={d} fill={fill} />)}
    </svg>
  );
});
