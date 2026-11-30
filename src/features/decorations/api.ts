// 트리 장식 API 호출. 소유자는 서버가 세션 쿠키로 정하므로 참여자 ID를 보내지 않는다.
import type { ApiError } from "../../../shared/rooms.ts";
import type { DecorationResponse, DecorationsResponse } from "../../../shared/decorations.ts";
import { ApiFailure } from "../../lib/api.ts";
import type { DecorationApi } from "./sync.ts";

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

function jsonInit(method: "POST" | "PATCH", body: unknown, signal: AbortSignal): RequestInit {
  return { method, signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

const base = (roomId: string) => `/api/rooms/${roomId}/decorations`;

export const decorationApi: DecorationApi = {
  async list(roomId, etag, signal) {
    // 직접 붙인 If-None-Match에는 브라우저 캐시가 끼지 않고 304가 그대로 돌아온다.
    const res = await send(base(roomId), { signal, headers: etag ? { "If-None-Match": etag } : undefined });
    if (res.status === 304) return "not-modified";
    const body = (await res.json()) as DecorationsResponse;
    return { decorations: body.decorations, etag: res.headers.get("ETag") };
  },
  async add(roomId, input, signal) {
    const res = await send(base(roomId), jsonInit("POST", input, signal));
    return ((await res.json()) as DecorationResponse).decoration;
  },
  async move(roomId, id, input, signal) {
    const res = await send(`${base(roomId)}/${id}`, jsonInit("PATCH", input, signal));
    return ((await res.json()) as DecorationResponse).decoration;
  },
  async remove(roomId, id, signal) {
    await send(`${base(roomId)}/${id}`, { method: "DELETE", signal });
  },
};
