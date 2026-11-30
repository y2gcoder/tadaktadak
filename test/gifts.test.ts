import assert from "node:assert/strict";
import { test } from "node:test";
import { CARDS_OPEN_AT, normalizeCardBody } from "../shared/cards.ts";
import { GIFT_BODY_MAX_LENGTH, GIFTS_OPEN_AT, isGiftId, normalizeGiftBody } from "../shared/gifts.ts";

test("선물은 카드와 같은 시각(한국 시간 2026-12-25 0시)에 열린다", () => {
  assert.equal(GIFTS_OPEN_AT, CARDS_OPEN_AT);
  assert.equal(new Date(GIFTS_OPEN_AT).toLocaleString("sv-SE", { timeZone: "Asia/Seoul" }), "2026-12-25 00:00:00");
});

test("선물 글은 앞뒤 공백을 지운 1~200자(코드 포인트)이고 줄바꿈을 맞춘다", () => {
  assert.equal(normalizeGiftBody("  메리\r\n크리스마스 "), "메리\n크리스마스");
  assert.equal(normalizeGiftBody("🎁".repeat(GIFT_BODY_MAX_LENGTH)), "🎁".repeat(GIFT_BODY_MAX_LENGTH));
  assert.equal(normalizeGiftBody("가".repeat(GIFT_BODY_MAX_LENGTH + 1)), null);
  for (const value of ["", " \n\t ", "제어\u0007문자", 42, null]) assert.equal(normalizeGiftBody(value), null);
});

test("카드 글 규칙(500자)은 그대로다", () => {
  assert.equal(normalizeCardBody("가".repeat(500)), "가".repeat(500));
  assert.equal(normalizeCardBody("가".repeat(501)), null);
});

test("선물 ID는 32자리 소문자 16진수", () => {
  assert.equal(isGiftId("0123456789abcdef".repeat(2)), true);
  for (const value of ["0123456789ABCDEF".repeat(2), "a".repeat(31), "g".repeat(32), 1]) assert.equal(isGiftId(value), false);
});
