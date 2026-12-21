// DuoSync motion system: one set of durations, curves, springs and variants shared by every screen.
// Keeps frequent navigation snappy (150–260ms) and reserves expressive springs (260–340ms) for meaningful moments.
// Scrolling lists animate transform/opacity/clip-path only; subtle blur is reserved for static modal backdrops & brief icon morphs.
import type { Transition, Variants } from 'motion/react';

export const duration = {
  instant: 0.14,
  fast: 0.2,
  base: 0.28,
  slow: 0.42,
  modal: 0.34,
} as const;

/** Decelerating "settle" curve used for entrances; matches the feel of native view presentation. */
export const ease = {
  out: [0.22, 1, 0.36, 1] as [number, number, number, number],
  inOut: [0.65, 0, 0.35, 1] as [number, number, number, number],
  /** The iOS view-presentation curve: quick to start, long soft landing. Mirrors --ease-ios in index.css. */
  ios: [0.32, 0.72, 0, 1] as [number, number, number, number],
};

export const spring = {
  /** Sheets and large surfaces: fast crisp iOS glide with zero harsh bounce. */
  sheet: { type: 'spring', stiffness: 360, damping: 34, mass: 0.9 } as Transition,
  /** Full-screen modal open/close glide. */
  modal: { duration: duration.modal, ease: ease.ios } as Transition,
  /** Selection pills sliding between segments: fast, taut, minimal overshoot. */
  pill: { type: 'spring', stiffness: 460, damping: 34, mass: 0.7 } as Transition,
  /** Small controls (press, switch thumbs, menus). */
  snappy: { type: 'spring', stiffness: 480, damping: 32, mass: 0.65 } as Transition,
  /** Micro icon morphs, toggles, checkboxes. */
  micro: { type: 'spring', stiffness: 520, damping: 32, mass: 0.7 } as Transition,
  /** Silky Tinder-style row drag snap-back, rubber-band return & list reorder. */
  swipe: { type: 'spring', stiffness: 420, damping: 34, mass: 0.85 } as Transition,
  /** Shared-element card -> detail expansion. */
  expand: { type: 'spring', stiffness: 360, damping: 32, mass: 0.9 } as Transition,
  /** Brief satisfying confirmation pulse (Save / Copy / Complete / Send). */
  pulse: { type: 'spring', stiffness: 460, damping: 18 } as Transition,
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
  hidden: reduced ? { opacity: 0 } : isDesktop ? { opacity: 0, scale: 0.96, y: 10 } : { y: '100%' },
  show: reduced
    ? { opacity: 1, transition: tween.fast }
    : isDesktop
      ? { opacity: 1, scale: 1, y: 0, transition: spring.expand }
      : { y: 0, transition: spring.sheet },
  exit: reduced
    ? { opacity: 0, transition: tween.fast }
    : isDesktop
      ? { opacity: 0, scale: 0.98, y: 4, transition: tween.fast }
      : { y: '100%', transition: { duration: 0.24, ease: ease.ios } },
});

export const list = {
  container: { hidden: {}, show: { transition: { staggerChildren: 0.025 } } } as Variants,
  item: {
    hidden: (reduced: boolean) => ({ opacity: 0, y: reduced ? 0 : 6 }),
    show: { opacity: 1, y: 0, transition: tween.base },
  } as Variants,
};

/** Switching screens: smooth crossfade + gentle rise so transitions stay brisk and fluid. */
export const screen: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: duration.base, ease: ease.ios } },
  exit: { opacity: 0, y: -5, transition: { duration: duration.fast, ease: ease.ios } },
};

/** Subtle mask-wipe reveal for hero images, collage covers, and headings. */
export const maskedReveal: Variants = {
  hidden: (reduced: boolean) =>
    reduced
      ? { opacity: 0 }
      : { opacity: 0, y: 8, clipPath: 'inset(6% 0% 0% 0% round 16px)' },
  show: {
    opacity: 1,
    y: 0,
    clipPath: 'inset(0% 0% 0% 0% round 16px)',
    transition: { duration: 0.34, ease: ease.out },
  },
};

/** Press feedback shared by every tappable surface. */
export const press = {
  whileTap: { scale: 0.97 },
  transition: spring.snappy,
};

/** Damped rubber-band pull resistance used when over-dragging carousels or swipe rows beyond bounds. */
export function rubberBandOffset(delta: number, maxPull = 28): number {
  if (!delta) return 0;
  return Math.sign(delta) * Math.min(maxPull, Math.pow(Math.abs(delta), 0.72));
}
