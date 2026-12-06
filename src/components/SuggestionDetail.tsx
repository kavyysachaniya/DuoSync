// One outfit suggestion opened from the inbox: the recipient answers it, the sender reads the answer.
import React, { useEffect, useState } from 'react';
import { Bookmark, Clock, Heart, Shirt, ThumbsDown, AlarmClock } from 'lucide-react';
import { ApiNotification, SuggestionResponse } from '../types';
import { reminderChoices } from '../utils/remindTimes';
import { UserAvatar } from './UserAvatar';
import { Button } from './ui';

/** What the recipient taps. */
export const RESPONSE_CHOICES: { id: SuggestionResponse; label: string; icon: React.ReactNode }[] = [
  { id: 'love', label: 'Loved it ❤️', icon: <Heart className="h-4 w-4 shrink-0" /> },
  { id: 'maybe_later', label: 'Maybe later', icon: <Clock className="h-4 w-4 shrink-0" /> },
  { id: 'not_this_one', label: 'Not this one', icon: <ThumbsDown className="h-4 w-4 shrink-0" /> },
  { id: 'remind_me', label: 'Remind me again', icon: <AlarmClock className="h-4 w-4 shrink-0" /> },
];

/** How the sender reads it, after the responder's name. */
export const RESPONSE_SENTENCE: Record<SuggestionResponse, string> = {
  love: 'loved it ❤️',
  maybe_later: 'said maybe later',
  not_this_one: 'said not this one',
  remind_me: 'will decide later',
};

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

interface Props {
  n: ApiNotification;
  saving: boolean;
  sending: boolean;
  onRespond: (response: SuggestionResponse, remindAt?: Date) => void;
  onSave: () => void;
  onDeclineSave?: () => void;
  onOpenFits: (whose: 'self' | 'partner') => void;
}

