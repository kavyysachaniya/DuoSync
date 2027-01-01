import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bed,
  Calendar,
  Check,
  Clock,
  Droplets,
  Eye,
  EyeOff,
  Footprints,
  Moon,
  NotebookText,
  Scale,
  SlidersHorizontal,
  Sparkles,
  Sun,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { useBackLayer } from '../design/backStack';
import { accentHex } from '../design/accent';
import { useMediaQuery, useScrollLock } from '../design/hooks';
import {
  CycleBundle,
  CycleFlow,
  CycleSettingsData,
  FitnessAppId,
  formatSleepDuration,
  getLastNDates,
  HealthLogDoc,
  PartnerProfileView,
} from '../types';
import {
  buildHealthTimelineDates,
  computeSleepWindowMinutes,
  formatCompactSleep,
  formatCompactSteps,
} from '../../shared/healthTimeline';
import { CircularProgressRing } from './CircularProgressRing';
import { DuoDatePicker } from './ui/DuoDatePicker';
import { DuoTimeField } from './ui/DuoTimeField';
import { Sheet } from './ui';
import { ScreenHeader } from './shared';
import { ScrollableTrendBars } from './health/ScrollableTrendBars';
import { PeriodTrackerCard } from './health/PeriodTrackerCard';

interface HealthDashboardProps {
  profile: PartnerProfileView;
  /** Viewing your partner's dashboard: values visible, editing controls hidden (the server refuses edits). */
  readOnly?: boolean;
  selectedDate: string;
  todayDate: string;
  onSelectDate: (date: string) => void;
  logsByDate: Record<string, HealthLogDoc>;
  onSaveHealthLog: (
    date: string,
    updates: Partial<Pick<HealthLogDoc, 'weight' | 'steps' | 'sleepMinutes' | 'waterMl' | 'note'>>
  ) => Promise<boolean | void>;
  onUpdateProfileGoals: (goals: {
    name: string;
    weightUnit: 'kg' | 'lbs';
    targetWeight: number;
    startWeight: number;
    stepsGoal: number;
    sleepGoalMinutes: number;
    waterGoalMl: number;
    fitnessApp: FitnessAppId;
  }) => Promise<boolean | void>;
  cycle?: CycleBundle | null;
  onStartPeriod?: (startDate: string, endDate?: string | null) => Promise<unknown>;
  onEndPeriod?: (id: string, endDate: string) => Promise<unknown>;
  onUpdatePeriod?: (id: string, input: { startDate?: string; endDate?: string | null }) => Promise<unknown>;
  onDeletePeriod?: (id: string) => Promise<unknown>;
  onSaveCycleDaily?: (
    date: string,
    updates: { flow?: CycleFlow; symptoms?: string[]; note?: string }
  ) => Promise<unknown>;
  onUpdateCycleSettings?: (updates: Partial<CycleSettingsData>) => Promise<unknown>;
  onSendCareCheckin?: (message?: string) => Promise<unknown>;
  openCycleToken?: number;
}

function calculateWeightProgress(
  currentWeight: number,
  startWeight: number,
  targetWeight: number
): number {
  if (!currentWeight || currentWeight <= 0) return 0;
  if (!targetWeight || targetWeight <= 0) return 100;
  if (Math.abs(currentWeight - targetWeight) < 0.05) return 100;

  const totalDelta = Math.abs(startWeight - targetWeight);
  if (totalDelta < 0.1) {
    const ratio = 1 - Math.abs(currentWeight - targetWeight) / targetWeight;
    return Math.max(10, Math.min(100, Math.round(ratio * 100)));
  }

  // Weight loss goal
  if (targetWeight < startWeight) {
    if (currentWeight <= targetWeight) return 100;
    if (currentWeight >= startWeight) return 5;
    const progressed = startWeight - currentWeight;
    return Math.max(5, Math.min(100, Math.round((progressed / totalDelta) * 100)));
  }

  // Weight gain goal
  if (currentWeight >= targetWeight) return 100;
  if (currentWeight <= startWeight) return 5;
  const progressed = currentWeight - startWeight;
  return Math.max(5, Math.min(100, Math.round((progressed / totalDelta) * 100)));
}

/** Fills the half of a card where your own view has its inputs. */
const WeekSummary: React.FC<{ rows: [string, string][] }> = ({ rows }) => (
  <div className="w-1/2 flex-1 min-w-0">
    <p className="pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">7-day summary</p>
    <dl className="divide-y divide-white/[0.06]">
      {rows.map(([term, value]) => (
        <div key={term} className="flex min-h-[28px] [@media(max-height:600px)]:min-h-6 items-center justify-between gap-2">
          <dt className="min-w-0 truncate text-[11px] text-zinc-400">{term}</dt>
          <dd className="shrink-0 font-mono text-sm font-bold tabular-nums text-white">{value}</dd>
        </div>
      ))}
    </dl>
  </div>
);

