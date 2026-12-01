import { isPixelPhoto, PHOTO_TYPE, type PhotoList } from "../../../shared/photos";
import type { ApiError } from "../../../shared/rooms";
import { ApiFailure } from "../../lib/api";

const TIMEOUT_MS = 10_000;

function photoUrl(roomId: string, photoId: string) {
  return `/api/rooms/${roomId}/photos/${photoId}`;
}

export async function fetchPhoto(roomId: string, photoId: string, signal: AbortSignal) {
  const response = await fetch(photoUrl(roomId, photoId), { signal });
  if (!response.ok || response.headers.get("Content-Type") !== PHOTO_TYPE) throw new Error("photo unavailable");
  const pixels = new Uint8Array(await response.arrayBuffer());
  if (!isPixelPhoto(pixels)) throw new Error("invalid photo pixels");
  return pixels;
}

export async function writePhoto(roomId: string, photoId: string, pixels?: Uint8Array<ArrayBuffer>): Promise<PhotoList> {
  const response = await fetch(photoUrl(roomId, photoId), {
    method: pixels ? "PUT" : "DELETE",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: pixels && { "Content-Type": PHOTO_TYPE },
    body: pixels,
  });
  if (!response.ok) {
    const error = await response.json().catch(() => undefined) as ApiError | undefined;
    throw new ApiFailure(response.status, error?.error ?? "internal");
  }
  return response.json();
}
