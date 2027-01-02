import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, ProductInput, UnitEdit, UnitInput } from '../services/apiClient';
import { createHealthSyncQueue, type HealthLogUpdates } from './healthSyncQueue';
import { DEFAULT_CYCLE_SETTINGS } from '../../shared/cycle';
import {
  CareProduct,
  CareRoutineSchedule,
  CareRoutineSlot,
  CycleBundle,
  CycleFlow,
  CyclePeriodData,
  CycleSettingsData,
  Gender,
  HealthLogDoc,
  Me,
  MeProfile,
  OutfitDoc,
  PartnerProfileView,
  ProfileSlot,
  RoutineCompletionDoc,
  SyncCycleData,
  SyncSnapshot,
  WardrobeItemDoc,
  completionKey,
  dashboardLabel,
} from '../types';

const POLL_MS = 45_000;
const IDLE_PAUSE_MS = 2 * 60 * 1000;

function toView(slot: ProfileSlot, p: MeProfile): PartnerProfileView {
  return {
    slot,
    userId: p.userId,
    name: p.displayName || (slot === 'self' ? 'You' : 'Partner'),
    gender: p.gender as Gender | null,
    role: dashboardLabel(p.gender),
    weightUnit: p.weightUnit,
    targetWeight: p.targetWeight,
    startWeight: p.startWeight,
    stepsGoal: p.stepsGoal,
    sleepGoalMinutes: p.sleepGoalMinutes,
    waterGoalMl: p.waterGoalMl,
    fitnessApp: 'manual',
  };
}

/**
 * Server-synchronised workspace state for the signed-in account.
 *  - The server decides who "self" and "partner" are (from workspace membership); nothing here guesses.
 *  - The snapshot is replaced wholesale by the server's answer, keyed by a monotonic version, so a partner's change
 *    can never be skipped and one account's data can never be written into another account's state.
 *  - Mutations are optimistic where it is safe, then reconciled by re-reading the server.
 */
