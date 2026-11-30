// /api/health 응답 형식(scripts/smoke.sh가 확인한다). D1까지 연결되면 200, 아니면 503으로 같은 형식을 보낸다.
// 실패 원인(예외 문자열)은 응답에 싣지 않고 Worker 로그에만 남긴다.
export type HealthResponse =
  | { ok: true; worker: "ok"; d1: { ok: true } }
  | { ok: false; worker: "ok"; d1: { ok: false; error: "d1_unavailable" } };

