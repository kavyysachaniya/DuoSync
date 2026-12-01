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
    if (!file.type.startsWith('image/')) {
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
export function drawCrop(canvas: HTMLCanvasElement, photo: LoadedPhoto, crop: Crop, aspect: number): void {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Failed to create canvas context');
  const scale = canvas.width / cropSize(photo, crop, aspect).width;
  const turned = rotatedSize(photo, crop.rotation);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(scale, scale);
  ctx.translate(turned.width / 2 - crop.cx, turned.height / 2 - crop.cy);
  ctx.rotate((crop.rotation * Math.PI) / 180);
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
