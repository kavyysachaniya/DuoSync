// Geometry for choosing which part of a photo to keep. Pure numbers, so it can be tested without a browser.
// All positions are pixels of the photo *after* rotation: `cx, cy` is the middle of the kept area.

export type Rotation = 0 | 90 | 180 | 270;

export interface Crop {
  cx: number;
  cy: number;
  /** 1 = as much of the photo as the frame can hold. */
  zoom: number;
  rotation: Rotation;
}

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
  return {
    zoom,
    rotation: crop.rotation,
    cx: between(crop.cx, kept.width / 2, turned.width - kept.width / 2),
    cy: between(crop.cy, kept.height / 2, turned.height - kept.height / 2),
  };
}

export function centredCrop(photo: Size, rotation: Rotation = 0): Crop {
  const turned = rotatedSize(photo, rotation);
  return { cx: turned.width / 2, cy: turned.height / 2, zoom: 1, rotation };
}

/** Moves the photo under the frame by a drag measured in on-screen pixels. */
export function panCrop(photo: Size, crop: Crop, aspect: number, dx: number, dy: number, frameWidth: number): Crop {
  const perPixel = cropSize(photo, crop, aspect).width / frameWidth;
  return clampCrop(photo, { ...crop, cx: crop.cx - dx * perPixel, cy: crop.cy - dy * perPixel }, aspect);
}

/** Quarter turn; the same spot of the photo stays in the middle of the frame. */
export function rotateCrop(photo: Size, crop: Crop, aspect: number, direction: 'left' | 'right'): Crop {
  const turned = rotatedSize(photo, crop.rotation);
  const right = direction === 'right';
  const rotation = ((crop.rotation + (right ? 90 : 270)) % 360) as Rotation;
  const centre = right ? { cx: turned.height - crop.cy, cy: crop.cx } : { cx: crop.cy, cy: turned.width - crop.cx };
  return clampCrop(photo, { ...centre, zoom: crop.zoom, rotation }, aspect);
}

/** Saved size: at most `maxWidth` wide, and never larger than the pixels actually kept. */
export function outputSize(photo: Size, crop: Crop, aspect: number, maxWidth: number): Size {
  const width = Math.max(1, Math.min(maxWidth, Math.round(cropSize(photo, crop, aspect).width)));
  return { width, height: Math.max(1, Math.round(width / aspect)) };
}
