import { useEffect, useState } from 'react';
import { useReducedMotion } from 'motion/react';

export function useMediaQuery(query: string): boolean {
  const get = () => (typeof window !== 'undefined' ? window.matchMedia(query).matches : false);
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

export const useIsDesktop = () => useMediaQuery('(min-width: 640px)');
export const useIsTablet = () => useMediaQuery('(min-width: 768px)');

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
      if (scrollbar > 0) body.style.paddingRight = `${scrollbar}px`;
    }
    return () => {
      if (--scrollLocks > 0) return;
      body.style.overflow = beforeLock.overflow;
      body.style.paddingRight = beforeLock.pr;
    };
  }, [locked]);
}
