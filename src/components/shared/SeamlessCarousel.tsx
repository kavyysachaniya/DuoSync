import React, { useEffect, useRef, useState } from 'react';
import { animate, motion, useMotionValue } from 'motion/react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { rubberBandOffset, spring } from '../../design/motion';
import { useReduced } from '../../design/hooks';

interface SeamlessCarouselProps {
  slideCount: number;
  /** Resets scroll to slide 0 when the slide set changes. */
  resetKey?: string | number;
  /** Disables horizontal scrolling and hover arrows while drag-to-reorder mode is active. */
  disabled?: boolean;
  roundedClass?: string;
  onTap?: () => void;
  placeholder?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Shared seamless 3:4 horizontal snap carousel without indicator dots.
 * Supports smooth touch horizontal swiping with natural rubber-band boundary resistance & spring return,
 * plus desktop hover arrows.
 */
export const SeamlessCarousel: React.FC<SeamlessCarouselProps> = ({
  slideCount,
  resetKey,
  disabled = false,
  roundedClass = 'rounded-[16px]',
  onTap,
  placeholder,
  children,
}) => {
  const reduced = useReduced();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const pullX = useMotionValue(0);
  const touchStartX = useRef<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    setActiveIndex(0);
    pullX.set(0);
    if (scrollerRef.current) {
      scrollerRef.current.scrollLeft = 0;
    }
  }, [resetKey, slideCount, pullX]);

  const handleScroll = () => {
    const el = scrollerRef.current;
    if (!el || !el.clientWidth || slideCount <= 1) return;
    const next = Math.max(0, Math.min(slideCount - 1, Math.round(el.scrollLeft / el.clientWidth)));
    setActiveIndex((prev) => (prev === next ? prev : next));
  };

  const scrollToSlide = (idx: number) => {
    const el = scrollerRef.current;
    if (!el || !el.clientWidth) return;
    const clamped = Math.max(0, Math.min(slideCount - 1, idx));
    el.scrollTo({ left: clamped * el.clientWidth, behavior: 'smooth' });
    setActiveIndex(clamped);
  };

  const onTouchStart = (e: React.TouchEvent) => {
    if (disabled || reduced) return;
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };

  const onTouchMove = (e: React.TouchEvent) => {
    if (disabled || reduced || touchStartX.current == null) return;
    const el = scrollerRef.current;
    if (!el) return;
    const curX = e.touches[0]?.clientX;
    if (curX == null) return;
    const dx = curX - touchStartX.current;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const atStart = el.scrollLeft <= 1 && dx > 0;
    const atEnd = el.scrollLeft >= maxScroll - 1 && dx < 0;
    if (atStart || atEnd || slideCount <= 1) {
      pullX.set(rubberBandOffset(dx, 24));
    } else if (pullX.get() !== 0) {
      pullX.set(0);
    }
  };

  const onTouchEnd = () => {
    touchStartX.current = null;
    if (pullX.get() !== 0) {
      animate(pullX, 0, spring.swipe);
    }
  };

  if (slideCount === 0) {
    return (
      <div
        onClick={() => !disabled && onTap?.()}
        className={`aspect-[3/4] w-full ${roundedClass} overflow-hidden relative bg-zinc-900/60 ${
          disabled ? '' : onTap ? 'cursor-pointer' : ''
        }`}
      >
        {placeholder}
      </div>
    );
  }

  return (
    <div
      data-carousel="true"
      className={`aspect-[3/4] w-full ${roundedClass} overflow-hidden relative bg-zinc-900/60 group/carousel`}
    >
      <motion.div
        ref={scrollerRef}
        onScroll={handleScroll}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        style={{
          x: pullX,
          WebkitOverflowScrolling: 'touch',
          touchAction: disabled ? 'none' : 'pan-x pan-y',
        }}
        className={`flex h-full w-full no-scrollbar will-change-transform ${
          disabled ? 'overflow-hidden' : 'overflow-x-auto overflow-y-hidden snap-x snap-mandatory scroll-smooth'
        }`}
      >
        {children}
      </motion.div>

      {slideCount > 1 && !disabled && (
        <>
          {activeIndex > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                scrollToSlide(activeIndex - 1);
              }}
              aria-label="Previous photo"
              className="hidden sm:flex opacity-0 group-hover/carousel:opacity-100 focus:opacity-100 absolute left-1.5 top-1/2 -translate-y-1/2 z-10 h-8 w-8 items-center justify-center rounded-full bg-black/75 border border-white/15 text-white transition-all hover:bg-black active:scale-90 cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}
          {activeIndex < slideCount - 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                scrollToSlide(activeIndex + 1);
              }}
              aria-label="Next photo"
              className="hidden sm:flex opacity-0 group-hover/carousel:opacity-100 focus:opacity-100 absolute right-1.5 top-1/2 -translate-y-1/2 z-10 h-8 w-8 items-center justify-center rounded-full bg-black/75 border border-white/15 text-white transition-all hover:bg-black active:scale-90 cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </>
      )}
    </div>
  );
};
