// Quick obsidian sheet for linking an existing Fit (showing all pieces via FitCardCarousel) or jumping into Fits Studio.
import React, { useMemo, useState } from 'react';
import { Check, Layers, Plus } from 'lucide-react';
import { api } from '../../services/apiClient';
import type { DatesBundle, OutfitDoc, UpcomingDateDoc, WardrobeItemDoc } from '../../types';
import { Button, Sheet, useToast } from '../ui';
import { DateFitCard } from './DateFitCard';

interface DateFitPickerSheetProps {
  open: boolean;
  upcomingDate: UpcomingDateDoc | null;
  targetUserId: string;
  targetName: string;
  outfits: OutfitDoc[];
  items: WardrobeItemDoc[];
  onClose: () => void;
  onBundleChange: (bundle: DatesBundle) => void;
  onCreateNewInStudio?: (date: UpcomingDateDoc, forPartner: boolean) => void;
  isForPartner: boolean;
}

export const DateFitPickerSheet: React.FC<DateFitPickerSheetProps> = ({
  open,
  upcomingDate,
  targetUserId,
  targetName,
  outfits,
  items,
  onClose,
  onBundleChange,
  onCreateNewInStudio,
  isForPartner,
}) => {
  const toast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const relevantOutfits = useMemo(
    () => outfits.filter((o) => o.ownerUserId === targetUserId || o.shared),
    [outfits, targetUserId]
  );

  const currentOutfitId = upcomingDate?.plannedOutfits?.[targetUserId]?.outfitId ?? null;

  const handleSelect = async (outfitId: string | null) => {
    if (!upcomingDate) return;
    setBusyId(outfitId || 'clear');
    try {
      const next = await api.dates.linkDateOutfit(upcomingDate.id, outfitId, targetUserId);
      onBundleChange(next);
      toast(outfitId ? `Fit linked for ${targetName}` : 'Outfit cleared');
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not link fit.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="lg"
      title={isForPartner ? `Style ${targetName}` : 'Choose Your Fit'}
      description={upcomingDate ? `For ${upcomingDate.title}` : undefined}
    >
      <div className="space-y-4 pb-2">
        {upcomingDate && onCreateNewInStudio && (
          <Button
            type="button"
            block
            variant="secondary"
            leading={<Plus className="w-4 h-4" />}
            onClick={() => {
              onClose();
              onCreateNewInStudio(upcomingDate, isForPartner);
            }}
          >
            {isForPartner ? `Create New Fit for ${targetName} in Fits` : 'Create New Fit in Fits Studio'}
          </Button>
        )}

        {relevantOutfits.length === 0 ? (
          <div className="rounded-2xl bg-black/55 border border-white/[0.08] p-6 text-center space-y-2">
            <Layers className="w-5 h-5 mx-auto text-zinc-500" />
            <p className="text-xs text-zinc-400">
              No saved fits available for {targetName} yet. Create one in the Fits tab anytime.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 max-h-[60vh] overflow-y-auto pr-0.5">
            {relevantOutfits.map((fit) => {
              const selected = fit.id === currentOutfitId;
              const fitItems = fit.itemIds
                .map((id) => itemById.get(id))
                .filter((x): x is WardrobeItemDoc => Boolean(x));
              const picking = busyId === fit.id;
              return (
                <DateFitCard
                  key={fit.id}
                  fitName={fit.name}
                  occasion={fit.occasion || 'Casual'}
                  coverUrl={fit.coverUrl}
                  items={fitItems}
                  selected={selected}
                  disabled={busyId !== null}
                  compactPieces
                  headerAction={
                    selected ? (
                      <span className="w-6 h-6 rounded-full bg-accent-500 text-zinc-950 flex items-center justify-center shadow">
                        <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                      </span>
                    ) : undefined
                  }
                  onTapFit={() => {
                    if (busyId === null) void handleSelect(fit.id);
                  }}
                  footerAction={
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void handleSelect(fit.id)}
                      className={`w-full h-8 rounded-full text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-50 ${
                        selected
                          ? 'bg-accent-500 text-zinc-950'
                          : 'bg-white text-zinc-950 hover:bg-zinc-200'
                      }`}
                    >
                      {picking ? 'Linking...' : selected ? 'Selected' : 'Pick Fit'}
                    </button>
                  }
                />
              );
            })}
          </div>
        )}

        {currentOutfitId && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            block
            className="text-zinc-400"
            loading={busyId === 'clear'}
            disabled={busyId !== null}
            onClick={() => void handleSelect(null)}
          >
            Remove Linked Fit
          </Button>
        )}
      </div>
    </Sheet>
  );
};
