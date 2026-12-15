import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlarmClock,
  AlertTriangle,
  ArrowLeft,
  Bell,
  ChevronRight,
  Droplet,
  Heart,
  HeartHandshake,
  MessageCircle,
  MessageCircleHeart,
  PackageMinus,
  Send,
  Shirt,
  UserCheck,
  UserMinus,
  X,
} from 'lucide-react';
import { api } from '../services/apiClient';
import type { ApiNotification, ChatMessageDoc, ChatThreadSummary, SuggestionResponse } from '../types';
import { list as listMotion, spring, tween } from '../design/motion';
import { useReduced, useScrollLock } from '../design/hooks';
import { useBackLayer } from '../design/backStack';
import { UserAvatar } from './UserAvatar';
import { Badge, Button, Skeleton, useToast } from './ui';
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
  currentUserId: string;
  onClose: () => void;
  /** Changes whenever server data changes; refetches the inbox while open. */
  syncVersion: number;
  /** Lets the shell update its badge immediately. */
  onUnreadChange: (count: number) => void;
  onSaved?: () => void;
  onOpenFits: (whose: 'self' | 'partner') => void;
  onOpenHealth?: (whose?: 'self' | 'partner') => void;
  onOpenSkinProduct?: (productId?: string) => void;
}

type InboxTab = 'activity' | 'chats';

interface ActiveThreadState {
  id: string | null; // null only when replying to a legacy unthreaded care notification
  title: string;
  partnerName: string;
  seedMessage?: string;
  seedSenderId?: string;
  sourceNotificationId?: string;
}

