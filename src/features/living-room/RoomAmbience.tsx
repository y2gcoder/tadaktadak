import { memo, useId, useState, useSyncExternalStore } from "react";

// 거실 그림(winter-room.png, 128×144) 위에 같은 격자로 겹쳐 그리는 움직임(#59): 창 안쪽의 눈과 벽난로 불빛.
// 좌표는 그림의 픽셀이고 색은 그림의 팔레트다. 움직임은 CSS 애니메이션만 쓰므로 React는 처음 한 번만 그린다.
// 멈춘 상태(동작 줄이기·멈춤 버튼)에서는 애니메이션의 첫 프레임에 멈춰, 불은 원래 그림 그대로이고 눈 몇 점만 창에 남는다.

// 창 유리(밤하늘·눈 덮인 숲)의 영역. 커튼·창틀·가운데 창살은 빼서 눈이 그 뒤로 지나가게 한다. [x, y, 너비, 높이]
const GLASS: ReadonlyArray<readonly [number, number, number, number]> = [
  [21, 21, 13, 2], [37, 21, 13, 2],
  [20, 23, 14, 2], [37, 23, 14, 2],
  [19, 25, 15, 1], [37, 25, 15, 1],
  [18, 26, 16, 2], [37, 26, 16, 2],
  [17, 28, 17, 6], [37, 28, 17, 6],
  [17, 36, 17, 8], [37, 36, 17, 8],
  [18, 44, 16, 4], [37, 44, 16, 4],
  [19, 48, 15, 3], [37, 48, 15, 3],
  [17, 51, 17, 1], [37, 51, 17, 1],
];

// 눈송이는 FLAKE_PERIOD칸 주기로 위에 한 벌을 더 그려, 한 주기 동안 그만큼 내려오면 처음 모양과 같아 끊김 없이 이어진다.
// 두 겹이 다른 속도로 내려온다. [x, y]
const FLAKE_PERIOD = 34;
const SLOW_FLAKES: ReadonlyArray<readonly [number, number]> = [[19, 24], [27, 40], [39, 30], [47, 46], [51, 22]];
const FAST_FLAKES: ReadonlyArray<readonly [number, number]> = [[23, 33], [31, 49], [43, 38]];
const SNOW = "#bccace";

// 불꽃 끝 몇 칸만 바꾼 두 장면. 원래 그림 → 왼쪽으로 기움 → 원래 그림 → 오른쪽으로 기움 순서로 바뀐다. [x, y, 색]
const EMBER_DARK = "#261c27";
const RED = "#cf5939";
const YELLOW = "#ffd47d";
const FLAME_LEFT: ReadonlyArray<readonly [number, number, string]> = [
  [39, 87, EMBER_DARK], [38, 87, RED], [38, 86, RED], [33, 92, RED], [45, 93, EMBER_DARK], [39, 95, YELLOW],
];
const FLAME_RIGHT: ReadonlyArray<readonly [number, number, string]> = [
  [39, 87, EMBER_DARK], [40, 88, RED], [44, 91, RED], [45, 92, RED], [33, 93, EMBER_DARK], [39, 96, YELLOW],
];
// 불티: 불 속에서 몇 칸 올라가다 사라진다. [x, y, 색, 시작 지연(초)]
const SPARKS: ReadonlyArray<readonly [number, number, string, number]> = [
  [35, 92, "#e28a53", 0], [43, 91, "#f4af5f", 1.4],
];

const pixels = (list: ReadonlyArray<readonly [number, number, string]>) =>
  list.map(([x, y, fill]) => <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill={fill} />);

const flakes = (list: ReadonlyArray<readonly [number, number]>) =>
  list.flatMap(([x, y]) => [0, 1].map((k) => <rect key={`${x}-${y}-${k}`} x={x} y={y - k * FLAKE_PERIOD} width="1" height="1" />));

export const RoomAmbience = memo(function RoomAmbience({ extension }: { extension: number }) {
  const clipId = useId();
  return (
    <svg className="room-ambience" viewBox={`0 0 128 ${144 + extension}`} preserveAspectRatio="none" shapeRendering="crispEdges" aria-hidden="true" focusable="false">
      <clipPath id={clipId}>
        {GLASS.map(([x, y, width, height]) => <rect key={`${x}-${y}`} x={x} y={y} width={width} height={height} />)}
      </clipPath>
      <g clipPath={`url(#${clipId})`} fill={SNOW}>
        <g className="room-ambience__snow room-ambience__snow--slow">{flakes(SLOW_FLAKES)}</g>
        <g className="room-ambience__snow room-ambience__snow--fast">{flakes(FAST_FLAKES)}</g>
      </g>
      <g transform={extension ? `translate(0 ${extension})` : undefined}>
        <g className="room-ambience__flame room-ambience__flame--left">{pixels(FLAME_LEFT)}</g>
        <g className="room-ambience__flame room-ambience__flame--right">{pixels(FLAME_RIGHT)}</g>
        {SPARKS.map(([x, y, fill, delay]) => (
          <rect key={`${x}-${y}`} className="room-ambience__spark" x={x} y={y} width="1" height="1" fill={fill} style={{ animationDelay: `${delay}s` }} />
        ))}
      </g>
    </svg>
  );
});

// 움직임 켜고 끄기(WCAG 2.2.2). 기기의 동작 줄이기가 켜져 있으면 그것이 우선하고 버튼은 꺼진 상태를 보여 준다.
// 선택은 이 브라우저에 기억한다. 저장소를 쓸 수 없어도 지금 화면에서는 버튼대로 동작한다.
const MOTION_KEY = "tadaktadak:living-room-motion";
const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

function readStoredPaused(): boolean {
  try {
    return localStorage.getItem(MOTION_KEY) === "paused";
  } catch {
    return false;
  }
}

function storePaused(paused: boolean) {
  try {
    if (paused) localStorage.setItem(MOTION_KEY, "paused");
    else localStorage.removeItem(MOTION_KEY);
  } catch {
    // 저장소가 막힌 환경: 이번 화면에서만 적용한다.
  }
}

function subscribeReduced(onChange: () => void) {
  const query = window.matchMedia(REDUCED_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

const reducedSnapshot = () => window.matchMedia(REDUCED_QUERY).matches;

export function useRoomMotion() {
  const reduced = useSyncExternalStore(subscribeReduced, reducedSnapshot, () => false);
  const [userPaused, setUserPaused] = useState(readStoredPaused);
  function toggle() {
    storePaused(!userPaused);
    setUserPaused(!userPaused);
  }
  return { reduced, paused: reduced || userPaused, toggle };
}
