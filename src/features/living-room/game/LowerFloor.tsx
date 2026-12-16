import { memo } from "react";
import { COLUMNS, ENTRANCE_MAT, FURNITURE, TILE, type RoomMap } from "./room-map";

// 거실 그림 아래에 새로 그린 바닥. 좌표는 지도 픽셀이고 색은 거실 그림의 팔레트다.
// 마루는 그림 맨 아래 줄 다음부터 같은 순서(6픽셀 판자 + 1픽셀 틈)로 이어진다. 가구 자리는 room-map의 FURNITURE다.
const PLANKS = ["#69483f", "#765044", "#62423a"] as const;
const SEAM = "#432e30";
const JOINT = "#513837";
const GRAIN = "#6b4940";
const JOINT_OFFSETS = [13, 3, 19] as const;
const WIDTH = COLUMNS * TILE;

type Pixel = readonly [x: number, y: number, width: number, height: number, fill: string];

function floorPixels(top: number, bottom: number): Pixel[] {
  const pixels: Pixel[] = [];
  for (let y = top, row = 0; y < bottom; y += 7, row++) {
    pixels.push([0, y, WIDTH, 6, PLANKS[row % PLANKS.length]!], [0, y + 6, WIDTH, 1, SEAM]);
    for (let x = JOINT_OFFSETS[row % JOINT_OFFSETS.length]!; x < WIDTH; x += 25) {
      pixels.push([x, y, 1, 6, JOINT], [x + 7, y + 3, 5, 1, GRAIN]);
    }
  }
  return pixels;
}

function sofa(x: number, y: number): Pixel[] {
  return [
    [x + 1, y + 15, 46, 1, SEAM],
    [x, y + 2, 48, 12, "#8c4851"],
    [x + 1, y + 2, 46, 2, "#aa555f"],
    [x + 18, y + 4, 1, 9, "#734856"],
    [x + 30, y + 4, 1, 9, "#734856"],
    [x, y, 6, 14, "#734856"],
    [x + 42, y, 6, 14, "#734856"],
    [x, y, 6, 2, "#9b5863"],
    [x + 42, y, 6, 2, "#9b5863"],
    [x, y + 13, 48, 1, "#261c27"],
    [x + 2, y + 14, 2, 2, "#261c27"],
    [x + 44, y + 14, 2, 2, "#261c27"],
  ];
}

function lamp(x: number, y: number): Pixel[] {
  return [
    [x, y + 8, 8, 6, "#9b5f4e"],
    [x, y + 8, 8, 1, "#c08b64"],
    [x + 1, y + 14, 1, 2, "#462e31"],
    [x + 6, y + 14, 1, 2, "#462e31"],
    [x + 3, y + 4, 2, 4, "#462e31"],
    [x + 1, y, 6, 4, "#ffd592"],
    [x + 1, y + 3, 6, 1, "#f2bd7f"],
  ];
}

function logs(x: number, y: number): Pixel[] {
  return [
    [x, y + 3, 16, 5, "#966049"],
    [x, y + 5, 16, 1, "#765044"],
    [x, y + 7, 16, 1, "#62423a"],
    ...[[1, 1], [6, 0], [11, 1]].flatMap(([dx, dy]): Pixel[] => [
      [x + dx!, y + dy!, 4, 3, "#c08b64"],
      [x + dx! + 1, y + dy! + 1, 2, 1, "#9b5f4e"],
    ]),
  ];
}

function plant(x: number, y: number): Pixel[] {
  return [
    [x + 3, y - 4, 2, 8, "#2b694a"],
    [x + 1, y - 2, 2, 5, "#2b694a"],
    [x + 5, y - 3, 2, 6, "#2b694a"],
    [x + 2, y - 3, 1, 2, "#547457"],
    [x + 5, y - 2, 1, 2, "#547457"],
    [x + 4, y - 4, 1, 3, "#547457"],
    [x + 1, y + 3, 6, 5, "#b47860"],
    [x, y + 3, 8, 1, "#c58168"],
    [x + 1, y + 7, 6, 1, "#9b5f4e"],
  ];
}

function mat(x: number, y: number, width: number): Pixel[] {
  return [
    [x, y + 1, width, 6, "#9b5863"],
    [x + 1, y + 2, width - 2, 4, "#8c4851"],
    ...Array.from({ length: Math.floor((width - 4) / 4) }, (_, i): Pixel => [x + 3 + i * 4, y + 3, 2, 2, "#ce777e"]),
  ];
}

function frontWall(y: number, doorX: number, doorWidth: number): Pixel[] {
  return [
    [0, y, WIDTH, 8, "#234541"],
    [0, y + 3, WIDTH, 1, "#22553f"],
    [0, y, WIDTH, 2, "#a6806f"],
    [0, y + 7, WIDTH, 1, "#211920"],
    [doorX, y, doorWidth, 8, "#201923"],
    [doorX - 1, y, 1, 8, "#8e665f"],
    [doorX + doorWidth, y, 1, 8, "#8e665f"],
  ];
}

export const LowerFloor = memo(function LowerFloor({ map }: { map: RoomMap }) {
  const height = map.rows.length * TILE;
  const at = (row: number) => (map.lowerRow + row) * TILE;
  const [matX, matY, matWidth] = ENTRANCE_MAT;
  const pixels = [
    ...floorPixels(map.sceneHeight, height),
    ...sofa(FURNITURE.sofa[0] * TILE, at(FURNITURE.sofa[1])),
    ...lamp(FURNITURE.lamp[0] * TILE, at(FURNITURE.lamp[1])),
    ...logs(FURNITURE.logs[0] * TILE, at(FURNITURE.logs[1])),
    ...plant(FURNITURE.plant[0] * TILE, at(FURNITURE.plant[1])),
    ...mat(matX * TILE, at(matY), matWidth * TILE),
    ...frontWall(height - TILE, matX * TILE, matWidth * TILE),
  ];
  return (
    <svg
      className="winter-room__floor"
      viewBox={`0 ${map.sceneHeight} ${WIDTH} ${height - map.sceneHeight}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      {pixels.map(([x, y, width, h, fill], index) => <rect key={index} x={x} y={y} width={width} height={h} fill={fill} />)}
    </svg>
  );
});
