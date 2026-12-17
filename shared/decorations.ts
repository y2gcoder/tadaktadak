// 트리 장식(#8): 화면과 Worker가 함께 쓰는 API 형식과 입력 규칙.
// 좌표는 거실 그림(winter-room.png, 128×144) 픽셀 단위의 정수이고 장식 그림의 가운데를 가리킨다.

export const DECORATION_KINDS = ["ball", "star", "bell", "heart"] as const;
export type DecorationKind = (typeof DECORATION_KINDS)[number];
export const DECORATIONS_PER_PARTICIPANT = 6;

// 열린 거실이 장식 목록을 다시 읽는 간격. 친구가 단 장식이 몇 초 안에 보여야 한다.
export const DECORATION_POLL_MS = 3000;

export type Decoration = {
  id: string;
  participantId: string;
  kind: DecorationKind;
  x: number;
  y: number;
  // 서버가 저장할 때마다 1씩 올리는 번호(처음 1). 옮기기는 이 번호를 보고 조건부로 바꾼다.
  version: number;
  updatedAt: string;
};

// GET /api/rooms/:roomId/decorations
export type DecorationsResponse = { decorations: Decoration[] };
// POST /api/rooms/:roomId/decorations {id, kind, x, y}
//   id는 화면이 만든 UUID다. 응답을 못 받아 같은 id로 다시 보내도 장식이 하나만 생긴다(처음 저장이면 201, 이미 있으면 200).
// PATCH /api/rooms/:roomId/decorations/:id {x, y, version}
//   version은 화면이 마지막으로 본 그 장식의 서버 번호다. 서버의 번호와 같을 때만 옮기고 번호를 올린다.
//   다르면(그 사이 다른 탭·기기에서 옮겼거나, 늦게 도착한 옛 요청) 바꾸지 않고 409 decoration_conflict로 답한다.
//   순서는 서버 번호로만 정하므로 기기 시계가 틀려도 영향이 없다.
export type DecorationResponse = { decoration: Decoration };

export type DecorationErrorCode =
  | "invalid_decoration"
  | "decoration_not_found"
  | "decoration_conflict"
  | "decoration_limit"
  | "not_owner";

// 장식 ID는 소문자 UUID다(서버 경로와 화면이 같은 규칙으로 거른다).
export function isDecorationId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}

export function isDecorationVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

// 트리의 초록 부분(별 아래 꼭짓점 x=100, y=38에서 아래로 넓어지는 삼각형) 안쪽. 장식 가운데가 가장자리에서 2px쯤 들어와야 한다.
export const TREE_BOUNDS = { apexX: 100, topY: 43, bottomY: 100 } as const;
// 트리 위 모든 장식 자리를 담는 사각형. 거실 지도는 이 영역을 그대로 옮겨 트리 위에 장식을 그린다.
export const TREE_AREA = { x: 76, y: 36, width: 48, height: 66 } as const;

export function treeHalfWidth(y: number): number {
  return Math.floor((2 * y - 86) / 5);
}

export function isOnTree(x: number, y: number): boolean {
  if (!Number.isInteger(x) || !Number.isInteger(y)) return false;
  if (y < TREE_BOUNDS.topY || y > TREE_BOUNDS.bottomY) return false;
  return Math.abs(x - TREE_BOUNDS.apexX) <= treeHalfWidth(y);
}

// 트리 밖을 가리킨 좌표를 가장 가까운 트리 안 좌표로 당긴다(끌어서 옮길 때 손가락이 트리 밖으로 나가도 따라오게).
export function clampToTree(x: number, y: number): { x: number; y: number } {
  const cy = Math.min(TREE_BOUNDS.bottomY, Math.max(TREE_BOUNDS.topY, Math.round(y)));
  const half = treeHalfWidth(cy);
  const cx = Math.min(TREE_BOUNDS.apexX + half, Math.max(TREE_BOUNDS.apexX - half, Math.round(x)));
  return { x: cx, y: cy };
}

export function isDecorationKind(value: unknown): value is DecorationKind {
  return typeof value === "string" && (DECORATION_KINDS as readonly string[]).includes(value);
}

// 요청 본문에서 좌표를 읽는다. 정수이고 트리 위일 때만 받는다.
export function readPosition(body: Record<string, unknown>): { x: number; y: number } | null {
  const { x, y } = body;
  if (typeof x !== "number" || typeof y !== "number") return null;
  return isOnTree(x, y) ? { x, y } : null;
}
