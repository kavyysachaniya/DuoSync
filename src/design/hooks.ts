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

/** Locks page scroll while an overlay is open, without layout shift. */
export function useScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;
    const { body, documentElement: html } = document;
    const prev = { overflow: body.style.overflow, pr: body.style.paddingRight };
    const scrollbar = window.innerWidth - html.clientWidth;
    body.style.overflow = 'hidden';
    if (scrollbar > 0) body.style.paddingRight = `${scrollbar}px`;
    return () => {
      body.style.overflow = prev.overflow;
      body.style.paddingRight = prev.pr;
    };
  }, [locked]);
}
