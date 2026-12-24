import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { BarChart3, Bell, BellOff, Calendar, Heart, Plus, SlidersHorizontal } from 'lucide-react';
import {
  DEFAULT_CYCLE_SETTINGS,
  computeCycleSummary,
  diffDays,
  formatCycleTag,
  type CycleBundle,
  type CycleFlow,
  type CycleHealthDaySample,
  type CycleSettingsData,
} from '../../../shared/cycle';
import { spring } from '../../design/motion';
import { CircularProgressRing } from '../CircularProgressRing';
import { Button, FoldSend, type FoldSendHandle, InlineError, Sheet, TextInput } from '../ui';
import { CycleFullScreenModal, type CycleStudioTab } from './CycleFullScreenModal';
import { CyclePhaseIcon } from './CyclePhaseIcon';
import { CycleSettingsSheet } from './CycleSettingsSheet';

interface PeriodTrackerCardProps {
  cycle: CycleBundle | null;
  readOnly?: boolean;
  ringProps?: { size: number; strokeWidth: number };
  selectedDate: string;
  todayDate: string;
  healthLogsByDate?: Record<string, CycleHealthDaySample>;
  waterGoalMl?: number;
  weightUnit?: 'kg' | 'lbs';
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
  onTogglePartnerAlerts?: (opts: boolean | { enabled?: boolean; emailEnabled?: boolean }) => Promise<unknown>;
  onSendCareCheckin?: (message?: string) => Promise<unknown>;
  openCycleToken?: number;
}

