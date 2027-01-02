import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlarmClock,
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeft,
  Bell,
  Calendar,
  Check,
  ChevronRight,
  Copy,
  CornerUpLeft,
  Droplet,
  Heart,
  HeartHandshake,
  MessageCircle,
  MessageCircleHeart,
  MessageCircleQuestion,
  PackageMinus,
  Palette,
  Plus,
  Search,
  Shirt,
  Trash2,
  UserCheck,
  UserMinus,
  X,
} from 'lucide-react';
import { api } from '../services/apiClient';
import type {
  ApiNotification,
  ChatMessageDoc,
  ChatThemeId,
  ChatThreadSummary,
  ChatTopicType,
  QuestionSessionDoc,
  SuggestionResponse,
} from '../types';
import { list as listMotion, spring, tween } from '../design/motion';
import { useReduced, useScrollLock } from '../design/hooks';
import { useBackLayer } from '../design/backStack';
import { UserAvatar } from './UserAvatar';
import { Badge, Button, FoldSend, type FoldSendHandle, Skeleton, SwipeRow, useToast } from './ui';
import { QuestionPhotoImg } from './questions/QuestionPhotoImg';
import { RESPONSE_CHOICES, RESPONSE_SENTENCE, SuggestionDetail } from './SuggestionDetail';

function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

interface ChatThemeTokens {
  id: ChatThemeId;
  label: string;
  swatchHex: string;
  sendBgHex: string;
  sendInkHex: string;
  sendSuccessHex: string;
  sendErrorHex: string;
  mineBubbleClass: string;
  sendBtnClass: string;
  quoteBarClass: string;
  focusBorderClass: string;
  accentTextClass: string;
}

const CHAT_THEMES: Record<ChatThemeId, ChatThemeTokens> = {
  default: {
    id: 'default',
    label: 'Default',
    swatchHex: '#fb7185',
    sendBgHex: '#f43f5e',
    sendInkHex: '#ffffff',
    sendSuccessHex: '#a7f3d0',
    sendErrorHex: '#fecaca',
    mineBubbleClass: 'bg-rose-500/20 border-rose-400/35 text-white',
    sendBtnClass: 'bg-rose-500 hover:bg-rose-400 text-white',
    quoteBarClass: 'border-l-rose-400 bg-rose-500/10',
    focusBorderClass: 'focus:border-rose-400/70',
    accentTextClass: 'text-rose-300',
  },
  him_blue: {
    id: 'him_blue',
    label: 'Baby Blue',
    swatchHex: '#8ab4f8',
    sendBgHex: '#8ab4f8',
    sendInkHex: '#09090b',
    sendSuccessHex: '#047857',
    sendErrorHex: '#be123c',
    mineBubbleClass: 'bg-[#8ab4f8]/20 border-[#8ab4f8]/45 text-white',
    sendBtnClass: 'bg-[#8ab4f8] hover:bg-[#a6c8fa] text-zinc-950',
    quoteBarClass: 'border-l-[#8ab4f8] bg-[#8ab4f8]/10',
    focusBorderClass: 'focus:border-[#8ab4f8]/70',
    accentTextClass: 'text-[#8ab4f8]',
  },
  her_pink: {
    id: 'her_pink',
    label: 'Light Pink',
    swatchHex: '#f4a0c1',
    sendBgHex: '#f4a0c1',
    sendInkHex: '#09090b',
    sendSuccessHex: '#047857',
    sendErrorHex: '#be123c',
    mineBubbleClass: 'bg-[#f4a0c1]/22 border-[#f4a0c1]/45 text-white',
    sendBtnClass: 'bg-[#f4a0c1] hover:bg-[#f7b6cf] text-zinc-950',
    quoteBarClass: 'border-l-[#f4a0c1] bg-[#f4a0c1]/10',
    focusBorderClass: 'focus:border-[#f4a0c1]/70',
    accentTextClass: 'text-[#f4a0c1]',
  },
};

interface Props {
  open: boolean;
  currentUserId: string;
  partnerName?: string;
  partnerPhotoUrl?: string | null;
  onClose: () => void;
  /** Changes whenever server data changes; refetches the inbox while open. */
  syncVersion: number;
  /** Lets the shell update its badge immediately. */
  onUnreadChange: (count: number) => void;
  onSaved?: () => void;
  onOpenFits: (whose: 'self' | 'partner') => void;
  onOpenHealth?: (whose?: 'self' | 'partner') => void;
  onOpenPartnerCycle?: () => void;
  onOpenSkinProduct?: (productId?: string) => void;
  onOpenDates?: (subTab?: 'memories' | 'upcoming' | 'ideas', upcomingId?: string | null) => void;
  onOpenQuestions?: (sessionId?: string | null) => void;
  initialThreadId?: string | null;
  initialNotifId?: string | null;
  onClearDeepLink?: () => void;
}

type InboxTab = 'activity' | 'chats';

interface ActiveThreadState {
  id: string;
  title: string;
  partnerName: string;
  partnerPhotoUrl: string | null;
  topicType?: ChatTopicType;
  contextRef?: string;
}

