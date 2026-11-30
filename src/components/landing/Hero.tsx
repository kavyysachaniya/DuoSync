import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence, useReducedMotion, type Variants } from 'motion/react';
import { DuoOrb, Pillar } from './DuoOrb';

interface HeroProps {
  onGetStarted: () => void;
  onSignIn: () => void;
  onHaveCode: () => void;
}

const SLIDES: { pillar: Pillar; label: string; line: string }[] = [
  { pillar: 'health', label: 'Health', line: 'Health in sync.' },
  { pillar: 'fit', label: 'Fit', line: 'Fit in sync.' },
  { pillar: 'skin', label: 'Skin', line: 'Skin in sync.' },
];
const SLIDE_MS = 3000;

export const Hero: React.FC<HeroProps> = ({
  onGetStarted,
  onSignIn,
  onHaveCode,
}) => {
  const shouldReduceMotion = useReducedMotion();
  const [index, setIndex] = useState(0);
  const slide = SLIDES[index];

  // The headline, the orb emblem and the progress bar move together. Choosing a bar restarts the timer.
  useEffect(() => {
    if (shouldReduceMotion) return;
    const timer = setTimeout(() => setIndex((i) => (i + 1) % SLIDES.length), SLIDE_MS);
    return () => clearTimeout(timer);
  }, [index, shouldReduceMotion]);

  const containerVariants: Variants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren: shouldReduceMotion ? 0 : 0.08,
        delayChildren: 0.05,
      },
    },
  };

  const itemVariants: Variants = {
    hidden: { opacity: 0, y: shouldReduceMotion ? 0 : 12 },
    visible: {
      opacity: 1,
      y: 0,
      transition: {
        duration: 0.7,
        ease: [0.22, 1, 0.36, 1] as const,
      },
    },
  };

  return (
    <motion.section
      variants={containerVariants}
      initial="hidden"
      animate="visible"
      className="relative w-full max-w-[390px] mx-auto px-5 pt-[max(1rem,env(safe-area-inset-top,0px))] pb-6 [@media(max-height:720px)]:pb-2 flex flex-col min-h-[100dvh] sm:min-h-[92vh]"
    >
      {/* 1. Header: DuoSync wordmark + logo mark left, single "Sign in" link right */}
      <motion.header variants={itemVariants} className="w-full flex items-center justify-between pt-1">
        <div className="flex items-center gap-2 select-none">
          <div className="w-4 h-4 rounded-full border border-white/25 flex items-center justify-center">
            <span className="w-1.5 h-1.5 rounded-full bg-white" />
          </div>
          <span className="text-[17px] font-semibold tracking-[-0.025em] text-white">
            DuoSync
          </span>
        </div>

        <button
          type="button"
          onClick={onSignIn}
          className="text-[13px] text-white/60 hover:text-white transition-colors min-h-[44px] min-w-[44px] flex items-center justify-end px-1 cursor-pointer active:scale-95"
        >
          Sign in
        </button>
      </motion.header>

      <div className="flex-1 flex flex-col items-center justify-center gap-5 py-3 text-center [@media(max-height:720px)]:gap-2 [@media(max-height:720px)]:py-1">
        {/* 2. Positioning, rotating headline and subtext */}
        <div className="w-full space-y-3 [@media(max-height:720px)]:space-y-2">
          <motion.p
            variants={itemVariants}
            className="mx-auto inline-flex items-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.04] px-3.5 py-1.5 text-[10.5px] font-semibold uppercase tracking-[0.18em] text-white/80 backdrop-blur-md"
          >
            <span className="flex -space-x-0.5" aria-hidden>
              <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
              <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
            </span>
            Lifestyle app for duos
          </motion.p>

          <motion.div variants={itemVariants} className="relative h-[48px] sm:h-[54px] w-full flex items-center justify-center overflow-hidden">
            <AnimatePresence initial={false} mode="wait">
              <motion.h1
                key={slide.line}
                initial={
                  shouldReduceMotion
                    ? { opacity: 0 }
                    : { y: 26, opacity: 0, filter: 'blur(6px)' }
                }
                animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }}
                exit={
                  shouldReduceMotion
                    ? { opacity: 0 }
                    : { y: -26, opacity: 0, filter: 'blur(6px)' }
                }
                transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                className="bg-gradient-to-b from-white from-45% to-white/65 bg-clip-text text-[39px] sm:text-[43px] leading-tight tracking-[-0.04em] font-light text-transparent text-center whitespace-nowrap px-1"
              >
                {slide.line}
              </motion.h1>
            </AnimatePresence>
          </motion.div>

          <motion.p
            variants={itemVariants}
            className="text-[15px] leading-relaxed text-white/60 max-w-[290px] mx-auto font-normal"
          >
            Vitals, care routines, and shared wardrobe for two.
          </motion.p>
        </div>

        {/* 3. Visual centrepiece */}
        <DuoOrb pillar={slide.pillar} />

        {/* 4. Which part of life is showing; tap to jump */}
        <motion.div variants={itemVariants} className="flex items-center justify-center gap-2" role="group" aria-label="Highlights">
          {SLIDES.map((s, i) => {
            const on = i === index;
            return (
              <button
                key={s.pillar}
                type="button"
                onClick={() => setIndex(i)}
                aria-pressed={on}
                className={`flex min-h-[44px] w-[76px] flex-col items-center justify-center gap-2 text-[11px] font-medium tracking-wide transition-colors cursor-pointer ${on ? 'text-white' : 'text-white/40 hover:text-white/70'}`}
              >
                <span>{s.label}</span>
                <span className="h-[2px] w-full overflow-hidden rounded-full bg-white/10">
                  {on && (
                    <motion.span
                      key={`${s.pillar}-fill`}
                      className="block h-full w-full origin-left rounded-full bg-gradient-to-r from-rose-400 via-white to-sky-400"
                      initial={{ scaleX: shouldReduceMotion ? 1 : 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ duration: shouldReduceMotion ? 0 : SLIDE_MS / 1000, ease: 'linear' }}
                    />
                  )}
                </span>
              </button>
            );
          })}
        </motion.div>
      </div>

      {/* 5. Actions: Monochromatic Clean White Pill + Ghost Text */}
      <motion.div variants={itemVariants} className="w-full space-y-2">
        <motion.button
          type="button"
          onClick={onGetStarted}
          whileTap={shouldReduceMotion ? {} : { scale: 0.97 }}
          className="w-full h-[52px] min-h-[48px] rounded-full bg-white text-zinc-950 font-medium text-sm flex items-center justify-center transition-colors shadow-[0_8px_32px_rgba(255,255,255,0.16)] hover:bg-white/90 cursor-pointer"
        >
          Get started
        </motion.button>

        <motion.button
          type="button"
          onClick={onHaveCode}
          whileTap={shouldReduceMotion ? {} : { scale: 0.97 }}
          className="w-full h-10 min-h-[44px] text-[13px] text-white/50 hover:text-white/80 transition-colors flex items-center justify-center cursor-pointer"
        >
          I have a code
        </motion.button>
      </motion.div>
    </motion.section>
  );
};
