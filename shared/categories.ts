/** The old combined clothing category, now two. */
const COMBINED = 'Hoodies & Sweats';
const SPLIT = ['Hoodies', 'Sweatshirts'];

/** Swaps the combined category in a saved list for the two new ones. Pieces saved under the old name keep it. */
export function splitHoodies(categories: string[]): string[] {
  if (!categories.includes(COMBINED)) return categories;
  return [...new Set(categories.flatMap((c) => (c === COMBINED ? SPLIT : [c])))];
}

/**
 * Categories with the most pieces first; equal counts keep their list order.
 * A category that pieces use but the list no longer has is still included.
 */
export function byUse(categories: string[], used: string[]): string[] {
  const count = new Map<string, number>();
  for (const c of used) count.set(c, (count.get(c) ?? 0) + 1);
  return [...new Set([...categories, ...used])].sort((a, b) => (count.get(b) ?? 0) - (count.get(a) ?? 0));
}
