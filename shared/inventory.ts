// Skincare inventory rules. Pure functions, shared by the API (authoritative) and the UI (display).
// One product has many physical units; each unit has its own lifecycle:
//   sealed ──open──▶ in_use ──finish──▶ finished
//     └──────────────┴────discard────▶ discarded
// "Expired" is derived from expiry_on (never stored) so it can never contradict the dates.

export type UnitStatus = 'sealed' | 'in_use' | 'finished' | 'discarded';
export type UnitAction = 'open' | 'finish' | 'discard';

export interface UnitLike {
  status: UnitStatus;
  orderedOn: string | null;
  deliveredOn: string | null;
  openedOn: string | null;
  expiryOn: string | null;
  finishedOn: string | null;
  discardedOn: string | null;
  estimatedFields: string[];
}

export class InventoryRuleError extends Error {
  constructor(message: string, public code: 'invalid_transition' | 'invalid_date') {
    super(message);
  }
}

const DAY_MS = 86_400_000;

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

export interface UnitPatch {
  status: UnitStatus;
  openedOn?: string;
  finishedOn?: string;
  discardedOn?: string;
  remainingPct?: number;
}

/** Validates a lifecycle action and returns the exact fields to write. Throws on impossible transitions. */
export function applyAction(unit: UnitLike, action: UnitAction, date: string): UnitPatch {
  const earliest = unit.deliveredOn ?? unit.orderedOn;
  switch (action) {
    case 'open':
      if (unit.status !== 'sealed') {
        throw new InventoryRuleError(`Only a sealed bottle can be opened (this one is ${unit.status.replace('_', ' ')}).`, 'invalid_transition');
      }
      if (earliest && date < earliest) {
        throw new InventoryRuleError('A bottle cannot be opened before it was ordered or delivered.', 'invalid_date');
      }
      return { status: 'in_use', openedOn: date };
    case 'finish':
      if (unit.status !== 'in_use') {
        throw new InventoryRuleError('Only a bottle that is in use can be finished. Open it first.', 'invalid_transition');
      }
      if (unit.openedOn && date < unit.openedOn) {
        throw new InventoryRuleError('A bottle cannot be finished before it was opened.', 'invalid_date');
      }
      return { status: 'finished', finishedOn: date, remainingPct: 0 };
    case 'discard':
      if (unit.status !== 'sealed' && unit.status !== 'in_use') {
        throw new InventoryRuleError(`A ${unit.status} bottle cannot be discarded.`, 'invalid_transition');
      }
      {
        const earliest = unit.openedOn ?? unit.deliveredOn ?? unit.orderedOn;
        if (earliest && date < earliest) {
          throw new InventoryRuleError(
            unit.openedOn
              ? 'A bottle cannot be discarded before it was opened.'
              : 'A bottle cannot be discarded before it was ordered or delivered.',
            'invalid_date'
          );
        }
      }
      return { status: 'discarded', discardedOn: date };
  }
}

/**
 * Correcting a bottle that was marked finished by mistake. Only a finished bottle can go back, and it goes back to
 * "in use": that is the only state a bottle can be finished from.
 */
export function undoFinishError(unit: Pick<UnitLike, 'status'>): string | null {
  return unit.status === 'finished' ? null : `Only a finished bottle can be put back in use (this one is ${unit.status.replace('_', ' ')}).`;
}

export function isExpired(unit: Pick<UnitLike, 'status' | 'expiryOn'>, today: string): boolean {
  return (unit.status === 'sealed' || unit.status === 'in_use') && !!unit.expiryOn && unit.expiryOn < today;
}

export function isExpiringSoon(unit: Pick<UnitLike, 'status' | 'expiryOn'>, today: string, withinDays = 30): boolean {
  if ((unit.status !== 'sealed' && unit.status !== 'in_use') || !unit.expiryOn || unit.expiryOn < today) return false;
  return daysBetween(today, unit.expiryOn) <= withinDays;
}

/** Days a bottle lasted. Null unless both dates are recorded. `estimated` is true if either date is only an estimate. */
export function usageDuration(unit: UnitLike): { days: number; estimated: boolean } | null {
  if (unit.status !== 'finished' || !unit.openedOn || !unit.finishedOn) return null;
  const days = daysBetween(unit.openedOn, unit.finishedOn);
  if (!Number.isFinite(days) || days < 0) return null;
  const estimated = unit.estimatedFields.includes('openedOn') || unit.estimatedFields.includes('finishedOn');
  return { days, estimated };
}

export type BackupLevel = 'none' | 'one' | 'multiple';

