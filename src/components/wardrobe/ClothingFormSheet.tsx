// Add / edit a clothing piece. Same shape as the "add a product" sheet: photo and name first, then tap to choose.
import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, Trash2 } from 'lucide-react';
import { WARDROBE_OCCASIONS, WARDROBE_SEASONS, WardrobeColorOption, WardrobeItemDoc, WardrobeItemInput } from '../../types';
import { tween } from '../../design/motion';
import { MultiPhotoField, useMultiPhotoUpload } from '../forms/photo';
import { CategoryPicker, fieldClass, Labelled, SectionLabel, Toggle } from '../skin/formControls';
import { CollaredShirtNavIcon } from '../SkinIcons';
import { Button, InlineError, Sheet, useToast } from '../ui';
import { extractHexColour, resolveColourHex } from '../../../shared/colour';
import { PRESET_COLORS } from './colours';
import { ColourChoice, CustomColourDraft, PillChoice } from './fields';

interface Props {
  open: boolean;
  onClose: () => void;
  /** null = add a new piece */
  item: WardrobeItemDoc | null;
  categories: string[];
  /** Custom workspace colours stored in Postgres. */
  savedColors?: WardrobeColorOption[];
  /** Pre-chosen category for a new piece, usually the closet filter in use. */
  initialCategory?: string;
  /** Show the share switch (partner connected, and the piece is yours). */
  canShare: boolean;
  onAddCategory: (name: string) => Promise<boolean>;
  onSaveColor?: (color: WardrobeColorOption, replaceName?: string) => Promise<boolean>;
  onDeleteColor?: (colorName: string) => Promise<boolean>;
  /** Resolves with the saved piece, or nothing if saving failed (the caller reports why). */
  onSubmit: (input: WardrobeItemInput, id?: string) => Promise<WardrobeItemDoc | undefined>;
  onDelete: (id: string) => Promise<unknown>;
  /** Called after a new piece is saved. */
  onCreated?: (item: WardrobeItemDoc) => void;
}

