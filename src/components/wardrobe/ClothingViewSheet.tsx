// A partner's piece: everything about it, nothing to change.
import React, { useRef } from 'react';
import { resolveColourHex } from '../../../shared/colour';
import type { WardrobeColorOption, WardrobeItemDoc } from '../../types';
import { SeamlessCarousel } from '../shared/SeamlessCarousel';
import { CollaredShirtNavIcon } from '../SkinIcons';
import { Badge, Sheet } from '../ui';

export const ClothingViewSheet: React.FC<{
  item: WardrobeItemDoc | null;
  ownerName: string;
  savedColors?: WardrobeColorOption[];
  onClose: () => void;
}> = ({ item, ownerName, savedColors, onClose }) => {
  // Keep showing the last piece while the sheet animates away.
  const last = useRef<WardrobeItemDoc | null>(null);
  if (item) last.current = item;
  const piece = last.current;
  const primaryPhoto = piece?.thumbnailUrl || piece?.imageUrl || '';
  const gallery = piece?.imageUrls && piece.imageUrls.length > 0 ? piece.imageUrls : primaryPhoto ? [primaryPhoto] : [];
  const details = piece
    ? [
        ['Brand', piece.brand],
        ['Colour', piece.color],
        ['Size', piece.size],
        ['Occasion', piece.occasion],
        ['Season', piece.season],
      ].filter(([, value]) => value)
    : [];

  return (
    <Sheet open={Boolean(item)} onClose={onClose} eyebrow={piece?.category} title={piece?.name ?? ''}>
      {piece && (
        <>
          <div className="mx-auto w-full max-w-[240px]">
            <SeamlessCarousel
              slideCount={gallery.length}
              resetKey={`${piece.id}:${gallery.join('|')}`}
              roundedClass="rounded-2xl border border-white/10"
              placeholder={
                <div className="flex h-full w-full items-center justify-center bg-zinc-950 text-zinc-700">
                  <CollaredShirtNavIcon className="h-10 w-10" />
                </div>
              }
            >
              {gallery.map((src, idx) => (
                <div key={`${src}-${idx}`} className="h-full w-full shrink-0 snap-center select-none bg-zinc-950">
                  <img
                    src={src}
                    alt={idx === 0 ? piece.name : `${piece.name} (${idx + 1})`}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                </div>
              ))}
            </SeamlessCarousel>
          </div>
          <div className="flex justify-center gap-1.5">
            <Badge>{piece.shared ? 'Shared' : ownerName}</Badge>
          </div>
          <dl className="divide-y divide-white/[0.06] rounded-2xl border border-white/10 bg-white/[0.03] px-4">
            {details.map(([term, value]) => {
              const colourHex = term === 'Colour' ? resolveColourHex(value, savedColors) : null;
              return (
                <div key={term} className="flex min-h-[44px] items-center justify-between gap-4 py-2">
                  <dt className="text-[13px] text-zinc-400">{term}</dt>
                  <dd className="min-w-0 flex items-center justify-end gap-2 text-right text-sm text-zinc-200">
                    {colourHex && (
                      <span
                        className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/25"
                        style={{ backgroundColor: colourHex }}
                      />
                    )}
                    <span className="truncate">{value}</span>
                  </dd>
                </div>
              );
            })}
          </dl>
          {piece.notes && <p className="text-sm leading-relaxed text-zinc-400">{piece.notes}</p>}
        </>
      )}
    </Sheet>
  );
};
