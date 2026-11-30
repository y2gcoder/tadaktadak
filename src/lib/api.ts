import type { ApiError, ApiErrorCode, JoinResponse, MyRoomsResponse, RoomState } from "../../shared/rooms";

// 화면에서 부르는 방 API. 신원은 서버가 HttpOnly 세션 쿠키로 정하므로 화면은 참여자 ID를 보내지 않는다.
export class ApiFailure extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | "network";
  readonly retryAfterSeconds: number | undefined;

  constructor(status: number, code: ApiErrorCode | "network", retryAfterSeconds?: number) {
    super(`API ${status} ${code}`);
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function request<T>(method: "GET" | "POST", path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      signal,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiFailure(0, "network");
  }
  const data: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const err = data as Partial<ApiError> | undefined;
    throw new ApiFailure(res.status, err?.error ?? "internal", err?.retryAfterSeconds);
  }
  return data as T;
}

export const api = {
  createRoom: (name: string) => request<RoomState>("POST", "/api/rooms", { name }),
  joinRoom: (code: string, name: string) => request<JoinResponse>("POST", "/api/rooms/join", { code, name }),
  getRoom: (roomId: string, signal?: AbortSignal) =>
    request<RoomState>("GET", `/api/rooms/${encodeURIComponent(roomId)}`, undefined, signal),
  myRooms: (signal?: AbortSignal) => request<MyRoomsResponse>("GET", "/api/me/rooms", undefined, signal),
};
