import type { ApiError, ApiErrorCode } from "../shared/rooms";

// API 응답은 방·세션 정보를 담으므로 어디에도 캐시하지 않는다.
export function json(body: unknown, init: { status?: number; headers?: HeadersInit } = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "no-store");
  return Response.json(body, { status: init.status ?? 200, headers });
}

export function apiError(status: number, error: ApiErrorCode, extra: Omit<ApiError, "error"> = {}, headers?: HeadersInit) {
  return json({ error, ...extra } satisfies ApiError, { status, headers });
}

// 상태를 바꾸는 요청은 같은 출처의 JSON만 받는다. 다른 사이트의 폼 제출이나 단순 요청으로 방을 만들거나 들어가지 못하게 한다.
export async function readJsonBody(request: Request): Promise<Record<string, unknown> | Response> {
  if (isCrossOrigin(request)) return apiError(403, "forbidden_origin");
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) {
    return apiError(400, "invalid_request");
  }
  try {
    const body: unknown = await request.json();
    if (typeof body !== "object" || body === null || Array.isArray(body)) return apiError(400, "invalid_request");
    return body as Record<string, unknown>;
  } catch {
    return apiError(400, "invalid_request");
  }
}

// 본문 없는 상태 변경 요청(DELETE)도 같은 출처에서 온 것만 받는다.
export function isCrossOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  return origin !== null && origin !== new URL(request.url).origin;
}

export function randomToken(bytes: number): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...buf)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(value: string | Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", typeof value === "string" ? new TextEncoder().encode(value) : value);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// 운영에서는 Cloudflare가 CF-Connecting-IP를 실제 접속 주소로 덮어쓴다. 로컬 workerd는 요청 값을 그대로 넘기므로
// 검증 스크립트가 이 헤더로 서로 다른 클라이언트를 흉내 낸다.
export function clientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") ?? "unknown";
}
