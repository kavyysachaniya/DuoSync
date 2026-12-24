import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Droplet, Heart, HeartPulse, LucideIcon, Shirt } from 'lucide-react';
import { THEME } from './theme';

export type Pillar = 'health' | 'fit' | 'skin' | 'dates';

const ICONS: Record<Pillar, LucideIcon> = {
  health: HeartPulse,
  fit: Shirt,
  skin: Droplet,
  dates: Heart,
};
const EASE = [0.22, 1, 0.36, 1] as const;
const C = 160; // centre of the 320 × 320 drawing
const HER = THEME.partnerA;
const HIS = THEME.partnerB;

interface OrbitProps {
  radius: number;
  progress: number;
  colour: string;
  seconds: number;
  start: number;
  reverse?: boolean;
  still: boolean;
}

/** One partner's progress as a hairline arc with a single dot, circling slowly. */
const Orbit: React.FC<OrbitProps> = ({ radius, progress, colour, seconds, start, reverse, still }) => {
  const angle = progress * Math.PI * 2;
  return (
    <motion.g
      style={{ originX: `${C}px`, originY: `${C}px`, transformBox: 'view-box' }}
      initial={{ rotate: start }}
      animate={still ? { rotate: start } : { rotate: start + (reverse ? -360 : 360) }}
      transition={{ duration: seconds, repeat: Infinity, ease: 'linear' }}
    >
      <circle cx={C} cy={C} r={radius} stroke="rgba(255,255,255,0.07)" strokeWidth="1.5" />
      <motion.circle
        cx={C}
        cy={C}
        r={radius}
        stroke={colour}
        strokeWidth="2"
        strokeLinecap="round"
        initial={{ pathLength: still ? progress : 0 }}
        animate={{ pathLength: progress }}
        transition={{ duration: still ? 0 : 1.4, delay: still ? 0 : 0.25, ease: EASE }}
      />
      <motion.circle
        cx={C + radius * Math.cos(angle)}
        cy={C + radius * Math.sin(angle)}
        r="4.5"
        fill={colour}
        initial={{ opacity: still ? 1 : 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: still ? 0 : 1.4, duration: 0.5 }}
      />
    </motion.g>
  );
};

const Value: React.FC<{ value: string; colour: string }> = ({ value, colour }) => (
  <span className="flex items-center gap-1.5">
    <span className="h-1 w-1 rounded-full" style={{ background: colour }} />
    {value}
  </span>
);

/** Hero centrepiece: two people's progress in orbit around an emblem that follows the headline. */
export const DuoOrbit: React.FC<{ pillar: Pillar }> = ({ pillar }) => {
  const still = Boolean(useReducedMotion());
  const Icon = ICONS[pillar];

  return (
    <motion.div
      role="img"
      aria-label="Two people’s progress orbiting together, showing a duo staying in sync"
      className="relative mx-auto aspect-square w-[clamp(180px,calc(100dvh_-_450px),min(72vw,268px))] select-none [@media(max-height:720px)]:w-[clamp(176px,calc(100dvh_-_392px),min(72vw,268px))]"
      initial={{ opacity: 0, scale: still ? 1 : 0.94 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: still ? 0 : 0.9, ease: EASE }}
    >
      <svg viewBox="0 0 320 320" className="absolute inset-0 h-full w-full overflow-visible" fill="none">
        <Orbit radius={150} progress={0.82} colour={HER} seconds={60} start={-90} still={still} />
        <Orbit radius={124} progress={0.74} colour={HIS} seconds={80} start={90} reverse still={still} />
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
        <div className="flex h-8 items-center justify-center">
          <AnimatePresence initial={false} mode="wait">
            <motion.span
              key={pillar}
              initial={{ opacity: 0, y: still ? 0 : 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: still ? 0 : -6 }}
              transition={{ duration: 0.25, ease: EASE }}
              className="flex"
            >
              <Icon className="h-8 w-8 text-white/90" strokeWidth={1.25} />
            </motion.span>
          </AnimatePresence>
        </div>
        <div className="flex items-center gap-3 font-mono text-[12px] tabular-nums text-white/60">
          <Value value="82%" colour={HER} />
          <Value value="74%" colour={HIS} />
        </div>
      </div>
    </motion.div>
  );
};
