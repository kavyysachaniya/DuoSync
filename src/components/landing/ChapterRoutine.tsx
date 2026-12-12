import React, { useState } from 'react';
import { motion, MotionValue, useMotionValueEvent, useReducedMotion, useTransform } from 'motion/react';
import { THEME } from './theme';

// 7 days with checkmarks cycling through the 4 in-app health colors. Thursday is the rest day.
const DAYS = [
  { label: 'M', color: THEME.rings.steps.base },
  { label: 'T', color: THEME.rings.weight.base },
  { label: 'W', color: THEME.rings.sleep.base },
  { label: 'T', color: null },
  { label: 'F', color: THEME.rings.water.base },
  { label: 'S', color: THEME.rings.steps.base },
  { label: 'S', color: THEME.rings.weight.base },
];
/** Scroll progress at which each day is fully ticked: evenly spread, Sunday landing at 0.95. */
const SPAN = 0.95 / DAYS.length;
const tickedAt = (index: number) => (index + 1) * SPAN;

export const ChapterRoutine: React.FC<{ progress: MotionValue<number> }> = ({ progress }) => {
  const shouldReduceMotion = useReducedMotion();
  const countDays = (value: number) => DAYS.filter((_, i) => value >= tickedAt(i) - 0.001).length;
  const [reached, setReached] = useState(() => countDays(progress.get()));
  useMotionValueEvent(progress, 'change', (value) => setReached(countDays(value)));

  const shown = shouldReduceMotion ? DAYS.length : reached;
  const done = DAYS.slice(0, shown).filter((d) => d.color).length;
  const complete = shown === DAYS.length;

  return (
    <div className="w-full flex flex-col items-center justify-center text-center space-y-6">
      {/* Centered Graphic (~65% height feel) */}
      <div className="w-full max-w-[300px] h-64 sm:h-72 rounded-[28px] bg-[#0A0A0F] border border-white/[0.08] backdrop-blur-xl p-5 flex flex-col justify-between select-none shadow-2xl">
        <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
          <span className="text-xs font-mono text-[rgba(245,245,247,0.6)]">
            WEEKLY SYNC
          </span>
          <span className="text-xs font-mono tabular-nums text-[#8ab4f8] font-medium">
            {done} / {DAYS.length} DONE
          </span>
        </div>

        {/* 7-Day Dot/Check Grid */}
        <div className="grid grid-cols-7 gap-1.5 sm:gap-2 my-auto items-center py-4">
          {DAYS.map((day, i) => (
            <DayDot key={i} label={day.label} color={day.color} at={tickedAt(i)} progress={progress} still={Boolean(shouldReduceMotion)} />
          ))}
        </div>

        {/* Micro streak pill at bottom of card */}
        <div className={`flex items-center justify-center gap-1.5 pt-2 text-[11px] font-mono text-[rgba(245,245,247,0.6)] border-t border-white/[0.06] ${complete ? 'opacity-100' : 'opacity-0'}`}>
          <span className="w-1.5 h-1.5 rounded-full bg-[#86efac]" />
          <span>Both finished today</span>
        </div>
      </div>

      {/* 2-Word Title & Short Caption Below */}
      <div className="space-y-1.5 px-4 max-w-[280px]">
        <h3 className="text-xl sm:text-2xl font-light tracking-tight text-[#F5F5F7]">
          Care Routine
        </h3>
        <p className="text-[14px] leading-relaxed text-[rgba(245,245,247,0.6)]">
          Shared schedules. Done together.
        </p>
      </div>
    </div>
  );
};

interface DayDotProps {
  label: string;
  color: string | null;
  at: number;
  progress: MotionValue<number>;
  still: boolean;
}

const DayDot: React.FC<DayDotProps> = ({ label, color, at, progress, still }) => {
  // The tick grows and draws itself over the stretch of scroll that belongs to this day.
  const amount = useTransform(progress, [at - SPAN, at], [0, 1]);
  const scale = useTransform(amount, [0, 1], [0.3, 1]);

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="w-8 h-12 rounded-xl bg-white/[0.03] border border-white/[0.06] flex items-center justify-center relative overflow-hidden">
        {color ? (
          <motion.div
            style={{ scale: still ? 1 : scale, opacity: still ? 1 : amount }}
            className="w-full h-full rounded-xl flex items-center justify-center"
          >
            <svg viewBox="0 0 16 16" className="w-4 h-4" fill="none">
              <motion.path
                d="M3.5 8.5L6.5 11.5L12.5 4.5"
                style={{ pathLength: still ? 1 : amount }}
                stroke={color}
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </motion.div>
        ) : (
          /* Empty rest day: Dim dot at 15% white */
          <span className="w-1.5 h-1.5 rounded-full bg-white/15" />
        )}
      </div>

      <span className="text-[10px] font-mono text-[rgba(245,245,247,0.4)]">{label}</span>
    </div>
  );
};
