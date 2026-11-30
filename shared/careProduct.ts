// Product-catalogue rules shared by the API (authoritative) and the UI: bottle size and category names.

export type SizeUnit = 'g' | 'ml';
export const SIZE_STEP = 5;
export const SIZE_MAX = 5000;
export const CATEGORY_MAX_LENGTH = 40;
export const CATEGORY_MAX_COUNT = 50;

export interface ProductSize {
  value: number;
  unit: SizeUnit;
}

const SIZE_PATTERN = /^(-?\d+(?:\.\d+)?)\s*(g|ml)$/i;

/** "30 ml" -> {value: 30, unit: 'ml'}. Returns null for empty or free-text sizes, which are kept as typed. */
export function parseSize(text: string): ProductSize | null {
  const m = SIZE_PATTERN.exec(text.trim());
  if (!m) return null;
  return { value: Number(m[1]), unit: m[2].toLowerCase() as SizeUnit };
}

/** Empty string when unset: a size is never invented. */
export function formatSize(value: number | null, unit: SizeUnit): string {
  return value == null || value <= 0 ? '' : `${value} ${unit}`;
}

/** Moves by exactly SIZE_STEP. Stepping down to zero or below clears the size instead of going negative. */
export function stepSize(value: number | null, direction: 1 | -1): number | null {
  const next = Math.round(((value ?? 0) + direction * SIZE_STEP) * 100) / 100;
  if (next <= 0) return null;
  return Math.min(SIZE_MAX, next);
}

export function isAcceptableSize(text: string): boolean {
  const t = text.trim();
  if (t.startsWith('-')) return false;
  const parsed = parseSize(t);
  return parsed === null || (parsed.value > 0 && parsed.value <= SIZE_MAX);
}

/** Case- and spacing-insensitive lookup of an existing category. */
export function findCategory(list: string[], name: string): string | undefined {
  const key = normalizeCategory(name).toLowerCase();
  return list.find((c) => normalizeCategory(c).toLowerCase() === key);
}

export function normalizeCategory(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

/** Removes case-insensitive duplicates, keeping the first spelling. */
export function dedupeCategories(list: string[]): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const name = normalizeCategory(raw);
    if (name && !findCategory(out, name)) out.push(name);
  }
  return out;
}

/** Why a new category can't be added, or null if it can. */
export function categoryError(list: string[], name: string): string | null {
  const clean = normalizeCategory(name);
  if (!clean) return 'Type a category name.';
  if (clean.length > CATEGORY_MAX_LENGTH) return `Keep it under ${CATEGORY_MAX_LENGTH} characters.`;
  const existing = findCategory(list, clean);
  if (existing) return `“${existing}” already exists.`;
  if (list.length >= CATEGORY_MAX_COUNT) return 'You have reached the category limit.';
  return null;
}
