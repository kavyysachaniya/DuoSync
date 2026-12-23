// React Bits HoldButton implementation adapted for DuoSync safety controls (5s hold, liquid meniscus wave, top notice on quick tap).
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AnimatedCheck } from './AnimatedCheck';
import { useToast } from './Feedback';
import './HoldButton.css';

const TAP_MS = 350;
const HIT_PAD = 10;
const LINEAR = (t: number) => t;
const EASE_OUT = (t: number) => 1 - Math.pow(1 - t, 3);

export interface HoldToConfirmButtonProps {
  label: string;
  holdMessage?: string;
  holdingLabel?: string;
  durationMs?: number;
  loading?: boolean;
  disabled?: boolean;
  block?: boolean;
  size?: 'sm' | 'md';
  radius?: number;
  tone?: 'danger' | 'neutral';
  leading?: React.ReactNode;
  className?: string;
  onConfirm: () => void | Promise<void>;
}

export const HoldToConfirmButton: React.FC<HoldToConfirmButtonProps> = ({
  label,
  holdMessage,
  holdingLabel,
  durationMs = 5_000,
  loading = false,
  disabled = false,
  block = false,
  size = 'md',
  radius: radiusProp,
  tone = 'danger',
  leading,
  className = '',
  onConfirm,
}) => {
  const toast = useToast();
  const [phase, setPhase] = useState<'idle' | 'holding' | 'done'>('idle');
  const [input, setInput] = useState<'pointer' | 'key' | null>(null);
  const phaseRef = useRef<'idle' | 'holding' | 'done'>('idle');
  const inputRef = useRef<'pointer' | 'key' | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const gesture = useRef<{ pointerId: number | null; start: number; rect: DOMRect | null }>({
    pointerId: null,
    start: 0,
    rect: null,
  });
  const timers = useRef<{ complete: number; reset: number }>({ complete: 0, reset: 0 });
  const hintId = useId();
  const releaseTime = 220;
  const resetAfter = 750;
  const inactive = disabled || loading;

  const go = (next: 'idle' | 'holding' | 'done', kind: 'pointer' | 'key' | null = null) => {
    phaseRef.current = next;
    inputRef.current = kind;
    setPhase(next);
    setInput(kind);
  };

  const clearTimers = () => {
    window.clearTimeout(timers.current.complete);
    window.clearTimeout(timers.current.reset);
  };

  const motionState = useRef({ raf: 0, p: 0, from: 0, to: 0, start: 0 });
  const drive = (to: number, duration: number, ease: (t: number) => number) => {
    const m = motionState.current;
    cancelAnimationFrame(m.raf);
    m.from = m.p;
    m.to = to;
    m.start = performance.now();
    const step = (now: number) => {
      const t = duration > 0 ? Math.min(1, (now - m.start) / duration) : 1;
      m.p = m.from + (m.to - m.from) * ease(t);
      buttonRef.current?.style.setProperty('--hb-p', m.p.toFixed(4));
      if (t < 1) {
        m.raf = requestAnimationFrame(step);
        return;
      }
      m.raf = 0;
      if (m.to === 1) complete();
    };
    m.raf = requestAnimationFrame(step);
  };

  const complete = () => {
    if (phaseRef.current !== 'holding') return;
    if (performance.now() - gesture.current.start < durationMs - 50) return;
    clearTimers();
    go('done', inputRef.current);
    try {
      navigator.vibrate?.([16, 40, 20]);
    } catch {
      /* ignore */
    }
    void Promise.resolve(onConfirm());
    timers.current.reset = window.setTimeout(() => {
      go('idle');
      drive(0, releaseTime, EASE_OUT);
    }, resetAfter);
  };

  const begin = (kind: 'pointer' | 'key') => {
    if (inactive || phaseRef.current !== 'idle') return false;
    const button = buttonRef.current;
    if (!button) return false;
    if (kind === 'pointer') button.focus({ preventScroll: true });
    gesture.current.start = performance.now();
    gesture.current.rect = button.getBoundingClientRect();
    try {
      navigator.vibrate?.(8);
    } catch {
      /* ignore */
    }
    go('holding', kind);
    drive(1, durationMs, LINEAR);
    timers.current.complete = window.setTimeout(complete, durationMs + 100);
    return true;
  };

  const release = ({ drifted = false }: { drifted?: boolean } = {}) => {
    if (phaseRef.current !== 'holding') return;
    clearTimers();
    gesture.current.pointerId = null;
    const held = performance.now() - gesture.current.start;
    go('idle');
    drive(0, releaseTime, EASE_OUT);
    if (!drifted && held < TAP_MS) {
      toast(holdMessage || `Hold to ${label}`, 'info');
    }
  };
  const releaseRef = useRef(release);
  releaseRef.current = release;

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !e.isPrimary || gesture.current.pointerId !== null) return;
    if (!begin('pointer')) return;
    gesture.current.pointerId = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const endPointer = (e: React.PointerEvent<HTMLButtonElement>, options?: { drifted?: boolean }) => {
    if (e.pointerId !== gesture.current.pointerId) return;
    gesture.current.pointerId = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    release(options);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== gesture.current.pointerId) return;
    const r = gesture.current.rect;
    if (!r) return;
    const out =
      e.clientX < r.left - HIT_PAD ||
      e.clientX > r.right + HIT_PAD ||
      e.clientY < r.top - HIT_PAD ||
      e.clientY > r.bottom + HIT_PAD;
    if (out) endPointer(e, { drifted: true });
  };

  const handlePointerLeave = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType !== 'touch') endPointer(e, { drifted: true });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Escape') {
      release({ drifted: true });
      return;
    }
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) begin('key');
    }
  };

  const handleKeyUp = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (inputRef.current === 'key') release();
    }
  };

  useEffect(() => {
    if (inactive) releaseRef.current({ drifted: true });
  }, [inactive]);

  useLayoutEffect(() => {
    const button = buttonRef.current;
    if (!button) return undefined;
    const measure = () => {
      button.style.setProperty('--hb-w', `${button.offsetWidth}px`);
      button.style.setProperty('--hb-h', `${button.offsetHeight}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(button);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (phase !== 'holding') return undefined;
    const cancel = () => releaseRef.current({ drifted: true });
    const onVisibility = () => {
      if (document.hidden) cancel();
    };
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [phase]);

  useEffect(() => {
    const t = timers.current;
    const m = motionState.current;
    return () => {
      window.clearTimeout(t.complete);
      window.clearTimeout(t.reset);
      cancelAnimationFrame(m.raf);
    };
  }, []);

  const palette =
    tone === 'danger'
      ? {
          bg: 'rgba(244, 63, 94, 0.12)',
          border: 'rgba(244, 63, 94, 0.35)',
          fill: '#e11d48',
          text: '#fecdd3',
          fillText: '#ffffff',
        }
      : {
          bg: 'rgba(255, 255, 255, 0.06)',
          border: 'rgba(255, 255, 255, 0.15)',
          fill: 'rgba(255, 255, 255, 0.25)',
          text: '#f4f4f5',
          fillText: '#ffffff',
        };

  const idleContent = (
    <>
      <span className="hold-button__icon">
        {loading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : leading}
      </span>
      <span>{label}</span>
    </>
  );

  const doneContent = (
    <>
      <span className="hold-button__icon">
        <AnimatedCheck className="w-4 h-4" strokeWidth={2.6} />
      </span>
      <span>{holdingLabel || label}</span>
    </>
  );

  const labels = (
    <>
      <span className="hold-button__idle" aria-hidden={phase === 'done'}>
        {idleContent}
      </span>
      <span className="hold-button__done" aria-hidden={phase !== 'done'}>
        {doneContent}
      </span>
    </>
  );

  // Concentric sm button radius inside 16px Settings cards (max(16/2, 16-1-12) = 8px); md matches Sheet footer 14px.
  const radius = radiusProp ?? (size === 'sm' ? 8 : 14);

  return (
    <button
      ref={buttonRef}
      type="button"
      disabled={inactive}
      className={`hold-button hold-button--${size}${block ? ' hold-button--block' : ''}${className ? ` ${className}` : ''}`}
      data-phase={phase}
      data-input={input ?? undefined}
      data-direction="right"
      data-glow="true"
      aria-describedby={hintId}
      aria-live="polite"
      aria-busy={loading || undefined}
      style={
        {
          '--hb-radius': `${radius}px`,
          '--hb-bg': palette.bg,
          '--hb-border': palette.border,
          '--hb-fill': palette.fill,
          '--hb-text': palette.text,
          '--hb-fill-text': palette.fillText,
          '--hb-hold': `${durationMs}ms`,
          '--hb-cycles': durationMs / 1100,
          '--hb-release': `${releaseTime}ms`,
          '--hb-press': 0.97,
          '--hb-wave': '6px',
        } as React.CSSProperties
      }
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => endPointer(e)}
      onPointerCancel={(e) => endPointer(e, { drifted: true })}
      onLostPointerCapture={(e) => endPointer(e, { drifted: true })}
      onPointerLeave={handlePointerLeave}
      onBlur={() => release({ drifted: true })}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="hold-button__pulse" aria-hidden="true" />
      <span className="hold-button__label">{labels}</span>
      <span className="hold-button__clip" aria-hidden="true">
        <span className="hold-button__fill">
          <span className="hold-button__label hold-button__label--fill">{labels}</span>
        </span>
        <span className="hold-button__crest" aria-hidden="true">
          <span className="hold-button__label hold-button__label--fill">{labels}</span>
        </span>
      </span>
      <span id={hintId} className="hold-button__sr">
        Press and hold for {Math.round(durationMs / 100) / 10} seconds to confirm
      </span>
    </button>
  );
};
