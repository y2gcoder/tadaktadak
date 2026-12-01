import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PixelImage } from "../../../shared/photos";
import { fetchPhoto } from "./api";
import { drawPixelPhoto } from "./pixels";

export type PhotoCache = Map<string, PixelImage>;

export function usePhotoPixels(roomId: string, id: string | undefined, cache: PhotoCache, variant: "thumbnail" | "detail") {
  const [result, setResult] = useState<{ id: string; failed: boolean }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!id || cache.has(id)) return;
    let current = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10_000);

    void fetchPhoto(roomId, id, variant, controller.signal).then((image) => {
      if (!current) return;
      cache.set(id, image);
      setResult({ id, failed: false });
    }, () => {
      if (current) setResult({ id, failed: true });
    }).finally(() => window.clearTimeout(timeout));
    return () => {
      current = false;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [roomId, id, cache, variant, attempt]);

  function retry() {
    setResult(undefined);
    setAttempt((value) => value + 1);
  }

  return { image: id ? cache.get(id) : undefined, failed: result?.id === id && result?.failed, retry };
}

export function PixelPhoto({ image, label }: { image: PixelImage; label?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    if (canvas.current) drawPixelPhoto(canvas.current, image);
  }, [image]);

  return (
    <canvas
      className="pixel-photo"
      ref={canvas}
      width={image.width}
      height={image.height}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}
