import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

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
 * Supports smooth touch horizontal swiping and desktop hover arrows.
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
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    setActiveIndex(0);
    if (scrollerRef.current) {
      scrollerRef.current.scrollLeft = 0;
    }
  }, [resetKey, slideCount]);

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
    <div className={`aspect-[3/4] w-full ${roundedClass} overflow-hidden relative bg-zinc-900/60 group/carousel`}>
      <div
        ref={scrollerRef}
        onScroll={handleScroll}
        className={`flex h-full w-full no-scrollbar ${
          disabled ? 'overflow-hidden' : 'overflow-x-auto overflow-y-hidden snap-x snap-mandatory scroll-smooth'
        }`}
        style={{
          WebkitOverflowScrolling: 'touch',
          touchAction: disabled ? 'none' : 'pan-x pan-y',
        }}
      >
        {children}
      </div>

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
              className="hidden sm:flex opacity-0 group-hover/carousel:opacity-100 focus:opacity-100 absolute left-1.5 top-1/2 -translate-y-1/2 z-10 h-7 w-7 items-center justify-center rounded-full bg-black/75 border border-white/15 text-white transition-opacity hover:bg-black"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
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
              className="hidden sm:flex opacity-0 group-hover/carousel:opacity-100 focus:opacity-100 absolute right-1.5 top-1/2 -translate-y-1/2 z-10 h-7 w-7 items-center justify-center rounded-full bg-black/75 border border-white/15 text-white transition-opacity hover:bg-black"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          )}
        </>
      )}
    </div>
  );
};
