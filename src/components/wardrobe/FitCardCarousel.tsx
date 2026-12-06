import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Layers } from 'lucide-react';
import type { WardrobeItemDoc } from '../../types';

interface FitCardCarouselProps {
  fitName: string;
  coverUrl?: string;
  items: WardrobeItemDoc[];
  /** Disable horizontal swiping while drag-to-reorder mode is active. */
  disabled?: boolean;
  /** Render slightly larger category labels inside full-detail sheets. */
  detailed?: boolean;
  onTapSlide?: () => void;
  roundedClass?: string;
}

type Slide =
  | { key: string; kind: 'cover'; url: string }
  | { key: string; kind: 'collage'; pieces: WardrobeItemDoc[]; totalCount: number }
  | { key: string; kind: 'piece'; piece: WardrobeItemDoc };

/**
 * Horizontally scrollable 3:4 media strip for a saved Fit.
 * Starts with the full cover photo (when set) or a 2x2 collage of pieces,
 * then lets the user swipe horizontally through every individual piece.
 */
export const FitCardCarousel: React.FC<FitCardCarouselProps> = ({
  fitName,
  coverUrl,
  items,
  disabled = false,
  detailed = false,
  onTapSlide,
  roundedClass = 'rounded-[16px]',
}) => {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const slides = useMemo<Slide[]>(() => {
    const out: Slide[] = [];
    if (coverUrl) {
      out.push({ key: '__cover__', kind: 'cover', url: coverUrl });
    } else if (items.length > 1) {
      out.push({ key: '__collage__', kind: 'collage', pieces: items.slice(0, 4), totalCount: items.length });
    }
    for (const piece of items) {
      out.push({ key: piece.id, kind: 'piece', piece });
    }
    return out;
  }, [coverUrl, items]);

  const slideCount = slides.length;
  useEffect(() => {
    setActiveIndex(0);
    if (scrollerRef.current) {
      scrollerRef.current.scrollLeft = 0;
    }
  }, [coverUrl, items.length]);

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
        onClick={() => !disabled && onTapSlide?.()}
        className={`aspect-[3/4] w-full ${roundedClass} overflow-hidden relative bg-gradient-to-br from-accent-500/[0.06] via-[#0A0A0F] to-white/[0.02] flex items-center justify-center text-zinc-600 ${
          disabled ? '' : 'cursor-pointer'
        }`}
      >
        <Layers className="w-7 h-7" />
      </div>
    );
  }

  return (
    <div className={`aspect-[3/4] w-full ${roundedClass} overflow-hidden relative bg-zinc-900/60 group/fit`}>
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
        {slides.map((slide) => (
          <div
            key={slide.key}
            onClick={() => {
              if (!disabled) onTapSlide?.();
            }}
            className={`relative h-full w-full shrink-0 snap-center select-none ${disabled ? '' : 'cursor-pointer'}`}
          >
            {slide.kind === 'cover' ? (
              <>
                <img
                  src={slide.url}
                  alt={fitName}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
                {slideCount > 1 && (
                  <span className="pointer-events-none absolute top-2 left-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white/90 backdrop-blur-sm">
                    Look
                  </span>
                )}
              </>
            ) : slide.kind === 'collage' ? (
              <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-0.5 bg-zinc-950">
                {slide.pieces.map((piece, pIdx) => {
                  const extra = pIdx === 3 ? slide.totalCount - 4 : 0;
                  return (
                    <div key={piece.id} className="relative h-full w-full overflow-hidden bg-zinc-900">
                      {piece.thumbnailUrl || piece.imageUrl ? (
                        <img
                          src={piece.thumbnailUrl || piece.imageUrl}
                          alt={piece.name}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center p-1 text-center font-mono text-[9px] text-zinc-500">
                          <span>{piece.category.slice(0, 6)}</span>
                        </div>
                      )}
                      {extra > 0 && (
                        <span className="absolute inset-0 flex items-center justify-center bg-black/65 text-xs font-bold text-white">
                          +{extra}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <>
                {slide.piece.thumbnailUrl || slide.piece.imageUrl ? (
                  <img
                    src={slide.piece.thumbnailUrl || slide.piece.imageUrl}
                    alt={slide.piece.name}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-gradient-to-br from-white/[0.05] via-[#0A0A0F] to-white/[0.02] p-3 text-center">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                      {slide.piece.category}
                    </span>
                    <span className="line-clamp-2 text-xs font-medium text-zinc-300">
                      {slide.piece.name}
                    </span>
                  </div>
                )}
                <span
                  className={`pointer-events-none absolute left-2 max-w-[78%] truncate rounded-md bg-black/70 px-1.5 py-0.5 font-medium text-white/90 backdrop-blur-sm ${
                    detailed ? 'bottom-7 text-[11px]' : 'bottom-6 text-[9px]'
                  }`}
                >
                  {slide.piece.category}
                  {detailed ? ` · ${slide.piece.name}` : ''}
                </span>
              </>
            )}
          </div>
        ))}
      </div>

      {/* Desktop prev/next arrow buttons on hover */}
      {slideCount > 1 && !disabled && (
        <>
          {activeIndex > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                scrollToSlide(activeIndex - 1);
              }}
              aria-label="Previous look slide"
              className="hidden sm:flex opacity-0 group-hover/fit:opacity-100 focus:opacity-100 absolute left-1.5 top-1/2 -translate-y-1/2 z-10 h-7 w-7 items-center justify-center rounded-full bg-black/75 border border-white/15 text-white transition-opacity hover:bg-black"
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
              aria-label="Next look slide"
              className="hidden sm:flex opacity-0 group-hover/fit:opacity-100 focus:opacity-100 absolute right-1.5 top-1/2 -translate-y-1/2 z-10 h-7 w-7 items-center justify-center rounded-full bg-black/75 border border-white/15 text-white transition-opacity hover:bg-black"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          )}
        </>
      )}

      {/* Slide indicator dots */}
      {slideCount > 1 && !disabled && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-1.5 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1 rounded-full bg-black/60 px-2 py-1 backdrop-blur-sm"
        >
          {slides.map((s, idx) => (
            <button
              key={s.key}
              type="button"
              onClick={() => scrollToSlide(idx)}
              aria-label={`View slide ${idx + 1} of ${slideCount}`}
              className={`h-1.5 rounded-full transition-all ${
                idx === activeIndex ? 'w-3 bg-white' : 'w-1.5 bg-white/40 hover:bg-white/70'
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
};
