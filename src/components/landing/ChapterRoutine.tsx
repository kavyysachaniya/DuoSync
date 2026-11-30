import React, { useEffect, useRef, useState } from 'react';
import { motion, useInView, useReducedMotion } from 'motion/react';
import { THEME } from './theme';
import { spring } from '../../design/motion';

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
const FIRST_TICK_MS = 350;
const TICK_MS = 450;

export const ChapterRoutine: React.FC = () => {
  const shouldReduceMotion = useReducedMotion();
  const cardRef = useRef<HTMLDivElement>(null);
  // Timed rather than scroll-driven, so the whole week plays in front of the reader, starting on Monday.
  const watching = useInView(cardRef, { amount: 0.75 });
  const onScreen = useInView(cardRef);
  const [reached, setReached] = useState(0);

  useEffect(() => {
    if (!watching || reached >= DAYS.length) return;
    const timer = setTimeout(() => setReached((n) => n + 1), reached === 0 ? FIRST_TICK_MS : TICK_MS);
    return () => clearTimeout(timer);
  }, [watching, reached]);

  // Once fully out of sight, start again for the next visit.
  useEffect(() => {
    if (!onScreen) setReached(0);
  }, [onScreen]);

  const shown = shouldReduceMotion ? DAYS.length : reached;
  const done = DAYS.slice(0, shown).filter((d) => d.color).length;
  const complete = shown === DAYS.length;

  return (
    <div className="w-full flex flex-col items-center justify-center text-center space-y-6">
      {/* Centered Graphic (~65% height feel) */}
      <div ref={cardRef} className="w-full max-w-[300px] h-64 sm:h-72 rounded-[28px] bg-[#0E0E13] border border-white/[0.08] backdrop-blur-xl p-5 flex flex-col justify-between select-none shadow-2xl">
        <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
          <span className="text-xs font-mono text-[rgba(245,245,247,0.6)]">
            WEEKLY SYNC
          </span>
          <span className="text-xs font-mono tabular-nums text-[#38BDF8] font-medium">
            {done} / {DAYS.length} DONE
          </span>
        </div>

        {/* 7-Day Dot/Check Grid */}
        <div className="grid grid-cols-7 gap-1.5 sm:gap-2 my-auto items-center py-4">
          {DAYS.map((day, i) => (
            <DayDot key={i} label={day.label} color={day.color} ticked={i < shown} />
          ))}
        </div>

        {/* Micro streak pill at bottom of card */}
        <div className={`flex items-center justify-center gap-1.5 pt-2 text-[11px] font-mono text-[rgba(245,245,247,0.6)] border-t border-white/[0.06] transition-opacity duration-500 ${complete ? 'opacity-100' : 'opacity-0'}`}>
          <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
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

const DayDot: React.FC<{ label: string; color: string | null; ticked: boolean }> = ({ label, color, ticked }) => (
  <div className="flex flex-col items-center gap-2">
    <div className="w-8 h-12 rounded-xl bg-white/[0.03] border border-white/[0.06] flex items-center justify-center relative overflow-hidden">
      {color ? (
        <motion.div
          initial={false}
          animate={{ scale: ticked ? 1 : 0.3, opacity: ticked ? 1 : 0 }}
          transition={spring.pill}
          className="w-full h-full rounded-xl flex items-center justify-center"
        >
          <svg viewBox="0 0 16 16" className="w-4 h-4" fill="none">
            <motion.path
              d="M3.5 8.5L6.5 11.5L12.5 4.5"
              initial={false}
              animate={{ pathLength: ticked ? 1 : 0 }}
              transition={{ duration: ticked ? 0.35 : 0 }}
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
