// Editable password field using React Bits KeyReveal character & dot physics:
// sleek 4px secret dots when hidden, staggered blur+rise character reveal when visible,
// tilted accent icon, and a 5s countdown ring before auto-hiding.
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Eye, EyeOff } from 'lucide-react';
import { inputClass } from './Field';

function resolveDuoAccentHex(override?: string): string {
  if (override && !override.startsWith('var(')) return override;
  if (typeof document !== 'undefined') {
    const mode = document.documentElement.dataset.accent;
    if (mode === 'male') return '#8ab4f8';
    if (mode === 'female') return '#f4a0c1';
  }
  return '#d4d4d8';
}

interface PasswordInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  leftIcon?: React.ReactNode;
  containerClassName?: string;
  /** Maximum milliseconds to keep revealed characters visible before auto-hiding (KeyReveal default: 5000). */
  hideAfter?: number;
  /** Stagger delay in ms between characters, capped at 300ms total. */
  stagger?: number;
  accent?: string;
}

export const PasswordInput: React.FC<PasswordInputProps> = ({
  leftIcon,
  className = '',
  containerClassName = '',
  hideAfter = 5000,
  stagger = 16,
  accent,
  value = '',
  onChange,
  onScroll,
  disabled,
  ...rest
}) => {
  const reduce = useReducedMotion();
  const resolvedAccent = resolveDuoAccentHex(accent);
  const [visible, setVisible] = useState(false);
  const [animateReveal, setAnimateReveal] = useState(false);
  const [revealSerial, setRevealSerial] = useState(0);
  const [timerKey, setTimerKey] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const autoHideRef = useRef<number | null>(null);
  const srId = useId();

  const strValue = typeof value === 'string' ? value : String(value ?? '');
  const locked = Boolean(disabled);
  const chars = Array.from(strValue);

  const syncScroll = useCallback(() => {
    if (stripRef.current && inputRef.current) {
      stripRef.current.scrollLeft = inputRef.current.scrollLeft;
    }
  }, []);

  const clearAutoHide = useCallback(() => {
    if (autoHideRef.current !== null) {
      window.clearTimeout(autoHideRef.current);
      autoHideRef.current = null;
    }
  }, []);

  const hideNow = useCallback(
    (withDotTransition = true) => {
      clearAutoHide();
      setAnimateReveal(withDotTransition);
      setVisible(false);
    },
    [clearAutoHide]
  );

  useEffect(() => {
    const onBlurHide = () => hideNow(false);
    const onVisHide = () => {
      if (document.visibilityState === 'hidden') hideNow(false);
    };
    window.addEventListener('blur', onBlurHide);
    document.addEventListener('visibilitychange', onVisHide);
    return () => {
      clearAutoHide();
      window.removeEventListener('blur', onBlurHide);
      document.removeEventListener('visibilitychange', onVisHide);
    };
  }, [clearAutoHide, hideNow]);

  useEffect(() => {
    syncScroll();
  }, [strValue, visible, syncScroll]);

  // Auto-hide countdown timer (resets if user edits while visible)
  useEffect(() => {
    if (!visible) return;
    clearAutoHide();
    const duration = Math.max(300, hideAfter);
    autoHideRef.current = window.setTimeout(() => hideNow(true), duration);
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        hideNow(true);
      }
    };
    window.addEventListener('keydown', onEsc, true);
    return () => {
      clearAutoHide();
      window.removeEventListener('keydown', onEsc, true);
    };
  }, [visible, timerKey, hideAfter, clearAutoHide, hideNow]);

  const handleToggle = () => {
    if (locked) return;
    if (!visible) {
      setAnimateReveal(true);
      setRevealSerial((k) => k + 1);
      setTimerKey((k) => k + 1);
      setVisible(true);
    } else {
      hideNow(true);
    }
  };

  const padLeft = leftIcon ? 'pl-9' : 'px-4';
  const padRight = 'pr-12';
  const countdownSec = Math.max(0.3, hideAfter / 1000);
  const useKeyRevealCells = chars.length > 0 && chars.length <= 64;

  return (
    <div className={`relative ${containerClassName}`}>
      {leftIcon && (
        <motion.span
          aria-hidden="true"
          animate={
            reduce
              ? { opacity: visible ? 1 : 0.65 }
              : {
                  rotate: visible ? -12 : 0,
                  color: visible ? resolvedAccent : '#71717a',
                  opacity: visible ? 1 : 0.72,
                }
          }
          transition={{ duration: reduce ? 0 : 0.18 }}
          className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none flex items-center justify-center"
        >
          {leftIcon}
        </motion.span>
      )}

      <input
        {...rest}
        ref={inputRef}
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(e) => {
          if (visible) setTimerKey((k) => k + 1);
          setAnimateReveal(false);
          onChange?.(e);
        }}
        onScroll={(e) => {
          syncScroll();
          onScroll?.(e);
        }}
        disabled={disabled}
        aria-describedby={srId}
        style={
          useKeyRevealCells
            ? {
                fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
                letterSpacing: 0,
              }
            : undefined
        }
        className={`${inputClass} !bg-[#0a0a0f] focus:!bg-[#0e0e15] ${padLeft} ${padRight} ${
          useKeyRevealCells
            ? 'duo-pw-cell-input !text-transparent caret-white selection:bg-white/20 selection:text-transparent'
            : ''
        } text-[16px] sm:text-[14px] transition-colors duration-200 ${className}`}
      />

      {/* Persistent React Bits KeyReveal character / dot cell layer */}
      {useKeyRevealCells && (
        <div
          ref={stripRef}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 left-0 right-12 flex items-center overflow-x-hidden ${padLeft} text-[16px] sm:text-[14px] text-[#fafafa] select-none`}
          style={{
            fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
            letterSpacing: 0,
          }}
        >
          {chars.map((char, i) => {
            const delay = reduce || !animateReveal ? 0 : Math.min(0.3, (i * stagger) / 1000);
            return (
              <span
                key={i}
                className="inline-flex items-center justify-center shrink-0 h-5"
                style={{ width: '1ch' }}
              >
                {visible ? (
                  <motion.span
                    key={`d-${revealSerial}`}
                    className="block leading-5"
                    initial={
                      reduce || !animateReveal
                        ? false
                        : { opacity: 0, y: 7, filter: 'blur(3px)', color: resolvedAccent }
                    }
                    animate={{ opacity: 1, y: 0, filter: 'blur(0px)', color: '#fafafa' }}
                    transition={{
                      duration: reduce || !animateReveal ? 0 : 0.21,
                      delay,
                      ease: [0.18, 0.85, 0.25, 1],
                    }}
                  >
                    {char}
                  </motion.span>
                ) : (
                  <motion.span
                    key="dot"
                    className="block w-1 h-1 rounded-full bg-current opacity-[0.63]"
                    initial={reduce || !animateReveal ? false : { scale: 0.55 }}
                    animate={{ scale: 1 }}
                    transition={{ duration: reduce || !animateReveal ? 0 : 0.15, delay: delay * 0.45 }}
                  />
                )}
              </span>
            );
          })}
        </div>
      )}

      <span id={srId} className="sr-only">
        {visible ? 'Password revealed temporarily' : 'Password hidden'}
      </span>

      <button
        type="button"
        disabled={locked}
        onClick={handleToggle}
        aria-label={visible ? 'Hide password' : 'Reveal password'}
        aria-pressed={visible}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-[9px] bg-white/[0.06] hover:bg-white/[0.12] active:bg-white/[0.18] flex items-center justify-center text-zinc-300 hover:text-white transition-colors duration-150 cursor-pointer disabled:opacity-45 touch-action-none select-none"
      >
        <AnimatePresence initial={false}>
          {visible && !reduce && (
            <motion.svg
              key={`timer-${timerKey}`}
              aria-hidden="true"
              viewBox="0 0 36 36"
              className="pointer-events-none absolute inset-0 w-full h-full opacity-75"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              <motion.rect
                x="1"
                y="1"
                width="34"
                height="34"
                rx="9"
                fill="none"
                stroke={resolvedAccent}
                strokeWidth="1.5"
                initial={{ pathLength: 1 }}
                animate={{ pathLength: 0 }}
                transition={{ duration: countdownSec, ease: 'linear' }}
              />
            </motion.svg>
          )}
        </AnimatePresence>
        <motion.span
          key={String(visible)}
          initial={reduce ? false : { scale: 0.8 }}
          animate={{ scale: 1 }}
          transition={{ duration: reduce ? 0 : 0.16 }}
          className="inline-flex items-center justify-center"
        >
          {visible ? <EyeOff className="w-[17px] h-[17px]" strokeWidth={1.85} /> : <Eye className="w-[17px] h-[17px]" strokeWidth={1.85} />}
        </motion.span>
      </button>
    </div>
  );
};
