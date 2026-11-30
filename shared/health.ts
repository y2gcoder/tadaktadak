// 화면과 Worker가 함께 쓰는 /api/health 응답 형식. D1까지 연결되면 200, 아니면 503으로 같은 형식을 보낸다.
export type HealthResponse = {
  ok: boolean;
  worker: "ok";
  d1: { ok: true } | { ok: false; error: string };
};
