import type { WardrobeColorOption } from '../../types';

/** Default colours offered when adding a piece and in the closet filter. */
export const PRESET_COLORS: WardrobeColorOption[] = [
  { name: 'White', hex: '#F8FAFC' },
  { name: 'Beige', hex: '#EAE0CC' },
  { name: 'Black', hex: '#09090B' },
  { name: 'Navy Blue', hex: '#172554' },
  { name: 'Olive Green', hex: '#556B2F' },
  { name: 'Sage Green', hex: '#9CAF88' },
  { name: 'Light Blue', hex: '#7DD3FC' },
  { name: 'Pastel Yellow', hex: '#FEF08A' },
  { name: 'Baby Pink', hex: '#FBCFE8' },
  { name: 'Maroon', hex: '#7F1D1D' },
  { name: 'Dark Brown', hex: '#3E2723' },
  { name: 'Earth Brown', hex: '#8D5B3C' },
];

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
