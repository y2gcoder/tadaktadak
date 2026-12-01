import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PHOTO_HEIGHT, PHOTO_WIDTH } from "../../../shared/photos";
import { fetchPhoto } from "./api";
import { drawPixelPhoto } from "./pixels";

export type PhotoCache = Map<string, Uint8Array>;

export function usePhotoPixels(roomId: string, id: string | undefined, cache: PhotoCache) {
  const [result, setResult] = useState<{ id: string; failed: boolean }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!id || cache.has(id)) return;
    let current = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10_000);

    void fetchPhoto(roomId, id, controller.signal).then((pixels) => {
      if (!current) return;
      cache.set(id, pixels);
      setResult({ id, failed: false });
    }, () => {
      if (current) setResult({ id, failed: true });
    }).finally(() => window.clearTimeout(timeout));
    return () => {
      current = false;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [roomId, id, cache, attempt]);

  function retry() {
    setResult(undefined);
    setAttempt((value) => value + 1);
  }

  return { pixels: id ? cache.get(id) : undefined, failed: result?.id === id && result?.failed, retry };
}

export function PixelPhoto({ pixels, label }: { pixels: Uint8Array; label?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    if (canvas.current) drawPixelPhoto(canvas.current, pixels);
  }, [pixels]);

  return (
    <canvas
      className="pixel-photo"
      ref={canvas}
      width={PHOTO_WIDTH}
      height={PHOTO_HEIGHT}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}
