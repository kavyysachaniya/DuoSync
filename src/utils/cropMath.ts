// Geometry for choosing which part of a photo to keep. Pure numbers, so it can be tested without a browser.
// All positions are pixels of the photo *after* rotation: `cx, cy` is the middle of the kept area.

export type Rotation = 0 | 90 | 180 | 270;

export interface Crop {
  cx: number;
  cy: number;
  /** 1 = as much of the photo as the frame can hold. */
  zoom: number;
  rotation: Rotation;
  flipX?: boolean;
  flipY?: boolean;
}

export const CROP_ASPECT_PRESETS = [
  { id: '4:3', label: '4:3', aspect: 4 / 3 },
  { id: '3:4', label: '3:4', aspect: 3 / 4 },
  { id: '16:9', label: '16:9', aspect: 16 / 9 },
  { id: '9:16', label: '9:16', aspect: 9 / 16 },
  { id: '1:1', label: '1:1', aspect: 1 },
  { id: '2:3', label: '2:3', aspect: 2 / 3 },
  { id: '3:2', label: '3:2', aspect: 3 / 2 },
] as const;

export interface Size {
  width: number;
  height: number;
}

export const MAX_ZOOM = 4;

export function rotatedSize(photo: Size, rotation: Rotation): Size {
  return rotation === 90 || rotation === 270 ? { width: photo.height, height: photo.width } : { width: photo.width, height: photo.height };
}

/** Size of the kept area in photo pixels, for a frame of `aspect` (width / height). */
export function cropSize(photo: Size, crop: Pick<Crop, 'zoom' | 'rotation'>, aspect: number): Size {
  const turned = rotatedSize(photo, crop.rotation);
  const width = Math.min(turned.width, turned.height * aspect) / crop.zoom;
  return { width, height: width / aspect };
}

const between = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

/** Keeps zoom within range and the kept area inside the photo, so no empty edge can ever be saved. */
export function clampCrop(photo: Size, crop: Crop, aspect: number): Crop {
  const zoom = between(Number.isFinite(crop.zoom) ? crop.zoom : 1, 1, MAX_ZOOM);
  const turned = rotatedSize(photo, crop.rotation);
  const kept = cropSize(photo, { zoom, rotation: crop.rotation }, aspect);
  const cx = Number.isFinite(crop.cx) ? crop.cx : turned.width / 2;
  const cy = Number.isFinite(crop.cy) ? crop.cy : turned.height / 2;
  return {
    zoom,
    rotation: crop.rotation,
    flipX: Boolean(crop.flipX),
    flipY: Boolean(crop.flipY),
    cx: between(cx, kept.width / 2, turned.width - kept.width / 2),
    cy: between(cy, kept.height / 2, turned.height - kept.height / 2),
  };
}

export function centredCrop(photo: Size, rotation: Rotation = 0, flipX = false, flipY = false): Crop {
  const turned = rotatedSize(photo, rotation);
  return { cx: turned.width / 2, cy: turned.height / 2, zoom: 1, rotation, flipX, flipY };
}

/** Moves the photo under the frame by a drag measured in on-screen pixels. */
export function panCrop(photo: Size, crop: Crop, aspect: number, dx: number, dy: number, frameWidth: number): Crop {
  if (!Number.isFinite(frameWidth) || frameWidth <= 0) return clampCrop(photo, crop, aspect);
  const perPixel = cropSize(photo, crop, aspect).width / frameWidth;
  return clampCrop(photo, { ...crop, cx: crop.cx - dx * perPixel, cy: crop.cy - dy * perPixel }, aspect);
}

/** Quarter turn; the same spot of the photo stays in the middle of the frame. */
export function rotateCrop(photo: Size, crop: Crop, aspect: number, direction: 'left' | 'right'): Crop {
  const turned = rotatedSize(photo, crop.rotation);
  const right = direction === 'right';
  const rotation = ((crop.rotation + (right ? 90 : 270)) % 360) as Rotation;
  const centre = right ? { cx: turned.height - crop.cy, cy: crop.cx } : { cx: crop.cy, cy: turned.width - crop.cx };
  return clampCrop(photo, { ...crop, ...centre, zoom: crop.zoom, rotation }, aspect);
}

/** Reflects the photo horizontally or vertically in display coordinates while keeping the same spot centered. */
export function flipCrop(photo: Size, crop: Crop, aspect: number, axis: 'x' | 'y'): Crop {
  const turned = rotatedSize(photo, crop.rotation);
  const swapLocalAxes = crop.rotation === 90 || crop.rotation === 270;
  const nextFlipX = axis === 'x' ? (swapLocalAxes ? Boolean(crop.flipX) : !crop.flipX) : (swapLocalAxes ? !crop.flipX : Boolean(crop.flipX));
  const nextFlipY = axis === 'y' ? (swapLocalAxes ? Boolean(crop.flipY) : !crop.flipY) : (swapLocalAxes ? !crop.flipY : Boolean(crop.flipY));
  return clampCrop(
    photo,
    {
      ...crop,
      cx: axis === 'x' ? turned.width - crop.cx : crop.cx,
      cy: axis === 'y' ? turned.height - crop.cy : crop.cy,
      flipX: nextFlipX,
      flipY: nextFlipY,
    },
    aspect
  );
}

/** Saved size: at most `maxWidth` wide, and never larger than the pixels actually kept. */
export function outputSize(photo: Size, crop: Crop, aspect: number, maxWidth: number): Size {
  const width = Math.max(1, Math.min(maxWidth, Math.round(cropSize(photo, crop, aspect).width)));
  return { width, height: Math.max(1, Math.round(width / aspect)) };
}

const ROTATE_RATIO_PAIR: Record<string, string> = {
  '4:3': '3:4',
  '3:4': '4:3',
  '16:9': '9:16',
  '9:16': '16:9',
  '2:3': '3:2',
  '3:2': '2:3',
};

export function rotatedPresetRatioKey(currentKey: string): string {
  return ROTATE_RATIO_PAIR[currentKey] ?? currentKey;
}

export function resolveAspectAfterRotate(
  nextRatioKey: string,
  rotation: 0 | 90 | 180 | 270,
  photo: Size
): number {
  if (nextRatioKey !== 'orig') {
    const preset = CROP_ASPECT_PRESETS.find((p) => p.id === nextRatioKey);
    if (preset) return preset.aspect;
  }
  const isTurned = rotation === 90 || rotation === 270;
  const w = isTurned ? photo.height : photo.width;
  const h = isTurned ? photo.width : photo.height;
  return w / Math.max(1, h);
}
