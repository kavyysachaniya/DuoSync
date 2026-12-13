import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Calendar, Droplet, Plus, SlidersHorizontal, Undo2 } from 'lucide-react';
import {
  DEFAULT_CYCLE_SETTINGS,
  computeCycleSummary,
  diffDays,
  type CycleBundle,
  type CycleFlow,
  type CycleSettingsData,
} from '../../../shared/cycle';
import { CircularProgressRing } from '../CircularProgressRing';
import { CycleFullScreenModal, type CycleStudioTab } from './CycleFullScreenModal';
import { CycleSettingsSheet } from './CycleSettingsSheet';

interface PeriodTrackerCardProps {
  cycle: CycleBundle | null;
  readOnly?: boolean;
  ringProps?: { size: number; strokeWidth: number };
  selectedDate: string;
  todayDate: string;
  onSelectDate: (date: string) => void;
  onStartPeriod: (startDate: string, endDate?: string | null) => Promise<unknown>;
  onEndPeriod: (id: string, endDate: string) => Promise<unknown>;
  onUpdatePeriod: (id: string, input: { startDate?: string; endDate?: string | null }) => Promise<unknown>;
  onDeletePeriod: (id: string) => Promise<unknown>;
  onSaveCycleDaily: (
    date: string,
    updates: { flow?: CycleFlow; symptoms?: string[]; note?: string }
  ) => Promise<unknown>;
  onUpdateCycleSettings: (updates: Partial<CycleSettingsData>) => Promise<unknown>;
}

type LastPeriodAction =
  | { type: 'start'; id: string }
  | { type: 'end'; id: string; prevEndDate: string | null }
  | null;

