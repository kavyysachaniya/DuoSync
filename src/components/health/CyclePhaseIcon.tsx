import React from 'react';
import type { CyclePhase } from '../../../shared/cycle';

interface CyclePhaseIconProps {
  phase: CyclePhase | null;
  className?: string;
}

/**
 * Custom lightweight SVG icons tailored for each menstrual cycle phase
 * (no generic Sparkles fallback).
 */
export const CyclePhaseIcon: React.FC<CyclePhaseIconProps> = ({ phase, className = 'w-4 h-4' }) => {
  if (phase === 'period') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M12 3.2C12 3.2 6.5 9.8 6.5 14a5.5 5.5 0 0 0 11 0c0-4.2-5.5-10.8-5.5-10.8Z"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinejoin="round"
        />
        <path
          d="M9.6 14.5a2.4 2.4 0 0 0 2.4 2.3"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (phase === 'follicular') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M12 20v-7M12 13c0-3.8 2.8-6.6 6.8-6.8-.2 4-3 6.8-6.8 6.8ZM12 15c0-3-2.2-5.2-5.4-5.4.1 3.2 2.4 5.4 5.4 5.4Z"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (phase === 'ovulation') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <circle cx="12" cy="12" r="7.5" stroke="currentColor" strokeWidth="1.8" />
        <circle cx="12" cy="12" r="2.8" fill="currentColor" />
      </svg>
    );
  }

  if (phase === 'luteal') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M19.5 14.2A7.8 7.8 0 0 1 9.8 4.5a7.8 7.8 0 1 0 9.7 9.7Z"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="7.5" stroke="currentColor" strokeWidth="1.8" strokeDasharray="3 3" />
    </svg>
  );
};
