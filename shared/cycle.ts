/**
 * Pure TypeScript cycle math, prediction, calendar classification, and validation.
 * Zero DOM or Node imports — shared between client UI and server routes/cron.
 */

export const CYCLE_FLOWS = ['none', 'spotting', 'light', 'medium', 'heavy'] as const;
export type CycleFlow = (typeof CYCLE_FLOWS)[number];

export const CYCLE_SYMPTOMS = [
  'cramps',
  'fatigue',
  'bloating',
  'headache',
  'mood_swings',
  'tender',
  'cravings',
  'acne',
] as const;
export type CycleSymptom = (typeof CYCLE_SYMPTOMS)[number];

export interface CycleTrackCategory {
  id: 'physical' | 'mood' | 'energy';
  title: string;
  options: { id: string; label: string }[];
}

export const CYCLE_TRACK_CATEGORIES: CycleTrackCategory[] = [
  {
    id: 'physical',
    title: 'Physical Symptoms',
    options: [
      { id: 'cramps', label: 'Cramps' },
      { id: 'backache', label: 'Backache' },
      { id: 'bloating', label: 'Bloating' },
      { id: 'headache', label: 'Headache' },
      { id: 'fatigue', label: 'Fatigue' },
      { id: 'tender', label: 'Tenderness' },
      { id: 'nausea', label: 'Nausea' },
      { id: 'acne', label: 'Breakouts' },
    ],
  },
  {
    id: 'mood',
    title: 'Mood & Feelings',
    options: [
      { id: 'calm', label: 'Calm' },
      { id: 'happy', label: 'Happy' },
      { id: 'sensitive', label: 'Sensitive' },
      { id: 'anxious', label: 'Anxious' },
      { id: 'mood_swings', label: 'Mood swings' },
      { id: 'irritable', label: 'Irritable' },
    ],
  },
  {
    id: 'energy',
    title: 'Energy, Cravings & Signals',
    options: [
      { id: 'high_energy', label: 'High energy' },
      { id: 'low_energy', label: 'Low energy' },
      { id: 'cravings', label: 'Cravings' },
      { id: 'restless_sleep', label: 'Restless sleep' },
      { id: 'brain_fog', label: 'Brain fog' },
      { id: 'clear_fluid', label: 'Clear fluid' },
    ],
  },
];

export const CYCLE_TAG_LABELS: Record<string, string> = Object.fromEntries(
  CYCLE_TRACK_CATEGORIES.flatMap((cat) => cat.options.map((opt) => [opt.id, opt.label]))
);

export function formatCycleTag(tag: string): string {
  return CYCLE_TAG_LABELS[tag] ?? tag.replace(/_/g, ' ');
}

export type CyclePhase = 'period' | 'follicular' | 'ovulation' | 'luteal';
export type CycleCalendarDayKind = 'logged_period' | 'predicted_period' | 'ovulation' | 'fertile';

export interface CyclePhaseGuideItem {
  phase: CyclePhase;
  name: string;
  shortName: string;
  typicalDays: string;
  accentHex: string;
  tagline: string;
  whatHappens: string;
  selfCareTip: string;
  partnerTip: string;
}

export const CYCLE_PHASES_GUIDE: CyclePhaseGuideItem[] = [
  {
    phase: 'period',
    name: 'Menstrual Phase',
    shortName: 'Period',
    typicalDays: 'Days 1–5',
    accentHex: '#fb7185',
    tagline: 'Rest, release & gentle warmth',
    whatHappens:
      'Estrogen and progesterone drop to their lowest levels as the uterine lining sheds. Energy can dip naturally during the first few days.',
    selfCareTip:
      'Prioritize warm meals, hydration, iron-rich foods, heat therapy for cramps, and lighter movement like stretching or walking.',
    partnerTip:
      'Offer extra warmth, check in on cramps or fatigue, handle small chores without being asked, and keep comfort snacks handy.',
  },
  {
    phase: 'follicular',
    name: 'Follicular Phase',
    shortName: 'Follicular',
    typicalDays: 'Days 6–12',
    accentHex: '#fda4af',
    tagline: 'Rising estrogen & fresh momentum',
    whatHappens:
      'Estrogen climbs steadily while follicles mature. Mental clarity, stamina, and upbeat mood often bounce back noticeably.',
    selfCareTip:
      'Great window for challenging workouts, planning projects, social plans, and balanced protein + complex carbs.',
    partnerTip:
      'Good energy for active dates, new plans, and shared projects together.',
  },
  {
    phase: 'ovulation',
    name: 'Ovulation Window',
    shortName: 'Ovulation',
    typicalDays: 'Mid-cycle peak',
    accentHex: '#2dd4bf',
    tagline: 'Peak fertility & confidence',
    whatHappens:
      'Estrogen peaks and triggers a surge in LH to release an egg. Energy, communication, and temperature cues often peak around this window.',
    selfCareTip:
      'Stay well hydrated, enjoy higher-intensity movement if it feels good, and note cervical fluid or mild mid-cycle twinges.',
    partnerTip:
      'Peak social energy and closeness; keep plans thoughtful and attentive.',
  },
  {
    phase: 'luteal',
    name: 'Luteal Phase',
    shortName: 'Luteal',
    typicalDays: 'Last ~14 days',
    accentHex: '#c084fc',
    tagline: 'Wind down & nurture steadiness',
    whatHappens:
      'Progesterone rises after ovulation, then dips if pregnancy does not occur — often bringing PMS sensitivity, bloating, cravings, or sleep changes.',
    selfCareTip:
      'Lean into earlier sleep, magnesium-rich foods, steady blood sugar, and gentler expectations in the final days before your period.',
    partnerTip:
      'Be extra patient and reassuring if mood sensitivity or fatigue shows up, and support calmer evenings.',
  },
];

