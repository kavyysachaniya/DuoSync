import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, animate, motion, useMotionValue } from 'motion/react';
import {
  Activity,
  BarChart3,
  Bell,
  BellOff,
  Calendar as CalendarIcon,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Droplet,
  Heart,
  Mail,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Smile,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  CYCLE_FLOWS,
  CYCLE_PHASES_GUIDE,
  CYCLE_TRACK_CATEGORIES,
  DEFAULT_CYCLE_SETTINGS,
  addDaysUtc,
  classifyCycleCalendarDay,
  computeCrossMetricPhaseContext,
  computeCycleStripsHistory,
  computeCycleSummary,
  computePhaseSymptomInsights,
  diffDays,
  formatCycleTag,
  validatePeriodRange,
  type CycleBundle,
  type CycleFlow,
  type CycleHealthDaySample,
  type CyclePhase,
  type CycleSettingsData,
} from '../../../shared/cycle';
import { formatSleepDuration } from '../../types';
import { useBackLayer } from '../../design/backStack';
import { useScrollLock } from '../../design/hooks';
import { spring, tween } from '../../design/motion';
import { Button, FoldSend, type FoldSendHandle, InlineError, TextInput } from '../ui';
import { DuoDatePicker } from '../ui/DuoDatePicker';
import { CyclePastPeriodForm } from './CyclePastPeriodForm';
import { CyclePhaseIcon } from './CyclePhaseIcon';
import { CycleSettingsSheet } from './CycleSettingsSheet';
import { CycleWheel } from './CycleWheel';

export type CycleStudioTab = 'cycle' | 'calendar' | 'track' | 'analysis';

