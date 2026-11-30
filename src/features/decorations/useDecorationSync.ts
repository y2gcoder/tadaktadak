import { useEffect, useState, useSyncExternalStore } from "react";
import { DECORATION_POLL_MS } from "../../../shared/decorations.ts";
import { decorationApi } from "./api.ts";
import { DecorationSync } from "./sync.ts";

// 방을 보고 있는 동안 장식을 다시 읽는다. 탭이 숨겨지면 멈추고, 다시 보이거나 네트워크가 돌아오면 바로 읽는다.
export function useDecorationSync(roomId: string) {
  const [sync] = useState(() => new DecorationSync({ roomId, api: decorationApi, pollMs: DECORATION_POLL_MS }));

  useEffect(() => {
    const onVisibility = () => sync.setActive(document.visibilityState === "visible");
    const onOnline = () => void sync.refresh();
    sync.setActive(document.visibilityState === "visible");
    sync.start();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      sync.stop();
    };
  }, [sync]);

  const snapshot = useSyncExternalStore(sync.subscribe, sync.getSnapshot);
  return { sync, snapshot };
}