export const SuggestionDetail: React.FC<Props> = ({ n, saving, sending, onRespond, onSave, onDeclineSave, onOpenFits }) => {
  const s = n.suggestion!;
  const name = n.sender?.displayName || 'Your partner';
  const sent = s.direction === 'sent';
  const wearing = s.intent === 'wearing';
  const latest = s.responses[s.responses.length - 1];
  const [choosingTime, setChoosingTime] = useState(false);
  useEffect(() => setChoosingTime(false), [n.id]);

  const headline = sent
    ? wearing ? 'Answered your fit' : s.isTemporary ? 'Answered your fit idea' : 'Answered your suggestion'
    : wearing ? 'Is wearing this' : s.isTemporary ? 'Created a fit for you' : s.ownOutfit ? 'Picked one of your fits' : 'Suggested an outfit';

  return (
    <>
      <div className="flex items-center gap-3">
        <UserAvatar name={name} size="lg" />
        <div className="min-w-0">
          <p className="font-semibold text-white break-anywhere">{name}</p>
          <p className="text-sm text-zinc-500">
            {headline}
            {s.occasion && (
              <>
                {' for '}
                <span className="text-zinc-300">{s.occasion}</span>
              </>
            )}
          </p>
        </div>
      </div>

      {sent && latest && (
        <section aria-label="Response" className="space-y-2 rounded-2xl border border-accent-500/30 bg-accent-500/10 p-4">
          <p className="text-[15px] font-semibold leading-snug text-white">
            {name} {RESPONSE_SENTENCE[latest.response]}
          </p>
          {latest.remindAt && <p className="text-xs text-zinc-300">Reminder set for {when(latest.remindAt)}</p>}
          {s.responses.length > 1 && (
            <ol aria-label="Earlier answers" className="space-y-1 border-t border-white/10 pt-2">
              {s.responses.slice(0, -1).reverse().map((r) => (
                <li key={r.createdAt} className="flex justify-between gap-3 text-xs text-zinc-400">
                  <span>{RESPONSE_CHOICES.find((c) => c.id === r.response)?.label}</span>
                  <span className="shrink-0">{when(r.createdAt)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      <figure className="space-y-1.5">
        {sent && <figcaption className="text-xs font-medium text-zinc-500">Your message · {when(s.sentAt)}</figcaption>}
        <blockquote className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-[15px] leading-relaxed text-white text-pretty">
          “{s.message}”
        </blockquote>
      </figure>

      {s.outfit ? (
        <div className="space-y-2.5">
          <p className="text-sm font-semibold text-white">{s.outfit.name}</p>
          {s.outfit.coverUrl && (
            <div className="aspect-[3/4] w-full max-w-[220px] overflow-hidden rounded-2xl border border-white/10 bg-zinc-950">
              <img src={s.outfit.coverUrl} alt={s.outfit.name} className="h-full w-full object-cover" loading="lazy" />
            </div>
          )}
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {s.outfit.items.map((it) => (
              <li key={it.id} className="overflow-hidden rounded-2xl border border-white/10 bg-black">
                <div className="aspect-[3/4] bg-zinc-900">
                  {it.thumbnailUrl ? <img src={it.thumbnailUrl} alt={it.name} className="h-full w-full object-cover" loading="lazy" /> : <div className="flex h-full items-center justify-center text-zinc-700"><Shirt className="h-8 w-8" /></div>}
                </div>
                <p className="px-2.5 py-2 text-xs text-zinc-300 leading-snug">{it.name}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm text-zinc-500">You are no longer connected to {sent ? 'this person' : 'the sender'}, so the outfit preview is unavailable.</p>
      )}

      {!sent && (
        <section aria-label="Your answer" className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            {RESPONSE_CHOICES.filter((c) => !wearing || c.id === 'love').map((c) => (
              <Button
                key={c.id}
                variant={s.reaction === c.id ? 'primary' : 'secondary'}
                className={wearing ? 'col-span-2' : ''}
                disabled={sending}
                aria-pressed={s.reaction === c.id}
                leading={c.icon}
                onClick={() => {
                  if (c.id === 'remind_me') setChoosingTime((v) => !v);
                  else {
                    setChoosingTime(false);
                    onRespond(c.id);
                  }
                }}
              >
                {c.label}
              </Button>
            ))}
          </div>
          {choosingTime && (
            <div role="group" aria-label="When to remind you" className="grid grid-cols-1 gap-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3 sm:grid-cols-3">
              {reminderChoices().map((choice) => (
                <Button
                  key={choice.id}
                  size="sm"
                  variant="secondary"
                  disabled={sending}
                  onClick={() => {
                    setChoosingTime(false);
                    onRespond('remind_me', choice.at);
                  }}
                >
                  {choice.label}
                </Button>
              ))}
            </div>
          )}
          {latest?.remindAt && <p role="status" className="text-center text-xs text-zinc-400">Reminder set for {when(latest.remindAt)}</p>}
        </section>
      )}

      <div className="grid grid-cols-2 gap-3">
        {!sent && !wearing && !s.ownOutfit && (
          <Button variant={s.isTemporary && !s.savedOutfitId ? 'primary' : 'secondary'} loading={saving} disabled={Boolean(s.savedOutfitId) || !s.outfit} leading={<Bookmark className="h-4 w-4" />} onClick={onSave}>
            {s.savedOutfitId ? 'Saved' : 'Save outfit'}
          </Button>
        )}
        {!sent && s.isTemporary && !s.savedOutfitId && onDeclineSave ? (
          <Button variant="secondary" disabled={saving || sending} onClick={onDeclineSave}>
            Don’t save
          </Button>
        ) : (
          <Button
            variant="secondary"
            className={!sent && !wearing && !s.ownOutfit ? '' : 'col-span-2'}
            leading={<Shirt className="h-4 w-4" />}
            onClick={() => onOpenFits(s.ownOutfit || Boolean(s.savedOutfitId) ? 'self' : 'partner')}
          >
            Open Fits
          </Button>
        )}
      </div>
    </>
  );
};
