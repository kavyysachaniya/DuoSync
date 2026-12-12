import React, { useMemo, useState } from 'react';
import { Calendar, Droplet, Maximize2, SlidersHorizontal } from 'lucide-react';
import {
  DEFAULT_CYCLE_SETTINGS,
  addDaysUtc,
  classifyCycleCalendarDay,
  computeCycleSummary,
  diffDays,
  formatCycleTag,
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

const FLOW_LABELS: Record<CycleFlow, string> = {
  none: 'None',
  spotting: 'Spotting',
  light: 'Light',
  medium: 'Medium',
  heavy: 'Heavy',
};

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

  // Build compact day-by-day strip across the current cycle length
  const cycleStrip = useMemo(() => {
    const start = summary.currentCycleStart;
    return Array.from({ length: effectiveCycleLength }, (_, i) => {
      const day = i + 1;
      if (!start) return { day, kind: null as ReturnType<typeof classifyCycleCalendarDay>, isCurrent: false };
      const dStr = addDaysUtc(start, i);
      return {
        day,
        kind: classifyCycleCalendarDay(dStr, periods, summary),
        isCurrent: summary.cycleDay === day,
      };
    });
  }, [summary, effectiveCycleLength, periods]);

  const togglePeriod = async () => {
    if (readOnly || periodBusy) return;
    setPeriodBusy(true);
    try {
      if (isOngoingActive && activePeriod) {
        await onEndPeriod(activePeriod.id, selectedDate);
      } else if (!activePeriod) {
        await onStartPeriod(selectedDate);
      }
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

  const dailySummaryParts: string[] = [];
  if (currentFlow !== 'none') dailySummaryParts.push(`Flow: ${FLOW_LABELS[currentFlow]}`);
  if (currentSymptoms.length > 0) {
    dailySummaryParts.push(currentSymptoms.map(formatCycleTag).join(', '));
  }

  const cardRing = ringProps ?? { size: 106, strokeWidth: 8.5 };

  return (
    <section
      id="card-cycle"
      aria-label="Cycle & Period Tracker"
      className="h-[calc((100dvh-9.75rem-env(safe-area-inset-bottom,0px)-0.625rem)/2)] sm:h-[calc((100dvh-7.5rem-0.75rem)/2)] rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 [@media(max-height:740px)]:p-3 [@media(max-height:600px)]:!p-2.5 flex flex-col overflow-y-auto no-scrollbar shadow-2xl"
    >
      {/* Header Row matching Weight / Sleep / Hydration */}
      <div className="shrink-0 flex items-center justify-between gap-2 pb-1.5">
        <button
          type="button"
          onClick={() => cycle && setStudioTab('cycle')}
          className="flex items-center gap-1.5 text-xs text-accent-400 font-semibold min-w-0 cursor-pointer text-left"
        >
          <Droplet className="w-3.5 h-3.5 shrink-0" />
          <span>Cycle</span>
          <span className="text-zinc-600 font-normal">·</span>
          <span className="text-zinc-200 font-medium truncate">{summary.phaseLabel}</span>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          {cycle && (
            <button
              type="button"
              onClick={() => setStudioTab('cycle')}
              aria-label="Open full cycle tracker"
              className="hit-44 h-7 px-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] font-medium text-zinc-200 hover:text-white flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Maximize2 className="w-3 h-3 text-accent-400" />
              <span>Full View</span>
            </button>
          )}
          {cycle && (
            <button
              type="button"
              onClick={() => setStudioTab('calendar')}
              aria-label="Open cycle calendar"
              className="hit-44 h-7 px-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] font-medium text-zinc-300 hover:text-white flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Calendar className="w-3 h-3 text-accent-400" />
              <span className="hidden sm:inline">Calendar</span>
            </button>
          )}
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
        {/* LEFT 50%: Tappable Circular Progress Ring -> Opens Full-Screen Cycle Studio */}
        <button
          type="button"
          onClick={() => cycle && setStudioTab('cycle')}
          aria-label="Open full-screen cycle wheel"
          className="w-1/2 shrink-0 flex items-center justify-center cursor-pointer transition-transform active:scale-95"
        >
          <CircularProgressRing
            percentage={ringPercentage}
            {...cardRing}
            color="#f4a0c1"
          >
            <span className="text-xl font-bold font-mono tabular-nums text-white leading-none">
              {summary.cycleDay !== null ? summary.cycleDay : '—'}
            </span>
            <span className="text-[10px] font-mono text-zinc-400 leading-none mt-1">
              {periodDay !== null ? `period d${periodDay}` : 'cycle day'}
            </span>
            <span className="text-[10px] font-mono text-accent-400 leading-none mt-0.5 font-bold">
              {effectiveCycleLength}d avg
            </span>
          </CircularProgressRing>
        </button>

        {/* RIGHT 50%: Status Box + 2 Clean Action Buttons matching other 4 cards */}
        <div className="w-1/2 flex-1 min-w-0 flex flex-col gap-2 [@media(max-height:600px)]:gap-1">
          <button
            type="button"
            onClick={() => cycle && setStudioTab('cycle')}
            className="w-full min-h-[48px] text-left rounded-xl bg-black border border-white/10 hover:border-white/20 px-3 py-1.5 flex flex-col justify-center transition-colors cursor-pointer"
          >
            <p className="text-sm font-bold text-white leading-tight truncate">{headline}</p>
            <p className="text-[11px] font-mono tabular-nums text-zinc-400 truncate mt-0.5">
              {summary.nextPeriodStart
                ? `Next ${shortDate(summary.nextPeriodStart)}`
                : 'Tap to track cycle'}
            </p>
          </button>

          {!readOnly ? (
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
                disabled={periodBusy || Boolean(activePeriod && !isOngoingActive)}
                onClick={() => void togglePeriod()}
                className={`h-11 sm:h-12 min-h-[44px] rounded-xl text-xs font-bold flex items-center justify-center px-2 transition-all active:scale-95 cursor-pointer disabled:opacity-45 truncate ${
                  isOngoingActive
                    ? 'bg-white hover:bg-zinc-200 text-zinc-950'
                    : 'bg-accent-500 hover:bg-accent-600 text-zinc-950 shadow-md shadow-accent-500/20'
                }`}
              >
                {periodBusy
                  ? '…'
                  : isOngoingActive
                    ? 'End'
                    : activePeriod
                      ? 'Logged'
                      : 'Start'}
              </button>
            </div>
          ) : (
            <div className="w-full min-h-[48px] rounded-xl bg-black/60 border border-white/[0.06] px-3 py-2 flex items-center">
              <p className="text-[11px] text-zinc-400 leading-snug line-clamp-2">
                {summary.partnerHint}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Cycle Timeline Strip aligned like 7-Day History */}
      <div className="mt-auto pt-1 space-y-1.5 shrink-0">
        <div className="flex items-center gap-[2px] h-3" aria-hidden="true">
          {cycleStrip.map((slot) => {
            let barClass = 'bg-white/[0.08] h-1.5';
            if (slot.kind === 'logged_period' || slot.kind === 'predicted_period') {
              barClass = 'bg-[#f4a0c1]/75 h-2';
            } else if (slot.kind === 'ovulation') {
              barClass = 'bg-purple-300 h-2.5';
            } else if (slot.kind === 'fertile') {
              barClass = 'bg-purple-300/40 h-2';
            }
            if (slot.isCurrent) {
              barClass = 'bg-white h-3 shadow-[0_0_6px_rgba(255,255,255,0.6)]';
            }
            return (
              <div
                key={slot.day}
                className={`flex-1 rounded-full transition-all ${barClass}`}
              />
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
          <span className="truncate">
            {!readOnly ? summary.supportiveHint : summary.ovulationDate ? `Ovulation ~${shortDate(summary.ovulationDate)}` : 'Read-only partner view'}
          </span>
          {summary.fertileWindowStart && summary.fertileWindowEnd && !readOnly && (
            <span className="font-mono text-[10px] text-zinc-500 shrink-0">
              Fertile {shortDate(summary.fertileWindowStart)}–{shortDate(summary.fertileWindowEnd)}
            </span>
          )}
        </div>
      </div>

      {/* Concise Logged-Today Summary Strip (shown only when data exists for selectedDate and owner) */}
      {!readOnly && hasDailyDetails && (
        <button
          type="button"
          onClick={() => setStudioTab('track')}
          className="w-full text-left rounded-xl bg-black/70 border border-white/[0.06] hover:border-white/15 px-3 py-2 flex items-center justify-between gap-2 cursor-pointer"
        >
          <span className="text-[11px] text-zinc-300 truncate">
            {dailySummaryParts.join(' · ') || dayLog?.note}
          </span>
          {dayLog?.note && dailySummaryParts.length > 0 && (
            <span className="text-[11px] text-zinc-500 truncate max-w-[40%]">{dayLog.note}</span>
          )}
        </button>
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
