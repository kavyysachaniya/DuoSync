import type { HealthLogDoc } from '../types';

export type HealthLogUpdates = Partial<
  Pick<HealthLogDoc, 'weight' | 'steps' | 'sleepMinutes' | 'waterMl' | 'note'>
>;

type HealthFieldKey = keyof HealthLogUpdates;

interface PendingField {
  value: HealthLogUpdates[HealthFieldKey];
  seq: number;
}

interface DateQueue {
  pending: Map<HealthFieldKey, PendingField>;
  inFlight: Map<HealthFieldKey, PendingField>;
  timer: ReturnType<typeof setTimeout> | null;
  waiters: Array<() => void>;
  retries: number;
}

export interface HealthSyncQueueOptions {
  debounceMs?: number;
  retryDelayMs?: number;
  maxRetries?: number;
  storageKey?: string;
  persist: (
    date: string,
    updates: HealthLogUpdates
  ) => Promise<{ log: HealthLogDoc } | undefined>;
  onPatchSelfLog: (date: string, updates: HealthLogUpdates, serverLog?: HealthLogDoc) => void;
  onError?: (err: unknown) => void;
  onSettled?: () => void;
}

const DEFAULT_DEBOUNCE_MS = 160;
const DEFAULT_RETRY_DELAY_MS = 1500;
const DEFAULT_MAX_RETRIES = 2;

/**
 * Coalesces rapid bursts (+250 ml water, +30m sleep, +0.1 weight) and serializes server saves
 * per date so out-of-order HTTP responses and background sync polls can never bounce values down.
 */
