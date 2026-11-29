import React, { useCallback, useEffect, useState } from 'react';
import { Dices, Send, Shirt } from 'lucide-react';
import { api } from '../services/apiClient';
import { OCCASIONS, OutfitDoc, WardrobeItemDoc } from '../types';
import { Button, Field, InlineError, Sheet, TextArea, TextInput, useToast } from './ui';

interface Props {
  open: boolean;
  onClose: () => void;
  partnerName: string;
  outfits: OutfitDoc[];
  items: WardrobeItemDoc[];
  initialOutfitId?: string | null;
}

/**
 * Pick one of your outfits, an occasion and a message, then send it to your partner.
 * The recipient is always your workspace partner and is decided by the server; it is not a field here.
 */
export const SuggestOutfitSheet: React.FC<Props> = ({ open, onClose, partnerName, outfits, items, initialOutfitId }) => {
  const toast = useToast();
  const [outfitId, setOutfitId] = useState<string | null>(initialOutfitId ?? null);
  const [occasion, setOccasion] = useState<string>('Date Night');
  const [custom, setCustom] = useState(false);
  const [customOccasion, setCustomOccasion] = useState('');
  const [mode, setMode] = useState<'suggested' | 'own'>('suggested');
  const [message, setMessage] = useState('');
  const [template, setTemplate] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveOccasion = (custom ? customOccasion : occasion).trim();

  useEffect(() => {
    if (open) {
      setOutfitId(initialOutfitId ?? outfits[0]?.id ?? null);
      setError(null);
      setMessage('');
      setMode('suggested');
    }
  }, [open, initialOutfitId, outfits]);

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
    if (open && mode === 'suggested') void shuffle();
  }, [open, mode, shuffle]);

  const send = async () => {
    setError(null);
    if (!outfitId) return setError('Choose an outfit to send.');
    if (!effectiveOccasion) return setError('Choose or type an occasion.');
    setBusy(true);
    try {
      const own = mode === 'own' && message.trim();
      const res = await api.notifications.suggestOutfit({
        outfitId,
        occasion: effectiveOccasion,
        ...(own ? { message: message.trim() } : template ? { templateId: template.id } : {}),
      });
      toast(res.duplicate ? 'Already sent a moment ago' : `Sent to ${partnerName}`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send this suggestion.');
    } finally {
      setBusy(false);
    }
  };

  const itemById = new Map(items.map((i) => [i.id, i]));

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="lg"
      eyebrow="Fits"
      title={`Suggest an outfit to ${partnerName}`}
      description="They will get a notification with your pick and a note."
      dismissible={!busy}
      footer={
        <Button block loading={busy} leading={<Send className="h-4 w-4" />} disabled={outfits.length === 0} onClick={send}>
          Send suggestion
        </Button>
      }
    >
      {outfits.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center">
          <Shirt className="h-8 w-8 text-zinc-600" />
          <p className="text-sm text-zinc-400 leading-relaxed">Create an outfit in your Fits first, then you can suggest it.</p>
        </div>
      ) : (
        <>
          <section className="space-y-2">
            <h3 className="text-[13px] font-medium text-zinc-200">Outfit</h3>
            <ul className="-mx-5 flex gap-3 overflow-x-auto px-5 pb-1 no-scrollbar" role="radiogroup" aria-label="Outfit">
              {outfits.map((o) => {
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

          <section className="space-y-2">
            <h3 className="text-[13px] font-medium text-zinc-200">Occasion</h3>
            <div className="flex flex-wrap gap-2">
              {OCCASIONS.map((o) => (
                <button key={o} type="button" aria-pressed={!custom && occasion === o} onClick={() => { setCustom(false); setOccasion(o); }} className={`min-h-[40px] rounded-full border px-3.5 text-[13px] font-medium transition-colors ${!custom && occasion === o ? 'border-white bg-white text-zinc-950' : 'border-white/10 text-zinc-300 hover:border-white/25'}`}>
                  {o}
                </button>
              ))}
              <button type="button" aria-pressed={custom} onClick={() => setCustom(true)} className={`min-h-[40px] rounded-full border border-dashed px-3.5 text-[13px] font-medium transition-colors ${custom ? 'border-white bg-white text-zinc-950' : 'border-white/20 text-zinc-300 hover:border-white/40'}`}>
                + Custom
              </button>
            </div>
            {custom && (
              <Field label="Your occasion">
                {(p) => <TextInput {...p} value={customOccasion} onChange={(e) => setCustomOccasion(e.target.value)} maxLength={60} placeholder="e.g. Anniversary brunch" autoFocus />}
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
          <InlineError message={error} />
        </>
      )}
    </Sheet>
  );
};
