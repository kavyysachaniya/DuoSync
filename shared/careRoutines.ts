export type CareRoutineSlot = 'day' | 'night';

export interface CareRoutineDayPlan {
  selectedProductIds: string[];
  highlightedProductId: string | null;
}

export interface CareRoutineProductInput {
  id: string;
  routineTime: 'am' | 'pm' | 'both' | 'weekly';
  scheduleType: 'daily' | 'weekly';
  scheduledDays: string[];
  archivedAt?: string | null;
}

export interface CareRoutineScheduleLike {
  slot: CareRoutineSlot;
  selectedProductIds: string[];
  highlightedProductId: string | null;
  dayPlans?: Record<string, CareRoutineDayPlan>;
}

export const CARE_WEEKDAY_NAMES = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

/**
 * Returns whether a care product belongs in a routine slot on a specific weekday by default:
 * everyday ('daily') products matching AM/PM/Both are included on every day, while
 * weekly/scheduled-day products (e.g. Retinal on Sundays & Wednesdays) are included ONLY on their chosen days.
 */
export function isProductDefaultForDay(
  product: CareRoutineProductInput,
  slot: CareRoutineSlot,
  weekday: number
): boolean {
  if (product.archivedAt) return false;
  const isWeekly =
    product.scheduleType === 'weekly' ||
    (product.routineTime === 'weekly' && product.scheduleType !== 'daily');

  if (!isWeekly) {
    if (slot === 'day') return product.routineTime === 'am' || product.routineTime === 'both';
    return product.routineTime === 'pm' || product.routineTime === 'both' || product.routineTime === 'weekly';
  }

  const dayName = CARE_WEEKDAY_NAMES[weekday];
  if (!dayName || !product.scheduledDays.includes(dayName)) return false;
  if (slot === 'day') return product.routineTime === 'am' || product.routineTime === 'both';
  return product.routineTime === 'pm' || product.routineTime === 'both' || product.routineTime === 'weekly';
}

export function getDefaultProductIdsForDay(
  products: readonly CareRoutineProductInput[],
  slot: CareRoutineSlot,
  weekday: number
): string[] {
  return products.filter((p) => isProductDefaultForDay(p, slot, weekday)).map((p) => p.id);
}

/**
 * Resolves the active products & highlight for a given weekday (0=Sun..6=Sat):
 * explicit per-day customization takes precedence; otherwise uses shelf defaults
 * (with backwards-compatible fallback for pre-dayPlans saved schedules).
 */
export function resolveCareDayPlan(
  schedule: CareRoutineScheduleLike | null | undefined,
  products: readonly CareRoutineProductInput[],
  weekday: number,
  fallbackSlot: CareRoutineSlot = 'night'
): CareRoutineDayPlan & { isCustom: boolean } {
  const slot = schedule?.slot ?? fallbackSlot;
  const activeIds = new Set(products.filter((p) => !p.archivedAt).map((p) => p.id));
  const key = String(weekday);
  const override = schedule?.dayPlans?.[key];

  if (override) {
    const selectedProductIds = override.selectedProductIds.filter((id) => activeIds.has(id));
    const highlightedProductId =
      override.highlightedProductId && activeIds.has(override.highlightedProductId)
        ? override.highlightedProductId
        : null;
    return { selectedProductIds, highlightedProductId, isCustom: true };
  }

  // Always derive non-customized weekdays directly from the current shelf products
  // so adding products or editing their scheduled days / AM-PM slots aligns automatically.
  const selectedProductIds = getDefaultProductIdsForDay(products, slot, weekday);
  const highlightedProductId =
    schedule?.highlightedProductId && selectedProductIds.includes(schedule.highlightedProductId)
      ? schedule.highlightedProductId
      : null;

  return { selectedProductIds, highlightedProductId, isCustom: false };
}

export interface CareRoutineSnoozeDoc {
  id?: string;
  productId: string;
  slot: CareRoutineSlot;
  fromDate: string; // YYYY-MM-DD
  targetDate: string; // YYYY-MM-DD
}

export function addDaysToYmd(ymd: string, delta: number): string {
  const dt = new Date(`${ymd}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return ymd;
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

export interface ResolvedChecklistWithSnoozes<T extends { id: string }> {
  pendingItems: T[];
  completedItems: T[];
  snoozedAwayItems: T[];
  fromYesterdayIds: Set<string>;
  /** All items active for today (scheduled + carried over from yesterday, deduplicated, excluding snoozed-away). */
  allTodayItems: T[];
}

/**
 * Merges today's scheduled products with "Remind Tomorrow" snoozes and completion status:
 * - Completed items sort to the bottom (`completedItems`) so the next pending item slides up.
 * - Items snoozed away today move into `snoozedAwayItems` (hidden from pending).
 * - Items snoozed from yesterday into today surface ONCE (deduplicated even if already scheduled!) with `fromYesterdayIds`.
 */
export function resolveChecklistWithSnoozes<T extends { id: string }>(opts: {
  scheduledProducts: readonly T[];
  allActiveProducts: readonly T[];
  snoozes: readonly CareRoutineSnoozeDoc[];
  isDone: (productId: string) => boolean;
  todayDate: string;
  slot: CareRoutineSlot;
}): ResolvedChecklistWithSnoozes<T> {
  const { scheduledProducts, allActiveProducts, snoozes, isDone, todayDate, slot } = opts;
  const byId = new Map(allActiveProducts.map((p) => [p.id, p]));

  const snoozedAwayIds = new Set<string>();
  const fromYesterdayIds = new Set<string>();

  for (const s of snoozes) {
    if (s.slot !== slot) continue;
    if (s.fromDate === todayDate && s.targetDate > todayDate) {
      snoozedAwayIds.add(s.productId);
    }
    if (s.targetDate === todayDate && s.fromDate < todayDate) {
      if (byId.has(s.productId)) {
        fromYesterdayIds.add(s.productId);
      }
    }
  }

  // Merge scheduled products + snoozed-from-yesterday products without duplicates
  const seen = new Set<string>();
  const mergedToday: T[] = [];
  for (const p of scheduledProducts) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    mergedToday.push(p);
  }
  for (const pid of fromYesterdayIds) {
    if (seen.has(pid)) continue;
    const p = byId.get(pid);
    if (!p) continue;
    seen.add(pid);
    mergedToday.push(p);
  }

  const snoozedAwayItems: T[] = [];
  const pendingItems: T[] = [];
  const completedItems: T[] = [];

  for (const p of mergedToday) {
    const done = isDone(p.id);
    if (done) {
      completedItems.push(p);
    } else if (snoozedAwayIds.has(p.id)) {
      snoozedAwayItems.push(p);
    } else {
      pendingItems.push(p);
    }
  }

  return {
    pendingItems,
    completedItems,
    snoozedAwayItems,
    fromYesterdayIds,
    allTodayItems: [...pendingItems, ...completedItems],
  };
}
