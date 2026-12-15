export type CareSortKey = 'custom' | 'newest' | 'name' | 'brand' | 'routine';
export type ClosetSortKey = 'custom' | 'category' | 'name' | 'newest' | 'oldest';
export type FitsSortKey = 'custom' | 'newest' | 'name' | 'occasion' | 'pieces';

const ROUTINE_ORDER: Record<string, number> = { am: 0, both: 1, pm: 2, weekly: 3 };

function timestampMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function compareText(a: string | undefined, b: string | undefined): number {
  return (a ?? '').trim().localeCompare((b ?? '').trim(), undefined, { sensitivity: 'base' });
}

function compareCustom<T extends { sortOrder?: number; createdAt?: unknown }>(a: T, b: T): number {
  const oa = a.sortOrder ?? 0;
  const ob = b.sortOrder ?? 0;
  if (oa !== ob) return oa - ob;
  return timestampMs(b.createdAt) - timestampMs(a.createdAt);
}

/** Sorts care products (Skincare / Haircare / Bodycare) according to `sortKey`. */
export function sortCareProducts<
  T extends { sortOrder?: number; createdAt?: unknown; name: string; brand?: string; routineTime?: string }
>(items: ReadonlyArray<T>, sortKey: CareSortKey): T[] {
  const copy = [...items];
  switch (sortKey) {
    case 'newest':
      return copy.sort((a, b) => timestampMs(b.createdAt) - timestampMs(a.createdAt));
    case 'name':
      return copy.sort((a, b) => compareText(a.name, b.name));
    case 'brand':
      return copy.sort((a, b) => compareText(a.brand, b.brand) || compareText(a.name, b.name));
    case 'routine':
      return copy.sort(
        (a, b) =>
          (ROUTINE_ORDER[a.routineTime ?? 'am'] ?? 9) - (ROUTINE_ORDER[b.routineTime ?? 'am'] ?? 9) ||
          compareText(a.name, b.name)
      );
    case 'custom':
    default:
      return copy.sort(compareCustom);
  }
}

/** Sorts wardrobe pieces according to `sortKey`. */
export function sortWardrobeItems<
  T extends { sortOrder?: number; createdAt?: unknown; name: string; category?: string }
>(items: ReadonlyArray<T>, sortKey: ClosetSortKey): T[] {
  const copy = [...items];
  switch (sortKey) {
    case 'newest':
      return copy.sort((a, b) => timestampMs(b.createdAt) - timestampMs(a.createdAt));
    case 'oldest':
      return copy.sort((a, b) => timestampMs(a.createdAt) - timestampMs(b.createdAt));
    case 'name':
      return copy.sort((a, b) => compareText(a.name, b.name));
    case 'category': {
      const counts = new Map<string, number>();
      for (const it of items) {
        const key = (it.category ?? '').trim().toLowerCase();
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return copy.sort((a, b) => {
        const ca = counts.get((a.category ?? '').trim().toLowerCase()) ?? 0;
        const cb = counts.get((b.category ?? '').trim().toLowerCase()) ?? 0;
        if (cb !== ca) return cb - ca;
        return compareText(a.category, b.category) || compareText(a.name, b.name);
      });
    }
    case 'custom':
    default:
      return copy.sort(compareCustom);
  }
}

/** Sorts styled outfits ("Fits") according to `sortKey`. */
export function sortOutfits<
  T extends { sortOrder?: number; createdAt?: unknown; name: string; occasion?: string; itemIds?: string[] }
>(items: ReadonlyArray<T>, sortKey: FitsSortKey): T[] {
  const copy = [...items];
  switch (sortKey) {
    case 'newest':
      return copy.sort((a, b) => timestampMs(b.createdAt) - timestampMs(a.createdAt));
    case 'name':
      return copy.sort((a, b) => compareText(a.name, b.name));
    case 'occasion':
      return copy.sort((a, b) => compareText(a.occasion, b.occasion) || compareText(a.name, b.name));
    case 'pieces':
      return copy.sort((a, b) => (b.itemIds?.length ?? 0) - (a.itemIds?.length ?? 0) || compareText(a.name, b.name));
    case 'custom':
    default:
      return copy.sort(compareCustom);
  }
}

/** Moves an element within an array without mutating the source array. */
export function arrayMove<T>(list: ReadonlyArray<T>, fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length ||
    fromIndex === toIndex
  ) {
    return [...list];
  }
  const copy = [...list];
  const [moved] = copy.splice(fromIndex, 1);
  copy.splice(toIndex, 0, moved);
  return copy;
}

/**
 * Splices a reordered visible subset back into its exact original slot positions inside `allIds`
 * so reordering filtered items never scrambles items hidden by an active filter.
 */
export function mergeReorderedSubset(allIds: ReadonlyArray<string>, reorderedSubsetIds: ReadonlyArray<string>): string[] {
  const subsetSet = new Set(reorderedSubsetIds);
  const queue = [...reorderedSubsetIds];
  return allIds.map((id) => {
    if (!subsetSet.has(id)) return id;
    return queue.shift() ?? id;
  });
}

/** Computes smooth vertical viewport auto-scroll pixels/frame when dragging near top or bottom edges. */
export function computeEdgeScrollSpeed(
  clientY: number,
  viewportHeight: number,
  topZone = 84,
  bottomZone = 96,
  maxSpeed = 12
): number {
  if (viewportHeight <= 0) return 0;
  if (clientY < topZone) {
    const ratio = Math.min(1, Math.max(0, (topZone - clientY) / topZone));
    return -Math.max(2, Math.round(ratio * maxSpeed));
  }
  const bottomStart = viewportHeight - bottomZone;
  if (clientY > bottomStart) {
    const ratio = Math.min(1, Math.max(0, (clientY - bottomStart) / bottomZone));
    return Math.max(2, Math.round(ratio * maxSpeed));
  }
  return 0;
}
