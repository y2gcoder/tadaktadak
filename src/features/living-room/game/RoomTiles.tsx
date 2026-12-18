import { memo, useId, type CSSProperties } from "react";
import { toPaths, type Pixel } from "./pixels";
import {
  BACKDROP, FAST_FLAKES, FLAKE_PERIOD, FLAME_LEFT, FLAME_RIGHT, PROPS, SLOW_FLAKES, SNOW_PANES, SPARKS, stockingPixels, WINDOW_X, type MapStocking,
} from "./room-art";
import { MAP_SIZE, STOCKING_COLUMNS } from "./room-map";

export { SLOTS, type MapStocking } from "./room-art";

// 거실 지도 그림을 그린다. 그림 자체(픽셀)는 room-art에 있다.

function Pixels({ pixels, className }: { pixels: readonly Pixel[]; className?: string }) {
  return <g className={className}>{toPaths(pixels).map(({ fill, d }, index) => <path key={index} d={d} fill={fill} />)}</g>;
}

const flakes = (list: ReadonlyArray<readonly [number, number]>) =>
  list.flatMap(([x, y]) => [0, 1].map((k) => <rect key={`${x}-${y}-${k}`} x={WINDOW_X + x} y={y - k * FLAKE_PERIOD} width="1" height="1" />));

const Backdrop = memo(function Backdrop() {
  const clipId = useId();
  return (
    <>
      <Pixels pixels={BACKDROP} />
      <clipPath id={clipId}>
        {SNOW_PANES.map(({ x, y, width, height }) => <rect key={`${x},${y}`} x={x} y={y} width={width} height={height} />)}
      </clipPath>
      <g clipPath={`url(#${clipId})`} fill="#bccace">
        <g className="room-ambience__snow room-ambience__snow--slow">{flakes(SLOW_FLAKES)}</g>
        <g className="room-ambience__snow room-ambience__snow--fast">{flakes(FAST_FLAKES)}</g>
      </g>
      <Pixels className="room-ambience__flame room-ambience__flame--left" pixels={FLAME_LEFT} />
      <Pixels className="room-ambience__flame room-ambience__flame--right" pixels={FLAME_RIGHT} />
      {SPARKS.map(([x, y, fill, delay]) => (
        <rect key={x} className="room-ambience__spark" x={x} y={y} width="1" height="1" fill={fill} style={{ animationDelay: `${delay}s` }} />
      ))}
    </>
  );
});

const svgProps = {
  viewBox: `0 0 ${MAP_SIZE.width} ${MAP_SIZE.height}`,
  shapeRendering: "crispEdges",
  "aria-hidden": true,
  focusable: false,
} as const;

// 키가 있는 바닥 물건은 각자 지도 크기의 층이고, z-index(depth)로 캐릭터와 앞뒤가 정해진다.
const Props = memo(function Props() {
  return PROPS.map(({ fixture, depth, pixels }) => (
    <svg key={fixture} className="winter-room__layer" style={{ zIndex: depth } satisfies CSSProperties} {...svgProps}>
      <Pixels pixels={pixels} />
    </svg>
  ));
});

// 지도 전체 그림. 양말만 참여자에 따라 바뀐다.
export const RoomTiles = memo(function RoomTiles({ stockings, motion }: { stockings: readonly MapStocking[]; motion: "paused" | "running" }) {
  return (
    <>
      <svg className="winter-room__tiles" data-motion={motion} {...svgProps}>
        <Backdrop />
        {stockings.slice(0, STOCKING_COLUMNS.length).map((stocking, slot) => (
          <g key={stocking.id} data-participant-id={stocking.id}>
            <Pixels pixels={stockingPixels(stocking, slot)} />
          </g>
        ))}
      </svg>
      <Props />
    </>
  );
});
