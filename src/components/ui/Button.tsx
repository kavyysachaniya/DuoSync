import React from 'react';
import { motion } from 'motion/react';
import { Loader2 } from 'lucide-react';
import { press } from '../../design/motion';
import { useReduced } from '../../design/hooks';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'sm' | 'icon';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-white text-zinc-950 hover:bg-zinc-200 font-semibold',
  secondary: 'bg-white/[0.06] text-white border border-white/10 hover:bg-white/10 font-medium',
  ghost: 'text-zinc-300 hover:text-white hover:bg-white/[0.06] font-medium',
  danger: 'bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25 font-semibold',
};

// Every size keeps a 44px minimum touch target.
const SIZES: Record<ButtonSize, string> = {
  md: 'min-h-[44px] px-5 text-sm rounded-2xl',
  sm: 'min-h-[44px] px-4 text-[13px] rounded-xl',
  icon: 'w-11 h-11 min-w-[44px] rounded-full',
};

export interface ButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onDrag' | 'onDragStart' | 'onDragEnd' | 'onAnimationStart'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  block?: boolean;
  leading?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading = false, block = false, leading, className = '', children, disabled, type = 'button', ...rest },
  ref
) {
  const reduced = useReduced();
  const inactive = disabled || loading;
  return (
    <motion.button
      ref={ref}
      type={type}
      disabled={inactive}
      aria-busy={loading || undefined}
      whileTap={inactive || reduced ? undefined : press.whileTap}
      transition={press.transition}
      className={`inline-flex items-center justify-center gap-2 select-none whitespace-nowrap transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:opacity-45 disabled:cursor-not-allowed ${SIZES[size]} ${VARIANTS[variant]} ${block ? 'w-full' : ''} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : leading}
      {children}
    </motion.button>
  );
});
