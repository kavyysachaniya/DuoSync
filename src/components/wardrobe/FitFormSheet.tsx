// Create / edit a fit: tap the pieces, give it a name if you like, save.
import React, { useEffect, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { OutfitDoc, OutfitInput, WARDROBE_OCCASIONS, WardrobeItemDoc } from '../../types';
import { ChipBar } from '../shared';
import { byUse } from '../../../shared/categories';
import { fieldClass, SectionLabel, Toggle } from '../skin/formControls';
import { CollaredShirtNavIcon } from '../SkinIcons';
import { Button, InlineError, Sheet, useToast } from '../ui';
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
  /** A piece added while this sheet was open: it is selected straight away. */
  newPieceId?: string | null;
  onAddPiece: () => void;
  /** Resolves with the saved fit, or nothing if saving failed (the caller reports why). */
  onSubmit: (input: OutfitInput, id?: string) => Promise<OutfitDoc | undefined>;
}

const Thumb: React.FC<{ item: WardrobeItemDoc; className?: string }> = ({ item, className = '' }) =>
  item.thumbnailUrl || item.imageUrl ? (
    <img src={item.thumbnailUrl || item.imageUrl} alt="" loading="lazy" decoding="async" className={`h-full w-full object-cover ${className}`} />
  ) : (
    <span className={`flex h-full w-full items-center justify-center text-zinc-600 ${className}`}>
      <CollaredShirtNavIcon className="h-5 w-5" />
    </span>
  );

export const FitFormSheet: React.FC<Props> = ({ open, onClose, outfit, items, canShare, newPieceId, onAddPiece, onSubmit }) => {
  const toast = useToast();
  const editing = Boolean(outfit);
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [occasion, setOccasion] = useState('Casual');
  const [notes, setNotes] = useState('');
  const [shared, setShared] = useState(false);
  const [filter, setFilter] = useState('All');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPicked(outfit?.itemIds ?? []);
    setName(outfit?.name ?? '');
    setOccasion(outfit?.occasion || 'Casual');
    setNotes(outfit?.notes ?? '');
    setShared(outfit?.shared ?? false);
    setFilter('All');
    setSaving(false);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (open && newPieceId) setPicked((prev) => (prev.includes(newPieceId) || prev.length >= MAX_PIECES ? prev : [...prev, newPieceId]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newPieceId]);

  // Your pieces and shared ones; pieces already in the fit stay listed so they can be taken out.
  const available = items.filter((i) => i.profileSlot === 'self' || i.profileSlot === 'shared' || outfit?.itemIds.includes(i.id));
  const categories = byUse([], available.map((i) => i.category));
  const shown = filter === 'All' ? available : available.filter((i) => i.category === filter);
  const chosen = picked.map((id) => items.find((i) => i.id === id)).filter((i): i is WardrobeItemDoc => Boolean(i));
  const defaultName = `${occasion} fit`;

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

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving) return;
    if (!chosen.length) return setError('Tap at least one piece.');
    const input: OutfitInput = {
      name: name.trim() || defaultName,
      occasion,
      itemIds: chosen.map((i) => i.id),
      notes: notes.trim(),
      ...(canShare && shared !== (outfit?.shared ?? false) ? { shared } : {}),
    };
    setSaving(true);
    try {
      if (!(await onSubmit(input, outfit?.id))) return;
      toast(editing ? 'Fit updated' : 'Fit saved');
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="lg"
      eyebrow="Fits"
      title={editing ? 'Edit fit' : 'Create a fit'}
      dismissible={!saving}
      footer={
        <div className="space-y-2">
          <InlineError message={error} />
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
          <Button block loading={saving} disabled={!chosen.length} onClick={() => void submit()}>
            {!chosen.length ? 'Tap pieces to add them' : `${editing ? 'Save changes' : 'Save fit'} · ${chosen.length} ${chosen.length === 1 ? 'piece' : 'pieces'}`}
          </Button>
        </div>
      }
    >
      <form onSubmit={submit} autoComplete="off" className="space-y-5">
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />

        <section className="space-y-2.5">
          <SectionLabel>Pieces</SectionLabel>
          {categories.length > 1 && (
            <ChipBar categories={[{ id: 'All', label: 'All' }, ...categories.map((c) => ({ id: c, label: c }))]} selectedCategory={filter} onSelectCategory={setFilter} />
          )}
          {available.length === 0 && <p className="text-sm leading-relaxed text-zinc-400">Your closet is empty. Add a piece to start your first fit.</p>}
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
            <button type="button" onClick={onAddPiece} className="min-w-0 transition-transform active:scale-95">
              <span className="flex aspect-[3/4] flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-white/25 text-zinc-400 hover:border-white/50 hover:text-white">
                <Plus className="h-5 w-5" />
                <span className="text-[11px] font-medium">New piece</span>
              </span>
            </button>
          </div>
        </section>

        <section className="space-y-2.5">
          <SectionLabel>Name</SectionLabel>
          <input type="text" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} aria-label="Fit name" placeholder={defaultName} className={fieldClass} />
        </section>

        <section className="space-y-2.5">
          <SectionLabel>Occasion</SectionLabel>
          <PillChoice label="Occasion" options={WARDROBE_OCCASIONS} value={occasion} onChange={setOccasion} />
        </section>

        <section className="space-y-2.5">
          <SectionLabel>More</SectionLabel>
          {canShare && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-0.5">
              <Toggle label="Share with my partner" checked={shared} onChange={setShared} />
            </div>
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
