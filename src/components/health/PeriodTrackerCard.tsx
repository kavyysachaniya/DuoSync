import React, { useMemo, useState } from 'react';
import { Calendar, Droplet, SlidersHorizontal } from 'lucide-react';
import {
  DEFAULT_CYCLE_SETTINGS,
  addDaysUtc,
  classifyCycleCalendarDay,
  computeCycleSummary,
  diffDays,
  type CycleBundle,
  type CycleFlow,
  type CycleSettingsData,
} from '../../../shared/cycle';
import { CircularProgressRing } from '../CircularProgressRing';
import { CycleCalendarSheet } from './CycleCalendarSheet';
import { CycleDailySheet } from './CycleDailySheet';
import { CycleSettingsSheet } from './CycleSettingsSheet';

interface PeriodTrackerCardProps {
  cycle: CycleBundle | null;
  readOnly?: boolean;
  selectedDate: string;
  todayDate: string;
  onSelectDate: (date: string) => void;
  onStartPeriod: (startDate: string) => Promise<unknown>;
  onEndPeriod: (id: string, endDate: string) => Promise<unknown>;
  onUpdatePeriod: (id: string, input: { startDate?: string; endDate?: string | null }) => Promise<unknown>;
  onDeletePeriod: (id: string) => Promise<unknown>;
  onSaveCycleDaily: (
    date: string,
    updates: { flow?: CycleFlow; symptoms?: string[]; note?: string }
  ) => Promise<unknown>;
  onUpdateCycleSettings: (updates: Partial<CycleSettingsData>) => Promise<unknown>;
  onConnectGoogleCalendar: () => Promise<unknown>;
  onSyncGoogleCalendar: () => Promise<unknown>;
  onDisconnectGoogleCalendar: () => Promise<unknown>;
}

const FLOW_LABELS: Record<CycleFlow, string> = {
  none: 'None',
  spotting: 'Spotting',
  light: 'Light',
  medium: 'Medium',
  heavy: 'Heavy',
};