export const HealthDashboard: React.FC<HealthDashboardProps> = ({
  profile,
  readOnly = false,
  selectedDate,
  todayDate,
  onSelectDate,
  logsByDate,
  onSaveHealthLog,
  onUpdateProfileGoals,
  cycle = null,
  onStartPeriod = async () => {},
  onEndPeriod = async () => {},
  onUpdatePeriod = async () => {},
  onDeletePeriod = async () => {},
  onSaveCycleDaily = async () => {},
  onUpdateCycleSettings = async () => {},
  onSendCareCheckin,
  openCycleToken = 0,
}) => {
  const currentLog = logsByDate[selectedDate];

  // Local controlled inputs synced with selectedDate's log
  const [weightInput, setWeightInput] = useState<string>('');
  const [stepsInput, setStepsInput] = useState<string>('');
  const [sleepHoursInput, setSleepHoursInput] = useState<string>('');
  const [sleepMinsInput, setSleepMinsInput] = useState<string>('');
  const [sleepInputMode, setSleepInputMode] = useState<'duration' | 'bedtime'>(() => {
    try {
      return localStorage.getItem('duosync_sleep_input_mode') === 'bedtime' ? 'bedtime' : 'duration';
    } catch {
      return 'duration';
    }
  });
  const [sleepBedTime, setSleepBedTime] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('duosync_sleep_bedtime');
      return saved && /^([01]\d|2[0-3]):[0-5]\d$/.test(saved) ? saved : '23:00';
    } catch {
      return '23:00';
    }
  });
  const [sleepWakeTime, setSleepWakeTime] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('duosync_sleep_waketime');
      return saved && /^([01]\d|2[0-3]):[0-5]\d$/.test(saved) ? saved : '07:00';
    } catch {
      return '07:00';
    }
  });
  const [waterInput, setWaterInput] = useState<string>('');
  const [noteInput, setNoteInput] = useState<string>('');

  const [savingField, setSavingField] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const liveValuesRef = useRef({
    weight: currentLog?.weight ?? 0,
    steps: currentLog?.steps ?? 0,
    sleepMinutes: currentLog?.sleepMinutes ?? 0,
    waterMl: currentLog?.waterMl ?? 0,
  });
  const pendingCountRef = useRef({ weight: 0, steps: 0, sleep: 0, water: 0 });
  const saveSeqRef = useRef({ weight: 0, steps: 0, sleep: 0, water: 0 });
  const prevContextRef = useRef(`${profile.slot}:${selectedDate}`);

  // Goals customization drawer state
  const [isGoalsOpen, setIsGoalsOpen] = useState(false);
  const [previewSummary, setPreviewSummary] = useState(false);
  const [localOpenCycleToken, setLocalOpenCycleToken] = useState(0);
  useEffect(() => {
    setPreviewSummary(false);
  }, [profile.slot]);
  const effectiveReadOnly = readOnly || previewSummary;
  useBackLayer(isGoalsOpen && !readOnly, () => setIsGoalsOpen(false), savingField !== 'goals');
  useScrollLock(isGoalsOpen && !readOnly);

  useEffect(() => {
    if (!isGoalsOpen || readOnly) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && savingField !== 'goals') setIsGoalsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isGoalsOpen, readOnly, savingField]);
  const [goalName, setGoalName] = useState(profile.name);
  const [goalWeightUnit, setGoalWeightUnit] = useState<'kg' | 'lbs'>(profile.weightUnit);
  const [goalTargetWeight, setGoalTargetWeight] = useState(String(profile.targetWeight));
  const [goalStartWeight, setGoalStartWeight] = useState(String(profile.startWeight));
  const [goalSteps, setGoalSteps] = useState(String(profile.stepsGoal));
  const [goalSleepHours, setGoalSleepHours] = useState(
    String(Math.floor(profile.sleepGoalMinutes / 60))
  );
  const [goalSleepMins, setGoalSleepMins] = useState(
    String(profile.sleepGoalMinutes % 60)
  );
  const [goalWaterMl, setGoalWaterMl] = useState(String(profile.waterGoalMl));

  useEffect(() => {
    const ctxKey = `${profile.slot}:${selectedDate}`;
    const ctxChanged = prevContextRef.current !== ctxKey;
    prevContextRef.current = ctxKey;
    if (ctxChanged || pendingCountRef.current.weight === 0) {
      liveValuesRef.current.weight = currentLog?.weight ?? 0;
      setWeightInput(currentLog?.weight ? String(currentLog.weight) : '');
    }
    if (ctxChanged || pendingCountRef.current.steps === 0) {
      liveValuesRef.current.steps = currentLog?.steps ?? 0;
      setStepsInput(currentLog?.steps ? String(currentLog.steps) : '');
    }
    if (ctxChanged || pendingCountRef.current.sleep === 0) {
      const mins = currentLog?.sleepMinutes ?? 0;
      liveValuesRef.current.sleepMinutes = mins;
      setSleepHoursInput(mins > 0 ? String(Math.floor(mins / 60)) : '');
      setSleepMinsInput(mins > 0 ? String(mins % 60) : '');
    }
    if (ctxChanged || pendingCountRef.current.water === 0) {
      liveValuesRef.current.waterMl = currentLog?.waterMl ?? 0;
      setWaterInput(currentLog?.waterMl ? String(currentLog.waterMl) : '');
    }
    setNoteInput(currentLog?.note ?? '');
  }, [
    selectedDate,
    profile.slot,
    currentLog?.weight,
    currentLog?.steps,
    currentLog?.sleepMinutes,
    currentLog?.waterMl,
    currentLog?.note,
  ]);

  useEffect(() => {
    setGoalName(profile.name);
    setGoalWeightUnit(profile.weightUnit);
    setGoalTargetWeight(String(profile.targetWeight));
    setGoalStartWeight(String(profile.startWeight));
    setGoalSteps(String(profile.stepsGoal));
    setGoalSleepHours(String(Math.floor(profile.sleepGoalMinutes / 60)));
    setGoalSleepMins(String(profile.sleepGoalMinutes % 60));
    setGoalWaterMl(String(profile.waterGoalMl));
  }, [profile]);

  const showSavedFeedback = (label: string) => {
    setSavedToast(label);
    setTimeout(() => {
      setSavedToast((prev) => (prev === label ? null : prev));
    }, 1800);
  };

  // Daily Notes sheet state & chronological records (newest first)
  const [isNotesOpen, setIsNotesOpen] = useState(false);
  const dailyNotes = useMemo(() => {
    return Object.values(logsByDate)
      .filter((l) => Boolean(l.note && l.note.trim().length > 0))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [logsByDate]);

  // Continuous horizontal timeline: shows 5 dates per view on top strip and 7 bars per view in trends
  const { dateStrip, trendDates } = useMemo(
    () => buildHealthTimelineDates(todayDate, selectedDate, Object.keys(logsByDate)),
    [todayDate, selectedDate, logsByDate]
  );

  // Selected date formatted: e.g. "Nov 20" (format: MMM d)
  const selectedDateDisplay = useMemo(() => {
    if (!selectedDate) return '';
    const d = new Date(`${selectedDate}T12:00:00`);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }, [selectedDate]);

  const [selectionMeta, setSelectionMeta] = useState<{ source: 'top' | 'bar'; seq: number }>({
    source: 'top',
    seq: 0,
  });
  const handleSelectDate = (date: string, source: 'top' | 'bar' = 'top') => {
    setSelectionMeta((prev) => ({ source, seq: prev.seq + 1 }));
    onSelectDate(date);
  };

  const dateStripRef = useRef<HTMLDivElement | null>(null);
  const selectedPillRef = useRef<HTMLButtonElement | null>(null);
  const hasCenteredStripRef = useRef(false);

  // Horizontally center selected date in the 5-date top strip without shifting page scroll
  useEffect(() => {
    const container = dateStripRef.current;
    const pill = selectedPillRef.current;
    if (!container || !pill) return;
    const isInitial = !hasCenteredStripRef.current;
    hasCenteredStripRef.current = true;
    const raf = requestAnimationFrame(() => {
      if (container.clientWidth === 0) return;
      const targetLeft = Math.max(0, pill.offsetLeft - (container.clientWidth - pill.offsetWidth) / 2);
      container.scrollTo({
        left: targetLeft,
        behavior: isInitial ? 'auto' : 'smooth',
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [selectedDate, dateStrip.length]);

  useEffect(() => {
    const container = dateStripRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    let lastWidth = container.clientWidth;
    const observer = new ResizeObserver(() => {
      const nextWidth = container.clientWidth;
      if (nextWidth > 0 && nextWidth !== lastWidth) {
        lastWidth = nextWidth;
        const pill = selectedPillRef.current;
        if (pill) {
          const targetLeft = Math.max(0, pill.offsetLeft - (nextWidth - pill.offsetWidth) / 2);
          container.scrollTo({ left: targetLeft, behavior: 'auto' });
        }
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [selectedDate]);

  // The detail cards are all the same size, so one is measured for all four rings.
  const shortScreen = useMediaQuery('(max-height: 740px)');
  const [cardBox, setCardBox] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const card = document.getElementById('card-weight');
    if (!card) return;
    const observer = new ResizeObserver(() => setCardBox({ width: card.clientWidth, height: card.clientHeight }));
    observer.observe(card);
    return () => observer.disconnect();
  }, []);
  // The height left beside a base-size ring is split: 40% makes the ring bigger, 60% stays with the 7-day bars.
  // The ring never takes more than is free, or more than its half of the card.
  const baseRing = shortScreen ? 96 : 116;
  const padding = shortScreen ? 24 : 32;
  const otherRows = padding + 22 + 36 + (shortScreen ? 4 : 16); // padding, header, bar labels, ring row spacing
  const spare = Math.max(0, cardBox.height - otherRows - baseRing);
  const widest = Math.max(baseRing, Math.floor((cardBox.width - padding) / 2) - 2);
  const ringSize = Math.round(Math.min(baseRing + spare * 0.4, widest, 200));
  const cardRing = { size: ringSize, strokeWidth: Math.round(ringSize * 0.164) / 2 };

  // Tapping a ring brings up its card and outlines it for a moment.
  const [focusedCard, setFocusedCard] = useState<string | null>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(focusTimer.current), []);
  const openCard = (cardId: string) => {
    // Cards come in screen-high pairs, so the pair is scrolled to and both stay whole.
    document.getElementById(cardId)?.parentElement?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setFocusedCard(cardId);
    clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => setFocusedCard(null), 1800);
  };
  const outline = (cardId: string, ring: string) => (focusedCard === cardId ? `ring-2 ring-inset ${ring}` : '');

  // 7-day trend window ending on selectedDate
  const sevenDayDates = getLastNDates(7, selectedDate);

  // Selected day values & percentages
  const loggedWeight = currentLog?.weight ?? 0;
  const loggedSteps = currentLog?.steps ?? 0;
  const loggedSleepMinutes = currentLog?.sleepMinutes ?? 0;
  const loggedWaterMl = currentLog?.waterMl ?? 0;

  const weightPct = calculateWeightProgress(
    loggedWeight,
    profile.startWeight,
    profile.targetWeight
  );
  const stepsPct =
    profile.stepsGoal > 0 ? Math.min(100, Math.round((loggedSteps / profile.stepsGoal) * 100)) : 0;
  const sleepPct =
    profile.sleepGoalMinutes > 0
      ? Math.min(100, Math.round((loggedSleepMinutes / profile.sleepGoalMinutes) * 100))
      : 0;
  const waterPct =
    profile.waterGoalMl > 0
      ? Math.min(100, Math.round((loggedWaterMl / profile.waterGoalMl) * 100))
      : 0;

  // Handlers
  const handleSaveWeight = async (customVal?: number) => {
    if (readOnly) return;
    const val = customVal !== undefined ? customVal : parseFloat(weightInput);
    if (Number.isNaN(val) || val < 0 || val > 500) return;
    const rounded = Math.round(val * 10) / 10;
    liveValuesRef.current.weight = rounded;
    setWeightInput(String(rounded));
    const seq = ++saveSeqRef.current.weight;
    pendingCountRef.current.weight += 1;
    setSavingField('weight');
    try {
      await onSaveHealthLog(selectedDate, { weight: rounded });
      if (saveSeqRef.current.weight === seq) showSavedFeedback('Weight saved');
    } finally {
      pendingCountRef.current.weight = Math.max(0, pendingCountRef.current.weight - 1);
      if (saveSeqRef.current.weight === seq) setSavingField((prev) => (prev === 'weight' ? null : prev));
    }
  };

  const handleSaveSteps = async (e?: React.FormEvent | number, overrideSteps?: number) => {
    if (readOnly) return;
    if (e && typeof e === 'object' && 'preventDefault' in e) {
      e.preventDefault();
    }
    const targetVal = typeof e === 'number' ? e : overrideSteps;
    const cleanSteps =
      targetVal !== undefined
        ? Math.max(0, Math.min(200000, targetVal))
        : (() => {
            const val = parseInt(stepsInput.replace(/,/g, ''), 10);
            return Number.isNaN(val) ? 0 : Math.max(0, Math.min(200000, val));
          })();
    liveValuesRef.current.steps = cleanSteps;
    setStepsInput(String(cleanSteps));
    const seq = ++saveSeqRef.current.steps;
    pendingCountRef.current.steps += 1;
    setSavingField('steps');
    try {
      await onSaveHealthLog(selectedDate, { steps: cleanSteps });
      if (saveSeqRef.current.steps === seq) showSavedFeedback('Steps saved');
    } finally {
      pendingCountRef.current.steps = Math.max(0, pendingCountRef.current.steps - 1);
      if (saveSeqRef.current.steps === seq) setSavingField((prev) => (prev === 'steps' ? null : prev));
    }
  };

  const handleSaveSleep = async (overrideTotalMinutes?: number) => {
    if (readOnly) return;
    let totalMins = overrideTotalMinutes;
    if (totalMins === undefined) {
      const hrs = parseInt(sleepHoursInput || '0', 10);
      const mins = parseInt(sleepMinsInput || '0', 10);
      totalMins =
        (Number.isNaN(hrs) ? 0 : Math.max(0, Math.min(24, hrs))) * 60 +
        (Number.isNaN(mins) ? 0 : Math.max(0, Math.min(59, mins)));
    }
    const clamped = Math.max(0, Math.min(1440, totalMins));
    liveValuesRef.current.sleepMinutes = clamped;
    setSleepHoursInput(String(Math.floor(clamped / 60)));
    setSleepMinsInput(String(clamped % 60));
    const seq = ++saveSeqRef.current.sleep;
    pendingCountRef.current.sleep += 1;
    setSavingField('sleep');
    try {
      await onSaveHealthLog(selectedDate, { sleepMinutes: clamped });
      if (saveSeqRef.current.sleep === seq) showSavedFeedback('Sleep saved');
    } finally {
      pendingCountRef.current.sleep = Math.max(0, pendingCountRef.current.sleep - 1);
      if (saveSeqRef.current.sleep === seq) setSavingField((prev) => (prev === 'sleep' ? null : prev));
    }
  };

  const handleSaveWater = async (overrideWaterMl?: number) => {
    if (readOnly) return;
    const raw = overrideWaterMl !== undefined ? overrideWaterMl : parseInt(waterInput || '0', 10);
    const cleanMl = Number.isNaN(raw) ? 0 : Math.max(0, Math.min(20000, raw));
    liveValuesRef.current.waterMl = cleanMl;
    setWaterInput(String(cleanMl));
    const seq = ++saveSeqRef.current.water;
    pendingCountRef.current.water += 1;
    setSavingField('water');
    try {
      await onSaveHealthLog(selectedDate, { waterMl: cleanMl });
      if (saveSeqRef.current.water === seq) showSavedFeedback('Water saved');
    } finally {
      pendingCountRef.current.water = Math.max(0, pendingCountRef.current.water - 1);
      if (saveSeqRef.current.water === seq) setSavingField((prev) => (prev === 'water' ? null : prev));
    }
  };

  const stepWeight = (delta: number) => {
    const base = liveValuesRef.current.weight || profile.startWeight || profile.targetWeight || 55;
    const next = Math.max(1, Math.min(500, Math.round((base + delta) * 10) / 10));
    void handleSaveWeight(next);
  };
  const stepSteps = (delta: number) => {
    const next = Math.max(0, Math.min(200000, liveValuesRef.current.steps + delta));
    void handleSaveSteps(next);
  };
  const stepSleep = (delta: number) => {
    const next = Math.max(0, Math.min(1440, liveValuesRef.current.sleepMinutes + delta));
    void handleSaveSleep(next);
  };
  const sleepWindowMinutes = useMemo(
    () => computeSleepWindowMinutes(sleepBedTime, sleepWakeTime),
    [sleepBedTime, sleepWakeTime]
  );
  const toggleSleepInputMode = () => {
    const next = sleepInputMode === 'duration' ? 'bedtime' : 'duration';
    setSleepInputMode(next);
    try {
      localStorage.setItem('duosync_sleep_input_mode', next);
    } catch {
      /* ignore */
    }
  };
  const applyBedWakeTimes = (nextBed: string, nextWake: string) => {
    setSleepBedTime(nextBed);
    setSleepWakeTime(nextWake);
    try {
      localStorage.setItem('duosync_sleep_bedtime', nextBed);
      localStorage.setItem('duosync_sleep_waketime', nextWake);
    } catch {
      /* ignore */
    }
    const total = computeSleepWindowMinutes(nextBed, nextWake);
    liveValuesRef.current.sleepMinutes = total;
    setSleepHoursInput(total > 0 ? String(Math.floor(total / 60)) : '');
    setSleepMinsInput(total > 0 ? String(total % 60) : '');
    void handleSaveSleep(total);
  };
  const stepWater = (delta: number) => {
    const next = Math.max(0, Math.min(20000, liveValuesRef.current.waterMl + delta));
    void handleSaveWater(next);
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    setSavingField('note');
    try {
      await onSaveHealthLog(selectedDate, { note: noteInput.slice(0, 280) });
      showSavedFeedback('Note saved');
    } finally {
      setSavingField(null);
    }
  };

  const handleSaveGoalsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    setSavingField('goals');
    try {
      const targetW = Math.max(0, Math.min(500, parseFloat(goalTargetWeight) || 55));
      const startW = Math.max(0, Math.min(500, parseFloat(goalStartWeight) || targetW));
      const stepsG = Math.max(100, Math.min(100000, parseInt(goalSteps, 10) || 8000));
      const sleepH = Math.max(1, Math.min(24, parseInt(goalSleepHours, 10) || 8));
      const sleepM = Math.max(0, Math.min(59, parseInt(goalSleepMins, 10) || 0));
      const waterG = Math.max(250, Math.min(15000, parseInt(goalWaterMl, 10) || 2500));

      const ok = await onUpdateProfileGoals({
        name: goalName.trim() || profile.name,
        weightUnit: goalWeightUnit,
        targetWeight: Math.round(targetW * 10) / 10,
        startWeight: Math.round(startW * 10) / 10,
        stepsGoal: stepsG,
        sleepGoalMinutes: Math.min(1440, sleepH * 60 + sleepM),
        waterGoalMl: waterG,
        fitnessApp: 'manual',
      });
      if (ok !== false) {
        setIsGoalsOpen(false);
        showSavedFeedback('Targets saved');
      }
    } finally {
      setSavingField(null);
    }
  };

  // Compute 7-day weight delta
  const loggedWeightsIn7d = sevenDayDates
    .map((d) => logsByDate[d]?.weight ?? 0)
    .filter((w) => w > 0);
  const weightDelta7d =
    loggedWeightsIn7d.length >= 2
      ? Math.round((loggedWeightsIn7d[loggedWeightsIn7d.length - 1] - loggedWeightsIn7d[0]) * 10) /
        10
      : null;

  // Averages count only the days that were logged.
  const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
  const weekOf = (key: 'steps' | 'sleepMinutes' | 'waterMl', goal: number, show: (v: number) => string): [string, string][] => {
    const values = sevenDayDates.map((d) => logsByDate[d]?.[key] ?? 0).filter((v) => v > 0);
    return [
      ['Daily avg', values.length ? show(Math.round(mean(values))) : '—'],
      ['Best day', values.length ? show(Math.max(...values)) : '—'],
      ['Goal met', goal > 0 ? `${values.filter((v) => v >= goal).length} of 7` : '—'],
    ];
  };
  const latestWeight = loggedWeightsIn7d[loggedWeightsIn7d.length - 1];
  const toTarget = latestWeight && profile.targetWeight > 0 ? Math.abs(latestWeight - profile.targetWeight) : null;
  const weightWeek: [string, string][] = [
    ['Average', latestWeight ? `${mean(loggedWeightsIn7d).toFixed(1)} ${profile.weightUnit}` : '—'],
    ['Change', weightDelta7d === null ? '—' : `${weightDelta7d > 0 ? '+' : ''}${weightDelta7d} ${profile.weightUnit}`],
    ['To target', toTarget === null ? '—' : toTarget < 0.05 ? 'Reached' : `${toTarget.toFixed(1)} ${profile.weightUnit}`],
  ];

  return (
    <div className="health-dashboard-root space-y-4" data-scroll-snap>
      {/* ══════════════════════════════════════════════════════════════════════
          SCREEN 1: TOP CARD + SECOND CARD (DATE STRIP + 2x2 RINGS)
          Fills 100dvh minus header, top card, and floating bottom nav with NO peeking!
          ══════════════════════════════════════════════════════════════════════ */}
      <div
        className="health-today snap-start flex flex-col gap-4 scroll-mt-[68px] sm:scroll-mt-[76px] h-[calc(100dvh-9.75rem-env(safe-area-inset-bottom,0px))] sm:h-[calc(100dvh-7.5rem)]"
      >
        {/* 1. PERSONAL HEADER (Matching Skin and Fits) */}
        <ScreenHeader
          eyebrow="DAILY HEALTH STUDIO"
          title={`${profile.name}’s Daily Health`}
          subtitle="Track and sync your daily vitals in real time."
          badge={
            savedToast ? (
              <span className="text-[11px] font-mono text-emerald-400 font-semibold flex items-center gap-1 bg-emerald-500/10 px-2 py-0.5 rounded-full shrink-0">
                <Check className="w-3 h-3" />
                {savedToast}
              </span>
            ) : undefined
          }
        />

        {/* 2. BUTTON ROW (View Daily Notes + Targets, 16px gap below header) */}
        <div className="flex items-center gap-2.5 sm:gap-3 w-full">
          {/* Left: View Daily Notes (60% / flex: 6) */}
          <button
            type="button"
            onClick={() => setIsNotesOpen(true)}
            style={{ flex: 6 }}
            className="h-11 sm:h-12 min-h-[44px] px-3 sm:px-3.5 rounded-full bg-[#0A0A0F] hover:bg-white/5 border border-white/10 text-left flex items-center gap-2 sm:gap-2.5 transition-colors overflow-hidden active:scale-95 cursor-pointer shadow-sm"
          >
            <div className="w-7 h-7 rounded-full bg-white/5 flex items-center justify-center text-accent-400 shrink-0">
              <NotebookText className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-white truncate">View Daily Notes</div>
              <div className="text-[10px] font-mono tabular-nums text-white/50 truncate">
                {dailyNotes.length > 0
                  ? `${dailyNotes.length} ${dailyNotes.length === 1 ? 'note' : 'notes'} · Latest ${new Date(`${dailyNotes[0].date}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
                  : 'No notes yet'}
              </div>
            </div>
          </button>

          {/* Right: Targets (40% / flex: 4) */}
          <button
            type="button"
            onClick={() => !effectiveReadOnly && setIsGoalsOpen(true)}
            disabled={effectiveReadOnly}
            style={{ flex: 4 }}
            className={`h-11 sm:h-12 min-h-[44px] px-3.5 rounded-full bg-[#0A0A0F] border border-white/10 text-xs font-semibold text-white flex items-center justify-center gap-2 transition-colors overflow-hidden shadow-sm ${
              effectiveReadOnly ? 'opacity-45 cursor-default' : 'hover:bg-white/5 active:scale-95 cursor-pointer'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4 text-accent-400 shrink-0" />
            <span className="truncate">Targets</span>
          </button>
        </div>

        {/* 2. SECOND CARD (date strip + 2x2 progress rings) */}
        <div className="flex-1 min-h-0 rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-3 sm:p-4 flex flex-col justify-between overflow-visible shadow-2xl relative z-20">
          {/* Compact Date Header */}
          <div className="shrink-0 flex flex-wrap sm:flex-nowrap items-center justify-between gap-1.5 sm:gap-2 pb-2">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <Calendar className="w-4 h-4 text-accent-400 shrink-0" />
              <span className="text-sm sm:text-base font-semibold text-white whitespace-nowrap min-w-0">
                {selectedDateDisplay}
              </span>
              {selectedDate === todayDate && (
                <span className="text-[10px] font-semibold tracking-wider uppercase px-2 py-0.5 rounded-full bg-accent-500/15 border border-accent-500/30 text-accent-300 shrink-0">
                  Today
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {profile.gender === 'female' && (!effectiveReadOnly || cycle !== null) && (
                <button
                  type="button"
                  onClick={() => setLocalOpenCycleToken((n) => n + 1)}
                  aria-label="Open full-screen Period & Cycle Tracker"
                  title="Period & Cycle Tracker"
                  className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-2xl border border-white/10 bg-zinc-900 text-accent-400 hover:border-white/20 hover:bg-zinc-800 hover:text-accent-300 flex items-center justify-center transition-all outline-none active:scale-95 cursor-pointer"
                >
                  <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
                    <path d="M12 2.2C9.2 6.4 5.5 10.6 5.5 14.8a6.5 6.5 0 0 0 13 0C18.5 10.6 14.8 6.4 12 2.2z" />
                  </svg>
                </button>
              )}
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => setPreviewSummary((v) => !v)}
                  aria-pressed={previewSummary}
                  aria-label={previewSummary ? 'Exit summary view' : 'Preview your 7-day summary view'}
                  title={previewSummary ? 'Back to edit view' : 'Preview summary view'}
                  className={`w-10 h-10 min-w-[40px] min-h-[40px] rounded-2xl border flex items-center justify-center transition-all outline-none active:scale-95 cursor-pointer ${
                    previewSummary
                      ? 'border-accent-500/50 bg-accent-500/15 text-accent-300 ring-1 ring-accent-500/30'
                      : 'border-white/10 bg-zinc-900 text-accent-400 hover:border-white/20 hover:bg-zinc-800 hover:text-accent-300'
                  }`}
                >
                  {previewSummary ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              )}
              <DuoDatePicker
                value={selectedDate}
                onChange={(val) => {
                  if (val) handleSelectDate(val, 'top');
                }}
                align="right"
                iconOnly
              />
              {selectedDate !== todayDate && (
                <button
                  type="button"
                  onClick={() => handleSelectDate(todayDate, 'top')}
                  className="min-h-[34px] px-2.5 sm:px-3 py-1 rounded-xl bg-accent-500/15 border border-accent-500/30 text-xs font-medium text-accent-300 hover:bg-accent-500/25 transition-colors whitespace-nowrap active:scale-95"
                >
                  Today
                </button>
              )}
            </div>
          </div>

          {/* Scrollable 5-Day Date Strip */}
          <div
            ref={dateStripRef}
            className="w-full sm:max-w-[412px] sm:mx-auto shrink-0 flex items-center justify-start gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar snap-x pb-2"
          >
            {dateStrip.map((dateStr) => {
              const d = new Date(`${dateStr}T12:00:00`);
              const dayName = d.toLocaleDateString('en-US', { weekday: 'short' });
              const dayNum = d.getDate();
              const isSelected = dateStr === selectedDate;
              const isToday = dateStr === todayDate;
              const log = logsByDate[dateStr];
              const hasData =
                Boolean(log) &&
                (log.weight > 0 || log.steps > 0 || log.sleepMinutes > 0 || log.waterMl > 0);

              return (
                <button
                  key={dateStr}
                  ref={isSelected ? selectedPillRef : null}
                  type="button"
                  onClick={() => handleSelectDate(dateStr, 'top')}
                  className={`snap-center w-[calc((100%-24px)/5)] sm:w-[calc((100%-32px)/5)] min-h-[58px] sm:min-h-[62px] rounded-2xl px-1.5 py-1.5 flex flex-col items-center justify-center transition-all shrink-0 border active:scale-95 cursor-pointer ${
                    isSelected
                      ? 'bg-white text-zinc-950 border-white shadow-lg shadow-white/10 font-bold'
                      : isToday
                      ? 'bg-accent-500/10 text-accent-200 border-accent-500/30 hover:border-accent-500/50 hover:bg-accent-500/20'
                      : 'bg-black/60 text-zinc-400 border-white/[0.06] hover:border-white/15 hover:text-zinc-200'
                  }`}
                >
                  <span
                    className={`text-[9px] uppercase tracking-wider font-semibold ${
                      isSelected ? 'opacity-80' : isToday ? 'text-accent-300' : 'opacity-70'
                    }`}
                  >
                    {isToday ? 'Today' : dayName}
                  </span>
                  <span className="text-sm sm:text-base font-mono tabular-nums font-bold leading-tight mt-0.5">
                    {dayNum}
                  </span>
                  <span
                    className={`mt-0.5 text-[8px] font-mono leading-none ${
                      isSelected
                        ? 'text-zinc-950'
                        : hasData
                        ? 'text-emerald-400'
                        : 'text-transparent'
                    }`}
                  >
                    {hasData ? '●' : '·'}
                  </span>
                </button>
              );
            })}
          </div>

          {/* 2×2 Grid of Large Circular Progress Rings */}
          <div className="health-rings flex-1 min-h-0 grid grid-cols-2 grid-rows-2 gap-2 sm:gap-3 pt-2">
            {/* 1. Weight Ring */}
            <button
              type="button"
              onClick={() => openCard('card-weight')}
              aria-label="Show weight details"
              className="w-full h-full min-h-0 rounded-2xl bg-[#0A0A0F] border border-white/[0.08] hover:border-white/20 p-1.5 sm:p-2.5 flex flex-col items-center justify-center text-center overflow-hidden cursor-pointer transition-colors active:scale-[0.97]"
            >
              <CircularProgressRing
                percentage={weightPct}
                size={82}
                strokeWidth={7}
                color={accentHex(profile.gender)}
                className="pointer-events-none"
              >
                <Scale className="w-3.5 h-3.5 text-accent-400 mb-0.5" />
                <span className="text-sm font-bold font-mono text-white leading-tight">
                  {loggedWeight > 0 ? loggedWeight.toFixed(1) : '—'}
                </span>
                <span className="text-[10px] font-mono text-zinc-400 leading-tight">
                  {profile.weightUnit}
                </span>
              </CircularProgressRing>
              <div className="mt-1 flex items-center gap-1">
                <span className="text-xs font-semibold text-zinc-200">Weight</span>
                <span className="text-[10px] font-mono font-bold text-accent-400">· {weightPct}%</span>
              </div>
            </button>

            {/* 2. Steps Ring */}
            <button
              type="button"
              onClick={() => openCard('card-steps')}
              aria-label="Show steps details"
              className="w-full h-full min-h-0 rounded-2xl bg-[#0A0A0F] border border-white/[0.08] hover:border-white/20 p-1.5 sm:p-2.5 flex flex-col items-center justify-center text-center overflow-hidden cursor-pointer transition-colors active:scale-[0.97]"
            >
              <CircularProgressRing
                percentage={stepsPct}
                size={82}
                strokeWidth={7}
                color="#86efac"
                className="pointer-events-none"
              >
                <Footprints className="w-3.5 h-3.5 text-green-300 mb-0.5" />
                <span className="text-sm font-bold font-mono text-white leading-tight">
                  {loggedSteps > 0
                    ? loggedSteps >= 1000
                      ? `${(loggedSteps / 1000).toFixed(1)}k`
                      : loggedSteps
                    : '0'}
                </span>
                <span className="text-[10px] font-mono text-green-300 leading-tight">
                  {stepsPct}%
                </span>
              </CircularProgressRing>
              <div className="mt-1 flex items-center gap-1">
                <span className="text-xs font-semibold text-zinc-200">Steps</span>
                <span className="text-[10px] font-mono font-bold text-green-300">· {stepsPct}%</span>
              </div>
            </button>

            {/* 3. Sleep Ring */}
            <button
              type="button"
              onClick={() => openCard('card-sleep')}
              aria-label="Show sleep details"
              className="w-full h-full min-h-0 rounded-2xl bg-[#0A0A0F] border border-white/[0.08] hover:border-white/20 p-1.5 sm:p-2.5 flex flex-col items-center justify-center text-center overflow-hidden cursor-pointer transition-colors active:scale-[0.97]"
            >
              <CircularProgressRing
                percentage={sleepPct}
                size={82}
                strokeWidth={7}
                color="#d8b4fe"
                className="pointer-events-none"
              >
                <Moon className="w-3.5 h-3.5 text-purple-300 mb-0.5" />
                <span className="text-sm font-bold font-mono text-white leading-tight">
                  {formatSleepDuration(loggedSleepMinutes)}
                </span>
                <span className="text-[10px] font-mono text-purple-300 leading-tight">
                  {sleepPct}%
                </span>
              </CircularProgressRing>
              <div className="mt-1 flex items-center gap-1">
                <span className="text-xs font-semibold text-zinc-200">Sleep</span>
                <span className="text-[10px] font-mono font-bold text-purple-300">· {sleepPct}%</span>
              </div>
            </button>

            {/* 4. Water Ring */}
            <button
              type="button"
              onClick={() => openCard('card-water')}
              aria-label="Show water details"
              className="w-full h-full min-h-0 rounded-2xl bg-[#0A0A0F] border border-white/[0.08] hover:border-white/20 p-1.5 sm:p-2.5 flex flex-col items-center justify-center text-center overflow-hidden cursor-pointer transition-colors active:scale-[0.97]"
            >
              <CircularProgressRing
                percentage={waterPct}
                size={82}
                strokeWidth={7}
                color="#fde047"
                className="pointer-events-none"
              >
                <Droplets className="w-3.5 h-3.5 text-yellow-300 mb-0.5" />
                <span className="text-sm font-bold font-mono text-white leading-tight">
                  {(loggedWaterMl / 1000).toFixed(1)}L
                </span>
                <span className="text-[10px] font-mono text-yellow-300 leading-tight">
                  {waterPct}%
                </span>
              </CircularProgressRing>
              <div className="mt-1 flex items-center gap-1">
                <span className="text-xs font-semibold text-zinc-200">Water</span>
                <span className="text-[10px] font-mono font-bold text-yellow-300">· {waterPct}%</span>
              </div>
            </button>
          </div>
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════════
          SCREEN 2: WEIGHT + STEPS (ONE SCREEN PAIR)
          Each card takes exactly 50% of screen height with internal scroll if needed
          ══════════════════════════════════════════════════════════════════════ */}
      <div
        className="snap-start flex flex-col gap-2.5 sm:gap-3 scroll-mt-[68px] sm:scroll-mt-[76px] h-[calc(100dvh-9.75rem-env(safe-area-inset-bottom,0px))] sm:h-[calc(100dvh-7.5rem)]"
      >
        {/* Card: Body Weight (50% of available viewport) */}
        <section
          id="card-weight"
          className={`flex-1 min-h-0 scroll-mt-[68px] sm:scroll-mt-[76px] rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 [@media(max-height:740px)]:p-3 [@media(max-height:600px)]:!p-2.5 flex flex-col overflow-y-auto no-scrollbar ${outline('card-weight', 'ring-accent-500')}`}
        >
          {/* Header Row: Clean metric title & goal info */}
          <div className="shrink-0 flex items-center justify-between gap-2 pb-1.5">
            <div className="flex items-center gap-1.5 text-xs text-accent-400 font-semibold min-w-0 truncate">
              <Scale className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Body Weight</span>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-zinc-400 flex items-center gap-1.5 shrink-0">
              <span>Goal: {profile.targetWeight} {profile.weightUnit}</span>
              <span className="text-zinc-600">·</span>
              <span className="text-accent-400 font-semibold">{weightPct}% to goal</span>
              {weightDelta7d !== null && (() => {
                const isGainGoal = profile.targetWeight > profile.startWeight;
                const deltaGood = isGainGoal ? weightDelta7d >= 0 : weightDelta7d <= 0;
                return (
                  <span
                    className={`flex items-center gap-0.5 font-bold ${
                      deltaGood ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {weightDelta7d <= 0 ? (
                      <TrendingDown className="w-3 h-3" />
                    ) : (
                      <TrendingUp className="w-3 h-3" />
                    )}
                    {weightDelta7d > 0 ? `+${weightDelta7d}` : weightDelta7d}
                  </span>
                );
              })()}
            </div>
          </div>

          {/* Two-Column Main Row: Left 50% Circle, Right 50% Other */}
          <div className="shrink-0 flex items-center gap-3 w-full py-2 [@media(max-height:740px)]:py-0.5">
            {/* LEFT 50%: Circular Progress Ring centered */}
            <div className="w-1/2 shrink-0 flex items-center justify-center">
              <CircularProgressRing
                percentage={weightPct}
                {...cardRing}
                color={accentHex(profile.gender)}
              >
                <span className="text-xl font-bold font-mono tabular-nums text-white leading-none">
                  {loggedWeight > 0 ? loggedWeight.toFixed(1) : '—'}
                </span>
                <span className="text-[10px] font-mono text-zinc-400 leading-none mt-1">
                  {profile.weightUnit}
                </span>
                <span className="text-[10px] font-mono text-accent-400 leading-none mt-0.5 font-bold">
                  {weightPct}%
                </span>
              </CircularProgressRing>
            </div>

            {/* RIGHT 50%: Vertical Stack (Input + 3 Equal Action Buttons) */}
            <div className={`w-1/2 flex-1 min-w-0 flex flex-col gap-2 [@media(max-height:600px)]:gap-1 ${effectiveReadOnly ? 'hidden' : ''}`} {...(effectiveReadOnly ? { inert: true } : {})}>
              {/* Full-width 48px high weight input with unit inside (kg) */}
              <div className="relative w-full">
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="500"
                  value={weightInput}
                  onChange={(e) => setWeightInput(e.target.value)}
                  placeholder={String(profile.targetWeight)}
                  className="w-full h-12 min-h-[48px] bg-black border border-white/10 rounded-xl pl-3 pr-9 text-base sm:text-sm font-mono tabular-nums text-white placeholder:text-zinc-600 focus:outline-none focus:border-accent-500/60"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-mono text-zinc-400 pointer-events-none">
                  {profile.weightUnit}
                </span>
              </div>

              {/* Row of 3 equal buttons (-0.1, +0.1, Save) at 44-48px height */}
              <div className="grid grid-cols-3 gap-1.5 w-full">
                <button
                  type="button"
                  onClick={() => stepWeight(-0.1)}
                  className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-mono font-bold text-zinc-200 flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
                  title="Decrease 0.1"
                >
                  -0.1
                </button>
                <button
                  type="button"
                  onClick={() => stepWeight(0.1)}
                  className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-mono font-bold text-zinc-200 flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
                  title="Increase 0.1"
                >
                  +0.1
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveWeight()}
                  disabled={savingField === 'weight'}
                  className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-accent-500 hover:bg-accent-600 text-xs font-bold text-zinc-950 flex items-center justify-center transition-all whitespace-nowrap active:scale-95 shadow-md shadow-accent-500/20 cursor-pointer disabled:opacity-40"
                >
                  {savingField === 'weight' ? '...' : 'Save'}
                </button>
              </div>
            </div>
            {effectiveReadOnly && <WeekSummary rows={weightWeek} />}
          </div>

          {/* Scrollable Weight Trend */}
          <ScrollableTrendBars
            title="7-Day Trend"
            goalText={`Target: ${profile.targetWeight} ${profile.weightUnit}`}
            dates={trendDates}
            selectedDate={selectedDate}
            selectionSource={selectionMeta.source}
            selectionSeq={selectionMeta.seq}
            readOnly={effectiveReadOnly}
            activeBarClass="bg-accent-500"
            filledBarClass="bg-accent-500/45 group-hover:bg-accent-500/70"
            minBarPct={15}
            getEntry={(dStr) => {
              const w = logsByDate[dStr]?.weight ?? 0;
              return {
                pct: w > 0 ? calculateWeightProgress(w, profile.startWeight, profile.targetWeight) : 8,
                hasValue: w > 0,
                valueLabel: w > 0 ? w.toFixed(1) : '—',
              };
            }}
            onSelectDate={(dStr) => handleSelectDate(dStr, 'bar')}
          />
        </section>

        {/* Card: Daily Steps (50% of available viewport) */}
        <section
          id="card-steps"
          className={`flex-1 min-h-0 scroll-mt-[68px] sm:scroll-mt-[76px] rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 [@media(max-height:740px)]:p-3 [@media(max-height:600px)]:!p-2.5 flex flex-col overflow-y-auto no-scrollbar ${outline('card-steps', 'ring-green-300')}`}
        >
          {/* Header Row: Clean metric title & goal info */}
          <div className="shrink-0 flex items-center justify-between gap-2 pb-1.5">
            <div className="flex items-center gap-1.5 text-xs text-green-300 font-semibold min-w-0 truncate">
              <Footprints className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Daily Steps</span>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-zinc-400 flex items-center gap-1.5 shrink-0">
              <span>Goal: {profile.stepsGoal.toLocaleString()}</span>
              <span className="text-zinc-600">·</span>
              <span className="text-green-300 font-semibold">{stepsPct}% to goal</span>
            </div>
          </div>

          {/* Two-Column Main Row: Left 50% Circle, Right 50% Other */}
          <div className="shrink-0 flex items-center gap-3 w-full py-2 [@media(max-height:740px)]:py-0.5">
            {/* LEFT 50%: Circular Progress Ring centered */}
            <div className="w-1/2 shrink-0 flex items-center justify-center">
              <CircularProgressRing
                percentage={stepsPct}
                {...cardRing}
                color="#86efac"
              >
                <span className="text-xl font-bold font-mono tabular-nums text-white leading-none">
                  {loggedSteps > 0
                    ? loggedSteps >= 1000
                      ? `${(loggedSteps / 1000).toFixed(1)}k`
                      : loggedSteps
                    : '0'}
                </span>
                <span className="text-[10px] font-mono text-zinc-400 leading-none mt-1">
                  steps
                </span>
                <span className="text-[10px] font-mono text-green-300 leading-none mt-0.5 font-bold">
                  {stepsPct}%
                </span>
              </CircularProgressRing>
            </div>

            {/* RIGHT 50%: Vertical Stack (Input + 3 Equal Action Buttons) */}
            <div className={`w-1/2 flex-1 min-w-0 flex flex-col gap-2 [@media(max-height:600px)]:gap-1 ${effectiveReadOnly ? 'hidden' : ''}`} {...(effectiveReadOnly ? { inert: true } : {})}>
              {/* Full-width 48px high steps input with unit inside */}
              <div className="relative w-full">
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="200000"
                  value={stepsInput}
                  onChange={(e) => setStepsInput(e.target.value)}
                  placeholder={String(profile.stepsGoal)}
                  className="w-full h-12 min-h-[48px] bg-black border border-white/10 rounded-xl pl-3 pr-11 text-base sm:text-sm font-mono tabular-nums text-white placeholder:text-zinc-600 focus:outline-none focus:border-green-300/60"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-mono text-zinc-400 pointer-events-none">
                  steps
                </span>
              </div>

              {/* Row of 3 equal buttons (-500, +500, Save) at 44-48px height */}
              <div className="grid grid-cols-3 gap-1.5 w-full">
                <button
                  type="button"
                  onClick={() => stepSteps(-500)}
                  className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-mono font-bold text-zinc-200 flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
                  title="Decrease 500 steps"
                >
                  -500
                </button>
                <button
                  type="button"
                  onClick={() => stepSteps(500)}
                  className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-mono font-bold text-zinc-200 flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
                  title="Increase 500 steps"
                >
                  +500
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveSteps()}
                  disabled={savingField === 'steps'}
                  className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-green-300 hover:bg-green-200 text-xs font-bold text-zinc-950 flex items-center justify-center transition-all whitespace-nowrap active:scale-95 shadow-md shadow-green-300/20 cursor-pointer disabled:opacity-40"
                >
                  {savingField === 'steps' ? '...' : 'Save'}
                </button>
              </div>
            </div>
            {effectiveReadOnly && <WeekSummary rows={weekOf('steps', profile.stepsGoal, (v) => v.toLocaleString())} />}
          </div>

          {/* Scrollable Steps Trend */}
          <ScrollableTrendBars
            title="7-Day History"
            goalText={`Goal: ${profile.stepsGoal.toLocaleString()}`}
            dates={trendDates}
            selectedDate={selectedDate}
            selectionSource={selectionMeta.source}
            selectionSeq={selectionMeta.seq}
            readOnly={effectiveReadOnly}
            activeBarClass="bg-green-300"
            filledBarClass="bg-green-300/45 group-hover:bg-green-300/70"
            getEntry={(dStr) => {
              const st = logsByDate[dStr]?.steps ?? 0;
              return {
                pct: profile.stepsGoal > 0 ? Math.min(100, Math.round((st / profile.stepsGoal) * 100)) : 0,
                hasValue: st > 0,
                valueLabel: formatCompactSteps(st),
              };
            }}
            onSelectDate={(dStr) => handleSelectDate(dStr, 'bar')}
          />
        </section>
      </div>

      {/* ══════════════════════════════════════════════════════════════════════
          SCREEN 3: SLEEP + WATER (ONE SCREEN PAIR)
          Each card takes exactly 50% of screen height with internal scroll if needed
          ══════════════════════════════════════════════════════════════════════ */}
      <div
        className="snap-start flex flex-col gap-2.5 sm:gap-3 scroll-mt-[68px] sm:scroll-mt-[76px] h-[calc(100dvh-9.75rem-env(safe-area-inset-bottom,0px))] sm:h-[calc(100dvh-7.5rem)]"
      >
        {/* Card: Sleep Duration (50% of available viewport) */}
        <section
          id="card-sleep"
          className={`flex-1 min-h-0 scroll-mt-[68px] sm:scroll-mt-[76px] rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 [@media(max-height:740px)]:p-3 [@media(max-height:600px)]:!p-2.5 flex flex-col overflow-y-auto no-scrollbar ${outline('card-sleep', 'ring-purple-300')}`}
        >
          {/* Header Row: Clean metric title & goal info */}
          <div className="shrink-0 flex items-center justify-between gap-2 pb-1.5">
            <div className="flex items-center gap-1.5 text-xs text-purple-300 font-semibold min-w-0 truncate">
              <Moon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Sleep Duration</span>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-zinc-400 flex items-center gap-1.5 shrink-0">
              <span>Goal: {formatSleepDuration(profile.sleepGoalMinutes)}</span>
              <span className="text-zinc-600">·</span>
              <span className="text-purple-300 font-semibold">{sleepPct}% to goal</span>
            </div>
          </div>

          {/* Two-Column Main Row: Left 50% Circle, Right 50% Other */}
          <div className="shrink-0 flex items-center gap-3 w-full py-2 [@media(max-height:740px)]:py-0.5">
            {/* LEFT 50%: Circular Progress Ring centered */}
            <div className="w-1/2 shrink-0 flex items-center justify-center">
              <CircularProgressRing
                percentage={sleepPct}
                {...cardRing}
                color="#d8b4fe"
              >
                <span className="text-base sm:text-lg font-bold font-mono tabular-nums text-white leading-none">
                  {formatSleepDuration(loggedSleepMinutes)}
                </span>
                <span className="text-[10px] font-mono text-zinc-400 leading-none mt-1">
                  sleep
                </span>
                <span className="text-[10px] font-mono text-purple-300 leading-none mt-0.5 font-bold">
                  {sleepPct}%
                </span>
              </CircularProgressRing>
            </div>

            {/* RIGHT 50%: Vertical Stack (Duration Inputs or Bedtime/Wake-up Clocks) */}
            <div className={`w-1/2 flex-1 min-w-0 flex flex-col gap-2 [@media(max-height:600px)]:gap-1 ${effectiveReadOnly ? 'hidden' : ''}`} {...(effectiveReadOnly ? { inert: true } : {})}>
              {sleepInputMode === 'bedtime' ? (
                <>
                  <DuoTimeField
                    compact
                    hideLabel
                    prefix="Bed"
                    icon={<Bed className="w-3.5 h-3.5 text-purple-300 shrink-0" />}
                    eyebrow="Sleep Window"
                    label="Bedtime"
                    value={sleepBedTime}
                    onChange={(nextBed) => nextBed && applyBedWakeTimes(nextBed, sleepWakeTime)}
                    clearable={false}
                  />
                  <DuoTimeField
                    compact
                    hideLabel
                    prefix="Wake"
                    icon={<Sun className="w-3.5 h-3.5 text-purple-300 shrink-0" />}
                    eyebrow="Sleep Window"
                    label="Wake up"
                    value={sleepWakeTime}
                    onChange={(nextWake) => nextWake && applyBedWakeTimes(sleepBedTime, nextWake)}
                    clearable={false}
                  />
                  <div className="grid grid-cols-[36px_1fr_auto] gap-1.5 w-full">
                    <button
                      type="button"
                      onClick={toggleSleepInputMode}
                      aria-pressed={true}
                      aria-label="Switch to duration inputs"
                      title="Switch to hours & minutes"
                      className="h-9 min-h-[36px] rounded-xl bg-purple-300/20 hover:bg-purple-300/30 border border-purple-300/45 text-purple-300 flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
                    >
                      <Clock className="w-3.5 h-3.5" />
                    </button>
                    <div className="h-9 min-h-[36px] rounded-xl bg-white/[0.04] border border-white/[0.08] px-2 flex items-center justify-center text-[11px] font-mono tabular-nums text-purple-200 truncate">
                      {formatSleepDuration(sleepWindowMinutes)}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleSaveSleep(sleepWindowMinutes)}
                      disabled={savingField === 'sleep'}
                      className="h-9 min-h-[36px] px-3 rounded-xl bg-purple-300 hover:bg-purple-200 text-xs font-bold text-zinc-950 flex items-center justify-center transition-all whitespace-nowrap active:scale-95 shadow-md shadow-purple-300/20 cursor-pointer disabled:opacity-40"
                    >
                      {savingField === 'sleep' ? '...' : 'Save'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {/* Side-by-side 48px inputs for Hours, Minutes, and Clock mode toggle */}
                  <div className="grid grid-cols-[1fr_1fr_44px] gap-1.5 w-full">
                    <div className="relative">
                      <input
                        type="number"
                        min="0"
                        max="24"
                        value={sleepHoursInput}
                        onChange={(e) => setSleepHoursInput(e.target.value)}
                        placeholder="8"
                        className="w-full h-12 min-h-[48px] bg-black border border-white/10 rounded-xl pl-2 pr-6 text-base sm:text-sm font-mono tabular-nums text-white placeholder:text-zinc-600 focus:outline-none focus:border-purple-300/60"
                      />
                      <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] font-mono text-zinc-400 pointer-events-none">
                        hr
                      </span>
                    </div>
                    <div className="relative">
                      <input
                        type="number"
                        min="0"
                        max="59"
                        value={sleepMinsInput}
                        onChange={(e) => setSleepMinsInput(e.target.value)}
                        placeholder="00"
                        className="w-full h-12 min-h-[48px] bg-black border border-white/10 rounded-xl pl-2 pr-7 text-base sm:text-sm font-mono tabular-nums text-white placeholder:text-zinc-600 focus:outline-none focus:border-purple-300/60"
                      />
                      <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] font-mono text-zinc-400 pointer-events-none">
                        min
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={toggleSleepInputMode}
                      aria-pressed={false}
                      aria-label="Switch to bedtime & wake-up clock"
                      title="Log by bedtime & wake-up time"
                      className="h-12 min-h-[48px] rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-purple-300 hover:text-purple-200 flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
                    >
                      <Clock className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Row of 3 equal buttons (-30m, +30m, Save) at 44-48px height */}
                  <div className="grid grid-cols-3 gap-1.5 w-full">
                    <button
                      type="button"
                      onClick={() => stepSleep(-30)}
                      className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-mono font-bold text-zinc-200 flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
                      title="Decrease 30 minutes"
                    >
                      -30m
                    </button>
                    <button
                      type="button"
                      onClick={() => stepSleep(30)}
                      className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-mono font-bold text-zinc-200 flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
                      title="Increase 30 minutes"
                    >
                      +30m
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveSleep()}
                      disabled={savingField === 'sleep'}
                      className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-purple-300 hover:bg-purple-200 text-xs font-bold text-zinc-950 flex items-center justify-center transition-all whitespace-nowrap active:scale-95 shadow-md shadow-purple-300/20 cursor-pointer disabled:opacity-40"
                    >
                      {savingField === 'sleep' ? '...' : 'Save'}
                    </button>
                  </div>
                </>
              )}
            </div>
            {effectiveReadOnly && <WeekSummary rows={weekOf('sleepMinutes', profile.sleepGoalMinutes, formatSleepDuration)} />}
          </div>

          {/* Scrollable Sleep Trend */}
          <ScrollableTrendBars
            title="7-Day History"
            goalText={`Goal: ${formatSleepDuration(profile.sleepGoalMinutes)}`}
            dates={trendDates}
            selectedDate={selectedDate}
            selectionSource={selectionMeta.source}
            selectionSeq={selectionMeta.seq}
            readOnly={effectiveReadOnly}
            activeBarClass="bg-purple-300"
            filledBarClass="bg-purple-300/45 group-hover:bg-purple-300/70"
            getEntry={(dStr) => {
              const sl = logsByDate[dStr]?.sleepMinutes ?? 0;
              return {
                pct: profile.sleepGoalMinutes > 0 ? Math.min(100, Math.round((sl / profile.sleepGoalMinutes) * 100)) : 0,
                hasValue: sl > 0,
                valueLabel: formatCompactSleep(sl),
              };
            }}
            onSelectDate={(dStr) => handleSelectDate(dStr, 'bar')}
          />
        </section>

        {/* Card: Hydration (50% of available viewport) */}
        <section
          id="card-water"
          className={`flex-1 min-h-0 scroll-mt-[68px] sm:scroll-mt-[76px] rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 [@media(max-height:740px)]:p-3 [@media(max-height:600px)]:!p-2.5 flex flex-col overflow-y-auto no-scrollbar ${outline('card-water', 'ring-yellow-300')}`}
        >
          {/* Header Row: Clean metric title & goal info */}
          <div className="shrink-0 flex items-center justify-between gap-2 pb-1.5">
            <div className="flex items-center gap-1.5 text-xs text-yellow-300 font-semibold min-w-0 truncate">
              <Droplets className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Hydration</span>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-zinc-400 flex items-center gap-1.5 shrink-0">
              <span>Goal: {(profile.waterGoalMl / 1000).toFixed(1)}L</span>
              <span className="text-zinc-600">·</span>
              <span className="text-yellow-300 font-semibold">{waterPct}% to goal</span>
            </div>
          </div>

          {/* Two-Column Main Row: Left 50% Circle, Right 50% Other */}
          <div className="shrink-0 flex items-center gap-3 w-full py-2 [@media(max-height:740px)]:py-0.5">
            {/* LEFT 50%: Circular Progress Ring centered */}
            <div className="w-1/2 shrink-0 flex items-center justify-center">
              <CircularProgressRing
                percentage={waterPct}
                {...cardRing}
                color="#fde047"
              >
                <span className="text-xl font-bold font-mono tabular-nums text-white leading-none">
                  {(loggedWaterMl / 1000).toFixed(1)}L
                </span>
                <span className="text-[10px] font-mono text-zinc-400 leading-none mt-1">
                  water
                </span>
                <span className="text-[10px] font-mono text-yellow-300 leading-none mt-0.5 font-bold">
                  {waterPct}%
                </span>
              </CircularProgressRing>
            </div>

            {/* RIGHT 50%: Vertical Stack (Input + 3 Equal Action Buttons) */}
            <div className={`w-1/2 flex-1 min-w-0 flex flex-col gap-2 [@media(max-height:600px)]:gap-1 ${effectiveReadOnly ? 'hidden' : ''}`} {...(effectiveReadOnly ? { inert: true } : {})}>
              {/* Full-width 48px high water input with unit inside (ml) */}
              <div className="relative w-full">
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="20000"
                  value={waterInput}
                  onChange={(e) => setWaterInput(e.target.value)}
                  placeholder={String(profile.waterGoalMl)}
                  className="w-full h-12 min-h-[48px] bg-black border border-white/10 rounded-xl pl-3 pr-8 text-base sm:text-sm font-mono tabular-nums text-white placeholder:text-zinc-600 focus:outline-none focus:border-yellow-300/60"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-mono text-zinc-400 pointer-events-none">
                  ml
                </span>
              </div>

              {/* Row of 3 equal buttons (-250, +250, Save) at 44-48px height */}
              <div className="grid grid-cols-3 gap-1.5 w-full">
                <button
                  type="button"
                  onClick={() => stepWater(-250)}
                  className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-mono font-bold text-zinc-200 flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
                  title="Decrease 250 ml"
                >
                  -250
                </button>
                <button
                  type="button"
                  onClick={() => stepWater(250)}
                  className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-mono font-bold text-zinc-200 flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
                  title="Increase 250 ml"
                >
                  +250
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveWater()}
                  disabled={savingField === 'water'}
                  className="h-11 sm:h-12 min-h-[44px] rounded-xl bg-yellow-300 hover:bg-yellow-200 text-xs font-bold text-zinc-950 flex items-center justify-center transition-all whitespace-nowrap active:scale-95 shadow-md shadow-yellow-300/20 cursor-pointer disabled:opacity-40"
                >
                  {savingField === 'water' ? '...' : 'Save'}
                </button>
              </div>
            </div>
            {effectiveReadOnly && (
              <WeekSummary rows={weekOf('waterMl', profile.waterGoalMl, (v) => `${(v / 1000).toFixed(1)}L`)} />
            )}
          </div>

          {/* Scrollable Water Trend */}
          <ScrollableTrendBars
            title="7-Day History"
            goalText={`Goal: ${(profile.waterGoalMl / 1000).toFixed(1)}L`}
            dates={trendDates}
            selectedDate={selectedDate}
            selectionSource={selectionMeta.source}
            selectionSeq={selectionMeta.seq}
            readOnly={effectiveReadOnly}
            activeBarClass="bg-yellow-300"
            filledBarClass="bg-yellow-300/45 group-hover:bg-yellow-300/70"
            getEntry={(dStr) => {
              const wt = logsByDate[dStr]?.waterMl ?? 0;
              return {
                pct: profile.waterGoalMl > 0 ? Math.min(100, Math.round((wt / profile.waterGoalMl) * 100)) : 0,
                hasValue: wt > 0,
                valueLabel: wt > 0 ? `${(wt / 1000).toFixed(1)}L` : '—',
              };
            }}
            onSelectDate={(dStr) => handleSelectDate(dStr, 'bar')}
          />
        </section>
      </div>

      {/* ══════════════════════════════════════════════════════════════════════
          PERIOD & CYCLE TRACKER (Her Health Dashboard only, above Daily Log)
          ══════════════════════════════════════════════════════════════════════ */}
      {profile.gender === 'female' && (!effectiveReadOnly || cycle !== null) && (
        <div
          className={`snap-start scroll-mt-[68px] sm:scroll-mt-[76px] pt-0.5 ${
            effectiveReadOnly ? 'pb-16 sm:pb-8' : ''
          }`}
        >
          <PeriodTrackerCard
            cycle={cycle}
            readOnly={effectiveReadOnly}
            ringProps={cardRing}
            selectedDate={selectedDate}
            todayDate={todayDate}
            healthLogsByDate={logsByDate}
            waterGoalMl={profile.waterGoalMl}
            weightUnit={profile.weightUnit}
            onSelectDate={onSelectDate}
            onStartPeriod={onStartPeriod}
            onEndPeriod={onEndPeriod}
            onUpdatePeriod={onUpdatePeriod}
            onDeletePeriod={onDeletePeriod}
            onSaveCycleDaily={onSaveCycleDaily}
            onUpdateCycleSettings={onUpdateCycleSettings}
            onSendCareCheckin={readOnly ? onSendCareCheckin : undefined}
            openCycleToken={openCycleToken + localOpenCycleToken}
          />
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════
          DAILY WELLNESS NOTE
          ══════════════════════════════════════════════════════════════════════ */}
      <div
        hidden={effectiveReadOnly}
        className="snap-start scroll-mt-[68px] sm:scroll-mt-[76px] pt-1 pb-16 sm:pb-8"
      >
        <form
          onSubmit={handleSaveNote}
          className="rounded-[26px] bg-[#0A0A0F] border border-white/[0.08] p-3.5 sm:p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-300 shrink-0">
            <Sparkles className="w-4 h-4 text-amber-400" />
            <span>Daily Log Note ({selectedDateDisplay}):</span>
          </div>
          <input
            type="text"
            maxLength={280}
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            placeholder="Add a note for today (e.g. Evening walk together, post-workout weigh-in)..."
            className="flex-1 min-h-[44px] bg-black border border-white/10 rounded-[11px] px-3.5 text-base sm:text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-400/60"
          />
          <button
            type="submit"
            disabled={savingField === 'note'}
            className="min-h-[44px] px-5 rounded-[11px] bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 active:scale-95"
          >
            {savingField === 'note' ? 'Saving...' : 'Save Note'}
          </button>
        </form>
      </div>

      {/* ══════════════════════════════════════════════════════════════════════
          CUSTOMIZE DAILY TARGETS MODAL / DRAWER
          ══════════════════════════════════════════════════════════════════════ */}
      {isGoalsOpen &&
        !readOnly &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget && savingField !== 'goals') setIsGoalsOpen(false);
            }}
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Customize ${profile.name}’s Targets`}
              className="w-full sm:max-w-md max-h-[90dvh] flex flex-col rounded-t-[28px] sm:rounded-[28px] bg-[#0A0A0F] border border-white/10 text-zinc-100 shadow-2xl overflow-hidden"
            >
            {/* Modal Header */}
            <div
              onTouchStart={(e) => {
                if (savingField === 'goals' || e.touches.length !== 1) return;
                (e.currentTarget as HTMLDivElement).dataset.sy = String(e.touches[0].clientY);
              }}
              onTouchEnd={(e) => {
                const startY = Number((e.currentTarget as HTMLDivElement).dataset.sy || 0);
                delete (e.currentTarget as HTMLDivElement).dataset.sy;
                const endY = e.changedTouches[0]?.clientY ?? 0;
                if (startY && endY - startY > 72 && savingField !== 'goals') {
                  setIsGoalsOpen(false);
                }
              }}
              className="shrink-0 p-4 sm:p-5 pb-3 border-b border-white/10 bg-[#0A0A0F]"
            >
              <div className="w-10 h-1 bg-zinc-700 rounded-full mx-auto mb-3 sm:hidden" />
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-semibold text-white">
                    Customize {profile.name}’s Targets
                  </h3>
                  <p className="text-xs text-zinc-400">
                    Saved automatically across your devices
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingField === 'goals'}
                  onClick={() => setIsGoalsOpen(false)}
                  aria-label="Close Targets Drawer"
                  className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/5 transition-colors disabled:opacity-40"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Body & Form */}
            <form onSubmit={handleSaveGoalsSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
              <div className="overflow-y-auto overscroll-contain flex-1 p-4 sm:p-5 space-y-4 no-scrollbar">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">Profile Name</label>
                    <input
                      type="text"
                      maxLength={60}
                      value={goalName}
                      onChange={(e) => setGoalName(e.target.value)}
                      className="w-full min-h-[44px] bg-black border border-white/10 rounded-xl px-3 text-base sm:text-sm text-white focus:outline-none focus:border-accent-500/60"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">Weight Unit</label>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-black border border-white/10 rounded-xl">
                      {(['kg', 'lbs'] as const).map((u) => (
                        <button
                          key={u}
                          type="button"
                          onClick={() => setGoalWeightUnit(u)}
                          className={`min-h-[40px] rounded-lg text-xs font-mono font-semibold transition-colors ${
                            goalWeightUnit === u
                              ? 'bg-accent-500 text-zinc-950'
                              : 'text-zinc-400 hover:text-white'
                          }`}
                        >
                          {u}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">
                      Starting Weight ({goalWeightUnit})
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="500"
                      value={goalStartWeight}
                      onChange={(e) => setGoalStartWeight(e.target.value)}
                      className="w-full min-h-[44px] bg-black border border-white/10 rounded-xl px-3 text-base sm:text-sm font-mono tabular-nums text-white focus:outline-none focus:border-accent-500/60"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">
                      Target Weight ({goalWeightUnit})
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="500"
                      value={goalTargetWeight}
                      onChange={(e) => setGoalTargetWeight(e.target.value)}
                      className="w-full min-h-[44px] bg-black border border-white/10 rounded-xl px-3 text-base sm:text-sm font-mono tabular-nums text-white focus:outline-none focus:border-accent-500/60"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Daily Steps Target</label>
                  <input
                    type="number"
                    min="100"
                    max="100000"
                    value={goalSteps}
                    onChange={(e) => setGoalSteps(e.target.value)}
                    className="w-full min-h-[44px] bg-black border border-white/10 rounded-xl px-3 text-base sm:text-sm font-mono tabular-nums text-white focus:outline-none focus:border-green-300/60"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">Sleep Target (Hours)</label>
                    <input
                      type="number"
                      min="1"
                      max="24"
                      value={goalSleepHours}
                      onChange={(e) => setGoalSleepHours(e.target.value)}
                      className="w-full min-h-[44px] bg-black border border-white/10 rounded-xl px-3 text-base sm:text-sm font-mono tabular-nums text-white focus:outline-none focus:border-purple-300/60"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">Sleep Target (Minutes)</label>
                    <input
                      type="number"
                      min="0"
                      max="59"
                      value={goalSleepMins}
                      onChange={(e) => setGoalSleepMins(e.target.value)}
                      className="w-full min-h-[44px] bg-black border border-white/10 rounded-xl px-3 text-base sm:text-sm font-mono tabular-nums text-white focus:outline-none focus:border-purple-300/60"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-zinc-400 mb-1">
                    Daily Water Target (ml)
                  </label>
                  <input
                    type="number"
                    min="250"
                    max="15000"
                    step="50"
                    value={goalWaterMl}
                    onChange={(e) => setGoalWaterMl(e.target.value)}
                    className="w-full min-h-[44px] bg-black border border-white/10 rounded-xl px-3 text-base sm:text-sm font-mono tabular-nums text-white focus:outline-none focus:border-yellow-300/60"
                  />
                </div>
              </div>

              {/* Sticky Footer: 50/50 balanced 48px concentric buttons (28 - 16 - 1 = 11px) */}
              <div className="shrink-0 p-4 border-t border-white/10 bg-[#0A0A0F] grid grid-cols-2 gap-3 w-full">
                <button
                  type="button"
                  disabled={savingField === 'goals'}
                  onClick={() => setIsGoalsOpen(false)}
                  className="w-full min-h-[48px] h-12 rounded-[11px] bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-300 transition-colors flex items-center justify-center active:scale-95 cursor-pointer disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingField === 'goals'}
                  className="w-full min-h-[48px] h-12 rounded-[11px] bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold transition-all flex items-center justify-center active:scale-95 shadow-md shadow-white/5 cursor-pointer disabled:opacity-40"
                >
                  {savingField === 'goals' ? 'Saving...' : 'Save Targets'}
                </button>
              </div>
            </form>
          </div>
        </div>,
          document.body
        )}

      {/* ══════════════════════════════════════════════════════════════════════
          VIEW DAILY NOTES SHEET
          ══════════════════════════════════════════════════════════════════════ */}
      <Sheet
        open={isNotesOpen}
        onClose={() => setIsNotesOpen(false)}
        size="md"
        eyebrow="Daily Notes"
        title={`${profile.name}’s Daily Notes`}
        description={
          dailyNotes.length > 0
            ? `${dailyNotes.length} recorded ${dailyNotes.length === 1 ? 'note' : 'notes'}`
            : undefined
        }
      >
        {dailyNotes.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <div className="w-11 h-11 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto text-accent-400">
              <NotebookText className="w-5 h-5" />
            </div>
            <p className="text-sm font-medium text-white">No daily notes recorded yet</p>
            <p className="text-xs text-zinc-400 leading-relaxed">
              {readOnly
                ? `${profile.name} hasn’t saved any daily notes yet.`
                : 'Save a note at the bottom of your Health dashboard to keep a daily record.'}
            </p>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {dailyNotes.map((entry) => {
              const d = new Date(`${entry.date}T12:00:00`);
              const dayLabel = d.toLocaleDateString('en-US', {
                weekday: 'long',
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              });
              const isTodayEntry = entry.date === todayDate;
              const isSelectedEntry = entry.date === selectedDate;
              return (
                <li key={entry.id || entry.date}>
                  <button
                    type="button"
                    onClick={() => {
                      handleSelectDate(entry.date, 'top');
                      setIsNotesOpen(false);
                    }}
                    className={`w-full text-left rounded-2xl border p-3.5 space-y-1.5 transition-colors cursor-pointer active:scale-[0.99] ${
                      isSelectedEntry
                        ? 'bg-white/[0.06] border-accent-500/40'
                        : 'bg-black/60 border-white/[0.08] hover:border-white/20 hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-accent-300">{dayLabel}</span>
                      {isTodayEntry && (
                        <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-accent-500/15 border border-accent-500/30 text-accent-300 shrink-0">
                          Today
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-zinc-100 leading-relaxed whitespace-pre-wrap break-words">
                      {entry.note}
                    </p>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Sheet>
    </div>
  );
};
