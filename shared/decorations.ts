// 트리 장식(#8): 화면과 Worker가 함께 쓰는 API 형식과 입력 규칙.
// 좌표는 거실 그림(winter-room.png, 128×144) 픽셀 단위의 정수이고 장식 그림의 가운데를 가리킨다.

export const DECORATION_KINDS = ["ball", "star", "bell", "heart"] as const;
export type DecorationKind = (typeof DECORATION_KINDS)[number];

// 한 참여자가 달 수 있는 장식 수. 트리가 작아서 몇 명이 나눠 달 만큼만 둔다.
export const DECORATIONS_PER_PARTICIPANT = 10;

// 열린 거실이 장식 목록을 다시 읽는 간격. 친구가 단 장식이 몇 초 안에 보여야 한다.
export const DECORATION_POLL_MS = 3000;

export type Decoration = {
  id: string;
  participantId: string;
  kind: DecorationKind;
  x: number;
  y: number;
  updatedAt: string;
};

// GET /api/rooms/:roomId/decorations
export type DecorationsResponse = { decorations: Decoration[] };
// POST /api/rooms/:roomId/decorations {kind, x, y}, PATCH /api/rooms/:roomId/decorations/:id {x, y}
export type DecorationResponse = { decoration: Decoration };

export type DecorationErrorCode = "invalid_decoration" | "decoration_limit" | "decoration_not_found" | "not_owner";

// 트리의 초록 부분(별 아래 꼭짓점 x=100, y=38에서 아래로 넓어지는 삼각형) 안쪽. 장식 가운데가 가장자리에서 2px쯤 들어와야 한다.
export const TREE_BOUNDS = { apexX: 100, topY: 43, bottomY: 100 } as const;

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