function shortDate(ymdStr: string | null): string {
  if (!ymdStr) return '—';
  const [y, m, d] = ymdStr.split('-').map(Number);
  if (!y || !m || !d) return ymdStr;
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function countdownHeadline(
  daysUntil: number | null,
  hasPeriods: boolean,
  isPeriod: boolean,
  periodDay: number | null
): string {
  if (!hasPeriods) return 'Not started';
  if (isPeriod && periodDay !== null) return `Period · Day ${periodDay}`;
  if (daysUntil === null) return 'Tracking';
  if (daysUntil === 0) return 'Due today';
  if (daysUntil === 1) return 'Tomorrow';
  if (daysUntil > 1) return `In ${daysUntil} days`;
  const late = Math.abs(daysUntil);
  return `${late}d late`;
}

export const PeriodTrackerCard: React.FC<PeriodTrackerCardProps> = ({
  cycle,
  readOnly = false,
  ringProps,
  selectedDate,
  todayDate,
  onSelectDate,
  onStartPeriod,
  onEndPeriod,
  onUpdatePeriod,
  onDeletePeriod,
  onSaveCycleDaily,
  onUpdateCycleSettings,
}) => {
  const settings = cycle?.settings ?? DEFAULT_CYCLE_SETTINGS;
  const periods = cycle?.periods ?? [];
  const logs = cycle?.logs ?? [];

  const summary = useMemo(
    () => computeCycleSummary(periods, settings, selectedDate),
    [periods, settings, selectedDate]
  );

  const dayLog = useMemo(
    () => logs.find((l) => l.date === selectedDate) ?? null,
    [logs, selectedDate]
  );

  const [studioTab, setStudioTab] = useState<CycleStudioTab | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [periodBusy, setPeriodBusy] = useState(false);
  const [lastAction, setLastAction] = useState<LastPeriodAction>(null);
  const [confirmUndoId, setConfirmUndoId] = useState<string | null>(null);

  useEffect(() => {
    setConfirmUndoId(null);
  }, [selectedDate]);

  const activePeriod = summary.activePeriod;
  const isOngoingActive = Boolean(
    activePeriod && activePeriod.endDate === null && selectedDate >= activePeriod.startDate
  );
  const periodDay =
    activePeriod && selectedDate >= activePeriod.startDate
      ? diffDays(activePeriod.startDate, selectedDate) + 1
      : null;

  const effectiveCycleLength = summary.averages.effectiveCycleLength || 28;
  const ringPercentage = useMemo(() => {
    if (summary.cycleDay === null) return 0;
    return Math.min(100, Math.max(5, Math.round((summary.cycleDay / effectiveCycleLength) * 100)));
  }, [summary.cycleDay, effectiveCycleLength]);

  const currentFlow: CycleFlow = dayLog?.flow ?? 'none';
  const currentSymptoms = dayLog?.symptoms ?? [];
  const hasDailyDetails = currentFlow !== 'none' || currentSymptoms.length > 0 || Boolean(dayLog?.note);

  const togglePeriod = async () => {
    if (readOnly || periodBusy) return;
    setPeriodBusy(true);
    setConfirmUndoId(null);
    try {
      if (isOngoingActive && activePeriod) {
        const prevEndDate = activePeriod.endDate;
        await onEndPeriod(activePeriod.id, selectedDate);
        setLastAction({ type: 'end', id: activePeriod.id, prevEndDate });
      } else if (!activePeriod) {
        const created = (await onStartPeriod(selectedDate)) as { id?: string } | null | undefined;
        if (created?.id) {
          setLastAction({ type: 'start', id: created.id });
        }
      }
    } finally {
      setPeriodBusy(false);
    }
  };

  const handleUndoPeriod = async () => {
    if (readOnly || periodBusy || !activePeriod) return;

    // 1-tap instant undo for just-performed actions, ongoing active period, or end-date match
    const canInstantUndo =
      (lastAction && lastAction.id === activePeriod.id) ||
      isOngoingActive ||
      activePeriod.endDate === selectedDate;

    if (!canInstantUndo && confirmUndoId !== activePeriod.id) {
      setConfirmUndoId(activePeriod.id);
      return;
    }

    setPeriodBusy(true);
    try {
      if (lastAction?.id === activePeriod.id && lastAction.type === 'end') {
        await onUpdatePeriod(activePeriod.id, { endDate: lastAction.prevEndDate });
      } else if (!isOngoingActive && activePeriod.endDate === selectedDate) {
        await onUpdatePeriod(activePeriod.id, { endDate: null });
      } else {
        await onDeletePeriod(activePeriod.id);
      }
      setLastAction(null);
      setConfirmUndoId(null);
    } finally {
      setPeriodBusy(false);
    }
  };

  const headline = countdownHeadline(
    summary.daysUntilNextPeriod,
    periods.length > 0,
    summary.phase === 'period',
    periodDay
  );

  const cardRing = ringProps ?? { size: 106, strokeWidth: 8.5 };

  const statusSubtitle = summary.nextPeriodStart
    ? `Next ${shortDate(summary.nextPeriodStart)}`
    : summary.fertileWindowStart
      ? `Fertile ${shortDate(summary.fertileWindowStart)}`
      : 'Tap to track cycle';

  const isConfirmingUndo = Boolean(activePeriod && confirmUndoId === activePeriod.id);

  return (
    <section
      id="card-cycle"
      aria-label="Cycle & Period Tracker"
      className="h-[calc((100dvh-9.75rem-env(safe-area-inset-bottom,0px)-0.625rem)/2)] sm:h-[calc((100dvh-7.5rem-0.75rem)/2)] rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 [@media(max-height:740px)]:p-3 [@media(max-height:600px)]:!p-2.5 flex flex-col overflow-y-auto no-scrollbar shadow-2xl"
    >
      {/* Header Row matching Body Weight / Daily Steps / Sleep / Hydration */}
      <div className="shrink-0 flex items-center justify-between gap-2 pb-1.5">
        <div className="flex items-center gap-1.5 text-xs text-rose-400 font-semibold min-w-0 truncate">
          <Droplet className="w-3.5 h-3.5 shrink-0" />
          <span>Cycle</span>
          <span className="text-zinc-600 font-normal">·</span>
          <span className="text-zinc-200 font-medium truncate">{summary.phaseLabel}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[11px] font-mono tabular-nums text-zinc-400">
            {effectiveCycleLength}d cycle
          </span>
          {!readOnly && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Cycle Settings"
              className="hit-44 w-7 h-7 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Main 2-Column Bento Row matching Body Weight / Steps / Sleep / Hydration */}
      <div className="shrink-0 flex items-center gap-3 w-full py-2 [@media(max-height:740px)]:py-0.5">
        {/* LEFT 50%: Tappable Circular Progress Ring -> Maximizes smoothly into Cycle */}
        <button
          type="button"
          onClick={() => cycle && setStudioTab('cycle')}
          aria-label="Open full-screen cycle wheel"
          className="w-1/2 shrink-0 flex items-center justify-center cursor-pointer transition-transform active:scale-95"
        >
          <CircularProgressRing
            percentage={ringPercentage}
            {...cardRing}
            color="#fb7185"
          >
            <span className="text-xl font-bold font-mono tabular-nums text-white leading-none">
              {summary.cycleDay !== null ? summary.cycleDay : '—'}
            </span>
            <span className="text-[10px] font-mono text-zinc-400 leading-none mt-1">
              {periodDay !== null ? `period d${periodDay}` : 'cycle day'}
            </span>
            <span className="text-[10px] font-mono text-rose-400 leading-none mt-0.5 font-bold">
              {effectiveCycleLength}d avg
            </span>
          </CircularProgressRing>
        </button>

        {/* RIGHT 50%: Status Box + Action Buttons (Symptoms / Start / End / Undo) */}
        <div className="w-1/2 flex-1 min-w-0 flex flex-col gap-2 [@media(max-height:600px)]:gap-1">
          <button
            type="button"
            onClick={() => cycle && setStudioTab('cycle')}
            className="w-full min-h-[48px] text-left rounded-xl bg-black border border-white/10 hover:border-white/20 px-3 py-1.5 flex flex-col justify-center transition-colors cursor-pointer"
          >
            <p className="text-sm font-bold text-white leading-tight truncate">{headline}</p>
            <p className="text-[11px] font-mono tabular-nums text-zinc-400 truncate mt-0.5">
              {statusSubtitle}
            </p>
          </button>

          {!readOnly ? (
            isOngoingActive && activePeriod ? (
              <div className="grid grid-cols-3 gap-1.5 w-full">
                <button
                  type="button"
                  onClick={() => setStudioTab('track')}
                  className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-[11px] font-semibold text-zinc-200 flex items-center justify-center px-1.5 transition-colors active:scale-95 cursor-pointer truncate"
                >
                  {hasDailyDetails
                    ? `Log (${currentSymptoms.length + (currentFlow !== 'none' ? 1 : 0)})`
                    : 'Symptoms'}
                </button>
                <button
                  type="button"
                  disabled={periodBusy}
                  onClick={() => void handleUndoPeriod()}
                  aria-label="Undo period log"
                  title="Undo started period"
                  className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-[11px] font-semibold text-zinc-300 hover:text-white flex items-center justify-center gap-1 px-1.5 transition-colors active:scale-95 cursor-pointer disabled:opacity-45 truncate"
                >
                  <Undo2 className="w-3 h-3 shrink-0" />
                  <span>Undo</span>
                </button>
                <button
                  type="button"
                  disabled={periodBusy}
                  onClick={() => void togglePeriod()}
                  className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-white hover:bg-zinc-200 text-xs font-bold text-zinc-950 flex items-center justify-center px-1.5 transition-all active:scale-95 cursor-pointer disabled:opacity-45 truncate"
                >
                  {periodBusy ? '…' : 'End'}
                </button>
              </div>
            ) : activePeriod ? (
              <div className="grid grid-cols-2 gap-1.5 w-full">
                <button
                  type="button"
                  onClick={() => setStudioTab('track')}
                  className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-semibold text-zinc-200 flex items-center justify-center px-2 transition-colors active:scale-95 cursor-pointer truncate"
                >
                  {hasDailyDetails
                    ? `Log (${currentSymptoms.length + (currentFlow !== 'none' ? 1 : 0)})`
                    : 'Symptoms'}
                </button>
                <button
                  type="button"
                  disabled={periodBusy}
                  onClick={() => void handleUndoPeriod()}
                  className={`h-11 sm:h-12 min-h-[44px] rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 px-2 transition-all active:scale-95 cursor-pointer disabled:opacity-45 truncate ${
                    isConfirmingUndo
                      ? 'bg-rose-600 hover:bg-rose-500 text-white'
                      : 'bg-zinc-900 hover:bg-zinc-800 border border-rose-400/35 text-rose-300'
                  }`}
                >
                  <Undo2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {periodBusy
                      ? '…'
                      : isConfirmingUndo
                        ? 'Confirm?'
                        : activePeriod.endDate === selectedDate
                          ? 'Undo End'
                          : 'Undo'}
                  </span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5 w-full">
                <button
                  type="button"
                  onClick={() => setStudioTab('track')}
                  className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-semibold text-zinc-200 flex items-center justify-center px-2 transition-colors active:scale-95 cursor-pointer truncate"
                >
                  {hasDailyDetails
                    ? `Log (${currentSymptoms.length + (currentFlow !== 'none' ? 1 : 0)})`
                    : 'Symptoms'}
                </button>
                <button
                  type="button"
                  disabled={periodBusy}
                  onClick={() => void togglePeriod()}
                  className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-rose-400 hover:bg-rose-300 text-zinc-950 shadow-md shadow-rose-400/20 text-xs font-bold flex items-center justify-center px-2 transition-all active:scale-95 cursor-pointer disabled:opacity-45 truncate"
                >
                  {periodBusy ? '…' : 'Start'}
                </button>
              </div>
            )
          ) : (
            <div className="w-full min-h-[48px] rounded-xl bg-black/60 border border-white/[0.06] px-3 py-2 flex items-center">
              <p className="text-[11px] text-zinc-400 leading-snug line-clamp-2">
                {summary.partnerHint}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Quick-Maximize Launcher Bar: [ Cycle | Calendar | Track | Analysis ] */}
      {cycle && (
        <div
          className={`mt-auto pt-2 border-t border-white/[0.06] shrink-0 grid ${
            readOnly ? 'grid-cols-3' : 'grid-cols-4'
          } gap-1.5`}
        >
          <button
            type="button"
            onClick={() => setStudioTab('cycle')}
            className="h-11 rounded-xl bg-black/75 hover:bg-white/[0.07] border border-white/[0.08] flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 text-[10px] sm:text-[11px] font-medium text-zinc-300 hover:text-white active:scale-95 transition-all cursor-pointer"
          >
            <Droplet className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            <span>Cycle</span>
          </button>

          <button
            type="button"
            onClick={() => setStudioTab('calendar')}
            className="h-11 rounded-xl bg-black/75 hover:bg-white/[0.07] border border-white/[0.08] flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 text-[10px] sm:text-[11px] font-medium text-zinc-300 hover:text-white active:scale-95 transition-all cursor-pointer"
          >
            <Calendar className="w-3.5 h-3.5 text-teal-300 shrink-0" />
            <span>Calendar</span>
          </button>

          {!readOnly && (
            <button
              type="button"
              onClick={() => setStudioTab('track')}
              className="h-11 rounded-xl bg-black/75 hover:bg-white/[0.07] border border-white/[0.08] flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 text-[10px] sm:text-[11px] font-medium text-zinc-300 hover:text-white active:scale-95 transition-all cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-rose-300 shrink-0" />
              <span>Track</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setStudioTab('analysis')}
            className="h-11 rounded-xl bg-black/75 hover:bg-white/[0.07] border border-white/[0.08] flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 text-[10px] sm:text-[11px] font-medium text-zinc-300 hover:text-white active:scale-95 transition-all cursor-pointer"
          >
            <BarChart3 className="w-3.5 h-3.5 text-purple-300 shrink-0" />
            <span>Analysis</span>
          </button>
        </div>
      )}

      {cycle && (
        <CycleFullScreenModal
          open={studioTab !== null}
          initialTab={studioTab ?? 'cycle'}
          onClose={() => setStudioTab(null)}
          cycle={cycle}
          readOnly={readOnly}
          selectedDate={selectedDate}
          todayDate={todayDate}
          onSelectDate={onSelectDate}
          onStartPeriod={onStartPeriod}
          onEndPeriod={onEndPeriod}
          onUpdatePeriod={onUpdatePeriod}
          onDeletePeriod={onDeletePeriod}
          onSaveCycleDaily={onSaveCycleDaily}
          onUpdateCycleSettings={onUpdateCycleSettings}
        />
      )}

      {!readOnly && (
        <CycleSettingsSheet
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          settings={settings}
          summary={summary}
          onSave={onUpdateCycleSettings}
        />
      )}
    </section>
  );
};
