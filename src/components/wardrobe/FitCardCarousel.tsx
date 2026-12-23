import React, { useMemo } from 'react';
import { Layers } from 'lucide-react';
import type { WardrobeItemDoc } from '../../types';
import { SeamlessCarousel } from '../shared/SeamlessCarousel';

interface FitCardCarouselProps {
  fitName: string;
  coverUrl?: string;
  items: WardrobeItemDoc[];
  /** Always start with the 2x2 4-piece grid when >= 2 pieces exist (even if coverUrl is set). */
  preferPieceGrid?: boolean;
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
 * Starts with the full cover photo (or 2x2 piece collage when preferPieceGrid or no cover),
 * then lets the user swipe seamlessly across every individual piece.
 */
export const FitCardCarousel: React.FC<FitCardCarouselProps> = ({
  fitName,
  coverUrl,
  items,
  preferPieceGrid = false,
  disabled = false,
  detailed = false,
  onTapSlide,
  roundedClass = 'rounded-[var(--r-fit-media,13px)]',
}) => {
  const slides = useMemo<Slide[]>(() => {
    const out: Slide[] = [];
    if (preferPieceGrid && items.length > 1) {
      out.push({ key: '__collage__', kind: 'collage', pieces: items.slice(0, 4), totalCount: items.length });
    } else if (coverUrl) {
      out.push({ key: '__cover__', kind: 'cover', url: coverUrl });
    } else if (items.length > 1) {
      out.push({ key: '__collage__', kind: 'collage', pieces: items.slice(0, 4), totalCount: items.length });
    }
    for (const piece of items) {
      out.push({ key: piece.id, kind: 'piece', piece });
    }
    return out;
  }, [coverUrl, items, preferPieceGrid]);

  const slideCount = slides.length;
  const resetKey = `${coverUrl ?? ''}:${items.map((i) => i.id).join(',')}`;

  return (
    <SeamlessCarousel
      slideCount={slideCount}
      resetKey={resetKey}
      disabled={disabled}
      roundedClass={roundedClass}
      onTap={onTapSlide}
      placeholder={
        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-accent-500/[0.06] via-[#0A0A0F] to-white/[0.02] text-zinc-600">
          <Layers className="w-7 h-7" />
        </div>
      }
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
                <span className="pointer-events-none absolute top-2 left-2 rounded-[7px] bg-black/65 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white/90 backdrop-blur-sm">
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
                  detailed ? 'bottom-2.5 text-[11px]' : 'bottom-2 text-[9px]'
                }`}
              >
                {slide.piece.category}
                {detailed ? ` · ${slide.piece.name}` : ''}
              </span>
            </>
          )}
        </div>
      ))}
    </SeamlessCarousel>
  );
};
