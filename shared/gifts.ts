// 트리 아래 방 전체 선물(#25): 화면과 Worker가 함께 쓰는 API 형식과 입력 규칙.
// 공개 시각은 카드와 같은 CARDS_OPEN_AT(한국 시간 2026-12-25 00:00)이고 서버 시각으로 판정한다. 선물에는 작성 마감이 없다.
import { CARDS_OPEN_AT, isCardId, normalizeMessageBody } from "./cards.ts";

export const GIFTS_OPEN_AT = CARDS_OPEN_AT;
export const GIFT_BODY_MAX_LENGTH = 200;
// 열린 거실이 선물 목록을 다시 읽는 간격(장식과 같다).
export const GIFT_POLL_MS = 3000;

// POST /api/rooms/:roomId/gifts. giftId는 화면이 만든 32자리 소문자 16진수라 다시 보내도 한 번만 저장된다.
export type LeaveGiftRequest = { giftId: string; body: string };
export type LeaveGiftResponse = { id: string };

// GET /api/rooms/:roomId/gifts. 공개 전에는 상자를 그릴 ID만 주고 보낸 사람과 글은 주지 않는다.
// 공개 뒤에는 그 방의 참여자 모두가 남긴 순서대로 보낸 사람(입장할 때 쓴 이름)과 글을 받는다.
export type WrappedGift = { id: string };
export type OpenedGift = { id: string; from: { id: string; name: string }; body: string };
export type GiftsResponse =
  | { open: false; opensAt: string; gifts: WrappedGift[] }
  | { open: true; opensAt: string; gifts: OpenedGift[] };

export const isGiftId = isCardId;

export function normalizeGiftBody(value: unknown): string | null {
  return normalizeMessageBody(value, GIFT_BODY_MAX_LENGTH);
}