const FLOW_DISPLAY: Record<CycleFlow, string> = {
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
  healthLogsByDate = {},
  waterGoalMl = 2500,
  weightUnit = 'kg',
  onSelectDate,
  onStartPeriod,
  onEndPeriod,
  onUpdatePeriod,
  onDeletePeriod,
  onSaveCycleDaily,
  onUpdateCycleSettings,
  onTogglePartnerAlerts,
  onSendCareCheckin,
  openCycleToken = 0,
}) => {
  const settings = cycle?.settings ?? DEFAULT_CYCLE_SETTINGS;
  const periods = cycle?.periods ?? [];
  const logs = cycle?.logs ?? [];

  const summary = useMemo(
    () => computeCycleSummary(periods, settings, selectedDate, logs),
    [periods, settings, selectedDate, logs]
  );

  const [studioTab, setStudioTab] = useState<CycleStudioTab | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [careSheetOpen, setCareSheetOpen] = useState(false);
  const [careDraft, setCareDraft] = useState('');
  const [careError, setCareError] = useState<string | null>(null);
  const [periodBusy, setPeriodBusy] = useState(false);
  const [careBusy, setCareBusy] = useState(false);
  const [careSent, setCareSent] = useState(false);
  const [alertsBusy, setAlertsBusy] = useState(false);
  const careFoldRef = useRef<FoldSendHandle>(null);
  const lastOpenCycleTokenRef = useRef<number>(0);

  // Close transient sheets cleanly if switching between His and Her dashboards
  useEffect(() => {
    setStudioTab(null);
    setSettingsOpen(false);
    setCareSheetOpen(false);
  }, [readOnly]);

  // Open full-screen Cycle studio when requested externally (e.g. from Partner Cycle alert notification)
  useEffect(() => {
    if (!openCycleToken || openCycleToken === lastOpenCycleTokenRef.current) return;
    lastOpenCycleTokenRef.current = openCycleToken;
    setSettingsOpen(false);
    setCareSheetOpen(false);
    const id = window.requestAnimationFrame(() => setStudioTab('cycle'));
    return () => window.cancelAnimationFrame(id);
  }, [openCycleToken]);

  const dayLog = useMemo(
    () => logs.find((l) => l.date === selectedDate) ?? null,
    [logs, selectedDate]
  );

  const activePeriod = summary.activePeriod;
  // Unclosed period (endDate === null) stays trackable even past average period length until marked ended.
  const openPeriod = useMemo(
    () =>
      periods.find(
        (p) => p.endDate === null && selectedDate >= p.startDate && diffDays(p.startDate, selectedDate) < 20
      ) ?? null,
    [periods, selectedDate]
  );
  const isOngoingActive = Boolean(
    activePeriod && activePeriod.endDate === null && selectedDate >= activePeriod.startDate
  );
  const isUnendedPastAvg = Boolean(openPeriod && !activePeriod);
  const effectiveOpenPeriod = activePeriod?.endDate === null ? activePeriod : openPeriod;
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
    if (readOnly || periodBusy || selectedDate > todayDate) return;
    setPeriodBusy(true);
    try {
      if (effectiveOpenPeriod) {
        await onEndPeriod(effectiveOpenPeriod.id, selectedDate);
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

  const cardRing = ringProps ?? { size: 106, strokeWidth: 8.5 };

  const statusSubtitle =
    isUnendedPastAvg && openPeriod
      ? `Open since ${shortDate(openPeriod.startDate)} · Still going?`
      : summary.nextPeriodStart
        ? `Next ${shortDate(summary.nextPeriodStart)} · ±${summary.averages.predictionUncertaintyDays}d`
        : summary.fertileWindowStart
          ? `Fertile ${shortDate(summary.fertileWindowStart)}`
          : 'Tap to track cycle';

  // Keep the Period card progress ring consistently pinkish-red regardless of cycle phase.
  const ringStrokeHex = '#fb7185';

  const partnerAlertsEnabled = Boolean(cycle?.partnerCycleAlerts || settings.notifyPartnerOnLog);

  const openCareComposer = () => {
    setCareError(null);
    setCareDraft('');
    setCareSheetOpen(true);
  };

  const sendPersonalCare = async () => {
    const trimmed = careDraft.trim();
    if (!onSendCareCheckin || careBusy || !trimmed) {
      throw new Error('Write a note before sending.');
    }
    setCareBusy(true);
    setCareError(null);
    try {
      await onSendCareCheckin(trimmed);
      setCareDraft('');
      setCareSent(true);
      setTimeout(() => setCareSent(false), 3000);
    } catch (err) {
      setCareError(err instanceof Error ? err.message : 'Could not send care note. Try again.');
      throw err;
    } finally {
      setCareBusy(false);
    }
  };

  const handleSendPersonalCare = (e: React.FormEvent) => {
    e.preventDefault();
    careFoldRef.current?.trigger();
  };

  const handleToggleAlerts = async () => {
    if (!onTogglePartnerAlerts || alertsBusy) return;
    setAlertsBusy(true);
    try {
      await onTogglePartnerAlerts(!cycle?.partnerCycleAlerts);
    } finally {
      setAlertsBusy(false);
    }
  };

  return (
    <section
      id="card-cycle"
      aria-label="Cycle & Period Tracker"
      className="h-[calc((100dvh-9.75rem-env(safe-area-inset-bottom,0px)-0.625rem)/2)] sm:h-[calc((100dvh-7.5rem-0.75rem)/2)] rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 [@media(max-height:740px)]:p-3 [@media(max-height:600px)]:!p-2.5 flex flex-col overflow-y-auto no-scrollbar shadow-2xl"
    >
      {/* Header Row matching Body Weight / Daily Steps / Sleep / Hydration */}
      <div className="shrink-0 flex items-center justify-between gap-2 pb-1.5">
        <div className="flex items-center gap-1.5 text-xs text-rose-400 font-semibold min-w-0 truncate">
          <CyclePhaseIcon phase={summary.phase} className="w-3.5 h-3.5 shrink-0" />
          <span>Cycle</span>
          <span className="text-zinc-600 font-normal">·</span>
          <span className="text-zinc-200 font-medium truncate">{summary.phaseLabel}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[11px] font-mono tabular-nums text-zinc-400">
            {effectiveCycleLength}d cycle
          </span>
          {!readOnly ? (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Cycle Settings"
              className="hit-44 w-7 h-7 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>
          ) : (
            onTogglePartnerAlerts && (
              <button
                type="button"
                disabled={alertsBusy}
                onClick={() => void handleToggleAlerts()}
                aria-label="Toggle partner cycle alerts"
                title={partnerAlertsEnabled ? 'Cycle alerts on' : 'Turn on cycle alerts'}
                className={`hit-44 w-7 h-7 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                  cycle?.partnerCycleAlerts
                    ? 'bg-rose-400/20 border-rose-400/40 text-rose-300'
                    : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] text-zinc-400 hover:text-white'
                }`}
              >
                {cycle?.partnerCycleAlerts ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
              </button>
            )
          )}
        </div>
      </div>

      {/* Main 2-Column Bento Row matching Body Weight / Steps / Sleep / Hydration */}
      <div className="shrink-0 flex items-center gap-3 w-full py-2 [@media(max-height:740px)]:py-0.5">
        {/* LEFT 50%: Tappable Circular Progress Ring */}
        <motion.button
          type="button"
          whileTap={{ scale: 0.96 }}
          transition={spring.snappy}
          onClick={() => cycle && setStudioTab('cycle')}
          aria-label="Open full-screen cycle wheel"
          className="w-1/2 shrink-0 flex items-center justify-center cursor-pointer"
        >
          <CircularProgressRing
            percentage={ringPercentage}
            {...cardRing}
            color={ringStrokeHex}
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
        </motion.button>

        {/* RIGHT 50%: Status Box + Primary Action Row */}
        <div className="w-1/2 flex-1 min-w-0 flex flex-col gap-2 [@media(max-height:600px)]:gap-1">
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            transition={spring.snappy}
            onClick={() => cycle && setStudioTab('cycle')}
            className="w-full min-h-[48px] text-left rounded-xl bg-black border border-white/10 hover:border-white/20 px-3 py-1.5 flex flex-col justify-center transition-colors cursor-pointer"
          >
            <p className="text-sm font-bold text-white leading-tight truncate">{headline}</p>
            <p className="text-[11px] font-mono tabular-nums text-zinc-400 truncate mt-0.5">
              {statusSubtitle}
            </p>
          </motion.button>

          {!readOnly ? (
            <div className="grid grid-cols-2 gap-1.5 w-full">
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                transition={spring.snappy}
                onClick={() => setStudioTab('track')}
                className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-semibold text-zinc-200 flex items-center justify-center px-2 transition-colors cursor-pointer truncate"
              >
                {hasDailyDetails
                  ? `Log (${currentSymptoms.length + (currentFlow !== 'none' ? 1 : 0)})`
                  : 'Log day'}
              </motion.button>
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                transition={spring.snappy}
                disabled={periodBusy || selectedDate > todayDate || Boolean(activePeriod && !effectiveOpenPeriod)}
                onClick={() => void togglePeriod()}
                className={`h-11 sm:h-12 min-h-[44px] rounded-xl text-xs font-bold flex items-center justify-center px-2 transition-colors cursor-pointer disabled:opacity-45 truncate ${
                  effectiveOpenPeriod
                    ? 'bg-white hover:bg-zinc-200 text-zinc-950'
                    : 'bg-rose-400 hover:bg-rose-300 text-zinc-950 shadow-md shadow-rose-400/20'
                }`}
              >
                {periodBusy
                  ? '…'
                  : effectiveOpenPeriod
                    ? 'End'
                    : activePeriod
                      ? 'Logged'
                      : 'Start'}
              </motion.button>
            </div>
          ) : (
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              transition={spring.snappy}
              disabled={!onSendCareCheckin}
              onClick={openCareComposer}
              className={`h-11 sm:h-12 min-h-[44px] w-full rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 px-3 transition-colors cursor-pointer disabled:opacity-50 ${
                careSent
                  ? 'bg-emerald-500/20 border border-emerald-400/40 text-emerald-300'
                  : 'bg-rose-400/15 hover:bg-rose-400/25 border border-rose-400/35 text-rose-200'
              }`}
            >
              <Heart className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{careSent ? 'Care Sent' : 'Send Care'}</span>
            </motion.button>
          )}
        </div>
      </div>

      {/* Full-Width Daily Check-in & Hint Strip filling the space above [Cycle | Calendar | Track | Analysis] */}
      <button
        type="button"
        onClick={() => cycle && setStudioTab(readOnly ? 'cycle' : 'track')}
        className="w-full text-left rounded-2xl bg-black/65 hover:bg-black/85 border border-white/[0.06] px-3 py-2 flex flex-col gap-1 transition-colors cursor-pointer my-auto"
      >
        {readOnly && settings.shareSymptomsWithPartner === false ? (
          <p className="text-[11px] text-zinc-400 truncate">
            {summary.partnerHint}
          </p>
        ) : hasDailyDetails ? (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              {currentFlow !== 'none' && (
                <span className="px-2 py-0.5 rounded-full bg-rose-400/20 border border-rose-400/40 text-[10px] font-semibold text-rose-200">
                  {FLOW_DISPLAY[currentFlow]} flow
                </span>
              )}
              {currentSymptoms.slice(0, 4).map((tag) => (
                <span
                  key={tag}
                  className="px-2 py-0.5 rounded-full bg-white/[0.07] border border-white/[0.08] text-[10px] font-medium text-zinc-200"
                >
                  {formatCycleTag(tag)}
                </span>
              ))}
              {currentSymptoms.length > 4 && (
                <span className="text-[10px] font-mono text-zinc-400">
                  +{currentSymptoms.length - 4}
                </span>
              )}
            </div>
            {dayLog?.note && (
              <p className="text-[11px] text-zinc-400 italic truncate">&ldquo;{dayLog.note}&rdquo;</p>
            )}
          </>
        ) : (
          <p className="text-[11px] text-zinc-400 line-clamp-2 leading-snug">
            {readOnly ? summary.partnerHint : summary.supportiveHint}
          </p>
        )}
      </button>

      {/* Bottom Quick-Maximize Launcher Bar: [ Cycle | Calendar | Track | Analysis ] */}
      {cycle && (
        <div
          className={`mt-auto pt-2 border-t border-white/[0.06] shrink-0 grid ${
            readOnly ? 'grid-cols-3' : 'grid-cols-4'
          } gap-1.5`}
        >
          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            transition={spring.snappy}
            onClick={() => setStudioTab('cycle')}
            className="h-11 rounded-xl bg-black/75 hover:bg-white/[0.07] border border-white/[0.08] flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 text-[10px] sm:text-[11px] font-medium text-zinc-300 hover:text-white transition-colors cursor-pointer"
          >
            <svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5 shrink-0" aria-hidden="true">
              <path
                d="M14 2.8C10.8 6.4 6 10.9 6 15.2a6 6 0 0 0 12 0c0-3.7-4.4-7.3-4-12.4Z"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M9.6 15.5a2.4 2.4 0 0 0 2.4 2.3"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
            <span>Cycle</span>
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            transition={spring.snappy}
            onClick={() => setStudioTab('calendar')}
            className="h-11 rounded-xl bg-black/75 hover:bg-white/[0.07] border border-white/[0.08] flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 text-[10px] sm:text-[11px] font-medium text-zinc-300 hover:text-white transition-colors cursor-pointer"
          >
            <Calendar className="w-3.5 h-3.5 shrink-0" strokeWidth={2.1} />
            <span>Calendar</span>
          </motion.button>

          {!readOnly && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.95 }}
              transition={spring.snappy}
              onClick={() => setStudioTab('track')}
              className="h-11 rounded-xl bg-black/75 hover:bg-white/[0.07] border border-white/[0.08] flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 text-[10px] sm:text-[11px] font-medium text-zinc-300 hover:text-white transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" strokeWidth={2.3} />
              <span>Track</span>
            </motion.button>
          )}

          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            transition={spring.snappy}
            onClick={() => setStudioTab('analysis')}
            className="h-11 rounded-xl bg-black/75 hover:bg-white/[0.07] border border-white/[0.08] flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 text-[10px] sm:text-[11px] font-medium text-zinc-300 hover:text-white transition-colors cursor-pointer"
          >
            <BarChart3 className="w-3.5 h-3.5 shrink-0" strokeWidth={2.1} />
            <span>Analysis</span>
          </motion.button>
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
          healthLogsByDate={healthLogsByDate}
          waterGoalMl={waterGoalMl}
          weightUnit={weightUnit}
          onSelectDate={onSelectDate}
          onStartPeriod={onStartPeriod}
          onEndPeriod={onEndPeriod}
          onUpdatePeriod={onUpdatePeriod}
          onDeletePeriod={onDeletePeriod}
          onSaveCycleDaily={onSaveCycleDaily}
          onUpdateCycleSettings={onUpdateCycleSettings}
          onTogglePartnerAlerts={onTogglePartnerAlerts}
          onSendCareCheckin={onSendCareCheckin}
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

      {readOnly && onSendCareCheckin && (
        <Sheet
          open={careSheetOpen}
          onClose={() => {
            if (!careBusy) setCareSheetOpen(false);
          }}
          dismissible={!careBusy}
          eyebrow={summary.phaseLabel}
          title="Send Care Note"
          description={
            hasDailyDetails && settings.shareSymptomsWithPartner !== false
              ? [
                  currentFlow !== 'none' ? `${FLOW_DISPLAY[currentFlow]} flow` : null,
                  ...currentSymptoms.slice(0, 3).map(formatCycleTag),
                ]
                  .filter(Boolean)
                  .join(' · ')
              : 'Write a personal note delivered directly to her notifications.'
          }
        >
          <form onSubmit={(e) => void handleSendPersonalCare(e)} className="space-y-3.5">
            <div className="space-y-1.5">
              <label htmlFor="partner-care-note-input" className="block text-xs font-medium text-zinc-300">
                Your message for her
              </label>
              <TextInput
                id="partner-care-note-input"
                autoFocus
                maxLength={240}
                value={careDraft}
                onChange={(e) => {
                  setCareError(null);
                  setCareDraft(e.target.value);
                }}
                placeholder="Write something personal and warm..."
              />
            </div>
            <p className="text-[11px] text-zinc-500">
              Sent directly to her notifications. No generic presets — write in your own words.
            </p>
            {careError && <InlineError message={careError} />}
            <div className="flex items-center gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                disabled={careBusy}
                onClick={() => setCareSheetOpen(false)}
                className="flex-1"
              >
                Cancel
              </Button>
              <FoldSend
                ref={careFoldRef}
                type="submit"
                block
                label="Send Note"
                pendingLabel="Sending"
                successLabel="Sent"
                disabled={!careDraft.trim()}
                onSend={sendPersonalCare}
                onSuccess={() => {
                  window.setTimeout(() => setCareSheetOpen(false), 420);
                }}
                className="flex-1"
              />
            </div>
          </form>
        </Sheet>
      )}
    </section>
  );
};
