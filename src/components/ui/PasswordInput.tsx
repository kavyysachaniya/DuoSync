// Password input with an ease-in-out morphing Eye button and staggered slow-pop character reveal.
import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Eye, EyeOff } from 'lucide-react';
import { inputClass } from './Field';
import { useReduced } from '../../design/hooks';

interface PasswordInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  leftIcon?: React.ReactNode;
  containerClassName?: string;
}

export const PasswordInput: React.FC<PasswordInputProps> = ({
  leftIcon,
  className = '',
  containerClassName = '',
  value = '',
  onChange,
  disabled,
  ...rest
}) => {
  const reduced = useReduced();
  const [visible, setVisible] = useState(false);
  const [revealWaveKey, setRevealWaveKey] = useState(0);
  const [poppingOverlay, setPoppingOverlay] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  const strValue = typeof value === 'string' ? value : String(value ?? '');

  const handleToggle = () => {
    if (disabled) return;
    const next = !visible;
    setVisible(next);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    if (next && !reduced && strValue.length > 0 && strValue.length <= 48) {
      setRevealWaveKey((k) => k + 1);
      setPoppingOverlay(true);
      const totalMs = Math.min(900, 320 + strValue.length * 24);
      timerRef.current = window.setTimeout(() => setPoppingOverlay(false), totalMs);
    } else {
      setPoppingOverlay(false);
    }
  };

  const padLeft = leftIcon ? 'pl-9' : 'px-4';
  const padRight = 'pr-12';

  return (
    <div className={`relative ${containerClassName}`}>
      {leftIcon && (
        <span className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none flex items-center justify-center">
          {leftIcon}
        </span>
      )}

      <input
        {...rest}
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(e) => {
          if (poppingOverlay) setPoppingOverlay(false);
          onChange?.(e);
        }}
        disabled={disabled}
        className={`${inputClass} ${padLeft} ${padRight} ${
          poppingOverlay ? '!text-transparent caret-white' : ''
        } transition-colors duration-200 ${className}`}
      />

      {/* Slowly popping character animation when Eye reveals the password */}
      {poppingOverlay && (
        <div
          key={revealWaveKey}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 left-0 right-12 flex items-center overflow-hidden ${padLeft} text-[16px] sm:text-[14px] tracking-normal text-zinc-100 whitespace-pre`}
        >
          {Array.from(strValue).map((ch, idx) => (
            <motion.span
              key={idx}
              initial={{ opacity: 0, scale: 0.65, y: 4, filter: 'blur(3px)' }}
              animate={{ opacity: 1, scale: [0.65, 1.12, 1], y: 0, filter: 'blur(0px)' }}
              transition={{
                duration: 0.28,
                delay: idx * 0.022,
                ease: 'easeInOut',
              }}
              className="inline-block origin-center"
            >
              {ch}
            </motion.span>
          ))}
        </div>
      )}

      <button
        type="button"
        disabled={disabled}
        onClick={handleToggle}
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 rounded-xl flex items-center justify-center text-zinc-400 hover:text-white transition-colors ease-in-out duration-200 cursor-pointer disabled:opacity-45"
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={visible ? 'hide' : 'show'}
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.72, filter: 'blur(2px)' }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1, filter: 'blur(0px)' }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.72, filter: 'blur(2px)' }}
            transition={{ duration: 0.22, ease: 'easeInOut' }}
            className="inline-flex items-center justify-center"
          >
            {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </motion.span>
        </AnimatePresence>
      </button>
    </div>
  );
};
