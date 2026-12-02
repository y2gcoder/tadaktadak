import { PHOTO_BYTES, PHOTO_UPLOAD_MAX_BYTES } from "../shared/photos.ts";
import { sha256Hex } from "./http.ts";

export const PHOTO_OBJECT_PREFIX = "photos/v2/";
export const PHOTO_R2_WRITES = "(select r2_writes from photo_storage where singleton = 1)";

export type PhotoObject = {
  object_key: string;
  sha256: string;
};

export function newPhotoObjectKey(): string {
  return PHOTO_OBJECT_PREFIX + crypto.randomUUID();
}

export async function getPhotoObject(bucket: R2Bucket, object: PhotoObject): Promise<Uint8Array<ArrayBuffer> | null> {
  const stored = await bucket.get(object.object_key);
  if (!stored || stored.size < 5 || stored.size > PHOTO_UPLOAD_MAX_BYTES - PHOTO_BYTES) return null;
  const bytes = new Uint8Array(await stored.arrayBuffer());
  return (await sha256Hex(bytes)) === object.sha256 ? bytes : null;
}

export async function putPhotoObject(bucket: R2Bucket, object: PhotoObject, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
  const stored = await bucket.put(object.object_key, bytes, {
    onlyIf: new Headers({ "If-None-Match": "*" }),
    sha256: object.sha256,
  });
  if (!stored && !(await getPhotoObject(bucket, object))) throw new Error("photo_object_mismatch");
}
