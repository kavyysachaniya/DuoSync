import React, { RefObject, useRef } from 'react';
import { motion, useReducedMotion, useScroll, useSpring, useTransform } from 'motion/react';

/**
 * A 0 → 1 value tied to the scroll position: it starts once the element is well inside the screen and finishes
 * while it is still fully readable. Scrolling back rewinds it. Nothing here runs on a timer.
 */
export function useScrollPlay(ref: RefObject<HTMLElement | null>) {
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 0.75', 'center 0.4'] });
  // A short spring only softens wheel steps and flicks; the position still decides everything.
  return useSpring(scrollYProgress, { stiffness: 140, damping: 28, mass: 0.2, restDelta: 0.001 });
}

/** Fades and lifts its content in as it is scrolled into view. */
export const ScrollReveal: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => {
  const ref = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'start 0.8'] });
  const opacity = useTransform(scrollYProgress, [0, 1], [0, 1]);
  const y = useTransform(scrollYProgress, [0, 1], [16, 0]);
  return (
    <div ref={ref} className="w-full">
      <motion.div style={still ? undefined : { opacity, y }} className={className}>
        {children}
      </motion.div>
    </div>
  );
};
