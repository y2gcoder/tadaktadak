// 입장 화면 맨 위의 픽셀 제목 장면(시안 B의 팔레트). 이미지 파일 없이 SVG 사각형으로 그려 크기와 로딩 비용이 거의 없다.
// 장면은 장식이라 스크린 리더에는 숨기고, 제목(h1)과 남은 날짜만 읽힌다.
const W = 80;
const H = 28;

// 트리: [시작 y, 너비] 줄 목록을 가운데 정렬 사각형으로 그린다.
const TREE_CENTER = 17;
const TREE_ROWS: Array<[number, number]> = [
  [6, 2], [7, 4], [8, 4], [9, 6], [10, 6], [11, 8], [12, 8], [13, 10], [14, 10], [15, 12], [16, 12], [17, 14], [18, 14], [19, 16],
];
const TREE_LIGHTS: Array<[number, number, "a" | "b"]> = [
  [17, 9, "a"], [15, 12, "b"], [19, 12, "a"], [13, 15, "b"], [20, 15, "a"], [16, 18, "b"], [11, 19, "a"], [22, 19, "b"],
];
const STARS: Array<[number, number]> = [[3, 3], [28, 2], [36, 6], [46, 2], [58, 4], [72, 3], [66, 9], [31, 12]];
// 눈송이: 세로 14칸 주기로 반복하고, 한 주기 동안 14칸 내려오면 처음 모양과 같아 끊김 없이 이어진다.
const FLAKES: Array<[number, number]> = [[4, 2], [9, 9], [23, 5], [27, 12], [39, 1], [44, 8], [53, 11], [61, 4], [68, 13], [75, 7], [34, 10], [14, 6]];
const FLAKE_PERIOD = 14;

export function TitleScene({ countdown }: { countdown: string }) {
  return (
    <header className="title-scene">
      <svg className="title-scene-art" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" shapeRendering="crispEdges" aria-hidden="true" focusable="false">
        <rect width={W} height={H} fill="#1d2b53" />
        {STARS.map(([x, y]) => (
          <rect key={`${x}-${y}`} className={(x + y) % 2 === 0 ? "twinkle-a" : "twinkle-b"} x={x} y={y} width="1" height="1" fill="#fff1e8" />
        ))}
        <rect x="6" y="5" width="4" height="4" fill="#ffec27" />
        <rect x="8" y="5" width="2" height="4" fill="#1d2b53" />
        <rect x="7" y="4" width="2" height="1" fill="#ffec27" />
        <rect x="7" y="9" width="2" height="1" fill="#ffec27" />
        <g className="snow-fall" fill="#fff1e8">
          {FLAKES.flatMap(([x, y]) =>
            [-1, 0, 1, 2].map((k) => <rect key={`${x}-${y}-${k}`} x={x} y={y + k * FLAKE_PERIOD} width="1" height="1" opacity="0.85" />),
          )}
        </g>
        <rect y="23" width={W} height="5" fill="#fff1e8" />
        <rect y="23" width={W} height="1" fill="#c2c3c7" />
        <rect y="26" width={W} height="2" fill="#c2c3c7" opacity="0.6" />
        <rect x={TREE_CENTER - 1} y="4" width="2" height="2" fill="#ffec27" />
        {TREE_ROWS.map(([y, w]) => (
          <rect key={y} x={TREE_CENTER - w / 2} y={y} width={w} height="1" fill={y % 2 === 0 ? "#008751" : "#00b366"} />
        ))}
        <rect x={TREE_CENTER - 1} y="20" width="3" height="3" fill="#ab5236" />
        {TREE_LIGHTS.map(([x, y, tone]) => (
          <rect key={`${x}-${y}`} className={tone === "a" ? "twinkle-a" : "twinkle-b"} x={x} y={y} width="1" height="1" fill={tone === "a" ? "#ff004d" : "#ffec27"} />
        ))}
        <rect x="26" y="21" width="3" height="3" fill="#ff004d" />
        <rect x="26" y="22" width="3" height="1" fill="#fff1e8" />
        <rect x="27" y="21" width="1" height="3" fill="#fff1e8" />
        <rect x="30" y="22" width="2" height="2" fill="#29adff" />
      </svg>
      <div className="title-scene-text">
        <h1>타닥타닥</h1>
        <p className="title-scene-count">{countdown}</p>
      </div>
    </header>
  );
}

// 한국 시간 기준으로 2026-12-25까지 남은 날. 날이 지나면 "겨울 거실".
export function christmasCountdown(now = Date.now()): string {
  const kst = new Date(now + 9 * 60 * 60 * 1000);
  const today = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate());
  const days = Math.round((Date.UTC(2026, 11, 25) - today) / (24 * 60 * 60 * 1000));
  if (days > 0) return `크리스마스까지 ${days}일`;
  if (days === 0) return "메리 크리스마스";
  return "겨울 거실";
}
