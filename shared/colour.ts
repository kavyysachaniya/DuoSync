/**
 * Colours are typed freely, while the filter offers named presets. A typed "Navy" or "Cream" therefore has to match
 * "Navy Blue" or "Beige / Cream", and a longer "Off-White" still has to match "White".
 */
export function matchesColour(typed: string, preset: string): boolean {
  const own = typed.trim().toLowerCase();
  if (own.length < 3) return false;
  return preset
    .toLowerCase()
    .split('/')
    .map((name) => name.trim())
    .some((name) => own.includes(name) || name.includes(own));
}

export const NAMED_COLOUR_HEX: Record<string, string> = {
  black: '#09090b',
  white: '#f8fafc',
  'heather grey': '#64748b',
  grey: '#64748b',
  gray: '#64748b',
  'navy blue': '#1e3a8a',
  navy: '#1e3a8a',
  'sky blue': '#38bdf8',
  sky: '#38bdf8',
  'beige / cream': '#d6c7a1',
  beige: '#d6c7a1',
  cream: '#d6c7a1',
  'olive green': '#4d7c0f',
  olive: '#4d7c0f',
  'forest green': '#14532d',
  green: '#14532d',
  'earth brown': '#78350f',
  brown: '#78350f',
  'burgundy / wine': '#881337',
  burgundy: '#881337',
  wine: '#881337',
  'soft pink': '#f472b6',
  pink: '#f472b6',
  rose: '#f43f5e',
  charcoal: '#27272a',
  blue: '#2563eb',
  indigo: '#4f46e5',
};

/** Formats 0-255 RGB channels into an uppercase `#RRGGBB` hex string. */
export function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clampByte(r), clampByte(g), clampByte(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

/** Extracts an uppercase `#RRGGBB` hex string if one exists inside `value`. */
export function extractHexColour(value?: string | null): string | null {
  if (!value) return null;
  const fullMatch = /#([0-9a-fA-F]{6})\b/.exec(value);
  if (fullMatch) return `#${fullMatch[1].toUpperCase()}`;
  const shortMatch = /#([0-9a-fA-F]{3})\b/.exec(value);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return null;
}

/** Resolves a saved colour label, hex code, or `rgb(...)` value to a displayable CSS colour. */
export function resolveColourHex(colorStr?: string | null): string | null {
  if (!colorStr) return null;
  const trimmed = colorStr.trim();
  const hex = extractHexColour(trimmed);
  if (hex) return hex;
  if (trimmed.toLowerCase().startsWith('rgb')) return trimmed;
  return NAMED_COLOUR_HEX[trimmed.toLowerCase()] || null;
}

/** True when foreground icons/checkmarks over `hex` should use dark ink instead of white. */
export function isLightColourHex(hex?: string | null): boolean {
  const parsed = extractHexColour(hex);
  if (!parsed) return false;
  const r = parseInt(parsed.slice(1, 3), 16);
  const g = parseInt(parsed.slice(3, 5), 16);
  const b = parseInt(parsed.slice(5, 7), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b > 175;
}

/**
 * Samples a small patch around normalized image coordinates `(nx, ny)` in `[0, 1]`
 * so JPEG grain or weave texture produces a smooth natural fabric shade.
 */
export function sampleAveragePixelHex(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  nx: number,
  ny: number,
  radius = 2
): string | null {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) return null;
  const cx = Math.max(0, Math.min(width - 1, Math.round(nx * (width - 1))));
  const cy = Math.max(0, Math.min(height - 1, Math.round(ny * (height - 1))));

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;

  for (let y = Math.max(0, cy - radius); y <= Math.min(height - 1, cy + radius); y++) {
    for (let x = Math.max(0, cx - radius); x <= Math.min(width - 1, cx + radius); x++) {
      const idx = (y * width + x) * 4;
      if (data[idx + 3] < 10) continue;
      rSum += data[idx];
      gSum += data[idx + 1];
      bSum += data[idx + 2];
      count += 1;
    }
  }

  if (count === 0) {
    const idx = (cy * width + cx) * 4;
    return rgbToHex(data[idx], data[idx + 1], data[idx + 2]);
  }
  return rgbToHex(rSum / count, gSum / count, bSum / count);
}

/** Extracts up to `count` visually distinct dominant hex colours from RGBA image pixels. */
export function extractDistinctPhotoColours(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  count = 6
): string[] {
  if (width <= 0 || height <= 0 || data.length < width * height * 4 || count <= 0) return [];
  const stepX = Math.max(1, Math.floor(width / 24));
  const stepY = Math.max(1, Math.floor(height / 24));

  const buckets = new Map<string, { rSum: number; gSum: number; bSum: number; hits: number }>();

  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const idx = (y * width + x) * 4;
      if (data[idx + 3] < 128) continue;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      // Quantize into 24-step buckets so subtle texture folds merge cleanly.
      const key = `${Math.floor(r / 24)}:${Math.floor(g / 24)}:${Math.floor(b / 24)}`;
      const entry = buckets.get(key) ?? { rSum: 0, gSum: 0, bSum: 0, hits: 0 };
      entry.rSum += r;
      entry.gSum += g;
      entry.bSum += b;
      entry.hits += 1;
      buckets.set(key, entry);
    }
  }

  const ranked = [...buckets.values()]
    .map((b) => ({
      r: b.rSum / b.hits,
      g: b.gSum / b.hits,
      b: b.bSum / b.hits,
      hits: b.hits,
    }))
    .sort((a, b) => b.hits - a.hits);

  const chosen: { r: number; g: number; b: number; hex: string }[] = [];
  const MIN_DIST_SQ = 38 * 38;

  for (const candidate of ranked) {
    if (chosen.length >= count) break;
    const tooClose = chosen.some(
      (c) => (c.r - candidate.r) ** 2 + (c.g - candidate.g) ** 2 + (c.b - candidate.b) ** 2 < MIN_DIST_SQ
    );
    if (tooClose) continue;
    chosen.push({ ...candidate, hex: rgbToHex(candidate.r, candidate.g, candidate.b) });
  }

  return chosen.map((c) => c.hex);
}