export const MIN_CYCLE_LENGTH = 21;
export const MAX_CYCLE_LENGTH = 45;
export const MIN_PERIOD_LENGTH = 2;
export const MAX_PERIOD_LENGTH = 10;
/** Maximum inclusive days for a single logged period (diffDays <= 19). */
export const MAX_PERIOD_SPAN_DAYS = 20;

export interface CycleSettingsData {
  averageCycleLength: number;
  averagePeriodLength: number;
  shareWithPartner: boolean;
  reminderEnabled: boolean;
}

export const DEFAULT_CYCLE_SETTINGS: CycleSettingsData = {
  averageCycleLength: 28,
  averagePeriodLength: 5,
  shareWithPartner: true,
  reminderEnabled: false,
};

export interface CyclePeriodData {
  id: string;
  startDate: string;
  endDate: string | null;
  updatedAt?: string | null;
}

export interface CycleDailyLogData {
  id: string;
  date: string;
  flow: CycleFlow;
  symptoms: string[];
  note: string;
  updatedAt?: string | null;
}

export interface CycleBundle {
  settings: CycleSettingsData;
  periods: CyclePeriodData[];
  logs: CycleDailyLogData[];
}

export interface CycleAverages {
  effectiveCycleLength: number;
  effectivePeriodLength: number;
  usedRollingCycleAverage: boolean;
  usedRollingPeriodAverage: boolean;
  cycleSampleCount: number;
  periodSampleCount: number;
}

export interface CycleHistoryEntry {
  id: string;
  startDate: string;
  endDate: string | null;
  periodDays: number | null;
  cycleLengthDays: number | null;
}

export interface CycleSummary {
  activePeriod: CyclePeriodData | null;
  currentCycleStart: string | null;
  cycleDay: number | null;
  phase: CyclePhase | null;
  phaseLabel: string;
  supportiveHint: string;
  partnerHint: string;
  nextPeriodStart: string | null;
  nextPeriodEnd: string | null;
  daysUntilNextPeriod: number | null;
  ovulationDate: string | null;
  fertileWindowStart: string | null;
  fertileWindowEnd: string | null;
  averages: CycleAverages;
  cycleHistory: CycleHistoryEntry[];
}

const MS_PER_DAY = 86_400_000;

function parseYmdParts(dateStr: string): [number, number, number] | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7));
  const day = Number(dateStr.slice(8, 10));
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }
  return [year, month, day];
}

export function isValidYmd(dateStr: string): boolean {
  return parseYmdParts(dateStr) !== null;
}

