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
  id: 'discharge' | 'physical' | 'mood' | 'energy';
  title: string;
  options: { id: string; label: string }[];
}

export const CYCLE_TRACK_CATEGORIES: CycleTrackCategory[] = [
  {
    id: 'discharge',
    title: 'Discharge & Cervical Fluid',
    options: [
      { id: 'dry', label: 'Dry' },
      { id: 'sticky', label: 'Sticky' },
      { id: 'creamy', label: 'Creamy' },
      { id: 'watery', label: 'Watery' },
      { id: 'clear_fluid', label: 'Egg-white / Clear' },
    ],
  },
  {
    id: 'mood',
    title: 'Mood & Feelings',
    options: [
      { id: 'calm', label: 'Calm' },
      { id: 'happy', label: 'Happy' },
      { id: 'confident', label: 'Confident' },
      { id: 'sensitive', label: 'Sensitive' },
      { id: 'anxious', label: 'Anxious' },
      { id: 'mood_swings', label: 'Mood swings' },
      { id: 'irritable', label: 'Irritable' },
    ],
  },
  {
    id: 'physical',
    title: 'Physical Signs',
    options: [
      { id: 'cramps', label: 'Cramps' },
      { id: 'ovulation_pain', label: 'Ovulation twinge' },
      { id: 'backache', label: 'Backache' },
      { id: 'bloating', label: 'Bloating' },
      { id: 'tender', label: 'Tenderness' },
      { id: 'headache', label: 'Headache' },
      { id: 'fatigue', label: 'Fatigue' },
      { id: 'nausea', label: 'Nausea' },
      { id: 'acne', label: 'Breakouts' },
    ],
  },
  {
    id: 'energy',
    title: 'Energy & Rest',
    options: [
      { id: 'high_energy', label: 'High energy' },
      { id: 'focused', label: 'Clear mind' },
      { id: 'cravings', label: 'Cravings' },
      { id: 'low_energy', label: 'Low energy' },
      { id: 'restless_sleep', label: 'Restless sleep' },
      { id: 'brain_fog', label: 'Brain fog' },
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
    accentHex: '#38bdf8',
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
  shareSymptomsWithPartner: boolean;
  reminderEnabled: boolean;
  notifyPartnerOnLog: boolean;
}

export const DEFAULT_CYCLE_SETTINGS: CycleSettingsData = {
  averageCycleLength: 28,
  averagePeriodLength: 5,
  shareWithPartner: true,
  shareSymptomsWithPartner: true,
  reminderEnabled: false,
  notifyPartnerOnLog: false,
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
  partnerCycleAlerts?: boolean;
  partnerCycleEmailAlerts?: boolean;
}

export interface CycleAverages {
  effectiveCycleLength: number;
  effectivePeriodLength: number;
  usedRollingCycleAverage: boolean;
  usedRollingPeriodAverage: boolean;
  cycleSampleCount: number;
  periodSampleCount: number;
  cycleVariabilityDays: number | null;
  cycleSpanMin: number | null;
  cycleSpanMax: number | null;
  predictionConfidence: 'high' | 'medium' | 'baseline';
  predictionUncertaintyDays: number;
  estimatedLutealLength: number;
  usedPersonalLutealLength: boolean;
  recentShiftDetected: boolean;
}

export interface CycleHistoryEntry {
  id: string;
  startDate: string;
  endDate: string | null;
  periodDays: number | null;
  cycleLengthDays: number | null;
}

export interface CyclePhaseWindows {
  periodStartDay: number;
  periodEndDay: number;
  follicularStartDay: number | null;
  follicularEndDay: number | null;
  fertileStartDay: number;
  fertileEndDay: number;
  ovulationDay: number;
  lutealStartDay: number;
  lutealEndDay: number;
}

export interface CycleSummary {
  activePeriod: CyclePeriodData | null;
  currentCycleStart: string | null;
  currentPeriodLength: number | null;
  cycleDay: number | null;
  phase: CyclePhase | null;
  phaseLabel: string;
  supportiveHint: string;
  partnerHint: string;
  nextPeriodStart: string | null;
  nextPeriodEnd: string | null;
  daysUntilNextPeriod: number | null;
  ovulationDate: string | null;
  ovulationMethod: 'logged_signal' | 'cycle_math';
  fertileWindowStart: string | null;
  fertileWindowEnd: string | null;
  phaseWindows: CyclePhaseWindows | null;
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

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function expWeightedMean(values: readonly number[], decay = 0.72): number {
  let weightedSum = 0;
  let weightTotal = 0;
  for (let i = 0; i < values.length; i++) {
    const w = Math.pow(decay, values.length - 1 - i);
    weightedSum += values[i] * w;
    weightTotal += w;
  }
  return weightTotal > 0 ? weightedSum / weightTotal : 0;
}

function expWeightedStd(values: readonly number[], mean: number, decay = 0.72): number {
  if (values.length < 2) return 0;
  let varSum = 0;
  let weightTotal = 0;
  for (let i = 0; i < values.length; i++) {
    const w = Math.pow(decay, values.length - 1 - i);
    const diff = values[i] - mean;
    varSum += w * diff * diff;
    weightTotal += w;
  }
  return weightTotal > 0 ? Math.sqrt(varSum / weightTotal) : 0;
}

/** Filters isolated stress/illness outlier cycles using Median Absolute Deviation (MAD). */
function trimOutliersMad(values: readonly number[], minTolerance: number): number[] {
  if (values.length < 4) return [...values];
  const median = medianOf(values);
  const deviations = values.map((v) => Math.abs(v - median));
  const mad = medianOf(deviations);
  const tolerance = Math.max(minTolerance, Math.round(mad * 2.5));
  const filtered = values.filter((v) => Math.abs(v - median) <= tolerance);
  return filtered.length >= 2 ? filtered : [...values];
}

/** Detects when the latest 3 cycles have shifted consistently away from the earlier rhythm. */
function detectRecentCycleShift(cycles: readonly number[]): boolean {
  if (cycles.length < 5) return false;
  const older = cycles.slice(0, -3);
  const latest3 = cycles.slice(-3);
  const olderMed = medianOf(older);
  const latestMed = medianOf(latest3);
  const latestSpread = Math.max(...latest3) - Math.min(...latest3);
  return Math.abs(latestMed - olderMed) >= 3 && latestSpread <= 4;
}

function inferOvulationFromLogs(
  cycleStart: string,
  periodLength: number,
  nextPeriodStart: string,
  baselineLuteal: number,
  logs: readonly CycleDailyLogData[]
): { ovulationDate: string; ovulationMethod: 'logged_signal' | 'cycle_math' } {
  const minOvDayDate = addDaysUtc(cycleStart, periodLength + 1);
  const maxOvDayDate = addDaysUtc(nextPeriodStart, -9);
  const clampedMin = minOvDayDate <= maxOvDayDate ? minOvDayDate : addDaysUtc(cycleStart, Math.max(1, periodLength));
  let ovulationDate = addDaysUtc(nextPeriodStart, -baselineLuteal);
  if (ovulationDate < clampedMin) ovulationDate = clampedMin;
  if (ovulationDate > maxOvDayDate) ovulationDate = maxOvDayDate;

  let bestScore = 0;
  let bestOvDate: string | null = null;

  for (const l of logs) {
    if (l.date < clampedMin || l.date > maxOvDayDate) continue;
    let cueScore = 0;
    const hasClear = l.symptoms.includes('clear_fluid');
    const hasPain = l.symptoms.includes('ovulation_pain');
    const hasWatery = l.symptoms.includes('watery');
    if (hasClear) cueScore += 3;
    if (hasPain) cueScore += 2.5;
    if (hasWatery) cueScore += 1.5;
    if (cueScore < 1.5) continue;

    // Mucus peaks ~1 day before ovulation; standalone ovulation pain aligns with the day itself.
    const candidateOv = hasClear || hasWatery ? addDaysUtc(l.date, 1) : l.date;
    if (candidateOv < clampedMin || candidateOv > maxOvDayDate) continue;

    const proximityPenalty = Math.abs(diffDays(ovulationDate, candidateOv)) * 0.08;
    const total = cueScore - proximityPenalty;
    if (total > bestScore + 1e-6 || (Math.abs(total - bestScore) <= 1e-6 && (!bestOvDate || candidateOv > bestOvDate))) {
      bestScore = total;
      bestOvDate = candidateOv;
    }
  }

  if (bestOvDate) {
    return { ovulationDate: bestOvDate, ovulationMethod: 'logged_signal' };
  }
  return { ovulationDate, ovulationMethod: 'cycle_math' };
}

function estimatePersonalLutealLength(
  sortedPeriods: readonly CyclePeriodData[],
  logs: readonly CycleDailyLogData[],
  effectiveCycleLength: number,
  fallbackPeriodLength: number
): { estimatedLutealLength: number; usedPersonalLutealLength: boolean } {
  const fallback = effectiveCycleLength <= 24 ? 12 : effectiveCycleLength <= 26 ? 13 : 14;
  if (sortedPeriods.length < 2 || logs.length === 0) {
    return { estimatedLutealLength: fallback, usedPersonalLutealLength: false };
  }

  const samples: number[] = [];
  for (let i = 0; i < sortedPeriods.length - 1; i++) {
    const cur = sortedPeriods[i];
    const next = sortedPeriods[i + 1];
    const cycleLen = diffDays(cur.startDate, next.startDate);
    if (cycleLen < 15 || cycleLen > 60) continue;
    const pLen =
      cur.endDate !== null
        ? clamp(diffDays(cur.startDate, cur.endDate) + 1, 1, 15)
        : fallbackPeriodLength;
    const ov = inferOvulationFromLogs(cur.startDate, pLen, next.startDate, fallback, logs);
    if (ov.ovulationMethod !== 'logged_signal') continue;
    const luteal = diffDays(ov.ovulationDate, next.startDate);
    if (luteal >= 10 && luteal <= 17) {
      samples.push(luteal);
    }
  }

  if (samples.length >= 2) {
    return {
      estimatedLutealLength: clamp(Math.round(expWeightedMean(samples.slice(-6), 0.72)), 10, 17),
      usedPersonalLutealLength: true,
    };
  }
  if (samples.length === 1) {
    return {
      estimatedLutealLength: clamp(Math.round((samples[0] * 2 + fallback) / 3), 10, 17),
      usedPersonalLutealLength: true,
    };
  }
  return { estimatedLutealLength: fallback, usedPersonalLutealLength: false };
}

/**
 * Computes effective cycle, period, and luteal lengths using MAD outlier resistance,
 * exponential recency decay, and recent-shift adaptation, falling back cleanly to saved settings.
 */
export function computeCycleAverages(
  periods: readonly CyclePeriodData[],
  settings: Pick<CycleSettingsData, 'averageCycleLength' | 'averagePeriodLength'>,
  logs: readonly CycleDailyLogData[] = []
): CycleAverages {
  const sorted = sortPeriodsAsc(periods);

  const rawCycleLengths: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const len = diffDays(sorted[i - 1].startDate, sorted[i].startDate);
    if (len >= 15 && len <= 60) {
      rawCycleLengths.push(len);
    }
  }
  const spanCycles = rawCycleLengths.slice(-6);
  const recentCycles = rawCycleLengths.slice(-8);
  const recentShiftDetected = detectRecentCycleShift(recentCycles);
  const activeWindow = recentShiftDetected ? recentCycles.slice(-4) : recentCycles;
  const decay = recentShiftDetected ? 0.55 : 0.72;
  const dampedCycles = trimOutliersMad(activeWindow, 5);

  const periodLengths: number[] = [];
  for (const p of sorted) {
    if (p.endDate !== null) {
      const days = diffDays(p.startDate, p.endDate) + 1;
      if (days >= 1 && days <= 15) {
        periodLengths.push(days);
      }
    }
  }
  const dampedPeriods = trimOutliersMad(periodLengths.slice(-8), 2);

  const usedRollingCycleAverage = recentCycles.length >= 2;
  const usedRollingPeriodAverage = periodLengths.length >= 2;
  const baselineCycle = clamp(Math.round(settings.averageCycleLength), MIN_CYCLE_LENGTH, MAX_CYCLE_LENGTH);
  const baselinePeriod = clamp(Math.round(settings.averagePeriodLength), MIN_PERIOD_LENGTH, MAX_PERIOD_LENGTH);

  let effectiveCycleLength = baselineCycle;
  if (usedRollingCycleAverage) {
    effectiveCycleLength = clamp(Math.round(expWeightedMean(dampedCycles, decay)), MIN_CYCLE_LENGTH, MAX_CYCLE_LENGTH);
  } else if (recentCycles.length === 1) {
    effectiveCycleLength = clamp(
      Math.round((recentCycles[0] + baselineCycle) / 2),
      MIN_CYCLE_LENGTH,
      MAX_CYCLE_LENGTH
    );
  }

  const effectivePeriodLength = usedRollingPeriodAverage
    ? clamp(Math.round(expWeightedMean(dampedPeriods, 0.72)), MIN_PERIOD_LENGTH, MAX_PERIOD_LENGTH)
    : periodLengths.length === 1
      ? clamp(Math.round((periodLengths[0] + baselinePeriod) / 2), MIN_PERIOD_LENGTH, MAX_PERIOD_LENGTH)
      : baselinePeriod;

  const cycleSpanMin = spanCycles.length >= 2 ? Math.min(...spanCycles) : null;
  const cycleSpanMax = spanCycles.length >= 2 ? Math.max(...spanCycles) : null;
  const cycleVariabilityDays =
    cycleSpanMin !== null && cycleSpanMax !== null ? cycleSpanMax - cycleSpanMin : null;

  const weightedStd = expWeightedStd(dampedCycles, effectiveCycleLength, decay);
  const predictionUncertaintyDays =
    recentCycles.length === 0
      ? 3
      : recentCycles.length === 1
        ? 2
        : clamp(Math.round(Math.max(1, weightedStd + (dampedCycles.length < 3 ? 0.5 : 0))), 1, 5);

  const predictionConfidence: CycleAverages['predictionConfidence'] =
    recentCycles.length >= 3 && predictionUncertaintyDays <= 2
      ? 'high'
      : recentCycles.length >= 1
        ? 'medium'
        : 'baseline';

  const { estimatedLutealLength, usedPersonalLutealLength } = estimatePersonalLutealLength(
    sorted,
    logs,
    effectiveCycleLength,
    effectivePeriodLength
  );

  return {
    effectiveCycleLength,
    effectivePeriodLength,
    usedRollingCycleAverage,
    usedRollingPeriodAverage,
    cycleSampleCount: rawCycleLengths.length,
    periodSampleCount: periodLengths.length,
    cycleVariabilityDays,
    cycleSpanMin,
    cycleSpanMax,
    predictionConfidence,
    predictionUncertaintyDays,
    estimatedLutealLength,
    usedPersonalLutealLength,
    recentShiftDetected,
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

interface PrecomputedCycleContext {
  sorted: CyclePeriodData[];
  averages: ReturnType<typeof computeCycleAverages>;
  flowByDate: Map<string, CycleFlow>;
}

function precomputeCycleContext(
  periods: readonly CyclePeriodData[],
  settings: CycleSettingsData,
  logs: readonly CycleDailyLogData[]
): PrecomputedCycleContext {
  const sorted = sortPeriodsAsc(periods);
  const averages = computeCycleAverages(sorted, settings, logs);
  const flowByDate = new Map<string, CycleFlow>();
  for (const l of logs) {
    flowByDate.set(l.date, l.flow);
  }
  return { sorted, averages, flowByDate };
}

export function computeCycleSummary(
  periods: readonly CyclePeriodData[],
  settings: CycleSettingsData,
  referenceDate: string,
  logs: readonly CycleDailyLogData[] = [],
  precomputed?: PrecomputedCycleContext
): CycleSummary {
  const { sorted, averages, flowByDate } = precomputed ?? precomputeCycleContext(periods, settings, logs);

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
    let isActive = false;
    if (p.endDate !== null) {
      isActive = referenceDate <= p.endDate;
    } else {
      const daysSinceStart = diffDays(p.startDate, referenceDate);
      const refFlow = flowByDate.get(referenceDate);
      const hasActiveFlowLog =
        refFlow === 'light' || refFlow === 'medium' || refFlow === 'heavy';
      isActive =
        daysSinceStart < averages.effectivePeriodLength ||
        (daysSinceStart < MAX_PERIOD_LENGTH && hasActiveFlowLog);
    }
    if (isActive) {
      activePeriod = p;
      break;
    }
  }

  let currentCyclePeriod: CyclePeriodData | null = null;
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (sorted[i].startDate <= referenceDate) {
      currentCyclePeriod = sorted[i];
      break;
    }
  }
  const currentCycleStart = currentCyclePeriod?.startDate ?? null;

  if (!currentCycleStart || !currentCyclePeriod) {
    return {
      activePeriod: null,
      currentCycleStart: null,
      currentPeriodLength: null,
      cycleDay: null,
      phase: null,
      phaseLabel: 'Ready to track',
      supportiveHint: 'Log the start of your period to unlock cycle predictions and fertile windows.',
      partnerHint: 'Cycle insights will appear once a period is logged.',
      nextPeriodStart: null,
      nextPeriodEnd: null,
      daysUntilNextPeriod: null,
      ovulationDate: null,
      ovulationMethod: 'cycle_math',
      fertileWindowStart: null,
      fertileWindowEnd: null,
      phaseWindows: null,
      averages,
      cycleHistory,
    };
  }

  const currentPeriodLength =
    currentCyclePeriod.endDate !== null
      ? Math.max(1, diffDays(currentCyclePeriod.startDate, currentCyclePeriod.endDate) + 1)
      : averages.effectivePeriodLength;

  const cycleDay = diffDays(currentCycleStart, referenceDate) + 1;
  const nextPeriodStart = addDaysUtc(currentCycleStart, averages.effectiveCycleLength);
  const daysUntilNextPeriod = diffDays(referenceDate, nextPeriodStart);
  const isOverdue = activePeriod === null && daysUntilNextPeriod < -14;
  const nextPeriodEnd = addDaysUtc(nextPeriodStart, averages.effectivePeriodLength - 1);

  // Adaptive luteal phase (learned from historical ovulation signals or scaled to cycle length),
  // refined by multi-cue fertile/ovulation symptoms in the current cycle.
  const { ovulationDate, ovulationMethod } = inferOvulationFromLogs(
    currentCycleStart,
    currentPeriodLength,
    nextPeriodStart,
    averages.estimatedLutealLength,
    logs
  );

  const minFertileStart = addDaysUtc(currentCycleStart, currentPeriodLength);
  const rawFertileStart = addDaysUtc(ovulationDate, -5);
  const maxFertileEnd = addDaysUtc(nextPeriodStart, -2);
  const clampedMinFertileStart = minFertileStart > maxFertileEnd ? maxFertileEnd : minFertileStart;
  const fertileWindowStart = rawFertileStart < clampedMinFertileStart ? clampedMinFertileStart : rawFertileStart;
  const rawFertileEnd = addDaysUtc(ovulationDate, 1);
  const fertileWindowEnd =
    rawFertileEnd > maxFertileEnd
      ? Math.max(0, diffDays(fertileWindowStart, maxFertileEnd)) >= 0 && maxFertileEnd >= fertileWindowStart
        ? maxFertileEnd
        : fertileWindowStart
      : rawFertileEnd < fertileWindowStart
        ? fertileWindowStart
        : rawFertileEnd;

  const totalCycleDays = Math.max(averages.effectiveCycleLength, diffDays(currentCycleStart, nextPeriodStart));
  const rawFertileStartDay = Math.max(1, diffDays(currentCycleStart, fertileWindowStart) + 1);
  const fertileEndDay = Math.max(rawFertileStartDay, diffDays(currentCycleStart, fertileWindowEnd) + 1);
  const fertileStartDay = rawFertileStartDay;
  const rawOvDay = Math.max(1, diffDays(currentCycleStart, ovulationDate) + 1);
  const ovulationDay = Math.min(Math.max(rawOvDay, fertileStartDay), fertileEndDay);

  const phaseWindows: CyclePhaseWindows = {
    periodStartDay: 1,
    periodEndDay: currentPeriodLength,
    follicularStartDay: fertileStartDay > currentPeriodLength + 1 ? currentPeriodLength + 1 : null,
    follicularEndDay: fertileStartDay > currentPeriodLength + 1 ? fertileStartDay - 1 : null,
    fertileStartDay,
    fertileEndDay,
    ovulationDay,
    lutealStartDay: fertileEndDay + 1,
    lutealEndDay: Math.max(fertileEndDay + 1, totalCycleDays),
  };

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
    currentPeriodLength,
    cycleDay,
    phase,
    phaseLabel: isOverdue ? 'Late / Awaiting period' : copy.label,
    supportiveHint: isOverdue
      ? 'Your period appears overdue compared to your usual cycle — log it whenever it starts.'
      : copy.hint,
    partnerHint: isOverdue
      ? 'Her period appears overdue — check in gently if she needs comfort or support.'
      : copy.partnerHint,
    nextPeriodStart,
    nextPeriodEnd,
    daysUntilNextPeriod,
    ovulationDate,
    ovulationMethod,
    fertileWindowStart,
    fertileWindowEnd,
    phaseWindows,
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
  for (const p of periods) {
    if (p.endDate !== null) {
      if (dateStr >= p.startDate && dateStr <= p.endDate) return 'logged_period';
    } else {
      const assumedEnd = addDaysUtc(p.startDate, Math.max(0, summary.averages.effectivePeriodLength - 1));
      if (dateStr >= p.startDate && dateStr <= assumedEnd) {
        return 'logged_period';
      }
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

export interface PhaseSymptomInsight {
  tag: string;
  count: number;
  dominantPhase: CyclePhase | null;
  minDay: number | null;
  maxDay: number | null;
}

/** Classifies symptoms by cycle phase & typical cycle-day range across logged cycles. */
export function computePhaseSymptomInsights(
  periods: readonly CyclePeriodData[],
  settings: CycleSettingsData,
  logs: readonly CycleDailyLogData[],
  limit = 6
): PhaseSymptomInsight[] {
  const precomputed = precomputeCycleContext(periods, settings, logs);
  const byTag = new Map<
    string,
    { count: number; phaseCounts: Record<CyclePhase, number>; days: number[] }
  >();

  for (const log of logs) {
    if (!log.symptoms.length) continue;
    const sum = computeCycleSummary(periods, settings, log.date, logs, precomputed);
    for (const tag of log.symptoms) {
      let bucket = byTag.get(tag);
      if (!bucket) {
        bucket = {
          count: 0,
          phaseCounts: { period: 0, follicular: 0, ovulation: 0, luteal: 0 },
          days: [],
        };
        byTag.set(tag, bucket);
      }
      bucket.count += 1;
      if (sum.phase) bucket.phaseCounts[sum.phase] += 1;
      if (sum.cycleDay !== null && sum.cycleDay <= 60) bucket.days.push(sum.cycleDay);
    }
  }

  return [...byTag.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, limit)
    .map(([tag, info]) => {
      let dominantPhase: CyclePhase | null = null;
      let maxPhaseCount = 0;
      (['period', 'follicular', 'ovulation', 'luteal'] as CyclePhase[]).forEach((ph) => {
        if (info.phaseCounts[ph] > maxPhaseCount) {
          maxPhaseCount = info.phaseCounts[ph];
          dominantPhase = ph;
        }
      });
      return {
        tag,
        count: info.count,
        dominantPhase,
        minDay: info.days.length ? Math.min(...info.days) : null,
        maxDay: info.days.length ? Math.max(...info.days) : null,
      };
    });
}

export interface CycleStripItem {
  id: string;
  startDate: string;
  endDate: string | null;
  totalDays: number;
  periodDays: number;
  fertileStartDay: number;
  fertileEndDay: number;
  ovulationDay: number;
  isOngoing: boolean;
}

/** Produces stacked visual cycle strips comparing up to `limit` most recent cycles side-by-side. */
export function computeCycleStripsHistory(
  periods: readonly CyclePeriodData[],
  settings: CycleSettingsData,
  limit = 6
): CycleStripItem[] {
  const sorted = sortPeriodsAsc(periods);
  const avg = computeCycleAverages(sorted, settings);
  const items: CycleStripItem[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i];
    const next = sorted[i + 1];
    const cycleDays = next ? diffDays(p.startDate, next.startDate) : avg.effectiveCycleLength;
    const totalDays = next && cycleDays >= 15 && cycleDays <= 60 ? cycleDays : avg.effectiveCycleLength;
    const periodDays =
      p.endDate !== null ? Math.max(1, diffDays(p.startDate, p.endDate) + 1) : avg.effectivePeriodLength;
    const luteal = avg.estimatedLutealLength || 14;
    const rawOv = totalDays - luteal;
    const ovulationDay = Math.min(Math.max(periodDays + 2, rawOv), Math.max(periodDays + 2, totalDays - 2));
    const fertileStartDay = Math.min(Math.max(periodDays + 1, ovulationDay - 5), totalDays);
    const fertileEndDay = Math.max(fertileStartDay, Math.min(totalDays - 1, ovulationDay + 1));

    items.push({
      id: p.id,
      startDate: p.startDate,
      endDate: p.endDate,
      totalDays,
      periodDays,
      fertileStartDay,
      fertileEndDay,
      ovulationDay,
      isOngoing: p.endDate === null && !next,
    });
  }

  return items.slice(-limit).reverse();
}

export interface CrossMetricPhaseStat {
  phase: CyclePhase;
  daysCount: number;
  avgSleepMinutes: number | null;
  avgWaterMl: number | null;
  waterGoalHitPct: number | null;
  avgSteps: number | null;
  avgWeight: number | null;
}

export interface CycleHealthDaySample {
  date: string;
  sleepMinutes?: number;
  waterMl?: number;
  steps?: number;
  weight?: number;
}

/** Correlates Sleep, Hydration, Steps, and Weight averages grouped across the 4 Cycle Phases. */
export function computeCrossMetricPhaseContext(
  periods: readonly CyclePeriodData[],
  settings: CycleSettingsData,
  cycleLogs: readonly CycleDailyLogData[],
  healthLogsByDate: Record<string, CycleHealthDaySample>,
  waterGoalMl: number
): CrossMetricPhaseStat[] {
  if (!periods.length) return [];
  const precomputed = precomputeCycleContext(periods, settings, cycleLogs);

  const buckets: Record<
    CyclePhase,
    { days: number; sleeps: number[]; waters: number[]; steps: number[]; weights: number[] }
  > = {
    period: { days: 0, sleeps: [], waters: [], steps: [], weights: [] },
    follicular: { days: 0, sleeps: [], waters: [], steps: [], weights: [] },
    ovulation: { days: 0, sleeps: [], waters: [], steps: [], weights: [] },
    luteal: { days: 0, sleeps: [], waters: [], steps: [], weights: [] },
  };

  for (const [dateStr, h] of Object.entries(healthLogsByDate)) {
    const hasAnyMetric =
      (h.sleepMinutes && h.sleepMinutes > 0) ||
      (h.waterMl && h.waterMl > 0) ||
      (h.steps && h.steps > 0) ||
      (h.weight && h.weight > 0);
    if (!hasAnyMetric) continue;

    const sum = computeCycleSummary(periods, settings, dateStr, cycleLogs, precomputed);
    if (!sum.phase) continue;

    const b = buckets[sum.phase];
    b.days += 1;
    if (h.sleepMinutes && h.sleepMinutes > 0) b.sleeps.push(h.sleepMinutes);
    if (h.waterMl && h.waterMl > 0) b.waters.push(h.waterMl);
    if (h.steps && h.steps > 0) b.steps.push(h.steps);
    if (h.weight && h.weight > 0) b.weights.push(h.weight);
  }

  const mean = (arr: number[]) =>
    arr.length ? Math.round(arr.reduce((s, v) => s + v, 0) / arr.length) : null;

  return (['period', 'follicular', 'ovulation', 'luteal'] as CyclePhase[])
    .map((phase) => {
      const b = buckets[phase];
      const waterHits =
        waterGoalMl > 0 && b.waters.length > 0
          ? Math.round((b.waters.filter((w) => w >= waterGoalMl).length / b.waters.length) * 100)
          : null;
      return {
        phase,
        daysCount: b.days,
        avgSleepMinutes: mean(b.sleeps),
        avgWaterMl: mean(b.waters),
        waterGoalHitPct: waterHits,
        avgSteps: mean(b.steps),
        avgWeight: b.weights.length
          ? Math.round((b.weights.reduce((s, v) => s + v, 0) / b.weights.length) * 10) / 10
          : null,
      };
    })
    .filter((stat) => stat.daysCount > 0);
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

  const openSpanDays = Math.max(0, DEFAULT_CYCLE_SETTINGS.averagePeriodLength - 1);
  const rangeEnd = endDate ?? addDaysUtc(startDate, openSpanDays);
  for (const p of existingPeriods) {
    if (excludeId && p.id === excludeId) continue;
    const otherEnd = p.endDate ?? addDaysUtc(p.startDate, openSpanDays);
    if (startDate <= otherEnd && rangeEnd >= p.startDate) {
      return 'This period overlaps with an existing logged period.';
    }
  }

  return null;
}
