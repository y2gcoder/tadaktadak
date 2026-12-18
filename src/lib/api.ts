import type { CardInboxResponse, ReceivedCard, SendCardRequest, SendCardResponse } from "../../shared/cards";
import type {
  ApiError,
  ApiErrorCode,
  ColorRequest,
  ColorResponse,
  JoinResponse,
  MyRoomsResponse,
  PersonalCodeResponse,
  ReenterRequest,
  RoomState,
} from "../../shared/rooms";
import { ROOM_CREATE_REQUEST_ID } from "../../shared/room-create-observability.ts";
import { randomUuid } from "../../shared/uuid.ts";
import { reportRoomCreateFailure } from "./room-create-observability.ts";

// 화면에서 부르는 방 API. 신원은 서버가 HttpOnly 세션 쿠키로 요청자의 신원을 정한다.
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

async function request<T>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
  signal?: AbortSignal,
  roomCreate?: { requestId: string; startedAt: number },
): Promise<T> {
  const headers = body === undefined ? undefined : new Headers({ "Content-Type": "application/json" });
  if (roomCreate) headers?.set(ROOM_CREATE_REQUEST_ID, roomCreate.requestId);
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      signal,
      credentials: "same-origin",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (roomCreate) reportRoomCreateFailure(roomCreate.requestId, roomCreate.startedAt, "fetch", error);
    throw new ApiFailure(0, "network");
  }
  const data: unknown = await res.json().catch((error: unknown) => {
    if (roomCreate && res.ok) {
      reportRoomCreateFailure(roomCreate.requestId, roomCreate.startedAt, "response_body", error, res.status);
      throw error;
    }
    return undefined;
  });
  if (!res.ok) {
    const err = data as Partial<ApiError> | undefined;
    throw new ApiFailure(res.status, err?.error ?? "internal", err?.retryAfterSeconds);
  }
  return data as T;
}

export const api = {
  sendCard: (roomId: string, card: SendCardRequest, signal?: AbortSignal) =>
    request<SendCardResponse>("POST", `/api/rooms/${roomId}/cards`, card, signal),
  // 공개 여부는 서버 시각으로 정한다. 화면은 응답대로만 보여 준다.
  cardInbox: (roomId: string, signal?: AbortSignal) =>
    request<CardInboxResponse>("GET", `/api/rooms/${roomId}/cards`, undefined, signal),
  readCard: (roomId: string, cardId: string, signal?: AbortSignal) =>
    request<ReceivedCard>("GET", `/api/rooms/${roomId}/cards/${cardId}`, undefined, signal),
  createRoom: (name: string) => request<RoomState>("POST", "/api/rooms", { name }, undefined, {
    requestId: randomUuid(),
    startedAt: performance.now(),
  }),
  joinRoom: (code: string, name: string) => request<JoinResponse>("POST", "/api/rooms/join", { code, name }),
  getRoom: (roomId: string, signal?: AbortSignal) =>
    request<RoomState>("GET", `/api/rooms/${roomId}`, undefined, signal),
  saveColor: (roomId: string, body: ColorRequest, signal?: AbortSignal) =>
    request<ColorResponse>("POST", `/api/rooms/${roomId}/color`, body, signal),
  recordWinter2026Return: (roomId: string, signal: AbortSignal) =>
    request<void>("POST", `/api/rooms/${roomId}/winter-2026-return`, {}, signal),
  rotateRoomCode: (roomId: string, code: string, signal: AbortSignal) =>
    request<RoomState>("POST", `/api/rooms/${roomId}/invite-code`, { code }, signal),
  removeParticipant: (roomId: string, participantId: string, signal: AbortSignal) =>
    request<RoomState>("DELETE", `/api/rooms/${roomId}/participants/${participantId}`, undefined, signal),
  myRooms: (signal?: AbortSignal) => request<MyRoomsResponse>("GET", "/api/me/rooms", undefined, signal),
  // 다른 브라우저에서 방 입장 코드 + 개인 코드로 기존 참여자에 잇는다.
  reenterRoom: (body: ReenterRequest) => request<JoinResponse>("POST", "/api/rooms/reenter", body),
  personalCode: (roomId: string, signal?: AbortSignal) =>
    request<PersonalCodeResponse>("GET", `/api/rooms/${roomId}/personal-code`, undefined, signal),
};
