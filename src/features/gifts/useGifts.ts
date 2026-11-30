import { useCallback, useEffect, useRef, useState } from "react";
import { GIFT_POLL_MS, type GiftsResponse, type OpenedGift } from "../../../shared/gifts.ts";
import { giftApi } from "./api.ts";

const REQUEST_TIMEOUT_MS = 10_000;

// 방을 보고 있는 동안 선물 목록을 다시 읽는다(장식과 같은 간격, ETag가 같으면 304).
// 탭이 숨겨지면 멈추고, 다시 보이거나 네트워크가 돌아오면 바로 읽는다. 공개 여부는 서버 응답만 따른다.
export function useGifts(roomId: string) {
  const [gifts, setGifts] = useState<GiftsResponse | null>(null);
  const etag = useRef<string | null>(null);
  // 화면이 먼저 바꾼 뒤(내가 남긴 선물) 그 전에 출발한 응답이 도착하면 버린다.
  const revision = useRef(0);
  const refreshNow = useRef<() => void>(() => {});

  useEffect(() => {
    let active = true;
    let inFlight: AbortController | null = null;

    async function refresh(force = false) {
      if (document.visibilityState !== "visible") return;
      if (inFlight && !force) return;
      inFlight?.abort();
      const controller = new AbortController();
      inFlight = controller;
      const startedAt = revision.current;
      const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const result = await giftApi.list(roomId, etag.current, controller.signal);
        if (!active || startedAt !== revision.current || result === "not-modified") return;
        etag.current = result.etag;
        setGifts(result.gifts);
      } catch {
        // 방 권한을 잃으면 방 화면의 재조회가 안내한다. 일시적인 실패는 다음 주기에 다시 읽는다.
      } finally {
        window.clearTimeout(timeout);
        if (inFlight === controller) inFlight = null;
      }
    }

    const poll = () => void refresh();
    refreshNow.current = () => void refresh(true);
    void refresh();
    const timer = window.setInterval(poll, GIFT_POLL_MS);
    document.addEventListener("visibilitychange", poll);
    window.addEventListener("online", poll);
    return () => {
      active = false;
      inFlight?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
      window.removeEventListener("online", poll);
    };
  }, [roomId]);

  // 저장한 선물을 응답을 기다리지 않고 바로 상자로 놓은 뒤 서버 목록으로 다시 맞춘다.
  const addLocal = useCallback((gift: OpenedGift) => {
    revision.current += 1;
    etag.current = null;
    setGifts((current) => {
      if (!current || current.gifts.some(({ id }) => id === gift.id)) return current;
      return current.open
        ? { ...current, gifts: [...current.gifts, gift] }
        : { ...current, gifts: [...current.gifts, { id: gift.id }] };
    });
    refreshNow.current();
  }, []);

  const refresh = useCallback(() => refreshNow.current(), []);

  return { gifts, addLocal, refresh };
}
