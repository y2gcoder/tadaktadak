// 세션 유효기간. 브라우저 쿠키의 Max-Age와 서버 판정이 같은 값을 쓴다.
// 이 파일은 다른 모듈을 가져오지 않아 node --test로 바로 시험한다(test/session-expiry.test.ts).
export const SESSION_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

// 만든 시각에서 유효기간이 꼭 찬 순간부터 만료다. 읽을 수 없는 시각은 만료로 본다.
export function isSessionExpired(createdAt: string, nowMs: number): boolean {
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return true;
  return nowMs >= created + SESSION_MAX_AGE_SECONDS * 1000;
}
