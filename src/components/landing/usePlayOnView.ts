import { RefObject, useEffect, useState } from 'react';
import { animate, useInView, useMotionValue } from 'motion/react';
import { ease } from '../../design/motion';

/**
 * A 0 → 1 value that plays once the element is properly in view, so the reader sees the whole animation.
 * It rewinds after the element has left the screen, ready for the next visit.
 */
export function usePlayOnView(ref: RefObject<Element | null>, seconds: number) {
  const progress = useMotionValue(0);
  const watching = useInView(ref, { amount: 0.6 });
  const onScreen = useInView(ref);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (watching) setPlaying(true);
  }, [watching]);
  useEffect(() => {
    if (!onScreen) setPlaying(false);
  }, [onScreen]);

  useEffect(() => {
    if (!playing) {
      progress.set(0);
      return;
    }
    const controls = animate(progress, 1, { duration: seconds, delay: 0.2, ease: ease.inOut });
    return () => controls.stop();
  }, [playing, seconds, progress]);

  return progress;
}
