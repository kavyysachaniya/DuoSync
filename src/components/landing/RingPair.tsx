import React from 'react';
import { motion, useReducedMotion } from 'motion/react';

interface RingPairProps {
  className?: string;
}

/**
 * Two separate activity rings joined by a thin connection line.
 * The rings never overlap (an earlier overlapping pair read as an unintended silhouette); the composition is
 * horizontal with generous negative space and one quiet traveling dot. Motion is limited to a one-time draw
 * and the dot, both disabled under prefers-reduced-motion.
 */
export const RingPair: React.FC<RingPairProps> = ({ className = '' }) => {
  const reduced = useReducedMotion();

  const r = 40;
  const stroke = 7;
  const c = 2 * Math.PI * r;
  const left = { cx: 54, cy: 60, pct: 0.82 };
  const right = { cx: 266, cy: 60, pct: 0.74 };
  const lineY = 60;
  const x1 = left.cx + r + stroke + 8;
  const x2 = right.cx - r - stroke - 8;

  const ring = (cfg: typeof left, gradient: string, delay: number, label: string) => (
    <g>
      <circle cx={cfg.cx} cy={cfg.cy} r={r} stroke="rgba(255,255,255,0.08)" strokeWidth={stroke} />
      <g transform={`rotate(-90 ${cfg.cx} ${cfg.cy})`}>
        <motion.circle
          cx={cfg.cx}
          cy={cfg.cy}
          r={r}
          stroke={`url(#${gradient})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: reduced ? c * (1 - cfg.pct) : c }}
          animate={{ strokeDashoffset: c * (1 - cfg.pct) }}
          transition={{ duration: reduced ? 0 : 1.1, delay: reduced ? 0 : delay, ease: [0.22, 1, 0.36, 1] }}
        />
      </g>
      <text x={cfg.cx} y={cfg.cy + 5} textAnchor="middle" fontSize="15" fontWeight="500" fill="#F4F4F5" fontFamily="'JetBrains Mono', monospace">
        {label}
      </text>
    </g>
  );

  return (
    <div role="img" aria-label="Two separate activity rings linked by a line, showing two people staying in sync" className={`relative mx-auto w-full max-w-[340px] select-none ${className}`}>
      <svg viewBox="0 0 320 120" className="h-auto w-full" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="ringA" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FB7185" />
            <stop offset="100%" stopColor="#FDA4AF" />
          </linearGradient>
          <linearGradient id="ringB" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#38BDF8" />
            <stop offset="100%" stopColor="#BAE6FD" />
          </linearGradient>
          <linearGradient id="link" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#FB7185" stopOpacity="0.9" />
            <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.9" />
          </linearGradient>
        </defs>

        {ring(left, 'ringA', 0.1, '82%')}
        {ring(right, 'ringB', 0.25, '74%')}

        <line x1={x1} y1={lineY} x2={x2} y2={lineY} stroke="url(#link)" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx={(x1 + x2) / 2} cy={lineY} r="3" fill="#F4F4F5" opacity="0.9" />
        {!reduced && (
          <motion.circle
            r="2.5"
            cy={lineY}
            fill="#FFFFFF"
            initial={{ cx: x1, opacity: 0 }}
            animate={{ cx: [x1, x2], opacity: [0, 0.9, 0.9, 0] }}
            transition={{ duration: 3.4, repeat: Infinity, repeatDelay: 1.2, ease: 'easeInOut' }}
          />
        )}
      </svg>
    </div>
  );
};
