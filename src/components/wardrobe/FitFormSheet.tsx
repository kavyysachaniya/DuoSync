// Create / edit a fit: tap the pieces, give it a name if you like, save.
import React, { useEffect, useRef, useState } from 'react';
import { Check, Layers, Plus, X } from 'lucide-react';
import { OutfitDoc, OutfitInput, PartnerFitInput, WARDROBE_OCCASIONS, WardrobeItemDoc } from '../../types';
import { ChipBar } from '../shared';
import { byUse } from '../../../shared/categories';
import { PhotoField, usePhotoUpload } from '../forms/photo';
import { fieldClass, SectionLabel, Toggle } from '../skin/formControls';
import { CollaredShirtNavIcon } from '../SkinIcons';
import { Button, FoldSend, type FoldSendHandle, InlineError, Sheet, useToast } from '../ui';
import { PillChoice } from './fields';

const MAX_PIECES = 30;

interface Props {
  open: boolean;
  onClose: () => void;
  /** null = create a new fit */
  outfit: OutfitDoc | null;
  /** Every piece, used to show the ones already in the fit. */
  items: WardrobeItemDoc[];
  /** Show the share switch (partner connected, and the fit is yours). */
  canShare: boolean;
  selfName: string;
  partnerName?: string | null;
  initialTarget?: 'self' | 'partner';
  dateContext?: { upcomingId?: string; memoryId?: string; title: string; forPartner: boolean } | null;
  /** A piece added while this sheet was open: it is selected straight away. */
  newPieceId?: string | null;
  onAddPiece: () => void;
  /** Resolves with the saved fit, or nothing if saving failed (the caller reports why). */
  onSubmit: (input: OutfitInput, id?: string) => Promise<OutfitDoc | undefined>;
  /** Sends a temporary fit created for the partner via notification. */
  onCreatePartnerFit?: (input: PartnerFitInput) => Promise<boolean>;
}

const Thumb: React.FC<{ item: WardrobeItemDoc; className?: string }> = ({ item, className = '' }) =>
  item.thumbnailUrl || item.imageUrl ? (
    <img src={item.thumbnailUrl || item.imageUrl} alt="" loading="lazy" decoding="async" className={`h-full w-full object-cover ${className}`} />
  ) : (
    <span className={`flex h-full w-full items-center justify-center text-zinc-600 ${className}`}>
      <CollaredShirtNavIcon className="h-5 w-5" />
    </span>
  );