interface CycleFullScreenModalProps {
  open: boolean;
  initialTab?: CycleStudioTab;
  onClose: () => void;
  cycle: CycleBundle | null;
  readOnly?: boolean;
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
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

const FLOW_LABELS: Record<CycleFlow, string> = {
  none: 'None',
  spotting: 'Spotting',
  light: 'Light',
  medium: 'Medium',
  heavy: 'Heavy',
};

function parseMonth(dateStr: string): { year: number; month: number } {
  const [y, m] = dateStr.split('-').map(Number);
  return {
    year: Number.isFinite(y) ? y : new Date().getFullYear(),
    month: Number.isFinite(m) && m >= 1 && m <= 12 ? m - 1 : new Date().getMonth(),
  };
}

function formatShort(dateStr: string | null): string {
  if (!dateStr) return 'Ongoing';
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatFullDate(dateStr: string, todayDate: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const formatted = new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  return dateStr === todayDate ? `Today · ${formatted}` : formatted;
}

export const CycleFullScreenModal: React.FC<CycleFullScreenModalProps> = ({
  open,
  initialTab = 'cycle',
  onClose,
  cycle,
  readOnly = false,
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
}) => {
  const settings = cycle?.settings ?? DEFAULT_CYCLE_SETTINGS;
  const periods = cycle?.periods ?? [];
  const logs = cycle?.logs ?? [];

  const [tab, setTab] = useState<CycleStudioTab>(initialTab);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [phaseLearnOpen, setPhaseLearnOpen] = useState(false);
  const [expandedPhase, setExpandedPhase] = useState<CyclePhase | null>(null);
  const [showPastForm, setShowPastForm] = useState(false);
  const [calMonth, setCalMonth] = useState(() => parseMonth(selectedDate || todayDate));
  const [periodBusy, setPeriodBusy] = useState(false);
  const [careMsg, setCareMsg] = useState('');
  const [careBusy, setCareBusy] = useState(false);
  const [careSentNotice, setCareSentNotice] = useState(false);
  const [alertsBusy, setAlertsBusy] = useState(false);
  const careFoldRef = useRef<FoldSendHandle>(null);
  const studioSwipeX = useMotionValue(0);
  const studioEdgeRef = useRef<{ x0: number; y0: number; active: boolean } | null>(null);

  // Track tab draft state for selectedDate
  const selectedDayLog = useMemo(
    () => logs.find((l) => l.date === selectedDate) ?? null,
    [logs, selectedDate]
  );
  const yesterdayStr = useMemo(() => addDaysUtc(selectedDate, -1), [selectedDate]);
  const yesterdayLog = useMemo(
    () => logs.find((l) => l.date === yesterdayStr) ?? null,
    [logs, yesterdayStr]
  );
  const canCopyYesterday = Boolean(
    yesterdayLog && (yesterdayLog.flow !== 'none' || yesterdayLog.symptoms.length > 0)
  );
  const [draftFlow, setDraftFlow] = useState<CycleFlow>('none');
  const [draftSymptoms, setDraftSymptoms] = useState<string[]>([]);
  const [draftNote, setDraftNote] = useState('');
  const [showNonPeriodFlow, setShowNonPeriodFlow] = useState(false);
  const [savingTrack, setSavingTrack] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  // History edit/delete state in Analysis tab
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [historyBusyId, setHistoryBusyId] = useState<string | null>(null);
  const [logSearchQuery, setLogSearchQuery] = useState('');
  const [logTagFilter, setLogTagFilter] = useState<string>('all');

  const handleClose = () => {
    if (selectedDate > todayDate) {
      onSelectDate(todayDate);
    }
    onClose();
  };

  useBackLayer(open && !showPastForm, handleClose, !savingTrack);
  useBackLayer(open && showPastForm, () => setShowPastForm(false));

  useEffect(() => {
    studioSwipeX.set(0);
    studioEdgeRef.current = null;
  }, [open, studioSwipeX]);

  useEffect(() => {
    if (!open || settingsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showPastForm) setShowPastForm(false);
      else if (!savingTrack) handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, settingsOpen, showPastForm, savingTrack]);

  useEffect(() => {
    if (!open) return;
    setTab(readOnly && initialTab === 'track' ? 'cycle' : initialTab);
    setCalMonth(parseMonth(selectedDate || todayDate));
    setPhaseLearnOpen(false);
    setShowPastForm(false);
    setEditingId(null);
    setEditError(null);
    setConfirmDeleteId(null);
    setLogSearchQuery('');
    setLogTagFilter('all');
  }, [open, initialTab, readOnly]);

  useEffect(() => {
    if (!open) return;
    if (tab === 'track' && selectedDate > todayDate) {
      onSelectDate(todayDate);
    } else if (tab === 'calendar') {
      setCalMonth(parseMonth(selectedDate || todayDate));
    }
  }, [open, tab]);

  useEffect(() => {
    if (!open) return;
    setDraftFlow(selectedDayLog?.flow ?? 'none');
    setDraftSymptoms(selectedDayLog?.symptoms ?? []);
    setDraftNote(selectedDayLog?.note ?? '');
    setShowNonPeriodFlow(false);
    setSavedNotice(false);
  }, [open, selectedDate, selectedDayLog]);

  // Shared scroll lock while full-screen modal is open (safe across stacked nested sheets)
  useScrollLock(open);

  const summary = useMemo(
    () => computeCycleSummary(periods, settings, selectedDate, logs),
    [periods, settings, selectedDate, logs]
  );

  useEffect(() => {
    if (open && summary.phase && expandedPhase === null) {
      setExpandedPhase(summary.phase);
    }
  }, [open, summary.phase]);

  const activePeriod = summary.activePeriod;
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
  const effectiveOpenPeriod = activePeriod?.endDate === null ? activePeriod : openPeriod;
  const isUnendedPastAvg = Boolean(openPeriod && !activePeriod);

  const selectedDayPeriod = useMemo(
    () =>
      periods.find((p) => {
        if (p.endDate) return selectedDate >= p.startDate && selectedDate <= p.endDate;
        return summary.activePeriod?.id === p.id && selectedDate >= p.startDate;
      }) ?? null,
    [periods, selectedDate, summary.activePeriod]
  );

  const logDatesSet = useMemo(() => {
    const map = new Map<string, { hasFlow: boolean; count: number }>();
    for (const l of logs) {
      const hasFlow = l.flow !== 'none';
      if (hasFlow || l.symptoms.length > 0 || Boolean(l.note)) {
        map.set(l.date, { hasFlow, count: l.symptoms.length });
      }
    }
    return map;
  }, [logs]);

  const { monthLabel, cells } = useMemo(() => {
    const first = new Date(calMonth.year, calMonth.month, 1);
    const label = first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    const firstWeekday = first.getDay();
    const totalDays = new Date(calMonth.year, calMonth.month + 1, 0).getDate();
    const items: (null | {
      day: number;
      dateStr: string;
      kind: ReturnType<typeof classifyCycleCalendarDay>;
      hasLog: boolean;
    })[] = [];
    for (let i = 0; i < firstWeekday; i++) items.push(null);
    for (let day = 1; day <= totalDays; day++) {
      const mm = String(calMonth.month + 1).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      const dateStr = `${calMonth.year}-${mm}-${dd}`;
      items.push({
        day,
        dateStr,
        kind: classifyCycleCalendarDay(dateStr, periods, summary),
        hasLog: logDatesSet.has(dateStr),
      });
    }
    return { monthLabel: label, cells: items };
  }, [calMonth.year, calMonth.month, periods, summary, logDatesSet]);

  const phaseSymptomInsights = useMemo(
    () => computePhaseSymptomInsights(periods, settings, logs, 6),
    [periods, settings, logs]
  );

  const cycleStrips = useMemo(
    () => computeCycleStripsHistory(periods, settings, 6),
    [periods, settings]
  );

  const crossMetricStats = useMemo(
    () => computeCrossMetricPhaseContext(periods, settings, logs, healthLogsByDate, waterGoalMl),
    [periods, settings, logs, healthLogsByDate, waterGoalMl]
  );

  const searchableTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of logs) {
      for (const s of l.symptoms) counts.set(s, (counts.get(s) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([tag]) => tag);
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const q = logSearchQuery.trim().toLowerCase();
    return [...logs]
      .filter((l) => {
        if (logTagFilter !== 'all' && !l.symptoms.includes(logTagFilter)) return false;
        if (!q) return Boolean(l.note.trim() || l.symptoms.length > 0 || l.flow !== 'none');
        const tagMatches = l.symptoms.some((t) => formatCycleTag(t).toLowerCase().includes(q) || t.toLowerCase().includes(q));
        return l.note.toLowerCase().includes(q) || l.flow.toLowerCase().includes(q) || tagMatches;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [logs, logSearchQuery, logTagFilter]);

  const handleCopyYesterday = () => {
    if (!yesterdayLog) return;
    setSavedNotice(false);
    setDraftFlow(yesterdayLog.flow);
    setDraftSymptoms([...yesterdayLog.symptoms]);
  };

  const handlePartnerCareSend = async () => {
    const msg = careMsg.trim();
    if (!onSendCareCheckin || careBusy || !msg) return;
    setCareBusy(true);
    try {
      await onSendCareCheckin(msg);
      setCareMsg('');
      setCareSentNotice(true);
      setTimeout(() => setCareSentNotice(false), 3000);
    } finally {
      setCareBusy(false);
    }
  };

  const handleToggleAlerts = async (opts?: { enabled?: boolean; emailEnabled?: boolean }) => {
    if (!onTogglePartnerAlerts || alertsBusy) return;
    setAlertsBusy(true);
    try {
      await onTogglePartnerAlerts(opts ?? { enabled: !cycle?.partnerCycleAlerts });
    } finally {
      setAlertsBusy(false);
    }
  };

  const dynamicPhaseRanges = useMemo(() => {
    const cycleLen = summary.averages.effectiveCycleLength || 28;
    const periodLen = summary.averages.effectivePeriodLength || 5;
    const ovDay = Math.max(periodLen + 2, cycleLen - 14);
    const fertileStart = Math.max(periodLen + 1, ovDay - 5);
    const fertileEnd = Math.min(cycleLen - 1, ovDay + 1);
    return {
      period: `Days 1–${periodLen}`,
      follicular: fertileStart > periodLen + 1 ? `Days ${periodLen + 1}–${fertileStart - 1}` : `After period`,
      ovulation: `Days ${fertileStart}–${fertileEnd} (Peak ~D${ovDay})`,
      luteal: fertileEnd < cycleLen ? `Days ${fertileEnd + 1}–${cycleLen}` : `Last ~14 days`,
    } satisfies Record<CyclePhase, string>;
  }, [summary.averages]);

  const activePhaseGuide =
    CYCLE_PHASES_GUIDE.find((p) => p.phase === (summary.phase ?? 'follicular')) ?? CYCLE_PHASES_GUIDE[1];

  const stepMonth = (delta: number) => {
    setCalMonth((prev) => {
      const d = new Date(prev.year, prev.month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  };

  const toggleSymptom = (id: string) => {
    setSavedNotice(false);
    setDraftSymptoms((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      if (prev.length >= 16) return prev;
      return [...prev, id];
    });
  };

  const handleSaveTrack = async () => {
    if (readOnly) return;
    setSavingTrack(true);
    try {
      await onSaveCycleDaily(selectedDate, {
        flow: draftFlow,
        symptoms: draftSymptoms,
        note: draftNote.trim(),
      });
      setSavedNotice(true);
    } finally {
      setSavingTrack(false);
    }
  };

  const handleQuickStartOrEnd = async () => {
    if (readOnly || periodBusy) return;
    setPeriodBusy(true);
    try {
      if (effectiveOpenPeriod) {
        await onEndPeriod(effectiveOpenPeriod.id, selectedDate);
      } else if (!selectedDayPeriod) {
        await onStartPeriod(selectedDate, null);
      }
    } finally {
      setPeriodBusy(false);
    }
  };

  const handleMarkStillOngoing = async () => {
    if (readOnly || periodBusy) return;
    setPeriodBusy(true);
    try {
      await onSaveCycleDaily(selectedDate, {
        flow: selectedDayFlow !== 'none' ? selectedDayFlow : 'medium',
        symptoms: selectedDayTags,
        note: selectedDayLog?.note ?? '',
      });
    } finally {
      setPeriodBusy(false);
    }
  };

  const handleQuickUndo = async () => {
    const target = isOngoingActive && activePeriod ? activePeriod : selectedDayPeriod;
    if (readOnly || periodBusy || !target) return;
    if (!isOngoingActive && target.endDate !== selectedDate && confirmDeleteId !== target.id) {
      setConfirmDeleteId(target.id);
      return;
    }
    setPeriodBusy(true);
    try {
      if (!isOngoingActive && target.endDate === selectedDate) {
        await onUpdatePeriod(target.id, { endDate: null });
      } else {
        await onDeletePeriod(target.id);
      }
      setConfirmDeleteId(null);
    } finally {
      setPeriodBusy(false);
    }
  };

  const saveHistoryEdit = async (periodId: string) => {
    const cleanStart = editStart.trim();
    const cleanEnd = editEnd.trim() ? editEnd.trim() : null;
    if (cleanStart > todayDate) {
      setEditError('Start date cannot be in the future.');
      return;
    }
    const problem = validatePeriodRange(cleanStart, cleanEnd, periods, periodId);
    if (problem) {
      setEditError(problem);
      return;
    }
    setHistoryBusyId(periodId);
    setEditError(null);
    try {
      await onUpdatePeriod(periodId, { startDate: cleanStart, endDate: cleanEnd });
      setEditingId(null);
    } finally {
      setHistoryBusyId(null);
    }
  };

  const removePeriod = async (periodId: string) => {
    setHistoryBusyId(periodId);
    try {
      await onDeletePeriod(periodId);
      setConfirmDeleteId(null);
    } finally {
      setHistoryBusyId(null);
    }
  };

  const selectedDayTags = selectedDayLog?.symptoms ?? [];
  const selectedDayFlow = selectedDayLog?.flow ?? 'none';

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="cycle-fullscreen-studio"
          role="dialog"
          aria-modal="true"
          aria-label="Cycle & Period Studio"
          initial={{ opacity: 0, y: 36, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 28, scale: 0.97 }}
          transition={spring.modal}
          onTouchStart={(e) => {
            if (settingsOpen || savingTrack || e.touches.length !== 1) {
              studioEdgeRef.current = null;
              return;
            }
            const t = e.touches[0];
            studioEdgeRef.current = t.clientX <= 28 ? { x0: t.clientX, y0: t.clientY, active: false } : null;
          }}
          onTouchMove={(e) => {
            const g = studioEdgeRef.current;
            if (!g || e.touches.length !== 1) return;
            const dx = e.touches[0].clientX - g.x0;
            const dy = Math.abs(e.touches[0].clientY - g.y0);
            if (!g.active) {
              if (Math.abs(dx) < 10 && dy < 10) return;
              if (dx > 0 && dx > dy * 1.15) g.active = true;
              else {
                studioEdgeRef.current = null;
                return;
              }
            }
            if (g.active) studioSwipeX.set(Math.max(0, dx * 0.92));
          }}
          onTouchEnd={() => {
            const g = studioEdgeRef.current;
            studioEdgeRef.current = null;
            const dx = studioSwipeX.get();
            if (g?.active && dx > 86) {
              studioSwipeX.set(0);
              if (showPastForm) setShowPastForm(false);
              else handleClose();
            } else {
              animate(studioSwipeX, 0, spring.swipe);
            }
          }}
          onTouchCancel={() => {
            studioEdgeRef.current = null;
            animate(studioSwipeX, 0, spring.swipe);
          }}
          className="fixed inset-0 z-50 bg-black text-zinc-100 flex flex-col overflow-hidden"
          style={{ x: studioSwipeX, paddingTop: 'var(--sat)', paddingBottom: 'var(--sab)' }}
        >
          {/* Top Bar */}
          <header className="shrink-0 h-14 px-3 sm:px-5 border-b border-white/[0.06] bg-black/95 backdrop-blur-md flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 min-w-0">
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close Cycle Studio"
                className="hit-44 w-10 h-10 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] flex items-center justify-center text-zinc-300 hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col items-center min-w-0">
              <span className="text-sm font-bold font-display text-white tracking-tight truncate">
                {readOnly ? 'Partner Cycle' : 'Current Cycle'}
              </span>
              <span className="text-[11px] font-mono text-zinc-400 truncate">
                {summary.cycleDay !== null
                  ? `Day ${summary.cycleDay} · ${summary.phaseLabel}`
                  : 'Ready to track'}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {!readOnly ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setTab('calendar');
                      setShowPastForm(true);
                    }}
                    aria-label="Add old period dates"
                    className="hit-44 h-9 px-2.5 rounded-xl bg-[#fb7185]/15 hover:bg-[#fb7185]/25 border border-[#fb7185]/35 text-[11px] font-semibold text-[#fda4af] flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <CalendarPlus className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Past Dates</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(true)}
                    aria-label="Cycle Settings"
                    className="hit-44 w-10 h-10 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] flex items-center justify-center text-zinc-300 hover:text-white transition-colors cursor-pointer"
                  >
                    <SlidersHorizontal className="w-4 h-4" />
                  </button>
                </>
              ) : (
                <div className="flex items-center gap-1.5">
                  {onTogglePartnerAlerts && (
                    <button
                      type="button"
                      disabled={alertsBusy}
                      onClick={() => void handleToggleAlerts()}
                      className={`hit-44 h-9 px-2.5 rounded-xl border text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                        cycle?.partnerCycleAlerts
                          ? 'bg-[#fb7185]/15 border-[#fb7185]/35 text-[#fda4af]'
                          : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] text-zinc-300'
                      }`}
                    >
                      {cycle?.partnerCycleAlerts ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
                      <span className="hidden sm:inline">
                        {cycle?.partnerCycleAlerts ? 'Alerts On' : 'Alerts Off'}
                      </span>
                    </button>
                  )}
                  <span className="px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/[0.08] text-[10px] font-medium text-zinc-400">
                    View only
                  </span>
                </div>
              )}
            </div>
          </header>

          {/* Top Sliding Segmented Icon Control (evenly spaced SVGs) */}
          <nav
            aria-label="Cycle navigation"
            className="shrink-0 px-3 sm:px-5 py-2.5 border-b border-white/[0.08] bg-black/95"
          >
            {(() => {
              const navTabs: Array<{
                id: CycleStudioTab;
                label: string;
                icon: React.ReactNode;
              }> = [
                {
                  id: 'cycle',
                  label: 'Cycle',
                  icon: (
                    <svg viewBox="0 0 24 24" fill="none" className="w-[22px] h-[22px]" aria-hidden="true">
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
                  ),
                },
                {
                  id: 'calendar',
                  label: 'Calendar',
                  icon: <CalendarIcon className="w-[22px] h-[22px]" strokeWidth={2.1} aria-hidden="true" />,
                },
                ...(!readOnly
                  ? [
                      {
                        id: 'track' as const,
                        label: 'Track',
                        icon: <Plus className="w-[24px] h-[24px]" strokeWidth={2.3} aria-hidden="true" />,
                      },
                    ]
                  : []),
                {
                  id: 'analysis',
                  label: 'Analysis',
                  icon: <BarChart3 className="w-[22px] h-[22px]" strokeWidth={2.1} aria-hidden="true" />,
                },
              ];
              const activeTabIdx = Math.max(0, navTabs.findIndex((item) => item.id === tab));
              return (
                <div
                  className={`relative mx-auto max-w-md bg-[#0A0A0F] border border-white/10 rounded-full p-1 grid ${
                    readOnly ? 'grid-cols-3' : 'grid-cols-4'
                  } items-center overflow-hidden`}
                >
                  <motion.div
                    initial={false}
                    className="absolute top-1 bottom-1 rounded-full bg-white shadow-sm pointer-events-none"
                    style={{
                      width: `calc((100% - 8px) / ${navTabs.length})`,
                      left: '4px',
                    }}
                    animate={{ x: `${activeTabIdx * 100}%` }}
                    transition={spring.pill}
                  />

                  {navTabs.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTab(item.id)}
                      aria-label={item.label}
                      aria-current={tab === item.id ? 'page' : undefined}
                      title={item.label}
                      className={`relative h-11 rounded-full flex items-center justify-center transition-colors z-10 cursor-pointer ${
                        tab === item.id ? 'text-zinc-950' : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {item.icon}
                    </button>
                  ))}
                </div>
              );
            })()}
          </nav>

          {/* Main Scrollable Content with Smooth Tab Transitions */}
          <main className="flex-1 overflow-y-auto px-4 pt-4 pb-10">
        <div className="mx-auto max-w-xl">
          <AnimatePresence mode="wait" initial={false}>
          {/* ─────────────────── TAB 1: CYCLE ─────────────────── */}
          {tab === 'cycle' && (
            <motion.div
              key="cycle"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={tween.base}
              className="space-y-5"
            >
              {/* Dynamic Active Phase Badge matching the 4 Cycle Phases */}
              <div className="flex items-center justify-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs font-semibold ${
                    summary.phase === 'period'
                      ? 'bg-[#fb7185]/15 border-[#fb7185]/35 text-[#fda4af]'
                      : summary.phase === 'follicular'
                        ? 'bg-[#38bdf8]/15 border-[#38bdf8]/35 text-[#7dd3fc]'
                        : summary.phase === 'ovulation'
                          ? 'bg-[#2dd4bf]/15 border-[#2dd4bf]/35 text-[#5eead4]'
                          : summary.phase === 'luteal'
                            ? 'bg-[#c084fc]/15 border-[#c084fc]/35 text-[#d8b4fe]'
                            : 'bg-white/[0.06] border-white/10 text-zinc-300'
                  }`}
                >
                  <CyclePhaseIcon phase={summary.phase} className="w-3.5 h-3.5 shrink-0" />
                  <span>{summary.phase ? activePhaseGuide.name : summary.phaseLabel}</span>
                </span>
              </div>

              {/* Interactive Clue-Inspired Cycle Ring */}
              <CycleWheel
                summary={summary}
                settings={settings}
                logs={logs}
                selectedDate={selectedDate}
                todayDate={todayDate}
                onSelectDate={onSelectDate}
                phaseExpanded={phaseLearnOpen}
                onTogglePhaseLearn={() => setPhaseLearnOpen((v) => !v)}
              />

              {/* Expandable Current Phase Explanation */}
              <AnimatePresence initial={false}>
                {phaseLearnOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={tween.fast}
                    className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-white">{activePhaseGuide.name}</p>
                        <p className="text-xs text-zinc-400">{activePhaseGuide.tagline}</p>
                      </div>
                      <span className="text-[11px] font-mono px-2.5 py-1 rounded-full bg-white/[0.06] text-zinc-300">
                        {dynamicPhaseRanges[activePhaseGuide.phase]}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-300 leading-relaxed">{activePhaseGuide.whatHappens}</p>
                    <div className="rounded-2xl bg-black/70 border border-white/[0.06] p-3">
                      <p className="text-[11px] font-semibold text-zinc-200 mb-0.5">
                        {readOnly ? 'How you can support' : 'Self-care focus'}
                      </p>
                      <p className="text-xs text-zinc-400 leading-relaxed">
                        {readOnly ? activePhaseGuide.partnerTip : activePhaseGuide.selfCareTip}
                      </p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Clue-style "How do you feel today?" Bar (owner) or Full Shared Daily Log + Support Note (partner) */}
              {!readOnly ? (
                <button
                  type="button"
                  onClick={() => {
                    if (selectedDate > todayDate) onSelectDate(todayDate);
                    setTab('track');
                  }}
                  className="w-full rounded-full bg-gradient-to-r from-[#2c1512] via-[#26141a] to-[#1f131b] hover:from-[#381b17] hover:to-[#2c1925] border border-[#fb7185]/30 px-4 py-3.5 flex items-center justify-between gap-3 transition-all active:scale-[0.99] cursor-pointer shadow-lg shadow-black/40"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-full bg-[#fb7185]/20 border border-[#fb7185]/40 flex items-center justify-center text-[#fda4af] shrink-0">
                      <Smile className="w-4 h-4" />
                    </span>
                    <div className="text-left min-w-0">
                      <p className="text-sm font-semibold text-white truncate">
                        {selectedDate > todayDate
                          ? 'Forecast day · Log for Today'
                          : selectedDate === todayDate
                            ? 'How do you feel today?'
                            : `Log symptoms for ${formatShort(selectedDate)}`}
                      </p>
                      {(selectedDayFlow !== 'none' || selectedDayTags.length > 0 || selectedDayLog?.note) && (
                        <p className="text-[11px] text-[#fda4af] truncate">
                          {[
                            selectedDayFlow !== 'none' ? `Flow: ${FLOW_LABELS[selectedDayFlow]}` : null,
                            ...selectedDayTags.slice(0, 3).map(formatCycleTag),
                            selectedDayLog?.note ? `"${selectedDayLog.note}"` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#fda4af] shrink-0" />
                </button>
              ) : (
                <div className="space-y-3">
                  {/* Daily Logs Card (respecting granular symptom sharing toggle) */}
                  <div className="rounded-2xl bg-[#0A0A0F] border border-white/[0.08] p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-white">
                        {settings.shareSymptomsWithPartner === false
                          ? `Phase for ${formatShort(selectedDate)}`
                          : `Logged for ${formatShort(selectedDate)}`}
                      </p>
                      {settings.shareSymptomsWithPartner !== false && selectedDayFlow !== 'none' && (
                        <span className="px-2 py-0.5 rounded-full bg-[#fb7185]/20 border border-[#fb7185]/40 text-[10px] font-semibold text-[#fda4af]">
                          Flow: {FLOW_LABELS[selectedDayFlow]}
                        </span>
                      )}
                    </div>
                    {settings.shareSymptomsWithPartner === false ? (
                      <p className="text-xs text-zinc-500">
                        Daily symptoms &amp; notes are set to private.
                      </p>
                    ) : selectedDayTags.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {selectedDayTags.map((tag) => (
                          <span
                            key={tag}
                            className="px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/[0.08] text-[11px] font-medium text-zinc-200"
                          >
                            {formatCycleTag(tag)}
                          </span>
                        ))}
                      </div>
                    ) : (
                      selectedDayFlow === 'none' &&
                      !selectedDayLog?.note && (
                        <p className="text-xs text-zinc-500">
                          No flow or symptoms logged for {formatShort(selectedDate)}.
                        </p>
                      )
                    )}
                    {settings.shareSymptomsWithPartner !== false && selectedDayLog?.note && (
                      <p className="text-xs text-zinc-300 italic border-l-2 border-[#fb7185]/50 pl-2.5">
                        {selectedDayLog.note}
                      </p>
                    )}
                  </div>

                  {/* Personalized Care Check-in Widget for Partner */}
                  {onSendCareCheckin && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        careFoldRef.current?.trigger();
                      }}
                      className="rounded-2xl bg-[#0A0A0F] border border-white/[0.08] p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Heart className="w-3.5 h-3.5 text-[#fb7185]" />
                          <p className="text-xs font-semibold text-white">Send a Personal Care Note</p>
                        </div>
                        {careSentNotice && (
                          <span className="text-[11px] font-medium text-emerald-400">Sent!</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          maxLength={240}
                          value={careMsg}
                          onChange={(e) => setCareMsg(e.target.value)}
                          placeholder="Write your own personal note for her..."
                          className="flex-1 h-10 rounded-xl bg-black border border-white/10 px-3 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-[#fb7185]/60"
                        />
                        <FoldSend
                          ref={careFoldRef}
                          type="submit"
                          size="sm"
                          height={40}
                          width={94}
                          radius={12}
                          label="Send"
                          pendingLabel="Sending"
                          successLabel="Sent"
                          disabled={!careMsg.trim()}
                          onSend={handlePartnerCareSend}
                        />
                      </div>
                    </form>
                  )}

                  {/* Partner Notification Channel Choices (Push/In-app vs Email, independent opt-ins) */}
                  {onTogglePartnerAlerts && (
                    <div className="rounded-2xl bg-[#0A0A0F] border border-white/[0.08] p-3.5 space-y-2.5">
                      <div>
                        <p className="text-xs font-semibold text-white">Your Cycle Alerts</p>
                        <p className="text-[11px] text-zinc-400">
                          Choose how you want to be notified when she shares cycle updates or her period approaches.
                        </p>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={alertsBusy}
                          onClick={() => void handleToggleAlerts({ enabled: !cycle?.partnerCycleAlerts })}
                          className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                            cycle?.partnerCycleAlerts
                              ? 'bg-[#fb7185]/18 border-[#fb7185]/45 text-[#fda4af]'
                              : 'bg-black/70 border-white/[0.08] text-zinc-300 hover:border-white/20'
                          }`}
                        >
                          {cycle?.partnerCycleAlerts ? <Bell className="w-3.5 h-3.5 shrink-0" /> : <BellOff className="w-3.5 h-3.5 shrink-0" />}
                          <span>{cycle?.partnerCycleAlerts ? 'Reminders On' : 'Reminders Off'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={alertsBusy}
                          onClick={() => void handleToggleAlerts({ emailEnabled: !cycle?.partnerCycleEmailAlerts })}
                          className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                            cycle?.partnerCycleEmailAlerts
                              ? 'bg-[#38bdf8]/18 border-[#38bdf8]/45 text-[#7dd3fc]'
                              : 'bg-black/70 border-white/[0.08] text-zinc-300 hover:border-white/20'
                          }`}
                        >
                          <Mail className="w-3.5 h-3.5 shrink-0" />
                          <span>{cycle?.partnerCycleEmailAlerts ? 'Emails On' : 'Emails Off'}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="rounded-2xl bg-[#0A0A0F] border border-white/[0.06] p-3">
                    <p className="text-[11px] font-semibold text-[#5eead4]">Partner Support Tip</p>
                    <p className="mt-0.5 text-xs text-zinc-400 leading-relaxed">{summary.partnerHint}</p>
                  </div>
                </div>
              )}

              {/* Unclosed Period Banner when period started but wasn't marked ended yet */}
              {isUnendedPastAvg && openPeriod && (
                <div className="rounded-2xl border border-[#fb7185]/35 bg-[#fb7185]/10 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white">
                      Period started {formatShort(openPeriod.startDate)} (Day {diffDays(openPeriod.startDate, selectedDate) + 1})
                    </p>
                    <p className="text-[11px] text-[#fda4af]">
                      {readOnly
                        ? 'End date hasn’t been marked yet.'
                        : 'End date not marked yet — is your period still going?'}
                    </p>
                  </div>
                  {!readOnly && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={periodBusy || selectedDate > todayDate}
                        onClick={() => void handleMarkStillOngoing()}
                        className="h-9 px-3 rounded-xl bg-[#fb7185] hover:bg-[#f43f5e] text-xs font-bold text-zinc-950 transition-colors cursor-pointer disabled:opacity-45"
                      >
                        Still Going
                      </button>
                      <button
                        type="button"
                        disabled={periodBusy || selectedDate > todayDate}
                        onClick={() => void handleQuickStartOrEnd()}
                        className="h-9 px-3 rounded-xl bg-white hover:bg-zinc-200 text-xs font-bold text-zinc-950 transition-colors cursor-pointer disabled:opacity-45"
                      >
                        Mark Ended
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Quick Start / End Period & Past Dates Bar */}
              {!readOnly && (
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={periodBusy || selectedDate > todayDate || Boolean(selectedDayPeriod && !effectiveOpenPeriod)}
                    onClick={() => void handleQuickStartOrEnd()}
                    className={`h-11 rounded-2xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-45 ${
                      effectiveOpenPeriod
                        ? 'bg-white text-zinc-950 hover:bg-zinc-200'
                        : 'bg-[#fb7185] text-zinc-950 hover:bg-[#f43f5e] shadow-md shadow-[#fb7185]/15'
                    }`}
                  >
                    <Droplet className="w-3.5 h-3.5" />
                    <span>
                      {periodBusy
                        ? 'Saving…'
                        : selectedDate > todayDate
                          ? 'Forecast Day'
                          : effectiveOpenPeriod
                            ? `End Period (${formatShort(selectedDate)})`
                            : selectedDayPeriod
                              ? 'Period Logged'
                              : `Start Period (${formatShort(selectedDate)})`}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setTab('calendar');
                      setShowPastForm(true);
                    }}
                    className="h-11 rounded-2xl bg-[#141416] hover:bg-zinc-900 border border-white/10 text-xs font-semibold text-zinc-200 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <CalendarPlus className="w-3.5 h-3.5 text-[#5eead4]" />
                    <span>Add Old Period</span>
                  </button>
                </div>
              )}

              {/* All 4 Cycle Phases Breakdown */}
              <section className="space-y-2.5 pt-1">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold font-display text-white">
                    {summary.phase ? `Cycle Phases · ${summary.phaseLabel}` : 'The 4 Phases of a Cycle'}
                  </h4>
                  <span className="text-[11px] font-mono text-zinc-500">
                    {summary.averages.effectiveCycleLength}d cycle
                  </span>
                </div>

                <div className="space-y-2">
                  {CYCLE_PHASES_GUIDE.map((item) => {
                    const isCurrent = summary.phase === item.phase;
                    const isOpen = expandedPhase === item.phase;
                    return (
                      <div
                        key={item.phase}
                        className={`rounded-2xl border transition-colors ${
                          isCurrent
                            ? 'bg-[#141416] border-white/20'
                            : 'bg-[#0A0A0F] border-white/[0.07]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedPhase(isOpen ? null : item.phase)}
                          className="w-full p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: item.accentHex }}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-bold text-white">{item.name}</span>
                                {isCurrent && (
                                  <span className="px-2 py-0.5 rounded-full bg-white/10 text-[10px] font-semibold text-white">
                                    Now
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-zinc-400 truncate">
                                {dynamicPhaseRanges[item.phase]} · {item.tagline}
                              </p>
                            </div>
                          </div>
                          {isOpen ? (
                            <ChevronUp className="w-4 h-4 text-zinc-500 shrink-0" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-zinc-500 shrink-0" />
                          )}
                        </button>

                        <AnimatePresence initial={false}>
                          {isOpen && (
                            <motion.div
                              initial={{ opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={tween.fast}
                              className="px-3.5 pb-3.5 space-y-2 border-t border-white/[0.06] mt-0.5 pt-2.5"
                            >
                              <p className="text-xs text-zinc-300 leading-relaxed">{item.whatHappens}</p>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <div className="rounded-xl bg-black/70 border border-white/[0.06] p-2.5">
                                  <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                                    Self-care
                                  </p>
                                  <p className="mt-1 text-[11px] text-zinc-300 leading-relaxed">
                                    {item.selfCareTip}
                                  </p>
                                </div>
                                <div className="rounded-xl bg-black/70 border border-white/[0.06] p-2.5">
                                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#5eead4]">
                                    Partner support
                                  </p>
                                  <p className="mt-1 text-[11px] text-zinc-300 leading-relaxed">
                                    {item.partnerTip}
                                  </p>
                                </div>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                </div>
              </section>
            </motion.div>
          )}

          {/* ─────────────────── TAB 2: CALENDAR ─────────────────── */}
          {tab === 'calendar' && (
            <motion.div
              key="calendar"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={tween.base}
              className="space-y-5"
            >
              <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3.5">
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.08]">
                  <span className="text-base font-bold font-display text-white">{monthLabel}</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectDate(todayDate);
                        setCalMonth(parseMonth(todayDate));
                      }}
                      className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-medium text-zinc-300 hover:text-white transition-colors cursor-pointer"
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      onClick={() => stepMonth(-1)}
                      aria-label="Previous month"
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => stepMonth(1)}
                      aria-label="Next month"
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-7 gap-1 text-center">
                  {WEEKDAYS.map((d) => (
                    <div key={d} className="text-[11px] font-medium text-zinc-500 py-0.5">
                      {d}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-1.5">
                  {cells.map((cell, idx) => {
                    if (!cell) return <div key={`empty-${idx}`} className="h-10" />;
                    const isSelected = cell.dateStr === selectedDate;
                    const isToday = cell.dateStr === todayDate;
                    let tone = 'bg-transparent border-transparent text-zinc-200 hover:bg-white/10';
                    if (cell.kind === 'logged_period') {
                      tone = 'bg-[#fb7185]/25 border-[#fb7185]/65 text-white font-semibold';
                    } else if (cell.kind === 'predicted_period') {
                      tone = 'bg-[#fb7185]/[0.07] border-dashed border-[#fb7185]/55 text-[#fda4af]';
                    } else if (cell.kind === 'ovulation') {
                      tone = 'bg-[#0d9488]/30 border-[#2dd4bf]/70 text-[#99f6e4] font-semibold';
                    } else if (cell.kind === 'fertile') {
                      tone = 'bg-[#0d9488]/12 border-[#2dd4bf]/30 text-[#5eead4]/90';
                    }

                    return (
                      <button
                        key={cell.dateStr}
                        type="button"
                        onClick={() => onSelectDate(cell.dateStr)}
                        className={`relative h-10 rounded-xl border text-xs font-mono tabular-nums flex items-center justify-center transition-colors cursor-pointer ${tone} ${
                          isSelected
                            ? 'ring-2 ring-white text-white font-bold'
                            : isToday
                              ? 'ring-1 ring-white/35'
                              : ''
                        }`}
                      >
                        <span>{cell.day}</span>
                        {cell.hasLog && (
                          <span
                            className="absolute bottom-1 h-1 w-1 rounded-full bg-amber-300"
                            aria-hidden
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Legend */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2.5 border-t border-white/[0.08] text-[11px] text-zinc-400">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-[#fb7185]/35 border border-[#fb7185]/70" />
                    Period
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-[#fb7185]/70" />
                    Predicted
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-[#0d9488]/30 border border-[#2dd4bf]/70" />
                    Ovulation
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-[#0d9488]/15 border border-[#2dd4bf]/35" />
                    Fertile
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-300" />
                    Symptoms
                  </span>
                </div>
              </div>

              {/* Add Old Period Section (shifted from Analysis) */}
              {!readOnly && (
                <div className="space-y-2.5">
                  {!showPastForm ? (
                    <button
                      type="button"
                      onClick={() => setShowPastForm(true)}
                      className="w-full h-12 rounded-2xl bg-[#141416] hover:bg-zinc-900 border border-dashed border-[#fb7185]/45 text-xs font-semibold text-[#fda4af] flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <CalendarPlus className="w-4 h-4" />
                      <span>Add an older period date range</span>
                    </button>
                  ) : (
                    <CyclePastPeriodForm
                      periods={periods}
                      defaultStartDate={selectedDate <= todayDate ? selectedDate : todayDate}
                      defaultPeriodLength={settings.averagePeriodLength}
                      todayDate={todayDate}
                      onStartPeriod={onStartPeriod}
                      onSaved={() => setShowPastForm(false)}
                      onCancel={() => setShowPastForm(false)}
                    />
                  )}
                </div>
              )}

              {/* Selected Date Inspector */}
              <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-white">{formatFullDate(selectedDate, todayDate)}</p>
                    <p className="text-[11px] text-zinc-400">
                      {summary.cycleDay !== null
                        ? `Cycle Day ${summary.cycleDay} · ${summary.phaseLabel}`
                        : 'No logged period covering this date'}
                    </p>
                  </div>
                  {!readOnly && (
                    <Button size="sm" variant="secondary" onClick={() => setTab('track')}>
                      {selectedDayFlow !== 'none' || selectedDayTags.length > 0
                        ? 'Edit Symptoms'
                        : 'Log Symptoms'}
                    </Button>
                  )}
                </div>

                {(selectedDayFlow !== 'none' || selectedDayTags.length > 0 || selectedDayLog?.note) && (
                  <div className="rounded-2xl bg-black/70 border border-white/[0.06] p-3 text-xs text-zinc-300 space-y-1">
                    <p>
                      {[
                        selectedDayFlow !== 'none' ? `Flow: ${FLOW_LABELS[selectedDayFlow]}` : null,
                        ...selectedDayTags.map(formatCycleTag),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    {selectedDayLog?.note && <p className="text-zinc-400 italic">{selectedDayLog.note}</p>}
                  </div>
                )}

                {!readOnly && selectedDate <= todayDate && (isOngoingActive || Boolean(selectedDayPeriod)) && (
                  <div className="pt-1 space-y-2.5">
                    {isOngoingActive && activePeriod && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <Button
                          block
                          variant="secondary"
                          loading={periodBusy}
                          onClick={() => void handleQuickStartOrEnd()}
                        >
                          Mark Period Ended on {formatShort(selectedDate)}
                        </Button>
                        <button
                          type="button"
                          disabled={periodBusy}
                          onClick={() => void handleQuickUndo()}
                          className="h-10 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-rose-400/35 text-xs font-semibold text-rose-300 flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45"
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                          <span>{periodBusy ? 'Undoing…' : 'Undo Period Start'}</span>
                        </button>
                      </div>
                    )}
                    {!isOngoingActive && selectedDayPeriod && (
                      <div className="rounded-2xl bg-black/70 border border-white/[0.06] p-3 flex flex-wrap items-center justify-between gap-2.5">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white">
                            Period: {formatShort(selectedDayPeriod.startDate)} – {formatShort(selectedDayPeriod.endDate)}
                          </p>
                          <p className="text-[11px] text-zinc-400">
                            {selectedDayPeriod.endDate === selectedDate
                              ? 'Reopen this period as ongoing, or undo the log.'
                              : 'Undo or remove this logged period from your calendar.'}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={periodBusy}
                          onClick={() => void handleQuickUndo()}
                          className={`h-9 px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 ${
                            confirmDeleteId === selectedDayPeriod.id
                              ? 'bg-rose-600 hover:bg-rose-500 text-white'
                              : 'bg-zinc-900 hover:bg-zinc-800 border border-rose-400/35 text-rose-300'
                          }`}
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                          <span>
                            {periodBusy
                              ? 'Undoing…'
                              : confirmDeleteId === selectedDayPeriod.id
                                ? 'Confirm Undo'
                                : selectedDayPeriod.endDate === selectedDate
                                  ? 'Undo End'
                                  : 'Undo Period'}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* ─────────────────── TAB 3: TRACK (+) ─────────────────── */}
          {tab === 'track' && !readOnly && (
            <motion.div
              key="track"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={tween.base}
              className="space-y-5"
            >
              {/* Any-Date Switcher (supports old dates!) */}
              <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectDate(addDaysUtc(selectedDate, -1))}
                    aria-label="Previous day"
                    className="w-10 h-10 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] flex items-center justify-center text-zinc-300 hover:text-white cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <div className="flex-1 min-w-0 text-center">
                    <p className="text-xs font-bold text-white truncate">
                      {formatFullDate(selectedDate, todayDate)}
                    </p>
                    <p className="text-[11px] font-mono text-zinc-400">
                      {summary.cycleDay !== null ? `Day ${summary.cycleDay} · ${summary.phaseLabel}` : 'Past or current log'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={selectedDate >= todayDate}
                    onClick={() => onSelectDate(addDaysUtc(selectedDate, 1))}
                    aria-label="Next day"
                    className="w-10 h-10 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] flex items-center justify-center text-zinc-300 hover:text-white disabled:opacity-35 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <DuoDatePicker
                  label="Jump to any date (including past dates)"
                  value={selectedDate}
                  onChange={(d) => {
                    if (d && d <= todayDate) onSelectDate(d);
                  }}
                />

                {canCopyYesterday && yesterdayLog && (
                  <button
                    type="button"
                    onClick={handleCopyYesterday}
                    className="w-full h-10 rounded-2xl bg-[#141416] hover:bg-zinc-900 border border-white/10 px-3 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2 font-semibold text-white shrink-0">
                      <Copy className="w-3.5 h-3.5 text-[#5eead4]" />
                      <span>Copy Yesterday</span>
                    </span>
                    <span className="text-[11px] text-zinc-400 truncate">
                      {[
                        yesterdayLog.flow !== 'none' ? FLOW_LABELS[yesterdayLog.flow] : null,
                        ...yesterdayLog.symptoms.slice(0, 3).map(formatCycleTag),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </button>
                )}
              </div>

              {/* Phase-Aware Non-Period vs Period Daily Check-in */}
              {(() => {
                const activeTrackPhase: CyclePhase = summary.phase ?? 'period';
                const isPeriodContext = activeTrackPhase === 'period' || periods.length === 0;
                const phaseMeta: Record<
                  CyclePhase,
                  {
                    focus: string;
                    order: Array<'discharge' | 'physical' | 'mood' | 'energy'>;
                    chipClass: string;
                  }
                > = {
                  period: {
                    focus: 'Flow intensity, cramp relief & low-key energy check-in',
                    order: ['physical', 'mood', 'energy', 'discharge'],
                    chipClass: 'border-[#fb7185]/35 bg-[#fb7185]/10 text-[#fda4af]',
                  },
                  follicular: {
                    focus: 'Rising momentum · Track upbeat mood, focus & fluid shifts',
                    order: ['mood', 'energy', 'discharge', 'physical'],
                    chipClass: 'border-[#38bdf8]/35 bg-[#38bdf8]/10 text-[#7dd3fc]',
                  },
                  ovulation: {
                    focus: 'Fertile window · Cervical fluid (Clear/Egg-white refines ovulation), mood & mid-cycle twinges',
                    order: ['discharge', 'mood', 'physical', 'energy'],
                    chipClass: 'border-[#2dd4bf]/35 bg-[#2dd4bf]/10 text-[#5eead4]',
                  },
                  luteal: {
                    focus: 'Pre-period phase · Mood sensitivity, bloating, cravings & sleep quality',
                    order: ['mood', 'physical', 'energy', 'discharge'],
                    chipClass: 'border-[#c084fc]/35 bg-[#c084fc]/10 text-[#d8b4fe]',
                  },
                };
                const cfg = phaseMeta[activeTrackPhase];
                const orderedCategories = cfg.order
                  .map((id) => CYCLE_TRACK_CATEGORIES.find((cat) => cat.id === id))
                  .filter((c): c is NonNullable<typeof c> => Boolean(c));

                const renderFlowBlock = () => (
                  <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-white uppercase tracking-wider">
                        {isPeriodContext ? 'Period Flow' : 'Spotting / Flow'}
                      </p>
                      {!isPeriodContext && showNonPeriodFlow && (
                        <button
                          type="button"
                          onClick={() => setShowNonPeriodFlow(false)}
                          className="text-[11px] text-zinc-400 hover:text-white cursor-pointer"
                        >
                          Hide
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {CYCLE_FLOWS.map((f) => {
                        const active = draftFlow === f;
                        return (
                          <button
                            key={f}
                            type="button"
                            onClick={() => {
                              setSavedNotice(false);
                              setDraftFlow(f);
                            }}
                            className={`h-11 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                              active
                                ? 'bg-[#fb7185] border-[#fb7185] text-zinc-950 font-bold shadow-sm'
                                : 'bg-black/70 border-white/[0.08] text-zinc-300 hover:border-white/20'
                            }`}
                          >
                            {FLOW_LABELS[f]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );

                return (
                  <>
                    {/* Phase Context Banner */}
                    {summary.cycleDay !== null && (
                      <div className={`rounded-2xl border px-3.5 py-2.5 flex items-center gap-2.5 ${cfg.chipClass}`}>
                        <CyclePhaseIcon phase={activeTrackPhase} className="w-4 h-4 shrink-0" />
                        <p className="text-xs font-medium leading-snug">{cfg.focus}</p>
                      </div>
                    )}

                    {/* Show Period Flow at top during Period (or before first logged cycle) */}
                    {isPeriodContext && renderFlowBlock()}

                    {/* Phase-Prioritized Categories */}
                    {orderedCategories.map((category, idx) => {
                      const options =
                        category.id === 'physical' && isPeriodContext
                          ? category.options.filter(
                              (opt) => opt.id !== 'ovulation_pain' || draftSymptoms.includes(opt.id)
                            )
                          : category.id === 'discharge' && activeTrackPhase === 'ovulation'
                            ? [...category.options].reverse()
                            : category.options;

                      return (
                        <div
                          key={category.id}
                          className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-bold text-white uppercase tracking-wider">
                              {category.title}
                            </p>
                            {idx === 0 && (
                              <span className="text-[11px] font-mono text-zinc-500">
                                {draftSymptoms.length}/16 selected
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {options.map((opt) => {
                              const active = draftSymptoms.includes(opt.id);
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => toggleSymptom(opt.id)}
                                  className={`min-h-[40px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                                    active
                                      ? category.id === 'discharge'
                                        ? 'bg-[#38bdf8]/20 border-[#38bdf8]/60 text-[#bae6fd]'
                                        : category.id === 'mood'
                                          ? 'bg-[#2dd4bf]/20 border-[#2dd4bf]/60 text-[#99f6e4]'
                                          : category.id === 'energy'
                                            ? 'bg-[#c084fc]/20 border-[#c084fc]/60 text-[#e9d5ff]'
                                            : 'bg-[#fb7185]/20 border-[#fb7185]/60 text-[#fecdd3]'
                                      : 'bg-black/70 border-white/[0.08] text-zinc-300 hover:border-white/20'
                                  }`}
                                >
                                  {active && <Check className="w-3 h-3" />}
                                  <span>{opt.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}

                    {/* Compact Spotting / Flow drawer on Non-Period Days */}
                    {!isPeriodContext &&
                      (showNonPeriodFlow || draftFlow !== 'none' ? (
                        renderFlowBlock()
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowNonPeriodFlow(true)}
                          className="w-full h-10 rounded-2xl bg-[#0A0A0F] hover:bg-zinc-900 border border-white/[0.08] px-3.5 flex items-center justify-between text-xs text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                        >
                          <span>Spotting or unexpected bleeding?</span>
                          <span className="text-[#fda4af] font-semibold">Log flow</span>
                        </button>
                      ))}
                  </>
                );
              })()}

              {/* Daily Note */}
              <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-2.5">
                <p className="text-xs font-bold text-white uppercase tracking-wider">Daily Note</p>
                <TextInput
                  maxLength={500}
                  value={draftNote}
                  onChange={(e) => {
                    setSavedNotice(false);
                    setDraftNote(e.target.value);
                  }}
                  placeholder="Energy, cravings, medication, or how your body feels..."
                />
              </div>

              {/* Save Daily Entry */}
              <div className="space-y-2">
                {savedNotice && (
                  <p className="text-center text-xs font-medium text-[#5eead4]">
                    Saved daily entry for {formatShort(selectedDate)}.
                  </p>
                )}
                <Button block loading={savingTrack} onClick={() => void handleSaveTrack()}>
                  Save Entry for {formatShort(selectedDate)}
                </Button>
              </div>
            </motion.div>
          )}

          {/* ─────────────────── TAB 4: ANALYSIS ─────────────────── */}
          {tab === 'analysis' && (
            <motion.div
              key="analysis"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={tween.base}
              className="space-y-5"
            >
              {/* Metrics Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-2xl bg-[#0A0A0F] border border-white/[0.08] p-3.5">
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] text-zinc-400">Average cycle</p>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[9px] font-semibold uppercase ${
                        summary.averages.predictionConfidence === 'high'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : summary.averages.predictionConfidence === 'medium'
                            ? 'bg-sky-500/15 text-sky-300'
                            : 'bg-white/[0.06] text-zinc-400'
                      }`}
                    >
                      {summary.averages.predictionConfidence}
                    </span>
                  </div>
                  <p className="mt-1 text-xl font-bold font-mono text-white">
                    {summary.averages.effectiveCycleLength}d
                    {summary.averages.cycleSpanMin !== null && summary.averages.cycleSpanMax !== null && (
                      <span className="ml-1.5 text-xs font-normal text-zinc-400">
                        ({summary.averages.cycleSpanMin}–{summary.averages.cycleSpanMax}d)
                      </span>
                    )}
                  </p>
                  <p className="text-[10px] text-zinc-500 mt-0.5">
                    {summary.averages.usedRollingCycleAverage
                      ? `${summary.averages.recentShiftDetected ? 'Adapted' : 'Weighted'} (${summary.averages.cycleSampleCount} cycles · ±${summary.averages.predictionUncertaintyDays}d)`
                      : summary.averages.cycleSampleCount === 1
                        ? `Blended (1 cycle + baseline · ±${summary.averages.predictionUncertaintyDays}d)`
                        : 'Baseline setting'}
                  </p>
                </div>
                <div className="rounded-2xl bg-[#0A0A0F] border border-white/[0.08] p-3.5">
                  <p className="text-[11px] text-zinc-400">Average period</p>
                  <p className="mt-1 text-xl font-bold font-mono text-[#fda4af]">
                    {summary.averages.effectivePeriodLength}d
                  </p>
                  <p className="text-[10px] text-zinc-500 mt-0.5">
                    {summary.averages.usedRollingPeriodAverage
                      ? `${summary.averages.periodSampleCount} logged · ${summary.averages.estimatedLutealLength}d luteal${summary.averages.usedPersonalLutealLength ? ' (learned)' : ''}`
                      : `Baseline · ${summary.averages.estimatedLutealLength}d luteal`}
                  </p>
                </div>
                <div className="rounded-2xl bg-[#0A0A0F] border border-white/[0.08] p-3.5">
                  <p className="text-[11px] text-zinc-400">Logged periods</p>
                  <p className="mt-1 text-xl font-bold font-mono text-white">{periods.length}</p>
                  <p className="text-[10px] text-zinc-500 mt-0.5">Add past cycles anytime</p>
                </div>
                <div className="rounded-2xl bg-[#0A0A0F] border border-white/[0.08] p-3.5">
                  <p className="text-[11px] text-zinc-400">Top symptom</p>
                  <p className="mt-1 text-base font-bold text-[#5eead4] truncate">
                    {phaseSymptomInsights[0] ? formatCycleTag(phaseSymptomInsights[0].tag) : '—'}
                  </p>
                  <p className="text-[10px] text-zinc-500 mt-0.5 truncate">
                    {phaseSymptomInsights[0]
                      ? `${phaseSymptomInsights[0].count}d${
                          phaseSymptomInsights[0].dominantPhase
                            ? ` · ${phaseSymptomInsights[0].dominantPhase}`
                            : ''
                        }`
                      : 'No symptoms logged'}
                  </p>
                </div>
              </div>

              {/* Stacked Visual Cycle Strips Comparison */}
              {cycleStrips.length > 0 && (
                <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-bold font-display text-white">Cycle Comparison</h4>
                    <span className="text-[10px] font-mono text-zinc-500">
                      Last {cycleStrips.length} {cycleStrips.length === 1 ? 'cycle' : 'cycles'}
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {cycleStrips.map((strip) => {
                      const periodPct = Math.round((strip.periodDays / strip.totalDays) * 100);
                      const folPct = Math.max(
                        0,
                        Math.round(((strip.fertileStartDay - 1 - strip.periodDays) / strip.totalDays) * 100)
                      );
                      const fertPct = Math.max(
                        4,
                        Math.round(((strip.fertileEndDay - strip.fertileStartDay + 1) / strip.totalDays) * 100)
                      );
                      const lutealPct = Math.max(0, 100 - periodPct - folPct - fertPct);
                      return (
                        <div key={strip.id} className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-medium text-zinc-200">
                              {formatShort(strip.startDate)}
                              {strip.isOngoing ? ' (Current)' : ''}
                            </span>
                            <span className="font-mono text-zinc-400">
                              {strip.periodDays}d period · {strip.totalDays}d cycle
                            </span>
                          </div>
                          <div className="h-2.5 w-full rounded-full bg-white/[0.05] overflow-hidden flex gap-[1px]">
                            <div
                              className="h-full bg-[#fb7185] rounded-l-full"
                              style={{ width: `${periodPct}%` }}
                              title={`${strip.periodDays}d period`}
                            />
                            {folPct > 0 && (
                              <div
                                className="h-full bg-[#38bdf8]/55"
                                style={{ width: `${folPct}%` }}
                                title="Follicular"
                              />
                            )}
                            <div
                              className="h-full bg-[#2dd4bf]"
                              style={{ width: `${fertPct}%` }}
                              title={`Fertile (Ov ~Day ${strip.ovulationDay})`}
                            />
                            {lutealPct > 0 && (
                              <div
                                className="h-full bg-[#c084fc]/45 rounded-r-full"
                                style={{ width: `${lutealPct}%` }}
                                title="Luteal"
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Phase-Aligned Symptom Patterns */}
              {phaseSymptomInsights.length > 0 && (
                <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[#fb7185]" />
                    <h4 className="text-sm font-bold font-display text-white">Phase-Aligned Symptoms</h4>
                  </div>
                  <div className="space-y-2.5">
                    {phaseSymptomInsights.map((item) => {
                      const pct = Math.max(15, Math.round((item.count / phaseSymptomInsights[0].count) * 100));
                      const daySpan =
                        item.minDay !== null && item.maxDay !== null
                          ? item.minDay === item.maxDay
                            ? `Day ${item.minDay}`
                            : `Days ${item.minDay}–${item.maxDay}`
                          : null;
                      return (
                        <div key={item.tag} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-zinc-200 font-medium truncate">
                                {formatCycleTag(item.tag)}
                              </span>
                              {(daySpan || item.dominantPhase) && (
                                <span className="px-2 py-0.5 rounded-full bg-white/[0.05] text-[10px] text-zinc-400 truncate">
                                  {[daySpan, item.dominantPhase].filter(Boolean).join(' · ')}
                                </span>
                              )}
                            </div>
                            <span className="font-mono text-zinc-400 shrink-0">
                              {item.count} {item.count === 1 ? 'day' : 'days'}
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#fb7185]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Cross-Metric Health Context per Cycle Phase */}
              {crossMetricStats.length > 0 && (
                <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3">
                  <div>
                    <h4 className="text-sm font-bold font-display text-white">Health Across Your Cycle</h4>
                    <p className="text-[11px] text-zinc-400">
                      Average sleep, water goal hits &amp; activity logged per cycle phase.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {crossMetricStats.map((st) => {
                      const guide = CYCLE_PHASES_GUIDE.find((g) => g.phase === st.phase);
                      return (
                        <div
                          key={st.phase}
                          className="rounded-2xl bg-black/70 border border-white/[0.06] p-3 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="flex items-center gap-1.5 text-xs font-semibold"
                              style={{ color: guide?.accentHex ?? '#fda4af' }}
                            >
                              <CyclePhaseIcon phase={st.phase} className="w-3.5 h-3.5" />
                              <span>{guide?.shortName ?? st.phase}</span>
                            </span>
                            <span className="text-[10px] font-mono text-zinc-500">
                              {st.daysCount} {st.daysCount === 1 ? 'day' : 'days'}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono">
                            <span className="text-zinc-300">
                              Sleep:{' '}
                              <strong className="text-white">
                                {st.avgSleepMinutes !== null ? formatSleepDuration(st.avgSleepMinutes) : '—'}
                              </strong>
                            </span>
                            <span className="text-zinc-300">
                              Water:{' '}
                              <strong className="text-white">
                                {st.waterGoalHitPct !== null ? `${st.waterGoalHitPct}% goal` : '—'}
                              </strong>
                            </span>
                            <span className="text-zinc-300">
                              Steps:{' '}
                              <strong className="text-white">
                                {st.avgSteps !== null ? st.avgSteps.toLocaleString() : '—'}
                              </strong>
                            </span>
                            <span className="text-zinc-300">
                              Weight:{' '}
                              <strong className="text-white">
                                {st.avgWeight !== null ? `${st.avgWeight}${weightUnit}` : '—'}
                              </strong>
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Cycle Notes & Symptom Log Search */}
              {logs.length > 0 && (!readOnly || settings.shareSymptomsWithPartner !== false) && (
                <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-bold font-display text-white">Notes &amp; Symptom Log</h4>
                    <span className="text-[10px] font-mono text-zinc-500">{filteredLogs.length} entries</span>
                  </div>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={logSearchQuery}
                      onChange={(e) => setLogSearchQuery(e.target.value)}
                      placeholder="Search notes, flow, or symptoms..."
                      className="w-full h-10 rounded-xl bg-black border border-white/10 pl-8 pr-3 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#fb7185]/60"
                    />
                  </div>
                  {searchableTags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setLogTagFilter('all')}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                          logTagFilter === 'all'
                            ? 'bg-white text-zinc-950 border-white font-semibold'
                            : 'bg-black/60 text-zinc-400 border-white/10 hover:text-white'
                        }`}
                      >
                        All
                      </button>
                      {searchableTags.map((tag) => {
                        const active = logTagFilter === tag;
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => setLogTagFilter(active ? 'all' : tag)}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#fb7185]/20 text-[#fda4af] border-[#fb7185]/45 font-semibold'
                                : 'bg-black/60 text-zinc-400 border-white/10 hover:text-white'
                            }`}
                          >
                            {formatCycleTag(tag)}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {filteredLogs.length === 0 ? (
                    <p className="text-xs text-zinc-500 py-2">No matching cycle logs found.</p>
                  ) : (
                    <ul className="space-y-2 max-h-60 overflow-y-auto no-scrollbar">
                      {filteredLogs.slice(0, 20).map((entry) => (
                        <li
                          key={entry.id}
                          className="rounded-2xl bg-black/60 border border-white/[0.06] px-3 py-2.5 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <button
                              type="button"
                              onClick={() => {
                                onSelectDate(entry.date);
                                setTab('cycle');
                              }}
                              className="font-semibold text-[#fda4af] hover:underline cursor-pointer"
                            >
                              {formatShort(entry.date)}
                            </button>
                            {entry.flow !== 'none' && (
                              <span className="px-2 py-0.5 rounded-full bg-[#fb7185]/15 text-[10px] font-medium text-[#fda4af]">
                                {FLOW_LABELS[entry.flow]}
                              </span>
                            )}
                          </div>
                          {entry.symptoms.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {entry.symptoms.map((tag) => (
                                <span
                                  key={tag}
                                  className="px-2 py-0.5 rounded-md bg-white/[0.05] text-[10px] text-zinc-300"
                                >
                                  {formatCycleTag(tag)}
                                </span>
                              ))}
                            </div>
                          )}
                          {entry.note.trim() && (
                            <p className="text-xs text-zinc-300 italic leading-snug">{entry.note}</p>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* Cycle History List */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold font-display text-white">Cycle History</h4>
                  <span className="text-[11px] font-mono text-zinc-500">
                    {summary.cycleHistory.length} {summary.cycleHistory.length === 1 ? 'entry' : 'entries'}
                  </span>
                </div>

                {summary.cycleHistory.length === 0 ? (
                  <p className="rounded-2xl border border-white/[0.06] bg-[#0A0A0F] p-5 text-xs text-zinc-500 text-center">
                    No periods logged yet. Head to Calendar to add older dates or start tracking from Cycle.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {summary.cycleHistory.map((entry) => {
                      const isEditing = editingId === entry.id;
                      const isConfirmDelete = confirmDeleteId === entry.id;
                      return (
                        <div
                          key={entry.id}
                          className="rounded-2xl border border-white/[0.08] bg-[#0A0A0F] p-3.5 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-white">
                                {formatShort(entry.startDate)} – {formatShort(entry.endDate)}
                              </p>
                              <p className="text-[11px] font-mono text-zinc-400">
                                {entry.periodDays !== null ? `${entry.periodDays}d flow` : 'Ongoing'}
                                {entry.cycleLengthDays !== null ? ` · ${entry.cycleLengthDays}-day cycle` : ''}
                              </p>
                            </div>
                            {!readOnly && !isEditing && (
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingId(entry.id);
                                    setEditStart(entry.startDate);
                                    setEditEnd(entry.endDate ?? '');
                                    setEditError(null);
                                    setConfirmDeleteId(null);
                                  }}
                                  aria-label="Edit period dates"
                                  className="w-10 h-10 rounded-xl flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                {isConfirmDelete ? (
                                  <button
                                    type="button"
                                    disabled={historyBusyId === entry.id}
                                    onClick={() => void removePeriod(entry.id)}
                                    className="min-h-[40px] px-3 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-500 disabled:opacity-50 cursor-pointer"
                                  >
                                    {historyBusyId === entry.id ? 'Deleting…' : 'Confirm'}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(entry.id)}
                                    aria-label="Delete period"
                                    className="w-10 h-10 rounded-xl flex items-center justify-center text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>

                          {!readOnly && isEditing && (
                            <div className="space-y-2.5 border-t border-white/[0.06] pt-2.5">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <DuoDatePicker
                                  label="Start date"
                                  value={editStart}
                                  onChange={(val) => setEditStart(val)}
                                />
                                <DuoDatePicker
                                  label="End date"
                                  placeholder="Ongoing"
                                  clearable
                                  value={editEnd}
                                  onChange={(val) => setEditEnd(val)}
                                />
                              </div>
                              <InlineError message={editError} />
                              <div className="flex items-center justify-end gap-2">
                                <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                                  Cancel
                                </Button>
                                <Button
                                  size="sm"
                                  loading={historyBusyId === entry.id}
                                  onClick={() => void saveHistoryEdit(entry.id)}
                                >
                                  Save Dates
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </motion.div>
          )}
          </AnimatePresence>
        </div>
      </main>

      {/* Nested Cycle Settings Sheet (owner only) */}
      {!readOnly && (
        <CycleSettingsSheet
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          settings={settings}
          summary={summary}
          onSave={onUpdateCycleSettings}
        />
      )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
