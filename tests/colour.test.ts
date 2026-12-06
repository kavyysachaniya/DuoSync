import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_WARDROBE_COLORS,
  extractDistinctPhotoColours,
  extractHexColour,
  isLightColourHex,
  matchesColour,
  matchesColourFilter,
  resolveColourHex,
  rgbToHex,
  sampleAveragePixelHex,
} from '../shared/colour.ts';

describe('closet colour filter', () => {
  it('matches typed colours to the preset names', () => {
    for (const [typed, preset] of [['Navy', 'Navy Blue'], ['cream', 'Beige / Cream'], ['Beige', 'Beige / Cream'], ['Off-White', 'White'], ['Black', 'Black'], ['Grey', 'Heather Grey'], ['Wine', 'Burgundy / Wine']]) {
      assert.equal(matchesColour(typed, preset), true, `${typed} should match ${preset}`);
    }
  });

  it('keeps different colours apart and ignores blanks', () => {
    for (const [typed, preset] of [['Sky Blue', 'Navy Blue'], ['Black', 'White'], ['', 'Black'], ['a', 'Black']]) {
      assert.equal(matchesColour(typed, preset), false, `${typed} should not match ${preset}`);
    }
  });

  it('resolves named, shorthand hex, and embedded hex colours', () => {
    assert.equal(rgbToHex(163, 82, 58), '#A3523A');
    assert.equal(extractHexColour('Terracotta #a3523a'), '#A3523A');
    assert.equal(extractHexColour('#abc'), '#AABBCC');
    assert.equal(resolveColourHex('#4d7c0f'), '#4D7C0F');
    assert.equal(resolveColourHex('Olive Green'), '#556B2F');
    assert.equal(resolveColourHex('Terracotta', [{ name: 'Terracotta', hex: '#A3523A' }]), '#A3523A');
    assert.equal(resolveColourHex('Unknown Shade'), null);
    assert.equal(isLightColourHex('#F8FAFC'), true);
    assert.equal(isLightColourHex('#1E3A8A'), false);
  });

  it('samples average patch colour from image pixels and ignores transparency', () => {
    // 4x4 RGBA image: solid terracotta center (160, 80, 40), transparent top-left corner
    const w = 4;
    const h = 4;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (x === 0 && y === 0) {
          data[i + 3] = 0;
        } else {
          data[i] = 160;
          data[i + 1] = 80;
          data[i + 2] = 40;
          data[i + 3] = 255;
        }
      }
    }
    assert.equal(sampleAveragePixelHex(data, w, h, 0.5, 0.5, 1), '#A05028');
    // Out-of-bounds normalized coordinates clamp safely
    assert.equal(sampleAveragePixelHex(data, w, h, -1, 2, 1), '#A05028');
    assert.equal(sampleAveragePixelHex(new Uint8ClampedArray(0), 0, 0, 0.5, 0.5), null);
  });

  it('extracts distinct dominant colours from photo pixels', () => {
    // 6x2 image with half navy (#1E3A8A = 30,58,138) and half cream (#D6C7A1 = 214,199,161)
    const w = 6;
    const h = 2;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const isLeft = x < 4;
        data[i] = isLeft ? 30 : 214;
        data[i + 1] = isLeft ? 58 : 199;
        data[i + 2] = isLeft ? 138 : 161;
        data[i + 3] = 255;
      }
    }
    const shades = extractDistinctPhotoColours(data, w, h, 6);
    assert.deepEqual(shades, ['#1E3A8A', '#D6C7A1']);
  });

  it('matches custom hex-named shades cleanly to nearest preset filter without false positives', () => {
    const customPalette = [
      { name: 'Moss', hex: '#5E6F3A' },
      { name: 'Sand', hex: '#D9CBAF' },
      { name: 'Ice', hex: '#87CBEB' },
      { name: 'Terracotta', hex: '#A3523A' },
    ];
    assert.equal(matchesColourFilter('Moss', 'Olive Green', customPalette, DEFAULT_WARDROBE_COLORS), true);
    assert.equal(matchesColourFilter('Moss', 'Sage Green', customPalette, DEFAULT_WARDROBE_COLORS), false);
    assert.equal(matchesColourFilter('Sand', 'Beige', customPalette, DEFAULT_WARDROBE_COLORS), true);
    assert.equal(matchesColourFilter('Ice', 'Light Blue', customPalette, DEFAULT_WARDROBE_COLORS), true);
    assert.equal(matchesColourFilter('Terracotta', 'Earth Brown', customPalette, DEFAULT_WARDROBE_COLORS), true);
    assert.equal(matchesColourFilter('Terracotta', '#A6563E', customPalette, DEFAULT_WARDROBE_COLORS), true);

    // Distinct built-in presets remain strictly separated
    assert.equal(matchesColourFilter('White', 'Beige', customPalette, DEFAULT_WARDROBE_COLORS), false);
    assert.equal(matchesColourFilter('Dark Brown', 'Black', customPalette, DEFAULT_WARDROBE_COLORS), false);
    assert.equal(matchesColourFilter('Sage Green', 'Olive Green', customPalette, DEFAULT_WARDROBE_COLORS), false);
  });
});
