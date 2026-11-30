import React, { useCallback, useEffect, useState } from 'react';
import { Dices, Send, Shirt } from 'lucide-react';
import { api } from '../services/apiClient';
import { OCCASIONS, OutfitDoc, SuggestionIntent, WardrobeItemDoc } from '../types';
import { Button, Field, InlineError, Sheet, TextArea, TextInput, useToast } from './ui';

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

/**
 * Send a fit to your partner, with a note.
 * The recipient is always your workspace partner and is decided by the server; it is not a field here.
 */
export const SuggestOutfitSheet: React.FC<Props> = ({ open, onClose, intent, partnerName, outfits, items, initialOutfitId }) => {
  const toast = useToast();
  const wearing = intent === 'wearing';
  const [outfitId, setOutfitId] = useState<string | null>(initialOutfitId ?? null);
  const [occasion, setOccasion] = useState<string>('Date Night');
  /** The opened fit's own occasion, offered as a choice even when it is not in the list. */
  const [fitOccasion, setFitOccasion] = useState('');
  const [custom, setCustom] = useState(false);
  const [customOccasion, setCustomOccasion] = useState('');
  const [mode, setMode] = useState<'suggested' | 'own'>('suggested');
  const [message, setMessage] = useState('');
  const [template, setTemplate] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chosen = outfits.find((o) => o.id === outfitId);
  // What you are wearing goes out with the fit's own occasion; a suggestion lets you choose one.
  const effectiveOccasion = (wearing ? chosen?.occasion || 'Casual' : custom ? customOccasion : occasion).trim();

  // Reset only when the sheet is opened: background syncs must not wipe a half-written note.
  useEffect(() => {
    if (!open) return;
    const start = outfits.find((o) => o.id === initialOutfitId) ?? outfits[0];
    setOutfitId(start?.id ?? null);
    setOccasion(start?.occasion || 'Date Night');
    setFitOccasion(start?.occasion ?? '');
    setCustom(false);
    setCustomOccasion('');
    setError(null);
    setMessage('');
    setMode('suggested');
    setTemplate(null);
  }, [open, initialOutfitId]); // eslint-disable-line react-hooks/exhaustive-deps

  const shuffle = useCallback(async () => {
    if (!effectiveOccasion) return;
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
    if (!chosen) return setError('Choose a fit to send.');
    if (!effectiveOccasion) return setError('Choose or type an occasion.');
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
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send this fit.');
    } finally {
      setBusy(false);
    }
  };

  const itemById = new Map(items.map((i) => [i.id, i]));
  // The fit you tapped comes first, so it is in view without scrolling the strip.
  const ordered = [...outfits].sort((a, b) => Number(b.id === initialOutfitId) - Number(a.id === initialOutfitId));
  const occasions: string[] = fitOccasion && !(OCCASIONS as readonly string[]).includes(fitOccasion) ? [fitOccasion, ...OCCASIONS] : [...OCCASIONS];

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
        <Button block loading={busy} leading={<Send className="h-4 w-4" />} disabled={outfits.length === 0} onClick={send}>
          {wearing ? `Tell ${partnerName}` : 'Send suggestion'}
        </Button>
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
          <section className="space-y-2">
            <h3 className="text-[13px] font-medium text-zinc-200">Fit</h3>
            <ul className="-mx-5 flex gap-3 overflow-x-auto px-5 pb-1 no-scrollbar" role="radiogroup" aria-label="Fit">
              {ordered.map((o) => {
                const thumbs = o.itemIds.map((id) => itemById.get(id)).filter(Boolean).slice(0, 4) as WardrobeItemDoc[];
                const active = outfitId === o.id;
                return (
                  <li key={o.id} className="shrink-0">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setOutfitId(o.id)}
                      className={`block w-[132px] rounded-2xl border p-2 text-left transition-colors ${active ? 'border-white bg-white/10' : 'border-white/10 bg-white/[0.03] hover:border-white/25'}`}
                    >
                      <span className="grid aspect-square grid-cols-2 gap-1 overflow-hidden rounded-xl bg-zinc-900">
                        {thumbs.length === 0 && <span className="col-span-2 flex items-center justify-center text-zinc-700"><Shirt className="h-6 w-6" /></span>}
                        {thumbs.map((t) => (
                          <span key={t.id} className="overflow-hidden bg-zinc-800">{t.thumbnailUrl || t.imageUrl ? <img src={t.thumbnailUrl || t.imageUrl} alt="" className="h-full w-full object-cover" loading="lazy" /> : null}</span>
                        ))}
                      </span>
                      <span className="mt-2 block text-xs font-medium leading-snug text-white text-pretty">{o.name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          {wearing ? (
            <Field label="Add a note (optional)">
              {(p) => <TextArea {...p} rows={2} maxLength={240} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="I’m wearing this today 🤍" />}
            </Field>
          ) : (
            <>
              <section className="space-y-2">
                <h3 className="text-[13px] font-medium text-zinc-200">Occasion</h3>
                <div className="flex flex-wrap gap-2">
                  {occasions.map((o) => (
                    <button key={o} type="button" aria-pressed={!custom && occasion === o} onClick={() => { setCustom(false); setOccasion(o); }} className={`min-h-[44px] rounded-full border px-3.5 text-[13px] font-medium transition-colors ${!custom && occasion === o ? 'border-white bg-white text-zinc-950' : 'border-white/10 text-zinc-300 hover:border-white/25'}`}>
                      {o}
                    </button>
                  ))}
                  <button type="button" aria-pressed={custom} onClick={() => setCustom(true)} className={`min-h-[44px] rounded-full border border-dashed px-3.5 text-[13px] font-medium transition-colors ${custom ? 'border-white bg-white text-zinc-950' : 'border-white/20 text-zinc-300 hover:border-white/40'}`}>
                    + Custom
                  </button>
                </div>
                {custom && (
                  <Field label="Your occasion">
                    {(p) => <TextInput {...p} value={customOccasion} onChange={(e) => setCustomOccasion(e.target.value)} maxLength={60} placeholder="e.g. Anniversary brunch" />}
                  </Field>
                )}
              </section>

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
                    <Button size="sm" variant="ghost" className="-ml-3 mt-2" leading={<Dices className="h-4 w-4" />} onClick={shuffle}>Try another</Button>
                  </div>
                ) : (
                  <Field label="Your message" hint={`${message.length}/240. Leave it empty to send a suggested note instead.`}>
                    {(p) => <TextArea {...p} rows={3} maxLength={240} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Wear this tonight 🤍" />}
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
