import { PHOTO_DETAIL_MAX_EDGE, PHOTO_HEIGHT, PHOTO_WIDTH, type PixelImage } from "../../../shared/photos";

export const PHOTO_FILE_MB = 20;
export const PHOTO_SOURCE_PIXELS = 32_000_000;

// Pale highlights and warm, slightly lifted shadows sit against the room's navy and wood tones.
const red = [16, 54, 99, 149, 202, 255];
const green = [15, 51, 94, 143, 195, 247];
const blue = [23, 56, 96, 140, 186, 235];

function makeChannelLookup(levels: number[]) {
  return Uint8Array.from({ length: 256 }, (_, value) => {
    const index = levels.findIndex((level, i) => value <= (level + (levels[i + 1] ?? level)) / 2);
    return index < 0 ? levels.length - 1 : index;
  });
}

const toRed = makeChannelLookup(red);
const toGreen = makeChannelLookup(green);
const toBlue = makeChannelLookup(blue);

export class PhotoSizeError extends Error {}
export type PhotoVersions = { thumbnail: PixelImage; detail: PixelImage };

export async function pixelatePhoto(file: File): Promise<PhotoVersions> {
  if (file.size > PHOTO_FILE_MB * 1024 * 1024) throw new PhotoSizeError();
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    // Native decoding applies EXIF orientation and also accepts HEIC when the browser supports it.
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    if (width * height > PHOTO_SOURCE_PIXELS) throw new PhotoSizeError();
    if (width === 0 || height === 0) throw new Error("empty image");

    const scale = Math.min(1, PHOTO_DETAIL_MAX_EDGE / Math.max(width, height));
    const thumbnailScale = Math.min(PHOTO_WIDTH / width, PHOTO_HEIGHT / height);
    return {
      thumbnail: renderPixels(image, PHOTO_WIDTH, PHOTO_HEIGHT,
        Math.max(1, Math.round(width * thumbnailScale)), Math.max(1, Math.round(height * thumbnailScale))),
      detail: renderPixels(image, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function renderPixels(image: HTMLImageElement, width: number, height: number, drawWidth = width, drawHeight = height): PixelImage {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas unavailable");
  context.fillStyle = "#2f292e";
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, Math.floor((width - drawWidth) / 2), Math.floor((height - drawHeight) / 2), drawWidth, drawHeight);
  const { data } = context.getImageData(0, 0, width, height);
  const pixels = Uint8Array.from({ length: width * height }, (_, i) =>
    toRed[data[i * 4]!]! * 36 + toGreen[data[i * 4 + 1]!]! * 6 + toBlue[data[i * 4 + 2]!]!);
  return { width, height, pixels };
}

export function drawPixelPhoto(canvas: HTMLCanvasElement, { width, height, pixels }: PixelImage) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const image = context.createImageData(width, height);
  pixels.forEach((value, i) => {
    image.data[i * 4] = red[Math.floor(value / 36)]!;
    image.data[i * 4 + 1] = green[Math.floor(value / 6) % 6]!;
    image.data[i * 4 + 2] = blue[value % 6]!;
    image.data[i * 4 + 3] = 255;
  });
  context.putImageData(image, 0, 0);
}
