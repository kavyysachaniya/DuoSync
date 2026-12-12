import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Droplet, Settings2, Sparkles } from 'lucide-react';
import {
  CYCLE_FLOWS,
  CYCLE_SYMPTOMS,
  DEFAULT_CYCLE_SETTINGS,
  computeCycleSummary,
  diffDays,
  type CycleBundle,
  type CycleFlow,
  type CycleSettingsData,
} from '../../../shared/cycle';
import { CircularProgressRing } from '../CircularProgressRing';
import { CycleCalendarSheet } from './CycleCalendarSheet';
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
  tender: 'Tender',
  cravings: 'Cravings',
  acne: 'Acne',
};

function formatCountdown(daysUntil: number | null, hasPeriods: boolean, isPeriod: boolean, periodDay: number | null): string {
  if (!hasPeriods) return 'Log your first period to start predictions';
  if (isPeriod && periodDay !== null) return `Period · Day ${periodDay}`;
  if (daysUntil === null) return 'Tracking cycle';
  if (daysUntil === 0) return 'Period due today';
  if (daysUntil === 1) return 'Period expected tomorrow';
  if (daysUntil > 1) return `Period expected in ${daysUntil} days`;
  const late = Math.abs(daysUntil);
  return `${late} ${late === 1 ? 'day' : 'days'} past predicted start`;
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [periodBusy, setPeriodBusy] = useState(false);
  const [noteInput, setNoteInput] = useState(dayLog?.note ?? '');
  const [savingNote, setSavingNote] = useState(false);

  useEffect(() => {
    setNoteInput(dayLog?.note ?? '');
  }, [selectedDate, dayLog?.note]);

  const activePeriod = summary.activePeriod;
  const isOngoingActive = Boolean(activePeriod && activePeriod.endDate === null && selectedDate >= activePeriod.startDate);
  const periodDay =
    activePeriod && selectedDate >= activePeriod.startDate
      ? diffDays(activePeriod.startDate, selectedDate) + 1
      : null;

  const ringPercentage = useMemo(() => {
    if (summary.cycleDay === null) return 0;
    const total = summary.averages.effectiveCycleLength || 28;
    return Math.min(100, Math.max(4, Math.round((summary.cycleDay / total) * 100)));
  }, [summary.cycleDay, summary.averages.effectiveCycleLength]);

  const currentFlow: CycleFlow = dayLog?.flow ?? 'none';
  const currentSymptoms = dayLog?.symptoms ?? [];

  const togglePeriodBtn = async () => {
    if (readOnly || periodBusy) return;
    setPeriodBusy(true);
    try {
      if (isOngoingActive && activePeriod) {
        await onEndPeriod(activePeriod.id, selectedDate);
      } else {
        await onStartPeriod(selectedDate);
      }
    } finally {
      setPeriodBusy(false);
    }
  };

  const toggleSymptom = (symptom: string) => {
    if (readOnly) return;
    const exists = currentSymptoms.includes(symptom);
    const next = exists
      ? currentSymptoms.filter((s) => s !== symptom)
      : [...currentSymptoms, symptom];
    void onSaveCycleDaily(selectedDate, { symptoms: next });
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || savingNote) return;
    setSavingNote(true);
    try {
      await onSaveCycleDaily(selectedDate, { note: noteInput.slice(0, 500) });
    } finally {
      setSavingNote(false);
    }
  };

  const countdown = formatCountdown(
    summary.daysUntilNextPeriod,
    periods.length > 0,
    summary.phase === 'period',
    periodDay
  );

  return (
    <section
      aria-label="Cycle & Period Tracker"
      className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 sm:p-5 space-y-4 shadow-2xl"
    >
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#f4a0c1]">
          <Droplet className="w-3.5 h-3.5 shrink-0" />
          <span>Cycle &amp; Period Tracker</span>
          <span className="px-2 py-0.5 rounded-full bg-[#f4a0c1]/15 border border-[#f4a0c1]/30 text-[10px] font-medium text-[#f4a0c1]">
            {summary.phaseLabel}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {cycle && (
            <button
              type="button"
              onClick={() => setCalendarOpen(true)}
              className="min-h-[44px] px-3 rounded-xl bg-white/[0.05] hover:bg-white/10 border border-white/10 text-xs font-medium text-zinc-200 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Calendar className="w-3.5 h-3.5 text-[#f4a0c1]" />
              <span>Calendar</span>
            </button>
          )}
          {!readOnly && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Cycle Settings"
              className="min-w-[44px] min-h-[44px] px-2.5 rounded-xl bg-white/[0.05] hover:bg-white/10 border border-white/10 text-xs font-medium text-zinc-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <Settings2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Glance row */}
      <div className="flex items-center gap-4">
        <CircularProgressRing
          percentage={ringPercentage}
          size={88}
          strokeWidth={7}
          color="#f4a0c1"
        >
          <span className="text-base font-bold font-mono tabular-nums text-white leading-none">
            {periodDay !== null ? `Day ${periodDay}` : summary.cycleDay !== null ? `Day ${summary.cycleDay}` : '—'}
          </span>
          <span className="text-[10px] font-mono text-[#f4a0c1] leading-none mt-1">
            {periodDay !== null ? 'period' : summary.cycleDay !== null ? 'of cycle' : 'start'}
          </span>
        </CircularProgressRing>

        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="text-sm font-semibold text-white leading-snug">{countdown}</p>
          <p className="text-xs text-zinc-400 leading-relaxed">
            {readOnly ? summary.partnerHint : summary.supportiveHint}
          </p>
          {summary.nextPeriodStart && (
            <p className="text-[11px] font-mono text-zinc-500">
              Next predicted: <span className="text-zinc-300">{summary.nextPeriodStart}</span>
              {summary.ovulationDate ? ` · Ovulation ~${summary.ovulationDate}` : ''}
            </p>
          )}
        </div>
      </div>

      {/* Editable controls (Her only) */}
      {!readOnly ? (
        <div className="space-y-3 border-t border-white/[0.06] pt-3">
          {/* Period start/end CTA + Flow pills */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={periodBusy || Boolean(activePeriod && !isOngoingActive)}
              onClick={() => void togglePeriodBtn()}
              className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold transition-all active:scale-95 cursor-pointer disabled:opacity-50 ${
                isOngoingActive
                  ? 'bg-white text-zinc-950 hover:bg-zinc-200'
                  : 'bg-[#f4a0c1] hover:bg-[#f7b3ce] text-zinc-950 shadow-md shadow-[#f4a0c1]/15'
              }`}
            >
              {periodBusy
                ? 'Saving…'
                : isOngoingActive
                  ? 'End Period'
                  : activePeriod
                    ? 'Logged Period Day'
                    : 'Period Started'}
            </button>

            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Flow level">
              {CYCLE_FLOWS.map((flow) => {
                const on = currentFlow === flow;
                return (
                  <button
                    key={flow}
                    type="button"
                    aria-pressed={on}
                    onClick={() => void onSaveCycleDaily(selectedDate, { flow })}
                    className={`min-h-[44px] px-2.5 rounded-xl border text-[11px] font-medium transition-colors cursor-pointer ${
                      on
                        ? 'bg-[#f4a0c1]/20 border-[#f4a0c1]/60 text-white'
                        : 'bg-black/70 border-white/10 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {FLOW_LABELS[flow]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Symptoms */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-zinc-400">Symptoms ({selectedDate})</p>
            <div className="flex flex-wrap gap-1.5">
              {CYCLE_SYMPTOMS.map((sym) => {
                const on = currentSymptoms.includes(sym);
                return (
                  <button
                    key={sym}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleSymptom(sym)}
                    className={`min-h-[44px] px-3 rounded-full border text-xs transition-colors cursor-pointer ${
                      on
                        ? 'bg-[#f4a0c1]/20 border-[#f4a0c1]/60 text-[#f4a0c1] font-medium'
                        : 'bg-black/60 border-white/10 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {SYMPTOM_LABELS[sym] ?? sym}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Daily cycle note */}
          <form onSubmit={handleSaveNote} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
            <div className="flex items-center gap-1.5 text-xs text-zinc-400 shrink-0">
              <Sparkles className="w-3.5 h-3.5 text-[#f4a0c1]" />
              <span>Cycle Note:</span>
            </div>
            <input
              type="text"
              maxLength={500}
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="Energy, pain level, or notes for today..."
              className="flex-1 min-h-[44px] bg-black border border-white/10 rounded-xl px-3.5 text-base sm:text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-[#f4a0c1]/60"
            />
            <button
              type="submit"
              disabled={savingNote}
              className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition-colors shrink-0 active:scale-95"
            >
              {savingNote ? 'Saving…' : 'Save Note'}
            </button>
          </form>
        </div>
      ) : (
        /* Partner Read-Only Context Badges */
        (currentFlow !== 'none' || currentSymptoms.length > 0 || Boolean(dayLog?.note)) && (
          <div className="space-y-2 border-t border-white/[0.06] pt-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {currentFlow !== 'none' && (
                <span className="px-2.5 py-1 rounded-full bg-[#f4a0c1]/15 border border-[#f4a0c1]/35 text-[11px] font-medium text-[#f4a0c1]">
                  Flow: {FLOW_LABELS[currentFlow]}
                </span>
              )}
              {currentSymptoms.map((sym) => (
                <span
                  key={sym}
                  className="px-2.5 py-1 rounded-full bg-white/[0.05] border border-white/10 text-[11px] text-zinc-300"
                >
                  {SYMPTOM_LABELS[sym] ?? sym}
                </span>
              ))}
            </div>
            {dayLog?.note && (
              <p className="text-xs text-zinc-400 leading-relaxed">{dayLog.note}</p>
            )}
          </div>
        )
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
