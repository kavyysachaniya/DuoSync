// Subtle clip-path mask-wipe reveal for hero images, collage covers, headings, and empty states.
import React from 'react';
import { motion } from 'motion/react';
import { useReduced } from '../../design/hooks';
import { ease } from '../../design/motion';

interface MaskedRevealProps {
  className?: string;
  delay?: number;
  rounded?: string;
  children: React.ReactNode;
}

export const MaskedReveal: React.FC<MaskedRevealProps> = ({
  className = '',
  delay = 0,
  rounded = '16px',
  children,
}) => {
  const reduced = useReduced();

  return (
    <motion.div
      initial={
        reduced
          ? { opacity: 0 }
          : { opacity: 0, y: 8, clipPath: `inset(6% 0% 0% 0% round ${rounded})` }
      }
      whileInView={
        reduced
          ? { opacity: 1 }
          : { opacity: 1, y: 0, clipPath: `inset(0% 0% 0% 0% round ${rounded})` }
      }
      viewport={{ once: true, amount: 'some' }}
      transition={{ duration: reduced ? 0.16 : 0.34, delay, ease: ease.out }}
      className={className}
    >
      {children}
    </motion.div>
  );
};
