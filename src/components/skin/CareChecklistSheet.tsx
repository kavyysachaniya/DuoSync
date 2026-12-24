import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Bell, Check, ChevronDown, Clock, Moon, RotateCcw, Settings2, Star, Sun } from 'lucide-react';
import { AnimatePresence, animate, motion, useMotionValue } from 'motion/react';
import {
  CARE_WEEKDAY_NAMES,
  addDaysToYmd,
  getDefaultProductIdsForDay,
  resolveCareDayPlan,
  resolveChecklistWithSnoozes,
  type CareRoutineSnoozeDoc,
} from '../../../shared/careRoutines';
import { api } from '../../services/apiClient';
import { SwipeableRoutineRow } from './SwipeableRoutineRow';
import type {
  CareProduct,
  CareRoutineDayPlan,
  CareRoutineSchedule,
  CareRoutineSlot,
  CareSegment,
  ProfileSlot,
} from '../../types';
import { useBackLayer } from '../../design/backStack';
import { useReduced, useScrollLock } from '../../design/hooks';
import { spring } from '../../design/motion';
import { deviceSubscribed, enablePush, PROBLEM_HELP } from '../../services/push';
import { TimePicker } from '../forms/TimePicker';
import { BellToggle, Button, IconMorph, SquishSwitch, useToast } from '../ui';

interface CareChecklistSheetProps {
  open: boolean;
  onClose: () => void;
  userId: string;
  profileName: string;
  profileSlot: ProfileSlot;
  readOnly?: boolean;
  todayDate: string;
  defaultSlot?: CareRoutineSlot;
  products: CareProduct[];
  schedules: CareRoutineSchedule[];
  completionsMap: Record<string, { completed: boolean }>;
  onToggleCompletion: (productId: string, date: string, completed: boolean, slot?: CareRoutineSlot) => Promise<boolean | void>;
  onSaveSchedule: (input: {
    slot: CareRoutineSlot;
    enabled?: boolean;
    remindEnabled?: boolean;
    timeHhmm?: string;
    daysOfWeek?: number[];
    selectedProductIds?: string[];
    highlightedProductId?: string | null;
    dayPlans?: Record<string, CareRoutineDayPlan>;
  }) => Promise<unknown>;
}

const WEEKDAY_CHIPS = [
  { day: 0, label: 'S', short: 'Sun', full: 'Sunday' },
  { day: 1, label: 'M', short: 'Mon', full: 'Monday' },
  { day: 2, label: 'T', short: 'Tue', full: 'Tuesday' },
  { day: 3, label: 'W', short: 'Wed', full: 'Wednesday' },
  { day: 4, label: 'T', short: 'Thu', full: 'Thursday' },
  { day: 5, label: 'F', short: 'Fri', full: 'Friday' },
  { day: 6, label: 'S', short: 'Sat', full: 'Saturday' },
];

const SEGMENT_LIST: { id: CareSegment; title: string }[] = [
  { id: 'skincare', title: 'Skincare' },
  { id: 'haircare', title: 'Haircare' },
  { id: 'bodycare', title: 'Bodycare' },
];

function fallbackSchedule(slot: CareRoutineSlot): CareRoutineSchedule {
  return {
    slot,
    enabled: true,
    remindEnabled: false,
    timeHhmm: slot === 'day' ? '08:30' : '21:30',
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    selectedProductIds: [],
    highlightedProductId: null,
    dayPlans: {},
  };
}

function smartDefaultSlot(): CareRoutineSlot {
  const hour = new Date().getHours();
  return hour >= 17 || hour < 5 ? 'night' : 'day';
}

function formatFrequencyTag(p: CareProduct): string {
  const isWeekly = p.scheduleType === 'weekly' || (p.routineTime === 'weekly' && p.scheduleType !== 'daily');
  if (isWeekly) {
    if (p.scheduledDays.length === 0) return 'Weekly';
    const shorts = p.scheduledDays.map((d) => {
      const idx = CARE_WEEKDAY_NAMES.indexOf(d as (typeof CARE_WEEKDAY_NAMES)[number]);
      return idx >= 0 ? WEEKDAY_CHIPS[idx].short : d.charAt(0).toUpperCase() + d.slice(1, 3);
    });
    return shorts.join(' · ');
  }
  if (p.routineTime === 'both') return 'Everyday AM & PM';
  if (p.routineTime === 'am') return 'Everyday AM';
  return 'Everyday PM';
}

