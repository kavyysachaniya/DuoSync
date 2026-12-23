import React, { useCallback, useEffect, useState } from 'react';
import { Dices, Shirt } from 'lucide-react';
import { api } from '../services/apiClient';
import { OCCASIONS, OutfitDoc, SuggestionIntent, WardrobeItemDoc } from '../types';
import { Button, Field, FoldSend, InlineError, Sheet, TextArea, TextInput, useToast } from './ui';

interface Props {
  open: boolean;
  onClose: () => void;
  /** wearing: tell them what you have on (your fits). suggest: pick one of their fits for them. */
  intent: SuggestionIntent;
  partnerName: string;
  outfits: OutfitDoc[];
  items: WardrobeItemDoc[];
  initialOutfitId?: string | null;
}

const choice = (on: boolean) =>
  `min-h-[44px] rounded-full border px-3.5 text-[13px] font-medium transition-colors ${on ? 'border-white bg-white text-zinc-950' : 'border-white/10 text-zinc-300 hover:border-white/25'}`;

/**
 * Send a fit to your partner, with a note.
 * The recipient is always your workspace partner and is decided by the server; it is not a field here.
 */
export const SuggestOutfitSheet: React.FC<Props> = ({ open, onClose, intent, partnerName, outfits, items, initialOutfitId }) => {
  const toast = useToast();
  const wearing = intent === 'wearing';
  const [outfitId, setOutfitId] = useState<string | null>(initialOutfitId ?? null);
  /** Empty means no occasion: it is optional. */
  const [occasion, setOccasion] = useState('');
  const [custom, setCustom] = useState(false);
  const [customOccasion, setCustomOccasion] = useState('');
  const [mode, setMode] = useState<'suggested' | 'own'>('suggested');
  const [message, setMessage] = useState('');
  const [template, setTemplate] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chosen = outfits.find((o) => o.id === outfitId);
  // What you are wearing goes out with the fit's own occasion; for a suggestion it is up to you.
  const effectiveOccasion = (wearing ? chosen?.occasion ?? '' : custom ? customOccasion : occasion).trim();

  // Reset only when the sheet is opened: background syncs must not wipe a half-written note.
  useEffect(() => {
    if (!open) return;
    setOutfitId((outfits.find((o) => o.id === initialOutfitId) ?? outfits[0])?.id ?? null);
    setOccasion('');
    setCustom(false);
    setCustomOccasion('');
    setError(null);
    setMessage('');
    setMode('suggested');
    setTemplate(null);
  }, [open, initialOutfitId]); // eslint-disable-line react-hooks/exhaustive-deps

  const shuffle = useCallback(async () => {
    try {
      const t = await api.notifications.previewMessage(effectiveOccasion);
      setTemplate({ id: t.templateId, text: t.message });
    } catch (err) {
      setTemplate(null);
      setError(err instanceof Error ? err.message : 'Could not load a suggested message.');
    }
  }, [effectiveOccasion]);

  useEffect(() => {
    if (open && !wearing && mode === 'suggested') void shuffle();
  }, [open, wearing, mode, shuffle]);

  const send = async () => {
    setError(null);
    if (!chosen) {
      const msg = 'Choose a fit to send.';
      setError(msg);
      throw new Error(msg);
    }
    setBusy(true);
    try {
      const note = message.trim();
      const own = (wearing || mode === 'own') && note;
      const res = await api.notifications.suggestOutfit({
        intent,
        outfitId: chosen.id,
        occasion: effectiveOccasion,
        ...(own ? { message: note } : !wearing && template ? { templateId: template.id } : {}),
      });
      toast(res.duplicate ? 'Already sent a moment ago' : `Sent to ${partnerName}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not send this fit.';
      setError(msg);
      throw err;
    } finally {
      setBusy(false);
    }
  };

  const itemById = new Map(items.map((i) => [i.id, i]));
  const pieces = (chosen?.itemIds ?? []).map((id) => itemById.get(id)).filter((i): i is WardrobeItemDoc => Boolean(i));
  // The fit you tapped comes first, so it is in view without scrolling the row.
  const ordered = [...outfits].sort((a, b) => Number(b.id === initialOutfitId) - Number(a.id === initialOutfitId));

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="lg"
      eyebrow="Fits"
      title={wearing ? `Show ${partnerName} your fit` : `Suggest a fit to ${partnerName}`}
      description={wearing ? 'They will get a notification that you are wearing this.' : 'They will get a notification with your pick and a note.'}
      dismissible={!busy}
      footer={
        <FoldSend
          block
          label={wearing ? `Tell ${partnerName}` : 'Send suggestion'}
          pendingLabel="Sending"
          successLabel="Sent"
          disabled={outfits.length === 0 || !chosen}
          onSend={send}
          onSuccess={() => {
            window.setTimeout(onClose, 420);
          }}
        />
      }
    >
      {outfits.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center">
          <Shirt className="h-8 w-8 text-zinc-600" />
          <p className="text-sm text-zinc-400 leading-relaxed">
            {wearing ? 'Create a fit first, then you can share it.' : `${partnerName} has no fits to suggest yet.`}
          </p>
        </div>
      ) : (
        <>
          <section className="space-y-2.5">
            <h3 className="text-[13px] font-medium text-zinc-200">Fit</h3>
            {outfits.length > 1 ? (
              <div className="-mx-5 flex gap-2 overflow-x-auto px-5 no-scrollbar" role="radiogroup" aria-label="Fit">
                {ordered.map((o) => (
                  <button key={o.id} type="button" role="radio" aria-checked={outfitId === o.id} onClick={() => setOutfitId(o.id)} className={`shrink-0 whitespace-nowrap ${choice(outfitId === o.id)}`}>
                    {o.name}
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-sm font-semibold text-white">{chosen?.name}</p>
            )}
            {/* Every piece, whole, side by side. Keyed so another fit starts from its first piece. */}
            <ul key={outfitId} className="-mx-5 flex snap-x gap-3 overflow-x-auto scroll-px-5 px-5 pb-1 no-scrollbar" aria-label="Pieces in this fit">
              {chosen?.coverUrl && (
                <li key="__cover__" className="w-[132px] shrink-0 snap-start">
                  <div className="aspect-[3/4] overflow-hidden rounded-2xl border border-accent-500/40 bg-zinc-950">
                    <img src={chosen.coverUrl} alt={chosen.name} className="h-full w-full object-cover" />
                  </div>
                  <p className="mt-1.5 px-0.5 text-xs font-medium leading-snug text-accent-300 text-pretty">Cover photo</p>
                </li>
              )}
              {pieces.map((p) => (
                <li key={p.id} className="w-[132px] shrink-0 snap-start">
                  <div className="aspect-[3/4] overflow-hidden rounded-2xl border border-white/10 bg-zinc-950">
                    {p.thumbnailUrl || p.imageUrl ? (
                      <img src={p.thumbnailUrl || p.imageUrl} alt={p.name} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-zinc-700"><Shirt className="h-8 w-8" /></div>
                    )}
                  </div>
                  <p className="mt-1.5 px-0.5 text-xs font-medium leading-snug text-zinc-300 text-pretty">{p.name}</p>
                </li>
              ))}
            </ul>
          </section>

          {wearing ? (
            <Field label="Add a note (optional)">
              {(p) => <TextArea {...p} rows={2} maxLength={240} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="I’m wearing this today 🤍" />}
            </Field>
          ) : (
            <>
              <section className="space-y-3">
                <div className="flex items-center rounded-2xl border border-white/10 bg-black p-1 text-[13px] font-semibold" role="tablist" aria-label="Message">
                  {(['suggested', 'own'] as const).map((m) => (
                    <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={`min-h-[44px] flex-1 rounded-xl transition-colors ${mode === m ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'}`}>
                      {m === 'suggested' ? 'Suggested note' : 'Write my own'}
                    </button>
                  ))}
                </div>
                {mode === 'suggested' ? (
                  <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                    <p className="min-h-[3rem] text-[15px] leading-relaxed text-white text-pretty">{template ? `“${template.text}”` : 'Loading a note…'}</p>
                    <button type="button" onClick={shuffle} className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-full border border-accent-500/50 bg-accent-500/15 px-4 text-[13px] font-semibold text-accent-300 transition-colors hover:bg-accent-500/25 active:scale-95">
                      <Dices className="h-4 w-4" />
                      Try another
                    </button>
                  </div>
                ) : (
                  <Field label="Your message" hint={`${message.length}/240. Leave it empty to send a suggested note instead.`}>
                    {(p) => <TextArea {...p} rows={3} maxLength={240} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Wear this tonight 🤍" />}
                  </Field>
                )}
              </section>

              <section className="space-y-2">
                <h3 className="text-[13px] font-medium text-zinc-200">
                  Occasion <span className="font-normal text-zinc-500">(optional)</span>
                </h3>
                <div className="flex flex-wrap gap-2">
                  {OCCASIONS.map((o) => {
                    const on = !custom && occasion === o;
                    return (
                      // Tapping the chosen one again clears it.
                      <button key={o} type="button" aria-pressed={on} onClick={() => { setCustom(false); setOccasion(on ? '' : o); }} className={choice(on)}>
                        {o}
                      </button>
                    );
                  })}
                  <button type="button" aria-pressed={custom} onClick={() => { setCustom((v) => !v); setOccasion(''); }} className={`${choice(custom)} border-dashed`}>
                    + Custom
                  </button>
                </div>
                {custom && (
                  <Field label="Your occasion">
                    {(p) => <TextInput {...p} value={customOccasion} onChange={(e) => setCustomOccasion(e.target.value)} maxLength={60} placeholder="e.g. Anniversary brunch" />}
                  </Field>
                )}
              </section>
            </>
          )}
          <InlineError message={error} />
        </>
      )}
    </Sheet>
  );
};
