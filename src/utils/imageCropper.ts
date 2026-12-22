// Browser side of photo adjustment: open the chosen file and draw the kept area at the app's fixed shapes.
// The original file is only read; it is never changed.
import { Crop, Size, cropSize, outputSize, rotatedSize } from './cropMath';

export const PHOTO_SHAPES = {
  /** Profile photos, 1:1. */
  square: { aspect: 1, maxWidth: 800, quality: 0.88 },
  /** Wardrobe and care product photos, 3:4. */
  portrait: { aspect: 3 / 4, maxWidth: 750, quality: 0.86 },
} as const;

export type PhotoShape = keyof typeof PHOTO_SHAPES;

export interface LoadedPhoto extends Size {
  image: HTMLImageElement;
}

/** Decodes a chosen file. The browser applies the camera's orientation tag, so photos arrive the right way up. */
export function loadPhoto(file: File): Promise<LoadedPhoto> {
  return new Promise((resolve, reject) => {
    if (file.type && !file.type.startsWith('image/')) {
      reject(new Error('Selected file is not an image'));
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url); // the decoded picture stays usable
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      if (!width || !height) reject(new Error('Invalid image dimensions'));
      else resolve({ image, width, height });
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode image data'));
    };
    image.src = url;
  });
}

/** Fills the whole canvas (which must have the frame's shape) with the kept area. */
export function drawCrop(
  canvas: HTMLCanvasElement,
  photo: LoadedPhoto,
  crop: Crop,
  aspect: number,
  preserveAlpha = false
): void {
  const ctx = canvas.getContext('2d', { alpha: preserveAlpha });
  if (!ctx) throw new Error('Failed to create canvas context');
  const scale = canvas.width / cropSize(photo, crop, aspect).width;
  const turned = rotatedSize(photo, crop.rotation);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (preserveAlpha) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  } else {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(scale, scale);
  ctx.translate(turned.width / 2 - crop.cx, turned.height / 2 - crop.cy);
  ctx.rotate((crop.rotation * Math.PI) / 180);
  ctx.scale(crop.flipX ? -1 : 1, crop.flipY ? -1 : 1);
  ctx.drawImage(photo.image, -photo.width / 2, -photo.height / 2, photo.width, photo.height);
}

/** The adjusted photo as a JPEG data URL, ready for the upload endpoint. */
export function renderPhoto(photo: LoadedPhoto, crop: Crop, shape: PhotoShape): string {
  const { aspect, maxWidth, quality } = PHOTO_SHAPES[shape];
  const size = outputSize(photo, crop, aspect, maxWidth);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  drawCrop(canvas, photo, crop, aspect);
  return canvas.toDataURL('image/jpeg', quality);
}

export interface EditedPhotoResult {
  blob: Blob;
  mimeType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  thumbnailData: string;
}

/** Renders an edited full-res Blob (up to `maxSide` px, preserving PNG else JPEG 0.92) + fresh S3 thumbnail. */
export async function renderEditedBlob(
  photo: LoadedPhoto,
  crop: Crop,
  aspect: number,
  opts: { sourceMimeType?: string; maxSide?: number; quality?: number } = {}
): Promise<EditedPhotoResult> {
  const maxSide = opts.maxSide ?? 2400;
  const keepPng = opts.sourceMimeType === 'image/png';
  const mimeType: 'image/jpeg' | 'image/png' = keepPng ? 'image/png' : 'image/jpeg';
  const quality = opts.quality ?? 0.92;

  const kept = cropSize(photo, crop, aspect);
  const longest = Math.max(kept.width, kept.height, 1);
  const downScale = Math.min(1, maxSide / longest);
  const width = Math.max(1, Math.round(kept.width * downScale));
  const height = Math.max(1, Math.round(kept.height * downScale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  drawCrop(canvas, photo, crop, aspect, keepPng);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to export edited image'))),
      mimeType,
      keepPng ? undefined : quality
    );
  });

  // Build crisp thumbnail for instant gallery preview (<= 560px longest side)
  const thumbScale = Math.min(1, 560 / Math.max(width, height, 1));
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = Math.max(1, Math.round(width * thumbScale));
  thumbCanvas.height = Math.max(1, Math.round(height * thumbScale));
  const tctx = thumbCanvas.getContext('2d', { alpha: false });
  if (tctx) {
    tctx.fillStyle = '#000000';
    tctx.fillRect(0, 0, thumbCanvas.width, thumbCanvas.height);
    tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  }
  const thumbnailData = thumbCanvas.toDataURL('image/jpeg', 0.8);

  return { blob, mimeType, width, height, thumbnailData };
}