export const FitFormSheet: React.FC<Props> = ({
  open,
  onClose,
  outfit,
  items,
  canShare,
  selfName,
  partnerName,
  initialTarget = 'self',
  dateContext = null,
  newPieceId,
  onAddPiece,
  onSubmit,
  onCreatePartnerFit,
}) => {
  const toast = useToast();
  const editing = Boolean(outfit);
  const coverUpload = usePhotoUpload('outfit');
  const canCreateForPartner = !editing && Boolean(partnerName && onCreatePartnerFit);
  const [target, setTarget] = useState<'self' | 'partner'>('self');
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [occasion, setOccasion] = useState('Casual');
  const [notes, setNotes] = useState('');
  const [message, setMessage] = useState('');
  const [shared, setShared] = useState(false);
  const [filter, setFilter] = useState('All');
  const [saving, setSaving] = useState(false);
  const partnerFoldRef = useRef<FoldSendHandle>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTarget(!outfit && initialTarget === 'partner' && partnerName && onCreatePartnerFit ? 'partner' : 'self');
    setPicked(outfit?.itemIds ?? []);
    setName(outfit?.name ?? '');
    setOccasion(outfit?.occasion || (dateContext ? 'Date Night' : 'Casual'));
    setNotes(outfit?.notes ?? '');
    setMessage('');
    setShared(outfit?.shared ?? false);
    setFilter('All');
    setSaving(false);
    setError(null);
    coverUpload.reset(outfit?.coverUrl || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (open && newPieceId && target === 'self') {
      setPicked((prev) => (prev.includes(newPieceId) || prev.length >= MAX_PIECES ? prev : [...prev, newPieceId]));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newPieceId]);

  const forPartner = canCreateForPartner && target === 'partner';

  // Target closet pieces (+ shared ones); pieces already in an edited fit stay listed so they can be removed.
  const available = items.filter((i) =>
    forPartner
      ? i.profileSlot === 'partner' || i.profileSlot === 'shared'
      : i.profileSlot === 'self' || i.profileSlot === 'shared' || outfit?.itemIds.includes(i.id)
  );
  const categories = byUse([], available.map((i) => i.category));
  const shown = filter === 'All' ? available : available.filter((i) => i.category === filter);
  const chosen = picked.map((id) => items.find((i) => i.id === id)).filter((i): i is WardrobeItemDoc => Boolean(i));
  const defaultName = `${occasion} fit`;

  const close = () => {
    coverUpload.cancel();
    onClose();
  };

  const switchTarget = (next: 'self' | 'partner') => {
    if (next === target) return;
    if (next === 'partner') {
      coverUpload.cancel();
      coverUpload.reset('');
    }
    setTarget(next);
    setPicked([]);
    setFilter('All');
    setError(null);
  };

  const toggle = (id: string) => {
    setError(null);
    setPicked((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_PIECES) {
        setError(`A fit can hold ${MAX_PIECES} pieces.`);
        return prev;
      }
      return [...prev, id];
    });
  };

  const sendPartnerFit = async () => {
    if (saving || coverUpload.uploading) throw new Error('Please wait.');
    if (!chosen.length) {
      setError('Tap at least one piece.');
      throw new Error('Tap at least one piece.');
    }
    if (!onCreatePartnerFit) throw new Error('Partner fit delivery unavailable.');
    setSaving(true);
    try {
      const trimmedMsg = message.trim();
      const ok = await onCreatePartnerFit({
        name: name.trim() || defaultName,
        occasion,
        itemIds: chosen.map((i) => i.id),
        notes: notes.trim(),
        ...(trimmedMsg ? { message: trimmedMsg } : {}),
        ...(dateContext?.upcomingId ? { dateUpcomingId: dateContext.upcomingId } : {}),
      });
      if (!ok) throw new Error('Could not send fit.');
      coverUpload.cancel();
      toast(`Sent fit to ${partnerName}`);
    } finally {
      setSaving(false);
    }
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (forPartner && onCreatePartnerFit) {
      partnerFoldRef.current?.trigger();
      return;
    }
    if (saving || coverUpload.uploading) return;
    if (!chosen.length) return setError('Tap at least one piece.');
    setSaving(true);
    try {
      const input: OutfitInput = {
        name: name.trim() || defaultName,
        occasion,
        itemIds: chosen.map((i) => i.id),
        notes: notes.trim(),
        ...(coverUpload.mediaId !== undefined ? { coverMediaId: coverUpload.mediaId } : {}),
        ...(canShare && shared !== (outfit?.shared ?? false) ? { shared } : {}),
      };
      if (!(await onSubmit(input, outfit?.id))) return;
      coverUpload.saved();
      toast(editing ? 'Fit updated' : 'Fit saved');
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={close}
      size="lg"
      eyebrow="Fits"
      title={editing ? 'Edit fit' : forPartner ? `Create a fit for ${partnerName}` : 'Create a fit'}
      dismissible={!saving && !coverUpload.uploading}
      footer={
        <div className="space-y-2">
          <InlineError message={error || coverUpload.error} />
          {chosen.length > 0 && (
            <ul className="flex gap-1.5 overflow-x-auto no-scrollbar" aria-label="Chosen pieces">
              {chosen.map((i) => (
                <li key={i.id} className="shrink-0">
                  <button type="button" onClick={() => toggle(i.id)} aria-label={`Remove ${i.name}`} className="relative block h-14 w-11 overflow-hidden rounded-lg border border-white/15 bg-zinc-950">
                    <Thumb item={i} />
                    <span className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/80 text-white">
                      <X className="h-2.5 w-2.5" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {forPartner && onCreatePartnerFit && chosen.length > 0 && !coverUpload.uploading ? (
            <FoldSend
              ref={partnerFoldRef}
              block
              label={`Send to ${partnerName} · ${chosen.length} ${chosen.length === 1 ? 'piece' : 'pieces'}`}
              pendingLabel="Sending"
              successLabel="Sent"
              onSend={sendPartnerFit}
              onSuccess={() => {
                window.setTimeout(onClose, 420);
              }}
            />
          ) : (
            <Button block loading={saving} disabled={!chosen.length || coverUpload.uploading} onClick={() => void submit()}>
              {coverUpload.uploading
                ? 'Uploading cover…'
                : !chosen.length
                  ? 'Tap pieces to add them'
                  : forPartner
                    ? `Send to ${partnerName} · ${chosen.length} ${chosen.length === 1 ? 'piece' : 'pieces'}`
                    : `${editing ? 'Save changes' : 'Save fit'} · ${chosen.length} ${chosen.length === 1 ? 'piece' : 'pieces'}`}
            </Button>
          )}
        </div>
      }
    >
      <form onSubmit={submit} autoComplete="off" className="space-y-5">
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />

        {dateContext && !editing && (
          <div className="rounded-2xl border border-accent-400/30 bg-accent-500/10 px-3.5 py-2.5 text-xs text-accent-200">
            Linking this fit to <span className="font-semibold text-white">{dateContext.title}</span>
          </div>
        )}

        {canCreateForPartner && (
          <section className="space-y-2">
            <SectionLabel>Create for</SectionLabel>
            <div className="grid grid-cols-2 rounded-2xl border border-white/10 bg-black p-1 text-xs font-semibold">
              {(['self', 'partner'] as const).map((slot) => (
                <button
                  key={slot}
                  type="button"
                  onClick={() => switchTarget(slot)}
                  className={`min-h-[40px] rounded-xl transition-colors ${
                    target === slot ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {slot === 'self' ? selfName : partnerName}
                </button>
              ))}
            </div>
            {forPartner && (
              <p className="text-xs text-zinc-400 leading-relaxed">
                Sent to {partnerName} to review and save.
              </p>
            )}
          </section>
        )}

        <section className="space-y-2.5">
          <SectionLabel>Pieces</SectionLabel>
          {categories.length > 1 && (
            <ChipBar categories={[{ id: 'All', label: 'All' }, ...categories.map((c) => ({ id: c, label: c }))]} selectedCategory={filter} onSelectCategory={setFilter} />
          )}
          {available.length === 0 && (
            <p className="text-sm leading-relaxed text-zinc-400">
              {forPartner ? `${partnerName} hasn’t added any closet pieces yet.` : 'Your closet is empty. Add a piece to start your first fit.'}
            </p>
          )}
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {shown.map((i) => {
              const on = picked.includes(i.id);
              return (
                <button key={i.id} type="button" aria-pressed={on} onClick={() => toggle(i.id)} className="min-w-0 text-left transition-transform active:scale-95">
                  <span className={`relative block aspect-[3/4] overflow-hidden rounded-2xl border bg-zinc-950 transition-colors ${on ? 'border-accent-500 ring-2 ring-accent-500/50' : 'border-white/10'}`}>
                    <Thumb item={i} />
                    {on && (
                      <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-accent-500 text-zinc-950">
                        <Check className="h-3.5 w-3.5" strokeWidth={3} />
                      </span>
                    )}
                  </span>
                  <span className="mt-1 block truncate px-0.5 text-[11px] font-medium text-zinc-300">{i.name}</span>
                </button>
              );
            })}
            {!forPartner && (
              <button type="button" onClick={onAddPiece} className="min-w-0 transition-transform active:scale-95">
                <span className="flex aspect-[3/4] flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-white/25 text-zinc-400 hover:border-white/50 hover:text-white">
                  <Plus className="h-5 w-5" />
                  <span className="text-[11px] font-medium">New piece</span>
                </span>
              </button>
            )}
          </div>
        </section>

        <section className="space-y-2.5">
          <SectionLabel>Name</SectionLabel>
          <input type="text" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} aria-label="Fit name" placeholder={defaultName} className={fieldClass} />
        </section>

        {!forPartner && (
          <section className="space-y-2.5">
            <SectionLabel aside={<span className="text-[11px] font-normal text-zinc-500">Optional</span>}>Cover photo</SectionLabel>
            <div className="flex items-center gap-3.5 max-[339px]:flex-col max-[339px]:items-center">
              <PhotoField upload={coverUpload} noun="fit cover" placeholder={<Layers className="h-7 w-7 text-zinc-600" />} />
              <p className="text-xs leading-relaxed text-zinc-400">
                Optional full-look photo (defaults to piece collage).
              </p>
            </div>
          </section>
        )}

        <section className="space-y-2.5">
          <SectionLabel>Occasion</SectionLabel>
          <PillChoice label="Occasion" options={WARDROBE_OCCASIONS} value={occasion} onChange={setOccasion} />
        </section>

        <section className="space-y-2.5">
          <SectionLabel>More</SectionLabel>
          {forPartner ? (
            <input
              type="text"
              maxLength={240}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              aria-label={`Message to ${partnerName}`}
              placeholder={`Message to ${partnerName} (optional)`}
              className={fieldClass}
            />
          ) : (
            canShare && (
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-0.5">
                <Toggle label="Share with my partner" checked={shared} onChange={setShared} />
              </div>
            )
          )}
          <textarea
            rows={2}
            maxLength={500}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            aria-label="Styling notes"
            placeholder="Notes, e.g. roll the sleeves"
            className={`${fieldClass} resize-none py-3 leading-relaxed`}
          />
        </section>
      </form>
    </Sheet>
  );
};
