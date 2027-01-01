import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Loader2 } from 'lucide-react';
import { spring } from '../../design/motion';
import { useReduced } from '../../design/hooks';
import { AnimatedCheck } from './AnimatedCheck';
import { IconMorph } from './IconMorph';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'sm' | 'icon';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-white text-zinc-950 hover:bg-zinc-200 font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.6),0_2px_10px_rgba(0,0,0,0.35)]',
  secondary: 'bg-white/[0.06] text-white border border-white/10 hover:bg-white/10 font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]',
  ghost: 'text-zinc-300 hover:text-white hover:bg-white/[0.06] font-medium',
  danger: 'bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25 font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]',
};

// Every size keeps a 44px minimum touch target (Fitts's Law) and concentric Sheet radius (28 - 14 - 1 = 13px).
const SIZES: Record<ButtonSize, string> = {
  md: 'min-h-[44px] px-5 text-sm rounded-[var(--r-btn-md,13px)]',
  sm: 'min-h-[44px] px-4 text-[13px] rounded-[var(--r-control,11px)]',
  icon: 'w-11 h-11 min-w-[44px] rounded-full',
};

export interface ButtonProps
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    'onDrag' | 'onDragStart' | 'onDragEnd' | 'onAnimationStart'
  > {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** Briefly pulses the button and morphs the icon to a drawn checkmark (Save / Copy / Complete / Send). */
  confirmed?: boolean;
  block?: boolean;
  leading?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    confirmed = false,
    block = false,
    leading,
    className = '',
    children,
    disabled,
    type = 'button',
    onPointerDown,
    style,
    ...rest
  },
  ref
) {
  const reduced = useReduced();
  const inactive = disabled || loading;
  const iconState = loading ? 'loading' : confirmed ? 'confirmed' : leading ? 'leading' : 'none';
  const [origin, setOrigin] = useState('50% 50%');

  const hasContent =
    children !== undefined &&
    children !== null &&
    children !== false &&
    (typeof children !== 'string' || children.trim().length > 0);
  const labelNode = hasContent ? children : size !== 'icon' && !leading ? 'Save' : children;

  return (
    <motion.button
      ref={ref}
      type={type}
      disabled={inactive}
      aria-busy={loading || undefined}
      onPointerDown={(e) => {
        if (!inactive && !reduced) {
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            const x = Math.round(((e.clientX - rect.left) / rect.width) * 100);
            const y = Math.round(((e.clientY - rect.top) / rect.height) * 100);
            setOrigin(`${Math.max(0, Math.min(100, x))}% ${Math.max(0, Math.min(100, y))}%`);
          }
        }
        onPointerDown?.(e);
      }}
      style={{ transformOrigin: origin, ...style }}
      animate={confirmed && !reduced ? { scaleX: [1, 1.045, 0.99, 1], scaleY: [1, 0.96, 1.02, 1] } : { scaleX: 1, scaleY: 1 }}
      whileTap={inactive || reduced ? undefined : { scaleX: 0.97, scaleY: 0.95 }}
      transition={confirmed ? spring.pulse : spring.squash}
      className={`inline-flex items-center justify-center gap-2 select-none whitespace-nowrap transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:opacity-45 disabled:cursor-not-allowed ${
        confirmed ? 'ring-2 ring-accent-400/50' : ''
      } ${SIZES[size]} ${VARIANTS[variant]} ${block ? 'w-full' : ''} ${className}`}
      {...rest}
    >
      {iconState !== 'none' && (
        <IconMorph iconKey={iconState}>
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden />
          ) : confirmed ? (
            <AnimatedCheck className="w-4 h-4" strokeWidth={2.6} />
          ) : (
            leading
          )}
        </IconMorph>
      )}
      {labelNode}
    </motion.button>
  );
});
