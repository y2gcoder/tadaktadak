import { useSyncExternalStore } from "react";

// 화면 경로는 둘뿐이라 라우터 라이브러리 없이 history API로 처리한다.
//   /                 입장 화면(방 만들기, 코드로 들어가기, 이 브라우저에서 이어 들어가기)
//   /rooms/:roomId    방 화면(서버가 세션으로 참여자를 확인해야 열린다)

export function roomPath(roomId: string): string {
  return `/rooms/${encodeURIComponent(roomId)}`;
}

export function matchRoomPath(pathname: string): string | null {
  const match = /^\/rooms\/([^/]+)\/?$/.exec(pathname);
  return match ? decodeURIComponent(match[1]!) : null;
}

export function navigate(path: string): void {
  if (path === location.pathname) return;
  history.pushState(null, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
}

function subscribe(onChange: () => void): () => void {
  addEventListener("popstate", onChange);
  return () => removeEventListener("popstate", onChange);
}

export function usePathname(): string {
  return useSyncExternalStore(subscribe, () => location.pathname);
}
