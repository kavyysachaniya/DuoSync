import React from 'react';
import { motion } from 'motion/react';
import { Loader2 } from 'lucide-react';
import { press, spring } from '../../design/motion';
import { useReduced } from '../../design/hooks';
import { AnimatedCheck } from './AnimatedCheck';
import { IconMorph } from './IconMorph';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'sm' | 'icon';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-white text-zinc-950 hover:bg-zinc-200 font-semibold',
  secondary: 'bg-white/[0.06] text-white border border-white/10 hover:bg-white/10 font-medium',
  ghost: 'text-zinc-300 hover:text-white hover:bg-white/[0.06] font-medium',
  danger: 'bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25 font-semibold',
};

// Every size keeps a 44px minimum touch target (Fitts's Law).
const SIZES: Record<ButtonSize, string> = {
  md: 'min-h-[44px] px-5 text-sm rounded-2xl',
  sm: 'min-h-[44px] px-4 text-[13px] rounded-xl',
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
    ...rest
  },
  ref
) {
  const reduced = useReduced();
  const inactive = disabled || loading;
  const iconState = loading ? 'loading' : confirmed ? 'confirmed' : leading ? 'leading' : 'none';

  return (
    <motion.button
      ref={ref}
      type={type}
      disabled={inactive}
      aria-busy={loading || undefined}
      animate={confirmed && !reduced ? { scale: [1, 1.04, 1] } : { scale: 1 }}
      whileTap={inactive || reduced ? undefined : press.whileTap}
      transition={confirmed ? spring.pulse : press.transition}
      className={`inline-flex items-center justify-center gap-2 select-none whitespace-nowrap transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:opacity-45 disabled:cursor-not-allowed ${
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
      {children}
    </motion.button>
  );
});
