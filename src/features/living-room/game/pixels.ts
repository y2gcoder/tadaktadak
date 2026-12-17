// 거실 지도와 캐릭터의 픽셀 그림 재료. 화면(React)과 떨어져 있어 node에서도 그림을 펼쳐 볼 수 있다.

// 지도(또는 스프라이트) 픽셀 좌표의 사각형 하나와 그 색.
export type Pixel = readonly [x: number, y: number, width: number, height: number, fill: string];

// 글자 하나가 한 픽셀인 그림을 (x, y)에 놓는다. '.'은 비운다.
export function sprite(rows: readonly string[], colors: Readonly<Record<string, string>>, x = 0, y = 0): Pixel[] {
  return rows.flatMap((row, dy) =>
    [...row].flatMap((cell, dx): Pixel[] => {
      if (cell === ".") return [];
      const fill = colors[cell];
      if (!fill) throw new Error(`색이 없는 글자 '${cell}'`);
      return [[x + dx, y + dy, 1, 1, fill]];
    }),
  );
}

export const mirror = (rows: readonly string[]) => rows.map((row) => [...row].reverse().join(""));

// 칠하는 순서를 지키며, 이어서 나오는 같은 색 사각형을 path 하나로 묶는다.
export function toPaths(pixels: readonly Pixel[]): Array<{ fill: string; d: string }> {
  const runs: Array<{ fill: string; d: string }> = [];
  for (const [x, y, width, height, fill] of pixels) {
    const last = runs.at(-1);
    const d = `M${x} ${y}h${width}v${height}h${-width}z`;
    if (last?.fill === fill) last.d += d;
    else runs.push({ fill, d });
  }
  return runs;
}
