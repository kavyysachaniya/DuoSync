// Quick obsidian sheet for linking an existing Fit (showing 2x2 pieces via FitCardCarousel)
// OR creating a brand-new fit in-place without leaving the Upcoming Date or Memory screen.
import React, { useMemo, useState } from 'react';
import { Check, Layers, Plus } from 'lucide-react';
import { api } from '../../services/apiClient';
import type {
  DateMemoryDoc,
  DatesBundle,
  OutfitDoc,
  OutfitInput,
  PartnerFitInput,
  UpcomingDateDoc,
  WardrobeColorOption,
  WardrobeItemDoc,
  WardrobeItemInput,
} from '../../types';
import { Button, Sheet, useToast } from '../ui';
import { FitFormSheet } from '../wardrobe/FitFormSheet';
import { ClothingFormSheet } from '../wardrobe/ClothingFormSheet';
import { DateFitCard } from './DateFitCard';

export interface DateFitBuilderConfig {
  selfName: string;
  canShare: boolean;
  wardrobeCategories: string[];
  wardrobeColors: WardrobeColorOption[];
  onSaveOutfit: (input: OutfitInput, id?: string) => Promise<OutfitDoc | undefined>;
  onSaveWardrobeItem: (input: WardrobeItemInput, id?: string) => Promise<WardrobeItemDoc | undefined>;
  onAddWardrobeCategory: (name: string) => Promise<boolean>;
  onSaveWardrobeColor: (color: WardrobeColorOption, replaceName?: string) => Promise<boolean>;
  onDeleteWardrobeColor: (name: string) => Promise<boolean>;
  onRefreshWorkspace?: () => Promise<void> | void;
}

interface DateFitPickerSheetProps {
  open: boolean;
  upcomingDate?: UpcomingDateDoc | null;
  memory?: DateMemoryDoc | null;
  mode?: 'replace' | 'add';
  replaceOutfitId?: string;
  targetUserId: string;
  targetName: string;
  partnerName?: string | null;
  outfits: OutfitDoc[];
  items: WardrobeItemDoc[];
  fitBuilder?: DateFitBuilderConfig;
  onClose: () => void;
  onBundleChange: (bundle: DatesBundle) => void;
  onCreateNewInStudio?: (date: UpcomingDateDoc, forPartner: boolean) => void;
  isForPartner: boolean;
  safeToken?: string;
  onSafeMemoriesChange?: (memories: DateMemoryDoc[]) => void;
}

