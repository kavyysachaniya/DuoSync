// Smooth spring-animated squircle checkbox matching DuoSync's concentric rounded styling.
import React from 'react';
import { motion } from 'motion/react';
import { useReduced } from '../../design/hooks';
import { spring } from '../../design/motion';
import { AnimatedCheck } from './AnimatedCheck';

export interface AnimatedCheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

export const AnimatedCheckbox: React.FC<AnimatedCheckboxProps> = ({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  className = '',
}) => {
  const reduced = useReduced();

  return (
    <span className={`relative inline-flex items-center justify-center shrink-0 ${className}`}>
      <input
        type="checkbox"
        aria-label={ariaLabel}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="sr-only peer"
      />
      <motion.span
        aria-hidden="true"
        animate={
          reduced
            ? {
                backgroundColor: checked ? 'var(--color-accent-500, #f4a0c1)' : 'rgba(255, 255, 255, 0.05)',
                borderColor: checked ? 'var(--color-accent-400, #f7b3ce)' : 'rgba(255, 255, 255, 0.22)',
              }
            : {
                scale: checked ? [1, 1.12, 1] : 1,
                backgroundColor: checked ? 'var(--color-accent-500, #f4a0c1)' : 'rgba(255, 255, 255, 0.05)',
                borderColor: checked ? 'var(--color-accent-400, #f7b3ce)' : 'rgba(255, 255, 255, 0.22)',
              }
        }
        whileTap={disabled || reduced ? undefined : { scale: 0.88 }}
        transition={spring.snappy}
        className={`w-[22px] h-[22px] rounded-[7px] border-[1.5px] flex items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] peer-focus-visible:ring-2 peer-focus-visible:ring-accent-400/60 peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-black ${
          disabled ? 'opacity-50' : 'cursor-pointer'
        }`}
      >
        <motion.span
          initial={false}
          animate={
            checked
              ? { scale: 1, opacity: 1 }
              : { scale: 0.5, opacity: 0 }
          }
          transition={{ duration: reduced ? 0.06 : 0.16 }}
          className="text-zinc-950 flex items-center justify-center"
        >
          <AnimatedCheck checked={checked} className="w-3.5 h-3.5" strokeWidth={3} />
        </motion.span>
      </motion.span>
    </span>
  );
};
