import { useEffect, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { formatLocalDate } from '../types';

export function useMediaQuery(query: string): boolean {
  const get = () => (typeof window !== 'undefined' ? window.matchMedia(query).matches : false);
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, [query]);
  return matches;
}

export const useIsDesktop = () => useMediaQuery('(min-width: 640px)');

/** Today's date (YYYY-MM-DD) on this device, moving on at midnight and after the app has slept. */
export function useToday(): string {
  const [today, setToday] = useState(() => formatLocalDate(new Date()));
  useEffect(() => {
    const check = () => setToday(formatLocalDate(new Date()));
    const timer = window.setInterval(check, 30_000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, []);
  return today;
}

export function useReduced(): boolean {
  return Boolean(useReducedMotion());
}

// Counted, so stacked overlays can close in any order without leaving the page stuck.
let scrollLocks = 0;
let beforeLock = { overflow: '', pr: '' };

/** Locks page scroll while an overlay is open, without layout shift. */
export function useScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;
    const { body, documentElement: html } = document;
    if (scrollLocks++ === 0) {
      beforeLock = { overflow: body.style.overflow, pr: body.style.paddingRight };
      const scrollbar = window.innerWidth - html.clientWidth;
      body.style.overflow = 'hidden';
      if (scrollbar > 0) {
        const basePr = Number.parseFloat(beforeLock.pr || '0');
        body.style.paddingRight = `${Number.isFinite(basePr) && basePr > 0 ? basePr + scrollbar : scrollbar}px`;
      }
    }
    return () => {
      scrollLocks = Math.max(0, scrollLocks - 1);
      if (scrollLocks > 0) return;
      body.style.overflow = beforeLock.overflow;
      body.style.paddingRight = beforeLock.pr;
    };
  }, [locked]);
}