export const NotificationInbox: React.FC<Props> = ({
  open,
  currentUserId,
  partnerName: defaultPartnerName,
  partnerPhotoUrl: defaultPartnerPhotoUrl = null,
  onClose,
  syncVersion,
  onUnreadChange,
  onSaved,
  onOpenFits,
  onOpenHealth,
  onOpenPartnerCycle,
  onOpenSkinProduct,
  onOpenDates,
  onOpenQuestions,
  initialThreadId = null,
  initialNotifId = null,
  onClearDeepLink,
}) => {
  const reduced = useReduced();
  const toast = useToast();

  const [tab, setTab] = useState<InboxTab>('activity');
  const [items, setItems] = useState<ApiNotification[] | null>(null);
  const [archivedItems, setArchivedItems] = useState<ApiNotification[] | null>(null);
  const [archivedCount, setArchivedCount] = useState(0);
  const [showArchivedInbox, setShowArchivedInbox] = useState(false);
  const [threads, setThreads] = useState<ChatThreadSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Active subviews inside the full-screen Notification Centre
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [cycleAlertNotif, setCycleAlertNotif] = useState<ApiNotification | null>(null);
  const [careNoteNotif, setCareNoteNotif] = useState<ApiNotification | null>(null);
  const [activeThread, setActiveThread] = useState<ActiveThreadState | null>(null);
  const [threadQuestionSession, setThreadQuestionSession] = useState<QuestionSessionDoc | null>(null);
  const [threadMessages, setThreadMessages] = useState<ChatMessageDoc[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);

  // Persistent Chat Theme Preference
  const [chatTheme, setChatTheme] = useState<ChatThemeId>('default');
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingThread, setDeletingThread] = useState(false);

  // Search within active chat, direct + New Chat bar, & individual message unsend
  const [dateCounterNotifId, setDateCounterNotifId] = useState<string | null>(null);
  const [dateCounterDay, setDateCounterDay] = useState('');
  const [dateCounterNote, setDateCounterNote] = useState('');
  const [dateBusyNotifId, setDateBusyNotifId] = useState<string | null>(null);
  const [handledDateNotifs, setHandledDateNotifs] = useState<
    Record<string, 'accepted' | 'countered' | 'declined'>
  >({});
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const [chatMatchIdx, setChatMatchIdx] = useState(0);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newChatTitle, setNewChatTitle] = useState('');
  const [newChatBody, setNewChatBody] = useState('');
  const [creatingChat, setCreatingChat] = useState(false);
  const [deletingMsgId, setDeletingMsgId] = useState<string | null>(null);

  // Telegram-style Reply Quote + Expandable Avatar Lightbox
  const [replyTarget, setReplyTarget] = useState<ChatMessageDoc | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [avatarExpanded, setAvatarExpanded] = useState(false);

  // Reply / composer state
  const [replyDraft, setReplyDraft] = useState('');
  const [replySending, setReplySending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const careReplyFoldRef = useRef<FoldSendHandle>(null);
  const cycleCareFoldRef = useRef<FoldSendHandle>(null);
  const newChatFoldRef = useRef<FoldSendHandle>(null);
  const threadFoldRef = useRef<FoldSendHandle>(null);
  const [revealedId, setRevealedId] = useState<string | null>(null);

  // Visual viewport tracking so software keyboard keeps header fixed at top and latest message visible above keyboard
  const [viewportMetrics, setViewportMetrics] = useState<{
    height: string;
    top: string;
    keyboardOpen: boolean;
  }>({ height: '100dvh', top: '0px', keyboardOpen: false });

  // Swipe-right gesture state for smooth horizontal back / dismiss
  const [swipeDx, setSwipeDx] = useState(0);
  const swipeStartRef = useRef<{ x: number; y: number; active: boolean } | null>(null);
  const messagesScrollRef = useRef<HTMLElement | null>(null);
  const messagesInnerRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const prevThreadIdRef = useRef<string | null>(null);
  const prevMsgCountRef = useRef<number>(0);
  const prevLastMsgIdRef = useRef<string | null>(null);
  const activeThreadIdRef = useRef<string | null>(null);
  activeThreadIdRef.current = activeThread?.id ?? null;
  const threadLoadSeqRef = useRef<number>(0);
  const openRowRef = useRef<(n: ApiNotification) => void>(() => {});
  const stickyBottomRef = useRef<boolean>(true);
  const smoothScrollLockRef = useRef<number>(0);
  const seenMsgIdsRef = useRef<Set<string>>(new Set());
  const handledDeepLinkRef = useRef<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const theme = CHAT_THEMES[chatTheme];

  useScrollLock(open);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const vv = window.visualViewport;
    const syncViewport = () => {
      if (!vv) {
        setViewportMetrics({ height: '100dvh', top: '0px', keyboardOpen: false });
        return;
      }
      const kbOpen = window.innerHeight - vv.height > 120;
      setViewportMetrics({
        height: `${Math.round(vv.height)}px`,
        top: `${Math.round(vv.offsetTop)}px`,
        keyboardOpen: kbOpen,
      });
      if (kbOpen && messagesScrollRef.current) {
        window.requestAnimationFrame(() => {
          const el = messagesScrollRef.current;
          if (el) el.scrollTop = el.scrollHeight;
        });
      }
    };
    syncViewport();
    vv?.addEventListener('resize', syncViewport);
    vv?.addEventListener('scroll', syncViewport);
    return () => {
      vv?.removeEventListener('resize', syncViewport);
      vv?.removeEventListener('scroll', syncViewport);
    };
  }, [open]);

  const load = useCallback(async () => {
    try {
      const [inboxRes, threadRes, prefsRes] = await Promise.all([
        api.notifications.list(),
        api.notifications.listThreads().catch(() => ({ threads: [] as ChatThreadSummary[] })),
        api.notifications.getChatPreferences().catch(() => null),
      ]);
      setItems(inboxRes.notifications);
      setArchivedCount(inboxRes.archivedCount ?? 0);
      setThreads(threadRes.threads);
      if (prefsRes) {
        setChatTheme(prefsRes.chatTheme);
      }
      onUnreadChange(inboxRes.unreadCount);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load notifications.');
    }
  }, [onUnreadChange]);

  const loadThread = useCallback(
    async (threadId: string, silent = false) => {
      const seq = ++threadLoadSeqRef.current;
      if (!silent) setThreadLoading(true);
      try {
        const res = await api.notifications.getThread(threadId, { poll: silent });
        if (activeThreadIdRef.current !== threadId || threadLoadSeqRef.current !== seq) return;
        setThreadMessages(res.messages);
        if (!silent) {
          void load();
        }
      } catch (err) {
        if (!silent && activeThreadIdRef.current === threadId) {
          toast(err instanceof Error ? err.message : 'Could not load conversation.', 'error');
        }
      } finally {
        if (!silent) setThreadLoading(false);
      }
    },
    [load, toast]
  );

  // Auto-grow chat composer across 1–4 lines seamlessly
  useEffect(() => {
    const el = composerRef.current;
    if (!el || !activeThread) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(112, Math.max(44, el.scrollHeight))}px`;
  }, [replyDraft, activeThread?.id]);

  const scrollSmoothToBottom = useCallback(() => {
    const scroller = messagesScrollRef.current;
    if (!scroller) return;
    stickyBottomRef.current = true;
    setShowScrollBottom(false);
    smoothScrollLockRef.current = Date.now() + 500;
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const el = messagesScrollRef.current;
        if (!el) return;
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      });
    });
  }, []);

  // Continuously pin scroll to bottom when the scroll viewport resizes (keyboard opening/closing),
  // without interrupting an active smooth message-arrival scroll.
  useEffect(() => {
    if (!open || !activeThread || threadLoading) return;
    const scroller = messagesScrollRef.current;
    const inner = messagesInnerRef.current;
    if (!scroller || !inner) return;

    const snapIfSticky = () => {
      if (!stickyBottomRef.current) return;
      if (Date.now() < smoothScrollLockRef.current) return;
      scroller.scrollTop = scroller.scrollHeight;
      setShowScrollBottom(false);
    };

    if (typeof ResizeObserver === 'undefined') {
      snapIfSticky();
      return;
    }

    const ro = new ResizeObserver(snapIfSticky);
    ro.observe(scroller);
    return () => ro.disconnect();
  }, [open, activeThread?.id, threadLoading]);

  // Reset deep-link handling whenever drawer closes
  useEffect(() => {
    if (!open) {
      handledDeepLinkRef.current = null;
      seenMsgIdsRef.current.clear();
      setShowScrollBottom(false);
      setShowArchivedInbox(false);
      setDateCounterNotifId(null);
      stickyBottomRef.current = true;
    }
  }, [open]);

  useEffect(() => {
    if (!open || !showArchivedInbox) return;
    let active = true;
    void api.notifications
      .listArchived()
      .then((res) => {
        if (!active) return;
        setArchivedItems(res.notifications);
        if (typeof res.archivedCount === 'number') setArchivedCount(res.archivedCount);
      })
      .catch(() => {
        if (active) setArchivedItems([]);
      });
    return () => {
      active = false;
    };
  }, [open, showArchivedInbox, syncVersion]);
  useEffect(() => {
    const tid = open && activeThread?.id ? activeThread.id : null;
    if (!tid) {
      void api.notifications.setChatPresence(null).catch(() => undefined);
      return;
    }
    const IDLE_MS = 2.5 * 60 * 1000;
    let lastActivityAt = Date.now();
    void api.notifications.setChatPresence(tid).catch(() => undefined);
    const heartbeat = window.setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - lastActivityAt <= IDLE_MS) {
        void api.notifications.setChatPresence(tid).catch(() => undefined);
      }
    }, 45_000);
    const livePoll = window.setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - lastActivityAt <= IDLE_MS) {
        void loadThread(tid, true);
      }
    }, 4_500);
    const onActivity = () => {
      const now = Date.now();
      const wasIdle = now - lastActivityAt > IDLE_MS;
      lastActivityAt = now;
      if (wasIdle && document.visibilityState === 'visible') {
        void api.notifications.setChatPresence(tid).catch(() => undefined);
        void loadThread(tid, true);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void api.notifications.setChatPresence(null).catch(() => undefined);
      } else {
        lastActivityAt = Date.now();
        void api.notifications.setChatPresence(tid).catch(() => undefined);
        void loadThread(tid, true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pointerdown', onActivity, { passive: true });
    window.addEventListener('keydown', onActivity, { passive: true });
    window.addEventListener('touchstart', onActivity, { passive: true });
    window.addEventListener('scroll', onActivity, { passive: true });
    return () => {
      window.clearInterval(heartbeat);
      window.clearInterval(livePoll);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('keydown', onActivity);
      window.removeEventListener('touchstart', onActivity);
      window.removeEventListener('scroll', onActivity);
      void api.notifications.setChatPresence(null).catch(() => undefined);
    };
  }, [open, activeThread?.id, loadThread]);

  useEffect(() => {
    if (!open || !activeThread?.id) {
      setThreadQuestionSession(null);
      return;
    }
    const matched = threads?.find((t) => t.id === activeThread.id);
    const topicType = activeThread.topicType ?? matched?.topicType;
    const contextRef = activeThread.contextRef || matched?.contextRef;
    if (topicType !== 'question_session' || !contextRef) {
      setThreadQuestionSession(null);
      return;
    }
    let cancelled = false;
    api.questions
      .getSession(contextRef)
      .then((res) => {
        if (!cancelled) setThreadQuestionSession(res.session);
      })
      .catch(() => {
        /* Question banner is supplementary; keep chat functional cleanly */
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeThread?.id, activeThread?.topicType, activeThread?.contextRef, threads]);

  useEffect(() => {
    if (open) {
      void load();
    } else {
      setSelectedId(null);
      setCycleAlertNotif(null);
      setCareNoteNotif(null);
      setActiveThread(null);
      setThreadQuestionSession(null);
      setThreadMessages([]);
      setReplyTarget(null);
      setThemePickerOpen(false);
      setConfirmDeleteOpen(false);
      setChatSearchOpen(false);
      setChatSearchQuery('');
      setNewChatOpen(false);
      setNewChatTitle('');
      setNewChatBody('');
      setAvatarExpanded(false);
      setReplyDraft('');
      setRevealedId(null);
      setSwipeDx(0);
      setTab('activity');
    }
  }, [open, syncVersion, load]);

  // Handle push-notification deep-links into a specific chat thread or Activity notification
  useEffect(() => {
    if (!open) return;
    if (initialThreadId && handledDeepLinkRef.current !== `thread:${initialThreadId}`) {
      handledDeepLinkRef.current = `thread:${initialThreadId}`;
      const match = threads?.find((t) => t.id === initialThreadId);
      setTab('chats');
      setSelectedId(null);
      setCycleAlertNotif(null);
      setCareNoteNotif(null);
      setReplyDraft('');
      setReplyTarget(null);
      stickyBottomRef.current = true;
      seenMsgIdsRef.current.clear();
      setThreadMessages([]);
      setActiveThread({
        id: initialThreadId,
        title: match?.title || 'Chat',
        partnerName: match?.partnerName || defaultPartnerName || 'Your partner',
        partnerPhotoUrl: match?.partnerPhotoUrl ?? defaultPartnerPhotoUrl,
        topicType: match?.topicType,
        contextRef: match?.contextRef,
      });
      void loadThread(initialThreadId);
      onClearDeepLink?.();
      return;
    }
    if (initialNotifId && items && handledDeepLinkRef.current !== `notif:${initialNotifId}`) {
      handledDeepLinkRef.current = `notif:${initialNotifId}`;
      const found = items.find((n) => n.id === initialNotifId);
      if (found) {
        setTab('activity');
        openRowRef.current(found);
      }
      onClearDeepLink?.();
    }
  }, [
    open,
    initialThreadId,
    initialNotifId,
    threads,
    items,
    defaultPartnerName,
    defaultPartnerPhotoUrl,
    loadThread,
    onClearDeepLink,
  ]);

  // Snap directly to the latest message immediately on opening a thread, and smooth-scroll only on newly appended bottom messages
  useLayoutEffect(() => {
    const scroller = messagesScrollRef.current;
    if (!activeThread || !scroller) {
      prevThreadIdRef.current = null;
      prevMsgCountRef.current = 0;
      prevLastMsgIdRef.current = null;
      return;
    }
    if (threadLoading) return;
    const isThreadOpen = prevThreadIdRef.current !== activeThread.id;
    const lastMsgId = threadMessages[threadMessages.length - 1]?.id ?? null;
    const grewAtBottom =
      lastMsgId !== null &&
      lastMsgId !== prevLastMsgIdRef.current &&
      threadMessages.length >= prevMsgCountRef.current;
    prevThreadIdRef.current = activeThread.id;
    prevMsgCountRef.current = threadMessages.length;
    prevLastMsgIdRef.current = lastMsgId;

    if (isThreadOpen) {
      seenMsgIdsRef.current = new Set(threadMessages.map((m) => m.id));
      stickyBottomRef.current = true;
      setShowScrollBottom(false);
      scroller.scrollTop = scroller.scrollHeight;
      let r1 = 0;
      let r2 = 0;
      r1 = window.requestAnimationFrame(() => {
        if (messagesScrollRef.current) messagesScrollRef.current.scrollTop = messagesScrollRef.current.scrollHeight;
        r2 = window.requestAnimationFrame(() => {
          if (messagesScrollRef.current) messagesScrollRef.current.scrollTop = messagesScrollRef.current.scrollHeight;
        });
      });
      return () => {
        window.cancelAnimationFrame(r1);
        window.cancelAnimationFrame(r2);
      };
    } else if (grewAtBottom) {
      scrollSmoothToBottom();
    }
  }, [activeThread, threadLoading, threadMessages, viewportMetrics.height, scrollSmoothToBottom]);

  const unread = useMemo(() => items?.filter((n) => !n.read).length ?? 0, [items]);
  const chatUnread = useMemo(() => (threads ?? []).reduce((s, t) => s + t.unreadCount, 0), [threads]);
  const hasChats = Boolean((threads && threads.length > 0) || activeThread || defaultPartnerName);
  const selected = items?.find((n) => n.id === selectedId) ?? null;

  const isInDetail = Boolean(selected || activeThread || cycleAlertNotif || careNoteNotif);

  const leaveDetail = useCallback(() => {
    setSelectedId(null);
    setCycleAlertNotif(null);
    setCareNoteNotif(null);
    setActiveThread(null);
    setThreadMessages([]);
    setReplyTarget(null);
    setThemePickerOpen(false);
    setConfirmDeleteOpen(false);
    setChatSearchOpen(false);
    setChatSearchQuery('');
    setAvatarExpanded(false);
    setReplyDraft('');
  }, []);

  // Keep parent layers stacked underneath child layers so hardware Back steps cleanly
  // (Avatar -> Detail -> Archived -> All Inbox -> Dashboard) without dropping browser history depth.
  useBackLayer(open, onClose);
  useBackLayer(open && showArchivedInbox, () => setShowArchivedInbox(false));
  useBackLayer(open && isInDetail, leaveDetail);
  useBackLayer(open && avatarExpanded, () => setAvatarExpanded(false));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (avatarExpanded) setAvatarExpanded(false);
      else if (confirmDeleteOpen) setConfirmDeleteOpen(false);
      else if (themePickerOpen) setThemePickerOpen(false);
      else if (isInDetail) leaveDetail();
      else if (showArchivedInbox) setShowArchivedInbox(false);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, avatarExpanded, confirmDeleteOpen, themePickerOpen, isInDetail, showArchivedInbox, leaveDetail, onClose]);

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

  const remove = async (n: ApiNotification, fromArchived = false) => {
    setRevealedId(null);
    if (fromArchived) {
      setArchivedItems((prev) => prev?.filter((x) => x.id !== n.id) ?? prev);
      setArchivedCount((c) => Math.max(0, c - 1));
    } else {
      setItems((prev) => prev?.filter((x) => x.id !== n.id) ?? prev);
      if (!n.read) onUnreadChange(Math.max(0, unread - 1));
    }
    try {
      await api.notifications.remove(n.id);
      toast('Notification deleted');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete that notification.', 'error');
      void load();
    }
  };

  const archiveNotification = async (n: ApiNotification) => {
    setRevealedId(null);
    setItems((prev) => prev?.filter((x) => x.id !== n.id) ?? prev);
    setArchivedCount((c) => c + 1);
    setArchivedItems((prev) => (prev ? [{ ...n, read: true, archivedAt: new Date().toISOString() }, ...prev] : prev));
    if (!n.read) onUnreadChange(Math.max(0, unread - 1));
    try {
      await api.notifications.archive(n.id);
      toast('Notification archived');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not archive that notification.', 'error');
      void load();
    }
  };

  const unarchiveNotification = async (n: ApiNotification) => {
    setRevealedId(null);
    setArchivedItems((prev) => prev?.filter((x) => x.id !== n.id) ?? prev);
    setArchivedCount((c) => Math.max(0, c - 1));
    setItems((prev) => (prev ? [{ ...n, archivedAt: null }, ...prev] : prev));
    try {
      await api.notifications.unarchive(n.id);
      toast('Moved back to Inbox');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not restore that notification.', 'error');
      void load();
    }
  };

  const openChatThread = (t: ChatThreadSummary) => {
    setReplyDraft('');
    setReplyTarget(null);
    setThemePickerOpen(false);
    setConfirmDeleteOpen(false);
    setCareNoteNotif(null);
    setCycleAlertNotif(null);
    setThreadQuestionSession(null);
    setThreadMessages([]);
    setActiveThread({
      id: t.id,
      title: t.title || 'Chat',
      partnerName: t.partnerName || defaultPartnerName || 'Your partner',
      partnerPhotoUrl: t.partnerPhotoUrl ?? defaultPartnerPhotoUrl,
      topicType: t.topicType,
      contextRef: t.contextRef,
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
      const who = n.sender?.displayName || p.senderName || defaultPartnerName || 'Your partner';
      const resolvedThreadId = n.threadId || p.threadId || null;
      setReplyDraft('');
      setReplyTarget(null);
      setThemePickerOpen(false);
      setConfirmDeleteOpen(false);
      if (resolvedThreadId) {
        setThreadMessages([]);
        setActiveThread({
          id: resolvedThreadId,
          title: p.threadTitle || 'Chat',
          partnerName: who,
          partnerPhotoUrl: threads?.[0]?.partnerPhotoUrl ?? defaultPartnerPhotoUrl,
        });
        void loadThread(resolvedThreadId);
      } else {
        setCareNoteNotif(n);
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

    if (n.type === 'partner_joined') {
      onClose();
      onOpenHealth?.('partner');
      return;
    }

    if (n.type === 'outfit_suggestion' || n.type === 'outfit_reminder' || n.type === 'outfit_response') {
      onClose();
      onOpenFits(n.type === 'outfit_response' || n.payload?.intent === 'wearing' ? 'partner' : 'self');
      return;
    }

    if (n.type === 'date_request') {
      onClose();
      onOpenDates?.('ideas');
      return;
    }

    if (n.type === 'date_request_reply') {
      onClose();
      const uid = typeof n.payload?.upcomingId === 'string' ? n.payload.upcomingId : null;
      onOpenDates?.(n.payload?.action === 'accepted' ? 'upcoming' : 'ideas', uid);
      return;
    }

    if (n.type === 'date_reminder' || n.type === 'date_fit_request') {
      onClose();
      const uid = typeof n.payload?.upcomingId === 'string' ? n.payload.upcomingId : null;
      onOpenDates?.('upcoming', uid);
      return;
    }

    if (n.type === 'question_completed') {
      const chatThreadId =
        n.threadId || (typeof n.payload?.chatThreadId === 'string' ? n.payload.chatThreadId : null);
      const sessionId = typeof n.payload?.sessionId === 'string' ? n.payload.sessionId : null;
      if (chatThreadId) {
        const who = n.sender?.displayName || n.payload?.senderName || defaultPartnerName || 'Your partner';
        setReplyDraft('');
        setReplyTarget(null);
        setThemePickerOpen(false);
        setConfirmDeleteOpen(false);
        setCareNoteNotif(null);
        setCycleAlertNotif(null);
        setThreadQuestionSession(null);
        setThreadMessages([]);
        setTab('chats');
        setActiveThread({
          id: chatThreadId,
          title: typeof n.payload?.promptPreview === 'string' ? n.payload.promptPreview : 'Question Chat',
          partnerName: who,
          partnerPhotoUrl: defaultPartnerPhotoUrl,
          topicType: 'question_session',
          contextRef: sessionId || undefined,
        });
        void loadThread(chatThreadId);
        return;
      }
      onClose();
      onOpenQuestions?.(sessionId);
      return;
    }

    if (
      n.type === 'question_answered' ||
      n.type === 'question_daily_ready' ||
      n.type === 'question_expiring'
    ) {
      onClose();
      const sessionId = typeof n.payload?.sessionId === 'string' ? n.payload.sessionId : null;
      onOpenQuestions?.(sessionId);
    }
  };
  openRowRef.current = openRow;

  const handleInlineDateRespond = async (
    n: ApiNotification,
    action: 'accept' | 'counter' | 'decline',
    proposedDate?: string,
    note?: string
  ) => {
    const requestId = typeof n.payload?.requestId === 'string' ? n.payload.requestId : null;
    if (!requestId) {
      openRow(n);
      return;
    }
    setDateBusyNotifId(n.id);
    try {
      await api.dates.respondToRequest(requestId, {
        action,
        ...(proposedDate ? { proposedDate } : {}),
        ...(note?.trim() ? { note: note.trim() } : {}),
      });
      await markRead(n);
      const outcomeLabel = action === 'accept' ? 'accepted' : action === 'counter' ? 'countered' : 'declined';
      setHandledDateNotifs((prev) => ({ ...prev, [n.id]: outcomeLabel }));
      setDateCounterNotifId(null);
      setDateCounterNote('');
      toast(
        action === 'accept'
          ? 'Date confirmed ❤️ Added to Upcoming Dates!'
          : action === 'counter'
            ? 'Suggested another date'
            : 'Date invite declined'
      );
      onSaved?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update date invite.', 'error');
    } finally {
      setDateBusyNotifId(null);
    }
  };

  const handleOpenDateRequestChat = async (n: ApiNotification) => {
    const requestId = typeof n.payload?.requestId === 'string' ? n.payload.requestId : null;
    if (!requestId) {
      openRow(n);
      return;
    }
    setDateBusyNotifId(n.id);
    try {
      const { threadId } = await api.dates.openRequestChat(requestId);
      await markRead(n);
      setTab('chats');
      setSelectedId(null);
      setCycleAlertNotif(null);
      setCareNoteNotif(null);
      setActiveThread({
        id: threadId,
        title: String(n.payload?.ideaTitle || 'Date Plan'),
        partnerName: n.sender?.displayName || defaultPartnerName || 'Your partner',
        partnerPhotoUrl: defaultPartnerPhotoUrl,
      });
      void loadThread(threadId);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not open chat.', 'error');
    } finally {
      setDateBusyNotifId(null);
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

  const submitCareNoteReply = async () => {
    if (!careNoteNotif || replySending) throw new Error('Busy');
    const text = replyDraft.trim();
    if (!text) throw new Error('Write a reply first.');
    setReplySending(true);
    const p = careNoteNotif.payload || {};
    const who = careNoteNotif.sender?.displayName || p.senderName || defaultPartnerName || 'Your partner';
    const isReplyingToReply = p.stage === 'replied';

    try {
      if (!isReplyingToReply) {
        await api.notifications.replyToCareNote({
          sourceNotificationId: careNoteNotif.id,
          message: text,
        });
        setReplyDraft('');
        toast(`Reply sent to ${who}`);
        await load();
      } else {
        const seeds: { senderId?: string; body: string }[] = [];
        if (typeof p.originalMessage === 'string' && p.originalMessage.trim()) {
          seeds.push({
            senderId: typeof p.originalSenderId === 'string' ? p.originalSenderId : currentUserId,
            body: p.originalMessage.trim(),
          });
        }
        if (typeof p.message === 'string' && p.message.trim()) {
          seeds.push({
            senderId: careNoteNotif.sender?.userId || (typeof p.senderId === 'string' ? p.senderId : undefined),
            body: p.message.trim(),
          });
        }
        const created = await api.notifications.createThread({
          topicType: 'care_checkin',
          title: 'Period Care Note',
          contextRef: typeof p.date === 'string' ? p.date : '',
          seedMessages: seeds,
          initialMessage: text,
          sourceNotificationId: careNoteNotif.id,
        });
        setReplyDraft('');
        setCareNoteNotif(null);
        setActiveThread({
          id: created.threadId,
          title: 'Period Care Note',
          partnerName: who,
          partnerPhotoUrl: threads?.[0]?.partnerPhotoUrl ?? defaultPartnerPhotoUrl,
        });
        await loadThread(created.threadId);
        void load();
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not send reply.', 'error');
      throw err;
    } finally {
      setReplySending(false);
    }
  };

  const submitThreadReply = async () => {
    const text = replyDraft.trim();
    if (!text || replySending) {
      throw new Error('Write a message before sending.');
    }
    const savedReplyTarget = replyTarget;
    const quoteId = savedReplyTarget?.id ?? null;
    setReplyDraft('');
    setReplyTarget(null);
    setReplySending(true);
    stickyBottomRef.current = true;
    smoothScrollLockRef.current = Date.now() + 500;
    // Keep mobile keyboard open & focused seamlessly after send
    window.requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));

    try {
      if (activeThread?.id) {
        const res = await api.notifications.sendThreadMessage(activeThread.id, text, quoteId);
        setThreadMessages((prev) =>
          prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
        );
        scrollSmoothToBottom();
      } else if (cycleAlertNotif) {
        const p = cycleAlertNotif.payload || {};
        const who = cycleAlertNotif.sender?.displayName || p.senderName || defaultPartnerName || 'Your partner';
        const created = await api.notifications.createThread({
          topicType: 'care_checkin',
          title: 'Cycle Care Chat',
          contextRef: p.date || '',
          initialMessage: text,
        });
        setCycleAlertNotif(null);
        setActiveThread({
          id: created.threadId,
          title: 'Cycle Care Chat',
          partnerName: who,
          partnerPhotoUrl: threads?.[0]?.partnerPhotoUrl ?? defaultPartnerPhotoUrl,
        });
        await loadThread(created.threadId);
      }
      void load();
    } catch (err) {
      setReplyDraft(text);
      if (savedReplyTarget) setReplyTarget(savedReplyTarget);
      toast(err instanceof Error ? err.message : 'Could not send message.', 'error');
      throw err;
    } finally {
      setReplySending(false);
      window.requestAnimationFrame(() => composerRef.current?.focus({ preventScroll: true }));
    }
  };

  const handleSelectTheme = async (next: ChatThemeId) => {
    setChatTheme(next);
    setThemePickerOpen(false);
    try {
      await api.notifications.saveChatPreferences({ chatTheme: next });
    } catch {
      /* keep optimistic */
    }
  };

  const handleDeleteCurrentThread = async () => {
    if (!activeThread?.id || deletingThread) return;
    setDeletingThread(true);
    try {
      await api.notifications.deleteThread(activeThread.id);
      toast('Chat deleted');
      leaveDetail();
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete chat.', 'error');
    } finally {
      setDeletingThread(false);
    }
  };

  const handleDeleteMessage = async (msgId: string) => {
    if (!activeThread?.id || deletingMsgId) return;
    setDeletingMsgId(msgId);
    try {
      await api.notifications.deleteThreadMessage(activeThread.id, msgId);
      setThreadMessages((prev) => prev.filter((x) => x.id !== msgId));
      setReplyTarget((prev) => (prev?.id === msgId ? null : prev));
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete message.', 'error');
    } finally {
      setDeletingMsgId(null);
    }
  };

  const createDirectChat = async () => {
    const body = newChatBody.trim();
    if (!body || creatingChat) throw new Error('Write your first message.');
    setCreatingChat(true);
    try {
      const title = newChatTitle.trim() || 'Chat';
      const created = await api.notifications.createThread({
        topicType: 'general',
        title,
        initialMessage: body,
      });
      setNewChatOpen(false);
      setNewChatTitle('');
      setNewChatBody('');
      setActiveThread({
        id: created.threadId,
        title,
        partnerName: defaultPartnerName || 'Your partner',
        partnerPhotoUrl: defaultPartnerPhotoUrl,
      });
      await loadThread(created.threadId);
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not start conversation.', 'error');
      throw err;
    } finally {
      setCreatingChat(false);
    }
  };

  const handleCreateDirectChat = (e: React.FormEvent) => {
    e.preventDefault();
    newChatFoldRef.current?.trigger();
  };

  const chatSearchMatches = useMemo(() => {
    const q = chatSearchQuery.trim().toLowerCase();
    if (!q) return [] as string[];
    return threadMessages.filter((m) => m.body.toLowerCase().includes(q)).map((m) => m.id);
  }, [chatSearchQuery, threadMessages]);

  useEffect(() => {
    if (chatSearchMatches.length > 0) {
      const lastIdx = chatSearchMatches.length - 1;
      setChatMatchIdx(lastIdx);
      jumpToQuotedMessage(chatSearchMatches[lastIdx]);
    } else {
      setChatMatchIdx(0);
    }
  }, [chatSearchQuery, chatSearchMatches]);

  const jumpToQuotedMessage = (msgId: string) => {
    const target = document.getElementById(`chat-msg-${msgId}`);
    if (!target) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(msgId);
    window.setTimeout(() => setHighlightedMsgId((cur) => (cur === msgId ? null : cur)), 1400);
  };

  // Edge / gentle right-swipe handler (safe alongside vertical scroll & chat-bubble swipe-to-reply)
  const onTouchStart = (e: React.TouchEvent) => {
    if (revealedId || avatarExpanded || e.touches.length !== 1) return;
    const t = e.touches[0];
    const targetEl = e.target as HTMLElement | null;
    if (t.clientX > 28 && targetEl?.closest?.('[data-chat-bubble]')) {
      swipeStartRef.current = null;
      return;
    }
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
      else if (showArchivedInbox) setShowArchivedInbox(false);
      else onClose();
    }
    swipeStartRef.current = null;
    setSwipeDx(0);
  };

  if (typeof document === 'undefined') return null;

  const resolvedPartnerName =
    activeThread?.partnerName ||
    careNoteNotif?.sender?.displayName ||
    careNoteNotif?.payload?.senderName ||
    defaultPartnerName ||
    'Your partner';
  const resolvedPartnerPhoto =
    activeThread?.partnerPhotoUrl ?? threads?.[0]?.partnerPhotoUrl ?? defaultPartnerPhotoUrl;

  const headerTitle = activeThread
    ? activeThread.partnerName
    : careNoteNotif
      ? resolvedPartnerName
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
          transition={
            swipeDx > 0
              ? { duration: 0 }
              : { duration: reduced ? 0.12 : 0.28, ease: [0.22, 1, 0.36, 1] }
          }
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          className="fixed inset-x-0 z-50 bg-black text-zinc-100 flex flex-col overflow-hidden will-change-transform"
          style={{
            top: viewportMetrics.top,
            height: viewportMetrics.height,
            paddingTop: 'var(--sat)',
            paddingBottom: viewportMetrics.keyboardOpen ? '0px' : 'var(--sab)',
          }}
        >
          {/* Fixed Top Header — always pinned above scrolling messages & keyboard */}
          <header className="shrink-0 h-14 px-3 sm:px-6 border-b border-white/[0.08] bg-black flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={isInDetail ? leaveDetail : onClose}
                aria-label={isInDetail ? 'Back to notifications' : 'Close notifications'}
                className="hit-44 w-10 h-10 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] flex items-center justify-center text-zinc-200 hover:text-white transition-colors cursor-pointer shrink-0"
              >
                {isInDetail ? <ArrowLeft className="w-4 h-4" /> : <X className="w-4 h-4" />}
              </button>

              {(activeThread || careNoteNotif) && (
                <button
                  type="button"
                  onClick={() => setAvatarExpanded(true)}
                  aria-label={`Expand ${resolvedPartnerName}’s photo`}
                  className="shrink-0 rounded-full ring-1 ring-white/15 hover:ring-white/40 transition-all active:scale-95 cursor-pointer flex items-center justify-center"
                >
                  <UserAvatar name={resolvedPartnerName} photoUrl={resolvedPartnerPhoto} size="md" />
                </button>
              )}

              <div className="min-w-0 flex items-center gap-2">
                <h2 className="text-base font-bold font-display text-white tracking-tight truncate leading-tight">
                  {headerTitle}
                </h2>
              </div>
            </div>

            {activeThread && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setThemePickerOpen(false);
                    setConfirmDeleteOpen(false);
                    setChatSearchOpen((v) => {
                      if (v) setChatSearchQuery('');
                      return !v;
                    });
                  }}
                  aria-label="Search messages"
                  title="Search messages"
                  className={`w-9 h-9 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
                    chatSearchOpen
                      ? 'bg-white/15 border-white/30 text-white'
                      : 'bg-white/[0.05] border-white/10 text-zinc-200 hover:text-white'
                  }`}
                >
                  <Search className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteOpen(false);
                    setChatSearchOpen(false);
                    setThemePickerOpen((v) => !v);
                  }}
                  aria-label="Choose chat theme"
                  title="Chat theme"
                  className="w-9 h-9 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Palette className="w-4 h-4" style={{ color: theme.swatchHex }} />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setThemePickerOpen(false);
                    setChatSearchOpen(false);
                    setConfirmDeleteOpen((v) => !v);
                  }}
                  aria-label="Delete chat"
                  title="Delete chat"
                  className="w-9 h-9 rounded-full bg-white/[0.05] hover:bg-rose-500/15 border border-white/10 hover:border-rose-400/40 text-zinc-300 hover:text-rose-300 flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            )}

            <div className="flex items-center gap-1.5 shrink-0">
              {!isInDetail && tab === 'chats' && Boolean(defaultPartnerName) && (
                <button
                  type="button"
                  onClick={() => setNewChatOpen((v) => !v)}
                  aria-label="Start new chat"
                  className="hit-44 px-3 h-9 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-semibold transition-colors cursor-pointer shrink-0 flex items-center justify-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Chat</span>
                </button>
              )}

              {!isInDetail && tab === 'activity' && !showArchivedInbox && unread > 0 && (
                <button
                  type="button"
                  onClick={() => void markAll()}
                  className="hit-44 px-3 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-zinc-200 transition-colors cursor-pointer shrink-0 flex items-center justify-center"
                >
                  <span className="hidden sm:inline">Read all</span>
                  <span className="sm:hidden">Read</span>
                </button>
              )}

              {!isInDetail && tab === 'activity' && (
                <button
                  type="button"
                  onClick={() => {
                    setRevealedId(null);
                    setShowArchivedInbox((v) => !v);
                  }}
                  aria-pressed={showArchivedInbox}
                  aria-label={showArchivedInbox ? 'Show inbox notifications' : 'Show archived notifications'}
                  title={showArchivedInbox ? 'Back to Inbox' : 'Archived notifications'}
                  className={`hit-44 h-9 px-3 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                    showArchivedInbox
                      ? 'bg-accent-500 text-zinc-950 border-accent-400'
                      : 'bg-white/[0.05] hover:bg-white/[0.1] border-white/[0.1] text-zinc-200 hover:text-white'
                  }`}
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>{showArchivedInbox ? 'Inbox' : 'Archive'}</span>
                  {!showArchivedInbox && archivedCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-white/10 text-[10px] font-mono leading-none">
                      {archivedCount}
                    </span>
                  )}
                </button>
              )}
            </div>
          </header>

          {/* Compact Chat Theme Switcher Dropdown Strip */}
          <AnimatePresence>
            {activeThread && themePickerOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="shrink-0 overflow-hidden border-b border-white/[0.08] bg-[#0A0A0F]"
              >
                <div className="mx-auto max-w-xl px-4 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-400">Chat theme</span>
                  <div className="flex items-center gap-1.5">
                    {(['default', 'him_blue', 'her_pink'] as ChatThemeId[]).map((id) => {
                      const t = CHAT_THEMES[id];
                      const active = chatTheme === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => void handleSelectTheme(id)}
                          className={`h-8 px-2.5 rounded-full border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            active
                              ? 'bg-white/12 border-white/30 text-white'
                              : 'bg-black/60 border-white/10 text-zinc-400 hover:text-white'
                          }`}
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: t.swatchHex }}
                          />
                          <span>{t.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </motion.div>
            )}

            {activeThread && chatSearchOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.16 }}
                className="shrink-0 overflow-hidden border-b border-white/[0.08] bg-[#0A0A0F]"
              >
                <div className="mx-auto max-w-xl px-4 py-2 flex items-center gap-2">
                  <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <input
                    type="search"
                    autoFocus
                    value={chatSearchQuery}
                    onChange={(e) => setChatSearchQuery(e.target.value)}
                    placeholder="Search messages..."
                    className="flex-1 bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none"
                  />
                  {chatSearchQuery.trim() && (
                    <span className="text-[11px] font-mono text-zinc-400 shrink-0">
                      {chatSearchMatches.length === 0
                        ? '0'
                        : `${Math.min(chatMatchIdx, chatSearchMatches.length - 1) + 1}/${chatSearchMatches.length}`}
                    </span>
                  )}
                  {chatSearchMatches.length > 1 && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          const prev = (chatMatchIdx - 1 + chatSearchMatches.length) % chatSearchMatches.length;
                          setChatMatchIdx(prev);
                          jumpToQuotedMessage(chatSearchMatches[prev]);
                        }}
                        className="px-2 py-1 rounded-md bg-white/[0.08] text-[11px] text-white cursor-pointer"
                        aria-label="Previous match"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = (chatMatchIdx + 1) % chatSearchMatches.length;
                          setChatMatchIdx(next);
                          jumpToQuotedMessage(chatSearchMatches[next]);
                        }}
                        className="px-2 py-1 rounded-md bg-white/[0.08] text-[11px] text-white cursor-pointer"
                        aria-label="Next match"
                      >
                        ↓
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setChatSearchOpen(false);
                      setChatSearchQuery('');
                    }}
                    aria-label="Close search"
                    className="p-1 text-zinc-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </motion.div>
            )}

            {activeThread && confirmDeleteOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="shrink-0 overflow-hidden border-b border-rose-500/25 bg-rose-950/35"
              >
                <div className="mx-auto max-w-xl px-4 py-2.5 flex items-center justify-between gap-3">
                  <span className="text-xs text-rose-100">Delete this chat and clear all messages?</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteOpen(false)}
                      className="h-8 px-3 rounded-full bg-white/10 text-xs font-medium text-white cursor-pointer flex items-center justify-center"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={deletingThread}
                      onClick={() => void handleDeleteCurrentThread()}
                      className="h-8 px-3 rounded-full bg-rose-500 hover:bg-rose-400 text-xs font-semibold text-white cursor-pointer flex items-center justify-center disabled:opacity-50"
                    >
                      {deletingThread ? 'Deleting...' : 'Delete'}
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Segmented Switch: Activity | Chats (only surfaced once a conversation reaches Chat) */}
          {!isInDetail && hasChats && (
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
                  onClick={() => {
                    setShowArchivedInbox(false);
                    setTab('chats');
                  }}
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

          {/* Main Scrollable Content Area (solid black bg eliminates any transition glitch) */}
          <div className="relative flex-1 min-h-0 flex flex-col bg-black">
            <main
              ref={messagesScrollRef}
              onScroll={() => {
                const el = messagesScrollRef.current;
                if (!el || !activeThread) return;
                const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
                stickyBottomRef.current = distFromBottom < 48;
                setShowScrollBottom(distFromBottom > 120);
              }}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-black px-4 py-3"
            >
              <div className="mx-auto max-w-xl min-h-full flex flex-col">
                {activeThread ? (
                  <div ref={messagesInnerRef} className="chat-no-select mt-auto flex flex-col gap-2 pb-1">
                    {threadQuestionSession && (
                      <div className="mb-2 rounded-2xl bg-[#0A0A0F] border border-white/[0.09] p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                          <span className="text-accent-300 font-medium">
                            {threadQuestionSession.collectionTitle} · {threadQuestionSession.subcategoryTitle}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenQuestions?.(threadQuestionSession.id);
                            }}
                            className="text-zinc-300 hover:text-white font-medium cursor-pointer"
                          >
                            View card
                          </button>
                        </div>
                        <p className="text-sm font-semibold text-white leading-snug">
                          {threadQuestionSession.prompt}
                        </p>
                        {[threadQuestionSession.partnerAnswer, threadQuestionSession.myAnswer].some((a) => a?.hasPhoto) && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                            {[threadQuestionSession.partnerAnswer, threadQuestionSession.myAnswer]
                              .filter((a): a is NonNullable<typeof a> => Boolean(a?.hasPhoto))
                              .map((a) => (
                                <div key={a.id} className="space-y-1">
                                  <span className="text-[10px] font-semibold text-zinc-400">{a.userName}</span>
                                  <QuestionPhotoImg
                                    answerId={a.id}
                                    thumbnailUrl={a.thumbnailUrl}
                                    alt={`${a.userName}'s photo answer`}
                                    className="w-full max-h-48 object-cover rounded-xl"
                                  />
                                </div>
                              ))}
                          </div>
                        )}
                      </div>
                    )}
                    {threadLoading ? (
                    <div className="space-y-3 py-2" aria-busy="true" aria-label="Loading conversation">
                      <div className="flex justify-start">
                        <div className="max-w-[74%] w-56 rounded-2xl rounded-tl-md bg-[#111118] border border-white/[0.06] px-3.5 py-3 space-y-2">
                          <Skeleton className="h-3.5 w-40 rounded-full" />
                          <Skeleton className="h-3.5 w-28 rounded-full" />
                          <Skeleton className="h-2.5 w-14 ml-auto rounded-full" />
                        </div>
                      </div>
                      <div className="flex justify-end">
                        <div className="max-w-[70%] w-48 rounded-2xl rounded-tr-md bg-white/[0.06] border border-white/[0.08] px-3.5 py-3 space-y-2">
                          <Skeleton className="h-3.5 w-36 rounded-full" />
                          <Skeleton className="h-2.5 w-14 ml-auto rounded-full" />
                        </div>
                      </div>
                      <div className="flex justify-start">
                        <div className="max-w-[65%] w-44 rounded-2xl rounded-tl-md bg-[#111118] border border-white/[0.06] px-3.5 py-3 space-y-2">
                          <Skeleton className="h-3.5 w-32 rounded-full" />
                          <Skeleton className="h-2.5 w-12 ml-auto rounded-full" />
                        </div>
                      </div>
                    </div>
                  ) : threadMessages.length === 0 ? (
                    <p className="py-12 text-center text-xs text-zinc-500">
                      No messages yet — write your reply below.
                    </p>
                  ) : (
                    threadMessages.map((m) => {
                      const isNew = !seenMsgIdsRef.current.has(m.id);
                      if (isNew) seenMsgIdsRef.current.add(m.id);
                      return (
                        <ChatBubble
                          key={m.id}
                          m={m}
                          mine={m.senderId === currentUserId}
                          currentUserId={currentUserId}
                          theme={theme}
                          isTarget={highlightedMsgId === m.id}
                          animateEntrance={isNew && !reduced}
                          deleting={deletingMsgId === m.id}
                          timeAgo={timeAgo}
                          onReply={(msg) => {
                            setReplyTarget(msg);
                            composerRef.current?.focus({ preventScroll: true });
                          }}
                          onDelete={(msgId) => void handleDeleteMessage(msgId)}
                          onJumpToQuote={jumpToQuotedMessage}
                        />
                      );
                    })
                  )}
                </div>
              ) : careNoteNotif ? (
                <motion.div
                  key={`care-note-${careNoteNotif.id}`}
                  initial={{ opacity: 0, x: reduced ? 0 : 18 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="space-y-4 py-1"
                >
                  <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-5 space-y-3">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setAvatarExpanded(true)}
                        className="shrink-0 rounded-full ring-1 ring-white/15 cursor-pointer flex items-center justify-center"
                        aria-label={`View ${resolvedPartnerName}’s photo`}
                      >
                        <UserAvatar name={resolvedPartnerName} photoUrl={resolvedPartnerPhoto} size="lg" />
                      </button>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white truncate">
                          {careNoteNotif.payload?.stage === 'replied'
                            ? `${resolvedPartnerName} replied`
                            : `Care note from ${resolvedPartnerName}`}
                        </p>
                        <p className="text-xs text-zinc-400">{timeAgo(careNoteNotif.createdAt)}</p>
                      </div>
                    </div>

                    {careNoteNotif.payload?.originalMessage && (
                      <div className="rounded-2xl bg-white/[0.04] border border-white/[0.06] px-3.5 py-2.5 space-y-1">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                          Your care note
                        </p>
                        <p className="text-xs text-zinc-300 leading-relaxed">
                          {careNoteNotif.payload.originalMessage}
                        </p>
                      </div>
                    )}

                    <div className={`rounded-2xl border px-3.5 py-3 space-y-1 ${theme.mineBubbleClass}`}>
                      <p className={`text-[10px] font-semibold uppercase tracking-wider ${theme.accentTextClass}`}>
                        {resolvedPartnerName}
                      </p>
                      <p className="text-sm text-white leading-relaxed">
                        {careNoteNotif.payload?.message || 'Thinking of you today.'}
                      </p>
                    </div>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      careReplyFoldRef.current?.trigger();
                    }}
                    className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3"
                  >
                    <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                      {careNoteNotif.payload?.stage === 'replied' ? (
                        <>
                          <MessageCircle className="w-3.5 h-3.5" style={{ color: theme.swatchHex }} />
                          <span>Reply back &amp; open chat</span>
                        </>
                      ) : (
                        <>
                          <Heart className="w-3.5 h-3.5" style={{ color: theme.swatchHex }} />
                          <span>Send a reply</span>
                        </>
                      )}
                    </p>
                    <div className="flex items-center gap-2">
                      <textarea
                        rows={1}
                        name="care_note_reply"
                        inputMode="text"
                        enterKeyHint="send"
                        autoComplete="off"
                        autoCorrect="on"
                        autoCapitalize="sentences"
                        spellCheck={true}
                        data-lpignore="true"
                        data-1p-ignore="true"
                        data-form-type="other"
                        maxLength={500}
                        value={replyDraft}
                        onChange={(e) => setReplyDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            careReplyFoldRef.current?.trigger();
                          }
                        }}
                        placeholder={
                          careNoteNotif.payload?.stage === 'replied'
                            ? `Reply to ${resolvedPartnerName}...`
                            : `Reply to ${resolvedPartnerName}...`
                        }
                        className={`flex-1 min-h-[44px] max-h-28 resize-none rounded-2xl bg-black border border-white/12 px-3.5 py-2.5 text-sm leading-snug text-white placeholder:text-zinc-500 focus:outline-none ${theme.focusBorderClass}`}
                      />
                      <FoldSend
                        ref={careReplyFoldRef}
                        type="submit"
                        iconOnly
                        height={44}
                        radius={22}
                        background={theme.sendBgHex}
                        color={theme.sendInkHex}
                        successColor={theme.sendSuccessHex}
                        errorColor={theme.sendErrorHex}
                        disabled={!replyDraft.trim()}
                        ariaLabel="Send reply"
                        onSend={submitCareNoteReply}
                        onSuccess={() => {
                          if (careNoteNotif?.payload?.stage !== 'replied') {
                            window.setTimeout(() => setCareNoteNotif(null), 420);
                          }
                        }}
                      />
                    </div>
                  </form>
                </motion.div>
              ) : cycleAlertNotif ? (
                <motion.div
                  key="cycle-alert-detail"
                  initial={{ opacity: 0, x: reduced ? 0 : 18 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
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
                          if (onOpenPartnerCycle) onOpenPartnerCycle();
                          else onOpenHealth?.('partner');
                        }}
                      >
                        Open Partner Cycle
                      </Button>
                    </div>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      cycleCareFoldRef.current?.trigger();
                    }}
                    className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3"
                  >
                    <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Heart className="w-3.5 h-3.5" style={{ color: theme.swatchHex }} />
                      <span>Send a Care Note</span>
                    </p>
                    <div className="flex items-center gap-2">
                      <textarea
                        rows={1}
                        name="cycle_care_reply"
                        inputMode="text"
                        enterKeyHint="send"
                        autoComplete="off"
                        autoCorrect="on"
                        autoCapitalize="sentences"
                        spellCheck={true}
                        data-lpignore="true"
                        data-1p-ignore="true"
                        data-form-type="other"
                        maxLength={500}
                        value={replyDraft}
                        onChange={(e) => setReplyDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            cycleCareFoldRef.current?.trigger();
                          }
                        }}
                        placeholder="Write something caring..."
                        className={`flex-1 min-h-[44px] max-h-28 resize-none rounded-2xl bg-black border border-white/10 px-3.5 py-2.5 text-sm leading-snug text-white placeholder:text-zinc-600 focus:outline-none ${theme.focusBorderClass}`}
                      />
                      <FoldSend
                        ref={cycleCareFoldRef}
                        type="submit"
                        height={44}
                        width={96}
                        radius={22}
                        background={theme.sendBgHex}
                        color={theme.sendInkHex}
                        successColor={theme.sendSuccessHex}
                        errorColor={theme.sendErrorHex}
                        label="Send"
                        pendingLabel="Sending"
                        successLabel="Sent"
                        disabled={!replyDraft.trim()}
                        ariaLabel="Send care note"
                        onSend={submitThreadReply}
                      />
                    </div>
                  </form>
                </motion.div>
              ) : selected && selected.suggestion ? (
                <motion.div
                  key="suggestion-detail"
                  initial={{ opacity: 0, x: reduced ? 0 : 18 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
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
              ) : tab === 'chats' && hasChats ? (
                <motion.div
                  key="chats-list"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={tween.fast}
                  className="space-y-2"
                >
                  {newChatOpen && (
                    <form
                      onSubmit={handleCreateDirectChat}
                      className="rounded-2xl border border-white/12 bg-[#0A0A0F] p-3.5 space-y-2.5 mb-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-white">Message {defaultPartnerName || 'your partner'}</span>
                        <button
                          type="button"
                          onClick={() => setNewChatOpen(false)}
                          className="text-xs text-zinc-400 hover:text-white cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                      <input
                        type="text"
                        maxLength={80}
                        value={newChatTitle}
                        onChange={(e) => setNewChatTitle(e.target.value)}
                        placeholder="Topic (optional, e.g. Weekend plans)"
                        className="w-full h-10 rounded-xl bg-black border border-white/10 px-3 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/25"
                      />
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          autoFocus
                          maxLength={500}
                          value={newChatBody}
                          onChange={(e) => setNewChatBody(e.target.value)}
                          placeholder="Write your first message..."
                          className="flex-1 h-10 rounded-xl bg-black border border-white/10 px-3 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/25"
                        />
                        <FoldSend
                          ref={newChatFoldRef}
                          type="submit"
                          size="sm"
                          height={40}
                          width={90}
                          radius={12}
                          label="Send"
                          pendingLabel="Sending"
                          successLabel="Sent"
                          disabled={!newChatBody.trim()}
                          onSend={createDirectChat}
                        />
                      </div>
                    </form>
                  )}

                  {threads === null ? (
                    <div className="divide-y divide-white/[0.06]" aria-busy="true" aria-label="Loading conversations">
                      {[0, 1, 2].map((i) => (
                        <div key={i} className="flex min-h-[72px] items-center gap-3 px-2 py-3">
                          <Skeleton className="h-12 w-12 rounded-full shrink-0" />
                          <div className="min-w-0 flex-1 space-y-2">
                            <div className="flex items-center justify-between gap-3">
                              <Skeleton className="h-3.5 w-36 rounded-full" />
                              <Skeleton className="h-3 w-8 rounded-full shrink-0" />
                            </div>
                            <Skeleton className="h-3 w-48 rounded-full" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : threads.length === 0 ? (
                    <div className="flex flex-col items-center gap-3 py-14 text-center">
                      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.06]">
                        <MessageCircle className="h-5 w-5 text-zinc-400" />
                      </span>
                      <p className="text-sm font-semibold text-white">No conversations yet</p>
                      <p className="max-w-[16rem] text-xs leading-relaxed text-zinc-500">
                        Start a direct chat with {defaultPartnerName || 'your partner'} anytime.
                      </p>
                      {!newChatOpen && (
                        <Button size="sm" onClick={() => setNewChatOpen(true)} leading={<Plus className="w-3.5 h-3.5" />}>
                          Start New Chat
                        </Button>
                      )}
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
                            <UserAvatar
                              name={t.partnerName || defaultPartnerName || 'Partner'}
                              photoUrl={t.partnerPhotoUrl ?? defaultPartnerPhotoUrl}
                              size="lg"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-baseline justify-between gap-2">
                                <span className="text-sm font-semibold text-white truncate flex items-center gap-1.5">
                                  {t.topicType === 'question_session' ? (
                                    <>
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-accent-500/15 text-accent-300 text-[10px] font-medium shrink-0">
                                        Question
                                      </span>
                                      <span className="truncate">{t.title}</span>
                                    </>
                                  ) : (
                                    t.partnerName || t.title
                                  )}
                                </span>
                                <span className="shrink-0 text-xs text-zinc-500">{timeAgo(t.lastMessageAt)}</span>
                              </span>
                              <span className="mt-0.5 block text-xs text-zinc-400 truncate">
                                {t.lastSenderId === currentUserId ? 'You: ' : ''}
                                {t.lastMessage || 'Open conversation'}
                              </span>
                            </span>
                            {t.unreadCount > 0 ? (
                              <span className="px-1.5 py-0.5 min-w-[20px] text-center rounded-full bg-rose-500 text-white text-[10px] font-mono font-bold leading-none shrink-0">
                                {t.unreadCount}
                              </span>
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
                  transition={tween.fast}
                >
                  {items === null && !loadError && (
                    <div className="divide-y divide-white/[0.06]" aria-busy="true" aria-label="Loading notifications">
                      {[0, 1, 2, 3, 4].map((i) => (
                        <div key={i} className="flex min-h-[72px] items-start gap-3 px-2 py-3">
                          <Skeleton className="h-12 w-12 rounded-full shrink-0 mt-0.5" />
                          <div className="min-w-0 flex-1 space-y-2">
                            <div className="flex items-center justify-between gap-3">
                              <Skeleton className="h-4 w-44 rounded-full" />
                              <Skeleton className="h-3 w-8 rounded-full shrink-0" />
                            </div>
                            <Skeleton className="h-3.5 w-56 rounded-full" />
                            {i % 2 === 0 && (
                              <div className="flex items-center justify-between pt-1">
                                <Skeleton className="h-5 w-16 rounded-full" />
                                <div className="flex -space-x-2">
                                  <Skeleton className="h-9 w-9 rounded-lg border-2 border-black" />
                                  <Skeleton className="h-9 w-9 rounded-lg border-2 border-black" />
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {loadError && (
                    <p role="alert" className="rounded-2xl border border-rose-500/25 bg-rose-500/10 p-4 text-sm text-rose-200">
                      {loadError}
                    </p>
                  )}
                  {showArchivedInbox ? (
                    archivedItems === null ? (
                      <div className="divide-y divide-white/[0.06]" aria-busy="true" aria-label="Loading archived notifications">
                        {[0, 1, 2].map((i) => (
                          <div key={i} className="flex min-h-[72px] items-start gap-3 px-2 py-3">
                            <Skeleton className="h-12 w-12 rounded-full shrink-0 mt-0.5" />
                            <div className="min-w-0 flex-1 space-y-2">
                              <Skeleton className="h-4 w-44 rounded-full" />
                              <Skeleton className="h-3.5 w-56 rounded-full" />
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : archivedItems.length === 0 ? (
                      <div className="flex flex-col items-center gap-3 py-16 text-center">
                        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white/[0.05]">
                          <Archive className="h-6 w-6 text-zinc-500" />
                        </span>
                        <p className="text-base font-semibold text-white">No archived notifications</p>
                        <p className="max-w-[18rem] text-sm leading-relaxed text-zinc-500">
                          Swipe left on any notification and tap Archive to keep it tucked away here.
                        </p>
                      </div>
                    ) : (
                      <motion.ul variants={listMotion.container} initial="hidden" animate="show" className="divide-y divide-white/[0.06]">
                        <AnimatePresence initial={false}>
                          {archivedItems.map((n) => (
                            <motion.li
                              key={n.id}
                              custom={reduced}
                              variants={listMotion.item}
                              exit={{ opacity: 0, height: 0, overflow: 'hidden', transition: tween.fast }}
                            >
                              <SwipeRow
                                label="Archived notification actions"
                                direction="left"
                                height="auto"
                                radius={16}
                                actionWidth={72}
                                commitPastDrawer={0.2}
                                rowColor="#000000"
                                drawerColor="#27272a"
                                actionColor="#e11d48"
                                textColor="#f4f4f5"
                                open={revealedId === n.id}
                                onOpenChange={(v) => setRevealedId(v ? n.id : null)}
                                actions={[
                                  { id: 'delete', label: 'Delete', icon: <Trash2 className="w-[18px] h-[18px]" strokeWidth={2} /> },
                                  {
                                    id: 'unarchive',
                                    label: 'Restore',
                                    icon: <ArchiveRestore className="w-[18px] h-[18px]" strokeWidth={2} />,
                                    color: '#27272a',
                                    dismiss: true,
                                  },
                                ]}
                                onCommit={(action) => {
                                  if (action.id === 'delete') void remove(n, true);
                                  else if (action.id === 'unarchive') void unarchiveNotification(n);
                                }}
                              >
                                <Row
                                  n={n}
                                  partnerPhotoUrl={defaultPartnerPhotoUrl}
                                  onClick={() => openRow(n)}
                                />
                              </SwipeRow>
                            </motion.li>
                          ))}
                        </AnimatePresence>
                      </motion.ul>
                    )
                  ) : (
                    <>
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
                                <SwipeRow
                                  label="Notification actions"
                                  direction="left"
                                  height="auto"
                                  radius={16}
                                  actionWidth={72}
                                  commitPastDrawer={0.2}
                                  rowColor="#000000"
                                  drawerColor="#27272a"
                                  actionColor="#e11d48"
                                  textColor="#f4f4f5"
                                  open={revealedId === n.id}
                                  onOpenChange={(v) => setRevealedId(v ? n.id : null)}
                                  actions={[
                                    { id: 'delete', label: 'Delete', icon: <Trash2 className="w-[18px] h-[18px]" strokeWidth={2} /> },
                                    {
                                      id: 'archive',
                                      label: 'Archive',
                                      icon: <Archive className="w-[18px] h-[18px]" strokeWidth={2} />,
                                      color: '#27272a',
                                      dismiss: true,
                                    },
                                  ]}
                                  onCommit={(action) => {
                                    if (action.id === 'delete') void remove(n);
                                    else if (action.id === 'archive') void archiveNotification(n);
                                  }}
                                >
                                  <Row
                                    n={n}
                                    partnerPhotoUrl={defaultPartnerPhotoUrl}
                                    currentUserId={currentUserId}
                                    dateBusy={dateBusyNotifId === n.id}
                                    handledState={handledDateNotifs[n.id]}
                                    counterOpen={dateCounterNotifId === n.id}
                                    counterDay={dateCounterDay}
                                    counterNote={dateCounterNote}
                                    onToggleCounter={() => {
                                      setDateCounterNotifId((cur) => {
                                        if (cur === n.id) return null;
                                        setDateCounterDay(String(n.payload?.proposedDate || new Date().toISOString().slice(0, 10)));
                                        setDateCounterNote('');
                                        return n.id;
                                      });
                                    }}
                                    onCounterDayChange={setDateCounterDay}
                                    onCounterNoteChange={setDateCounterNote}
                                    onDateAction={(action, proposedDate, note) =>
                                      void handleInlineDateRespond(n, action, proposedDate, note)
                                    }
                                    onOpenDateChat={() => void handleOpenDateRequestChat(n)}
                                    onClick={() => openRow(n)}
                                  />
                                </SwipeRow>
                              </motion.li>
                            ))}
                          </AnimatePresence>
                        </motion.ul>
                      )}
                    </>
                  )}
                </motion.div>
              )}
            </div>
          </main>

          {/* Floating Jump-to-Latest Pill when scrolled up inside a thread */}
          <AnimatePresence>
            {activeThread && !threadLoading && showScrollBottom && (
              <motion.button
                type="button"
                initial={{ opacity: 0, scale: 0.85, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.85, y: 6 }}
                transition={{ duration: 0.16 }}
                onClick={() => {
                  const scroller = messagesScrollRef.current;
                  stickyBottomRef.current = true;
                  setShowScrollBottom(false);
                  if (scroller) scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
                }}
                aria-label="Scroll to latest message"
                className="absolute right-4 bottom-3 z-20 w-9 h-9 rounded-full bg-[#15151E] border border-white/15 text-zinc-200 hover:text-white hover:bg-[#1E1E2A] shadow-xl flex items-center justify-center cursor-pointer active:scale-95"
              >
                <ArrowDown className="w-4 h-4" />
              </motion.button>
            )}
          </AnimatePresence>
        </div>

          {/* Sticky Chat Composer with Telegram-Style Reply Bar pinned above keyboard */}
          {activeThread && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                threadFoldRef.current?.trigger();
              }}
              className="shrink-0 border-t border-white/[0.08] bg-black px-3 sm:px-6 py-2.5 space-y-2"
            >
              <AnimatePresence>
                {replyTarget && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.16 }}
                    className="mx-auto max-w-xl overflow-hidden"
                  >
                    <div className={`flex items-center justify-between gap-2 rounded-xl border-l-2 px-3 py-1.5 ${theme.quoteBarClass}`}>
                      <div className="min-w-0 flex-1">
                        <p className={`text-[11px] font-semibold truncate ${theme.accentTextClass}`}>
                          {replyTarget.senderId === currentUserId ? 'You' : replyTarget.senderName}
                        </p>
                        <p className="text-xs text-zinc-300 truncate">{replyTarget.body}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setReplyTarget(null)}
                        aria-label="Cancel reply"
                        className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="mx-auto max-w-xl flex items-center gap-2">
                <textarea
                  ref={composerRef}
                  rows={1}
                  name="chat_message_body"
                  inputMode="text"
                  enterKeyHint="send"
                  autoComplete="off"
                  autoCorrect="on"
                  autoCapitalize="sentences"
                  spellCheck={true}
                  data-lpignore="true"
                  data-1p-ignore="true"
                  data-form-type="other"
                  maxLength={500}
                  value={replyDraft}
                  onChange={(e) => setReplyDraft(e.target.value)}
                  onFocus={() => {
                    stickyBottomRef.current = true;
                    setShowScrollBottom(false);
                    window.setTimeout(() => {
                      const el = messagesScrollRef.current;
                      if (el) el.scrollTop = el.scrollHeight;
                    }, 90);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      if (replyDraft.trim()) threadFoldRef.current?.trigger();
                    }
                  }}
                  placeholder={`Message ${activeThread.partnerName}...`}
                  className={`flex-1 min-h-[44px] max-h-28 resize-none rounded-2xl bg-[#0A0A0F] border border-white/12 px-4 py-2.5 text-sm leading-snug text-white placeholder:text-zinc-500 focus:outline-none ${theme.focusBorderClass}`}
                />
                <span
                  onPointerDown={(e) => e.preventDefault()}
                  onMouseDown={(e) => e.preventDefault()}
                  className="shrink-0"
                >
                  <FoldSend
                    ref={threadFoldRef}
                    type="submit"
                    iconOnly
                    height={44}
                    radius={22}
                    background={theme.sendBgHex}
                    color={theme.sendInkHex}
                    successColor={theme.sendSuccessHex}
                    errorColor={theme.sendErrorHex}
                    disabled={!replyDraft.trim()}
                    ariaLabel="Send message"
                    onSend={submitThreadReply}
                  />
                </span>
              </div>
            </form>
          )}

          {/* Expandable Partner Photo Viewer */}
          <AnimatePresence>
            {avatarExpanded && (
              <motion.div
                key="avatar-lightbox"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={tween.fast}
                onClick={() => setAvatarExpanded(false)}
                className="fixed inset-0 z-60 bg-black/92 backdrop-blur-md flex flex-col items-center justify-center p-6"
              >
                <button
                  type="button"
                  onClick={() => setAvatarExpanded(false)}
                  aria-label="Close photo preview"
                  className="absolute top-[max(1rem,var(--sat))] right-4 w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
                <motion.div
                  initial={{ scale: 0.9, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.9, opacity: 0 }}
                  transition={spring.sheet}
                  onClick={(e) => e.stopPropagation()}
                  className="flex flex-col items-center gap-4 max-w-sm w-full"
                >
                  {resolvedPartnerPhoto ? (
                    <img
                      src={resolvedPartnerPhoto}
                      alt={resolvedPartnerName}
                      className="w-64 h-64 sm:w-80 sm:h-80 rounded-3xl object-cover border border-white/15 shadow-2xl"
                    />
                  ) : (
                    <div className="w-44 h-44 rounded-full bg-zinc-800 border border-white/15 flex items-center justify-center text-6xl font-bold text-white shadow-2xl">
                      {(resolvedPartnerName || 'P').trim().charAt(0).toUpperCase()}
                    </div>
                  )}
                  <p className="text-base font-bold text-white">{resolvedPartnerName}</p>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

interface ChatBubbleProps {
  m: ChatMessageDoc;
  mine: boolean;
  currentUserId: string;
  theme: ChatThemeTokens;
  isTarget: boolean;
  animateEntrance: boolean;
  deleting: boolean;
  timeAgo: (iso: string) => string;
  onReply: (m: ChatMessageDoc) => void;
  onDelete: (msgId: string) => void;
  onJumpToQuote: (id: string) => void;
}

const ChatBubble: React.FC<ChatBubbleProps> = ({
  m,
  mine,
  currentUserId,
  theme,
  isTarget,
  animateEntrance,
  deleting,
  timeAgo,
  onReply,
  onDelete,
  onJumpToQuote,
}) => {
  const [dragX, setDragX] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const startRef = useRef<{ x: number; y: number; locked: boolean; triggered: boolean } | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const ignoreBackdropClickRef = useRef(false);

  useBackLayer(menuOpen, () => setMenuOpen(false));

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearHoldTimer(), [clearHoldTimer]);

  useEffect(() => {
    if (!menuOpen) return;
    const clearSel = () => {
      try {
        window.getSelection()?.removeAllRanges();
      } catch {
        // optional
      }
    };
    clearSel();
    const raf = window.requestAnimationFrame(clearSel);
    const t = window.setTimeout(clearSel, 80);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [menuOpen]);

  const releaseHoldClickGuard = useCallback(() => {
    if (!ignoreBackdropClickRef.current) return;
    window.setTimeout(() => {
      ignoreBackdropClickRef.current = false;
    }, 120);
  }, []);

  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (!t || t.clientX < 24) return; // leave screen left-edge back gesture clear
    startRef.current = { x: t.clientX, y: t.clientY, locked: false, triggered: false };
    clearHoldTimer();
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      startRef.current = null;
      ignoreBackdropClickRef.current = true;
      setDragX(0);
      try {
        window.getSelection()?.removeAllRanges();
        navigator.vibrate?.(12);
      } catch {
        // optional
      }
      setMenuOpen(true);
    }, 350);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const s = startRef.current;
    const t = e.touches[0];
    if (!s || !t) return;
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
      clearHoldTimer();
    }
    if (!s.locked) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
        startRef.current = null;
        return;
      }
      if (dx > 8 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        s.locked = true;
      } else {
        return;
      }
    }
    e.stopPropagation();
    const clamped = Math.max(0, Math.min(64, dx * 0.65));
    setDragX(clamped);
    if (clamped >= 42) s.triggered = true;
  };

  const handleTouchEnd = () => {
    clearHoldTimer();
    releaseHoldClickGuard();
    const triggered = Boolean(startRef.current?.triggered);
    startRef.current = null;
    setDragX(0);
    if (triggered) onReply(m);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    clearHoldTimer();
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      ignoreBackdropClickRef.current = true;
      try {
        window.getSelection()?.removeAllRanges();
      } catch {
        // optional
      }
      setMenuOpen(true);
    }, 350);
  };

  const handleMouseEnd = () => {
    clearHoldTimer();
    releaseHoldClickGuard();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(m.body);
      setCopied(true);
      window.setTimeout(() => {
        setCopied(false);
        setMenuOpen(false);
      }, 350);
    } catch {
      setMenuOpen(false);
    }
  };

  const replyAlpha = Math.min(1, dragX / 42);

  return (
    <>
      <motion.div
        id={`chat-msg-${m.id}`}
        data-chat-bubble="true"
        initial={animateEntrance ? { opacity: 0, y: 10, scale: 0.96 } : false}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onMouseDown={handleMouseDown}
        onMouseUp={handleMouseEnd}
        onMouseLeave={handleMouseEnd}
        onContextMenu={(e) => {
          e.preventDefault();
          clearHoldTimer();
          ignoreBackdropClickRef.current = false;
          try {
            window.getSelection()?.removeAllRanges();
          } catch {
            // optional
          }
          setMenuOpen(true);
        }}
        style={{
          WebkitUserSelect: 'none',
          userSelect: 'none',
          WebkitTouchCallout: 'none',
        }}
        className={`chat-no-select group relative flex items-end gap-1.5 select-none [&_*]:select-none ${mine ? 'justify-end' : 'justify-start'}`}
      >
        {dragX > 2 && (
          <span
            aria-hidden="true"
            style={{ opacity: replyAlpha, transform: `scale(${0.75 + replyAlpha * 0.25})` }}
            className="absolute left-1 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-white/10 text-white flex items-center justify-center pointer-events-none"
          >
            <CornerUpLeft className="w-3.5 h-3.5" />
          </span>
        )}

        {mine && (
          <button
            type="button"
            onClick={() => onReply(m)}
            aria-label="Reply to message"
            className="hidden sm:flex opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 rounded-full text-zinc-500 hover:text-white transition-opacity cursor-pointer shrink-0 items-center justify-center"
          >
            <CornerUpLeft className="w-3.5 h-3.5" />
          </button>
        )}

        <div
          style={{
            transform: dragX > 0 ? `translate3d(${dragX}px, 0, 0)` : undefined,
            transition: dragX === 0 ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none',
            WebkitTouchCallout: 'none',
            WebkitUserSelect: 'none',
            userSelect: 'none',
          }}
          className={`max-w-[82%] rounded-2xl border px-3.5 py-2 space-y-1 select-none [&_*]:select-none ${
            mine ? `rounded-br-sm ${theme.mineBubbleClass}` : 'rounded-bl-sm bg-[#111118] border-white/[0.08] text-zinc-100'
          } ${isTarget ? 'ring-2 ring-white/50' : ''} ${menuOpen ? 'ring-2 ring-white/35 scale-[0.98]' : ''}`}
        >
          {m.replyTo && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onJumpToQuote(m.replyTo!.id);
              }}
              className={`w-full text-left rounded-lg border-l-2 px-2.5 py-1.5 mb-1 ${theme.quoteBarClass} cursor-pointer`}
            >
              <p className={`text-[10px] font-semibold truncate ${theme.accentTextClass}`}>
                {m.replyTo.senderId === currentUserId ? 'You' : m.replyTo.senderName}
              </p>
              <p className="text-[11px] text-zinc-300 truncate">{m.replyTo.body}</p>
            </button>
          )}
          <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{m.body}</p>
          <p className="text-[10px] font-mono text-zinc-400 text-right leading-none pt-0.5">
            {timeAgo(m.createdAt)}
          </p>
        </div>

        {!mine && (
          <button
            type="button"
            onClick={() => onReply(m)}
            aria-label="Reply to message"
            className="hidden sm:flex opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 rounded-full text-zinc-500 hover:text-white transition-opacity cursor-pointer shrink-0 items-center justify-center"
          >
            <CornerUpLeft className="w-3.5 h-3.5" />
          </button>
        )}
      </motion.div>

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {menuOpen && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                onClick={() => {
                  if (ignoreBackdropClickRef.current) return;
                  setMenuOpen(false);
                }}
                className="chat-no-select fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm flex items-center justify-center p-5"
                style={{
                  WebkitUserSelect: 'none',
                  userSelect: 'none',
                  WebkitTouchCallout: 'none',
                }}
              >
                <motion.div
                  initial={{ opacity: 0, scale: 0.94, y: 10 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.94, y: 8 }}
                  transition={spring.snappy}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-xs space-y-2.5"
                >
                  <div
                    className={`rounded-2xl border px-3.5 py-2.5 space-y-1 ${
                      mine ? theme.mineBubbleClass : 'bg-[#111118] border-white/[0.1] text-zinc-100'
                    }`}
                  >
                    <p className="text-sm leading-relaxed break-words whitespace-pre-wrap line-clamp-5">
                      {m.body}
                    </p>
                    <p className="text-[10px] font-mono text-zinc-400 text-right leading-none">
                      {timeAgo(m.createdAt)}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-[#14141C] border border-white/[0.1] overflow-hidden divide-y divide-white/[0.06] shadow-2xl">
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onReply(m);
                      }}
                      className="w-full px-4 py-3 text-left text-sm font-medium text-zinc-100 hover:bg-white/[0.06] flex items-center justify-between transition-colors cursor-pointer"
                    >
                      <span>Reply</span>
                      <CornerUpLeft className="w-4 h-4 text-zinc-400" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy()}
                      className="w-full px-4 py-3 text-left text-sm font-medium text-zinc-100 hover:bg-white/[0.06] flex items-center justify-between transition-colors cursor-pointer"
                    >
                      <span>{copied ? 'Copied' : 'Copy'}</span>
                      {copied ? (
                        <Check className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <Copy className="w-4 h-4 text-zinc-400" />
                      )}
                    </button>
                    {mine && (
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => {
                          setMenuOpen(false);
                          onDelete(m.id);
                        }}
                        className="w-full px-4 py-3 text-left text-sm font-semibold text-rose-300 hover:bg-rose-500/10 flex items-center justify-between transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <span>{deleting ? 'Deleting…' : 'Delete message'}</span>
                        <Trash2 className="w-4 h-4 text-rose-400" />
                      </button>
                    )}
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
};

