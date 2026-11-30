import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Droplet, HeartPulse, LucideIcon, Shirt } from 'lucide-react';
import { OrbCanvas } from './OrbCanvas';

export type Pillar = 'health' | 'fit' | 'skin';

const ICONS: Record<Pillar, LucideIcon> = { health: HeartPulse, fit: Shirt, skin: Droplet };
const EASE = [0.22, 1, 0.36, 1] as const;
const C = 160; // centre of the 320 × 320 drawing

interface OrbitProps {
  radius: number;
  progress: number;
  gradient: string;
  colour: string;
  seconds: number;
  start: number;
  reverse?: boolean;
  still: boolean;
}

/** One partner's progress arc, slowly circling the sphere with a lit head. */
const Orbit: React.FC<OrbitProps> = ({ radius, progress, gradient, colour, seconds, start, reverse, still }) => {
  const angle = progress * Math.PI * 2;
  const head = { x: C + radius * Math.cos(angle), y: C + radius * Math.sin(angle) };
  return (
    <motion.g
      style={{ originX: `${C}px`, originY: `${C}px`, transformBox: 'view-box' }}
      initial={{ rotate: start }}
      animate={still ? { rotate: start } : { rotate: start + (reverse ? -360 : 360) }}
      transition={{ duration: seconds, repeat: Infinity, ease: 'linear' }}
    >
      <circle cx={C} cy={C} r={radius} stroke="rgba(255,255,255,0.07)" strokeWidth="1" />
      <motion.circle
        cx={C}
        cy={C}
        r={radius}
        stroke={`url(#${gradient})`}
        strokeWidth="2.5"
        strokeLinecap="round"
        initial={{ pathLength: still ? progress : 0 }}
        animate={{ pathLength: progress }}
        transition={{ duration: still ? 0 : 1.6, delay: still ? 0 : 0.3, ease: EASE }}
      />
      <motion.g initial={{ opacity: still ? 1 : 0 }} animate={{ opacity: 1 }} transition={{ delay: still ? 0 : 1.6, duration: 0.5 }}>
        <circle cx={head.x} cy={head.y} r="9" fill={colour} opacity="0.18" />
        <circle cx={head.x} cy={head.y} r="3.5" fill="#fff" />
      </motion.g>
    </motion.g>
  );
};

const Chip: React.FC<{ value: string; colour: string; className: string; delay: number; still: boolean }> = ({ value, colour, className, delay, still }) => (
  <motion.div
    className={`absolute ${className}`}
    initial={{ opacity: 0, scale: still ? 1 : 0.8 }}
    animate={{ opacity: 1, scale: 1 }}
    transition={{ delay: still ? 0 : delay, duration: 0.6, ease: EASE }}
  >
    <motion.div
      animate={still ? undefined : { y: [0, -5, 0] }}
      transition={{ duration: 5, delay, repeat: Infinity, ease: 'easeInOut' }}
      className="flex items-center gap-2 rounded-full border border-white/[0.14] bg-black/55 py-1.5 pl-2.5 pr-3 shadow-xl shadow-black/60 backdrop-blur-xl"
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: colour, boxShadow: `0 0 10px ${colour}` }} />
      <span className="font-mono text-[13px] font-medium tabular-nums text-white">{value}</span>
    </motion.div>
  </motion.div>
);

/** Hero centrepiece: two people's progress orbiting one shared sphere whose emblem follows the headline. */
export const DuoOrb: React.FC<{ pillar: Pillar }> = ({ pillar }) => {
  const still = Boolean(useReducedMotion());
  const Icon = ICONS[pillar];

  return (
    <motion.div
      role="img"
      aria-label="Two people’s progress orbiting one shared sphere, showing a duo staying in sync"
      className="relative mx-auto aspect-square w-[clamp(180px,calc(100dvh_-_450px),min(82vw,320px))] [@media(max-height:720px)]:w-[clamp(176px,calc(100dvh_-_392px),min(82vw,320px))] select-none"
      initial={{ opacity: 0, scale: still ? 1 : 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: still ? 0 : 1.1, ease: EASE }}
    >
      {/* Sphere */}
      <div className="absolute inset-[11%]">
        <OrbCanvas still={still} />
      </div>

      {/* Dial and orbits */}
      <svg viewBox="0 0 320 320" className="absolute inset-0 h-full w-full overflow-visible" fill="none">
        <defs>
          <linearGradient id="orbitRose" gradientUnits="userSpaceOnUse" x1="20" y1="20" x2="300" y2="300">
            <stop offset="0%" stopColor="#FB7185" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#FDA4AF" />
          </linearGradient>
          <linearGradient id="orbitSky" gradientUnits="userSpaceOnUse" x1="300" y1="300" x2="20" y2="20">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#BAE6FD" />
          </linearGradient>
        </defs>
        <circle cx={C} cy={C} r="156" stroke="rgba(255,255,255,0.16)" strokeWidth="4" strokeDasharray="1 11.25" />
        <Orbit radius={141} progress={0.82} gradient="orbitRose" colour="#FB7185" seconds={34} start={140} still={still} />
        <Orbit radius={126} progress={0.74} gradient="orbitSky" colour="#38BDF8" seconds={46} start={-40} reverse still={still} />
      </svg>

      {/* Emblem for the part of life the headline is naming */}
      <div className="absolute left-1/2 top-1/2 flex aspect-square w-[21%] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/25 bg-black/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_8px_30px_rgba(0,0,0,0.35)] backdrop-blur-md">
        <AnimatePresence initial={false} mode="wait">
          <motion.span
            key={pillar}
            initial={{ opacity: 0, scale: still ? 1 : 0.6, rotate: still ? 0 : -20 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            exit={{ opacity: 0, scale: still ? 1 : 0.6, rotate: still ? 0 : 20 }}
            transition={{ duration: 0.28, ease: EASE }}
            className="flex"
          >
            <Icon className="h-[clamp(20px,3.4dvh,28px)] w-[clamp(20px,3.4dvh,28px)] text-white" strokeWidth={1.5} />
          </motion.span>
        </AnimatePresence>
      </div>

      <Chip value="82%" colour="#FB7185" className="left-0 top-[17%] [@media(max-height:720px)]:-left-4" delay={1.0} still={still} />
      <Chip value="74%" colour="#38BDF8" className="bottom-[17%] right-0 [@media(max-height:720px)]:-right-4" delay={1.25} still={still} />
    </motion.div>
  );
};
