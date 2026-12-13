import React, { useMemo, useRef } from 'react';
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

/** Total angular sweep (in degrees) across Day 1..N, leaving a 38° top-left gap for the tail arrow and droplet. */
const ARC_SPAN_DEG = 322;
const RING_STROKE = 22;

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
  const rTrack = 128;
  const rDots = 102;

  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef(false);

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

  const dropletPos = polar(cx, cy, rTrack, -90 - 17);
  const ovulationPos =
    ovulationDayNum !== null ? polar(cx, cy, rTrack, dayToDeg(ovulationDayNum, totalRingDays)) : null;

  // Tail track extends slightly past the last day to house an integrated curved arrow inside the dark cap
  const tailEndDeg = -90 + ARC_SPAN_DEG + 4;
  const arrowTipDeg = tailEndDeg - 1.5;
  const arrowShaftStartDeg = tailEndDeg - 15;
  const arrowTip = polar(cx, cy, rTrack, arrowTipDeg);
  const arrowBackDeg = arrowTipDeg - 5;
  const arrowLeft = polar(cx, cy, rTrack - 4.8, arrowBackDeg);
  const arrowRight = polar(cx, cy, rTrack + 4.8, arrowBackDeg);

  const { headline, subline, learnLabel } = computeCenterCopy(summary, selectedDate);
  const hasCycle = summary.cycleDay !== null;

  const selectCycleDayFromClientPoint = (clientX: number, clientY: number) => {
    if (!summary.currentCycleStart || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = ((clientX - rect.left) / rect.width) * 340;
    const ny = ((clientY - rect.top) / rect.height) * 340;
    let deg = (Math.atan2(ny - cy, nx - cx) * 180) / Math.PI + 90;
    if (deg < 0) deg += 360;

    // Map top-left open gap cleanly to either Day 1 or final day
    let ratio: number;
    if (deg > ARC_SPAN_DEG) {
      const gapMid = ARC_SPAN_DEG + (360 - ARC_SPAN_DEG) / 2;
      ratio = deg >= gapMid ? 0 : 1;
    } else {
      ratio = deg / ARC_SPAN_DEG;
    }

    const day = Math.min(totalRingDays, Math.max(1, Math.round(ratio * Math.max(1, totalRingDays - 1)) + 1));
    const targetDate = addDaysUtc(summary.currentCycleStart, day - 1);
    if (targetDate !== selectedDate) {
      onSelectDate(targetDate);
    }
  };

  const selectedChips: string[] = [];
  if (selectedLog) {
    if (selectedLog.flow !== 'none') selectedChips.push(`${FLOW_LABELS[selectedLog.flow]} flow`);
    for (const s of selectedLog.symptoms) selectedChips.push(formatCycleTag(s));
  }

  return (
    <div className="space-y-3">
      {/* Spacious Interactive Cycle Ring */}
      <div className="relative mx-auto w-full max-w-[324px] aspect-square select-none">
        <svg ref={svgRef} viewBox="0 0 340 340" className="w-full h-full overflow-visible">
          {/* Open Clue-style slate base arc from Day 1 clockwise to tail arrow */}
          <path
            d={describeArc(cx, cy, rTrack, -90, tailEndDeg)}
            fill="none"
            stroke="#3b3b42"
            strokeWidth={RING_STROKE}
            strokeLinecap="round"
          />

          {/* Follicular phase arc starting immediately after period ends */}
          {follicularEndDay >= follicularStartDay && (
            <path
              d={describeArc(
                cx,
                cy,
                rTrack,
                dayToDeg(periodArcEndDay + 0.72, totalRingDays),
                dayToDeg(follicularEndDay + 0.1, totalRingDays)
              )}
              fill="none"
              stroke={hasCycle ? 'rgba(56,189,248,0.62)' : 'rgba(56,189,248,0.28)'}
              strokeWidth={RING_STROKE}
              strokeLinecap="round"
            />
          )}

          {/* Luteal phase arc ending cleanly before the tail arrow cap */}
          {lutealEndDay > lutealStartDay + 1 && (
            <path
              d={describeArc(
                cx,
                cy,
                rTrack,
                dayToDeg(lutealStartDay + 0.15, totalRingDays),
                dayToDeg(Math.max(lutealStartDay + 1, lutealEndDay - 1.1), totalRingDays)
              )}
              fill="none"
              stroke={hasCycle ? 'rgba(192,132,252,0.52)' : 'rgba(192,132,252,0.24)'}
              strokeWidth={RING_STROKE}
              strokeLinecap="round"
            />
          )}

          {/* Period arc (coral-rose covering exact logged period days 1..periodArcEndDay cleanly) */}
          <path
            d={describeArc(
              cx,
              cy,
              rTrack,
              dayToDeg(1, totalRingDays),
              dayToDeg(periodArcEndDay + 0.12, totalRingDays)
            )}
            fill="none"
            stroke={hasCycle ? '#fb7185' : 'rgba(251,113,133,0.45)'}
            strokeWidth={RING_STROKE}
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
              stroke={hasCycle ? '#0d9488' : 'rgba(13,148,136,0.38)'}
              strokeWidth={RING_STROKE}
              strokeLinecap="round"
            />
          )}

          {/* Smooth curved cycle-continuation arrow etched inside the gray tail tip */}
          <g fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d={describeArc(cx, cy, rTrack, arrowShaftStartDeg, arrowTipDeg)} />
            <path
              d={`M ${arrowLeft.x.toFixed(1)} ${arrowLeft.y.toFixed(1)} L ${arrowTip.x.toFixed(1)} ${arrowTip.y.toFixed(
                1
              )} L ${arrowRight.x.toFixed(1)} ${arrowRight.y.toFixed(1)}`}
            />
          </g>

          {/* Plump blood droplet centered cleanly in the open top-left gap */}
          <g transform={`translate(${dropletPos.x.toFixed(1)}, ${dropletPos.y.toFixed(1)}) rotate(-12)`}>
            <path
              d="M0 -9.2 C3.4 -3.8 6.4 0 6.4 3.6 A6.4 6.4 0 1 1 -6.4 3.6 C-6.4 0 -3.4 -3.8 0 -9.2 Z"
              fill="#e11d48"
            />
            <path
              d="M-2.3 1.4 C-2.6 3.1 -1.8 4.9 -0.2 5.7"
              fill="none"
              stroke="rgba(255,255,255,0.28)"
              strokeWidth={1.3}
              strokeLinecap="round"
            />
          </g>

          {/* Ovulation peak marker */}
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
            const dayDate = summary.currentCycleStart ? addDaysUtc(summary.currentCycleStart, idx) : null;
            const dayLog = dayDate ? logsByDate.get(dayDate) : undefined;
            const hasLog = Boolean(
              dayLog && (dayLog.flow !== 'none' || dayLog.symptoms.length > 0 || Boolean(dayLog.note))
            );
            const isCurrent = summary.cycleDay === day;
            const isPeriod = day <= periodArcEndDay;
            const isFertile =
              fertileStartDay !== null && fertileEndDay !== null && day >= fertileStartDay && day <= fertileEndDay;
            const isFollicular = day > periodArcEndDay && (fertileStartDay === null || day < fertileStartDay);

            return (
              <g
                key={day}
                className={summary.currentCycleStart ? 'cursor-pointer' : undefined}
                onClick={() => dayDate && onSelectDate(dayDate)}
              >
                {summary.currentCycleStart && <circle cx={pos.x} cy={pos.y} r={9} fill="transparent" />}
                {hasLog && <circle cx={pos.x} cy={pos.y} r={4.5} fill="rgba(251, 191, 36, 0.28)" />}
                <circle
                  cx={pos.x}
                  cy={pos.y}
                  r={isCurrent ? 3.4 : hasLog ? 2.6 : 1.7}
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

          {/* Interactive Scrub Ring Track (touch-action: none ONLY on the ring band) */}
          {summary.currentCycleStart && (
            <circle
              cx={cx}
              cy={cy}
              r={rTrack}
              fill="none"
              stroke="transparent"
              strokeWidth={44}
              style={{ touchAction: 'none' }}
              className="cursor-grab active:cursor-grabbing"
              onPointerDown={(e) => {
                draggingRef.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                selectCycleDayFromClientPoint(e.clientX, e.clientY);
              }}
              onPointerMove={(e) => {
                if (!draggingRef.current) return;
                selectCycleDayFromClientPoint(e.clientX, e.clientY);
              }}
              onPointerUp={(e) => {
                if (!draggingRef.current) return;
                draggingRef.current = false;
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
              }}
              onPointerCancel={() => {
                draggingRef.current = false;
              }}
            />
          )}

          {/* Floating current cycle day badge on the track */}
          {currentDayPos && summary.cycleDay !== null && (
            <g
              transform={`translate(${currentDayPos.x.toFixed(1)}, ${currentDayPos.y.toFixed(1)})`}
              className="pointer-events-none"
            >
              <circle r={20} fill={activePhaseColors.bg} stroke={activePhaseColors.ring} strokeWidth={2.75} />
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
      </div>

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