function toUtcMs(dateStr: string): number {
  const parts = parseYmdParts(dateStr);
  if (!parts) return NaN;
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

export function addDaysUtc(dateStr: string, days: number): string {
  const parts = parseYmdParts(dateStr);
  if (!parts) return dateStr;
  const utc = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  return utc.toISOString().slice(0, 10);
}

/** Signed day difference from `fromStr` to `toStr` (`toStr - fromStr` in whole UTC days). */
export function diffDays(fromStr: string, toStr: string): number {
  const a = toUtcMs(fromStr);
  const b = toUtcMs(toStr);
  return Math.round((b - a) / MS_PER_DAY);
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function validateCycleLength(value: number): string | null {
  if (!Number.isInteger(value) || value < MIN_CYCLE_LENGTH || value > MAX_CYCLE_LENGTH) {
    return `Cycle length must be between ${MIN_CYCLE_LENGTH} and ${MAX_CYCLE_LENGTH} days.`;
  }
  return null;
}

export function validatePeriodLength(value: number): string | null {
  if (!Number.isInteger(value) || value < MIN_PERIOD_LENGTH || value > MAX_PERIOD_LENGTH) {
    return `Period length must be between ${MIN_PERIOD_LENGTH} and ${MAX_PERIOD_LENGTH} days.`;
  }
  return null;
}

function sortPeriodsAsc(periods: readonly CyclePeriodData[]): CyclePeriodData[] {
  return [...periods].sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/**
 * Computes effective cycle and period lengths using rolling averages once >=2 valid samples exist,
 * falling back cleanly to the saved default settings otherwise.
 */
export function computeCycleAverages(
  periods: readonly CyclePeriodData[],
  settings: Pick<CycleSettingsData, 'averageCycleLength' | 'averagePeriodLength'>
): CycleAverages {
  const sorted = sortPeriodsAsc(periods);

  const cycleLengths: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const len = diffDays(sorted[i - 1].startDate, sorted[i].startDate);
    if (len >= 15 && len <= 60) {
      cycleLengths.push(len);
    }
  }

  const periodLengths: number[] = [];
  for (const p of sorted) {
    if (p.endDate !== null) {
      const days = diffDays(p.startDate, p.endDate) + 1;
      if (days >= 1 && days <= 15) {
        periodLengths.push(days);
      }
    }
  }

  const usedRollingCycleAverage = cycleLengths.length >= 2;
  const usedRollingPeriodAverage = periodLengths.length >= 2;

  const effectiveCycleLength = usedRollingCycleAverage
    ? clamp(
        Math.round(cycleLengths.reduce((sum, n) => sum + n, 0) / cycleLengths.length),
        MIN_CYCLE_LENGTH,
        MAX_CYCLE_LENGTH
      )
    : clamp(Math.round(settings.averageCycleLength), MIN_CYCLE_LENGTH, MAX_CYCLE_LENGTH);

  const effectivePeriodLength = usedRollingPeriodAverage
    ? clamp(
        Math.round(periodLengths.reduce((sum, n) => sum + n, 0) / periodLengths.length),
        MIN_PERIOD_LENGTH,
        MAX_PERIOD_LENGTH
      )
    : clamp(Math.round(settings.averagePeriodLength), MIN_PERIOD_LENGTH, MAX_PERIOD_LENGTH);

  return {
    effectiveCycleLength,
    effectivePeriodLength,
    usedRollingCycleAverage,
    usedRollingPeriodAverage,
    cycleSampleCount: cycleLengths.length,
    periodSampleCount: periodLengths.length,
  };
}

const PHASE_COPY: Record<CyclePhase, { label: string; hint: string; partnerHint: string }> = {
  period: {
    label: 'Period',
    hint: 'Focus on rest, warmth, and staying hydrated.',
    partnerHint: 'Currently on her period — extra warmth, rest, and gentle care help.',
  },
  follicular: {
    label: 'Follicular',
    hint: 'Energy often builds steadily through this phase.',
    partnerHint: 'In her follicular phase — energy is usually building back up.',
  },
  ovulation: {
    label: 'Ovulation window',
    hint: 'Estimated fertile window and peak mid-cycle phase.',
    partnerHint: 'Around her estimated ovulation window.',
  },
  luteal: {
    label: 'Luteal',
    hint: 'Wind-down phase ahead of the next period — be gentle with yourself.',
    partnerHint: 'In her luteal phase ahead of her next period — extra patience and comfort go a long way.',
  },
};

export function computeCycleSummary(
  periods: readonly CyclePeriodData[],
  settings: CycleSettingsData,
  referenceDate: string
): CycleSummary {
  const sorted = sortPeriodsAsc(periods);
  const averages = computeCycleAverages(sorted, settings);

  const cycleHistory: CycleHistoryEntry[] = sorted
    .map((p, i) => {
      const periodDays = p.endDate !== null ? diffDays(p.startDate, p.endDate) + 1 : null;
      let cycleLengthDays: number | null = null;
      if (i < sorted.length - 1) {
        const len = diffDays(p.startDate, sorted[i + 1].startDate);
        if (len >= 15 && len <= 60) cycleLengthDays = len;
      }
      return {
        id: p.id,
        startDate: p.startDate,
        endDate: p.endDate,
        periodDays,
        cycleLengthDays,
      };
    })
    .reverse();

  let activePeriod: CyclePeriodData | null = null;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    if (p.startDate > referenceDate) continue;
    const isActive =
      p.endDate !== null
        ? referenceDate <= p.endDate
        : diffDays(p.startDate, referenceDate) <= 14;
    if (isActive) {
      activePeriod = p;
      break;
    }
  }

  let currentCycleStart: string | null = null;
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (sorted[i].startDate <= referenceDate) {
      currentCycleStart = sorted[i].startDate;
      break;
    }
  }

  if (!currentCycleStart) {
    return {
      activePeriod: null,
      currentCycleStart: null,
      cycleDay: null,
      phase: null,
      phaseLabel: 'Ready to track',
      supportiveHint: 'Log the start of your period to unlock cycle predictions and fertile windows.',
      partnerHint: 'Cycle insights will appear once a period is logged.',
      nextPeriodStart: null,
      nextPeriodEnd: null,
      daysUntilNextPeriod: null,
      ovulationDate: null,
      fertileWindowStart: null,
      fertileWindowEnd: null,
      averages,
      cycleHistory,
    };
  }

  const cycleDay = diffDays(currentCycleStart, referenceDate) + 1;
  let nextPeriodStart = addDaysUtc(currentCycleStart, averages.effectiveCycleLength);
  let daysUntilNextPeriod = diffDays(referenceDate, nextPeriodStart);
  while (daysUntilNextPeriod < -14) {
    nextPeriodStart = addDaysUtc(nextPeriodStart, averages.effectiveCycleLength);
    daysUntilNextPeriod = diffDays(referenceDate, nextPeriodStart);
  }
  const nextPeriodEnd = addDaysUtc(nextPeriodStart, averages.effectivePeriodLength - 1);
  const ovulationDate = addDaysUtc(nextPeriodStart, -14);
  const fertileWindowStart = addDaysUtc(ovulationDate, -5);
  const fertileWindowEnd = addDaysUtc(ovulationDate, 1);

  let phase: CyclePhase;
  if (activePeriod !== null) {
    phase = 'period';
  } else if (referenceDate >= fertileWindowStart && referenceDate <= fertileWindowEnd) {
    phase = 'ovulation';
  } else if (referenceDate < fertileWindowStart) {
    phase = 'follicular';
  } else {
    phase = 'luteal';
  }

  const copy = PHASE_COPY[phase];

  return {
    activePeriod,
    currentCycleStart,
    cycleDay,
    phase,
    phaseLabel: copy.label,
    supportiveHint: copy.hint,
    partnerHint: copy.partnerHint,
    nextPeriodStart,
    nextPeriodEnd,
    daysUntilNextPeriod,
    ovulationDate,
    fertileWindowStart,
    fertileWindowEnd,
    averages,
    cycleHistory,
  };
}

