import { useSyncExternalStore } from "react";
import { isRoomId } from "../../shared/rooms.ts";

// 화면 경로는 둘뿐이라 라우터 라이브러리 없이 history API로 처리한다.
//   /                 입장 화면(방 만들기, 코드로 들어가기, 이 브라우저에서 이어 들어가기)
//   /rooms/:roomId    방 화면(서버가 세션으로 참여자를 확인해야 열린다)

export function roomPath(roomId: string): string {
  return `/rooms/${roomId}`;
}

// 방 ID 모양(UUID)이 아닌 주소는 방 경로로 보지 않는다. UUID는 인코딩할 글자가 없으므로 디코딩하지 않고 그대로 비교한다
// (잘못 인코딩된 주소에서 decodeURIComponent가 던지는 예외를 피한다). 이런 주소는 App이 없는 화면으로 보낸다.
export function matchRoomPath(pathname: string): string | null {
  const match = /^\/rooms\/([^/]+)\/?$/.exec(pathname);
  const roomId = match?.[1];
  return roomId !== undefined && isRoomId(roomId) ? roomId : null;
}

// state는 다음 화면에 넘길 일회성 표시다(예: 방에 처음 들어왔다는 것, src/features/reentry/PersonalCodeCard.tsx).
export function navigate(path: string, state: unknown = null): void {
  if (path === location.pathname) return;
  history.pushState(state, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
}

function subscribe(onChange: () => void): () => void {
  addEventListener("popstate", onChange);
  return () => removeEventListener("popstate", onChange);
}

export function usePathname(): string {
  return useSyncExternalStore(subscribe, () => location.pathname);
}
