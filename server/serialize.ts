import type { Row } from './db.js';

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

export function toProduct(r: Row, viewerId: string, units: ReturnType<typeof toUnit>[]) {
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
    imageUrl: r.image_url as string,
    thumbnailUrl: (r.thumbnail_url || r.image_url) as string,
    notes: r.notes as string,
    routineTime: r.routine_time as 'am' | 'pm' | 'both' | 'weekly',
    scheduleType: r.schedule_type as 'daily' | 'weekly',
    scheduledDays: (r.scheduled_days as string[]) ?? [],
    archivedAt: iso(r.archived_at),
    units,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function toWardrobeItem(r: Row, viewerId: string) {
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
    imageUrl: r.image_url as string,
    thumbnailUrl: (r.thumbnail_url || r.image_url) as string,
    notes: r.notes as string,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export function toOutfit(r: Row, viewerId: string) {
  return {
    id: r.id as string,
    ownerUserId: r.owner_user_id as string,
    profileSlot: viewOwner(r.owner_user_id, r.shared, viewerId),
    shared: Boolean(r.shared),
    name: r.name as string,
    occasion: r.occasion as string,
    itemIds: (r.item_ids as string[]) ?? [],
    notes: r.notes as string,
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
