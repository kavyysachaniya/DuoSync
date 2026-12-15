import React, { useEffect, useMemo, useState } from 'react';
import { Bell, Check, Moon, Star, Sun } from 'lucide-react';
import { motion } from 'motion/react';
import type { CareProduct, CareRoutineSchedule, CareRoutineSlot, CareSegment, ProfileSlot } from '../../types';
import { spring } from '../../design/motion';
import { deviceSubscribed, enablePush, PROBLEM_HELP } from '../../services/push';
import { TimePicker } from '../forms/TimePicker';
import { Button, Sheet, useToast } from '../ui';

interface CareChecklistSheetProps {
  open: boolean;
  onClose: () => void;
  userId: string;
  profileName: string;
  profileSlot: ProfileSlot;
  readOnly?: boolean;
  todayDate: string;
  products: CareProduct[];
  schedules: CareRoutineSchedule[];
  completionsMap: Record<string, { completed: boolean }>;
  onToggleCompletion: (productId: string, date: string, completed: boolean, slot?: CareRoutineSlot) => Promise<void>;
  onSaveSchedule: (input: {
    slot: CareRoutineSlot;
    enabled?: boolean;
    remindEnabled?: boolean;
    timeHhmm?: string;
    daysOfWeek?: number[];
    selectedProductIds?: string[];
    highlightedProductId?: string | null;
  }) => Promise<unknown>;
}

const WEEKDAY_CHIPS = [
  { day: 0, label: 'S', full: 'Sun' },
  { day: 1, label: 'M', full: 'Mon' },
  { day: 2, label: 'T', full: 'Tue' },
  { day: 3, label: 'W', full: 'Wed' },
  { day: 4, label: 'T', full: 'Thu' },
  { day: 5, label: 'F', full: 'Fri' },
  { day: 6, label: 'S', full: 'Sat' },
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
  };
}

