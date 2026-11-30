import { useEffect, useState } from "react";
import type { HealthResponse } from "../shared/health";

type Status = { state: "loading" } | { state: "done"; body: HealthResponse } | { state: "error"; message: string };

// 개발 골격의 앱 셸. 로컬 Worker API와 D1 바인딩이 연결됐는지 보여 준다. 제품 화면은 후속 작업에서 만든다.
export function App() {
  const [status, setStatus] = useState<Status>({ state: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/health", { signal: controller.signal })
      .then(async (res) => {
        // D1이 실패하면 Worker는 503과 함께 같은 형식의 본문을 보낸다.
        if (!res.headers.get("content-type")?.includes("application/json")) throw new Error(`HTTP ${res.status}`);
        setStatus({ state: "done", body: (await res.json()) as HealthResponse });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setStatus({ state: "error", message: String(error) });
      });
    return () => controller.abort();
  }, []);

  return (
    <main className="shell">
      <h1>타닥타닥</h1>
      <p>개발 골격</p>
      <dl data-testid="health">
        <dt>Worker API</dt>
        <dd data-testid="health-worker">{workerText(status)}</dd>
        <dt>D1</dt>
        <dd data-testid="health-d1">{d1Text(status)}</dd>
      </dl>
    </main>
  );
}

function workerText(status: Status): string {
  if (status.state === "loading") return "확인 중";
  if (status.state === "error") return `실패: ${status.message}`;
  return "연결됨";
}

function d1Text(status: Status): string {
  if (status.state === "loading") return "확인 중";
  if (status.state === "error") return "확인 못 함";
  const { d1 } = status.body;
  return d1.ok ? "연결됨 (select 1)" : `실패: ${d1.error}`;
}
