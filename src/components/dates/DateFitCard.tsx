// Reusable Date Fit showcase card using the exact FitCardCarousel + visible piece thumbnails/chips.
import React from 'react';
import { Layers } from 'lucide-react';
import type { DatePlannedOutfitDoc, WardrobeItemDoc } from '../../types';
import { FitCardCarousel } from '../wardrobe/FitCardCarousel';

/** Build displayable WardrobeItemDoc array from either synced workspace data or bundle pieces snapshot. */
export function resolveDateFitPieces(
  planned: DatePlannedOutfitDoc,
  outfitsById: ReadonlyMap<string, { itemIds: string[]; coverUrl?: string }>,
  itemsById: ReadonlyMap<string, WardrobeItemDoc>
): { coverUrl?: string; items: WardrobeItemDoc[] } {
  const fullOutfit = outfitsById.get(planned.outfitId);
  if (fullOutfit) {
    const resolved = fullOutfit.itemIds
      .map((id) => itemsById.get(id))
      .filter((x): x is WardrobeItemDoc => Boolean(x));
    if (resolved.length > 0 || (planned.pieces ?? []).length === 0) {
      return { coverUrl: fullOutfit.coverUrl || planned.coverUrl || undefined, items: resolved };
    }
  }

  const synthetic: WardrobeItemDoc[] = (planned.pieces ?? []).map((p) => ({
    id: p.id,
    ownerUserId: planned.userId,
    workspaceId: '',
    profileSlot: 'shared',
    shared: true,
    name: p.name,
    category: p.category,
    brand: '',
    color: '',
    size: '',
    occasion: planned.occasion || 'Casual',
    season: '',
    notes: '',
    imageMediaId: null,
    imageUrl: p.imageUrl || undefined,
    thumbnailUrl: p.imageUrl || undefined,
    createdAt: '',
    updatedAt: '',
  }));

  return {
    coverUrl: planned.coverUrl || undefined,
    items: synthetic,
  };
}

interface DateFitCardProps {
  fitName: string;
  occasion?: string;
  coverUrl?: string;
  items: WardrobeItemDoc[];
  ownerLabel?: string;
  selected?: boolean;
  disabled?: boolean;
  compactPieces?: boolean;
  headerAction?: React.ReactNode;
  onTapFit?: () => void;
  onTapPiece?: (piece: WardrobeItemDoc) => void;
  footerAction?: React.ReactNode;
}

export const DateFitCard: React.FC<DateFitCardProps> = ({
  fitName,
  occasion,
  coverUrl,
  items,
  ownerLabel,
  selected = false,
  disabled = false,
  compactPieces = false,
  headerAction,
  onTapFit,
  onTapPiece,
  footerAction,
}) => {
  return (
    <div
      className={`rounded-[22px] bg-[#0A0A0F] border overflow-hidden flex flex-col justify-between transition-colors shadow-lg ${
        selected
          ? 'border-accent-400 ring-1 ring-accent-400/50'
          : 'border-white/[0.08] hover:border-white/[0.18]'
      }`}
    >
      {/* Top: Exact Fits Section 3:4 Carousel (2x2 collage + swipeable individual pieces) */}
      <div className="w-full p-2 pb-0 relative">
        <FitCardCarousel
          fitName={fitName}
          coverUrl={coverUrl}
          items={items}
          disabled={disabled}
          onTapSlide={onTapFit}
        />
        {headerAction && <div className="absolute top-3.5 right-3.5 z-10">{headerAction}</div>}
      </div>

      {/* Bottom: Summary + Every Piece Visible at a Glance */}
      <div className="p-2.5 sm:p-3 pt-2 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            {ownerLabel && (
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-accent-400 truncate">
                {ownerLabel}
              </span>
            )}
            <p className="text-xs font-bold font-display text-white truncate">{fitName}</p>
            <p className="text-[10px] text-zinc-400 truncate">
              {occasion || 'Casual'} · {items.length} {items.length === 1 ? 'piece' : 'pieces'}
            </p>
          </div>
        </div>

        {/* All Pieces Grid / Strip */}
        {items.length > 0 && (
          compactPieces ? (
            <div className="grid grid-cols-4 gap-1">
              {items.map((piece) => {
                const thumb = piece.thumbnailUrl || piece.imageUrl;
                const content = thumb ? (
                  <img src={thumb} alt={piece.name} className="w-full h-full object-cover" />
                ) : (
                  <Layers className="w-3 h-3 text-zinc-600" />
                );
                return onTapPiece ? (
                  <button
                    key={piece.id}
                    type="button"
                    onClick={() => onTapPiece(piece)}
                    title={`${piece.name} (${piece.category})`}
                    className="relative aspect-square rounded-lg overflow-hidden bg-zinc-950 border border-white/10 hover:border-white/30 flex items-center justify-center cursor-pointer transition-colors"
                  >
                    {content}
                  </button>
                ) : (
                  <div
                    key={piece.id}
                    title={`${piece.name} (${piece.category})`}
                    className="relative aspect-square rounded-lg overflow-hidden bg-zinc-950 border border-white/10 flex items-center justify-center"
                  >
                    {content}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              {items.map((piece) => {
                const thumb = piece.thumbnailUrl || piece.imageUrl;
                const inner = (
                  <>
                    <span className="w-6 h-6 rounded-md overflow-hidden bg-zinc-950 border border-white/10 shrink-0 flex items-center justify-center">
                      {thumb ? (
                        <img src={thumb} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <Layers className="w-3 h-3 text-zinc-600" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1 text-left">
                      <span className="block text-[11px] font-medium text-zinc-200 truncate">{piece.name}</span>
                      <span className="block text-[9px] text-zinc-500 truncate">{piece.category}</span>
                    </span>
                  </>
                );
                return onTapPiece ? (
                  <button
                    key={piece.id}
                    type="button"
                    onClick={() => onTapPiece(piece)}
                    className="flex items-center gap-2 rounded-xl bg-black/70 hover:bg-white/[0.06] border border-white/[0.07] px-2 py-1.5 transition-colors cursor-pointer min-w-0"
                  >
                    {inner}
                  </button>
                ) : (
                  <div
                    key={piece.id}
                    className="flex items-center gap-2 rounded-xl bg-black/70 border border-white/[0.07] px-2 py-1.5 min-w-0"
                  >
                    {inner}
                  </div>
                );
              })}
            </div>
          )
        )}

        {footerAction && <div className="pt-0.5">{footerAction}</div>}
      </div>
    </div>
  );
};
