// 화면과 Worker가 함께 쓰는 /api/health 응답 형식. D1까지 연결되면 200, 아니면 503으로 같은 형식을 보낸다.
// 실패 원인(예외 문자열)은 응답에 싣지 않고 Worker 로그에만 남긴다.
export type HealthResponse =
  | { ok: true; worker: "ok"; d1: { ok: true } }
  | { ok: false; worker: "ok"; d1: { ok: false; error: "d1_unavailable" } };

// 화면이 받은 JSON이 위 형식인지 확인한다. 형식이 다르면 연결 실패로 본다.
export function isHealthResponse(value: unknown): value is HealthResponse {
  if (typeof value !== "object" || value === null) return false;
  const { ok, worker, d1 } = value as Record<string, unknown>;
  if (worker !== "ok" || typeof d1 !== "object" || d1 === null) return false;
  const d1Fields = d1 as Record<string, unknown>;
  if (ok === true) return d1Fields.ok === true;
  return ok === false && d1Fields.ok === false && d1Fields.error === "d1_unavailable";
}