export const NotificationInbox: React.FC<Props> = ({
  open,
  currentUserId,
  onClose,
  syncVersion,
  onUnreadChange,
  onSaved,
  onOpenFits,
  onOpenHealth,
  onOpenSkinProduct,
}) => {
  const reduced = useReduced();
  const toast = useToast();

  const [tab, setTab] = useState<InboxTab>('activity');
  const [items, setItems] = useState<ApiNotification[] | null>(null);
  const [threads, setThreads] = useState<ChatThreadSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Active subviews inside the full-screen Notification Centre
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [cycleAlertNotif, setCycleAlertNotif] = useState<ApiNotification | null>(null);
  const [activeThread, setActiveThread] = useState<ActiveThreadState | null>(null);
  const [threadMessages, setThreadMessages] = useState<ChatMessageDoc[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);

  // Reply / composer state
  const [replyDraft, setReplyDraft] = useState('');
  const [replySending, setReplySending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [revealedId, setRevealedId] = useState<string | null>(null);

  // Swipe-right gesture state for smooth horizontal back / dismiss
  const [swipeDx, setSwipeDx] = useState(0);
  const swipeStartRef = useRef<{ x: number; y: number; active: boolean } | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useScrollLock(open);

  const load = useCallback(async () => {
    try {
      const [inboxRes, threadRes] = await Promise.all([
        api.notifications.list(),
        api.notifications.listThreads().catch(() => ({ threads: [] as ChatThreadSummary[] })),
      ]);
      setItems(inboxRes.notifications);
      setThreads(threadRes.threads);
      onUnreadChange(inboxRes.unreadCount);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load notifications.');
    }
  }, [onUnreadChange]);

  const loadThread = useCallback(
    async (threadId: string, silent = false) => {
      if (!silent) setThreadLoading(true);
      try {
        const res = await api.notifications.getThread(threadId);
        setThreadMessages(res.messages);
        if (!silent) {
          void load();
        }
      } catch (err) {
        if (!silent) toast(err instanceof Error ? err.message : 'Could not load conversation.', 'error');
      } finally {
        if (!silent) setThreadLoading(false);
      }
    },
    [load, toast]
  );

  useEffect(() => {
    if (open) {
      void load();
      if (activeThread?.id) {
        void loadThread(activeThread.id, true);
      }
    } else {
      setSelectedId(null);
      setCycleAlertNotif(null);
      setActiveThread(null);
      setThreadMessages([]);
      setReplyDraft('');
      setRevealedId(null);
      setSwipeDx(0);
      setTab('activity');
    }
  }, [open, syncVersion, load, activeThread?.id, loadThread]);

  useEffect(() => {
    if (activeThread && threadMessages.length > 0) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeThread, threadMessages.length]);

  const unread = useMemo(() => items?.filter((n) => !n.read).length ?? 0, [items]);
  const chatUnread = useMemo(() => (threads ?? []).reduce((s, t) => s + t.unreadCount, 0), [threads]);
  const selected = items?.find((n) => n.id === selectedId) ?? null;

  const isInDetail = Boolean(selected || activeThread || cycleAlertNotif);

  const leaveDetail = useCallback(() => {
    setSelectedId(null);
    setCycleAlertNotif(null);
    setActiveThread(null);
    setThreadMessages([]);
    setReplyDraft('');
  }, []);

  // Back button closes current detail view first, then full-screen inbox.
  useBackLayer(open && !isInDetail, onClose);
  useBackLayer(open && isInDetail, leaveDetail);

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
      void load();
    }
  };

  const openChatThread = (t: ChatThreadSummary) => {
    setReplyDraft('');
    setActiveThread({
      id: t.id,
      title: t.title || 'Chat',
      partnerName: t.partnerName,
    });
    void loadThread(t.id);
  };

  const openRow = (n: ApiNotification) => {
    setRevealedId(null);
    void markRead(n);

    if (n.suggestion) {
      setSelectedId(n.id);
      return;
    }

    if (n.type === 'cycle_care_checkin' || n.type === 'thread_message') {
      const p = n.payload || {};
      const who = n.sender?.displayName || p.senderName || 'Your partner';
      const resolvedThreadId = n.threadId || p.threadId || null;
      setReplyDraft('');
      if (resolvedThreadId) {
        setActiveThread({
          id: resolvedThreadId,
          title: p.threadTitle || 'Period Care Note',
          partnerName: who,
        });
        void loadThread(resolvedThreadId);
      } else {
        setActiveThread({
          id: null,
          title: 'Period Care Note',
          partnerName: who,
          seedMessage: p.message || 'Thinking of you today.',
          seedSenderId: n.sender?.userId,
          sourceNotificationId: n.id,
        });
        setThreadMessages([]);
      }
      return;
    }

    if (n.type === 'partner_cycle_alert') {
      setReplyDraft('');
      setCycleAlertNotif(n);
      return;
    }

    if (n.type === 'inventory_low' || n.type === 'product_expiring') {
      onClose();
      onOpenSkinProduct?.(n.payload?.productId);
      return;
    }

    if (n.type === 'outfit_suggestion' || n.type === 'outfit_reminder' || n.type === 'outfit_response') {
      onClose();
      onOpenFits('self');
    }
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

  const handleSendThreadReply = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = replyDraft.trim();
    if (!text || replySending) return;
    setReplySending(true);
    try {
      if (activeThread?.id) {
        const res = await api.notifications.sendThreadMessage(activeThread.id, text);
        setThreadMessages((prev) => [...prev, res.message]);
      } else if (activeThread) {
        const created = await api.notifications.createThread({
          topicType: 'care_checkin',
          title: activeThread.title,
          seedMessage: activeThread.seedMessage,
          seedSenderId: activeThread.seedSenderId,
          initialMessage: text,
          sourceNotificationId: activeThread.sourceNotificationId,
        });
        setActiveThread((prev) => (prev ? { ...prev, id: created.threadId } : prev));
        await loadThread(created.threadId);
      } else if (cycleAlertNotif) {
        const p = cycleAlertNotif.payload || {};
        const who = cycleAlertNotif.sender?.displayName || p.senderName || 'Your partner';
        const created = await api.notifications.createThread({
          topicType: 'care_checkin',
          title: 'Cycle Care Chat',
          contextRef: p.date || '',
          initialMessage: text,
        });
        setCycleAlertNotif(null);
        setActiveThread({ id: created.threadId, title: 'Cycle Care Chat', partnerName: who });
        await loadThread(created.threadId);
      }
      setReplyDraft('');
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not send message.', 'error');
    } finally {
      setReplySending(false);
    }
  };

  const handleStartNewChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = replyDraft.trim();
    if (!text || replySending) return;
    setReplySending(true);
    try {
      const created = await api.notifications.createThread({
        topicType: 'general',
        title: 'Partner Chat',
        initialMessage: text,
      });
      setReplyDraft('');
      setActiveThread({
        id: created.threadId,
        title: 'Partner Chat',
        partnerName: threads?.[0]?.partnerName || 'Partner',
      });
      await loadThread(created.threadId);
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not start conversation.', 'error');
    } finally {
      setReplySending(false);
    }
  };

  // Edge / gentle right-swipe handler (safe alongside vertical scroll & left-swipe row delete)
  const onTouchStart = (e: React.TouchEvent) => {
    if (revealedId || e.touches.length !== 1) return;
    const t = e.touches[0];
    // Start tracking from left edge OR inside detail views cleanly
    if (t.clientX <= 48 || isInDetail) {
      swipeStartRef.current = { x: t.clientX, y: t.clientY, active: true };
    } else {
      swipeStartRef.current = null;
    }
  };

  const onTouchMove = (e: React.TouchEvent) => {
    const start = swipeStartRef.current;
    if (!start?.active || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - start.x;
    const dy = Math.abs(e.touches[0].clientY - start.y);
    if (dy > 36 && dx < 28) {
      swipeStartRef.current = null;
      setSwipeDx(0);
      return;
    }
    if (dx > 8) {
      setSwipeDx(Math.min(dx, 260));
    }
  };

  const onTouchEnd = () => {
    if (swipeDx > 82) {
      if (isInDetail) leaveDetail();
      else onClose();
    }
    swipeStartRef.current = null;
    setSwipeDx(0);
  };

  if (typeof document === 'undefined') return null;

  const headerTitle = activeThread
    ? activeThread.partnerName
    : cycleAlertNotif
      ? 'Cycle Update'
      : selected
        ? selected.type === 'outfit_response'
          ? 'Response'
          : selected.type === 'outfit_reminder'
            ? 'Reminder'
            : selected.suggestion?.intent === 'wearing'
              ? 'Today’s fit'
              : 'Outfit suggestion'
        : 'Notifications';

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="notification-centre"
          role="dialog"
          aria-modal="true"
          aria-label="Notification Centre"
          initial={{ opacity: 0, x: reduced ? 0 : '100%' }}
          animate={{ opacity: 1, x: swipeDx }}
          exit={{ opacity: 0, x: reduced ? 0 : '100%' }}
          transition={swipeDx > 0 ? { duration: 0 } : spring.sheet}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          className="fixed inset-0 z-50 bg-black text-zinc-100 flex flex-col overflow-hidden"
          style={{ paddingTop: 'var(--sat)', paddingBottom: 'var(--sab)' }}
        >
          {/* Top Bar */}
          <header className="shrink-0 h-14 px-3 sm:px-6 border-b border-white/[0.08] bg-black/95 backdrop-blur-md flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={isInDetail ? leaveDetail : onClose}
                aria-label={isInDetail ? 'Back to notifications' : 'Close notifications'}
                className="hit-44 w-10 h-10 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] flex items-center justify-center text-zinc-200 hover:text-white transition-colors cursor-pointer shrink-0"
              >
                {isInDetail ? <ArrowLeft className="w-4 h-4" /> : <X className="w-4 h-4" />}
              </button>
              <div className="min-w-0">
                <h2 className="text-base font-bold font-display text-white tracking-tight truncate">
                  {headerTitle}
                </h2>
                {activeThread && (
                  <p className="text-[11px] text-zinc-400 truncate">{activeThread.title}</p>
                )}
              </div>
            </div>

            {!isInDetail && tab === 'activity' && unread > 0 && (
              <button
                type="button"
                onClick={() => void markAll()}
                className="hit-44 px-3 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-zinc-200 transition-colors cursor-pointer shrink-0"
              >
                Mark all read
              </button>
            )}
          </header>

          {/* Segmented Switch: Activity | Chats (visible on root list) */}
          {!isInDetail && (
            <div className="shrink-0 px-4 py-2.5 border-b border-white/[0.06] bg-black">
              <div className="mx-auto max-w-xl relative grid grid-cols-2 items-center p-1 rounded-full bg-[#0A0A0F] border border-white/10">
                <motion.div
                  initial={false}
                  className="absolute top-1 bottom-1 rounded-full bg-white pointer-events-none"
                  style={{ width: 'calc((100% - 8px) / 2)', left: '4px' }}
                  animate={{ x: tab === 'activity' ? '0%' : '100%' }}
                  transition={spring.pill}
                />
                <button
                  type="button"
                  onClick={() => setTab('activity')}
                  className={`relative z-10 h-9 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    tab === 'activity' ? 'text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Bell className="w-3.5 h-3.5" />
                  <span>Activity</span>
                  {unread > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold leading-none ${
                        tab === 'activity' ? 'bg-zinc-950/15 text-zinc-950' : 'bg-rose-500 text-white'
                      }`}
                    >
                      {unread}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setTab('chats')}
                  className={`relative z-10 h-9 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    tab === 'chats' ? 'text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Chats</span>
                  {chatUnread > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold leading-none ${
                        tab === 'chats' ? 'bg-zinc-950/15 text-zinc-950' : 'bg-rose-500 text-white'
                      }`}
                    >
                      {chatUnread}
                    </span>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Main Content Body */}
          <main className="flex-1 overflow-y-auto px-4 py-4">
            <div className="mx-auto max-w-xl h-full">
              <AnimatePresence mode="wait" initial={false}>
                {activeThread ? (
                  <motion.div
                    key={`thread-${activeThread.id ?? 'legacy'}`}
                    initial={{ opacity: 0, x: reduced ? 0 : 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: reduced ? 0 : -12 }}
                    transition={tween.base}
                    className="flex flex-col min-h-full justify-between gap-4"
                  >
                    <div className="space-y-3 pb-2">
                      {threadLoading ? (
                        <div className="space-y-2.5">
                          <Skeleton className="h-14 w-3/4 rounded-2xl" />
                          <Skeleton className="h-14 w-2/3 ml-auto rounded-2xl" />
                        </div>
                      ) : activeThread.id === null && activeThread.seedMessage ? (
                        <div className="flex justify-start">
                          <div className="max-w-[82%] rounded-2xl rounded-tl-md bg-[#12121a] border border-white/[0.08] px-3.5 py-2.5 space-y-1">
                            <p className="text-[11px] font-semibold text-rose-300">{activeThread.partnerName}</p>
                            <p className="text-sm text-white leading-relaxed">{activeThread.seedMessage}</p>
                          </div>
                        </div>
                      ) : threadMessages.length === 0 ? (
                        <p className="py-12 text-center text-xs text-zinc-500">
                          No messages yet — write your reply below.
                        </p>
                      ) : (
                        threadMessages.map((m) => {
                          const mine = m.senderId === currentUserId;
                          return (
                            <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                              <div
                                className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 space-y-1 ${
                                  mine
                                    ? 'rounded-tr-md bg-rose-500/20 border border-rose-400/35 text-white'
                                    : 'rounded-tl-md bg-[#111118] border border-white/[0.08] text-zinc-100'
                                }`}
                              >
                                <p className="text-sm leading-relaxed break-words">{m.body}</p>
                                <p className="text-[10px] font-mono text-zinc-400 text-right">
                                  {mine ? 'You' : m.senderName} · {timeAgo(m.createdAt)}
                                </p>
                              </div>
                            </div>
                          );
                        })
                      )}
                      <div ref={chatEndRef} />
                    </div>
                  </motion.div>
                ) : cycleAlertNotif ? (
                  <motion.div
                    key="cycle-alert-detail"
                    initial={{ opacity: 0, x: reduced ? 0 : 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: reduced ? 0 : -12 }}
                    transition={tween.base}
                    className="space-y-4"
                  >
                    <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-5 space-y-3">
                      <div className="flex items-center gap-3">
                        <span className="h-11 w-11 rounded-2xl bg-rose-500/15 border border-rose-400/30 flex items-center justify-center text-rose-300 shrink-0">
                          <Droplet className="w-5 h-5" />
                        </span>
                        <div>
                          <p className="text-sm font-bold text-white">
                            {cycleAlertNotif.sender?.displayName || cycleAlertNotif.payload?.senderName || 'Your partner'}{' '}
                            {cycleAlertNotif.payload?.headline || 'updated her cycle'}
                          </p>
                          <p className="text-xs text-zinc-400">{timeAgo(cycleAlertNotif.createdAt)}</p>
                        </div>
                      </div>
                      <p className="text-sm text-zinc-200 leading-relaxed">
                        {cycleAlertNotif.payload?.detail || 'Check in on how she is feeling today.'}
                      </p>
                      <div className="pt-1 flex gap-2">
                        <Button
                          block
                          variant="secondary"
                          onClick={() => {
                            onClose();
                            onOpenHealth?.('partner');
                          }}
                        >
                          Open Partner Cycle
                        </Button>
                      </div>
                    </div>

                    <form
                      onSubmit={(e) => void handleSendThreadReply(e)}
                      className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3"
                    >
                      <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                        <Heart className="w-3.5 h-3.5 text-rose-400" />
                        <span>Reply with a Personal Care Note</span>
                      </p>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          maxLength={500}
                          value={replyDraft}
                          onChange={(e) => setReplyDraft(e.target.value)}
                          placeholder="Write something caring..."
                          className="flex-1 h-11 rounded-xl bg-black border border-white/10 px-3 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-rose-400/60"
                        />
                        <Button type="submit" loading={replySending} disabled={!replyDraft.trim()}>
                          Send
                        </Button>
                      </div>
                    </form>
                  </motion.div>
                ) : selected && selected.suggestion ? (
                  <motion.div
                    key="suggestion-detail"
                    initial={{ opacity: 0, x: reduced ? 0 : 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: reduced ? 0 : -12 }}
                    transition={tween.base}
                    className="space-y-4"
                  >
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
                ) : tab === 'chats' ? (
                  <motion.div
                    key="chats-list"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={tween.fast}
                    className="space-y-4"
                  >
                    <form
                      onSubmit={(e) => void handleStartNewChat(e)}
                      className="rounded-2xl bg-[#0A0A0F] border border-white/[0.08] p-3 flex items-center gap-2"
                    >
                      <input
                        type="text"
                        maxLength={500}
                        value={replyDraft}
                        onChange={(e) => setReplyDraft(e.target.value)}
                        placeholder="Start a new chat with your partner..."
                        className="flex-1 h-10 rounded-xl bg-black border border-white/10 px-3 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
                      />
                      <Button type="submit" size="sm" loading={replySending} disabled={!replyDraft.trim()}>
                        Send
                      </Button>
                    </form>

                    {!threads || threads.length === 0 ? (
                      <div className="flex flex-col items-center gap-3 py-16 text-center">
                        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white/[0.05]">
                          <MessageCircle className="h-6 w-6 text-zinc-500" />
                        </span>
                        <p className="text-base font-semibold text-white">No conversations yet</p>
                        <p className="max-w-[18rem] text-sm leading-relaxed text-zinc-500">
                          Care check-in replies and partner chats will appear here.
                        </p>
                      </div>
                    ) : (
                      <ul className="divide-y divide-white/[0.06]">
                        {threads.map((t) => (
                          <li key={t.id}>
                            <button
                              type="button"
                              onClick={() => openChatThread(t)}
                              className="flex w-full min-h-[72px] items-center gap-3 rounded-2xl px-2 py-3 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.07] cursor-pointer"
                            >
                              <UserAvatar name={t.partnerName} size="lg" />
                              <span className="min-w-0 flex-1">
                                <span className="flex items-baseline justify-between gap-2">
                                  <span className="text-sm font-semibold text-white truncate">
                                    {t.title} · {t.partnerName}
                                  </span>
                                  <span className="shrink-0 text-xs text-zinc-500">{timeAgo(t.lastMessageAt)}</span>
                                </span>
                                <span className="mt-0.5 block text-xs text-zinc-400 truncate">
                                  {t.lastSenderId === currentUserId ? 'You: ' : ''}
                                  {t.lastMessage || 'Open conversation'}
                                </span>
                              </span>
                              {t.unreadCount > 0 ? (
                                <span className="h-2.5 w-2.5 rounded-full bg-rose-500 shrink-0" />
                              ) : (
                                <ChevronRight className="w-4 h-4 text-zinc-600 shrink-0" />
                              )}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </motion.div>
                ) : (
                  <motion.div
                    key="activity-list"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={tween.fast}
                  >
                    {items === null && !loadError && (
                      <div className="space-y-3" aria-busy>
                        {[0, 1, 2, 3].map((i) => (
                          <Skeleton key={i} className="h-20" />
                        ))}
                      </div>
                    )}
                    {loadError && (
                      <p role="alert" className="rounded-2xl border border-rose-500/25 bg-rose-500/10 p-4 text-sm text-rose-200">
                        {loadError}
                      </p>
                    )}
                    {items && items.length === 0 && (
                      <div className="flex flex-col items-center gap-3 py-16 text-center">
                        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white/[0.05]">
                          <Bell className="h-6 w-6 text-zinc-500" />
                        </span>
                        <p className="text-base font-semibold text-white">You’re all caught up</p>
                        <p className="max-w-[18rem] text-sm leading-relaxed text-zinc-500">
                          Care messages, cycle updates, fit ideas, and product reminders appear here.
                        </p>
                      </div>
                    )}
                    {items && items.length > 0 && (
                      <motion.ul variants={listMotion.container} initial="hidden" animate="show" className="divide-y divide-white/[0.06]">
                        <AnimatePresence initial={false}>
                          {items.map((n) => (
                            <motion.li
                              key={n.id}
                              custom={reduced}
                              variants={listMotion.item}
                              exit={{ opacity: 0, height: 0, overflow: 'hidden', transition: tween.fast }}
                            >
                              <SwipeToDelete
                                label="Delete notification"
                                revealed={revealedId === n.id}
                                onRevealChange={(v) => setRevealedId(v ? n.id : null)}
                                onDelete={() => void remove(n)}
                              >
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
            </div>
          </main>

          {/* Sticky Chat Reply Input when inside an active Thread */}
          {activeThread && (
            <form
              onSubmit={(e) => void handleSendThreadReply(e)}
              className="shrink-0 border-t border-white/[0.08] bg-black/95 px-3 sm:px-6 py-2.5"
            >
              <div className="mx-auto max-w-xl flex items-center gap-2">
                <input
                  type="text"
                  maxLength={500}
                  value={replyDraft}
                  onChange={(e) => setReplyDraft(e.target.value)}
                  placeholder={`Reply to ${activeThread.partnerName}...`}
                  className="flex-1 h-11 rounded-full bg-[#0A0A0F] border border-white/12 px-4 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-rose-400/60"
                />
                <button
                  type="submit"
                  disabled={replySending || !replyDraft.trim()}
                  aria-label="Send reply"
                  className="hit-44 w-11 h-11 rounded-full bg-rose-500 hover:bg-rose-400 disabled:opacity-40 text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </form>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

const Row: React.FC<{ n: ApiNotification; onClick: () => void }> = ({ n, onClick }) => {
  const { icon, title, body, actionHint, tone } = describe(n);
  const thumbs = n.suggestion?.outfit?.items ?? [];
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full min-h-[72px] items-start gap-3 rounded-2xl px-2 py-3 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.07] cursor-pointer"
    >
      <span className="relative mt-0.5 shrink-0">
        {n.sender && (n.type.startsWith('outfit_') || n.type === 'cycle_care_checkin' || n.type === 'thread_message') ? (
          <UserAvatar name={n.sender.displayName} size="lg" />
        ) : (
          <span className={`flex h-12 w-12 items-center justify-center rounded-full ${tone}`}>{icon}</span>
        )}
        {!n.read && <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-black bg-sky-400" aria-label="Unread" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={`text-[15px] leading-snug text-pretty ${n.read ? 'font-medium text-zinc-300' : 'font-semibold text-white'}`}>{title}</span>
          <span className="shrink-0 text-xs text-zinc-500">{timeAgo(n.createdAt)}</span>
        </span>
        {body && <span className="mt-0.5 block text-sm leading-snug text-zinc-400 text-pretty">{body}</span>}
        {actionHint && (
          <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-rose-300/90">
            <span>{actionHint}</span>
            <ChevronRight className="w-3 h-3" />
          </span>
        )}
        {n.suggestion && n.type.startsWith('outfit_') && (
          <span className="mt-2 flex flex-wrap items-center gap-2">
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

function describe(n: ApiNotification): {
  icon: React.ReactNode;
  title: string;
  body: string;
  actionHint?: string;
  tone: string;
} {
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
      return {
        icon: <PackageMinus className="h-5 w-5" />,
        title: `${p.productName || 'A product'} has no backup`,
        body: 'Your last bottle is finished. Time to restock?',
        actionHint: 'View product',
        tone: 'bg-amber-500/15 text-amber-300',
      };
    case 'product_expiring':
      return {
        icon: <AlertTriangle className="h-5 w-5" />,
        title: p.expired ? `${p.productName || 'A product'} has expired` : `${p.productName || 'A product'} expires soon`,
        body: p.expiryOn ? `Expiry date: ${p.expiryOn}` : '',
        actionHint: 'View product',
        tone: p.expired ? 'bg-rose-500/15 text-rose-300' : 'bg-amber-500/15 text-amber-300',
      };
    case 'partner_cycle_alert':
      return {
        icon: <Droplet className="h-5 w-5" />,
        title: `${who} ${p.headline || 'updated her cycle'}`,
        body: p.detail || 'Open Health Dashboard to view her cycle and send care.',
        actionHint: 'View or send care',
        tone: 'bg-rose-500/15 text-rose-300',
      };
    case 'cycle_care_checkin':
      return {
        icon: <Heart className="h-5 w-5" />,
        title: `${who} sent a care note`,
        body: p.message || 'Thinking of you today.',
        actionHint: 'Tap to reply',
        tone: 'bg-rose-500/15 text-rose-300',
      };
    case 'thread_message':
      return {
        icon: <MessageCircle className="h-5 w-5" />,
        title: `${who} replied in ${p.threadTitle || 'Chat'}`,
        body: p.message || 'New message',
        actionHint: 'Open chat',
        tone: 'bg-rose-500/15 text-rose-300',
      };
    default:
      return { icon: <HeartHandshake className="h-5 w-5" />, title: 'Update', body: '', tone: 'bg-white/10 text-white' };
  }
}
