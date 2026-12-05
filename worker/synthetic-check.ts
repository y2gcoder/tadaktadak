import { PHOTO_STORAGE_STATE_SQL, photoR2Required } from "../shared/photo-storage.ts";

// Cron 트리거(wrangler.jsonc의 triggers.crons)로 5분마다 도는 합성 점검. 요청이 없는 시간에도 D1과 사진 R2 장애를 로그로 남겨
// Cloudflare Monitors가 알리게 한다(docs/photo-recovery.md). 성공하면 아무것도 남기지 않는다.
// D1 쿼리 1회로 상태를 읽고, 사진 상세에 R2가 필요한 상태(배포 가드와 같은 규칙)일 때만 R2를 HEAD 1회로 확인한다.
// 실패 로그는 사용자 요청의 이벤트와 섞이지 않게 synthetic_check_failed 하나로 남기고, 한 번 실행에 최대 1건이다.
// 원본 예외 메시지·키 이름·ID는 남기지 않는다.

// 사진 객체(photos/v2/) 밖의 고정 키. 객체를 쓰지 않으므로 HEAD는 null을 돌려주고 사용자 데이터를 읽지 않는다.
export const R2_PROBE_KEY = "synthetic-check/absent";
const CHECK_TIMEOUT_MS = 10_000;

export type SyntheticCheckFailure = {
  check: "d1" | "r2" | "worker";
  reason: "binding_missing" | "request_failed";
};

// 점검에 쓰는 바인딩 메서드만 둔다(Env의 D1Database·R2Bucket이 그대로 맞는다).
type CheckEnv = {
  DB?: { prepare(sql: string): { first(): Promise<unknown> } };
  PHOTO_DETAILS?: { head(key: string): Promise<unknown> };
};

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms);
  });
  return Promise.race([work, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

// D1을 읽지 못하면 R2가 필요한지 알 수 없으므로 R2는 보지 않는다(D1 실패 한 건만 남긴다).
export async function runSyntheticCheck(env: CheckEnv, timeoutMs = CHECK_TIMEOUT_MS): Promise<SyntheticCheckFailure | null> {
  let required: boolean | null;
  try {
    required = photoR2Required(await withTimeout(env.DB!.prepare(PHOTO_STORAGE_STATE_SQL).first(), timeoutMs));
  } catch {
    required = null;
  }
  if (required === null) return { check: "d1", reason: "request_failed" };
  if (!required) return null;

  const bucket = env.PHOTO_DETAILS;
  if (!bucket) return { check: "r2", reason: "binding_missing" };
  try {
    await withTimeout(bucket.head(R2_PROBE_KEY), timeoutMs);
  } catch {
    return { check: "r2", reason: "request_failed" };
  }
  return null;
}

export async function scheduledCheck(env: CheckEnv, timeoutMs?: number): Promise<void> {
  let failure: SyntheticCheckFailure | null;
  try {
    failure = await runSyntheticCheck(env, timeoutMs);
  } catch {
    failure = { check: "worker", reason: "request_failed" };
  }
  if (failure) console.error({ event: "synthetic_check_failed", ...failure });
}
