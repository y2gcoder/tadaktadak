// Version 1 is a fixed row-major array of palette indexes. It has no metadata or variable-length fields.
export const PHOTO_LIMIT = 6;
export const PHOTO_WIDTH = 64;
export const PHOTO_HEIGHT = 48;
export const PHOTO_BYTES = PHOTO_WIDTH * PHOTO_HEIGHT;
export const PHOTO_COLORS = 216;
export const PHOTO_TYPE = "application/vnd.tadaktadak.pixel-photo.v1";

export type Photo = { id: string; authorId: string };
export type PhotoList = { photos: Photo[] };

export function isPixelPhoto(bytes: Uint8Array): boolean {
  return bytes.length === PHOTO_BYTES && bytes.every((index) => index < PHOTO_COLORS);
}