export const DateFitPickerSheet: React.FC<DateFitPickerSheetProps> = ({
  open,
  upcomingDate = null,
  memory = null,
  mode = 'replace',
  replaceOutfitId,
  targetUserId,
  targetName,
  partnerName = null,
  outfits,
  items,
  fitBuilder,
  onClose,
  onBundleChange,
  onCreateNewInStudio,
  isForPartner,
  safeToken,
  onSafeMemoriesChange,
}) => {
  const toast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creatingFit, setCreatingFit] = useState(false);
  const [creatingPiece, setCreatingPiece] = useState(false);
  const [newPieceId, setNewPieceId] = useState<string | null>(null);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const relevantOutfits = useMemo(
    () => outfits.filter((o) => o.ownerUserId === targetUserId || o.shared),
    [outfits, targetUserId]
  );

  const memoryOutfitIds = useMemo(() => {
    if (!memory) return [];
    const list = memory.memoryOutfits?.[targetUserId];
    if (list && list.length > 0) return list.map((o) => o.outfitId);
    const single = memory.plannedOutfits?.[targetUserId];
    return single ? [single.outfitId] : [];
  }, [memory, targetUserId]);

  const currentOutfitId = upcomingDate
    ? upcomingDate.plannedOutfits?.[targetUserId]?.outfitId ?? null
    : replaceOutfitId ?? memoryOutfitIds[0] ?? null;

  const linkCreatedOutfit = async (outfitId: string) => {
    if (memory) {
      const next = await api.dates.linkMemoryOutfit(
        memory.id,
        {
          outfitId,
          forUserId: targetUserId,
          mode,
          replaceOutfitId: mode === 'replace' ? replaceOutfitId : undefined,
        },
        safeToken,
        onSafeMemoriesChange
      );
      onBundleChange(next);
    } else if (upcomingDate) {
      const next = await api.dates.linkDateOutfit(upcomingDate.id, outfitId, targetUserId);
      onBundleChange(next);
    }
  };

  const handleSelect = async (outfitId: string | null) => {
    if (!upcomingDate && !memory) return;
    setBusyId(outfitId || 'clear');
    try {
      const next = memory
        ? await api.dates.linkMemoryOutfit(
            memory.id,
            {
              outfitId,
              forUserId: targetUserId,
              mode: outfitId ? mode : 'remove',
              replaceOutfitId: outfitId ? (mode === 'replace' ? replaceOutfitId : undefined) : replaceOutfitId,
            },
            safeToken,
            onSafeMemoriesChange
          )
        : await api.dates.linkDateOutfit(upcomingDate!.id, outfitId, targetUserId);
      onBundleChange(next);
      toast(
        outfitId
          ? `Fit ${mode === 'add' ? 'added' : 'linked'} for ${targetName}`
          : 'Outfit removed'
      );
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not link fit.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleInPlaceCreatePartnerFit = async (input: PartnerFitInput): Promise<boolean> => {
    try {
      const res = await api.notifications.createPartnerFit({
        ...input,
        ...(upcomingDate ? { dateUpcomingId: upcomingDate.id } : {}),
      });
      await fitBuilder?.onRefreshWorkspace?.();
      if (memory && res.outfitId) {
        await linkCreatedOutfit(res.outfitId);
      } else if (upcomingDate) {
        const fresh = await api.dates.bundle();
        onBundleChange(fresh);
      }
      setCreatingFit(false);
      onClose();
      return true;
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not create partner fit.', 'error');
      return false;
    }
  };

  const handleInPlaceSaveSelfFit = async (input: OutfitInput): Promise<OutfitDoc | undefined> => {
    if (!fitBuilder) return undefined;
    const saved = await fitBuilder.onSaveOutfit(input);
    if (!saved) return undefined;
    try {
      await linkCreatedOutfit(saved.id);
      setCreatingFit(false);
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Saved fit, but could not link it to this date.', 'error');
    }
    return saved;
  };

  const entryTitle = upcomingDate?.title || memory?.title || '';
  const canCreateHere = Boolean((upcomingDate || memory) && (fitBuilder || (upcomingDate && onCreateNewInStudio)));

  return (
    <Sheet
      open={open}
      onClose={onClose}
      dismissible={!creatingFit && !creatingPiece && busyId === null}
      size="lg"
      title={
        mode === 'add'
          ? isForPartner
            ? `Add Fit for ${targetName}`
            : 'Add Another Fit'
          : isForPartner
            ? `Style ${targetName}`
            : 'Choose Your Fit'
      }
      description={entryTitle ? `For ${entryTitle}` : undefined}
    >
      <div className="space-y-4 pb-2">
        {canCreateHere && (
          <Button
            type="button"
            block
            variant="secondary"
            leading={<Plus className="w-4 h-4" />}
            onClick={() => {
              if (fitBuilder) {
                setNewPieceId(null);
                setCreatingFit(true);
              } else if (upcomingDate && onCreateNewInStudio) {
                onClose();
                onCreateNewInStudio(upcomingDate, isForPartner);
              }
            }}
          >
            {isForPartner ? `Create New Fit for ${targetName}` : 'Create New Fit'}
          </Button>
        )}

        {relevantOutfits.length === 0 ? (
          <div className="rounded-2xl bg-black/55 border border-white/[0.08] p-6 text-center space-y-2">
            <Layers className="w-5 h-5 mx-auto text-zinc-500" />
            <p className="text-xs text-zinc-400">
              No saved fits available for {targetName} yet. Create one right above or anytime in Fits.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 max-h-[60vh] overflow-y-auto pr-0.5">
            {relevantOutfits.map((fit) => {
              const selected = memory
                ? mode === 'replace'
                  ? fit.id === currentOutfitId
                  : memoryOutfitIds.includes(fit.id)
                : fit.id === currentOutfitId;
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

        {currentOutfitId && mode === 'replace' && (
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

      {fitBuilder && (
        <>
          <FitFormSheet
            open={creatingFit}
            onClose={() => setCreatingFit(false)}
            outfit={null}
            items={items}
            canShare={fitBuilder.canShare}
            selfName={fitBuilder.selfName}
            partnerName={isForPartner ? partnerName || targetName : null}
            initialTarget={isForPartner ? 'partner' : 'self'}
            dateContext={
              upcomingDate
                ? { upcomingId: upcomingDate.id, title: upcomingDate.title, forPartner: isForPartner }
                : memory
                  ? { memoryId: memory.id, title: memory.title || 'Memory', forPartner: isForPartner }
                  : null
            }
            newPieceId={newPieceId}
            onAddPiece={() => setCreatingPiece(true)}
            onSubmit={handleInPlaceSaveSelfFit}
            onCreatePartnerFit={isForPartner ? handleInPlaceCreatePartnerFit : undefined}
          />

          <ClothingFormSheet
            open={creatingPiece}
            onClose={() => setCreatingPiece(false)}
            item={null}
            categories={fitBuilder.wardrobeCategories}
            savedColors={fitBuilder.wardrobeColors}
            canShare={fitBuilder.canShare}
            onAddCategory={fitBuilder.onAddWardrobeCategory}
            onSaveColor={fitBuilder.onSaveWardrobeColor}
            onDeleteColor={fitBuilder.onDeleteWardrobeColor}
            onSubmit={fitBuilder.onSaveWardrobeItem}
            onDelete={async () => undefined}
            onCreated={(createdItem) => setNewPieceId(createdItem.id)}
          />
        </>
      )}
    </Sheet>
  );
};