const SYMPTOM_LABELS: Record<string, string> = {
  cramps: 'Cramps',
  fatigue: 'Fatigue',
  bloating: 'Bloating',
  headache: 'Headache',
  mood_swings: 'Mood swings',
  tender: 'Tenderness',
  cravings: 'Cravings',
  acne: 'Breakouts',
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
  selectedDate,
  todayDate,
  onSelectDate,
  onStartPeriod,
  onEndPeriod,
  onUpdatePeriod,
  onDeletePeriod,
  onSaveCycleDaily,
  onUpdateCycleSettings,
  onConnectGoogleCalendar,
  onSyncGoogleCalendar,
  onDisconnectGoogleCalendar,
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

  const [calendarOpen, setCalendarOpen] = useState(false);
  const [dailyOpen, setDailyOpen] = useState(false);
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
    dailySummaryParts.push(currentSymptoms.map((s) => SYMPTOM_LABELS[s] ?? s).join(', '));
  }

  return (
    <section
      aria-label="Cycle & Period Tracker"
      className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 flex flex-col gap-3 shadow-2xl"
    >
      {/* Header Row matching Weight / Sleep / Hydration */}
      <div className="flex items-center justify-between gap-2 pb-1">
        <div className="flex items-center gap-1.5 text-xs text-accent-400 font-semibold min-w-0">
          <Droplet className="w-3.5 h-3.5 shrink-0" />
          <span>Cycle</span>
          <span className="text-zinc-600 font-normal">·</span>
          <span className="text-zinc-200 font-medium truncate">{summary.phaseLabel}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {cycle && (
            <button
              type="button"
              onClick={() => setCalendarOpen(true)}
              aria-label="Open cycle calendar"
              className="hit-44 h-8 px-2.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] font-medium text-zinc-300 hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Calendar className="w-3 h-3 text-accent-400" />
              <span>Calendar</span>
            </button>
          )}
          {!readOnly && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Cycle Settings"
              className="hit-44 w-8 h-8 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Main 2-Column Bento Row matching Body Weight / Sleep / Hydration */}
      <div className="flex items-center gap-3 w-full">
        {/* LEFT 50%: Circular Progress Ring */}
        <div className="w-1/2 shrink-0 flex items-center justify-center">
          <CircularProgressRing
            percentage={ringPercentage}
            size={106}
            strokeWidth={8.5}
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
        </div>

        {/* RIGHT 50%: Status Box + 2 Clean Action Buttons */}
        <div className="w-1/2 flex-1 min-w-0 flex flex-col gap-2">
          <div className="w-full rounded-xl bg-black border border-white/10 px-3 py-2 space-y-0.5">
            <p className="text-sm font-bold text-white leading-tight truncate">{headline}</p>
            <p className="text-[11px] font-mono tabular-nums text-zinc-400 truncate">
              {summary.nextPeriodStart
                ? `Next ${shortDate(summary.nextPeriodStart)}`
                : 'Tap Start to log'}
            </p>
          </div>

          {!readOnly ? (
            <div className="grid grid-cols-2 gap-1.5 w-full">
              <button
                type="button"
                onClick={() => setDailyOpen(true)}
                className="h-11 min-h-[44px] rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-semibold text-zinc-200 flex items-center justify-center px-2 transition-colors active:scale-95 cursor-pointer truncate"
              >
                {hasDailyDetails
                  ? `Log (${currentSymptoms.length + (currentFlow !== 'none' ? 1 : 0)})`
                  : 'Symptoms'}
              </button>
              <button
                type="button"
                disabled={periodBusy || Boolean(activePeriod && !isOngoingActive)}
                onClick={() => void togglePeriod()}
                className={`h-11 min-h-[44px] rounded-xl text-xs font-bold flex items-center justify-center px-2 transition-all active:scale-95 cursor-pointer disabled:opacity-45 truncate ${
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
            <div className="w-full rounded-xl bg-black/60 border border-white/[0.06] px-3 py-2">
              <p className="text-[11px] text-zinc-400 leading-snug line-clamp-2">
                {summary.partnerHint}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Whisper-quiet Cycle Timeline Strip */}
      <div className="space-y-1.5 pt-0.5">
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

      {/* Concise Logged-Today Summary Strip (shown only when data exists for selectedDate) */}
      {hasDailyDetails && (
        <button
          type="button"
          disabled={readOnly}
          onClick={() => !readOnly && setDailyOpen(true)}
          className={`w-full text-left rounded-xl bg-black/70 border border-white/[0.06] px-3 py-2 flex items-center justify-between gap-2 ${
            readOnly ? 'cursor-default' : 'hover:border-white/15 cursor-pointer'
          }`}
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
        <CycleCalendarSheet
          open={calendarOpen}
          onClose={() => setCalendarOpen(false)}
          readOnly={readOnly}
          selectedDate={selectedDate}
          todayDate={todayDate}
          onSelectDate={onSelectDate}
          periods={periods}
          summary={summary}
          onStartPeriod={onStartPeriod}
          onEndPeriod={onEndPeriod}
          onUpdatePeriod={onUpdatePeriod}
          onDeletePeriod={onDeletePeriod}
        />
      )}

      {!readOnly && (
        <>
          <CycleDailySheet
            open={dailyOpen}
            onClose={() => setDailyOpen(false)}
            selectedDate={selectedDate}
            flow={currentFlow}
            symptoms={currentSymptoms}
            note={dayLog?.note ?? ''}
            onSaveDaily={onSaveCycleDaily}
          />
          <CycleSettingsSheet
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            settings={settings}
            summary={summary}
            googleCalendar={cycle?.googleCalendar}
            onSave={onUpdateCycleSettings}
            onConnectGoogleCalendar={onConnectGoogleCalendar}
            onSyncGoogleCalendar={onSyncGoogleCalendar}
            onDisconnectGoogleCalendar={onDisconnectGoogleCalendar}
          />
        </>
      )}
    </section>
  );
};
