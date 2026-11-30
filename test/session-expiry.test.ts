import assert from "node:assert/strict";
import { test } from "node:test";
import { isSessionExpired, SESSION_MAX_AGE_SECONDS } from "../worker/session-expiry.ts";

const created = "2026-01-01T00:00:00.000Z";
const expiresAt = Date.parse(created) + SESSION_MAX_AGE_SECONDS * 1000;

test("유효기간은 쿠키 Max-Age와 같은 365일", () => {
  assert.equal(SESSION_MAX_AGE_SECONDS, 365 * 24 * 60 * 60);
});

test("만든 직후와 만료 1ms 전까지는 유효", () => {
  assert.equal(isSessionExpired(created, Date.parse(created)), false);
  assert.equal(isSessionExpired(created, expiresAt - 1), false);
});

test("유효기간이 꼭 찬 순간부터 만료", () => {
  assert.equal(isSessionExpired(created, expiresAt), true);
  assert.equal(isSessionExpired(created, expiresAt + 1), true);
});

test("읽을 수 없는 생성 시각은 만료로 본다", () => {
  assert.equal(isSessionExpired("", expiresAt - 1), true);
  assert.equal(isSessionExpired("not-a-date", Date.parse(created)), true);
});
