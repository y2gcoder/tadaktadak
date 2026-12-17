import { navigate, roomPath } from "../../lib/router";

type FreshEntry = { roomId: string; participantId: string; lifetime: AbortController };
let pending: FreshEntry | null = null;

function clearFreshEntry() {
  pending?.lifetime.abort();
  pending = null;
}

export function enterFreshRoom(roomId: string, participantId: string) {
  if (location.pathname !== "/") return;
  clearFreshEntry();
  const lifetime = new AbortController();
  pending = { roomId, participantId, lifetime };
  try {
    navigate(roomPath(roomId));
  } catch (error) {
    clearFreshEntry();
    throw error;
  }
  // 기존 방문 기록에는 입장 신호를 남기지 않는다. 다음 이동은 거실이 아직 로딩 중이어도 신호를 지운다.
  addEventListener("popstate", clearFreshEntry, { signal: lifetime.signal });
  addEventListener("pagehide", clearFreshEntry, { signal: lifetime.signal });
}

// 첫 렌더에서 환영창을 열지 미리 본다. 신호는 consumeFreshEntry가 지운다.
export function isFreshEntry(roomId: string, participantId: string): boolean {
  return pending?.roomId === roomId && pending.participantId === participantId;
}

export function consumeFreshEntry(roomId: string, participantId: string): boolean {
  const matches = isFreshEntry(roomId, participantId);
  clearFreshEntry();
  return matches;
}