export function createHealthSyncQueue(options: HealthSyncQueueOptions) {
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const storageKey = options.storageKey;
  const byDate = new Map<string, DateQueue>();
  let globalSeq = 0;
  let activeRequests = 0;
  let disposed = false;

  const persistOfflineSnapshot = () => {
    if (!storageKey || typeof window === 'undefined' || !window.localStorage) return;
    try {
      const serialized: Record<string, Record<string, PendingField>> = {};
      for (const [date, q] of byDate.entries()) {
        const merged: Record<string, PendingField> = {};
        for (const [k, entry] of q.inFlight.entries()) merged[k] = entry;
        for (const [k, entry] of q.pending.entries()) {
          if (!merged[k] || entry.seq >= merged[k].seq) merged[k] = entry;
        }
        if (Object.keys(merged).length > 0) serialized[date] = merged;
      }
      if (Object.keys(serialized).length === 0) window.localStorage.removeItem(storageKey);
      else window.localStorage.setItem(storageKey, JSON.stringify(serialized));
    } catch {
      /* ignore quota / SSR restrictions */
    }
  };

  const getQueue = (date: string): DateQueue => {
    let q = byDate.get(date);
    if (!q) {
      q = {
        pending: new Map(),
        inFlight: new Map(),
        timer: null,
        waiters: [],
        retries: 0,
      };
      byDate.set(date, q);
    }
    return q;
  };

  const cleanupIfEmpty = (date: string, q: DateQueue) => {
    if (q.pending.size === 0 && q.inFlight.size === 0 && !q.timer && q.waiters.length === 0) {
      byDate.delete(date);
    }
  };

  const isIdle = () => {
    if (activeRequests > 0) return false;
    for (const q of byDate.values()) {
      if (q.pending.size > 0 || q.inFlight.size > 0 || q.timer) return false;
    }
    return true;
  };

  const flushDate = async (date: string) => {
    const q = byDate.get(date);
    if (!q || disposed) return;
    // Wait for current in-flight POST on this date to finish before sending next batch.
    if (q.inFlight.size > 0 || q.pending.size === 0) return;

    const payload: HealthLogUpdates = {};
    const batchWaiters = q.waiters.splice(0, q.waiters.length);

    for (const [key, entry] of q.pending.entries()) {
      (payload as Record<string, unknown>)[key] = entry.value;
      q.inFlight.set(key, entry);
    }
    q.pending.clear();

    activeRequests += 1;
    let shouldRetry = false;
    let retriesExhausted = false;
    try {
      const result = await options.persist(date, payload);
      if (disposed) return;

      // Clear flushed fields only if no newer tap modified them while in flight.
      const stillPendingOverrides: HealthLogUpdates = {};
      for (const [key, sent] of q.inFlight.entries()) {
        const newer = q.pending.get(key);
        if (newer && newer.seq > sent.seq) {
          (stillPendingOverrides as Record<string, unknown>)[key] = newer.value;
        }
      }
      q.inFlight.clear();
      q.retries = 0;

      if (result?.log) {
        options.onPatchSelfLog(date, stillPendingOverrides, result.log);
      }
    } catch (err) {
      if (disposed) return;
      const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 0;
      const nonRetryableClientErr = status >= 400 && status < 500 && status !== 408 && status !== 429;
      if (!nonRetryableClientErr) {
        // Restore failed in-flight values back into pending unless superseded by newer taps
        for (const [key, sent] of q.inFlight.entries()) {
          const newer = q.pending.get(key);
          if (!newer || newer.seq < sent.seq) {
            q.pending.set(key, sent);
          }
        }
      }
      if (!nonRetryableClientErr && q.retries < maxRetries) {
        q.retries += 1;
        shouldRetry = true;
      } else {
        q.retries = 0;
        retriesExhausted = !nonRetryableClientErr;
        options.onError?.(err);
      }
    } finally {
      activeRequests = Math.max(0, activeRequests - 1);
      q.inFlight.clear();
      persistOfflineSnapshot();

      for (const resolve of batchWaiters) resolve();

      const hasMorePending = q.pending.size > 0;
      if (!disposed && hasMorePending && !q.timer && (shouldRetry || !retriesExhausted)) {
        // Another tap happened mid-flight or transient save is retrying.
        q.timer = setTimeout(() => {
          q.timer = null;
          void flushDate(date);
        }, shouldRetry ? retryDelayMs : debounceMs);
      } else {
        if (!hasMorePending) cleanupIfEmpty(date, q);
        if (!disposed && isIdle()) {
          options.onSettled?.();
        }
      }
    }
  };

  const enqueue = (date: string, updates: HealthLogUpdates): Promise<void> => {
    if (disposed) return Promise.resolve();
    const q = getQueue(date);

    let hasUpdates = false;
    for (const key of Object.keys(updates) as HealthFieldKey[]) {
      const value = updates[key];
      if (value === undefined) continue;
      globalSeq += 1;
      q.pending.set(key, { value, seq: globalSeq });
      hasUpdates = true;
    }
    if (!hasUpdates) return Promise.resolve();

    // Immediately reflect optimistic value on screen and store for offline durability.
    options.onPatchSelfLog(date, updates);
    persistOfflineSnapshot();

    return new Promise<void>((resolve) => {
      q.waiters.push(resolve);
      if (q.timer) clearTimeout(q.timer);
      q.timer = setTimeout(() => {
        q.timer = null;
        void flushDate(date);
      }, debounceMs);
    });
  };

  /**
   * Re-applies any pending or in-flight local health edits on top of a server sync snapshot
   * so background polls can never overwrite newer taps with older server rows.
   */
  const overlayPending = (healthLogs: HealthLogDoc[], selfUserId: string): HealthLogDoc[] => {
    if (byDate.size === 0) return healthLogs;
    const nextLogs = [...healthLogs];
    for (const [date, q] of byDate.entries()) {
      if (q.pending.size === 0 && q.inFlight.size === 0) continue;
      const overrides: HealthLogUpdates = {};
      for (const [key, entry] of q.inFlight.entries()) {
        (overrides as Record<string, unknown>)[key] = entry.value;
      }
      for (const [key, entry] of q.pending.entries()) {
        (overrides as Record<string, unknown>)[key] = entry.value;
      }
      const idx = nextLogs.findIndex((l) => l.profileSlot === 'self' && l.date === date);
      const existing = idx >= 0 ? nextLogs[idx] : undefined;
      const merged: HealthLogDoc = {
        id: existing?.id ?? `local-${date}`,
        ownerUserId: existing?.ownerUserId ?? selfUserId,
        profileSlot: 'self',
        date,
        weight: existing?.weight ?? 0,
        steps: existing?.steps ?? 0,
        sleepMinutes: existing?.sleepMinutes ?? 0,
        waterMl: existing?.waterMl ?? 0,
        note: existing?.note ?? '',
        ...overrides,
      };
      if (idx >= 0) nextLogs[idx] = merged;
      else nextLogs.unshift(merged);
    }
    return nextLogs;
  };

  const reset = () => {
    for (const q of byDate.values()) {
      if (q.timer) clearTimeout(q.timer);
      q.pending.clear();
      q.inFlight.clear();
      const pendingWaiters = q.waiters.splice(0, q.waiters.length);
      for (const resolve of pendingWaiters) resolve();
    }
    byDate.clear();
    activeRequests = 0;
    persistOfflineSnapshot();
  };

  // Hydrate persisted offline edits & replay them automatically on startup or reconnect
  const flushOfflineBacklog = () => {
    if (disposed) return;
    for (const [date, q] of byDate.entries()) {
      if (q.pending.size > 0 && q.inFlight.size === 0 && !q.timer) {
        q.retries = 0;
        void flushDate(date);
      }
    }
  };

  let backlogTimer: ReturnType<typeof setTimeout> | null = null;
  if (storageKey && typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, Record<string, PendingField>>;
        for (const [date, fields] of Object.entries(parsed || {})) {
          if (!fields || typeof fields !== 'object') continue;
          const q = getQueue(date);
          const patch: HealthLogUpdates = {};
          for (const [k, entry] of Object.entries(fields)) {
            if (!entry || entry.value === undefined) continue;
            globalSeq += 1;
            q.pending.set(k as HealthFieldKey, { value: entry.value, seq: globalSeq });
            (patch as Record<string, unknown>)[k] = entry.value;
          }
          if (Object.keys(patch).length > 0) {
            options.onPatchSelfLog(date, patch);
          }
        }
        backlogTimer = setTimeout(() => {
          backlogTimer = null;
          flushOfflineBacklog();
        }, 400);
      }
    } catch {
      /* ignore corrupted local backup */
    }
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', flushOfflineBacklog);
  }

  const dispose = () => {
    disposed = true;
    if (backlogTimer != null) {
      clearTimeout(backlogTimer);
      backlogTimer = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', flushOfflineBacklog);
    }
    reset();
  };

  return { enqueue, overlayPending, isIdle, reset, dispose };
}
