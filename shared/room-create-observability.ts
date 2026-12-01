export const ROOM_CREATE_REQUEST_ID = "X-Tadak-Request-Id";

// UUID v4만 기록한다. 요청 헤더의 임의 문자열이 로그에 들어가지 않는다.
export function isRoomCreateRequestId(value: string | null): value is string {
  return value?.length === 36 && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}
