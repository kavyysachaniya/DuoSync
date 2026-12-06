import React, { useEffect, useRef, useState } from 'react';
import { Edit3, Send, Trash2 } from 'lucide-react';
import { resolveColourHex } from '../../../shared/colour';
import type { OutfitDoc, WardrobeColorOption, WardrobeItemDoc } from '../../types';
import { CollaredShirtNavIcon } from '../SkinIcons';
import { Badge, Button, Sheet } from '../ui';
import { FitCardCarousel } from './FitCardCarousel';
import { getOccasionBadgeClass } from './colours';

interface FitDetailSheetProps {
  outfit: OutfitDoc | null;
  items: WardrobeItemDoc[];
  ownerName: string;
  readOnly: boolean;
  savedColors?: WardrobeColorOption[];
  canSuggest: boolean;
  onClose: () => void;
  onSuggest?: (outfitId: string) => void;
  onEdit?: (outfitId: string) => void;
  onDelete?: (outfitId: string) => Promise<void>;
  onSelectPiece?: (pieceId: string) => void;
}

/** Detail bottom sheet opened when tapping a compact Fit card in the 2-column grid. */
export const FitDetailSheet: React.FC<FitDetailSheetProps> = ({
  outfit,
  items,
  ownerName,
  readOnly,
  savedColors,
  canSuggest,
  onClose,
  onSuggest,
  onEdit,
  onDelete,
  onSelectPiece,
}) => {
  // Keep last outfit visible while closing animation plays out.
  const lastRef = useRef<OutfitDoc | null>(null);
  if (outfit) lastRef.current = outfit;
  const fit = lastRef.current;

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setConfirmDelete(false);
    setDeleting(false);
  }, [outfit?.id, Boolean(outfit)]);

  const handleDelete = async () => {
    if (!fit || !onDelete || deleting) return;
    setDeleting(true);
    try {
      await onDelete(fit.id);
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Sheet
      open={Boolean(outfit)}
      onClose={onClose}
      eyebrow="Fit"
      title={fit?.name ?? ''}
      dismissible={!deleting}
      footer={
        fit && (canSuggest || !readOnly) ? (
          <div className="space-y-2">
            {canSuggest && onSuggest && (
              <Button
                block
                leading={<Send className="h-4 w-4" />}
                onClick={() => {
                  onClose();
                  onSuggest(fit.id);
                }}
              >
                {readOnly ? `Suggest to ${ownerName}` : 'I’m wearing this'}
              </Button>
            )}
            {!readOnly && (
              confirmDelete ? (
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="secondary" size="sm" disabled={deleting} onClick={() => setConfirmDelete(false)}>
                    Keep it
                  </Button>
                  <Button variant="danger" size="sm" loading={deleting} onClick={() => void handleDelete()}>
                    Delete fit
                  </Button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {onEdit && (
                    <Button
                      variant="secondary"
                      size="sm"
                      leading={<Edit3 className="h-3.5 w-3.5" />}
                      onClick={() => {
                        onClose();
                        onEdit(fit.id);
                      }}
                    >
                      Edit fit
                    </Button>
                  )}
                  {onDelete && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-rose-300"
                      leading={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() => setConfirmDelete(true)}
                    >
                      Delete
                    </Button>
                  )}
                </div>
              )
            )}
          </div>
        ) : undefined
      }
    >
      {fit && (
        <div className="space-y-4">
          <div className="mx-auto w-full max-w-[260px]">
            <FitCardCarousel
              fitName={fit.name}
              coverUrl={fit.coverUrl}
              items={items}
              detailed
              roundedClass="rounded-2xl border border-white/10"
            />
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className={`px-3 py-1 rounded-full border text-xs font-semibold ${getOccasionBadgeClass(fit.occasion)}`}>
              {fit.occasion}
            </span>
            <Badge>{fit.shared ? 'Shared' : ownerName}</Badge>
            <Badge>{items.length} {items.length === 1 ? 'piece' : 'pieces'}</Badge>
          </div>

          {fit.notes && (
            <div className="border-l-2 border-accent-500/60 bg-white/[0.03] pl-3 py-2 rounded-r-xl">
              <p className="text-xs text-zinc-300 italic leading-relaxed">“{fit.notes}”</p>
            </div>
          )}

          {items.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Pieces in this fit
              </p>
              <div className="divide-y divide-white/[0.06] rounded-2xl border border-white/10 bg-white/[0.03]">
                {items.map((piece) => {
                  const thumb = piece.thumbnailUrl || piece.imageUrl;
                  const colourHex = resolveColourHex(piece.color, savedColors);
                  return (
                    <button
                      key={piece.id}
                      type="button"
                      onClick={() => {
                        if (onSelectPiece) {
                          onClose();
                          onSelectPiece(piece.id);
                        }
                      }}
                      disabled={!onSelectPiece}
                      className="flex w-full items-center gap-3 p-2.5 text-left transition-colors hover:bg-white/[0.04] disabled:hover:bg-transparent first:rounded-t-2xl last:rounded-b-2xl"
                    >
                      <span className="h-12 w-9 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-zinc-950 flex items-center justify-center text-zinc-600">
                        {thumb ? (
                          <img src={thumb} alt={piece.name} className="h-full w-full object-cover" loading="lazy" />
                        ) : (
                          <CollaredShirtNavIcon className="h-4 w-4" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-white">{piece.name}</span>
                        <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-400">
                          <span className="truncate">{piece.category}</span>
                          {piece.brand && (
                            <>
                              <span>·</span>
                              <span className="truncate">{piece.brand}</span>
                            </>
                          )}
                        </span>
                      </span>
                      {piece.color && (
                        <span className="flex shrink-0 items-center gap-1 text-[11px] text-zinc-400">
                          {colourHex && (
                            <span
                              className="h-2.5 w-2.5 rounded-full border border-white/25"
                              style={{ backgroundColor: colourHex }}
                            />
                          )}
                          <span className="max-w-[70px] truncate">{piece.color}</span>
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
};
