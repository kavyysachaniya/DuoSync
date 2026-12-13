import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  BarChart3,
  Calendar as CalendarIcon,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Droplet,
  Pencil,
  Plus,
  SlidersHorizontal,
  Smile,
  Sparkles,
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
  computeCycleSummary,
  formatCycleTag,
  validatePeriodRange,
  type CycleBundle,
  type CycleFlow,
  type CyclePhase,
  type CycleSettingsData,
} from '../../../shared/cycle';
import { useBackLayer } from '../../design/backStack';
import { spring } from '../../design/motion';
import { Button, InlineError, TextInput } from '../ui';
import { DuoDatePicker } from '../ui/DuoDatePicker';
import { CyclePastPeriodForm } from './CyclePastPeriodForm';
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

  const [tab, setTab] = useState<CycleStudioTab>(initialTab);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [phaseLearnOpen, setPhaseLearnOpen] = useState(false);
  const [expandedPhase, setExpandedPhase] = useState<CyclePhase | null>(null);
  const [showPastForm, setShowPastForm] = useState(false);
  const [calMonth, setCalMonth] = useState(() => parseMonth(selectedDate || todayDate));
  const [periodBusy, setPeriodBusy] = useState(false);

  // Track tab draft state for selectedDate
  const selectedDayLog = useMemo(
    () => logs.find((l) => l.date === selectedDate) ?? null,
    [logs, selectedDate]
  );
  const [draftFlow, setDraftFlow] = useState<CycleFlow>('none');
  const [draftSymptoms, setDraftSymptoms] = useState<string[]>([]);
  const [draftNote, setDraftNote] = useState('');
  const [savingTrack, setSavingTrack] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  // History edit/delete state in Analysis tab
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [historyBusyId, setHistoryBusyId] = useState<string | null>(null);

  const handleClose = () => {
    if (selectedDate > todayDate) {
      onSelectDate(todayDate);
    }
    onClose();
  };

  useBackLayer(open, handleClose, !savingTrack);

  useEffect(() => {
    if (!open) return;
    setTab(readOnly && initialTab === 'track' ? 'cycle' : initialTab);
    setCalMonth(parseMonth(selectedDate || todayDate));
    setPhaseLearnOpen(false);
    setShowPastForm(false);
    setEditingId(null);
    setEditError(null);
    setConfirmDeleteId(null);
  }, [open, initialTab, readOnly]);

  useEffect(() => {
    if (!open) return;
    setDraftFlow(selectedDayLog?.flow ?? 'none');
    setDraftSymptoms(selectedDayLog?.symptoms ?? []);
    setDraftNote(selectedDayLog?.note ?? '');
    setSavedNotice(false);
  }, [open, selectedDate, selectedDayLog]);

  // Body scroll lock while full-screen modal is open
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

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
  const isOngoingActive = Boolean(
    activePeriod && activePeriod.endDate === null && selectedDate >= activePeriod.startDate
  );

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

  const symptomCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of logs) {
      for (const s of l.symptoms) {
        counts.set(s, (counts.get(s) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
  }, [logs]);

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
      if (isOngoingActive && activePeriod) {
        await onEndPeriod(activePeriod.id, selectedDate);
      } else if (!selectedDayPeriod) {
        await onStartPeriod(selectedDate, null);
      }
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

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="cycle-fullscreen-studio"
          role="dialog"
          aria-modal="true"
          aria-label="Cycle & Period Studio"
          initial={{ opacity: 0, scale: 0.96, y: 18 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 18 }}
          transition={spring.sheet}
          className="fixed inset-0 z-50 bg-black text-zinc-100 flex flex-col overflow-hidden"
          style={{ paddingTop: 'var(--sat)', paddingBottom: 'var(--sab)' }}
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
                      setTab('analysis');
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
                <span className="px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/[0.08] text-[10px] font-medium text-zinc-400">
                  View only
                </span>
              )}
            </div>
          </header>

          {/* Top Sliding Segmented Control Synced with Card Launcher */}
          <nav
            aria-label="Cycle navigation"
            className="shrink-0 px-3 sm:px-5 py-2.5 border-b border-white/[0.08] bg-black/95"
          >
            <div
              className={`relative mx-auto max-w-md bg-[#0A0A0F] border border-white/10 rounded-full p-1 grid ${
                readOnly ? 'grid-cols-3' : 'grid-cols-4'
              } items-center overflow-hidden`}
            >
              <motion.div
                initial={false}
                className="absolute top-1 bottom-1 rounded-full bg-white shadow-sm pointer-events-none"
                style={{
                  width: readOnly ? 'calc((100% - 8px) / 3)' : 'calc((100% - 8px) / 4)',
                  left: '4px',
                }}
                animate={{
                  x:
                    tab === 'cycle'
                      ? '0%'
                      : tab === 'calendar'
                        ? '100%'
                        : !readOnly && tab === 'track'
                          ? '200%'
                          : readOnly
                            ? '200%'
                            : '300%',
                }}
                transition={spring.pill}
              />

              <button
                type="button"
                onClick={() => setTab('cycle')}
                className={`relative min-h-[38px] rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors z-10 cursor-pointer ${
                  tab === 'cycle' ? 'text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Droplet className="w-3.5 h-3.5 shrink-0" />
                <span>Cycle</span>
              </button>

              <button
                type="button"
                onClick={() => setTab('calendar')}
                className={`relative min-h-[38px] rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors z-10 cursor-pointer ${
                  tab === 'calendar' ? 'text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <CalendarIcon className="w-3.5 h-3.5 shrink-0" />
                <span>Calendar</span>
              </button>

              {!readOnly && (
                <button
                  type="button"
                  onClick={() => setTab('track')}
                  className={`relative min-h-[38px] rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors z-10 cursor-pointer ${
                    tab === 'track' ? 'text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>Track</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setTab('analysis')}
                className={`relative min-h-[38px] rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors z-10 cursor-pointer ${
                  tab === 'analysis' ? 'text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                <span>Analysis</span>
              </button>
            </div>
          </nav>

          {/* Main Scrollable Content */}
          <main className="flex-1 overflow-y-auto px-4 pt-4 pb-10">
        <div className="mx-auto max-w-xl space-y-5">
          {/* ─────────────────── TAB 1: CYCLE ─────────────────── */}
          {tab === 'cycle' && (
            <>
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
                  <Sparkles className="w-3.5 h-3.5" />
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
              {phaseLearnOpen && (
                <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3">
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
                </div>
              )}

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
                <div className="space-y-2.5">
                  <div className="rounded-2xl bg-[#0A0A0F] border border-white/[0.08] p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-white">
                        Logged for {formatShort(selectedDate)}
                      </p>
                      {selectedDayFlow !== 'none' && (
                        <span className="px-2 py-0.5 rounded-full bg-[#fb7185]/20 border border-[#fb7185]/40 text-[10px] font-semibold text-[#fda4af]">
                          Flow: {FLOW_LABELS[selectedDayFlow]}
                        </span>
                      )}
                    </div>
                    {selectedDayTags.length > 0 ? (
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
                    {selectedDayLog?.note && (
                      <p className="text-xs text-zinc-300 italic border-l-2 border-[#fb7185]/50 pl-2.5">
                        {selectedDayLog.note}
                      </p>
                    )}
                  </div>

                  <div className="rounded-2xl bg-[#0A0A0F] border border-white/[0.06] p-3">
                    <p className="text-[11px] font-semibold text-[#5eead4]">Partner Support Tip</p>
                    <p className="mt-0.5 text-xs text-zinc-400 leading-relaxed">{summary.partnerHint}</p>
                  </div>
                </div>
              )}

              {/* Quick Start / End Period & Past Dates Bar */}
              {!readOnly && (
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={periodBusy || selectedDate > todayDate || Boolean(selectedDayPeriod && !isOngoingActive)}
                    onClick={() => void handleQuickStartOrEnd()}
                    className={`h-11 rounded-2xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-45 ${
                      isOngoingActive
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
                          : isOngoingActive
                            ? `End Period (${formatShort(selectedDate)})`
                            : selectedDayPeriod
                              ? 'Period Logged'
                              : `Start Period (${formatShort(selectedDate)})`}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setTab('analysis');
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

                        {isOpen && (
                          <div className="px-3.5 pb-3.5 pt-0 space-y-2 border-t border-white/[0.06] mt-0.5 pt-2.5">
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
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            </>
          )}

          {/* ─────────────────── TAB 2: CALENDAR ─────────────────── */}
          {tab === 'calendar' && (
            <>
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

              {/* Selected Date Inspector & Old Period Quick Add */}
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

                {!readOnly && selectedDate <= todayDate && (
                  <div className="pt-1 space-y-2.5">
                    {!selectedDayPeriod && (
                      <CyclePastPeriodForm
                        compact
                        periods={periods}
                        defaultStartDate={selectedDate}
                        defaultPeriodLength={settings.averagePeriodLength}
                        todayDate={todayDate}
                        onStartPeriod={onStartPeriod}
                      />
                    )}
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
            </>
          )}

          {/* ─────────────────── TAB 3: TRACK (+) ─────────────────── */}
          {tab === 'track' && !readOnly && (
            <>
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
              </div>

              {/* Flow Intensity */}
              <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-2.5">
                <p className="text-xs font-bold text-white uppercase tracking-wider">Period Flow</p>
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

              {/* Categorized Symptoms, Mood & Energy */}
              {CYCLE_TRACK_CATEGORIES.map((category) => (
                <div
                  key={category.id}
                  className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-white uppercase tracking-wider">
                      {category.title}
                    </p>
                    {category.id === 'physical' && (
                      <span className="text-[11px] font-mono text-zinc-500">
                        {draftSymptoms.length}/16 selected
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {category.options.map((opt) => {
                      const active = draftSymptoms.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => toggleSymptom(opt.id)}
                          className={`min-h-[40px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                            active
                              ? category.id === 'mood'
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
              ))}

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
            </>
          )}

          {/* ─────────────────── TAB 4: ANALYSIS ─────────────────── */}
          {tab === 'analysis' && (
            <>
              {/* Metrics Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-2xl bg-[#0A0A0F] border border-white/[0.08] p-3.5">
                  <p className="text-[11px] text-zinc-400">Average cycle</p>
                  <p className="mt-1 text-xl font-bold font-mono text-white">
                    {summary.averages.effectiveCycleLength}d
                  </p>
                  <p className="text-[10px] text-zinc-500 mt-0.5">
                    {summary.averages.usedRollingCycleAverage
                      ? `Weighted (${summary.averages.cycleSampleCount} cycles${
                          summary.averages.cycleVariabilityDays !== null
                            ? `, ±${summary.averages.cycleVariabilityDays}d var`
                            : ''
                        })`
                      : summary.averages.cycleSampleCount === 1
                        ? 'Blended from 1 cycle + baseline'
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
                      ? `From ${summary.averages.periodSampleCount} logged periods`
                      : 'Baseline setting'}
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
                    {symptomCounts[0] ? formatCycleTag(symptomCounts[0][0]) : '—'}
                  </p>
                  <p className="text-[10px] text-zinc-500 mt-0.5">
                    {symptomCounts[0]
                      ? `${symptomCounts[0][1]} ${symptomCounts[0][1] === 1 ? 'day' : 'days'} logged`
                      : 'No symptoms logged yet'}
                  </p>
                </div>
              </div>

              {/* Recurring Symptoms Breakdown */}
              {symptomCounts.length > 0 && (
                <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[#fb7185]" />
                    <h4 className="text-sm font-bold font-display text-white">Symptom Patterns</h4>
                  </div>
                  <div className="space-y-2">
                    {symptomCounts.map(([tag, count]) => {
                      const pct = Math.max(15, Math.round((count / symptomCounts[0][1]) * 100));
                      return (
                        <div key={tag} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-zinc-200 font-medium">{formatCycleTag(tag)}</span>
                            <span className="font-mono text-zinc-400">
                              {count} {count === 1 ? 'day' : 'days'}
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

              {/* Add Old Period Section */}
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
                    No periods logged yet. Tap &ldquo;Add an older period date range&rdquo; above or start tracking from Cycle.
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
            </>
          )}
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
    </AnimatePresence>
  );
};