const Row: React.FC<{
  n: ApiNotification;
  partnerPhotoUrl?: string | null;
  currentUserId?: string;
  dateBusy?: boolean;
  handledState?: 'accepted' | 'countered' | 'declined';
  counterOpen?: boolean;
  counterDay?: string;
  counterNote?: string;
  onToggleCounter?: () => void;
  onCounterDayChange?: (day: string) => void;
  onCounterNoteChange?: (note: string) => void;
  onDateAction?: (action: 'accept' | 'counter' | 'decline', proposedDate?: string, note?: string) => void;
  onOpenDateChat?: () => void;
  onClick: () => void;
}> = ({
  n,
  partnerPhotoUrl,
  currentUserId,
  dateBusy = false,
  handledState,
  counterOpen = false,
  counterDay = '',
  counterNote = '',
  onToggleCounter,
  onCounterDayChange,
  onCounterNoteChange,
  onDateAction,
  onOpenDateChat,
  onClick,
}) => {
  const { icon, title, body, tone } = describe(n);
  const thumbs = n.suggestion?.outfit?.items ?? [];
  const serverSettledState: 'accepted' | 'countered' | 'declined' | undefined =
    n.dateRequestStatus === 'accepted'
      ? 'accepted'
      : n.dateRequestStatus === 'declined' || n.dateRequestStatus === 'cancelled'
        ? 'declined'
        : n.dateRequestStatus === 'countered' && n.dateRequestAwaitingMe === false
          ? 'countered'
          : undefined;
  const effectiveDateState = handledState ?? serverSettledState;
  const hasDateRequestActions =
    n.type === 'date_request' &&
    Boolean(n.payload?.requestId) &&
    Boolean(onDateAction) &&
    !effectiveDateState &&
    (!n.sender?.userId || n.sender.userId !== currentUserId);
  const hasDateReplyChat =
    n.type === 'date_request_reply' && Boolean(n.payload?.requestId) && Boolean(onOpenDateChat);

  return (
    <div className="w-full rounded-2xl transition-colors hover:bg-white/[0.03]">
      <button
        type="button"
        onClick={onClick}
        className="flex w-full min-h-[72px] items-center gap-3 px-2 py-3 text-left active:bg-white/[0.07] cursor-pointer"
      >
        <span className="relative shrink-0">
          {n.sender && (n.type.startsWith('outfit_') || n.type === 'cycle_care_checkin' || n.type === 'thread_message' || n.type === 'date_request' || n.type === 'date_request_reply' || n.type === 'date_fit_request' || n.type === 'question_answered' || n.type === 'question_completed') ? (
            <UserAvatar name={n.sender.displayName} photoUrl={partnerPhotoUrl} size="lg" />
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
          {body && <span className="mt-0.5 block text-sm leading-snug text-zinc-400 text-pretty line-clamp-2">{body}</span>}
          {effectiveDateState && (
            <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-white/[0.06] border border-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-200 capitalize">
              {effectiveDateState === 'accepted'
                ? 'Confirmed ❤️'
                : effectiveDateState === 'declined' && n.dateRequestStatus === 'cancelled'
                  ? 'cancelled'
                  : effectiveDateState}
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

      {hasDateRequestActions && (
        <div className="px-2 pb-3 pl-[68px] space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={dateBusy}
              onClick={() => onDateAction?.('accept')}
              className="h-8 px-3 rounded-full bg-white hover:bg-zinc-200 text-[11px] font-semibold text-zinc-950 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Accept</span>
            </button>
            <button
              type="button"
              disabled={dateBusy}
              onClick={() => onToggleCounter?.()}
              className="h-8 px-3 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>Suggest Date</span>
            </button>
            <button
              type="button"
              disabled={dateBusy}
              onClick={() => onDateAction?.('decline')}
              className="h-8 px-3 rounded-full bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[11px] font-semibold text-rose-300 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <X className="w-3.5 h-3.5" />
              <span>Decline</span>
            </button>
            {onOpenDateChat && (
              <button
                type="button"
                disabled={dateBusy}
                onClick={onOpenDateChat}
                className="h-8 px-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>Chat</span>
              </button>
            )}
          </div>

          {counterOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (counterDay) onDateAction?.('counter', counterDay, counterNote);
              }}
              className="rounded-xl bg-black/70 border border-white/10 p-2.5 space-y-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={counterDay}
                  onChange={(e) => onCounterDayChange?.(e.target.value)}
                  required
                  className="h-8 rounded-lg bg-zinc-900 border border-white/10 px-2.5 text-xs text-white focus:outline-none focus:border-white/25"
                />
                <input
                  type="text"
                  value={counterNote}
                  onChange={(e) => onCounterNoteChange?.(e.target.value)}
                  placeholder="Optional note..."
                  maxLength={200}
                  className="flex-1 min-w-[120px] h-8 rounded-lg bg-zinc-900 border border-white/10 px-2.5 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/25"
                />
                <button
                  type="submit"
                  disabled={dateBusy || !counterDay}
                  className="h-8 px-3 rounded-lg bg-white text-zinc-950 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Send
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {hasDateReplyChat && (
        <div className="px-2 pb-3 pl-[68px] flex items-center gap-1.5">
          <button
            type="button"
            disabled={dateBusy}
            onClick={onOpenDateChat}
            className="h-8 px-3 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>Chat</span>
          </button>
        </div>
      )}
    </div>
  );
};

function describe(n: ApiNotification): {
  icon: React.ReactNode;
  title: string;
  body: string;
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
        body: 'Your last bottle is finished.',
        tone: 'bg-amber-500/15 text-amber-300',
      };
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
        body: p.detail || 'Cycle update',
        tone: 'bg-rose-500/15 text-rose-300',
      };
    case 'cycle_care_checkin':
      return {
        icon: <Heart className="h-5 w-5" />,
        title: who,
        body: p.message || 'Thinking of you today.',
        tone: 'bg-rose-500/15 text-rose-300',
      };
    case 'thread_message':
      return {
        icon: <MessageCircle className="h-5 w-5" />,
        title: who,
        body: p.message || 'New message',
        tone: 'bg-rose-500/15 text-rose-300',
      };
    case 'date_request':
      return {
        icon: <Heart className="h-5 w-5" />,
        title: p.action === 'countered' ? `${who} suggested a new date` : `${who} sent a date invite`,
        body: [p.ideaTitle, p.proposedDate, p.message].filter(Boolean).join(' · '),
        tone: 'bg-rose-500/15 text-rose-300',
      };
    case 'date_request_reply':
      return {
        icon: <Calendar className="h-5 w-5" />,
        title:
          p.action === 'accepted'
            ? `${who} said yes to "${p.ideaTitle || 'your date'}" ❤️`
            : `${who} replied to "${p.ideaTitle || 'your date'}"`,
        body: p.action === 'accepted' ? `Confirmed for ${p.proposedDate || 'soon'}` : p.note || 'Tap to view Dates',
        tone: p.action === 'accepted' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/10 text-white',
      };
    case 'date_reminder':
      return {
        icon: <Calendar className="h-5 w-5" />,
        title: p.when === 'today' ? `Today’s Date: ${p.title || 'Date'}` : `Tomorrow’s Date: ${p.title || 'Date'}`,
        body: [p.plannedDate, p.plannedTime, p.venue].filter(Boolean).join(' · '),
        tone: 'bg-rose-500/15 text-rose-300',
      };
    case 'date_fit_request':
      return {
        icon: <Heart className="h-5 w-5" />,
        title:
          p.action === 'linked'
            ? `${who} picked "${p.outfitName || 'a fit'}" for ${p.title || 'your date'}`
            : `${who} asked for a fit for ${p.title || 'your date'}`,
        body: p.action === 'linked' ? `${p.plannedDate || 'Upcoming Date'} · Tap to view` : p.note || [p.plannedDate, p.venue].filter(Boolean).join(' · ') || 'Tap to pick from Fits',
        tone: 'bg-rose-500/15 text-rose-300',
      };
    case 'question_answered':
      return {
        icon: <MessageCircleQuestion className="h-5 w-5" />,
        title: p.titleText || `${who} just answered a question ❤️`,
        body: p.promptPreview ? `View Question · ${p.promptPreview}` : 'Tap to reveal their answer & reply',
        tone: 'bg-accent-500/15 text-accent-300',
      };
    case 'question_completed':
      return {
        icon: <MessageCircleQuestion className="h-5 w-5" />,
        title: p.titleText || `${who} just answered your question ❤️`,
        body: p.promptPreview ? `Both answers unlocked · ${p.promptPreview}` : 'Tap to view & continue in Chat',
        tone: 'bg-emerald-500/15 text-emerald-300',
      };
    case 'question_daily_ready':
      return {
        icon: <MessageCircleQuestion className="h-5 w-5" />,
        title: 'Today’s Daily Challenge is ready',
        body: p.promptPreview || 'Swipe through prompts & answer 3 together today.',
        tone: 'bg-accent-500/15 text-accent-300',
      };
    case 'question_expiring':
      return {
        icon: <AlarmClock className="h-5 w-5" />,
        title: p.titleText || `${who} is still waiting on your answer`,
        body: p.promptPreview ? `Reply before it expires · ${p.promptPreview}` : 'Reply within 24 hours',
        tone: 'bg-amber-500/15 text-amber-300',
      };
    default:
      return { icon: <HeartHandshake className="h-5 w-5" />, title: 'Update', body: '', tone: 'bg-white/10 text-white' };
  }
}
