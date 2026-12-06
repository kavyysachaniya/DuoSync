import { DEFAULT_WARDROBE_COLORS } from '../../../shared/colour';
import type { WardrobeColorOption } from '../../types';

/** Default colours offered when adding a piece and in the closet filter. */
export const PRESET_COLORS: WardrobeColorOption[] = [...DEFAULT_WARDROBE_COLORS];

const PRESET_NAMES = new Set(PRESET_COLORS.map((c) => c.name.toLowerCase()));

/** Shared Tailwind badge classes for outfit occasion pills across Fits grid and detail sheet. */
export function getOccasionBadgeClass(occasion: string): string {
  switch (occasion.trim().toLowerCase()) {
    case 'date night':
      return 'bg-accent-500/15 text-accent-300 border-accent-500/30';
    case 'party':
      return 'bg-purple-500/15 text-purple-300 border-purple-500/30';
    case 'formal':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'college':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'work':
      return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30';
    case 'athletic':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    default:
      return 'bg-zinc-800 text-zinc-300 border-white/10';
  }
}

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
