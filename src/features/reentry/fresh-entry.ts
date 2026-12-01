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

export function consumeFreshEntry(roomId: string, participantId: string): boolean {
  const matches = pending?.roomId === roomId && pending.participantId === participantId;
  clearFreshEntry();
  return matches;
}
