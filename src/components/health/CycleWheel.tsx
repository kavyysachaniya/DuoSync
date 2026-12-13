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
  follicular: { ring: '#fda4af', bg: '#26141a', text: '#fecdd3' },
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
        headline: 'Last day of this period',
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
        headline: 'Predicted period starts',
        learnLabel: 'Learn about your period',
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
  logs,
  selectedDate,
  todayDate,
  onSelectDate,
  phaseExpanded,
  onTogglePhaseLearn,
}) => {
  const cx = 170;
  const cy = 170;
  const rTrack = 122;
  const rDots = 99;

  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef(false);

  const avgCycle = summary.averages.effectiveCycleLength || settings.averageCycleLength || 28;
  const totalRingDays = Math.max(avgCycle, summary.cycleDay ?? avgCycle);
  const effectivePeriodLen = summary.averages.effectivePeriodLength || settings.averagePeriodLength || 5;

  const logsByDate = useMemo(() => {
    const map = new Map<string, CycleDailyLogData>();
    for (const l of logs) {
      map.set(l.date, l);
    }
    return map;
  }, [logs]);

  const selectedLog = logsByDate.get(selectedDate) ?? null;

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
    const baseOv = Math.max(periodArcEndDay + 3, totalRingDays - 14);
    ovulationDayNum = baseOv;
    fertileStartDay = Math.max(periodArcEndDay + 1, baseOv - 4);
    fertileEndDay = Math.min(totalRingDays - 2, baseOv + 1);
  }

  const lutealStartDay = fertileEndDay !== null ? Math.min(totalRingDays, fertileEndDay + 1) : periodArcEndDay + 1;
  const lutealEndDay = totalRingDays;

  const activePhaseColors = summary.phase
    ? PHASE_BADGE_COLORS[summary.phase]
    : { ring: '#fb7185', bg: '#18181b', text: '#fda4af' };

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

  const selectCycleDayFromClientPoint = (clientX: number, clientY: number) => {
    if (!summary.currentCycleStart || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = ((clientX - rect.left) / rect.width) * 340;
    const ny = ((clientY - rect.top) / rect.height) * 340;
    let deg = (Math.atan2(ny - cy, nx - cx) * 180) / Math.PI + 90;
    if (deg < 0) deg += 360;

    const rawDay = Math.round((deg / 360) * totalRingDays) + 1;
    const day = ((rawDay - 1) % totalRingDays) + 1;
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
    <div className="space-y-2.5">
      <div className="relative mx-auto w-full max-w-[332px] aspect-square select-none">
        <svg ref={svgRef} viewBox="0 0 340 340" className="w-full h-full overflow-visible">
          {/* Base circular track */}
          <circle
            cx={cx}
            cy={cy}
            r={rTrack}
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth={22}
          />

          {/* Subtle follicular arc */}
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
              stroke="rgba(253,164,175,0.18)"
              strokeWidth={22}
              strokeLinecap="round"
            />
          )}

          {/* Luteal arc */}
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

          {/* Per-day tick dots around inner perimeter (showing logged days!) */}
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

            return (
              <g
                key={day}
                className={summary.currentCycleStart ? 'cursor-pointer' : undefined}
                onClick={() => dayDate && onSelectDate(dayDate)}
              >
                {summary.currentCycleStart && (
                  <circle cx={pos.x} cy={pos.y} r={9} fill="transparent" />
                )}
                {hasLog && (
                  <circle cx={pos.x} cy={pos.y} r={4.6} fill="rgba(251, 191, 36, 0.25)" />
                )}
                <circle
                  cx={pos.x}
                  cy={pos.y}
                  r={isCurrent ? 3.5 : hasLog ? 2.6 : 1.7}
                  fill={
                    isCurrent
                      ? '#ffffff'
                      : hasLog
                        ? '#fbbf24'
                        : isPeriod
                          ? 'rgba(251,113,133,0.65)'
                          : isFertile
                            ? 'rgba(45,212,191,0.65)'
                            : 'rgba(255,255,255,0.22)'
                  }
                />
              </g>
            );
          })}

          {/* Interactive Scrub Ring Hit Track (touch-action: none ONLY on the circular band) */}
          {summary.currentCycleStart && (
            <circle
              cx={cx}
              cy={cy}
              r={rTrack}
              fill="none"
              stroke="transparent"
              strokeWidth={46}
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
        <div className="absolute inset-0 flex flex-col items-center justify-center px-14 text-center pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onSelectDate(addDaysUtc(selectedDate, -1))}
              aria-label="Previous day"
              className="w-7 h-7 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-zinc-300 hover:text-white transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="text-xs font-semibold text-zinc-300 min-w-[82px]">
              {formatWheelDate(selectedDate, todayDate)}
            </span>
            <button
              type="button"
              onClick={() => onSelectDate(addDaysUtc(selectedDate, 1))}
              aria-label="Next day"
              className="w-7 h-7 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-zinc-300 hover:text-white transition-colors cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <h3 className="mt-1.5 text-[17px] sm:text-[19px] font-bold font-display text-white leading-snug">
            {headline}
          </h3>

          {selectedChips.length > 0 ? (
            <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1 max-w-[180px]">
              {selectedChips.slice(0, 2).map((chip) => (
                <span
                  key={chip}
                  className="px-2 py-0.5 rounded-full bg-amber-300/15 border border-amber-300/35 text-[10px] font-medium text-amber-200 truncate max-w-[100px]"
                >
                  {chip}
                </span>
              ))}
              {selectedChips.length > 2 && (
                <span className="text-[10px] font-mono text-amber-300">
                  +{selectedChips.length - 2}
                </span>
              )}
            </div>
          ) : (
            summary.currentCycleStart && (
              <span className="mt-1 text-[10px] text-zinc-500">
                Drag ring or tap day dots
              </span>
            )
          )}

          <div className="pointer-events-auto mt-2 flex items-center gap-2">
            {selectedDate !== todayDate && (
              <button
                type="button"
                onClick={() => onSelectDate(todayDate)}
                className="px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[10px] font-semibold text-white cursor-pointer"
              >
                Today
              </button>
            )}
            <button
              type="button"
              onClick={onTogglePhaseLearn}
              className="inline-flex items-center gap-0.5 text-xs font-medium text-[#5eead4] hover:text-[#99f6e4] transition-colors cursor-pointer"
            >
              <span>{learnLabel}</span>
              {phaseExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Ring Dot Legend */}
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[10px] text-zinc-400">
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-[#fb7185]" />
          Period
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-[#5eead4]" />
          Fertile & Ovulation
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-amber-400" />
          Logged day
        </span>
      </div>
    </div>
  );
};
