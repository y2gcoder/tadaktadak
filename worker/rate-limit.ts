import { sha256Hex } from "./http";

export type RateLimitRule = { scope: string; limit: number; windowSeconds: number };

// 입장: 클라이언트 IP마다 10분에 10번까지. 맞는 코드로 들어간 시도는 되돌려 주므로 실제로는 틀린 코드만 센다.
export const JOIN_RULE: RateLimitRule = { scope: "join", limit: 10, windowSeconds: 10 * 60 };
// 개인 코드 재입장: 클라이언트 IP마다 10분에 10번까지. 맞는 코드로 들어간 시도는 되돌려 주므로 틀린 개인 코드만 센다.
// 재입장 요청의 방 입장 코드는 JOIN_RULE로 따로 센다(재입장 경로로 입장 코드를 더 많이 맞혀 보지 못하게).
export const REENTER_RULE: RateLimitRule = { scope: "reenter", limit: 10, windowSeconds: 10 * 60 };
// 방 만들기: 클라이언트 IP마다 1시간에 10개까지. 입장 코드 공간을 한 곳에서 채우지 못하게 한다.
export const CREATE_RULE: RateLimitRule = { scope: "create", limit: 10, windowSeconds: 60 * 60 };

export type RateLimitResult =
  | { allowed: true; refund: () => Promise<void> }
  | { allowed: false; retryAfterSeconds: number };

// 고정 창 카운터. 먼저 1을 더하고(원자적 upsert) 한도를 넘었는지 본다. 동시에 들어온 요청도 한도를 넘지 못한다.
export async function consume(db: D1Database, rule: RateLimitRule, key: string, nowMs = Date.now()): Promise<RateLimitResult> {
  const windowMs = rule.windowSeconds * 1000;
  const windowStart = Math.floor(nowMs / windowMs) * windowMs;
  const keyHash = await sha256Hex(key);

  const [, counted] = await db.batch<{ count: number }>([
    db.prepare("delete from rate_limits where scope = ? and window_start < ?").bind(rule.scope, windowStart),
    db
      .prepare(
        `insert into rate_limits (scope, key_hash, window_start, count) values (?, ?, ?, 1)
         on conflict (scope, key_hash, window_start) do update set count = count + 1
         returning count`,
      )
      .bind(rule.scope, keyHash, windowStart),
  ]);
  const count = counted?.results[0]?.count ?? Number.POSITIVE_INFINITY;

  if (count > rule.limit) {
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((windowStart + windowMs - nowMs) / 1000)) };
  }
  return {
    allowed: true,
    refund: async () => {
      await db
        .prepare("update rate_limits set count = count - 1 where scope = ? and key_hash = ? and window_start = ? and count > 0")
        .bind(rule.scope, keyHash, windowStart)
        .run();
    },
  };
}
