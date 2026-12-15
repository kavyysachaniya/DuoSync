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
    return product.routineTime === 'pm' || product.routineTime === 'both';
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

  if (
    schedule &&
    schedule.selectedProductIds.length > 0 &&
    (!schedule.dayPlans || Object.keys(schedule.dayPlans).length === 0)
  ) {
    const selectedProductIds = schedule.selectedProductIds.filter((id) => activeIds.has(id));
    const highlightedProductId =
      schedule.highlightedProductId && activeIds.has(schedule.highlightedProductId)
        ? schedule.highlightedProductId
        : null;
    return { selectedProductIds, highlightedProductId, isCustom: false };
  }

  const selectedProductIds = getDefaultProductIdsForDay(products, slot, weekday);
  const highlightedProductId =
    schedule?.highlightedProductId && selectedProductIds.includes(schedule.highlightedProductId)
      ? schedule.highlightedProductId
      : null;

  return { selectedProductIds, highlightedProductId, isCustom: false };
}
