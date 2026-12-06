import { DEFAULT_WARDROBE_COLORS } from '../../../shared/colour';
import type { WardrobeColorOption } from '../../types';

/** Default colours offered when adding a piece and in the closet filter. */
export const PRESET_COLORS: WardrobeColorOption[] = [...DEFAULT_WARDROBE_COLORS];

const PRESET_NAMES = new Set(PRESET_COLORS.map((c) => c.name.toLowerCase()));

/** True when `name` matches one of the 12 built-in default wardrobe colours. */
export function isPresetColorName(name: string): boolean {
  return PRESET_NAMES.has(name.trim().toLowerCase());
}

/** Combines the 12 default colours with custom workspace colours stored in Postgres. */
export function mergeWardrobeColors(savedColors?: WardrobeColorOption[]): WardrobeColorOption[] {
  const byName = new Map<string, WardrobeColorOption>();
  for (const c of PRESET_COLORS) {
    byName.set(c.name.toLowerCase(), c);
  }
  for (const c of savedColors ?? []) {
    const cleanName = c.name?.trim();
    if (!cleanName || !/^#[0-9a-fA-F]{6}$/.test(c.hex ?? '')) continue;
    const key = cleanName.toLowerCase();
    if (!byName.has(key)) {
      byName.set(key, { name: cleanName, hex: c.hex.toUpperCase() });
    }
  }
  return [...byName.values()];
}
