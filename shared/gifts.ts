// 트리 아래 방 전체 선물(#25): 화면과 Worker가 함께 쓰는 API 형식과 입력 규칙.
// 공개 시각은 카드와 같은 CARDS_OPEN_AT(한국 시간 2026-12-25 00:00)이고 서버 시각으로 판정한다. 선물에는 작성 마감이 없다.
import { CARDS_OPEN_AT, isCardId, normalizeMessageBody } from "./cards.ts";

export const GIFTS_OPEN_AT = CARDS_OPEN_AT;
export const GIFTS_PER_PARTICIPANT = 2;
export const GIFT_BODY_MAX_LENGTH = 200;
// 열린 거실이 선물 목록을 다시 읽는 간격(장식과 같다).
export const GIFT_POLL_MS = 3000;

export const GIFT_ITEMS = ["cocoa", "cookie", "star"] as const;
export type GiftItem = (typeof GIFT_ITEMS)[number];

// POST /api/rooms/:roomId/gifts/items. giftId는 화면이 만든 32자리 소문자 16진수다.
export type LeaveGiftRequest = { giftId: string; item: GiftItem; body?: string };
export type LeaveGiftResponse = { id: string };

// GET /api/rooms/:roomId/gifts. 공개 전에는 상자 ID만, 공개 뒤에는 남긴 순서대로 아이템·보낸 사람·글을 받는다.
// 글이 없는 아이템 선물은 body가 빈 문자열이고, 기존 글 선물은 item이 없다.
export type WrappedGift = { id: string };
export type OpenedGift = { id: string; from: { id: string; name: string }; item?: GiftItem; body: string };
export type GiftsResponse =
  | { open: false; opensAt: string; gifts: WrappedGift[] }
  | { open: true; opensAt: string; gifts: OpenedGift[] };

export const isGiftId = isCardId;

export function isGiftItem(value: unknown): value is GiftItem {
  return GIFT_ITEMS.some((item) => value === item);
}

export function normalizeGiftBody(value: unknown): string | null {
  return normalizeMessageBody(value, GIFT_BODY_MAX_LENGTH);
}

export function normalizeOptionalGiftBody(value: unknown): string | null {
  if (value === undefined || (typeof value === "string" && !value.trim())) return "";
  return normalizeGiftBody(value);
}
