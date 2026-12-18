import { memo, useId, type CSSProperties } from "react";
import { toPaths, type Pixel } from "./pixels";
import {
  BACKDROP, FAST_FLAKES, FLAKE_PERIOD, FLAME_LEFT, FLAME_RIGHT, PROPS, SLOW_FLAKES, SNOW_PANES, SPARKS, stockingPixels, WINDOW_X, type MapStocking,
} from "./room-art";
import { MAP_SIZE, STOCKING_COLUMNS, VIEW, YARD, type Direction } from "./room-map";
import {
  footprintPixels, SNOWFALL_LARGE, SNOWFALL_PERIOD, SNOWFALL_SMALL, SNOWFLAKE, YARD_BACKDROP, YARD_PROPS,
} from "./yard-art";

export { SLOTS, type MapStocking } from "./room-art";

// 거실과 앞마당 지도 그림을 그린다. 그림 자체(픽셀)는 room-art와 yard-art에 있다.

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

const svgProps = ({ width, height }: { width: number; height: number }) => ({
  viewBox: `0 0 ${width} ${height}`,
  shapeRendering: "crispEdges",
  "aria-hidden": true,
  focusable: false,
} as const);

// 키가 있는 바닥 물건은 각자 지도 크기의 층이고, z-index(depth)로 캐릭터와 앞뒤가 정해진다.
function Props({ props, size }: { props: ReadonlyArray<{ fixture: string; depth: number; pixels: readonly Pixel[] }>; size: { width: number; height: number } }) {
  return props.map(({ fixture, depth, pixels }) => (
    <svg key={fixture} className="winter-room__layer" style={{ zIndex: depth } satisfies CSSProperties} {...svgProps(size)}>
      <Pixels pixels={pixels} />
    </svg>
  ));
}

// 지도 전체 그림. 양말만 참여자에 따라 바뀐다.
export const RoomTiles = memo(function RoomTiles({ stockings, motion }: { stockings: readonly MapStocking[]; motion: "paused" | "running" }) {
  return (
    <>
      <svg className="winter-room__tiles" data-motion={motion} {...svgProps(MAP_SIZE)}>
        <Backdrop />
        {stockings.slice(0, STOCKING_COLUMNS.length).map((stocking, slot) => (
          <g key={stocking.id} data-participant-id={stocking.id}>
            <Pixels pixels={stockingPixels(stocking, slot)} />
          </g>
        ))}
      </svg>
      <Props props={PROPS} size={MAP_SIZE} />
    </>
  );
});

// 앞마당 지도 그림(#118). 바뀌는 것이 없어 한 번만 그린다.
export const YardTiles = memo(function YardTiles() {
  return (
    <>
      <svg className="winter-room__yard" {...svgProps(YARD.size)}>
        <Pixels pixels={YARD_BACKDROP} />
      </svg>
      <Props props={YARD_PROPS} size={YARD.size} />
    </>
  );
});

const snowflakes = (list: ReadonlyArray<readonly [number, number]>, size: number) =>
  list.flatMap(([x, y]) => [0, 1].map((k) => <rect key={`${x}-${y}-${k}`} x={x} y={y - k * SNOWFALL_PERIOD} width={size} height={size} />));

// 마당에 내리는 눈. 지도가 아니라 화면(10×9칸)에 얹혀 카메라와 함께 움직이지 않고, 누르기를 가로채지 않는다.
// 움직임 멈추기와 기기의 동작 줄이기에서는 그 자리에 멈춘 눈송이만 보인다.
export const Snowfall = memo(function Snowfall({ motion }: { motion: "paused" | "running" }) {
  return (
    <svg className="winter-room__snowfall" data-motion={motion} viewBox={`0 0 ${VIEW.width} ${VIEW.height}`}
      shapeRendering="crispEdges" aria-hidden="true" focusable="false" fill={SNOWFLAKE}>
      <g className="yard-snow yard-snow--small">{snowflakes(SNOWFALL_SMALL, 1)}</g>
      <g className="yard-snow yard-snow--large">{snowflakes(SNOWFALL_LARGE, 2)}</g>
    </svg>
  );
});

// 걸어 나온 칸에 남는 발자국 한 칸(16×16).
export const Footprint = memo(function Footprint({ facing }: { facing: Direction }) {
  return (
    <svg viewBox="0 0 16 16" width="100%" height="100%" shapeRendering="crispEdges" aria-hidden="true" focusable="false">
      <Pixels pixels={footprintPixels(facing)} />
    </svg>
  );
});
