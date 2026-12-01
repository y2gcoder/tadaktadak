/// <reference types="vite/client" />

import { isRoomCreateRequestId } from "../../shared/room-create-observability.ts";

type CreateFailureStage = "fetch" | "response_body";
const message = "Room creation response unavailable";

const dsn = (import.meta.env?.VITE_SENTRY_DSN as string | undefined)?.trim();
let sentry: ReturnType<typeof initSentry> | undefined;

// 방 만들기 오류가 있을 때만 시작한다. 초대 링크로 처음 접속하거나 화면을 이동할 때는 SDK를 시작하지 않는다.
function initSentry(dsn: string) {
  return import("@sentry/browser").then(({ BrowserClient, Scope, defaultStackParser, makeFetchTransport }) => {
    const release = import.meta.env.VITE_APP_RELEASE || "unversioned";
    const environment = import.meta.env.MODE;
    const client = new BrowserClient({
      dsn,
      release,
      environment,
      integrations: [],
      dataCollection: { userInfo: false, httpHeaders: false, cookies: false, httpBodies: [], urlQueryParams: false },
      sendClientReports: false,
      stackParser: defaultStackParser,
      transport: makeFetchTransport,
      transportOptions: { fetchOptions: { credentials: "omit", referrerPolicy: "no-referrer" } },
      beforeSend(event, hint) {
        const { operation, stage, requestId } = event.tags ?? {};
        const { durationMs, errorType, status } = event.extra ?? {};
        if (event.message !== message || operation !== "room_create"
          || (stage !== "fetch" && stage !== "response_body")
          || typeof requestId !== "string" || !isRoomCreateRequestId(requestId)
          || typeof durationMs !== "number" || !Number.isSafeInteger(durationMs) || durationMs < 0
          || !isErrorType(errorType)) return null;
        hint.attachments = [];
        return {
          type: undefined,
          event_id: event.event_id,
          timestamp: event.timestamp,
          platform: "javascript",
          release,
          environment,
          message,
          level: "error",
          tags: { operation, stage, requestId },
          extra: {
            durationMs, errorType,
            ...(stage === "response_body" && typeof status === "number" && Number.isInteger(status) && status >= 200 && status < 300 ? { status } : {}),
          },
        };
      },
    });
    const scope = new Scope();
    scope.setClient(client);
    client.init();
    return scope;
  }).catch(() => undefined);
}

function errorType(error: unknown) {
  // 브라우저의 오류 이름을 아래 고정된 값으로 제한한다.
  const name = typeof error === "object" && error !== null && "name" in error ? error.name : undefined;
  return isErrorType(name) ? name : "Other";
}

function isErrorType(value: unknown): value is "TypeError" | "SyntaxError" | "AbortError" | "TimeoutError" | "Other" {
  return value === "TypeError" || value === "SyntaxError" || value === "AbortError" || value === "TimeoutError" || value === "Other";
}

export function reportRoomCreateFailure(
  requestId: string, startedAt: number, stage: CreateFailureStage, error: unknown, status?: number,
): void {
  if (!dsn) return;
  sentry ??= initSentry(dsn);
  const durationMs = Math.round(performance.now() - startedAt);
  // 원본 오류와 브라우저 상태는 넘기지 않는다. 별도 Scope로 자동 수집과 세션 추적을 피한다.
  void sentry.then((scope) => scope?.captureEvent({
    message,
    level: "error",
    tags: { operation: "room_create", stage, requestId },
    extra: { durationMs, errorType: errorType(error), ...(status === undefined ? {} : { status }) },
  })).catch(() => undefined);
}