export const CareChecklistSheet: React.FC<CareChecklistSheetProps> = ({
  open,
  onClose,
  userId,
  profileName,
  profileSlot,
  readOnly = false,
  todayDate,
  products,
  schedules,
  completionsMap,
  onToggleCompletion,
  onSaveSchedule,
}) => {
  const toast = useToast();
  const [slot, setSlot] = useState<CareRoutineSlot>('night');
  const [draft, setDraft] = useState<CareRoutineSchedule>(() => fallbackSchedule('night'));
  const [saving, setSaving] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(true);
  const [enablingPush, setEnablingPush] = useState(false);

  const serverSchedule = useMemo(
    () => schedules.find((s) => s.slot === slot) ?? fallbackSchedule(slot),
    [schedules, slot]
  );

  useEffect(() => {
    if (!open) return;
    setDraft(serverSchedule);
    if (!readOnly) {
      void deviceSubscribed(userId).then(setPushSubscribed).catch(() => setPushSubscribed(true));
    }
  }, [open, serverSchedule, readOnly, userId]);

  const activeProducts = useMemo(
    () => products.filter((p) => !p.archivedAt && (p.profileSlot === profileSlot || p.profileSlot === 'shared')),
    [products, profileSlot]
  );

  const isDone = (productId: string) =>
    Boolean(completionsMap[`${profileSlot}_${productId}_${todayDate}_${slot}`]?.completed);

  const totalProductsDone = activeProducts.filter((p) => isDone(p.id)).length;
  const highlightedProduct = activeProducts.find((p) => p.id === draft.highlightedProductId) ?? null;

  const isDirty = useMemo(() => {
    return (
      draft.remindEnabled !== serverSchedule.remindEnabled ||
      draft.timeHhmm !== serverSchedule.timeHhmm ||
      JSON.stringify([...draft.daysOfWeek].sort()) !== JSON.stringify([...serverSchedule.daysOfWeek].sort()) ||
      JSON.stringify([...draft.selectedProductIds].sort()) !==
        JSON.stringify([...serverSchedule.selectedProductIds].sort()) ||
      draft.highlightedProductId !== serverSchedule.highlightedProductId
    );
  }, [draft, serverSchedule]);

  const toggleDay = (day: number) => {
    if (readOnly) return;
    setDraft((d) => {
      const has = d.daysOfWeek.includes(day);
      const nextDays = has ? d.daysOfWeek.filter((x) => x !== day) : [...d.daysOfWeek, day].sort((a, b) => a - b);
      return { ...d, daysOfWeek: nextDays };
    });
  };

  const toggleProductNotify = (productId: string) => {
    if (readOnly) return;
    setDraft((d) => {
      const exists = d.selectedProductIds.includes(productId);
      const nextIds = exists ? d.selectedProductIds.filter((id) => id !== productId) : [...d.selectedProductIds, productId];
      const nextHighlight = exists && d.highlightedProductId === productId ? null : d.highlightedProductId;
      return { ...d, selectedProductIds: nextIds, highlightedProductId: nextHighlight };
    });
  };

  const toggleHighlight = (productId: string) => {
    if (readOnly) return;
    setDraft((d) => {
      const nextHighlight = d.highlightedProductId === productId ? null : productId;
      const nextIds =
        nextHighlight && !d.selectedProductIds.includes(productId)
          ? [...d.selectedProductIds, productId]
          : d.selectedProductIds;
      return { ...d, highlightedProductId: nextHighlight, selectedProductIds: nextIds };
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

  const handleSave = async () => {
    if (readOnly || saving) return;
    setSaving(true);
    try {
      await onSaveSchedule({
        slot,
        enabled: true,
        remindEnabled: draft.remindEnabled,
        timeHhmm: draft.timeHhmm,
        daysOfWeek: draft.daysOfWeek,
        selectedProductIds: draft.selectedProductIds,
        highlightedProductId: draft.highlightedProductId,
      });
      toast(`${slot === 'night' ? 'Night' : 'Day'} routine reminder saved`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save routine schedule.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      dismissible={!saving}
      size="lg"
      eyebrow="Daily Care Checklist"
      title={`${profileName}’s Day & Night Routine`}
      description={`${totalProductsDone}/${activeProducts.length} checked for ${slot === 'night' ? 'tonight' : 'today'}. Tick products for alerts and star one highlight.`}
      footer={
        !readOnly && isDirty ? (
          <Button block loading={saving} onClick={() => void handleSave()}>
            Save {slot === 'night' ? 'Night' : 'Day'} Reminder
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {/* Day | Night Switcher */}
        <div className="relative grid grid-cols-2 items-center p-1 rounded-full bg-black border border-white/10">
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

        {/* Overall Routine Reminder Schedule */}
        <div className="rounded-2xl border border-white/[0.08] bg-black/80 p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white">
                {slot === 'night' ? 'Night Reminder' : 'Day Reminder'}
              </p>
              <p className="text-[11px] text-zinc-400">
                {highlightedProduct
                  ? `Highlight: ${highlightedProduct.name}`
                  : draft.selectedProductIds.length > 0
                    ? `${draft.selectedProductIds.length} products ticked for notification`
                    : 'Notifies at your chosen time on selected days'}
              </p>
            </div>
            {!readOnly && (
              <button
                type="button"
                role="switch"
                aria-checked={draft.remindEnabled}
                aria-label={`Toggle ${slot} routine reminder`}
                onClick={() => setDraft((d) => ({ ...d, remindEnabled: !d.remindEnabled }))}
                className={`hit-44 h-[31px] w-[51px] shrink-0 rounded-full p-0.5 transition-colors cursor-pointer ${
                  draft.remindEnabled ? 'bg-accent-500' : 'bg-white/15'
                }`}
              >
                <span
                  className={`block h-[27px] w-[27px] rounded-full bg-white shadow transition-transform ${
                    draft.remindEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            )}
          </div>

          {draft.remindEnabled && (
            <div className="space-y-3 pt-2 border-t border-white/[0.06]">
              {/* Per-weekday selector */}
              <div className="space-y-1.5">
                <p className="text-[11px] text-zinc-400">Days of the week</p>
                <div className="grid grid-cols-7 gap-1.5">
                  {WEEKDAY_CHIPS.map((w) => {
                    const active = draft.daysOfWeek.includes(w.day);
                    return (
                      <button
                        key={w.day}
                        type="button"
                        disabled={readOnly}
                        title={w.full}
                        onClick={() => toggleDay(w.day)}
                        className={`h-9 rounded-xl border text-xs font-semibold transition-colors cursor-pointer disabled:cursor-default ${
                          active
                            ? 'bg-accent-500/20 border-accent-400/50 text-white'
                            : 'bg-white/[0.03] border-white/[0.08] text-zinc-500 hover:text-zinc-300'
                        }`}
                      >
                        {w.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {!readOnly && (
                <TimePicker
                  label="Reminder time"
                  hint="Sent with your highlighted product & routine name."
                  value={draft.timeHhmm}
                  disabled={saving}
                  onSave={(timeHhmm) => setDraft((d) => ({ ...d, timeHhmm }))}
                />
              )}

              {!readOnly && !pushSubscribed && (
                <Button
                  size="sm"
                  variant="secondary"
                  block
                  loading={enablingPush}
                  onClick={() => void handleEnableDevicePush()}
                >
                  Allow notifications on this device
                </Button>
              )}
            </div>
          )}
        </div>

        {/* All-Category Product Stash Checklist (Skincare, Haircare, Bodycare) */}
        {activeProducts.length === 0 ? (
          <p className="py-8 text-center text-xs text-zinc-500">
            Add products to your Skincare, Haircare, or Bodycare shelf to build your checklist.
          </p>
        ) : (
          <div className="space-y-4">
            {SEGMENT_LIST.map((seg) => {
              const items = activeProducts.filter((p) => p.segment === seg.id);
              if (items.length === 0) return null;
              const segDone = items.filter((p) => isDone(p.id)).length;
              return (
                <section key={seg.id} className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-300">{seg.title}</h3>
                    <span className="text-[11px] font-mono text-zinc-500">
                      {segDone}/{items.length}
                    </span>
                  </div>
                  <div className="rounded-2xl border border-white/[0.08] bg-black/70 divide-y divide-white/[0.06] overflow-hidden">
                    {items.map((p) => {
                      const done = isDone(p.id);
                      const notifyChecked = draft.selectedProductIds.includes(p.id);
                      const highlighted = draft.highlightedProductId === p.id;
                      return (
                        <div
                          key={p.id}
                          className="flex items-center justify-between gap-2.5 px-3 py-2.5 min-h-[54px]"
                        >
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => !readOnly && void onToggleCompletion(p.id, todayDate, !done, slot)}
                            className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer disabled:cursor-default"
                          >
                            <span
                              className={`w-6 h-6 rounded-lg border flex items-center justify-center transition-colors shrink-0 ${
                                done
                                  ? 'bg-emerald-500 border-emerald-400 text-zinc-950'
                                  : 'bg-white/[0.04] border-white/20 text-transparent'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5 stroke-[3]" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span
                                className={`block text-xs font-semibold truncate ${
                                  done ? 'text-zinc-400 line-through' : 'text-white'
                                }`}
                              >
                                {p.name}
                              </span>
                              <span className="block text-[11px] text-zinc-500 truncate">
                                {[p.brand || null, p.subCategory].filter(Boolean).join(' · ')}
                              </span>
                            </span>
                          </button>

                          {!readOnly && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => toggleProductNotify(p.id)}
                                title={notifyChecked ? 'Included in reminder' : 'Notify for this product'}
                                aria-label={notifyChecked ? `Remove ${p.name} from reminder` : `Notify for ${p.name}`}
                                className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
                                  notifyChecked
                                    ? 'bg-sky-500/18 border-sky-400/50 text-sky-300'
                                    : 'bg-white/[0.03] border-white/[0.08] text-zinc-500 hover:text-zinc-200'
                                }`}
                              >
                                <Bell className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleHighlight(p.id)}
                                title={highlighted ? 'Highlighted in reminder' : 'Set as highlight product'}
                                aria-label={highlighted ? `Unstar ${p.name}` : `Highlight ${p.name} in reminder`}
                                className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
                                  highlighted
                                    ? 'bg-amber-400/20 border-amber-400/60 text-amber-300'
                                    : 'bg-white/[0.03] border-white/[0.08] text-zinc-500 hover:text-amber-200'
                                }`}
                              >
                                <Star className={`w-3.5 h-3.5 ${highlighted ? 'fill-amber-300' : ''}`} />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </Sheet>
  );
};