export function useWorkspace(me: Me | null, onMeChange: (me: Me) => void, onError: (msg: string) => void) {
  const [snapshot, setSnapshot] = useState<SyncSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const versionRef = useRef(0);
  const inFlightRef = useRef(false);
  const queuedRef = useRef(false);
  const userId = me?.user.id ?? null;
  const userIdRef = useRef<string | null>(null);
  userIdRef.current = userId;
  const healthQueueRef = useRef<ReturnType<typeof createHealthSyncQueue> | null>(null);

  // Drop everything the moment the account changes or signs out: no private data outlives its owner's session.
  useEffect(() => {
    healthQueueRef.current?.dispose();
    healthQueueRef.current = null;
    setSnapshot(null);
    setLoadError(null);
    versionRef.current = 0;
    inFlightRef.current = false;
    queuedRef.current = false;
  }, [userId]);

  const refresh = useCallback(async () => {
    if (!userIdRef.current) return;
    if (inFlightRef.current) {
      queuedRef.current = true; // another change landed mid-flight; read again right after
      return;
    }
    inFlightRef.current = true;
    const forUser = userIdRef.current;
    try {
      const snap = await api.sync.all();
      // Discard answers that belong to a previous account (e.g. sign-out + sign-in while a request was open).
      if (userIdRef.current !== forUser || snap.me.user.id !== forUser) return;
      versionRef.current = snap.version;
      const queue = healthQueueRef.current;
      const mergedHealthLogs = queue ? queue.overlayPending(snap.healthLogs, snap.me.user.id) : snap.healthLogs;
      setSnapshot(mergedHealthLogs === snap.healthLogs ? snap : { ...snap, healthLogs: mergedHealthLogs });
      setLoadError(null);
      onMeChange(snap.me);
    } catch (err) {
      if (userIdRef.current === forUser) setLoadError(err instanceof Error ? err.message : 'Could not load your data.');
    } finally {
      inFlightRef.current = false;
      if (queuedRef.current) {
        queuedRef.current = false;
        void refresh();
      }
    }
  }, [onMeChange]);

  // Initial load + adaptive heartbeat (pauses after 5m inactivity so Neon auto-suspends cleanly).
  useEffect(() => {
    if (!userId) return;
    void refresh();
    let lastActivityAt = Date.now();
    let lastWakeCheck = 0;

    const check = async () => {
      if (document.hidden) return;
      if (Date.now() - lastActivityAt > IDLE_PAUSE_MS) return;
      try {
        const { version } = await api.sync.poll();
        if (version !== versionRef.current) await refresh();
      } catch {
        /* transient network failure: try again on the next tick */
      }
    };
    const timer = window.setInterval(check, POLL_MS);

    const onActivity = () => {
      const now = Date.now();
      const wasIdle = now - lastActivityAt > IDLE_PAUSE_MS;
      lastActivityAt = now;
      if (wasIdle && document.visibilityState === 'visible' && now - lastWakeCheck >= 2_000) {
        lastWakeCheck = now;
        void check();
      }
    };

    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      lastActivityAt = now;
      if (now - lastWakeCheck < 2_000) return;
      lastWakeCheck = now;
      void check();
    };

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', onVisible);
    window.addEventListener('pointerdown', onActivity, { passive: true });
    window.addEventListener('keydown', onActivity, { passive: true });
    window.addEventListener('touchstart', onActivity, { passive: true });
    window.addEventListener('scroll', onActivity, { passive: true });
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onVisible);
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('keydown', onActivity);
      window.removeEventListener('touchstart', onActivity);
      window.removeEventListener('scroll', onActivity);
    };
  }, [userId, refresh]);

  const selfProfile = useMemo(() => (me?.profile ? toView('self', me.profile) : null), [me]);
  const partnerProfile = useMemo(() => (me?.partner ? toView('partner', me.partner) : null), [me]);

  const guard = useCallback(
    async <T,>(fn: () => Promise<T>, fallback?: string): Promise<T | undefined> => {
      try {
        return await fn();
      } catch (err) {
        onError(err instanceof ApiError || err instanceof Error ? err.message : fallback || 'Something went wrong.');
        void refresh(); // roll optimistic changes back to what the server really has
        return undefined;
      }
    },
    [onError, refresh]
  );

  const patch = useCallback((fn: (s: SyncSnapshot) => SyncSnapshot) => setSnapshot((s) => (s ? fn(s) : s)), []);

  // ── Health ───────────────────────────────────────────────────────────────
  const guardRef = useRef(guard);
  guardRef.current = guard;
  const patchRef = useRef(patch);
  patchRef.current = patch;

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    if (!userId) return;
    const queue = createHealthSyncQueue({
      storageKey: `duosync_health_pending_${userId}`,
      persist: async (date, updates) => {
        try {
          return await api.data.saveHealthLog({ date, ...updates });
        } catch (err) {
          // Only retry transient network/5xx errors; hard 4xx rejections roll back immediately.
          if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
            onErrorRef.current(err.message);
            void refreshRef.current();
            return undefined;
          }
          throw err;
        }
      },
      onError: (err) => {
        onErrorRef.current(err instanceof ApiError || err instanceof Error ? err.message : 'Could not save health update.');
        void refreshRef.current();
      },
      onPatchSelfLog: (date, updates, serverLog) => {
        patchRef.current((s) => {
          const existing = s.healthLogs.find((l) => l.profileSlot === 'self' && l.date === date);
          const base = serverLog ?? existing;
          const next: HealthLogDoc = {
            id: base?.id ?? `local-${date}`,
            ownerUserId: base?.ownerUserId ?? s.me.user.id,
            profileSlot: 'self',
            date,
            weight: base?.weight ?? 0,
            steps: base?.steps ?? 0,
            sleepMinutes: base?.sleepMinutes ?? 0,
            waterMl: base?.waterMl ?? 0,
            note: base?.note ?? '',
            ...updates,
          };
          return { ...s, healthLogs: [next, ...s.healthLogs.filter((l) => !(l.profileSlot === 'self' && l.date === date))] };
        });
      },
      onSettled: () => {
        // Server already returned the authoritative health log; skip full 15-query /sync/all reload.
      },
    });
    healthQueueRef.current = queue;
    return () => {
      queue.dispose();
      if (healthQueueRef.current === queue) healthQueueRef.current = null;
    };
  }, [userId]);

  const saveHealthLog = useCallback(
    async (date: string, updates: HealthLogUpdates) => {
      const queue = healthQueueRef.current;
      if (queue) {
        await queue.enqueue(date, updates);
        return;
      }
      await guard(() => api.data.saveHealthLog({ date, ...updates }));
    },
    [guard]
  );

  const updateGoals = useCallback(
    async (goals: { name: string; weightUnit: 'kg' | 'lbs'; targetWeight: number; startWeight: number; stepsGoal: number; sleepGoalMinutes: number; waterGoalMl: number }): Promise<boolean> => {
      const next = await guard(() =>
        api.workspace.updateGoals({
          displayName: goals.name,
          weightUnit: goals.weightUnit,
          targetWeight: goals.targetWeight,
          startWeight: goals.startWeight,
          stepsGoal: goals.stepsGoal,
          sleepGoalMinutes: goals.sleepGoalMinutes,
          waterGoalMl: goals.waterGoalMl,
        })
      );
      if (next) {
        onMeChange(next);
        return true;
      }
      return false;
    },
    [guard, onMeChange]
  );

  // ── Care products & inventory ────────────────────────────────────────────
  const upsertProduct = useCallback(
    (product: CareProduct) =>
      patch((s) => ({
        ...s,
        careProducts: s.careProducts.some((p) => p.id === product.id)
          ? s.careProducts.map((p) => (p.id === product.id ? product : p))
          : [product, ...s.careProducts],
      })),
    [patch]
  );

  const createProduct = useCallback(
    async (input: ProductInput) => {
      const product = await guard(() => api.data.createProduct(input));
      if (product) upsertProduct(product);
      return product;
    },
    [guard, upsertProduct]
  );

  const updateProduct = useCallback(
    async (id: string, input: Partial<ProductInput>) => {
      const product = await guard(() => api.data.updateProduct(id, input));
      if (product) upsertProduct(product);
      return product;
    },
    [guard, upsertProduct]
  );

  const deleteProduct = useCallback(
    async (id: string): Promise<boolean> => {
      patch((s) => ({ ...s, careProducts: s.careProducts.filter((p) => p.id !== id) }));
      return Boolean(await guard(() => api.data.deleteProduct(id).then(() => true)));
    },
    [guard, patch]
  );

  const setArchived = useCallback(
    async (id: string, archived: boolean) => {
      const product = await guard(() => (archived ? api.data.archiveProduct(id) : api.data.restoreProduct(id)));
      if (product) upsertProduct(product);
      return product;
    },
    [guard, upsertProduct]
  );

  const addUnits = useCallback(
    async (productId: string, input: UnitInput) => {
      const product = await guard(() => api.data.addUnits(productId, input));
      if (product) upsertProduct(product);
      return product;
    },
    [guard, upsertProduct]
  );

  const unitAction = useCallback(
    async (unitId: string, action: 'open' | 'finish' | 'discard', opts: { date?: string; replaceCurrent?: boolean } = {}) => {
      try {
        const res = await api.data.unitAction(unitId, action, opts);
        upsertProduct(res.product);
        return res;
      } catch (err) {
        if (err instanceof ApiError && err.code === 'current_in_use') throw err; // the UI offers "finish current & open this"
        onError(err instanceof Error ? err.message : 'Could not update that bottle.');
        void refresh();
        return undefined;
      }
    },
    [onError, refresh, upsertProduct]
  );

  const reopenUnit = useCallback(
    async (unitId: string, swap = false) => {
      try {
        const product = await api.data.reopenUnit(unitId, swap);
        upsertProduct(product);
        return product;
      } catch (err) {
        if (err instanceof ApiError && err.code === 'current_in_use') throw err; // the UI asks about the open bottle
        onError(err instanceof Error ? err.message : 'Could not undo that.');
        void refresh();
        return undefined;
      }
    },
    [onError, refresh, upsertProduct]
  );

  const editUnit = useCallback(
    async (unitId: string, edit: UnitEdit) => {
      const product = await guard(() => api.data.editUnit(unitId, edit));
      if (product) upsertProduct(product);
      return product;
    },
    [guard, upsertProduct]
  );

  const deleteUnit = useCallback(
    async (unitId: string) => {
      const product = await guard(() => api.data.deleteUnit(unitId));
      if (product) upsertProduct(product);
      return product;
    },
    [guard, upsertProduct]
  );

  const toggleRoutine = useCallback(
    async (productId: string, date: string, completed: boolean, slot: CareRoutineSlot = 'day'): Promise<boolean> => {
      patch((s) => {
        const others = s.routineCompletions.filter(
          (c) =>
            !(
              c.profileSlot === 'self' &&
              c.productId === productId &&
              c.date === date &&
              (c.slot ?? 'day') === slot
            )
        );
        const mine: RoutineCompletionDoc[] = completed
          ? [{ userId: s.me.user.id, profileSlot: 'self', productId, date, slot }]
          : [];
        return { ...s, routineCompletions: [...others, ...mine] };
      });
      return Boolean(await guard(() => api.data.toggleRoutine({ productId, date, completed, slot }).then(() => true)));
    },
    [guard, patch]
  );

  const saveCareRoutine = useCallback(
    async (input: {
      slot: CareRoutineSlot;
      enabled?: boolean;
      remindEnabled?: boolean;
      timeHhmm?: string;
      daysOfWeek?: number[];
      selectedProductIds?: string[];
      highlightedProductId?: string | null;
      dayPlans?: Record<string, { selectedProductIds: string[]; highlightedProductId: string | null }>;
    }) => {
      const saved = await guard(() => api.data.saveCareRoutine(input));
      if (saved) {
        setSnapshot((s) => {
          if (!s) return s;
          const prevSelf = s.careRoutineSchedules?.self ?? [];
          const nextSelf = prevSelf.some((x) => x.slot === saved.slot)
            ? prevSelf.map((x) => (x.slot === saved.slot ? saved : x))
            : [...prevSelf, saved];
          return {
            ...s,
            careRoutineSchedules: {
              self: nextSelf,
              partner: s.careRoutineSchedules?.partner ?? [],
            },
          };
        });
      }
      return saved;
    },
    [guard]
  );

  // ── Wardrobe ─────────────────────────────────────────────────────────────
  const saveWardrobeItem = useCallback(
    async (input: Record<string, unknown>, id?: string) => {
      const item = await guard(() => api.data.saveWardrobeItem(input, id));
      if (item) patch((s) => ({ ...s, wardrobeItems: [item, ...s.wardrobeItems.filter((i) => i.id !== item.id)] }));
      return item;
    },
    [guard, patch]
  );

  const deleteWardrobeItem = useCallback(
    async (id: string) => {
      patch((s) => ({ ...s, wardrobeItems: s.wardrobeItems.filter((i) => i.id !== id) }));
      await guard(() => api.data.deleteWardrobeItem(id));
    },
    [guard, patch]
  );

  const saveOutfit = useCallback(
    async (input: Record<string, unknown>, id?: string) => {
      const outfit = await guard(() => api.data.saveOutfit(input, id));
      if (outfit) patch((s) => ({ ...s, outfits: [outfit, ...s.outfits.filter((o) => o.id !== outfit.id)] }));
      return outfit;
    },
    [guard, patch]
  );

  const deleteOutfit = useCallback(
    async (id: string) => {
      patch((s) => ({ ...s, outfits: s.outfits.filter((o) => o.id !== id) }));
      await guard(() => api.data.deleteOutfit(id));
    },
    [guard, patch]
  );

  const reorderItems = useCallback(
    async (kind: 'care_products' | 'wardrobe_items' | 'outfits', orderedIds: string[]) => {
      const rank = new Map(orderedIds.map((id, idx) => [id, idx + 1]));
      const sortWithRank = <T extends { id: string; sortOrder?: number }>(list: T[]) => {
        const missingBase = orderedIds.length + 1;
        let nextMissing = missingBase;
        return list
          .map((entry) =>
            rank.has(entry.id)
              ? { ...entry, sortOrder: rank.get(entry.id)! }
              : { ...entry, sortOrder: (entry.sortOrder ?? 0) > orderedIds.length ? entry.sortOrder : nextMissing++ }
          )
          .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
      };

      patch((s) => {
        if (kind === 'care_products') return { ...s, careProducts: sortWithRank(s.careProducts) };
        if (kind === 'wardrobe_items') return { ...s, wardrobeItems: sortWithRank(s.wardrobeItems) };
        return { ...s, outfits: sortWithRank(s.outfits) };
      });
      await guard(() => api.data.reorder(kind, orderedIds));
    },
    [guard, patch]
  );

  // ── Period & Cycle Tracking ─────────────────────────────────────────────
  const patchSelfCycle = useCallback(
    (fn: (bundle: CycleBundle) => CycleBundle) => {
      patch((s) => {
        const prev = s.cycleData ?? { self: null, partner: null };
        const base: CycleBundle = prev.self ?? { settings: { ...DEFAULT_CYCLE_SETTINGS }, periods: [], logs: [] };
        return { ...s, cycleData: { ...prev, self: fn(base) } };
      });
    },
    [patch]
  );

  const upsertSortedPeriod = (list: CyclePeriodData[], item: CyclePeriodData) =>
    [item, ...list.filter((p) => p.id !== item.id)].sort((a, b) => b.startDate.localeCompare(a.startDate));

  const startPeriod = useCallback(
    async (startDate: string, endDate: string | null = null) => {
      const period = await guard(() => api.data.startPeriod({ startDate, endDate }));
      if (period) {
        patchSelfCycle((b) => ({ ...b, periods: upsertSortedPeriod(b.periods, period) }));
      }
      return period;
    },
    [guard, patchSelfCycle]
  );

  const updatePeriod = useCallback(
    async (id: string, input: { startDate?: string; endDate?: string | null }) => {
      const period = await guard(() => api.data.updatePeriod(id, input));
      if (period) {
        patchSelfCycle((b) => ({ ...b, periods: upsertSortedPeriod(b.periods, period) }));
      }
      return period;
    },
    [guard, patchSelfCycle]
  );

  const endPeriod = useCallback(
    (id: string, endDate: string) => updatePeriod(id, { endDate }),
    [updatePeriod]
  );

  const deletePeriod = useCallback(
    async (id: string) => {
      patchSelfCycle((b) => ({ ...b, periods: b.periods.filter((p) => p.id !== id) }));
      await guard(() => api.data.deletePeriod(id));
    },
    [guard, patchSelfCycle]
  );

  const cycleSaveSeqRef = useRef<Map<string, number>>(new Map());
  const saveCycleDaily = useCallback(
    async (date: string, updates: { flow?: CycleFlow; symptoms?: string[]; note?: string }) => {
      const seq = (cycleSaveSeqRef.current.get(date) ?? 0) + 1;
      cycleSaveSeqRef.current.set(date, seq);
      patchSelfCycle((b) => {
        const existing = b.logs.find((l) => l.date === date);
        const optimistic = {
          id: existing?.id ?? `local-${date}`,
          date,
          flow: updates.flow ?? existing?.flow ?? 'none',
          symptoms: updates.symptoms ?? existing?.symptoms ?? [],
          note: updates.note ?? existing?.note ?? '',
        };
        return { ...b, logs: [optimistic, ...b.logs.filter((l) => l.date !== date)] };
      });
      const saved = await guard(() => api.data.saveCycleDaily({ date, ...updates }));
      if (saved && cycleSaveSeqRef.current.get(date) === seq) {
        patchSelfCycle((b) => ({ ...b, logs: [saved, ...b.logs.filter((l) => l.date !== date && l.id !== saved.id)] }));
      }
      return saved;
    },
    [guard, patchSelfCycle]
  );

  const updateCycleSettings = useCallback(
    async (updates: Partial<CycleSettingsData>) => {
      const settings = await guard(() => api.data.updateCycleSettings(updates));
      if (settings) {
        patchSelfCycle((b) => ({ ...b, settings }));
      }
      return settings;
    },
    [guard, patchSelfCycle]
  );

  const setPartnerCycleAlerts = useCallback(
    async (opts: boolean | { enabled?: boolean; emailEnabled?: boolean }) => {
      const res = await guard(() => api.data.setPartnerCycleAlerts(opts));
      if (res) {
        setSnapshot((s) =>
          s?.cycleData?.partner
            ? {
                ...s,
                cycleData: {
                  ...s.cycleData,
                  partner: {
                    ...s.cycleData.partner,
                    partnerCycleAlerts: res.enabled,
                    partnerCycleEmailAlerts: res.emailEnabled,
                  },
                },
              }
            : s
        );
      }
      return res;
    },
    [guard]
  );

  const sendCycleCareCheckin = useCallback(
    async (message?: string) => guard(() => api.data.sendCycleCareCheckin(message)),
    [guard]
  );

  const cycleData: SyncCycleData = snapshot?.cycleData ?? { self: null, partner: null };

  // ── Derived, view-ready collections ──────────────────────────────────────
  const healthLogsBySlot = useMemo(() => {
    const out: Record<ProfileSlot, Record<string, HealthLogDoc>> = { self: {}, partner: {} };
    for (const l of snapshot?.healthLogs ?? []) out[l.profileSlot][l.date] = l;
    return out;
  }, [snapshot?.healthLogs]);

  const completionSet = useMemo(() => {
    const set = new Set<string>();
    for (const c of snapshot?.routineCompletions ?? []) {
      set.add(completionKey(c.profileSlot, c.productId, c.date));
      set.add(completionKey(c.profileSlot, c.productId, c.date, c.slot ?? 'day'));
    }
    return set;
  }, [snapshot?.routineCompletions]);

  return {
    snapshot,
    loadError,
    selfProfile,
    partnerProfile,
    healthLogsBySlot,
    completionSet,
    careRoutineSchedules: snapshot?.careRoutineSchedules ?? { self: [] as CareRoutineSchedule[], partner: [] as CareRoutineSchedule[] },
    products: (snapshot?.careProducts ?? []) as CareProduct[],
    wardrobeItems: (snapshot?.wardrobeItems ?? []) as WardrobeItemDoc[],
    outfits: (snapshot?.outfits ?? []) as OutfitDoc[],
    cycleData,
    refresh,
    actions: {
      saveHealthLog,
      updateGoals,
      createProduct,
      updateProduct,
      deleteProduct,
      setArchived,
      addUnits,
      unitAction,
      reopenUnit,
      editUnit,
      deleteUnit,
      toggleRoutine,
      saveCareRoutine,
      saveWardrobeItem,
      deleteWardrobeItem,
      saveOutfit,
      deleteOutfit,
      reorderItems,
      startPeriod,
      endPeriod,
      updatePeriod,
      deletePeriod,
      saveCycleDaily,
      updateCycleSettings,
      setPartnerCycleAlerts,
      sendCycleCareCheckin,
    },
  };
}

export type WorkspaceApi = ReturnType<typeof useWorkspace>;
