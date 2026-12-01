// Version 1 is a fixed row-major array of palette indexes. It has no metadata or variable-length fields.
export const PHOTO_LIMIT = 6;
export const PHOTO_WIDTH = 64;
export const PHOTO_HEIGHT = 48;
export const PHOTO_BYTES = PHOTO_WIDTH * PHOTO_HEIGHT;
export const PHOTO_COLORS = 216;
export const PHOTO_TYPE = "application/vnd.tadaktadak.pixel-photo.v1";

// V2 PUT contains the v1 thumbnail, then a detail image. A detail response omits the thumbnail.
// Detail image: two big-endian uint16 dimensions (width, height), then row-major palette indexes.
export const PHOTO_DETAIL_TYPE = "application/vnd.tadaktadak.pixel-photo.v2";
export const PHOTO_DETAIL_MAX_EDGE = 256;
export const PHOTO_DETAIL_HEADER_BYTES = 4;
export const PHOTO_UPLOAD_MAX_BYTES = PHOTO_BYTES + PHOTO_DETAIL_HEADER_BYTES + PHOTO_DETAIL_MAX_EDGE ** 2;

export type Photo = { id: string; authorId: string };
export type PhotoList = { photos: Photo[] };
export type PixelImage = { width: number; height: number; pixels: Uint8Array };

export function thumbnailImage(pixels: Uint8Array): PixelImage {
  return { width: PHOTO_WIDTH, height: PHOTO_HEIGHT, pixels };
}

export function isPixelPhoto(bytes: Uint8Array): boolean {
  return bytes.length === PHOTO_BYTES && bytes.every((index) => index < PHOTO_COLORS);
}

export function readPhotoDetail(bytes: Uint8Array): PixelImage | undefined {
  if (bytes.length < PHOTO_DETAIL_HEADER_BYTES) return;
  const header = new DataView(bytes.buffer, bytes.byteOffset, PHOTO_DETAIL_HEADER_BYTES);
  const width = header.getUint16(0);
  const height = header.getUint16(2);
  if (width < 1 || height < 1 || width > PHOTO_DETAIL_MAX_EDGE || height > PHOTO_DETAIL_MAX_EDGE) return;
  const pixels = bytes.subarray(PHOTO_DETAIL_HEADER_BYTES);
  if (pixels.length !== width * height || !pixels.every((index) => index < PHOTO_COLORS)) return;
  return { width, height, pixels };
}
