import type { HealthResponse } from "../shared/health";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      const body = await health(env);
      return Response.json(body, { status: body.ok ? 200 : 503 });
    }

    if (url.pathname.startsWith("/api/")) {
      return Response.json({ error: "not_found" }, { status: 404 });
    }

    // 화면 경로는 정적 자산과 SPA 대체(index.html)가 처리하므로 Worker까지 오지 않는다.
    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<Env>;

// Worker가 응답하는지, D1 바인딩으로 쿼리가 실행되는지 확인한다. 테이블은 만들지 않는다.
async function health(env: Env): Promise<HealthResponse> {
  try {
    const row = await env.DB.prepare("select 1 as one").first<{ one: number }>();
    if (row?.one !== 1) throw new Error(`예상하지 못한 결과: ${JSON.stringify(row)}`);
    return { ok: true, worker: "ok", d1: { ok: true } };
  } catch (error) {
    console.error("D1 health check failed", error);
    return { ok: false, worker: "ok", d1: { ok: false, error: "d1_unavailable" } };
  }
}
