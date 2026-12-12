import React from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  diffDays,
  type CyclePhase,
  type CycleSettingsData,
  type CycleSummary,
} from '../../../shared/cycle';

interface CycleWheelProps {
  summary: CycleSummary;
  settings: CycleSettingsData;
  selectedDate: string;
  todayDate: string;
  phaseExpanded: boolean;
  onTogglePhaseLearn: () => void;
}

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

function dayToDeg(day: number, totalDays: number): number {
  const safeTotal = Math.max(14, totalDays);
  return -90 + ((day - 1) / safeTotal) * 360;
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

const PHASE_BADGE_COLORS: Record<CyclePhase, { ring: string; bg: string; text: string }> = {
  period: { ring: '#fb7185', bg: '#2c1118', text: '#fda4af' },
  follicular: { ring: '#f4a0c1', bg: '#26141d', text: '#f9c6da' },
  ovulation: { ring: '#2dd4bf', bg: '#0c2725', text: '#5eead4' },
  luteal: { ring: '#c084fc', bg: '#1e132b', text: '#d8b4fe' },
};

function computeCenterHeadline(
  summary: CycleSummary,
  selectedDate: string
): { headline: string; learnLabel: string } {
  if (!summary.currentCycleStart || summary.cycleDay === null) {
    return {
      headline: 'Log your period to start predictions',
      learnLabel: 'Explore cycle phases',
    };
  }

  if (summary.phase === 'period' && summary.activePeriod) {
    const dayOfPeriod = diffDays(summary.activePeriod.startDate, selectedDate) + 1;
    const expectedTotal =
      summary.activePeriod.endDate !== null
        ? diffDays(summary.activePeriod.startDate, summary.activePeriod.endDate) + 1
        : summary.averages.effectivePeriodLength;
    const remaining = expectedTotal - dayOfPeriod;
    if (remaining > 0) {
      return {
        headline: `${remaining} more ${remaining === 1 ? 'day' : 'days'} of your period`,
        learnLabel: 'Learn about your period',
      };
    }
    if (remaining === 0) {
      return {
        headline: 'Expected last day of your period',
        learnLabel: 'Learn about your period',
      };
    }
    return {
      headline: `Period · Day ${dayOfPeriod}`,
      learnLabel: 'Learn about your period',
    };
  }

  if (summary.ovulationDate === selectedDate) {
    return {
      headline: 'Estimated ovulation day',
      learnLabel: 'Learn about ovulation',
    };
  }

  if (summary.phase === 'ovulation') {
    return {
      headline: 'High fertility window',
      learnLabel: 'Learn about ovulation',
    };
  }

  const daysUntil = summary.daysUntilNextPeriod;
  if (daysUntil !== null) {
    if (daysUntil === 0) {
      return {
        headline: 'Period expected today',
        learnLabel: 'Learn about your luteal phase',
      };
    }
    if (daysUntil === 1) {
      return {
        headline: 'Period starts tomorrow',
        learnLabel: 'Learn about your luteal phase',
      };
    }
    if (daysUntil > 1) {
      return {
        headline: `Next period in ${daysUntil} days`,
        learnLabel:
          summary.phase === 'follicular'
            ? 'Learn about follicular phase'
            : 'Learn about luteal phase',
      };
    }
    const lateDays = Math.abs(daysUntil);
    return {
      headline: `Period ${lateDays} ${lateDays === 1 ? 'day' : 'days'} late`,
      learnLabel: 'Learn about cycle phases',
    };
  }

  return {
    headline: `${summary.phaseLabel}`,
    learnLabel: 'Learn about your phase',
  };
}

export const CycleWheel: React.FC<CycleWheelProps> = ({
  summary,
  settings,
  selectedDate,
  todayDate,
  phaseExpanded,
  onTogglePhaseLearn,
}) => {
  const cx = 170;
  const cy = 170;
  const rTrack = 122;
  const rDots = 99;

  const avgCycle = summary.averages.effectiveCycleLength || settings.averageCycleLength || 28;
  const totalRingDays = Math.max(avgCycle, summary.cycleDay ?? avgCycle);
  const effectivePeriodLen = summary.averages.effectivePeriodLength || settings.averagePeriodLength || 5;

  // Period span in current cycle (1 .. periodEndDay)
  const periodArcEndDay = Math.min(totalRingDays, Math.max(2, effectivePeriodLen));

  // Ovulation & fertile day offsets within current cycle
  let fertileStartDay: number | null = null;
  let fertileEndDay: number | null = null;
  let ovulationDayNum: number | null = null;

  if (summary.currentCycleStart && summary.ovulationDate && summary.fertileWindowStart && summary.fertileWindowEnd) {
    const oDay = diffDays(summary.currentCycleStart, summary.ovulationDate) + 1;
    const fStart = diffDays(summary.currentCycleStart, summary.fertileWindowStart) + 1;
    const fEnd = diffDays(summary.currentCycleStart, summary.fertileWindowEnd) + 1;
    if (oDay > periodArcEndDay && oDay <= totalRingDays) {
      ovulationDayNum = oDay;
      fertileStartDay = Math.max(periodArcEndDay + 1, fStart);
      fertileEndDay = Math.min(totalRingDays, fEnd);
    }
  } else {
    // Visual baseline reference when no period is logged yet
    const baseOv = Math.max(periodArcEndDay + 3, totalRingDays - 14);
    ovulationDayNum = baseOv;
    fertileStartDay = Math.max(periodArcEndDay + 1, baseOv - 4);
    fertileEndDay = Math.min(totalRingDays - 2, baseOv + 1);
  }

  // Luteal progression arc (after fertile window up to end of cycle)
  const lutealStartDay = fertileEndDay !== null ? Math.min(totalRingDays, fertileEndDay + 1) : periodArcEndDay + 1;
  const lutealEndDay = totalRingDays;

  const activePhaseColors = summary.phase
    ? PHASE_BADGE_COLORS[summary.phase]
    : { ring: '#f4a0c1', bg: '#18181b', text: '#f4a0c1' };

  const currentDayPos =
    summary.cycleDay !== null
      ? polar(cx, cy, rTrack, dayToDeg(summary.cycleDay, totalRingDays))
      : null;

  const dropletPos = polar(cx, cy, rTrack, dayToDeg(1, totalRingDays) - 16);
  const ovulationPos =
    ovulationDayNum !== null ? polar(cx, cy, rTrack, dayToDeg(ovulationDayNum, totalRingDays)) : null;

  const arrowEndDeg = dayToDeg(totalRingDays, totalRingDays) - 4;
  const arrowTip = polar(cx, cy, rTrack, arrowEndDeg);
  const arrowLeft = polar(cx, cy, rTrack - 6, arrowEndDeg - 6);
  const arrowRight = polar(cx, cy, rTrack + 6, arrowEndDeg - 6);

  const { headline, learnLabel } = computeCenterHeadline(summary, selectedDate);
  const hasCycle = summary.cycleDay !== null;

  return (
    <div className="relative mx-auto w-full max-w-[330px] aspect-square select-none">
      <svg viewBox="0 0 340 340" className="w-full h-full overflow-visible" aria-hidden="true">
        {/* Base circular track */}
        <circle
          cx={cx}
          cy={cy}
          r={rTrack}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth={22}
        />

        {/* Subtle follicular arc between period and fertile window */}
        {fertileStartDay !== null && fertileStartDay > periodArcEndDay + 1 && (
          <path
            d={describeArc(
              cx,
              cy,
              rTrack,
              dayToDeg(periodArcEndDay + 0.6, totalRingDays),
              dayToDeg(fertileStartDay - 0.6, totalRingDays)
            )}
            fill="none"
            stroke="rgba(244,160,193,0.16)"
            strokeWidth={22}
            strokeLinecap="round"
          />
        )}

        {/* Luteal arc approaching end of cycle */}
        {lutealEndDay > lutealStartDay && (
          <path
            d={describeArc(
              cx,
              cy,
              rTrack,
              dayToDeg(lutealStartDay, totalRingDays),
              dayToDeg(lutealEndDay - 0.4, totalRingDays)
            )}
            fill="none"
            stroke="rgba(192,132,252,0.18)"
            strokeWidth={22}
            strokeLinecap="round"
          />
        )}

        {/* Period arc (coral-rose) */}
        <path
          d={describeArc(
            cx,
            cy,
            rTrack,
            dayToDeg(1, totalRingDays),
            dayToDeg(periodArcEndDay, totalRingDays)
          )}
          fill="none"
          stroke={hasCycle ? '#fb7185' : 'rgba(251,113,133,0.4)'}
          strokeWidth={22}
          strokeLinecap="round"
        />

        {/* Fertile window arc (teal) */}
        {fertileStartDay !== null && fertileEndDay !== null && fertileEndDay >= fertileStartDay && (
          <path
            d={describeArc(
              cx,
              cy,
              rTrack,
              dayToDeg(fertileStartDay, totalRingDays),
              dayToDeg(fertileEndDay, totalRingDays)
            )}
            fill="none"
            stroke={hasCycle ? '#0d9488' : 'rgba(13,148,136,0.35)'}
            strokeWidth={22}
            strokeLinecap="round"
          />
        )}

        {/* Cycle return arrow near Day N -> Day 1 */}
        <path
          d={`M ${arrowLeft.x.toFixed(1)} ${arrowLeft.y.toFixed(1)} L ${arrowTip.x.toFixed(1)} ${arrowTip.y.toFixed(
            1
          )} L ${arrowRight.x.toFixed(1)} ${arrowRight.y.toFixed(1)}`}
          fill="none"
          stroke="rgba(255,255,255,0.3)"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Red period droplet glyph just left of Day 1 */}
        <g transform={`translate(${dropletPos.x.toFixed(1)}, ${dropletPos.y.toFixed(1)})`}>
          <path
            d="M0 -8 C3 -3 5.5 0.5 5.5 3.5 A5.5 5.5 0 1 1 -5.5 3.5 C-5.5 0.5 -3 -3 0 -8 Z"
            fill="#f43f5e"
          />
        </g>

        {/* Ovulation day marker dot on fertile arc */}
        {ovulationPos && (
          <g transform={`translate(${ovulationPos.x.toFixed(1)}, ${ovulationPos.y.toFixed(1)})`}>
            <circle r={7} fill={hasCycle ? '#5eead4' : 'rgba(94,234,212,0.45)'} />
            <circle cx={-1.8} cy={-1.8} r={2} fill="#042f2e" opacity={0.55} />
          </g>
        )}

        {/* Per-day tick dots around inner perimeter */}
        {Array.from({ length: totalRingDays }, (_, idx) => {
          const day = idx + 1;
          const pos = polar(cx, cy, rDots, dayToDeg(day, totalRingDays));
          const isCurrent = summary.cycleDay === day;
          const isPeriod = day <= periodArcEndDay;
          const isFertile =
            fertileStartDay !== null && fertileEndDay !== null && day >= fertileStartDay && day <= fertileEndDay;
          return (
            <circle
              key={day}
              cx={pos.x}
              cy={pos.y}
              r={isCurrent ? 3.2 : 1.7}
              fill={
                isCurrent
                  ? '#ffffff'
                  : isPeriod
                    ? 'rgba(251,113,133,0.65)'
                    : isFertile
                      ? 'rgba(45,212,191,0.65)'
                      : 'rgba(255,255,255,0.22)'
              }
            />
          );
        })}

        {/* Floating current cycle day badge on the track */}
        {currentDayPos && summary.cycleDay !== null && (
          <g transform={`translate(${currentDayPos.x.toFixed(1)}, ${currentDayPos.y.toFixed(1)})`}>
            <circle r={21} fill={activePhaseColors.bg} stroke={activePhaseColors.ring} strokeWidth={2.5} />
            <text
              y={-5}
              textAnchor="middle"
              fill={activePhaseColors.text}
              fontSize="8.5"
              fontWeight="600"
              style={{ fontFamily: 'var(--font-sans)' }}
            >
              Day
            </text>
            <text
              y={10}
              textAnchor="middle"
              fill="#ffffff"
              fontSize="14.5"
              fontWeight="800"
              style={{ fontFamily: 'var(--font-mono)' }}
            >
              {summary.cycleDay}
            </text>
          </g>
        )}
      </svg>

      {/* Center Interactive Overlay inside the wheel */}
      <div className="absolute inset-0 flex flex-col items-center justify-center px-16 text-center pointer-events-none">
        <span className="text-xs font-medium text-zinc-400">
          {formatWheelDate(selectedDate, todayDate)}
        </span>
        <h3 className="mt-1.5 text-[18px] sm:text-[20px] font-bold font-display text-white leading-snug">
          {headline}
        </h3>
        <button
          type="button"
          onClick={onTogglePhaseLearn}
          className="pointer-events-auto mt-2 inline-flex flex-col items-center gap-0.5 text-xs font-medium text-[#5eead4] hover:text-[#99f6e4] transition-colors cursor-pointer"
        >
          <span>{learnLabel}</span>
          {phaseExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>
    </div>
  );
};
