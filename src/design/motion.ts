// DuoSync motion system: one set of durations, curves, springs and variants shared by every screen.
// Everything animates transform/opacity only (no layout, no blur) so scrolling stays smooth on low-end phones.
import type { Transition, Variants } from 'motion/react';

export const duration = {
  instant: 0.16,
  fast: 0.24,
  base: 0.36,
  slow: 0.56,
  modal: 0.66,
} as const;

/** Decelerating "settle" curve used for entrances; matches the feel of native view presentation. */
export const ease = {
  out: [0.22, 1, 0.36, 1] as [number, number, number, number],
  inOut: [0.65, 0, 0.35, 1] as [number, number, number, number],
  /** The iOS view-presentation curve: quick to start, long soft landing. Mirrors --ease-ios in index.css. */
  ios: [0.32, 0.72, 0, 1] as [number, number, number, number],
};

export const spring = {
  /** Sheets and large surfaces. Smooth, unhurried settle with zero harsh bounce. */
  sheet: { type: 'spring', duration: 0.64, bounce: 0 } as Transition,
  /** Full-screen modal open/close glide. */
  modal: { duration: duration.modal, ease: ease.ios } as Transition,
  /** Selection pills sliding between segments, with a soft iOS glide. */
  pill: { type: 'spring', duration: 0.54, bounce: 0.12 } as Transition,
  /** Small controls (press, switch thumbs, menus). */
  snappy: { type: 'spring', duration: 0.42, bounce: 0.08 } as Transition,
};

export const tween = {
  fast: { duration: duration.fast, ease: ease.ios } as Transition,
  base: { duration: duration.base, ease: ease.ios } as Transition,
  slow: { duration: duration.slow, ease: ease.ios } as Transition,
};

/** Variants take `reduced` as custom so reduced-motion users get opacity-only changes. */
export const fadeUp: Variants = {
  hidden: (reduced: boolean) => ({ opacity: 0, y: reduced ? 0 : 8 }),
  show: { opacity: 1, y: 0, transition: tween.base },
  exit: (reduced: boolean) => ({ opacity: 0, y: reduced ? 0 : -4, transition: tween.fast }),
};

export const fade: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: tween.base },
  exit: { opacity: 0, transition: tween.fast },
};

export const backdrop: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: duration.base, ease: 'linear' } },
  exit: { opacity: 0, transition: { duration: duration.fast, ease: 'linear' } },
};

/** Bottom sheet on phones, centred dialog on larger screens. */
export const sheetVariants = (isDesktop: boolean, reduced: boolean): Variants => ({
  hidden: reduced ? { opacity: 0 } : isDesktop ? { opacity: 0, scale: 0.97, y: 8 } : { y: '100%' },
  show: reduced
    ? { opacity: 1, transition: tween.fast }
    : isDesktop
    ? { opacity: 1, scale: 1, y: 0, transition: tween.base }
    : { y: 0, transition: spring.sheet },
  exit: reduced
    ? { opacity: 0, transition: tween.fast }
    : isDesktop
    ? { opacity: 0, scale: 0.98, transition: tween.fast }
    : { y: '100%', transition: { duration: duration.base, ease: ease.ios } },
});

export const list = {
  container: { hidden: {}, show: { transition: { staggerChildren: 0.035 } } } as Variants,
  item: {
    hidden: (reduced: boolean) => ({ opacity: 0, y: reduced ? 0 : 6 }),
    show: { opacity: 1, y: 0, transition: tween.base },
  } as Variants,
};

/** Switching screens: smooth crossfade + gentle rise so transitions never feel abrupt. */
export const screen: Variants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { duration: duration.slow, ease: ease.ios } },
  exit: { opacity: 0, y: -6, transition: { duration: duration.fast, ease: ease.ios } },
};

/** Press feedback shared by every tappable surface. */
export const press = {
  whileTap: { scale: 0.97 },
  transition: spring.snappy,
};
