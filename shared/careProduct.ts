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

/**
 * Order in which wrapping pills should be laid out so rows are filled as tightly as possible.
 * Each row starts with the earliest unplaced pill (so the list stays recognisable) and is then topped up with the
 * combination of later pills that leaves the least space. `trailing` (the "+" pill) goes into the lowest row with
 * room, so it only gets a row of its own when no row has space.
 * Returns item indices in display order; the index `widths.length` stands for the trailing pill.
 */
export function packPills(widths: number[], rowWidth: number, gap: number, trailing?: number): number[] {
  if (!Number.isFinite(rowWidth) || rowWidth <= 0) return widths.map((_, i) => i).concat(trailing !== undefined ? [widths.length] : []);
  const safeGap = Number.isFinite(gap) ? gap : 0;
  const safeWidths = widths.map((w) => (Number.isFinite(w) && w >= 0 ? w : 0));
  const rows: { items: number[]; used: number }[] = [];
  let remaining = safeWidths.map((_, i) => i);
  while (remaining.length) {
    const [first, ...rest] = remaining;
    const room = Math.max(0, Math.floor(rowWidth - safeWidths[first]));
    // best[w] = a set of later pills whose total (including gaps) is exactly w
    const best: (number[] | undefined)[] = [[]];
    for (const i of rest) {
      const cost = Math.ceil(safeWidths[i] + safeGap);
      for (let w = room; w >= cost; w--) {
        const base = best[w - cost];
        if (best[w] === undefined && base !== undefined) best[w] = [...base, i];
      }
    }
    let fill = room;
    while (fill > 0 && best[fill] === undefined) fill--;
    const items = [first, ...(best[fill] ?? [])];
    rows.push({ items, used: safeWidths[first] + fill });
    remaining = remaining.filter((i) => !items.includes(i));
  }
  if (trailing !== undefined) {
    const row = [...rows].reverse().find((r) => r.used + safeGap + trailing <= rowWidth);
    if (row) row.items.push(safeWidths.length);
    else rows.push({ items: [safeWidths.length], used: trailing });
  }
  return rows.flatMap((r) => r.items);
}
