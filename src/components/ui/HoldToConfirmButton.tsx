// Interruptible Hold-to-Confirm safety button with a live countdown ring, smooth fill sweep,
// squash/anticipation feedback, and peak-end completion flourish. Default: 10 seconds.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Loader2 } from 'lucide-react';
import { spring } from '../../design/motion';
import { useReduced } from '../../design/hooks';
import { AnimatedCheck } from './AnimatedCheck';

interface HoldToConfirmButtonProps {
  label: string;
  holdingLabel?: string;
  durationMs?: number;
  loading?: boolean;
  disabled?: boolean;
  block?: boolean;
  size?: 'sm' | 'md';
  tone?: 'danger' | 'neutral';
  leading?: React.ReactNode;
  className?: string;
  onConfirm: () => void | Promise<void>;
}

const RING_RADIUS = 8.5;
const RING_CIRC = 2 * Math.PI * RING_RADIUS;

export const HoldToConfirmButton: React.FC<HoldToConfirmButtonProps> = ({
  label,
  holdingLabel,
  durationMs = 10_000,
  loading = false,
  disabled = false,
  block = false,
  size = 'md',
  tone = 'danger',
  leading,
  className = '',
  onConfirm,
}) => {
  const reduced = useReduced();
  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0); // 0..1
  const [completed, setCompleted] = useState(false);
  const [tapHint, setTapHint] = useState(false);
  const [origin, setOrigin] = useState('50% 50%');

  const rafRef = useRef<number | null>(null);
  const startAtRef = useRef<number>(0);
  const doneRef = useRef(false);
  const hintTimerRef = useRef<number | null>(null);
  const keyHeldRef = useRef(false);

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopRaf();
      if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    };
  }, [stopRaf]);

  useEffect(() => {
    if (disabled || loading) {
      stopRaf();
      setHolding(false);
      setProgress(0);
      doneRef.current = false;
    }
  }, [disabled, loading, stopRaf]);

  const cancelHold = useCallback(
    (showBriefHint = false) => {
      const elapsed = performance.now() - startAtRef.current;
      stopRaf();
      setHolding(false);
      setProgress(0);
      keyHeldRef.current = false;
      if (showBriefHint && !doneRef.current && elapsed < 350) {
        setTapHint(true);
        if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
        hintTimerRef.current = window.setTimeout(() => setTapHint(false), 1600);
      }
    },
    [stopRaf]
  );

  const triggerConfirm = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    stopRaf();
    setHolding(false);
    setProgress(1);
    setCompleted(true);
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([16, 40, 20]);
      }
    } catch {
      /* ignore */
    }
    void Promise.resolve(onConfirm()).finally(() => {
      window.setTimeout(() => {
        doneRef.current = false;
        setCompleted(false);
        setProgress(0);
      }, 450);
    });
  }, [onConfirm, stopRaf]);

  const startHold = useCallback(
    (clientX?: number, clientY?: number, target?: HTMLElement | null) => {
      if (disabled || loading || holding || doneRef.current) return;
      if (target && clientX != null && clientY != null) {
        const rect = target.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const x = Math.round(((clientX - rect.left) / rect.width) * 100);
          const y = Math.round(((clientY - rect.top) / rect.height) * 100);
          setOrigin(`${Math.max(0, Math.min(100, x))}% ${Math.max(0, Math.min(100, y))}%`);
        }
      }
      setTapHint(false);
      setHolding(true);
      startAtRef.current = performance.now();
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(8);
        }
      } catch {
        /* ignore */
      }

      const tick = (now: number) => {
        const p = Math.min(1, (now - startAtRef.current) / durationMs);
        setProgress(p);
        if (p >= 1) {
          triggerConfirm();
          return;
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [disabled, loading, holding, durationMs, triggerConfirm]
  );

  const remainingSec = Math.max(1, Math.ceil((1 - progress) * (durationMs / 1000)));
  const totalSec = Math.round(durationMs / 1000);
  const inactive = disabled || loading;

  const baseTone =
    tone === 'danger'
      ? 'bg-rose-500/12 border-rose-500/35 text-rose-200 hover:bg-rose-500/20'
      : 'bg-white/[0.06] border-white/15 text-zinc-100 hover:bg-white/[0.11]';
  const fillTone = tone === 'danger' ? 'bg-rose-600/75' : 'bg-white/25';
  const sizeCls = size === 'sm' ? 'min-h-[44px] px-4 text-[13px] rounded-xl' : 'min-h-[46px] px-5 text-sm rounded-2xl';

  return (
    <motion.button
      type="button"
      disabled={inactive}
      aria-label={`${label} (hold for ${totalSec} seconds)`}
      aria-busy={loading || undefined}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        startHold(e.clientX, e.clientY, e.currentTarget);
      }}
      onPointerUp={(e) => {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        if (holding) cancelHold(true);
      }}
      onPointerCancel={() => {
        if (holding) cancelHold(false);
      }}
      onLostPointerCapture={() => {
        if (holding) cancelHold(false);
      }}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat && !keyHeldRef.current) {
          e.preventDefault();
          keyHeldRef.current = true;
          startHold();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          if (holding) cancelHold(true);
        }
      }}
      onContextMenu={(e) => e.preventDefault()}
      style={{ transformOrigin: origin, touchAction: 'none' }}
      animate={
        completed && !reduced
          ? { scale: [1, 1.03, 1] }
          : holding && !reduced
            ? { scaleX: 0.985, scaleY: 0.97 }
            : { scaleX: 1, scaleY: 1 }
      }
      transition={completed ? spring.pulse : spring.squash}
      className={`relative overflow-hidden inline-flex items-center justify-center gap-2.5 border font-semibold select-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer ${sizeCls} ${baseTone} ${
        block ? 'w-full' : ''
      } ${className}`}
    >
      {/* Left-to-right slow fill sweep while held */}
      <span
        aria-hidden="true"
        className={`absolute inset-y-0 left-0 pointer-events-none ${fillTone} ${
          holding ? '' : 'transition-[width] duration-300 ease-out'
        }`}
        style={{ width: `${Math.round(progress * 1000) / 10}%` }}
      />

      {/* Content layer */}
      <span className="relative z-10 inline-flex items-center justify-center gap-2 min-w-0">
        {loading ? (
          <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden />
        ) : completed ? (
          <AnimatedCheck className="w-4 h-4 text-white shrink-0" strokeWidth={2.8} />
        ) : holding ? (
          <span className="relative inline-flex items-center justify-center w-6 h-6 shrink-0">
            <svg viewBox="0 0 22 22" className="w-6 h-6 -rotate-90" aria-hidden>
              <circle cx="11" cy="11" r={RING_RADIUS} fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
              <circle
                cx="11"
                cy="11"
                r={RING_RADIUS}
                fill="none"
                stroke="#ffffff"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeDasharray={RING_CIRC}
                strokeDashoffset={RING_CIRC * (1 - progress)}
              />
            </svg>
            <span className="absolute text-[9px] font-mono font-bold text-white tabular-nums">{remainingSec}</span>
          </span>
        ) : (
          leading && <span className="shrink-0">{leading}</span>
        )}

        <span className="truncate">
          {loading
            ? 'Working…'
            : completed
              ? 'Confirmed'
              : holding
                ? `${holdingLabel || 'Keep holding'} · ${remainingSec}s`
                : tapHint
                  ? `Hold ${totalSec}s to confirm`
                  : label}
        </span>
      </span>
    </motion.button>
  );
};