export const CareChecklistSheet: React.FC<CareChecklistSheetProps> = ({
  open,
  onClose,
  userId,
  profileName,
  profileSlot,
  readOnly = false,
  todayDate,
  defaultSlot,
  products,
  schedules,
  completionsMap,
  onToggleCompletion,
  onSaveSchedule,
}) => {
  const toast = useToast();
  const reduced = useReduced();
  const todayJsDay = useMemo(() => new Date(`${todayDate}T12:00:00Z`).getUTCDay(), [todayDate]);

  const [view, setView] = useState<'checklist' | 'settings'>('checklist');
  const [slot, setSlot] = useState<CareRoutineSlot>(() => defaultSlot ?? smartDefaultSlot());
  const [settingsDay, setSettingsDay] = useState<number>(todayJsDay);
  const [showOtherShelf, setShowOtherShelf] = useState(false);
  const [showSnoozed, setShowSnoozed] = useState(true);
  const [snoozes, setSnoozes] = useState<CareRoutineSnoozeDoc[]>([]);

  const [draft, setDraft] = useState<CareRoutineSchedule>(() => fallbackSchedule('night'));
  const [saving, setSaving] = useState(false);
  const swipeX = useMotionValue(0);
  const edgeSwipeRef = useRef<{ x0: number; y0: number; active: boolean } | null>(null);

  useScrollLock(open);
  useBackLayer(open, onClose, !saving);
  useBackLayer(open && view === 'settings', () => setView('checklist'), !saving);

  useEffect(() => {
    swipeX.set(0);
    edgeSwipeRef.current = null;
  }, [open, view, swipeX]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || saving) return;
      if (view === 'settings') setView('checklist');
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving, view, onClose]);
  const [pushSubscribed, setPushSubscribed] = useState(true);
  const [enablingPush, setEnablingPush] = useState(false);

  const serverSchedule = useMemo(
    () => schedules.find((s) => s.slot === slot) ?? fallbackSchedule(slot),
    [schedules, slot]
  );

  // Reset to clean Checklist landing screen whenever opened
  useEffect(() => {
    if (!open) return;
    setView('checklist');
    setShowOtherShelf(false);
    setShowSnoozed(true);
    setSlot(defaultSlot ?? smartDefaultSlot());
    setSettingsDay(todayJsDay);
    if (!readOnly) {
      let alive = true;
      api.data
        .getCareSnoozes()
        .then((res) => {
          if (alive) setSnoozes(res.snoozes);
        })
        .catch(() => {
          /* silent fallback */
        });
      return () => {
        alive = false;
      };
    } else {
      setSnoozes([]);
    }
  }, [open, defaultSlot, todayJsDay, readOnly]);

  const activeProducts = useMemo(
    () => products.filter((p) => !p.archivedAt && (p.profileSlot === profileSlot || p.profileSlot === 'shared')),
    [products, profileSlot]
  );

  // Today's resolved checklist plan (used in Checklist view)
  const todayResolved = useMemo(
    () => resolveCareDayPlan(serverSchedule, activeProducts, todayJsDay, slot),
    [serverSchedule, activeProducts, todayJsDay, slot]
  );

  const todayProductSet = useMemo(() => new Set(todayResolved.selectedProductIds), [todayResolved]);
  const todayScheduledProducts = useMemo(
    () => activeProducts.filter((p) => todayProductSet.has(p.id)),
    [activeProducts, todayProductSet]
  );
  const otherShelfProducts = useMemo(
    () => activeProducts.filter((p) => !todayProductSet.has(p.id)),
    [activeProducts, todayProductSet]
  );

  // Settings view: resolved plan for the currently selected weekday tab (`settingsDay`)
  const settingsDayResolved = useMemo(
    () => resolveCareDayPlan(draft, activeProducts, settingsDay, slot),
    [draft, activeProducts, settingsDay, slot]
  );

  const isDone = (productId: string) =>
    Boolean(completionsMap[`${profileSlot}_${productId}_${todayDate}_${slot}`]?.completed);

  const tomorrowDate = useMemo(() => addDaysToYmd(todayDate, 1), [todayDate]);

  const checklistState = useMemo(
    () =>
      resolveChecklistWithSnoozes({
        scheduledProducts: todayScheduledProducts,
        allActiveProducts: activeProducts,
        snoozes,
        isDone,
        todayDate,
        slot,
      }),
    [todayScheduledProducts, activeProducts, snoozes, completionsMap, profileSlot, todayDate, slot]
  );

  const todayDisplayProducts = checklistState.allTodayItems;
  const snoozedIdSet = useMemo(
    () => new Set(checklistState.snoozedAwayItems.map((p) => p.id)),
    [checklistState.snoozedAwayItems]
  );
  const visibleOtherShelfProducts = useMemo(
    () => otherShelfProducts.filter((p) => !snoozedIdSet.has(p.id)),
    [otherShelfProducts, snoozedIdSet]
  );
  const todayDoneCount = checklistState.completedItems.length;
  const todayHighlight =
    todayDisplayProducts.find((p) => p.id === todayResolved.highlightedProductId) ?? null;

  const handleSnoozeToTomorrow = async (product: CareProduct) => {
    if (readOnly) return;
    const optimistic: CareRoutineSnoozeDoc = {
      productId: product.id,
      slot,
      fromDate: todayDate,
      targetDate: tomorrowDate,
    };
    const prevSnoozes = snoozes;
    setSnoozes((cur) => [
      ...cur.filter((s) => !(s.productId === product.id && s.slot === slot && s.fromDate === todayDate)),
      optimistic,
    ]);
    try {
      await api.data.setCareSnooze({
        productId: product.id,
        slot,
        fromDate: todayDate,
        targetDate: tomorrowDate,
      });
      toast(`Moved "${product.name}" to tomorrow`);
    } catch (err) {
      setSnoozes(prevSnoozes);
      toast(err instanceof Error ? err.message : 'Could not move product to tomorrow.', 'error');
    }
  };

  const handleUndoSnooze = async (product: CareProduct) => {
    if (readOnly) return;
    const prevSnoozes = snoozes;
    setSnoozes((cur) =>
      cur.filter((s) => !(s.productId === product.id && s.slot === slot && s.fromDate === todayDate))
    );
    try {
      await api.data.deleteCareSnooze({
        productId: product.id,
        slot,
        fromDate: todayDate,
      });
      toast(`Restored "${product.name}" to today`);
    } catch (err) {
      setSnoozes(prevSnoozes);
      toast(err instanceof Error ? err.message : 'Could not restore product.', 'error');
    }
  };

  const isDirty = useMemo(() => {
    return (
      draft.remindEnabled !== serverSchedule.remindEnabled ||
      draft.timeHhmm !== serverSchedule.timeHhmm ||
      draft.highlightedProductId !== serverSchedule.highlightedProductId ||
      JSON.stringify([...draft.daysOfWeek].sort()) !== JSON.stringify([...serverSchedule.daysOfWeek].sort()) ||
      JSON.stringify(draft.dayPlans ?? {}) !== JSON.stringify(serverSchedule.dayPlans ?? {})
    );
  }, [draft, serverSchedule]);

  const lastDraftInitKey = useRef<string>('');

  useEffect(() => {
    if (!open) {
      lastDraftInitKey.current = '';
      return;
    }
    const serverKey = JSON.stringify({
      slot,
      remindEnabled: serverSchedule.remindEnabled,
      timeHhmm: serverSchedule.timeHhmm,
      daysOfWeek: serverSchedule.daysOfWeek,
      highlightedProductId: serverSchedule.highlightedProductId,
      dayPlans: serverSchedule.dayPlans ?? {},
    });
    const prevKey = lastDraftInitKey.current;
    // Reset draft only on first open, slot switch, or if server schedule actually changed and user hasn't modified draft
    if (!prevKey || prevKey.split('|')[0] !== slot || (!isDirty && prevKey.slice(slot.length + 1) !== serverKey)) {
      lastDraftInitKey.current = `${slot}|${serverKey}`;
      setDraft({
        ...serverSchedule,
        dayPlans: { ...(serverSchedule.dayPlans ?? {}) },
      });
    }
    if (!readOnly) {
      void deviceSubscribed(userId).then(setPushSubscribed).catch(() => setPushSubscribed(true));
    }
  }, [open, slot, serverSchedule, readOnly, userId, isDirty]);

  const updateDayPlan = (day: number, updater: (current: CareRoutineDayPlan) => CareRoutineDayPlan) => {
    setDraft((d) => {
      const resolved = resolveCareDayPlan(d, activeProducts, day, slot);
      const nextPlan = updater({
        selectedProductIds: [...resolved.selectedProductIds],
        highlightedProductId: resolved.highlightedProductId,
      });
      return {
        ...d,
        dayPlans: {
          ...(d.dayPlans ?? {}),
          [String(day)]: nextPlan,
        },
      };
    });
  };

  const toggleProductOnSettingsDay = (productId: string) => {
    if (readOnly) return;
    updateDayPlan(settingsDay, (cur) => {
      const exists = cur.selectedProductIds.includes(productId);
      const nextIds = exists
        ? cur.selectedProductIds.filter((id) => id !== productId)
        : [...cur.selectedProductIds, productId];
      const nextHighlight = exists && cur.highlightedProductId === productId ? null : cur.highlightedProductId;
      return { selectedProductIds: nextIds, highlightedProductId: nextHighlight };
    });
  };

  const toggleHighlightOnSettingsDay = (productId: string) => {
    if (readOnly) return;
    updateDayPlan(settingsDay, (cur) => {
      const nextHighlight = cur.highlightedProductId === productId ? null : productId;
      const nextIds =
        nextHighlight && !cur.selectedProductIds.includes(productId)
          ? [...cur.selectedProductIds, productId]
          : cur.selectedProductIds;
      return { selectedProductIds: nextIds, highlightedProductId: nextHighlight };
    });
  };

  const resetSettingsDayToDefaults = () => {
    if (readOnly) return;
    setDraft((d) => {
      const nextPlans = { ...(d.dayPlans ?? {}) };
      delete nextPlans[String(settingsDay)];
      const nextGlobalHighlight =
        d.highlightedProductId && !settingsDefaultIds.has(d.highlightedProductId)
          ? null
          : d.highlightedProductId;
      return { ...d, dayPlans: nextPlans, highlightedProductId: nextGlobalHighlight };
    });
  };

  const resetAllDaysToDefaults = () => {
    if (readOnly) return;
    setDraft((d) => ({
      ...d,
      dayPlans: {},
      highlightedProductId: null,
    }));
  };

  const toggleDayActive = (day: number) => {
    if (readOnly) return;
    setDraft((d) => {
      const has = d.daysOfWeek.includes(day);
      const nextDays = has ? d.daysOfWeek.filter((x) => x !== day) : [...d.daysOfWeek, day].sort((a, b) => a - b);
      return { ...d, daysOfWeek: nextDays };
    });
  };

  const handleEnableDevicePush = async () => {
    setEnablingPush(true);
    try {
      const res = await enablePush(userId);
      if (!('reason' in res)) {
        setPushSubscribed(true);
        toast('Notifications enabled on this device');
      } else {
        toast(PROBLEM_HELP[res.reason], 'error');
      }
    } finally {
      setEnablingPush(false);
    }
  };

  const handleSaveSettings = async () => {
    if (readOnly || saving) return;
    setSaving(true);
    try {
      const todayPlanForSync = resolveCareDayPlan(draft, activeProducts, todayJsDay, slot);
      const saved = await onSaveSchedule({
        slot,
        enabled: true,
        remindEnabled: draft.remindEnabled,
        timeHhmm: draft.timeHhmm,
        daysOfWeek: draft.daysOfWeek,
        selectedProductIds: todayPlanForSync.selectedProductIds,
        highlightedProductId: todayPlanForSync.highlightedProductId,
        dayPlans: draft.dayPlans ?? {},
      });
      if (saved) toast(`${slot === 'night' ? 'Night' : 'Day'} routine settings saved`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save routine schedule.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const todayMeta = WEEKDAY_CHIPS[todayJsDay];
  const settingsMeta = WEEKDAY_CHIPS[settingsDay];
  const customDayCount = Object.keys(draft.dayPlans ?? {}).length;
  const settingsDefaultIds = useMemo(
    () => new Set(getDefaultProductIdsForDay(activeProducts, slot, settingsDay)),
    [activeProducts, slot, settingsDay]
  );

  const handleHeaderBack = () => {
    if (saving) return;
    if (view === 'settings') setView('checklist');
    else onClose();
  };

  if (typeof document === 'undefined') return null;

  const titleText = view === 'checklist' ? `${profileName}’s Routine` : 'Customize Day & Night Routines';
  const eyebrowText = view === 'checklist' ? `${todayMeta.full} Checklist` : 'Per-Day Routine Settings';
  const subtitleText =
    view === 'checklist'
      ? `${todayDoneCount}/${todayDisplayProducts.length} completed for ${todayMeta.short} ${slot === 'night' ? 'Night' : 'Day'}.`
      : 'Choose products, highlights, and reminder times for each day of the week.';

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={titleText}
          style={{ x: swipeX }}
          initial={reduced ? { opacity: 0 } : { opacity: 0, x: 28 }}
          animate={{ opacity: 1, x: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, x: 24 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          onTouchStart={(e) => {
            if (saving || reduced || e.touches.length !== 1) {
              edgeSwipeRef.current = null;
              return;
            }
            const t = e.touches[0];
            edgeSwipeRef.current = t.clientX <= 28 ? { x0: t.clientX, y0: t.clientY, active: false } : null;
          }}
          onTouchMove={(e) => {
            const g = edgeSwipeRef.current;
            if (!g || saving || e.touches.length !== 1) return;
            const dx = e.touches[0].clientX - g.x0;
            const dy = Math.abs(e.touches[0].clientY - g.y0);
            if (!g.active) {
              if (Math.abs(dx) < 10 && dy < 10) return;
              if (dx > 0 && dx > dy * 1.15) g.active = true;
              else {
                edgeSwipeRef.current = null;
                return;
              }
            }
            if (g.active) swipeX.set(Math.max(0, dx * 0.92));
          }}
          onTouchEnd={() => {
            const g = edgeSwipeRef.current;
            edgeSwipeRef.current = null;
            const dx = swipeX.get();
            if (g?.active && dx > 86 && !saving) {
              swipeX.set(0);
              if (view === 'settings') setView('checklist');
              else onClose();
            } else {
              animate(swipeX, 0, spring.swipe);
            }
          }}
          onTouchCancel={() => {
            edgeSwipeRef.current = null;
            animate(swipeX, 0, spring.swipe);
          }}
          className="fixed inset-0 z-50 bg-black text-zinc-100 flex flex-col"
        >
          {/* Sticky Top Bar */}
          <header className="shrink-0 sticky top-0 z-20 border-b border-white/[0.08] bg-black/90 backdrop-blur-xl pt-[env(safe-area-inset-top,0px)]">
            <div className="max-w-2xl mx-auto px-3 sm:px-5 h-16 flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleHeaderBack}
                  aria-label={view === 'settings' ? 'Back to checklist' : 'Close checklist'}
                  className="w-10 h-10 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-white flex items-center justify-center shrink-0 transition-colors active:scale-95 cursor-pointer disabled:opacity-45"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-accent-400 truncate">
                    {eyebrowText}
                  </span>
                  <h2 className="text-base sm:text-lg font-bold font-display text-white truncate">
                    {titleText}
                  </h2>
                  <p className="text-[11px] text-zinc-400 truncate">{subtitleText}</p>
                </div>
              </div>

              {view === 'checklist' && !readOnly && (
                <button
                  type="button"
                  onClick={() => setView('settings')}
                  aria-label="Routine reminder settings"
                  title="Customize per-day routine & reminders"
                  className="h-10 px-3 rounded-full inline-flex items-center gap-1.5 bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-xs font-semibold text-zinc-200 hover:text-white transition-colors shrink-0 cursor-pointer"
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  <span>Settings</span>
                </button>
              )}
            </div>
          </header>

          {/* Scrollable Full-Screen Body */}
          <div className="flex-1 overflow-y-auto overscroll-contain">
            <div className="max-w-2xl mx-auto px-4 sm:px-6 pt-5 pb-[calc(3.5rem+env(safe-area-inset-bottom,0px))] space-y-4">
              {/* Shared Day | Night Segmented Switcher */}
              <div className="relative grid grid-cols-2 items-center p-1 rounded-full bg-[#0A0A0F] border border-white/10">
          <motion.div
            initial={false}
            className="absolute top-1 bottom-1 rounded-full bg-white pointer-events-none"
            style={{ width: 'calc((100% - 8px) / 2)', left: '4px' }}
            animate={{ x: slot === 'day' ? '0%' : '100%' }}
            transition={spring.pill}
          />
          <button
            type="button"
            onClick={() => setSlot('day')}
            className={`relative z-10 h-10 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              slot === 'day' ? 'text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Sun className="w-3.5 h-3.5" />
            <span>Day Routine</span>
          </button>
          <button
            type="button"
            onClick={() => setSlot('night')}
            className={`relative z-10 h-10 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              slot === 'night' ? 'text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Moon className="w-3.5 h-3.5" />
            <span>Night Routine</span>
          </button>
        </div>

        {/* ── VIEW 1 (DEFAULT): CLEAN DAY/NIGHT CHECKLIST FOR TODAY ── */}
        {view === 'checklist' && (
          <>
            {/* Today's Highlight Spotlight + Quick Reminder Pill */}
            <div className="rounded-2xl border border-white/[0.08] bg-black/75 px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-zinc-400">
                  {todayMeta.full} {slot === 'night' ? 'Night' : 'Day'}
                  {serverSchedule.remindEnabled && serverSchedule.daysOfWeek.includes(todayJsDay)
                    ? ` · Reminder at ${serverSchedule.timeHhmm}`
                    : ' · Reminder off'}
                </p>
                {todayHighlight ? (
                  <p className="text-xs font-semibold text-amber-300 flex items-center gap-1.5 mt-0.5 truncate">
                    <Star className="w-3.5 h-3.5 fill-amber-300 shrink-0" />
                    <span className="truncate">Focus today: {todayHighlight.name}</span>
                  </p>
                ) : todayDisplayProducts.length > 0 ? (
                  <div className="mt-1.5 flex items-center gap-2.5 max-w-[230px]">
                    <div className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <motion.div
                        initial={false}
                        animate={{
                          width: `${Math.round((todayDoneCount / Math.max(1, todayDisplayProducts.length)) * 100)}%`,
                        }}
                        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                        className="h-full rounded-full bg-emerald-400"
                      />
                    </div>
                    <span className="text-[11px] font-mono font-semibold text-zinc-200 tabular-nums shrink-0">
                      {todayDoneCount}/{todayDisplayProducts.length} done
                    </span>
                  </div>
                ) : (
                  <p className="text-xs text-zinc-400 mt-0.5 truncate">
                    No products scheduled for {todayMeta.short} {slot === 'night' ? 'Night' : 'Day'}
                  </p>
                )}
              </div>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => setView('settings')}
                  className="text-[11px] font-semibold text-accent-300 hover:text-accent-200 shrink-0 cursor-pointer"
                >
                  Edit days
                </button>
              )}
            </div>

            {todayDisplayProducts.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.06] bg-black/50 py-8 px-4 text-center space-y-2">
                <p className="text-xs text-zinc-400">
                  {checklistState.snoozedAwayItems.length > 0
                    ? `All items for ${todayMeta.full} ${slot === 'night' ? 'Night' : 'Day'} were moved to tomorrow.`
                    : `No products are set for ${todayMeta.full} ${slot === 'night' ? 'Night' : 'Day'} yet.`}
                </p>
                {!readOnly && checklistState.snoozedAwayItems.length === 0 && (
                  <Button size="sm" variant="secondary" onClick={() => setView('settings')}>
                    Customize in Settings
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {SEGMENT_LIST.map((seg) => {
                  const segPending = checklistState.pendingItems.filter((p) => p.segment === seg.id);
                  const segCompleted = checklistState.completedItems.filter((p) => p.segment === seg.id);
                  const items = [...segPending, ...segCompleted];
                  if (items.length === 0) return null;
                  return (
                    <section key={seg.id} className="space-y-2">
                      <div className="flex items-center justify-between px-1">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-300">{seg.title}</h3>
                        <span className="text-[11px] font-mono text-zinc-500">
                          {segCompleted.length}/{items.length}
                        </span>
                      </div>
                      <div className="space-y-2">
                        <AnimatePresence mode="popLayout" initial={false}>
                          {items.map((p, idx) => {
                            const done = isDone(p.id);
                            const isHighlight = todayResolved.highlightedProductId === p.id;
                            return (
                              <SwipeableRoutineRow
                                key={p.id}
                                index={idx}
                                product={p}
                                done={done}
                                isHighlight={isHighlight}
                                fromYesterday={checklistState.fromYesterdayIds.has(p.id)}
                                frequencyTag={formatFrequencyTag(p)}
                                readOnly={readOnly}
                                onToggleComplete={() => void onToggleCompletion(p.id, todayDate, !done, slot)}
                                onRemindTomorrow={() => void handleSnoozeToTomorrow(p)}
                              />
                            );
                          })}
                        </AnimatePresence>
                      </div>
                    </section>
                  );
                })}
              </div>
            )}

            {/* Optional subtle access to unscheduled shelf items (e.g. off-day treatment) */}
            {visibleOtherShelfProducts.length > 0 && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowOtherShelf((v) => !v)}
                  className="w-full py-2 text-center text-[11px] font-medium text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
                >
                  {showOtherShelf
                    ? 'Hide off-schedule shelf products'
                    : `Show ${visibleOtherShelfProducts.length} other shelf ${visibleOtherShelfProducts.length === 1 ? 'item' : 'items'} not scheduled for ${todayMeta.short}`}
                </button>
                {showOtherShelf && (
                  <div className="mt-2 rounded-2xl border border-white/[0.06] bg-black/50 divide-y divide-white/[0.05] overflow-hidden">
                    {visibleOtherShelfProducts.map((p) => {
                      const done = isDone(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          disabled={readOnly}
                          onClick={() => !readOnly && void onToggleCompletion(p.id, todayDate, !done, slot)}
                          className="w-full flex items-center gap-3 px-3.5 py-2.5 text-left opacity-80 hover:opacity-100 transition-opacity cursor-pointer disabled:cursor-default"
                        >
                          <span
                            className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors shrink-0 ${
                              done
                                ? 'bg-emerald-500 border-emerald-400 text-zinc-950'
                                : 'bg-white/[0.04] border-white/20 text-transparent'
                            }`}
                          >
                            <Check className="w-3 h-3 stroke-[3]" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className={`text-xs font-medium truncate ${done ? 'text-zinc-500 line-through' : 'text-zinc-200'}`}>
                              {p.name}
                            </p>
                            <p className="text-[10px] text-zinc-500 truncate">{formatFrequencyTag(p)}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Remind Tomorrow items removed from main checklist and pinned cleanly at the bottom */}
            {!readOnly && checklistState.snoozedAwayItems.length > 0 && (
              <div className="rounded-2xl border border-amber-400/20 bg-amber-500/[0.04] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowSnoozed((v) => !v)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                    <Clock className="w-3.5 h-3.5" />
                    <span>Remind Tomorrow ({checklistState.snoozedAwayItems.length})</span>
                  </span>
                  <IconMorph iconKey={showSnoozed ? 'open' : 'closed'}>
                    <ChevronDown
                      className={`w-4 h-4 text-amber-300/80 transition-transform duration-200 ${showSnoozed ? 'rotate-180' : ''}`}
                    />
                  </IconMorph>
                </button>
                {showSnoozed && (
                  <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
                    {checklistState.snoozedAwayItems.map((p) => (
                      <div key={p.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-zinc-200 truncate">{p.name}</p>
                          <p className="text-[10px] text-zinc-500 truncate">
                            Tomorrow · {slot === 'night' ? 'Night' : 'Day'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleUndoSnooze(p)}
                          className="relative shrink-0 h-8 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-[11px] font-semibold text-white cursor-pointer before:absolute before:-inset-1.5"
                        >
                          Undo
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* ── VIEW 2 (TOP SETTINGS BUTTON): PER-DAY CUSTOMIZATION & REMINDERS ── */}
        {view === 'settings' && (
          <>
            {/* Reminder Toggle & Time */}
            <div className="rounded-2xl border border-white/[0.08] bg-black/80 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">
                    {slot === 'night' ? 'Night Reminder' : 'Day Reminder'}
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    Sends at your chosen time with that day’s highlighted product
                  </p>
                </div>
                <SquishSwitch
                  ariaLabel={`Toggle ${slot} routine reminder`}
                  checked={draft.remindEnabled}
                  width={52}
                  height={30}
                  radius={15}
                  onChange={(remindEnabled) => setDraft((d) => ({ ...d, remindEnabled }))}
                />
              </div>

              {draft.remindEnabled && (
                <div className="space-y-3 pt-2 border-t border-white/[0.06]">
                  <TimePicker
                    label="Reminder time"
                    hint="Every selected weekday below sends that day’s specific routine."
                    value={draft.timeHhmm}
                    disabled={saving}
                    onSave={(timeHhmm) => setDraft((d) => ({ ...d, timeHhmm }))}
                  />

                  {!pushSubscribed && (
                    <div className="pt-0.5">
                      <BellToggle
                        block
                        size="sm"
                        radius={8}
                        pressed={pushSubscribed}
                        disabled={enablingPush}
                        offLabel="Allow notifications"
                        onLabel="Notifications active"
                        color="#f4f4f5"
                        background="#12121A"
                        onColor="#09090b"
                        onBackground="var(--color-accent-500, #f4a0c1)"
                        badge={false}
                        onChange={() => void handleEnableDevicePush()}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Per-Day Editor Selector */}
            <div className="rounded-2xl border border-white/[0.08] bg-black/80 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-white">Customize per day of the week</p>
                {(settingsDayResolved.isCustom || customDayCount > 0) && (
                  <div className="flex items-center gap-2.5 shrink-0">
                    {settingsDayResolved.isCustom && (
                      <button
                        type="button"
                        onClick={resetSettingsDayToDefaults}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-zinc-400 hover:text-white transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Reset {settingsMeta.short}
                      </button>
                    )}
                    {customDayCount > (settingsDayResolved.isCustom ? 1 : 0) && (
                      <button
                        type="button"
                        onClick={resetAllDaysToDefaults}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent-300 hover:text-white transition-colors cursor-pointer"
                      >
                        Reset all
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-7 gap-1.5">
                {WEEKDAY_CHIPS.map((w) => {
                  const selected = settingsDay === w.day;
                  const reminderOnForDay = draft.daysOfWeek.includes(w.day);
                  const hasCustomPlan = Boolean(draft.dayPlans?.[String(w.day)]);
                  return (
                    <button
                      key={w.day}
                      type="button"
                      title={w.full}
                      onClick={() => setSettingsDay(w.day)}
                      className={`relative h-10 rounded-xl border text-xs font-semibold flex flex-col items-center justify-center transition-colors cursor-pointer ${
                        selected
                          ? 'bg-white text-zinc-950 border-white font-bold shadow'
                          : reminderOnForDay
                            ? 'bg-accent-500/12 border-accent-400/35 text-zinc-200 hover:text-white'
                            : 'bg-white/[0.03] border-white/[0.08] text-zinc-500 hover:text-zinc-300'
                      }`}
                    >
                      <span>{w.label}</span>
                      {hasCustomPlan && (
                        <span
                          aria-hidden="true"
                          className={`mt-0.5 w-1 h-1 rounded-full ${selected ? 'bg-zinc-950' : 'bg-amber-300'}`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-zinc-200">
                    {settingsMeta.full} {slot === 'night' ? 'Night' : 'Day'}
                  </p>
                  <p className="text-[11px] text-zinc-500 truncate">
                    {settingsDayResolved.isCustom
                      ? 'Custom selection & highlight saved for this day'
                      : 'Default: everyday + items scheduled on this day'}
                  </p>
                </div>
                {draft.remindEnabled && (
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-300">
                      <Bell className="w-3.5 h-3.5 text-accent-300" />
                      <span>Remind</span>
                    </span>
                    <SquishSwitch
                      ariaLabel={`Notify on ${settingsMeta.full}`}
                      checked={draft.daysOfWeek.includes(settingsDay)}
                      width={46}
                      height={26}
                      radius={13}
                      onChange={() => toggleDayActive(settingsDay)}
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Product Picker for Selected Weekday (`settingsDay`) */}
            {activeProducts.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-500">
                Add products to your Skincare, Haircare, or Bodycare shelf first.
              </p>
            ) : (
              <div className="space-y-4">
                {SEGMENT_LIST.map((seg) => {
                  const items = activeProducts.filter((p) => p.segment === seg.id);
                  if (items.length === 0) return null;
                  return (
                    <section key={seg.id} className="space-y-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400 px-1">
                        {seg.title}
                      </h3>
                      <div className="rounded-2xl border border-white/[0.08] bg-black/70 divide-y divide-white/[0.06] overflow-hidden">
                        {items.map((p) => {
                          const included = settingsDayResolved.selectedProductIds.includes(p.id);
                          const highlighted = settingsDayResolved.highlightedProductId === p.id;
                          const isDefaultForDay = settingsDefaultIds.has(p.id);
                          return (
                            <div
                              key={p.id}
                              className="flex items-center justify-between gap-2.5 px-3 py-2.5 min-h-[54px]"
                            >
                              <button
                                type="button"
                                onClick={() => toggleProductOnSettingsDay(p.id)}
                                className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                              >
                                <span
                                  className={`w-6 h-6 rounded-lg border flex items-center justify-center transition-colors shrink-0 ${
                                    included
                                      ? 'bg-sky-500 border-sky-400 text-zinc-950'
                                      : 'bg-white/[0.04] border-white/20 text-transparent'
                                  }`}
                                >
                                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block text-xs font-semibold text-white truncate">{p.name}</span>
                                  <span className="block text-[11px] text-zinc-500 truncate">
                                    {formatFrequencyTag(p)}
                                    {isDefaultForDay ? ` · Default ${settingsMeta.short}` : ''}
                                  </span>
                                </span>
                              </button>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => toggleProductOnSettingsDay(p.id)}
                                  title={included ? `Included on ${settingsMeta.short}` : `Add to ${settingsMeta.short}`}
                                  aria-label={included ? `Remove ${p.name} from ${settingsMeta.full}` : `Include ${p.name} on ${settingsMeta.full}`}
                                  className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
                                    included
                                      ? 'bg-sky-500/18 border-sky-400/50 text-sky-300'
                                      : 'bg-white/[0.03] border-white/[0.08] text-zinc-500 hover:text-zinc-200'
                                  }`}
                                >
                                  <Bell className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleHighlightOnSettingsDay(p.id)}
                                  title={highlighted ? `Highlighted on ${settingsMeta.short}` : `Set as highlight for ${settingsMeta.short}`}
                                  aria-label={highlighted ? `Unstar ${p.name}` : `Highlight ${p.name} on ${settingsMeta.full}`}
                                  className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
                                    highlighted
                                      ? 'bg-amber-400/20 border-amber-400/60 text-amber-300'
                                      : 'bg-white/[0.03] border-white/[0.08] text-zinc-500 hover:text-amber-200'
                                  }`}
                                >
                                  <Star className={`w-3.5 h-3.5 ${highlighted ? 'fill-amber-300' : ''}`} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
          </>
        )}
            </div>
          </div>

          {view === 'settings' && !readOnly && isDirty && (
            <footer className="shrink-0 border-t border-white/[0.08] bg-black/95 backdrop-blur-xl px-4 sm:px-6 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]">
              <div className="max-w-2xl mx-auto">
                <Button block loading={saving} onClick={() => void handleSaveSettings()}>
                  Save {slot === 'night' ? 'Night' : 'Day'} Settings
                </Button>
              </div>
            </footer>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
