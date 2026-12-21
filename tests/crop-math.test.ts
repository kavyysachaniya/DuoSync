import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CROP_ASPECT_PRESETS,
  MAX_ZOOM,
  Rotation,
  centredCrop,
  clampCrop,
  cropSize,
  flipCrop,
  outputSize,
  panCrop,
  rotateCrop,
  rotatedSize,
} from '../src/utils/cropMath.ts';

const landscape = { width: 4000, height: 3000 };
const portrait = { width: 1200, height: 2400 };
const close = (a: number, b: number, what = '') => assert.ok(Math.abs(a - b) < 1e-6, `${what} ${a} != ${b}`);

/** The kept area never leaves the photo. */
function inside(photo: { width: number; height: number }, crop: ReturnType<typeof centredCrop>, aspect: number) {
  const turned = rotatedSize(photo, crop.rotation);
  const kept = cropSize(photo, crop, aspect);
  assert.ok(crop.cx - kept.width / 2 > -1e-6 && crop.cx + kept.width / 2 < turned.width + 1e-6, 'horizontal');
  assert.ok(crop.cy - kept.height / 2 > -1e-6 && crop.cy + kept.height / 2 < turned.height + 1e-6, 'vertical');
}

describe('photo crop geometry', () => {
  it('starts with the largest centred area of the right shape', () => {
    for (const photo of [landscape, portrait]) {
      for (const aspect of [1, 3 / 4]) {
        for (const rotation of [0, 90, 180, 270] as Rotation[]) {
          const crop = centredCrop(photo, rotation);
          const kept = cropSize(photo, crop, aspect);
          const turned = rotatedSize(photo, rotation);
          close(kept.width / kept.height, aspect, 'shape');
          assert.ok(Math.abs(kept.width - turned.width) < 1e-6 || Math.abs(kept.height - turned.height) < 1e-6, 'touches two edges');
          inside(photo, crop, aspect);
        }
      }
    }
  });

  it('cannot be dragged or zoomed outside the photo', () => {
    let crop = centredCrop(landscape);
    crop = panCrop(landscape, crop, 3 / 4, 100000, 100000, 300);
    close(crop.cx, cropSize(landscape, crop, 3 / 4).width / 2, 'left edge');
    inside(landscape, crop, 3 / 4);
    crop = panCrop(landscape, crop, 3 / 4, -100000, -100000, 300);
    inside(landscape, crop, 3 / 4);
    assert.equal(clampCrop(landscape, { ...crop, zoom: 99 }, 3 / 4).zoom, MAX_ZOOM);
    assert.equal(clampCrop(landscape, { ...crop, zoom: 0.1 }, 3 / 4).zoom, 1);
    assert.equal(clampCrop(landscape, { ...crop, zoom: NaN }, 3 / 4).zoom, 1);
    // zooming out from a corner pulls the area back inside
    const corner = clampCrop(landscape, { cx: 10, cy: 10, zoom: 4, rotation: 0 }, 1);
    inside(landscape, clampCrop(landscape, { ...corner, zoom: 1 }, 1), 1);
  });

  it('moves the photo with the finger', () => {
    const start = clampCrop(landscape, { cx: 2000, cy: 1500, zoom: 2, rotation: 0 }, 1);
    const perPixel = cropSize(landscape, start, 1).width / 300;
    const moved = panCrop(landscape, start, 1, 10, -20, 300);
    close(moved.cx, 2000 - 10 * perPixel);
    close(moved.cy, 1500 + 20 * perPixel);
  });

  it('keeps the same spot centred through rotations and returns after four turns', () => {
    const start = clampCrop(portrait, { cx: 700, cy: 900, zoom: 3, rotation: 0 }, 1);
    let crop = start;
    for (let i = 0; i < 4; i++) {
      crop = rotateCrop(portrait, crop, 1, 'right');
      inside(portrait, crop, 1);
    }
    close(crop.cx, start.cx);
    close(crop.cy, start.cy);
    assert.equal(crop.rotation, 0);
    const back = rotateCrop(portrait, rotateCrop(portrait, start, 1, 'right'), 1, 'left');
    close(back.cx, start.cx);
    close(back.cy, start.cy);
    assert.equal(rotateCrop(portrait, start, 1, 'left').rotation, 270);
  });

  it('saves at the required shape without upscaling', () => {
    assert.deepEqual(outputSize(landscape, centredCrop(landscape), 3 / 4, 750), { width: 750, height: 1000 });
    assert.deepEqual(outputSize(landscape, centredCrop(landscape), 1, 800), { width: 800, height: 800 });
    assert.deepEqual(outputSize({ width: 300, height: 400 }, centredCrop({ width: 300, height: 400 }), 3 / 4, 750), { width: 300, height: 400 });
  });

  it('supports all 7 required aspect ratios and horizontal/vertical flips', () => {
    const labels = CROP_ASPECT_PRESETS.map((p) => p.label);
    assert.deepEqual(labels, ['4:3', '3:4', '16:9', '9:16', '1:1', '2:3', '3:2']);
    for (const preset of CROP_ASPECT_PRESETS) {
      const crop = centredCrop(landscape);
      const kept = cropSize(landscape, crop, preset.aspect);
      close(kept.width / kept.height, preset.aspect, preset.label);
      inside(landscape, crop, preset.aspect);
    }

    const start = clampCrop(landscape, { cx: 1200, cy: 900, zoom: 2, rotation: 0 }, 4 / 3);
    const flippedX = flipCrop(landscape, start, 4 / 3, 'x');
    assert.equal(flippedX.flipX, true);
    assert.equal(flippedX.flipY, false);
    close(flippedX.cx, landscape.width - start.cx);
    const doubleFlippedX = flipCrop(landscape, flippedX, 4 / 3, 'x');
    assert.equal(doubleFlippedX.flipX, false);
    close(doubleFlippedX.cx, start.cx);

    const flippedY = flipCrop(landscape, start, 4 / 3, 'y');
    assert.equal(flippedY.flipY, true);
    close(flippedY.cy, landscape.height - start.cy);
  });
});
