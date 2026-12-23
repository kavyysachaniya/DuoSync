import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useMotionValue, useMotionValueEvent, useReducedMotion, useSpring } from 'motion/react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import {
  addDaysUtc,
  diffDays,
  formatCycleTag,
  type CycleDailyLogData,
  type CycleFlow,
  type CyclePhase,
  type CycleSettingsData,
  type CycleSummary,
} from '../../../shared/cycle';

interface CycleWheelProps {
  summary: CycleSummary;
  settings: CycleSettingsData;
  logs: CycleDailyLogData[];
  selectedDate: string;
  todayDate: string;
  onSelectDate: (date: string) => void;
  phaseExpanded: boolean;
  onTogglePhaseLearn: () => void;
}

const FLOW_LABELS: Record<CycleFlow, string> = {
  none: 'None',
  spotting: 'Spotting',
  light: 'Light',
  medium: 'Medium',
  heavy: 'Heavy',
};

const PHASE_META: Record<
  CyclePhase,
  { name: string; ring: string; bg: string; text: string; pillClass: string }
> = {
  period: {
    name: 'Period',
    ring: '#fb7185',
    bg: '#2c1118',
    text: '#fda4af',
    pillClass: 'bg-[#fb7185]/15 border-[#fb7185]/35 text-[#fda4af]',
  },
  follicular: {
    name: 'Follicular',
    ring: '#38bdf8',
    bg: '#0c2233',
    text: '#7dd3fc',
    pillClass: 'bg-[#38bdf8]/15 border-[#38bdf8]/35 text-[#7dd3fc]',
  },
  ovulation: {
    name: 'Ovulation',
    ring: '#2dd4bf',
    bg: '#0c2725',
    text: '#5eead4',
    pillClass: 'bg-[#2dd4bf]/15 border-[#2dd4bf]/35 text-[#5eead4]',
  },
  luteal: {
    name: 'Luteal',
    ring: '#c084fc',
    bg: '#1e132b',
    text: '#d8b4fe',
    pillClass: 'bg-[#c084fc]/15 border-[#c084fc]/35 text-[#d8b4fe]',
  },
};

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function polar(cx: number, cy: number, r: number, deg: number): { x: number; y: number } {
  const rad = degToRad(deg);
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

/** Total angular sweep (in degrees) across Day 1..N, leaving a clean 34° top-left gap for the droplet. */
const ARC_SPAN_DEG = 326;
const RING_STROKE = 15;
const TRACK_RADIUS = 128;
const DOTS_RADIUS = 106;
/** Angular extension added on each end by `strokeLinecap="round"` at `TRACK_RADIUS`. */
const CAP_DEG = ((RING_STROKE / 2) / TRACK_RADIUS) * (180 / Math.PI);
/** Crisp gap between adjacent phase segments (in degrees). */
const PHASE_SEAM_DEG = 1.1;

function describeArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const span = endDeg - startDeg;
  if (span <= 0.1) return '';
  const clampedSpan = Math.min(span, 359.5);
  const start = polar(cx, cy, r, startDeg);
  const end = polar(cx, cy, r, startDeg + clampedSpan);
  const largeArcFlag = clampedSpan > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 1 ${end.x.toFixed(
    2
  )} ${end.y.toFixed(2)}`;
}

/** Describes a rounded-cap arc whose outer visual bounds match `[visualStartDeg, visualEndDeg]`. */
function describePillArc(cx: number, cy: number, r: number, visualStartDeg: number, visualEndDeg: number): string {
  const totalSpan = visualEndDeg - visualStartDeg;
  if (totalSpan <= 0.5) return '';
  const innerStart = visualStartDeg + CAP_DEG;
  const innerEnd = visualEndDeg - CAP_DEG;
  if (innerEnd <= innerStart + 0.1) {
    const mid = (visualStartDeg + visualEndDeg) / 2;
    return describeArc(cx, cy, r, mid - 0.1, mid + 0.1);
  }
  return describeArc(cx, cy, r, innerStart, innerEnd);
}

function dayToDeg(day: number, totalDays: number): number {
  const safeTotal = Math.max(14, totalDays);
  const clampedDay = Math.min(safeTotal, Math.max(1, day));
  return -90 + ((clampedDay - 1) / Math.max(1, safeTotal - 1)) * ARC_SPAN_DEG;
}

function formatWheelDate(dateStr: string, todayStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const formatted = new Date(y, m - 1, d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
  return dateStr === todayStr ? `Today, ${formatted}` : formatted;
}

function computeCenterCopy(
  summary: CycleSummary,
  selectedDate: string
): { headline: string; subline: string | null; learnLabel: string } {
  if (!summary.currentCycleStart || summary.cycleDay === null) {
    return {
      headline: 'Log your period',
      subline: 'to unlock cycle insights',
      learnLabel: 'Explore phases',
    };
  }

  if (summary.phase === 'period' && summary.activePeriod) {
    const dayOfPeriod = diffDays(summary.activePeriod.startDate, selectedDate) + 1;
    const expectedTotal =
      summary.activePeriod.endDate !== null
        ? diffDays(summary.activePeriod.startDate, summary.activePeriod.endDate) + 1
        : summary.currentPeriodLength ?? summary.averages.effectivePeriodLength;
    const remaining = expectedTotal - dayOfPeriod;
    return {
      headline: `Period · Day ${dayOfPeriod} of ${expectedTotal}`,
      subline:
        remaining > 0
          ? `${remaining} more ${remaining === 1 ? 'day' : 'days'} left`
          : remaining === 0
            ? 'Expected last day'
            : null,
      learnLabel: 'About your period',
    };
  }

  if (summary.phase === 'follicular') {
    const daysToFertile =
      summary.fertileWindowStart !== null ? diffDays(selectedDate, summary.fertileWindowStart) : null;
    return {
      headline: 'Follicular phase',
      subline:
        daysToFertile !== null && daysToFertile > 0
          ? `Fertile window in ${daysToFertile}d`
          : 'Rising energy & clarity',
      learnLabel: 'About follicular',
    };
  }

  if (summary.ovulationDate === selectedDate) {
    return {
      headline: 'Ovulation day',
      subline:
        summary.ovulationMethod === 'logged_signal'
          ? 'Refined by your fluid log'
          : 'Peak fertility window',
      learnLabel: 'About ovulation',
    };
  }

  if (summary.phase === 'ovulation') {
    const daysToPeak =
      summary.ovulationDate !== null ? diffDays(selectedDate, summary.ovulationDate) : null;
    return {
      headline: 'Fertile window',
      subline:
        daysToPeak !== null && daysToPeak > 0
          ? `Ovulation in ${daysToPeak} ${daysToPeak === 1 ? 'day' : 'days'}`
          : summary.ovulationMethod === 'logged_signal'
            ? 'Refined by fluid log'
            : 'High fertility chance',
      learnLabel: 'About ovulation',
    };
  }

  const daysUntil = summary.daysUntilNextPeriod;
  if (daysUntil !== null) {
    if (daysUntil === 0) {
      return {
        headline: 'Period due today',
        subline: null,
        learnLabel: 'About your period',
      };
    }
    if (daysUntil === 1) {
      return {
        headline: 'Period starts tomorrow',
        subline: 'Late luteal phase',
        learnLabel: 'About luteal',
      };
    }
    if (daysUntil > 1) {
      return {
        headline: 'Luteal phase',
        subline: `Next period in ${daysUntil} days`,
        learnLabel: 'About luteal',
      };
    }
    const lateDays = Math.abs(daysUntil);
    return {
      headline: `${lateDays} ${lateDays === 1 ? 'day' : 'days'} late`,
      subline: 'Luteal phase',
      learnLabel: 'About luteal',
    };
  }

  return {
    headline: summary.phaseLabel,
    subline: null,
    learnLabel: 'About phase',
  };
}

export const CycleWheel: React.FC<CycleWheelProps> = ({
  summary,
  settings,
  logs,
  selectedDate,
  todayDate,
  onSelectDate,
  phaseExpanded,
  onTogglePhaseLearn,
}) => {
  const cx = 170;
  const cy = 170;
  const rTrack = TRACK_RADIUS;
  const rDots = DOTS_RADIUS;

  const svgRef = useRef<SVGSVGElement | null>(null);
  const badgeGroupRef = useRef<SVGGElement | null>(null);
  const pointerGlowRef = useRef<SVGGElement | null>(null);
  const draggingRef = useRef(false);
  const lastDayRef = useRef<number | null>(summary.cycleDay);
  const [isHolding, setIsHolding] = useState(false);
  const reduce = useReducedMotion();

  const avgCycle = summary.averages.effectiveCycleLength || settings.averageCycleLength || 28;
  const totalRingDays = Math.max(avgCycle, summary.cycleDay ?? avgCycle);
  const effectivePeriodLen =
    summary.currentPeriodLength ?? summary.averages.effectivePeriodLength ?? settings.averagePeriodLength ?? 5;

  const logsByDate = useMemo(() => {
    const map = new Map<string, CycleDailyLogData>();
    for (const l of logs) map.set(l.date, l);
    return map;
  }, [logs]);

  const selectedLog = logsByDate.get(selectedDate) ?? null;

  // Period span in current cycle (1 .. periodArcEndDay, exact logged duration when closed)
  const periodArcEndDay = Math.min(totalRingDays, Math.max(1, effectivePeriodLen));

  // Ovulation & fertile day offsets within current cycle using exact phaseWindows
  let fertileStartDay: number | null = null;
  let fertileEndDay: number | null = null;
  let ovulationDayNum: number | null = null;

  if (summary.phaseWindows) {
    ovulationDayNum = summary.phaseWindows.ovulationDay;
    fertileStartDay = summary.phaseWindows.fertileStartDay;
    fertileEndDay = summary.phaseWindows.fertileEndDay;
  } else {
    const baseOv = Math.max(periodArcEndDay + 3, totalRingDays - 14);
    ovulationDayNum = baseOv;
    fertileStartDay = Math.max(periodArcEndDay + 1, baseOv - 4);
    fertileEndDay = Math.min(totalRingDays - 2, baseOv + 1);
  }

  const follicularStartDay = periodArcEndDay + 1;
  const follicularEndDay = fertileStartDay !== null ? fertileStartDay - 1 : totalRingDays;
  const lutealStartDay = fertileEndDay !== null ? fertileEndDay + 1 : periodArcEndDay + 1;
  const lutealEndDay = totalRingDays;

  const activePhaseColors = summary.phase ? PHASE_META[summary.phase] : PHASE_META.period;

  const currentDayPos =
    summary.cycleDay !== null
      ? polar(cx, cy, rTrack, dayToDeg(summary.cycleDay, totalRingDays))
      : null;

  const stepDeg = ARC_SPAN_DEG / Math.max(1, totalRingDays - 1);
  const halfStepDeg = stepDeg / 2;

  const dropletPos = polar(cx, cy, rTrack, -90 - 17);
  const ovulationPos =
    ovulationDayNum !== null ? polar(cx, cy, rTrack, dayToDeg(ovulationDayNum, totalRingDays)) : null;

  const { headline, subline, learnLabel } = computeCenterCopy(summary, selectedDate);
  const hasCycle = summary.cycleDay !== null;

  const targetDeg = summary.cycleDay !== null ? dayToDeg(summary.cycleDay, totalRingDays) : 0;
  const rawDeg = useMotionValue(targetDeg);
  const springDeg = useSpring(rawDeg, {
    stiffness: reduce ? 2000 : 520,
    damping: reduce ? 200 : 34,
    mass: 0.75,
  });

  useEffect(() => {
    lastDayRef.current = summary.cycleDay;
    if (!draggingRef.current && summary.cycleDay !== null) {
      rawDeg.set(dayToDeg(summary.cycleDay, totalRingDays));
    }
  }, [summary.cycleDay, totalRingDays, rawDeg]);

  useMotionValueEvent(springDeg, 'change', (deg) => {
    const pos = polar(cx, cy, rTrack, deg);
    const t = `translate(${pos.x.toFixed(2)}, ${pos.y.toFixed(2)})`;
    badgeGroupRef.current?.setAttribute('transform', t);
    pointerGlowRef.current?.setAttribute('transform', t);
  });

  const selectCycleDayFromClientPoint = (clientX: number, clientY: number) => {
    if (!summary.currentCycleStart || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = ((clientX - rect.left) / rect.width) * 340;
    const ny = ((clientY - rect.top) / rect.height) * 340;
    let deg = (Math.atan2(ny - cy, nx - cx) * 180) / Math.PI + 90;
    if (deg < 0) deg += 360;

    // Map top-left open gap cleanly to either Day 1 or final day
    let clampedDeg = deg;
    let ratio: number;
    if (deg > ARC_SPAN_DEG) {
      const gapMid = ARC_SPAN_DEG + (360 - ARC_SPAN_DEG) / 2;
      ratio = deg >= gapMid ? 0 : 1;
      clampedDeg = deg >= gapMid ? 0 : ARC_SPAN_DEG;
    } else {
      ratio = deg / ARC_SPAN_DEG;
    }

    rawDeg.set(clampedDeg);

    const day = Math.min(totalRingDays, Math.max(1, Math.round(ratio * Math.max(1, totalRingDays - 1)) + 1));
    if (day !== lastDayRef.current) {
      lastDayRef.current = day;
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(4);
        }
      } catch {
        // Ignore haptic unavailability
      }
    }
    const targetDate = addDaysUtc(summary.currentCycleStart, day - 1);
    if (targetDate !== selectedDate) {
      onSelectDate(targetDate);
    }
  };

  const endDrag = (pointerEl?: Element | null, pointerId?: number) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setIsHolding(false);
    if (summary.cycleDay !== null) {
      rawDeg.set(dayToDeg(summary.cycleDay, totalRingDays));
    }
    if (pointerEl && pointerId !== undefined && pointerEl.hasPointerCapture(pointerId)) {
      pointerEl.releasePointerCapture(pointerId);
    }
  };

  const selectedChips: string[] = [];
  if (selectedLog) {
    if (selectedLog.flow !== 'none') selectedChips.push(`${FLOW_LABELS[selectedLog.flow]} flow`);
    for (const s of selectedLog.symptoms) selectedChips.push(formatCycleTag(s));
  }

  return (
    <div className="space-y-3">
      {/* Spacious Interactive Cycle Ring with Full-Ring Hold & Drag Micro-Interactions */}
      <motion.div
        animate={
          reduce
            ? undefined
            : {
                scale: isHolding ? (summary.currentCycleStart ? 1.025 : 0.985) : 1,
              }
        }
        transition={{ type: 'spring', stiffness: 420, damping: 26, mass: 0.7 }}
        className="relative mx-auto w-full max-w-[318px] aspect-square select-none"
      >
        {/* Subtle ambient phase glow when holding anywhere along the ring */}
        <motion.div
          aria-hidden="true"
          initial={false}
          animate={{
            opacity: isHolding && hasCycle ? 0.24 : 0,
            scale: isHolding ? 1.03 : 0.92,
          }}
          transition={{ duration: reduce ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="pointer-events-none absolute inset-3 rounded-full blur-2xl"
          style={{ background: activePhaseColors.ring }}
        />

        <svg ref={svgRef} viewBox="0 0 340 340" className="relative w-full h-full overflow-visible">
          {/* Outer tactile halo track along full arc during hold/drag */}
          <motion.path
            d={describePillArc(
              cx,
              cy,
              rTrack,
              dayToDeg(1, totalRingDays) - CAP_DEG,
              dayToDeg(totalRingDays, totalRingDays) + CAP_DEG
            )}
            fill="none"
            stroke={activePhaseColors.ring}
            strokeLinecap="round"
            initial={false}
            animate={{
              strokeOpacity: isHolding && hasCycle ? 0.2 : 0,
              strokeWidth: isHolding ? RING_STROKE + 14 : RING_STROKE + 2,
            }}
            transition={{ duration: reduce ? 0 : 0.18 }}
          />

          {/* Open slate base track from Day 1 clockwise to Day N */}
          <path
            d={describePillArc(
              cx,
              cy,
              rTrack,
              dayToDeg(1, totalRingDays) - CAP_DEG,
              dayToDeg(totalRingDays, totalRingDays) + CAP_DEG
            )}
            fill="none"
            stroke="#2a2a33"
            strokeWidth={RING_STROKE}
            strokeLinecap="round"
          />

          {/* Period segment (coral-rose aligned cleanly with days 1..periodArcEndDay) */}
          <path
            d={describePillArc(
              cx,
              cy,
              rTrack,
              dayToDeg(1, totalRingDays) - CAP_DEG,
              periodArcEndDay < totalRingDays
                ? dayToDeg(periodArcEndDay, totalRingDays) + halfStepDeg - PHASE_SEAM_DEG
                : dayToDeg(totalRingDays, totalRingDays) + CAP_DEG
            )}
            fill="none"
            stroke={hasCycle ? '#fb7185' : 'rgba(251,113,133,0.45)'}
            strokeWidth={RING_STROKE}
            strokeLinecap="round"
          />

          {/* Follicular segment (sky-blue aligned cleanly right after period ends) */}
          {follicularEndDay >= follicularStartDay && (
            <path
              d={describePillArc(
                cx,
                cy,
                rTrack,
                dayToDeg(follicularStartDay, totalRingDays) - halfStepDeg + PHASE_SEAM_DEG,
                follicularEndDay < totalRingDays
                  ? dayToDeg(follicularEndDay, totalRingDays) + halfStepDeg - PHASE_SEAM_DEG
                  : dayToDeg(totalRingDays, totalRingDays) + CAP_DEG
              )}
              fill="none"
              stroke={hasCycle ? '#38bdf8' : 'rgba(56,189,248,0.35)'}
              strokeOpacity={hasCycle ? 0.72 : 1}
              strokeWidth={RING_STROKE}
              strokeLinecap="round"
            />
          )}

          {/* Fertile / Ovulation segment (teal aligned exactly with fertileStartDay..fertileEndDay) */}
          {fertileStartDay !== null && fertileEndDay !== null && fertileEndDay >= fertileStartDay && (
            <path
              d={describePillArc(
                cx,
                cy,
                rTrack,
                dayToDeg(fertileStartDay, totalRingDays) - halfStepDeg + PHASE_SEAM_DEG,
                fertileEndDay < totalRingDays
                  ? dayToDeg(fertileEndDay, totalRingDays) + halfStepDeg - PHASE_SEAM_DEG
                  : dayToDeg(totalRingDays, totalRingDays) + CAP_DEG
              )}
              fill="none"
              stroke={hasCycle ? '#14b8a6' : 'rgba(20,184,166,0.38)'}
              strokeOpacity={hasCycle ? 0.85 : 1}
              strokeWidth={RING_STROKE}
              strokeLinecap="round"
            />
          )}

          {/* Luteal segment (soft violet aligned cleanly through final cycle day) */}
          {lutealEndDay >= lutealStartDay && (
            <path
              d={describePillArc(
                cx,
                cy,
                rTrack,
                dayToDeg(lutealStartDay, totalRingDays) - halfStepDeg + PHASE_SEAM_DEG,
                dayToDeg(lutealEndDay, totalRingDays) + CAP_DEG
              )}
              fill="none"
              stroke={hasCycle ? '#a855f7' : 'rgba(168,85,247,0.32)'}
              strokeOpacity={hasCycle ? 0.58 : 1}
              strokeWidth={RING_STROKE}
              strokeLinecap="round"
            />
          )}

          {/* Two-tone curved-tip blood droplet with wavy inner liquid in the top-left gap */}
          <g transform={`translate(${dropletPos.x.toFixed(1)}, ${dropletPos.y.toFixed(1)}) translate(-11.9, -13.2)`}>
            <path
              d="M14.2 1.8 C10.6 5.6 5.2 10.6 5.2 15.6 A6.7 6.7 0 0 0 18.6 15.6 C18.6 11.4 13.6 7.4 14.2 1.8 Z"
              fill="#ffe4e6"
            />
            <path
              d="M6.5 14.2 C6.6 10.4 8.5 9.1 9.8 10.3 C10.7 11.1 10.7 12.6 12.1 12.0 C13.4 11.4 15.0 11.6 15.6 13.0 C16.0 13.7 17.3 14.5 17.3 16.1 A5.45 5.45 0 0 1 6.5 15.6 Z"
              fill="#ef4444"
            />
          </g>

          {/* Ovulation peak marker */}
          {ovulationPos && (
            <g transform={`translate(${ovulationPos.x.toFixed(1)}, ${ovulationPos.y.toFixed(1)})`}>
              <circle r={5.8} fill={hasCycle ? '#99f6e4' : 'rgba(153,246,228,0.45)'} />
              <circle cx={-1.4} cy={-1.4} r={1.7} fill="#042f2e" opacity={0.55} />
            </g>
          )}

          {/* Per-day tick dots around inner perimeter */}
          {Array.from({ length: totalRingDays }, (_, idx) => {
            const day = idx + 1;
            const pos = polar(cx, cy, rDots, dayToDeg(day, totalRingDays));
            const dayDate = summary.currentCycleStart ? addDaysUtc(summary.currentCycleStart, idx) : null;
            const dayLog = dayDate ? logsByDate.get(dayDate) : undefined;
            const hasLog = Boolean(
              dayLog && (dayLog.flow !== 'none' || dayLog.symptoms.length > 0 || Boolean(dayLog.note))
            );
            const isCurrent = summary.cycleDay === day;
            const isNearby =
              isHolding && summary.cycleDay !== null && Math.abs(summary.cycleDay - day) <= 1;
            const isPeriod = day <= periodArcEndDay;
            const isFertile =
              fertileStartDay !== null && fertileEndDay !== null && day >= fertileStartDay && day <= fertileEndDay;
            const isFollicular = day > periodArcEndDay && (fertileStartDay === null || day < fertileStartDay);

            return (
              <g key={day} className="pointer-events-none">
                {hasLog && <circle cx={pos.x} cy={pos.y} r={isNearby ? 5.5 : 4.5} fill="rgba(251, 191, 36, 0.28)" />}
                <circle
                  cx={pos.x}
                  cy={pos.y}
                  r={isCurrent ? (isHolding ? 4.4 : 3.4) : isNearby ? 2.5 : hasLog ? 2.6 : 1.7}
                  fill={
                    isCurrent
                      ? '#ffffff'
                      : hasLog
                        ? '#fbbf24'
                        : isPeriod
                          ? 'rgba(251,113,133,0.75)'
                          : isFertile
                            ? 'rgba(45,212,191,0.75)'
                            : isFollicular
                              ? 'rgba(56,189,248,0.65)'
                              : 'rgba(192,132,252,0.55)'
                  }
                />
              </g>
            );
          })}

          {/* Full-Ring Interactive Hold & Drag Surface covering outer arc through inner day dots */}
          <circle
            cx={cx}
            cy={cy}
            r={114}
            fill="none"
            stroke="transparent"
            strokeWidth={96}
            style={{ touchAction: summary.currentCycleStart ? 'none' : 'manipulation' }}
            className={summary.currentCycleStart ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return;
              draggingRef.current = true;
              setIsHolding(true);
              if (summary.currentCycleStart) {
                e.currentTarget.setPointerCapture(e.pointerId);
                selectCycleDayFromClientPoint(e.clientX, e.clientY);
              }
            }}
            onPointerMove={(e) => {
              if (!draggingRef.current || !summary.currentCycleStart) return;
              selectCycleDayFromClientPoint(e.clientX, e.clientY);
            }}
            onPointerUp={(e) => endDrag(e.currentTarget, e.pointerId)}
            onPointerCancel={(e) => endDrag(e.currentTarget, e.pointerId)}
            onLostPointerCapture={() => {
              draggingRef.current = false;
              setIsHolding(false);
            }}
          />

          {/* Soft ambient halo under the scrubbed Day badge */}
          {currentDayPos && summary.cycleDay !== null && (
            <g
              ref={pointerGlowRef}
              transform={`translate(${currentDayPos.x.toFixed(2)}, ${currentDayPos.y.toFixed(2)})`}
              className="pointer-events-none"
            >
              <motion.circle
                r={26}
                fill={activePhaseColors.ring}
                initial={false}
                animate={{
                  opacity: isHolding ? 0.28 : 0,
                  scale: isHolding ? 1.18 : 0.7,
                }}
                transition={{ type: 'spring', stiffness: 420, damping: 26 }}
              />
            </g>
          )}

          {/* Floating current cycle day badge smoothly gliding along the entire ring */}
          {currentDayPos && summary.cycleDay !== null && (
            <g
              ref={badgeGroupRef}
              transform={`translate(${currentDayPos.x.toFixed(2)}, ${currentDayPos.y.toFixed(2)})`}
              className="pointer-events-none"
            >
              <motion.g
                initial={false}
                animate={reduce ? undefined : { scale: isHolding ? 1.14 : 1 }}
                transition={{ type: 'spring', stiffness: 460, damping: 24 }}
                style={{ transformOrigin: '0px 0px' }}
              >
                <circle
                  r={18.5}
                  fill={activePhaseColors.bg}
                  stroke={activePhaseColors.ring}
                  strokeWidth={isHolding ? 3 : 2.5}
                />
                <text
                  y={-4.5}
                  textAnchor="middle"
                  fill={activePhaseColors.text}
                  fontSize="8"
                  fontWeight="600"
                  style={{ fontFamily: 'var(--font-sans)' }}
                >
                  Day
                </text>
                <text
                  y={9.5}
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize="13.5"
                  fontWeight="800"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {summary.cycleDay}
                </text>
              </motion.g>
            </g>
          )}
        </svg>

        {/* Clean Un-Cramped 3-Line Center Copy */}
        <div className="absolute inset-0 flex flex-col items-center justify-center px-16 text-center pointer-events-none">
          <span className="text-xs font-medium text-zinc-400">
            {formatWheelDate(selectedDate, todayDate)}
          </span>
          <h3 className="mt-1.5 text-[18px] sm:text-[20px] font-bold font-display text-white leading-snug max-w-[168px]">
            {headline}
          </h3>
          {subline && (
            <p className="mt-0.5 text-xs text-zinc-400">{subline}</p>
          )}
          <button
            type="button"
            onClick={onTogglePhaseLearn}
            className="pointer-events-auto mt-2 inline-flex items-center gap-0.5 text-xs font-medium text-[#5eead4] hover:text-[#99f6e4] transition-colors cursor-pointer"
          >
            <span>{learnLabel}</span>
            {phaseExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </motion.div>

      {/* Spacious Day-Scrubber Bar & Today Shortcut Outside the Ring */}
      <div className="rounded-2xl bg-[#0A0A0F] border border-white/[0.08] px-2.5 py-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onSelectDate(addDaysUtc(selectedDate, -1))}
          aria-label="Previous day"
          className="w-9 h-9 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] flex items-center justify-center text-zinc-300 hover:text-white transition-colors cursor-pointer shrink-0"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <div className="flex flex-wrap items-center justify-center gap-1.5 min-w-0">
          <span className="text-xs font-mono font-semibold text-white">
            {summary.cycleDay !== null ? `Day ${summary.cycleDay}` : formatWheelDate(selectedDate, todayDate)}
          </span>
          {summary.phase && (
            <span
              className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${activePhaseColors.pillClass}`}
            >
              {activePhaseColors.name}
            </span>
          )}
          {selectedDate !== todayDate && (
            <button
              type="button"
              onClick={() => onSelectDate(todayDate)}
              className="px-2 py-0.5 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-[10px] font-bold transition-colors cursor-pointer"
            >
              Today
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => onSelectDate(addDaysUtc(selectedDate, 1))}
          aria-label="Next day"
          className="w-9 h-9 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] flex items-center justify-center text-zinc-300 hover:text-white transition-colors cursor-pointer shrink-0"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Compact 4-Phase + Logged Dot Legend */}
      <div className="flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1 text-[10px] text-zinc-400">
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-[#fb7185]" />
          Period
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-[#38bdf8]" />
          Follicular
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-[#2dd4bf]" />
          Ovulation
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-[#c084fc]" />
          Luteal
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-amber-400" />
          Logged
        </span>
      </div>

      {/* Logged Chips Preview for Scrubbed Day */}
      {selectedChips.length > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
          {selectedChips.map((chip) => (
            <span
              key={chip}
              className="px-2.5 py-0.5 rounded-full bg-amber-300/12 border border-amber-300/30 text-[11px] font-medium text-amber-200"
            >
              {chip}
            </span>
          ))}
        </div>
      )}
    </div>
  );
};