export interface InventorySummary {
  sealed: number;
  inUse: number;
  finished: number;
  discarded: number;
  total: number;
  expired: number;
  expiringSoon: number;
  backupLevel: BackupLevel;
  /** Average over bottles with both dates recorded. Null when there is no data to average. */
  averageUsageDays: number | null;
  averageBasedOn: number;
  averageIsEstimate: boolean;
  lastOrderedOn: string | null;
  lastFinishedOn: string | null;
}

export function summarizeUnits(units: UnitLike[], today: string): InventorySummary {
  const count = (s: UnitStatus) => units.filter((u) => u.status === s).length;
  const sealed = count('sealed');
  const durations = units.map(usageDuration).filter((d): d is { days: number; estimated: boolean } => d !== null);
  const max = (xs: (string | null)[]) => xs.filter((x): x is string => !!x).sort().pop() ?? null;
  return {
    sealed,
    inUse: count('in_use'),
    finished: count('finished'),
    discarded: count('discarded'),
    total: units.length,
    expired: units.filter((u) => isExpired(u, today)).length,
    expiringSoon: units.filter((u) => isExpiringSoon(u, today)).length,
    backupLevel: sealed === 0 ? 'none' : sealed === 1 ? 'one' : 'multiple',
    averageUsageDays: durations.length ? Math.round(durations.reduce((a, d) => a + d.days, 0) / durations.length) : null,
    averageBasedOn: durations.length,
    averageIsEstimate: durations.some((d) => d.estimated),
    lastOrderedOn: max(units.map((u) => u.orderedOn)),
    lastFinishedOn: max(units.map((u) => u.finishedOn)),
  };
}

export interface TimelineEntry {
  date: string;
  kind: 'ordered' | 'delivered' | 'opened' | 'finished' | 'discarded';
  unitId: string;
  estimated: boolean;
}

/** Chronological history built only from recorded dates — nothing is invented for missing ones. */
export function buildTimeline(units: (UnitLike & { id: string })[]): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  const add = (date: string | null, kind: TimelineEntry['kind'], u: UnitLike & { id: string }, field: string) => {
    if (date) out.push({ date, kind, unitId: u.id, estimated: u.estimatedFields.includes(field) });
  };
  for (const u of units) {
    add(u.orderedOn, 'ordered', u, 'orderedOn');
    add(u.deliveredOn, 'delivered', u, 'deliveredOn');
    add(u.openedOn, 'opened', u, 'openedOn');
    add(u.finishedOn, 'finished', u, 'finishedOn');
    add(u.discardedOn, 'discarded', u, 'discardedOn');
  }
  const order = { ordered: 0, delivered: 1, opened: 2, finished: 3, discarded: 3 };
  return out.sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind]);
}

export interface PurchaseDates {
  orderedOn?: string | null;
  deliveredOn?: string | null;
  openedOn?: string | null;
}

/** Why a set of purchase dates is impossible, or null if it is fine. Unknown dates are always allowed. */
export function purchaseDateError(d: PurchaseDates): string | null {
  if (d.orderedOn && d.deliveredOn && d.deliveredOn < d.orderedOn) return 'Delivery date cannot be before the purchase date.';
  if (d.openedOn && d.deliveredOn && d.openedOn < d.deliveredOn) return 'Opening date cannot be before the delivery date.';
  if (d.openedOn && d.orderedOn && d.openedOn < d.orderedOn) return 'Opening date cannot be before the purchase date.';
  return null;
}

export interface BottleHistoryEntry {
  kind: TimelineEntry['kind'];
  /** Null when the step happened but its date was never recorded. */
  date: string | null;
  estimated: boolean;
}

/**
 * One bottle's life in lifecycle order. A step appears if its date is recorded, or if the status proves it happened
 * (an in-use bottle was opened), in which case the date stays unknown. Nothing is inferred from elapsed time.
 */
export function bottleHistory(u: UnitLike): BottleHistoryEntry[] {
  const out: BottleHistoryEntry[] = [];
  const add = (kind: TimelineEntry['kind'], date: string | null, field: string, happened = false) => {
    if (date || happened) out.push({ kind, date, estimated: Boolean(date) && u.estimatedFields.includes(field) });
  };
  add('ordered', u.orderedOn, 'orderedOn');
  add('delivered', u.deliveredOn, 'deliveredOn');
  add('opened', u.openedOn, 'openedOn', u.status === 'in_use' || u.status === 'finished');
  add('finished', u.finishedOn, 'finishedOn', u.status === 'finished');
  add('discarded', u.discardedOn, 'discardedOn', u.status === 'discarded');
  return out;
}
