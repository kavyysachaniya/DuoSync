import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlarmClock, AlertTriangle, Bell, Droplet, Heart, HeartHandshake, MessageCircleHeart, PackageMinus, Shirt, UserCheck, UserMinus } from 'lucide-react';
import { api } from '../services/apiClient';
import { ApiNotification, SuggestionResponse } from '../types';
import { list as listMotion, tween } from '../design/motion';
import { useReduced } from '../design/hooks';
import { useBackLayer } from '../design/backStack';
import { UserAvatar } from './UserAvatar';
import { Badge, Button, Sheet, Skeleton, useToast } from './ui';
import { SwipeToDelete } from './SwipeToDelete';
import { RESPONSE_CHOICES, RESPONSE_SENTENCE, SuggestionDetail } from './SuggestionDetail';

function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** Changes whenever server data changes; refetches the inbox while open. */
  syncVersion: number;
  /** Lets the shell update its badge immediately. */
  onUnreadChange: (count: number) => void;
  onSaved?: () => void;
  onOpenFits: (whose: 'self' | 'partner') => void;
}

export const NotificationInbox: React.FC<Props> = ({ open, onClose, syncVersion, onUnreadChange, onSaved, onOpenFits }) => {
  const reduced = useReduced();
  const toast = useToast();
  const [items, setItems] = useState<ApiNotification[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  /** The one row currently slid open to show Delete. */
  const [revealedId, setRevealedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.notifications.list();
      setItems(res.notifications);
      onUnreadChange(res.unreadCount);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load activity.');
    }
  }, [onUnreadChange]);

  useEffect(() => {
    if (open) void load();
    else {
      setSelectedId(null);
      setRevealedId(null);
    }
  }, [open, syncVersion, load]);

  const unread = useMemo(() => items?.filter((n) => !n.read).length ?? 0, [items]);
  const selected = items?.find((n) => n.id === selectedId) ?? null;
  // Inside one suggestion, Back returns to the activity list.
  useBackLayer(open && selectedId !== null, () => setSelectedId(null));

  const markRead = async (n: ApiNotification) => {
    if (n.read) return;
    setItems((prev) => prev?.map((x) => (x.id === n.id ? { ...x, read: true } : x)) ?? prev);
    onUnreadChange(Math.max(0, unread - 1));
    try {
      await api.notifications.markRead(n.id);
    } catch {
      void load();
    }
  };

  const remove = async (n: ApiNotification) => {
    setRevealedId(null);
    setItems((prev) => prev?.filter((x) => x.id !== n.id) ?? prev);
    if (!n.read) onUnreadChange(Math.max(0, unread - 1));
    try {
      await api.notifications.remove(n.id);
      toast('Notification deleted');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete that notification.', 'error');
      void load(); // it is still there
    }
  };

  const openRow = (n: ApiNotification) => {
    setRevealedId(null);
    void markRead(n);
    if (n.suggestion) setSelectedId(n.id);
  };

  const markAll = async () => {
    setItems((prev) => prev?.map((x) => ({ ...x, read: true })) ?? prev);
    onUnreadChange(0);
    try {
      await api.notifications.markAllRead();
    } catch {
      void load();
    }
  };

  const respond = async (n: ApiNotification, response: SuggestionResponse, remindAt?: Date) => {
    if (!n.suggestion) return;
    setSending(true);
    try {
      const res = await api.notifications.respond(n.suggestion.id, response, remindAt);
      const who = n.sender?.displayName || 'your partner';
      toast(res.duplicate ? 'You already gave that answer' : response === 'remind_me' ? 'Reminder set' : `Sent to ${who}`);
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not send your answer.', 'error');
      void load();
    } finally {
      setSending(false);
    }
  };

  const save = async (n: ApiNotification) => {
    if (!n.suggestion) return;
    setBusy(true);
    try {
      const res = await api.notifications.saveSuggestion(n.suggestion.id);
      toast(res.already ? 'Already saved to your Fits' : 'Saved to your Fits');
      onSaved?.();
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save this outfit.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const declineSave = async (n: ApiNotification) => {
    setSelectedId(null);
    setRevealedId(null);
    setItems((prev) => prev?.filter((x) => x.id !== n.id) ?? prev);
    if (!n.read) onUnreadChange(Math.max(0, unread - 1));
    try {
      await api.notifications.remove(n.id);
      toast('Not saved');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not dismiss that notification.', 'error');
      void load();
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="lg"
      eyebrow="Activity"
      title={!selected ? 'Notifications' : selected.type === 'outfit_response' ? 'Response' : selected.type === 'outfit_reminder' ? 'Reminder' : selected.suggestion?.intent === 'wearing' ? 'Today’s fit' : 'Outfit suggestion'}
      footer={
        !selected && unread > 0 ? (
          <Button variant="secondary" block onClick={markAll}>Mark all as read</Button>
        ) : selected ? (
          <Button variant="ghost" block onClick={() => setSelectedId(null)}>Back to activity</Button>
        ) : undefined
      }
    >
      <AnimatePresence mode="wait" initial={false}>
        {selected && selected.suggestion ? (
          <motion.div key="detail" initial={{ opacity: 0, x: reduced ? 0 : 16 }} animate={{ opacity: 1, x: 0, transition: tween.base }} exit={{ opacity: 0, transition: tween.fast }} className="space-y-4">
            <SuggestionDetail
              n={selected}
              saving={busy}
              sending={sending}
              onRespond={(response, remindAt) => void respond(selected, response, remindAt)}
              onSave={() => void save(selected)}
              onDeclineSave={() => void declineSave(selected)}
              onOpenFits={(whose) => {
                onClose();
                onOpenFits(whose);
              }}
            />
          </motion.div>
        ) : (
          <motion.div key="list" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: tween.base }} exit={{ opacity: 0, transition: tween.fast }}>
            {items === null && !loadError && (
              <div className="space-y-3" aria-busy>
                {[0, 1, 2].map((i) => <Skeleton key={i} className="h-20" />)}
              </div>
            )}
            {loadError && <p role="alert" className="rounded-2xl border border-rose-500/25 bg-rose-500/10 p-4 text-sm text-rose-200">{loadError}</p>}
            {items && items.length === 0 && (
              <div className="flex flex-col items-center gap-3 py-14 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white/[0.05]"><Bell className="h-6 w-6 text-zinc-500" /></span>
                <p className="text-base font-semibold text-white">You’re all caught up</p>
                <p className="max-w-[18rem] text-sm leading-relaxed text-zinc-500">Outfit ideas from your partner and reminders about your products will show up here.</p>
              </div>
            )}
            {items && items.length > 0 && (
              <motion.ul variants={listMotion.container} initial="hidden" animate="show" className="-mx-2 divide-y divide-white/[0.06]">
                <AnimatePresence initial={false}>
                  {items.map((n) => (
                    <motion.li key={n.id} custom={reduced} variants={listMotion.item} exit={{ opacity: 0, height: 0, overflow: 'hidden', transition: tween.fast }}>
                      <SwipeToDelete label="Delete notification" revealed={revealedId === n.id} onRevealChange={(v) => setRevealedId(v ? n.id : null)} onDelete={() => void remove(n)}>
                        <Row n={n} onClick={() => openRow(n)} />
                      </SwipeToDelete>
                    </motion.li>
                  ))}
                </AnimatePresence>
              </motion.ul>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </Sheet>
  );
};

const Row: React.FC<{ n: ApiNotification; onClick: () => void }> = ({ n, onClick }) => {
  const { icon, title, body, tone } = describe(n);
  const thumbs = n.suggestion?.outfit?.items ?? [];
  return (
    <button type="button" onClick={onClick} className="flex w-full min-h-[72px] items-start gap-3 rounded-2xl px-2 py-3 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.07]">
      <span className="relative mt-0.5 shrink-0">
        {n.sender && n.type.startsWith('outfit_') ? (
          <UserAvatar name={n.sender.displayName} size="lg" />
        ) : (
          <span className={`flex h-12 w-12 items-center justify-center rounded-full ${tone}`}>{icon}</span>
        )}
        {!n.read && <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-[#0A0A0F] bg-sky-400" aria-label="Unread" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={`text-[15px] leading-snug text-pretty ${n.read ? 'font-medium text-zinc-300' : 'font-semibold text-white'}`}>{title}</span>
          <span className="shrink-0 text-xs text-zinc-500">{timeAgo(n.createdAt)}</span>
        </span>
        <span className="mt-0.5 block text-sm leading-snug text-zinc-400 text-pretty">{body}</span>
        {n.suggestion && n.type.startsWith('outfit_') && (
          <span className="mt-2 flex flex-wrap items-center gap-2">
            {/* A response or a reminder is labelled, so it never reads as a new suggestion. */}
            {n.type === 'outfit_response' && <Badge tone="info"><MessageCircleHeart className="h-3 w-3" /> Response</Badge>}
            {n.type === 'outfit_reminder' && <Badge tone="warning"><AlarmClock className="h-3 w-3" /> Reminder</Badge>}
            {n.suggestion.occasion && <Badge tone="neutral">{n.suggestion.occasion}</Badge>}
            {n.type === 'outfit_suggestion' && n.suggestion.reaction && n.suggestion.reaction !== 'like' && (
              <Badge tone="neutral">{RESPONSE_CHOICES.find((c) => c.id === n.suggestion!.reaction)?.label}</Badge>
            )}
            {n.suggestion.savedOutfitId && n.type === 'outfit_suggestion' && <Badge tone="success">Saved</Badge>}
            <span className="ml-auto flex -space-x-2">
              {thumbs.slice(0, 3).map((t) => (
                <span key={t.id} className="h-9 w-9 overflow-hidden rounded-lg border-2 border-[#0A0A0F] bg-zinc-900">
                  {t.thumbnailUrl ? <img src={t.thumbnailUrl} alt="" className="h-full w-full object-cover" loading="lazy" /> : null}
                </span>
              ))}
            </span>
          </span>
        )}
      </span>
    </button>
  );
};

function describe(n: ApiNotification): { icon: React.ReactNode; title: string; body: string; tone: string } {
  const p = n.payload || {};
  const who = n.sender?.displayName || p.senderName || 'Your partner';
  switch (n.type) {
    case 'outfit_suggestion':
      return {
        icon: <Shirt className="h-5 w-5" />,
        title:
          n.suggestion?.intent === 'wearing'
            ? `${who} is wearing this`
            : n.suggestion?.isTemporary
            ? `${who} created a fit for you`
            : `${who} wants you to wear this`,
        body: n.suggestion ? `“${n.suggestion.message}”` : 'Outfit suggestion',
        tone: 'bg-white/10 text-white',
      };
    case 'outfit_response': {
      const response = (n.suggestion?.responses.at(-1)?.response ?? p.response) as SuggestionResponse;
      return {
        icon: <MessageCircleHeart className="h-5 w-5" />,
        title: `${who} ${RESPONSE_SENTENCE[response] ?? 'answered'}`,
        body: n.suggestion ? `To “${n.suggestion.message}”` : 'Answer to your outfit suggestion',
        tone: 'bg-white/10 text-white',
      };
    }
    case 'outfit_reminder':
      return {
        icon: <AlarmClock className="h-5 w-5" />,
        title: `Reminder: ${who}’s fit is waiting`,
        body: n.suggestion ? `“${n.suggestion.message}”` : 'Outfit suggestion',
        tone: 'bg-white/10 text-white',
      };
    case 'partner_joined':
      return { icon: <UserCheck className="h-5 w-5" />, title: `${p.displayName || who} joined your space`, body: 'You can now view each other’s dashboards.', tone: 'bg-emerald-500/15 text-emerald-300' };
    case 'partner_left':
      return { icon: <UserMinus className="h-5 w-5" />, title: 'Your partner left the space', body: 'Everyone keeps their own data. Invite someone new any time.', tone: 'bg-zinc-500/15 text-zinc-300' };
    case 'inventory_low':
      return { icon: <PackageMinus className="h-5 w-5" />, title: `${p.productName || 'A product'} has no backup`, body: 'Your last bottle is finished. Time to restock?', tone: 'bg-amber-500/15 text-amber-300' };
    case 'product_expiring':
      return {
        icon: <AlertTriangle className="h-5 w-5" />,
        title: p.expired ? `${p.productName || 'A product'} has expired` : `${p.productName || 'A product'} expires soon`,
        body: p.expiryOn ? `Expiry date: ${p.expiryOn}` : '',
        tone: p.expired ? 'bg-rose-500/15 text-rose-300' : 'bg-amber-500/15 text-amber-300',
      };
    case 'partner_cycle_alert':
      return {
        icon: <Droplet className="h-5 w-5" />,
        title: `${who} ${p.headline || 'updated her cycle'}`,
        body: p.detail || 'Open Health Dashboard to view her cycle and send care.',
        tone: 'bg-rose-500/15 text-rose-300',
      };
    case 'cycle_care_checkin':
      return {
        icon: <Heart className="h-5 w-5" />,
        title: `${who} sent a care check-in`,
        body: p.message || 'Thinking of you today.',
        tone: 'bg-rose-500/15 text-rose-300',
      };
    default:
      return { icon: <HeartHandshake className="h-5 w-5" />, title: 'Update', body: '', tone: 'bg-white/10 text-white' };
  }
}