/**
 * Classifies a calendar date for display with strict precedence:
 * logged_period > predicted_period > ovulation > fertile.
 */
export function classifyCycleCalendarDay(
  dateStr: string,
  periods: readonly CyclePeriodData[],
  summary: CycleSummary
): CycleCalendarDayKind | null {
  const activeReferenceDate =
    summary.activePeriod && summary.cycleDay !== null
      ? addDaysUtc(summary.activePeriod.startDate, summary.cycleDay - 1)
      : null;

  for (const p of periods) {
    if (p.endDate !== null) {
      if (dateStr >= p.startDate && dateStr <= p.endDate) return 'logged_period';
    } else if (
      summary.activePeriod?.id === p.id &&
      activeReferenceDate !== null &&
      dateStr >= p.startDate &&
      dateStr <= activeReferenceDate
    ) {
      return 'logged_period';
    } else if (dateStr === p.startDate) {
      return 'logged_period';
    }
  }

  if (summary.nextPeriodStart && summary.nextPeriodEnd) {
    if (dateStr >= summary.nextPeriodStart && dateStr <= summary.nextPeriodEnd) {
      return 'predicted_period';
    }
  }

  if (summary.ovulationDate && dateStr === summary.ovulationDate) {
    return 'ovulation';
  }

  if (summary.fertileWindowStart && summary.fertileWindowEnd) {
    if (dateStr >= summary.fertileWindowStart && dateStr <= summary.fertileWindowEnd) {
      return 'fertile';
    }
  }

  return null;
}

/**
 * Validates a period date range and ensures it does not overlap existing periods.
 * Enforces the same max 20 inclusive days (`endDate - startDate <= 19`) as SQL `cycle_periods_max_span`.
 */
export function validatePeriodRange(
  startDate: string,
  endDate: string | null,
  existingPeriods: readonly CyclePeriodData[],
  excludeId?: string
): string | null {
  if (!isValidYmd(startDate)) return 'Invalid period start date.';
  if (endDate !== null) {
    if (!isValidYmd(endDate)) return 'Invalid period end date.';
    if (endDate < startDate) return 'End date cannot be before start date.';
    if (diffDays(startDate, endDate) > MAX_PERIOD_SPAN_DAYS - 1) {
      return `A single period cannot exceed ${MAX_PERIOD_SPAN_DAYS} days.`;
    }
  }

  const rangeEnd = endDate ?? startDate;
  for (const p of existingPeriods) {
    if (excludeId && p.id === excludeId) continue;
    const otherEnd = p.endDate ?? p.startDate;
    if (startDate <= otherEnd && rangeEnd >= p.startDate) {
      return 'This period overlaps with an existing logged period.';
    }
  }

  return null;
}
