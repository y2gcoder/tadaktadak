// 화면과 Worker가 함께 쓰는 방·입장 API 형식과 입력 규칙.
import type { DecorationErrorCode } from "./decorations";
import type { HeroColor } from "./hero-colors";
import type { Photo } from "./photos";

export const ROOM_CODE_LENGTH = 8;
export const NAME_MAX_LENGTH = 12;
export const ROOM_PARTICIPANT_LIMIT = 6;

export type ParticipantRole = "owner" | "member";

export type Participant = {
  id: string;
  name: string;
  role: ParticipantRole;
  // 옷장에서 고른 색. 고르지 않았으면 null이고, 화면이 선반 순서의 기본 색을 쓴다.
  color: HeroColor | null;
  // 색 저장 순번. 색을 저장할 때마다 1씩 오른다(처음 0). 화면은 이보다 낮은 순번의 방 상태로 내 색을 되돌리지 않는다.
  colorRevision: number;
};

// GET /api/rooms/:roomId, POST /api/rooms, POST /api/rooms/join 이 돌려주는 방 상태.
// me는 요청한 브라우저 세션에 묶인 참여자다(서버가 세션으로 정한다).
export type RoomState = {
  room: { id: string; code: string; createdAt: string };
  me: Participant;
  participants: Participant[];
  photos: Photo[];
  winter2026ReturnOpen?: true;
};

// POST /api/rooms/:roomId/color {color}: 이 브라우저 세션의 참여자 색만 바꾸고 저장한 색과 그 저장의 순번(ColorResponse)을 돌려준다.
// null이면 고른 색을 지워 선반 순서의 기본 색으로 돌아간다. 방 상태는 돌려주지 않는다(늦게 온 응답이 새 방 상태를 덮지 않게).
export type ColorRequest = { color: HeroColor | null };
export type ColorResponse = { color: HeroColor | null; colorRevision: number };

export type JoinResponse = RoomState & { rejoined: boolean };

// GET /api/me/rooms: 이 브라우저가 참여한 방 목록(같은 브라우저에서 이어 들어가기).
export type MyRoomsResponse = {
  rooms: { id: string; me: Participant; joinedAt: string }[];
};

// POST /api/rooms/reenter 요청. 개인 코드(personalCode, 참여자 한 명만 안다) 하나로 서버가 참여자와 방을 찾아
// 이 브라우저를 그 참여자에 잇는다. 방 입장 코드(숫자 8자리, 방 전체가 공유)는 새 참여자 입장(/api/rooms/join)에만 쓴다.
// 응답은 JoinResponse다. 이 브라우저가 그 방에 이미 다른 참여자로 들어와 있으면 연결을 바꾸지 않고 409 personal_code_conflict.
export type ReenterRequest = { personalCode: string };

// GET /api/rooms/:roomId/personal-code: 이 브라우저 세션의 참여자가 받은 개인 코드("XXXX-XXXX-XXXX").
export type PersonalCodeResponse = { personalCode: string };

export type ApiErrorCode =
  | "invalid_request"
  | "invalid_code"
  | "invalid_name"
  | "invalid_color"
  | "invalid_card_body"
  | "recipient_not_found"
  | "cards_closed"
  | "card_conflict"
  | "cards_locked"
  | "card_not_found"
  | "invalid_gift_body"
  | "invalid_gift_item"
  | "gift_conflict"
  | "gift_limit"
  | "invalid_photo"
  | "photo_limit"
  | "photo_conflict"
  | "photo_not_found"
  | "photo_forbidden"
  | "photo_unavailable"
  | "code_not_found"
  | "invalid_personal_code"
  | "personal_code_not_found"
  | "personal_code_unavailable"
  | "personal_code_conflict"
  | "room_not_found"
  | "room_full"
  | "room_code_changed"
  | "participant_not_found"
  | "too_many_attempts"
  | "not_found"
  | "forbidden_origin"
  | "internal"
  | DecorationErrorCode;

export type ApiError = { error: ApiErrorCode; retryAfterSeconds?: number };

// 방 ID는 서버가 crypto.randomUUID()로 만든 소문자 UUID다. 화면 경로와 API 경로가 같은 규칙으로 거른다.
export function isRoomId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}

// 붙여넣은 "1234 5678", "1234-5678"도 받아들이도록 숫자만 남긴다. 화면에서 쓴다.
export function normalizeRoomCode(input: string): string {
  return input.replace(/\D/g, "").slice(0, ROOM_CODE_LENGTH);
}

export function isRoomCode(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]{8}$/.test(value);
}

// 이름은 앞뒤 공백을 지우고 1~12자(코드 포인트 기준). 제어 문자는 받지 않는다.
export function normalizeName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  const length = [...name].length;
  if (length < 1 || length > NAME_MAX_LENGTH) return null;
  if (/\p{Cc}/u.test(name)) return null;
  return name;
}
