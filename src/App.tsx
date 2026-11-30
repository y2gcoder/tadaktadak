import { useEffect, useState } from "react";
import { type HealthResponse, isHealthResponse } from "../shared/health";

type Status = { state: "loading" } | { state: "done"; body: HealthResponse } | { state: "error"; message: string };

// 개발 골격의 앱 셸. 로컬 Worker API와 D1 바인딩이 연결됐는지 보여 준다. 제품 화면은 후속 작업에서 만든다.
export function App() {
  const [status, setStatus] = useState<Status>({ state: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    loadHealth(controller.signal)
      .then((body) => setStatus({ state: "done", body }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setStatus({ state: "error", message: error instanceof Error ? error.message : String(error) });
      });
    return () => controller.abort();
  }, []);

  return (
    <main className="shell">
      <h1>타닥타닥</h1>
      <p>개발 골격</p>
      {/* 확인 결과가 비동기로 바뀌므로 role="status"로 보조 기술에 알린다. */}
      <div role="status" aria-busy={status.state === "loading"}>
        <dl data-testid="health">
          <dt>Worker API</dt>
          <dd data-testid="health-worker">{workerText(status)}</dd>
          <dt>D1</dt>
          <dd data-testid="health-d1">{d1Text(status)}</dd>
        </dl>
      </div>
    </main>
  );
}

// D1이 실패하면 Worker는 503과 함께 같은 형식의 본문을 보낸다. 형식이 다른 응답은 실패로 본다.
async function loadHealth(signal: AbortSignal): Promise<HealthResponse> {
  const res = await fetch("/api/health", { signal });
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new Error(`HTTP ${res.status}, JSON이 아닌 응답`);
  }
  if (!isHealthResponse(body)) throw new Error(`HTTP ${res.status}, 알 수 없는 응답 형식`);
  return body;
}

function workerText(status: Status): string {
  if (status.state === "loading") return "확인 중";
  if (status.state === "error") return `실패: ${status.message}`;
  return "연결됨";
}

function d1Text(status: Status): string {
  if (status.state === "loading") return "확인 중";
  if (status.state === "error") return "확인 못 함";
  return status.body.ok ? "연결됨 (select 1)" : "실패: D1에 연결하지 못했습니다";
}
