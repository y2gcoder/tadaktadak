// 선물 API 호출. 보낸 사람은 서버가 세션 쿠키로 정하므로 참여자 ID를 보내지 않는다.
import type { GiftsResponse, LeaveGiftRequest, LeaveGiftResponse } from "../../../shared/gifts.ts";
import type { ApiError } from "../../../shared/rooms.ts";
import { ApiFailure } from "../../lib/api.ts";

async function send(path: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, credentials: "same-origin", cache: "no-store" });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiFailure(0, "network");
  }
  if (!res.ok && res.status !== 304) {
    const err = (await res.json().catch(() => undefined)) as Partial<ApiError> | undefined;
    throw new ApiFailure(res.status, err?.error ?? "internal", err?.retryAfterSeconds);
  }
  return res;
}

const base = (roomId: string) => `/api/rooms/${roomId}/gifts`;

export const giftApi = {
  // 직접 붙인 If-None-Match에는 브라우저 캐시가 끼지 않고 304가 그대로 돌아온다.
  async list(roomId: string, etag: string | null, signal: AbortSignal): Promise<"not-modified" | { gifts: GiftsResponse; etag: string | null }> {
    const res = await send(base(roomId), { signal, headers: etag ? { "If-None-Match": etag } : undefined });
    if (res.status === 304) return "not-modified";
    return { gifts: (await res.json()) as GiftsResponse, etag: res.headers.get("ETag") };
  },
  async leave(roomId: string, gift: LeaveGiftRequest, signal: AbortSignal): Promise<LeaveGiftResponse> {
    const res = await send(`${base(roomId)}/items`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(gift),
    });
    return (await res.json()) as LeaveGiftResponse;
  },
};
