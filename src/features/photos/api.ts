import {
  isPixelPhoto, readPhotoDetail, thumbnailImage, PHOTO_BYTES, PHOTO_DETAIL_HEADER_BYTES,
  PHOTO_DETAIL_TYPE, PHOTO_TYPE, type PhotoList,
} from "../../../shared/photos";
import type { ApiError } from "../../../shared/rooms";
import { ApiFailure } from "../../lib/api";
import type { PhotoVersions } from "./pixels";

const TIMEOUT_MS = 10_000;

function photoUrl(roomId: string, photoId: string) {
  return `/api/rooms/${roomId}/photos/${photoId}`;
}

export async function fetchPhoto(roomId: string, photoId: string, variant: "thumbnail" | "detail", signal: AbortSignal) {
  const response = await fetch(photoUrl(roomId, photoId) + (variant === "detail" ? "/detail" : ""), { signal });
  const type = response.headers.get("Content-Type");
  if (!response.ok || (type !== PHOTO_TYPE && !(variant === "detail" && type === PHOTO_DETAIL_TYPE))) {
    throw new Error("photo unavailable");
  }
  const pixels = new Uint8Array(await response.arrayBuffer());
  const image = type === PHOTO_DETAIL_TYPE ? readPhotoDetail(pixels) : isPixelPhoto(pixels) && thumbnailImage(pixels);
  if (!image) throw new Error("invalid photo pixels");
  return image;
}

function encodePhoto({ thumbnail, detail }: PhotoVersions) {
  const body = new Uint8Array(PHOTO_BYTES + PHOTO_DETAIL_HEADER_BYTES + detail.pixels.length);
  body.set(thumbnail.pixels);
  const header = new DataView(body.buffer, PHOTO_BYTES, PHOTO_DETAIL_HEADER_BYTES);
  header.setUint16(0, detail.width);
  header.setUint16(2, detail.height);
  body.set(detail.pixels, PHOTO_BYTES + PHOTO_DETAIL_HEADER_BYTES);
  return body;
}

export async function writePhoto(roomId: string, photoId: string, photo?: PhotoVersions): Promise<PhotoList> {
  const response = await fetch(photoUrl(roomId, photoId), {
    method: photo ? "PUT" : "DELETE",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: photo && { "Content-Type": PHOTO_DETAIL_TYPE },
    body: photo && encodePhoto(photo),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => undefined) as ApiError | undefined;
    throw new ApiFailure(response.status, error?.error ?? "internal");
  }
  return response.json();
}