export const ClothingFormSheet: React.FC<Props> = ({ open, onClose, item, categories, savedColors, initialCategory, canShare, onAddCategory, onSaveColor, onDeleteColor, onSubmit, onDelete, onCreated }) => {
  const toast = useToast();
  const editing = Boolean(item);
  const upload = useMultiPhotoUpload('wardrobe', 8);

  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [category, setCategory] = useState('');
  const [colour, setColour] = useState('');
  const [colourDraft, setColourDraft] = useState<CustomColourDraft>({
    active: false,
    name: '',
    hex: '#8D5B3C',
    hasPickedHex: false,
  });
  const [size, setSize] = useState('');
  const [occasion, setOccasion] = useState('Casual');
  const [season, setSeason] = useState('All Season');
  const [notes, setNotes] = useState('');
  const [shared, setShared] = useState(false);
  const [more, setMore] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);

  // Reset only when the sheet opens: background syncs must not wipe what is being typed.
  useEffect(() => {
    if (!open) return;
    setName(item?.name ?? '');
    setBrand(item?.brand ?? '');
    setCategory(item?.category ?? (initialCategory && initialCategory !== 'All' ? initialCategory : categories[0] ?? ''));
    const rawColor = item?.color ?? '';
    const legacyHex = extractHexColour(rawColor);
    const knownInPalette = [...PRESET_COLORS, ...(savedColors ?? [])].some(
      (c) => c.name.toLowerCase() === rawColor.trim().toLowerCase()
    );
    setColour(legacyHex ? '' : rawColor);
    setColourDraft({
      active: Boolean(legacyHex || (rawColor && !knownInPalette)),
      name: legacyHex ? '' : knownInPalette ? '' : rawColor,
      hex: legacyHex || '#8D5B3C',
      hasPickedHex: Boolean(legacyHex),
    });
    setSize(item?.size ?? '');
    setOccasion(item?.occasion || 'Casual');
    setSeason(item?.season || 'All Season');
    setNotes(item?.notes ?? '');
    setShared(item?.shared ?? false);
    setMore(Boolean(item && (item.notes || (item.occasion && item.occasion !== 'Casual') || (item.season && item.season !== 'All Season'))));
    setConfirmDelete(false);
    setSaving(false);
    setError(null);
    setFormKey((k) => k + 1);
    const initialPhotos =
      item?.imageMediaIds && item.imageMediaIds.length > 0
        ? item.imageMediaIds.map((id, i) => ({
            mediaId: id,
            url: item.imageUrls?.[i] || (i === 0 ? item.thumbnailUrl || item.imageUrl : '') || '',
          }))
        : item?.imageMediaId && (item.thumbnailUrl || item.imageUrl)
          ? [{ mediaId: item.imageMediaId, url: item.thumbnailUrl || item.imageUrl }]
          : [];
    upload.reset(initialPhotos);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const close = () => {
    upload.cancel();
    onClose();
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving || upload.uploading) return;
    setError(null);
    if (!name.trim()) return setError('Give the piece a name.');
    let finalColour = colour.trim();
    if (colourDraft.active) {
      const draftName = colourDraft.name.trim();
      if (!draftName) {
        if (colourDraft.hasPickedHex) {
          return setError('Give your new colour a name (e.g. Rust or Cream).');
        }
      } else {
        if (onSaveColor) {
          const ok = await onSaveColor({ name: draftName, hex: colourDraft.hex }, colourDraft.replaceName);
          if (!ok) return;
        }
        finalColour = draftName;
      }
    }
    const dirtyMediaIds = upload.dirtyMediaIds();
    const input: WardrobeItemInput = {
      name: name.trim(),
      category: category || categories[0] || 'Other',
      brand: brand.trim(),
      color: finalColour,
      size: size.trim(),
      occasion,
      season,
      notes: notes.trim(),
      ...(dirtyMediaIds !== undefined ? { imageMediaIds: dirtyMediaIds } : {}),
      ...(canShare && shared !== (item?.shared ?? false) ? { shared } : {}),
    };
    setSaving(true);
    try {
      const saved = await onSubmit(input, item?.id);
      if (!saved) return;
      upload.saved();
      toast(editing ? 'Piece updated' : 'Added to your closet');
      if (!editing) onCreated?.(saved);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!item) return;
    upload.cancel();
    onClose();
    await onDelete(item.id);
    toast('Piece removed from your closet');
  };

  return (
    <Sheet
      open={open}
      onClose={close}
      size="lg"
      eyebrow="Closet"
      title={editing ? 'Edit piece' : 'Add a piece'}
      dismissible={!saving && !upload.uploading}
      footer={
        <div className="space-y-2">
          <InlineError message={error || upload.error} />
          <Button block loading={saving} disabled={upload.uploading} onClick={() => void submit()}>
            {upload.uploading ? 'Uploading photo…' : editing ? 'Save changes' : 'Add to my closet'}
          </Button>
        </div>
      }
    >
      <form key={formKey} onSubmit={submit} autoComplete="off" className="space-y-5">
        {/* Enter in a text field submits, without a visible second button */}
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />

        <section className="space-y-3">
          <SectionLabel
            aside={
              upload.photos.length > 0 ? (
                <span className="text-[11px] font-mono text-zinc-500">
                  {upload.photos.length}/{upload.maxPhotos} photos
                </span>
              ) : (
                <span className="text-[11px] font-normal text-zinc-500">Up to {upload.maxPhotos}</span>
              )
            }
          >
            Photos
          </SectionLabel>
          <MultiPhotoField
            upload={upload}
            placeholder={<CollaredShirtNavIcon className="h-8 w-8 text-zinc-600" />}
            highlightSelected={colourDraft.active && upload.photos.length > 1}
          />
          {colourDraft.active && upload.photos.length > 1 && (
            <p className="text-[11px] text-zinc-500">
              Tap any photo above to sample its shade in the colour picker below.
            </p>
          )}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <Labelled label="Name">
              {(id) => <input id={id} type="text" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="White linen shirt" className={fieldClass} />}
            </Labelled>
            <Labelled label="Brand">
              {(id) => <input id={id} type="text" maxLength={80} value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Zara" className={fieldClass} />}
            </Labelled>
          </div>
        </section>

        <section className="space-y-2.5">
          <SectionLabel>Category</SectionLabel>
          <CategoryPicker categories={categories} value={category} onChange={setCategory} onAdd={onAddCategory} limit={8} />
        </section>

        <section className="space-y-2.5">
          {(() => {
            const activeName = colourDraft.active ? colourDraft.name.trim() : colour;
            const activeHex = colourDraft.active
              ? colourDraft.hasPickedHex
                ? colourDraft.hex
                : resolveColourHex(activeName, savedColors)
              : resolveColourHex(colour, savedColors);
            return (
              <SectionLabel
                aside={
                  activeName || activeHex ? (
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
                      {activeHex && (
                        <span
                          className="h-2.5 w-2.5 rounded-full border border-white/25"
                          style={{ backgroundColor: activeHex }}
                        />
                      )}
                      <span>{activeName || 'Name new colour'}</span>
                    </span>
                  ) : undefined
                }
              >
                Colour
              </SectionLabel>
            );
          })()}
          <ColourChoice
            value={colour}
            onChange={setColour}
            photoUrl={
              upload.photos[upload.selectedIndex]?.sampleUrl ||
              upload.photos[upload.selectedIndex]?.url ||
              upload.photos[0]?.sampleUrl ||
              upload.photos[0]?.url
            }
            imageMediaId={
              upload.photos[upload.selectedIndex]?.mediaId ??
              upload.photos[0]?.mediaId ??
              null
            }
            savedColors={savedColors}
            draft={colourDraft}
            onDraftChange={setColourDraft}
            onSaveColor={onSaveColor}
            onDeleteColor={onDeleteColor}
          />
        </section>

        <section className="space-y-2.5">
          <SectionLabel>Size</SectionLabel>
          <input type="text" maxLength={20} value={size} onChange={(e) => setSize(e.target.value)} aria-label="Size" placeholder="e.g. M, 32, UK 8" className={fieldClass} />
        </section>

        <section className="rounded-2xl border border-white/10 bg-white/[0.03] px-3.5">
          <button type="button" aria-expanded={more} onClick={() => setMore((v) => !v)} className="flex min-h-[48px] w-full items-center justify-between gap-2 text-left">
            <span className="text-[13px] font-semibold text-zinc-200">More details</span>
            <span className="flex min-w-0 items-center gap-2 text-[11px] text-zinc-500">
              <span className="truncate">
                {occasion} · {season}
              </span>
              <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${more ? 'rotate-180' : ''}`} />
            </span>
          </button>
          <AnimatePresence initial={false}>
            {more && (
              <motion.div
                initial={{ height: 0, opacity: 0, overflow: 'hidden' }}
                animate={{ height: 'auto', opacity: 1, transition: tween.base, transitionEnd: { overflow: 'visible' } }}
                exit={{ height: 0, opacity: 0, overflow: 'hidden', transition: tween.fast }}
              >
                <div className="space-y-4 pb-4">
                  <div className="space-y-2">
                    <p className="text-[11px] font-medium text-zinc-400">Occasion</p>
                    <PillChoice label="Occasion" options={WARDROBE_OCCASIONS} value={occasion} onChange={setOccasion} />
                  </div>
                  <div className="space-y-2">
                    <p className="text-[11px] font-medium text-zinc-400">Season</p>
                    <PillChoice label="Season" options={WARDROBE_SEASONS} value={season} onChange={setSeason} />
                  </div>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    aria-label="Notes"
                    placeholder="Notes, e.g. dry clean only"
                    className={`${fieldClass} resize-none py-3 leading-relaxed`}
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {canShare && (
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-0.5">
            <Toggle label="Share with my partner" checked={shared} onChange={setShared} />
          </div>
        )}

        {editing &&
          (confirmDelete ? (
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" size="sm" onClick={() => setConfirmDelete(false)}>
                Keep it
              </Button>
              <Button variant="danger" size="sm" onClick={() => void remove()}>
                Delete forever
              </Button>
            </div>
          ) : (
            <Button block variant="ghost" size="sm" className="text-rose-300" leading={<Trash2 className="h-4 w-4" />} onClick={() => setConfirmDelete(true)}>
              Delete this piece
            </Button>
          ))}
      </form>
    </Sheet>
  );
};
