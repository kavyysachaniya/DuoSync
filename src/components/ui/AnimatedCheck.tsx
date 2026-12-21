// Animated SVG stroke checkmark that smoothly draws itself when checked/confirmed.
import React from 'react';
import { motion } from 'motion/react';
import { useReduced } from '../../design/hooks';
import { ease } from '../../design/motion';

interface AnimatedCheckProps {
  checked?: boolean;
  className?: string;
  strokeWidth?: number;
}

export const AnimatedCheck: React.FC<AnimatedCheckProps> = ({
  checked = true,
  className = 'w-3.5 h-3.5',
  strokeWidth = 3,
}) => {
  const reduced = useReduced();

  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <motion.path
        d="M3.2 8.4L6.5 11.7L12.8 4.6"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={reduced ? false : { pathLength: checked ? 0 : 0, opacity: checked ? 0.4 : 0 }}
        animate={{ pathLength: checked ? 1 : 0, opacity: checked ? 1 : 0 }}
        transition={{ duration: reduced ? 0.1 : 0.22, ease: ease.out }}
      />
    </svg>
  );
};
