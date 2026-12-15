import type { Row } from './db.js';
import {
  DEFAULT_CYCLE_SETTINGS,
  type CycleDailyLogData,
  type CycleFlow,
  type CyclePeriodData,
  type CycleSettingsData,
} from '../shared/cycle.js';

/** DATE columns arrive as 'YYYY-MM-DD' strings from Neon; the in-process test driver yields Date objects. */
export function ymd(v: unknown): string | null {
  if (v == null || v === '') return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

export function iso(v: unknown): string | null {
  if (v == null) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

/** Maps an owner id to the view-relative slot used by the UI. Identity is always the user id. */
export function viewOwner(ownerId: string, shared: boolean, viewerId: string): 'self' | 'partner' | 'shared' {
  if (shared) return 'shared';
  return ownerId === viewerId ? 'self' : 'partner';
}

export function toUnit(r: Row) {
  return {
    id: r.id as string,
    productId: r.product_id as string,
    status: r.status as 'sealed' | 'in_use' | 'finished' | 'discarded',
    orderedOn: ymd(r.ordered_on),
    deliveredOn: ymd(r.delivered_on),
    openedOn: ymd(r.opened_on),
    expiryOn: ymd(r.expiry_on),
    finishedOn: ymd(r.finished_on),
    discardedOn: ymd(r.discarded_on),
    remainingPct: r.remaining_pct == null ? null : Number(r.remaining_pct),
    batchNo: r.batch_no as string,
    price: r.price == null ? null : Number(r.price),
    originalPrice: r.original_price == null ? null : Number(r.original_price),
    store: r.store as string,
    orderRef: r.order_ref as string,
    notes: r.notes as string,
    estimatedFields: (r.estimated_fields as string[]) ?? [],
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export type UrlMap = Map<string, string>;

export function toProduct(r: Row, viewerId: string, units: ReturnType<typeof toUnit>[], urls?: UrlMap) {
  const imageUrl = (r.image_media_id && urls?.get(r.image_media_id)) || '';
  return {
    id: r.id as string,
    ownerUserId: r.owner_user_id as string,
    profileSlot: viewOwner(r.owner_user_id, r.shared, viewerId),
    shared: Boolean(r.shared),
    segment: r.segment as 'skincare' | 'haircare' | 'bodycare',
    subCategory: r.sub_category as string,
    name: r.name as string,
    brand: r.brand as string,
    productType: r.product_type as string,
    size: r.size as string,
    imageMediaId: (r.image_media_id as string | null) ?? null,
    imageUrl,
    thumbnailUrl: imageUrl,
    notes: r.notes as string,
    routineTime: r.routine_time as 'am' | 'pm' | 'both' | 'weekly',
    scheduleType: r.schedule_type as 'daily' | 'weekly',
    scheduledDays: (r.scheduled_days as string[]) ?? [],
    archivedAt: iso(r.archived_at),
    sortOrder: Number(r.sort_order ?? 0),
    units,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function toWardrobeItem(r: Row, viewerId: string, urls?: UrlMap) {
  const rawIds = Array.isArray(r.image_media_ids) ? (r.image_media_ids as string[]) : [];
  const imageMediaIds = rawIds.length > 0 ? rawIds : r.image_media_id ? [r.image_media_id as string] : [];
  const primaryId = imageMediaIds[0] ?? null;
  const imageUrls = imageMediaIds.map((id) => urls?.get(id) || '').filter(Boolean);
  const imageUrl = imageUrls[0] || '';
  return {
    id: r.id as string,
    ownerUserId: r.owner_user_id as string,
    profileSlot: viewOwner(r.owner_user_id, r.shared, viewerId),
    shared: Boolean(r.shared),
    name: r.name as string,
    category: r.category as string,
    brand: r.brand as string,
    color: r.color as string,
    size: r.size as string,
    season: r.season as string,
    occasion: r.occasion as string,
    imageMediaId: primaryId,
    imageMediaIds,
    imageUrl,
    imageUrls,
    thumbnailUrl: imageUrl,
    notes: r.notes as string,
    sortOrder: Number(r.sort_order ?? 0),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function toOutfit(r: Row, viewerId: string, urls?: UrlMap) {
  return {
    id: r.id as string,
    ownerUserId: r.owner_user_id as string,
    profileSlot: viewOwner(r.owner_user_id, r.shared, viewerId),
    shared: Boolean(r.shared),
    name: r.name as string,
    occasion: r.occasion as string,
    itemIds: (r.item_ids as string[]) ?? [],
    coverMediaId: (r.cover_media_id as string | null) ?? null,
    coverUrl: (r.cover_media_id && urls?.get(r.cover_media_id)) || '',
    notes: r.notes as string,
    sortOrder: Number(r.sort_order ?? 0),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function toHealthLog(r: Row, viewerId: string) {
  return {
    id: r.id as string,
    ownerUserId: r.user_id as string,
    profileSlot: viewOwner(r.user_id, false, viewerId) as 'self' | 'partner',
    date: ymd(r.date) as string,
    weight: Number(r.weight),
    steps: Number(r.steps),
    sleepMinutes: Number(r.sleep_minutes),
    waterMl: Number(r.water_ml),
    note: r.note as string,
    updatedAt: iso(r.updated_at),
  };
}

export function toCycleSettings(r: Row | undefined, options?: { maskPrivate?: boolean }): CycleSettingsData {
  if (!r) {
    return {
      ...DEFAULT_CYCLE_SETTINGS,
      reminderEnabled: options?.maskPrivate ? false : DEFAULT_CYCLE_SETTINGS.reminderEnabled,
      notifyPartnerOnLog: options?.maskPrivate ? false : DEFAULT_CYCLE_SETTINGS.notifyPartnerOnLog,
    };
  }
  return {
    averageCycleLength: Number(r.average_cycle_length),
    averagePeriodLength: Number(r.average_period_length),
    shareWithPartner: Boolean(r.share_with_partner),
    shareSymptomsWithPartner:
      r.share_symptoms_with_partner === undefined ? true : Boolean(r.share_symptoms_with_partner),
    reminderEnabled: options?.maskPrivate ? false : Boolean(r.reminder_enabled),
    notifyPartnerOnLog: options?.maskPrivate ? false : Boolean(r.notify_partner_on_log),
  };
}

export function toCyclePeriod(r: Row): CyclePeriodData {
  return {
    id: r.id as string,
    startDate: ymd(r.start_date) as string,
    endDate: ymd(r.end_date),
    updatedAt: iso(r.updated_at),
  };
}

export function toCycleDailyLog(r: Row): CycleDailyLogData {
  return {
    id: r.id as string,
    date: ymd(r.date) as string,
    flow: r.flow as CycleFlow,
    symptoms: Array.isArray(r.symptoms) ? (r.symptoms as string[]) : [],
    note: (r.note as string) ?? '',
    updatedAt: iso(r.updated_at),
  };
}

function normalizeDayPlans(raw: unknown): Record<string, { selectedProductIds: string[]; highlightedProductId: string | null }> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, { selectedProductIds: string[]; highlightedProductId: string | null }> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^[0-6]$/.test(k) || !v || typeof v !== 'object') continue;
    const plan = v as { selectedProductIds?: unknown; highlightedProductId?: unknown };
    out[k] = {
      selectedProductIds: Array.isArray(plan.selectedProductIds) ? plan.selectedProductIds.map(String) : [],
      highlightedProductId:
        typeof plan.highlightedProductId === 'string' && plan.highlightedProductId
          ? plan.highlightedProductId
          : null,
    };
  }
  return out;
}

export function defaultCareRoutineSchedule(slot: 'day' | 'night') {
  return {
    slot,
    enabled: true,
    remindEnabled: false,
    timeHhmm: slot === 'day' ? '08:30' : '21:30',
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    selectedProductIds: [] as string[],
    highlightedProductId: null as string | null,
    dayPlans: {} as Record<string, { selectedProductIds: string[]; highlightedProductId: string | null }>,
  };
}

export function toCareRoutineSchedule(r: Row) {
  const slot = (r.slot === 'day' ? 'day' : 'night') as 'day' | 'night';
  return {
    slot,
    enabled: Boolean(r.enabled),
    remindEnabled: Boolean(r.remind_enabled),
    timeHhmm: (r.time_hhmm as string) || (slot === 'day' ? '08:30' : '21:30'),
    daysOfWeek: Array.isArray(r.days_of_week) ? r.days_of_week.map(Number) : [0, 1, 2, 3, 4, 5, 6],
    selectedProductIds: Array.isArray(r.selected_product_ids) ? (r.selected_product_ids as string[]) : [],
    highlightedProductId: (r.highlighted_product_id as string | null) ?? null,
    dayPlans: normalizeDayPlans(r.day_plans),
  };
}
