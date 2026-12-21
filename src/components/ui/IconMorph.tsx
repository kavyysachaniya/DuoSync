// Smooth crossfade, scale, and subtle blur settle for swapping icons (copy/check, bell, chevron, save, toggle).
import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useReduced } from '../../design/hooks';
import { duration, ease } from '../../design/motion';

interface IconMorphProps {
  /** Change this key whenever the icon state changes (e.g. 'copy' -> 'check', 'open' -> 'closed'). */
  iconKey: string | number | boolean;
  className?: string;
  children: React.ReactNode;
}

export const IconMorph: React.FC<IconMorphProps> = ({ iconKey, className = '', children }) => {
  const reduced = useReduced();

  return (
    <span className={`relative inline-flex items-center justify-center ${className}`}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={String(iconKey)}
          initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.72, filter: 'blur(2.5px)' }}
          animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1, filter: 'blur(0px)' }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.78, filter: 'blur(2px)' }}
          transition={{ duration: duration.instant, ease: ease.out }}
          className="inline-flex items-center justify-center"
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
};
