// Password input featuring React Bits KeyReveal staggered character blur/rise animation,
// dot contraction on hide, tilt accent key/lock icon, and 5s countdown auto-hide timer.
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Eye, EyeOff } from 'lucide-react';
import { inputClass } from './Field';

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
  accent = 'var(--color-accent-400, #f7b3ce)',
  value = '',
  onChange,
  disabled,
  ...rest
}) => {
  const reduce = useReducedMotion();
  const [visible, setVisible] = useState(false);
  const [waveMode, setWaveMode] = useState<'reveal' | 'hide' | null>(null);
  const [waveSerial, setWaveSerial] = useState(0);
  const [timerKey, setTimerKey] = useState(0);
  const waveTimerRef = useRef<number | null>(null);
  const autoHideRef = useRef<number | null>(null);
  const srId = useId();

  const strValue = typeof value === 'string' ? value : String(value ?? '');
  const locked = Boolean(disabled);

  const clearWaveTimer = useCallback(() => {
    if (waveTimerRef.current !== null) {
      window.clearTimeout(waveTimerRef.current);
      waveTimerRef.current = null;
    }
  }, []);

  const clearAutoHide = useCallback(() => {
    if (autoHideRef.current !== null) {
      window.clearTimeout(autoHideRef.current);
      autoHideRef.current = null;
    }
  }, []);

  const hideNow = useCallback(
    (animateDots = true) => {
      clearAutoHide();
      clearWaveTimer();
      setVisible((wasVisible) => {
        if (wasVisible && animateDots && !reduce && strValue.length > 0 && strValue.length <= 48) {
          setWaveSerial((k) => k + 1);
          setWaveMode('hide');
          const ms = Math.min(300, strValue.length * stagger * 0.45) + 180;
          waveTimerRef.current = window.setTimeout(() => setWaveMode(null), ms);
        } else {
          setWaveMode(null);
        }
        return false;
      });
    },
    [clearAutoHide, clearWaveTimer, reduce, stagger, strValue.length]
  );

  useEffect(() => {
    const onHide = () => hideNow(false);
    const onVis = () => {
      if (document.visibilityState === 'hidden') hideNow(false);
    };
    window.addEventListener('blur', onHide);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearAutoHide();
      clearWaveTimer();
      window.removeEventListener('blur', onHide);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [clearAutoHide, clearWaveTimer, hideNow]);

  // Countdown auto-hide timer (restarts if user edits while revealed)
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
      setVisible(true);
      setTimerKey((k) => k + 1);
      clearWaveTimer();
      if (!reduce && strValue.length > 0 && strValue.length <= 48) {
        setWaveSerial((k) => k + 1);
        setWaveMode('reveal');
        const ms = Math.min(300, strValue.length * stagger) + 230;
        waveTimerRef.current = window.setTimeout(() => setWaveMode(null), ms);
      } else {
        setWaveMode(null);
      }
    } else {
      hideNow(true);
    }
  };

  const padLeft = leftIcon ? 'pl-9' : 'px-4';
  const padRight = 'pr-12';
  const chars = Array.from(strValue);
  const showOverlay = waveMode !== null && chars.length > 0;
  const countdownSec = Math.max(0.3, hideAfter / 1000);

  return (
    <div className={`relative ${containerClassName}`}>
      {leftIcon && (
        <motion.span
          aria-hidden="true"
          animate={
            reduce
              ? { opacity: visible ? 1 : 0.72 }
              : {
                  rotate: visible ? -12 : 0,
                  color: visible ? accent : '#71717a',
                  opacity: visible ? 1 : 0.78,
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
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(e) => {
          clearWaveTimer();
          if (waveMode) setWaveMode(null);
          if (visible) setTimerKey((k) => k + 1);
          onChange?.(e);
        }}
        disabled={disabled}
        aria-describedby={srId}
        className={`${inputClass} ${padLeft} ${padRight} ${
          strValue ? 'font-mono tracking-normal' : ''
        } ${showOverlay ? '!text-transparent caret-white' : ''} transition-colors duration-200 ${className}`}
      />

      {/* KeyReveal staggered character wave (reveal) & dot contraction (hide) */}
      {showOverlay && (
        <div
          key={`${waveMode}-${waveSerial}`}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 left-0 right-12 flex items-center overflow-hidden ${padLeft} text-[16px] sm:text-[14px] font-mono tracking-normal text-[#fafafa] whitespace-pre`}
        >
          {chars.map((char, i) => {
            const delay = reduce ? 0 : Math.min(0.3, (i * stagger) / 1000);
            return waveMode === 'reveal' ? (
              <motion.span
                key={`r-${i}`}
                initial={reduce ? false : { opacity: 0, y: 7, filter: 'blur(3px)', color: accent }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)', color: '#fafafa' }}
                transition={{
                  duration: reduce ? 0 : 0.21,
                  delay,
                  ease: [0.18, 0.85, 0.25, 1],
                }}
                className="inline-block"
              >
                {char}
              </motion.span>
            ) : (
              <motion.span
                key={`h-${i}`}
                className="inline-flex items-center justify-center w-[1ch] h-5"
                initial={reduce ? false : { scale: 0.55 }}
                animate={{ scale: 1 }}
                transition={{ duration: reduce ? 0 : 0.15, delay: delay * 0.45 }}
              >
                <span className="block w-1 h-1 rounded-full bg-current opacity-65" />
              </motion.span>
            );
          })}
        </div>
      )}

      <span id={srId} className="sr-only">
        {visible ? 'Password visible briefly' : 'Password hidden'}
      </span>

      <button
        type="button"
        disabled={locked}
        onClick={handleToggle}
        aria-label={visible ? 'Hide password' : 'Reveal password'}
        aria-pressed={visible}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-[10px] bg-white/[0.06] hover:bg-white/[0.12] active:bg-white/[0.18] flex items-center justify-center text-zinc-300 hover:text-white transition-colors duration-150 cursor-pointer disabled:opacity-45 select-none"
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
                stroke={accent}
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
