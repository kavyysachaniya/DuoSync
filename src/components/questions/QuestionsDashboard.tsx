import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Camera,
  ChevronRight,
  Clock,
  Flame,
  Heart,
  Layers,
  Loader2,
  MessageCircle,
  MessageCircleHeart,
  RotateCcw,
  Search,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  INTIMACY_LEVELS,
  INTIMACY_LEVEL_META,
  QUESTION_COLLECTIONS,
  QUESTION_SUBCATEGORIES,
  type IntimacyLevel,
  type QuestionCatalogItem,
  type QuestionSessionDoc,
  type QuestionsOverviewDoc,
} from '../../../shared/questions';
import { api } from '../../services/apiClient';
import { spring } from '../../design/motion';
import { useToast } from '../ui';
import { QuestionHistoryView } from './QuestionHistoryView';
import { QuestionSessionModal } from './QuestionSessionModal';
import { QuestionSwipeDeckModal, buildDeckCards } from './QuestionSwipeDeckModal';
import { StreakDetailModal } from './StreakDetailModal';

type QuestionsSubTab = 'overview' | 'explore' | 'history';

interface Props {
  currentUserId: string;
  selfName: string;
  partnerId: string | null;
  partnerName: string | null;
  driveConnected: boolean;
  isActive: boolean;
  syncVersion?: number;
  requestedNav?: {
    sessionId?: string | null;
    tab?: QuestionsSubTab;
    token: number;
  } | null;
  onOpenChatThread: (threadId: string) => void;
  onOpenSettings: () => void;
}

function questionTypeChip(type: 'text' | 'wml' | 'photo') {
  if (type === 'wml') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-sky-300">
        <Users className="w-3 h-3" />
        Who’s More Likely
      </span>
    );
  }
  if (type === 'photo') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
        <Camera className="w-3 h-3" />
        Photo
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
      <MessageCircleHeart className="w-3 h-3" />
      Question
    </span>
  );
}

export const QuestionsDashboard: React.FC<Props> = ({
  currentUserId,
  selfName,
  partnerId,
  partnerName,
  driveConnected,
  isActive,
  syncVersion,
  requestedNav,
  onOpenChatThread,
  onOpenSettings,
}) => {
  const toast = useToast();

  // Always declare all hooks at the top unconditionally
  const [subTab, setSubTab] = useState<QuestionsSubTab>('overview');
  const [overview, setOverview] = useState<QuestionsOverviewDoc | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [historyRefreshToken, setHistoryRefreshToken] = useState(0);

  // Explore catalog state
  const [exploreCollection, setExploreCollection] = useState<string>('love-romance');
  const [exploreIntimacy, setExploreIntimacy] = useState<IntimacyLevel | 'all'>('all');
  const [exploreSubcategory, setExploreSubcategory] = useState<string>('all');
  const [exploreSearchInput, setExploreSearchInput] = useState('');
  const [exploreSearch, setExploreSearch] = useState('');
  const [exploreQuestions, setExploreQuestions] = useState<QuestionCatalogItem[]>([]);
  const [loadingExplore, setLoadingExplore] = useState(false);
  const [startingQuestionId, setStartingQuestionId] = useState<string | null>(null);

  // Modals & Swipe Deck state
  const [activeSession, setActiveSession] = useState<QuestionSessionDoc | null>(null);
  const [deepLinkSessionId, setDeepLinkSessionId] = useState<string | null>(null);
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [streakModalOpen, setStreakModalOpen] = useState(false);
  const [deckOpen, setDeckOpen] = useState(false);
  const [deckExtras, setDeckExtras] = useState<QuestionCatalogItem[]>([]);
  const [ignoredKeys, setIgnoredKeys] = useState<Set<string>>(() => new Set());

  // Persist daily skipped keys locally so swiping to ignore tucks cards aside cleanly per IST day
  useEffect(() => {
    if (!overview?.todayIst) return;
    try {
      const raw = localStorage.getItem(`duosync_q_ignored_${overview.todayIst}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setIgnoredKeys(new Set(parsed.map(String)));
      } else {
        setIgnoredKeys(new Set());
      }
    } catch {
      /* ignore */
    }
  }, [overview?.todayIst]);

  const persistIgnoredKeys = useCallback(
    (next: Set<string>) => {
      if (!overview?.todayIst) return;
      try {
        localStorage.setItem(`duosync_q_ignored_${overview.todayIst}`, JSON.stringify([...next]));
      } catch {
        /* ignore */
      }
    },
    [overview?.todayIst]
  );

  const handleIgnoreCard = useCallback(
    (key: string) => {
      setIgnoredKeys((prev) => {
        const next = new Set(prev);
        next.add(key);
        persistIgnoredKeys(next);
        return next;
      });
    },
    [persistIgnoredKeys]
  );

  const handleUndoIgnore = useCallback(
    (key: string) => {
      setIgnoredKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        persistIgnoredKeys(next);
        return next;
      });
    },
    [persistIgnoredKeys]
  );

  const resetIgnoredCards = useCallback(() => {
    const empty = new Set<string>();
    setIgnoredKeys(empty);
    persistIgnoredKeys(empty);
  }, [persistIgnoredKeys]);

  // Fetch extra curated prompts across collections so the swipe deck goes beyond just Daily 3
  useEffect(() => {
    let cancelled = false;
    api.questions
      .explore()
      .then((res) => {
        if (!cancelled) {
          // Mix a balanced selection across collections cleanly
          const picked: QuestionCatalogItem[] = [];
          const perCol = new Map<string, number>();
          for (const item of res.questions) {
            const cnt = perCol.get(item.collectionSlug) ?? 0;
            if (cnt < 2) {
              picked.push(item);
              perCol.set(item.collectionSlug, cnt + 1);
            }
            if (picked.length >= 14) break;
          }
          setDeckExtras(picked);
        }
      })
      .catch(() => {
        /* Overview sessions remain available cleanly even if extra fetch skips */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadOverview = useCallback(async (silent = false) => {
    if (!silent) setLoadingOverview(true);
    try {
      const res = await api.questions.overview();
      setOverview(res.overview);
    } catch (err) {
      if (!silent) toast(err instanceof Error ? err.message : 'Could not load Questions.', 'error');
    } finally {
      setLoadingOverview(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

  useEffect(() => {
    if (isActive && overview) {
      void loadOverview(true);
    }
  }, [syncVersion, isActive]);

  // Handle notification / deep-link jumps cleanly
  useEffect(() => {
    if (!requestedNav) return;
    if (requestedNav.tab) setSubTab(requestedNav.tab);
    if (requestedNav.sessionId) {
      setActiveSession(null);
      setDeepLinkSessionId(requestedNav.sessionId);
      setSessionModalOpen(true);
    }
  }, [requestedNav]);

  // Debounce Explore search
  useEffect(() => {
    const t = window.setTimeout(() => setExploreSearch(exploreSearchInput.trim()), 260);
    return () => window.clearTimeout(t);
  }, [exploreSearchInput]);

  // Load Explore questions when Explore tab is active or filters change
  useEffect(() => {
    if (subTab !== 'explore') return;
    let cancelled = false;
    setLoadingExplore(true);
    api.questions
      .explore({
        collection: exploreCollection,
        subcategory: exploreSubcategory === 'all' ? undefined : exploreSubcategory,
        intimacyLevel:
          exploreCollection === 'intimacy-desire' && exploreIntimacy !== 'all'
            ? exploreIntimacy
            : undefined,
        search: exploreSearch || undefined,
      })
      .then((res) => {
        if (!cancelled) setExploreQuestions(res.questions);
      })
      .catch((err) => {
        if (!cancelled) toast(err instanceof Error ? err.message : 'Could not load questions.', 'error');
      })
      .finally(() => {
        if (!cancelled) setLoadingExplore(false);
      });
    return () => {
      cancelled = true;
    };
  }, [subTab, exploreCollection, exploreSubcategory, exploreIntimacy, exploreSearch, toast]);

  const subcategoriesForExplore = useMemo(() => {
    return QUESTION_SUBCATEGORIES.filter((s) => {
      if (s.collectionSlug !== exploreCollection) return false;
      if (exploreCollection === 'intimacy-desire' && exploreIntimacy !== 'all') {
        return s.intimacyLevel === exploreIntimacy;
      }
      return true;
    });
  }, [exploreCollection, exploreIntimacy]);

  const handleOpenSession = (session: QuestionSessionDoc) => {
    setDeepLinkSessionId(null);
    setActiveSession(session);
    setSessionModalOpen(true);
  };

  const handleStartExploreQuestion = async (item: QuestionCatalogItem) => {
    setStartingQuestionId(item.id);
    try {
      const res = item.activeSessionId
        ? await api.questions.getSession(item.activeSessionId)
        : await api.questions.startExplore(item.id);
      setDeepLinkSessionId(null);
      setActiveSession(res.session);
      setSessionModalOpen(true);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not open question.', 'error');
    } finally {
      setStartingQuestionId(null);
    }
  };

  const handleSessionUpdated = (updated: QuestionSessionDoc) => {
    setActiveSession(updated);
    setHistoryRefreshToken((n) => n + 1);
    void loadOverview(true);
  };

  const jumpToCollection = (slug: string, intimacy?: IntimacyLevel) => {
    setExploreCollection(slug);
    setExploreIntimacy(intimacy ?? 'all');
    setExploreSubcategory('all');
    setSubTab('explore');
  };

  const streakCount = overview?.streak.currentStreak ?? 0;
  const deckCards = useMemo(() => {
    if (!overview) return [];
    return buildDeckCards(
      overview.pendingFromPartner,
      overview.daily3,
      overview.exploreActive,
      deckExtras,
      ignoredKeys
    );
  }, [overview, deckExtras, ignoredKeys]);

  return (
    <section className="space-y-5 pb-6">
      {/* Header Row */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
            Shared Connection
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-white">Us</h1>
          <p className="mt-0.5 text-xs sm:text-sm text-zinc-400">
            Daily 3 prompts, shared collections &amp; streaks
          </p>
        </div>

        <button
          type="button"
          onClick={() => setStreakModalOpen(true)}
          className="shrink-0 min-h-[40px] px-3.5 py-2 rounded-full bg-[#0A0A0F] hover:bg-white/[0.06] border border-white/10 inline-flex items-center gap-2 transition-colors cursor-pointer"
          aria-label="Open streak details"
        >
          <Flame className="w-4 h-4 text-accent-400" strokeWidth={1.8} />
          <span className="text-xs font-semibold text-white">
            {streakCount} {streakCount === 1 ? 'day' : 'days'}
          </span>
        </button>
      </div>

      {/* Sub-view Pill Switcher: Overview | Explore | History */}
      <div className="relative p-1 rounded-full bg-[#0A0A0F] border border-white/[0.09] grid grid-cols-3 items-center max-w-md">
        <motion.div
          initial={false}
          className="absolute top-1 bottom-1 rounded-full bg-white shadow-sm pointer-events-none"
          style={{ width: 'calc((100% - 8px) / 3)', left: '4px' }}
          animate={{
            x: subTab === 'overview' ? '0%' : subTab === 'explore' ? '100%' : '200%',
          }}
          transition={spring.pill}
        />
        {(['overview', 'explore', 'history'] as const).map((tabId) => (
          <button
            key={tabId}
            type="button"
            onClick={() => setSubTab(tabId)}
            className={`relative z-10 min-h-[36px] rounded-full text-xs font-semibold capitalize transition-colors cursor-pointer ${
              subTab === tabId ? 'text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {tabId}
          </button>
        ))}
      </div>

      {/* ── OVERVIEW TAB ───────────────────────────────────────────────────── */}
      {subTab === 'overview' && (
        <div className="space-y-6">
          {loadingOverview && !overview ? (
            <div className="py-16 flex justify-center">
              <Loader2 className="w-6 h-6 text-accent-400 animate-spin" />
            </div>
          ) : !overview ? (
            <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-6 text-center text-sm text-zinc-400">
              Could not load your Questions feed right now.
            </div>
          ) : (
            <>
              {/* 0. Swipeable Deck Launcher Card (Pending + Daily 3 + Open + Explore) */}
              <div className="space-y-2">
                <div className="relative mx-auto">
                  <div
                    aria-hidden="true"
                    className="h-3 mx-4 rounded-t-3xl bg-[#0A0A0F]/60 border-x border-t border-white/[0.06]"
                  />
                  <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.11] p-4 sm:p-5 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setDeckOpen(true)}
                      className="min-w-0 flex-1 text-left space-y-1.5 cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#8BB8FF]/[0.14] border border-[#8BB8FF]/25 text-[11px] font-semibold text-[#8BB8FF]">
                          <Layers className="w-3 h-3" />
                          Question Deck
                        </span>
                        <span className="text-[11px] text-zinc-400">
                          {deckCards.length} ready
                        </span>
                      </div>
                      <h2 className="text-base sm:text-lg font-semibold text-white leading-snug">
                        {deckCards.length > 0
                          ? deckCards[0].prompt
                          : 'All caught up — tap to review'}
                      </h2>
                      <p className="text-xs text-zinc-400">
                        Open swipeable cards · Swipe to ignore or tap Answer right inside
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setDeckOpen(true)}
                      className="shrink-0 min-h-[42px] px-4 rounded-2xl bg-[#8BB8FF] hover:bg-[#9ec4ff] text-xs font-bold text-zinc-950 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <span>Open Cards</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {ignoredKeys.size > 0 && (
                  <div className="flex justify-end px-1">
                    <button
                      type="button"
                      onClick={resetIgnoredCards}
                      className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-[#8BB8FF] cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restore {ignoredKeys.size} skipped</span>
                    </button>
                  </div>
                )}
              </div>

              {/* 1. Pending From Partner (2-Column Grid) */}
              {overview.pendingFromPartner.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between px-1">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-[#8BB8FF] animate-pulse" />
                      <h2 className="text-sm font-semibold text-white">
                        Waiting for You ({overview.pendingFromPartner.length})
                      </h2>
                    </div>
                    <span className="text-[11px] text-zinc-500">
                      Quota-free
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                    {overview.pendingFromPartner.map((sess) => (
                      <button
                        key={sess.id}
                        type="button"
                        onClick={() => handleOpenSession(sess)}
                        className="text-left rounded-3xl bg-[#8BB8FF]/[0.08] hover:bg-[#8BB8FF]/[0.13] border border-[#8BB8FF]/30 p-3.5 sm:p-4 flex flex-col justify-between gap-3 transition-colors cursor-pointer"
                      >
                        <div className="space-y-1.5">
                          <span className="text-[10px] sm:text-[11px] font-semibold text-[#8BB8FF] block truncate">
                            {partnerName || 'Partner'} answered ❤️
                          </span>
                          <p className="text-xs sm:text-sm font-semibold text-white leading-snug line-clamp-3">
                            {sess.prompt}
                          </p>
                        </div>
                        <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-white/[0.08]">
                          <span className="text-[10px] text-zinc-400 truncate">{sess.collectionTitle}</span>
                          <span className="shrink-0 inline-flex items-center rounded-full bg-white text-zinc-950 px-2 py-0.5 text-[10px] font-bold">
                            Reply
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 2. Daily 3 Deck (2-Column Grid) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 px-1">
                  <div>
                    <h2 className="text-base font-semibold text-white">Daily 3</h2>
                    <p className="text-[11px] text-zinc-400">
                      Refreshes at 12:00 AM IST
                    </p>
                  </div>
                  <div className="px-3 py-1 rounded-full bg-[#0A0A0F] border border-white/10 text-xs font-medium text-zinc-200">
                    {overview.dailyQuota.remaining} of {overview.dailyQuota.limit} left
                  </div>
                </div>

                {overview.daily3.length === 0 ? (
                  <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-6 text-center space-y-1.5">
                    <Sparkles className="w-5 h-5 text-[#8BB8FF] mx-auto" />
                    <p className="text-sm font-semibold text-white">All Daily 3 answered together!</p>
                    <p className="text-xs text-zinc-400">
                      Open the Deck above or explore collections below anytime — Explore never uses daily quota.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                    {overview.daily3.map((sess) => {
                      const answeredByMe = Boolean(sess.myAnswer);
                      const partnerWaiting = sess.partnerAnswered && !sess.myAnswer;
                      return (
                        <button
                          key={sess.id}
                          type="button"
                          onClick={() => handleOpenSession(sess)}
                          className="text-left rounded-3xl bg-[#0A0A0F] hover:bg-white/[0.05] border border-white/[0.09] p-3.5 sm:p-4 flex flex-col justify-between gap-3 transition-colors cursor-pointer min-h-[156px]"
                        >
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-[10px] font-medium text-zinc-300 truncate">
                                {sess.collectionTitle}
                              </span>
                              {sess.slotNumber && (
                                <span className="text-[10px] text-zinc-500 shrink-0">
                                  #{sess.slotNumber}
                                </span>
                              )}
                            </div>
                            <p className="text-xs sm:text-sm font-semibold text-white leading-snug line-clamp-3">
                              {sess.prompt}
                            </p>
                          </div>

                          <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-white/[0.06]">
                            {questionTypeChip(sess.questionType)}
                            {answeredByMe ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-300 shrink-0">
                                <Clock className="w-3 h-3" />
                                Waiting
                              </span>
                            ) : partnerWaiting ? (
                              <span className="inline-flex items-center rounded-full bg-[#8BB8FF] text-zinc-950 px-2 py-0.5 text-[10px] font-bold shrink-0">
                                Reply
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-white shrink-0">
                                Answer <ChevronRight className="w-3 h-3" />
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 2b. Active Explore / Prior-day waiting items (2-Column Grid) */}
              {overview.exploreActive.length > 0 && (
                <div className="space-y-2.5">
                  <h2 className="text-sm font-semibold text-zinc-300 px-1">Open Questions</h2>
                  <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                    {overview.exploreActive.map((sess) => (
                      <button
                        key={sess.id}
                        type="button"
                        onClick={() => handleOpenSession(sess)}
                        className="text-left rounded-3xl bg-[#0A0A0F] hover:bg-white/[0.05] border border-white/[0.08] p-3.5 flex flex-col justify-between gap-2.5 cursor-pointer"
                      >
                        <div className="space-y-1.5">
                          <span className="text-[10px] text-[#8BB8FF] font-medium block truncate">
                            {sess.collectionTitle}
                          </span>
                          <p className="text-xs sm:text-sm font-medium text-white leading-snug line-clamp-3">
                            {sess.prompt}
                          </p>
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-zinc-400 pt-1.5 border-t border-white/[0.05]">
                          <span>{sess.source === 'daily' ? 'Carryover' : 'Explore'}</span>
                          <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 3. Explore Collections Showcase (2-Column Grid) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-base font-semibold text-white">Explore Collections</h2>
                  <button
                    type="button"
                    onClick={() => setSubTab('explore')}
                    className="text-xs font-medium text-[#8BB8FF] hover:text-white cursor-pointer"
                  >
                    Browse all
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                  {QUESTION_COLLECTIONS.map((col) => (
                    <div
                      key={col.slug}
                      className={`rounded-3xl border p-3.5 sm:p-4 space-y-2.5 ${
                        col.isIntimacy
                          ? 'bg-rose-500/[0.06] border-rose-400/25 col-span-2'
                          : 'bg-[#0A0A0F] border-white/[0.08]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => jumpToCollection(col.slug)}
                        className="w-full text-left flex items-start justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            {col.isIntimacy && <Heart className="w-4 h-4 text-rose-400 shrink-0" />}
                            <h3 className="text-xs sm:text-sm font-semibold text-white leading-snug">{col.title}</h3>
                          </div>
                          <p className="mt-0.5 text-[11px] sm:text-xs text-zinc-400 line-clamp-2">{col.subtitle}</p>
                        </div>
                        <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0 mt-0.5" />
                      </button>

                      {col.isIntimacy && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {INTIMACY_LEVELS.map((lvl) => (
                            <button
                              key={lvl}
                              type="button"
                              onClick={() => jumpToCollection('intimacy-desire', lvl)}
                              className="min-h-[30px] px-3 rounded-full bg-white/[0.06] hover:bg-rose-500/20 border border-white/10 text-xs font-medium text-rose-100 transition-colors cursor-pointer"
                            >
                              {INTIMACY_LEVEL_META[lvl].label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* 4. Recently Completed Conversations */}
              {overview.recentCompleted.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between px-1">
                    <h2 className="text-base font-semibold text-white">Recently Completed</h2>
                    <button
                      type="button"
                      onClick={() => setSubTab('history')}
                      className="text-xs font-medium text-accent-300 hover:text-accent-200 cursor-pointer"
                    >
                      View history
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {overview.recentCompleted.slice(0, 5).map((sess) => (
                      <div
                        key={sess.id}
                        className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 flex items-center justify-between gap-3"
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenSession(sess)}
                          className="text-left min-w-0 flex-1 space-y-1 cursor-pointer"
                        >
                          <span className="text-[11px] text-zinc-400">
                            {sess.collectionTitle} · {sess.subcategoryTitle}
                          </span>
                          <p className="text-sm font-semibold text-white truncate">{sess.prompt}</p>
                        </button>
                        {sess.chatThreadId && (
                          <button
                            type="button"
                            onClick={() => onOpenChatThread(sess.chatThreadId!)}
                            className="shrink-0 min-h-[34px] px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.13] border border-white/10 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <MessageCircle className="w-3.5 h-3.5 text-accent-300" />
                            <span>Chat</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ── EXPLORE TAB ────────────────────────────────────────────────────── */}
      {subTab === 'explore' && (
        <div className="space-y-4">
          {/* Search + Collection Horizontal Pills */}
          <div className="space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={exploreSearchInput}
                onChange={(e) => setExploreSearchInput(e.target.value)}
                placeholder="Search prompts across this collection…"
                className="w-full h-11 rounded-2xl bg-[#0A0A0F] border border-white/[0.09] pl-10 pr-9 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-accent-400/50"
              />
              {exploreSearchInput && (
                <button
                  type="button"
                  onClick={() => setExploreSearchInput('')}
                  aria-label="Clear search"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
              {QUESTION_COLLECTIONS.map((c) => {
                const active = exploreCollection === c.slug;
                return (
                  <button
                    key={c.slug}
                    type="button"
                    onClick={() => {
                      setExploreCollection(c.slug);
                      setExploreIntimacy('all');
                      setExploreSubcategory('all');
                    }}
                    className={`min-h-[36px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap border transition-colors cursor-pointer ${
                      active
                        ? 'bg-white text-zinc-950 border-white'
                        : 'bg-[#0A0A0F] text-zinc-300 border-white/[0.08] hover:border-white/20'
                    }`}
                  >
                    {c.title}
                  </button>
                );
              })}
            </div>

            {/* Intimacy & Desire 4 Immediate Levels */}
            {exploreCollection === 'intimacy-desire' && (
              <div className="rounded-2xl bg-rose-500/[0.07] border border-rose-400/20 p-3 space-y-2">
                <p className="text-[11px] font-medium text-rose-200">
                  All four levels are open — explore freely in any order.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setExploreIntimacy('all');
                      setExploreSubcategory('all');
                    }}
                    className={`min-h-[30px] px-3 rounded-full text-xs font-medium cursor-pointer ${
                      exploreIntimacy === 'all'
                        ? 'bg-rose-400 text-zinc-950 font-semibold'
                        : 'bg-white/[0.06] text-zinc-200 hover:bg-white/[0.1]'
                    }`}
                  >
                    All Levels
                  </button>
                  {INTIMACY_LEVELS.map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => {
                        setExploreIntimacy(lvl);
                        setExploreSubcategory('all');
                      }}
                      className={`min-h-[30px] px-3 rounded-full text-xs font-medium cursor-pointer ${
                        exploreIntimacy === lvl
                          ? 'bg-rose-400 text-zinc-950 font-semibold'
                          : 'bg-white/[0.06] text-zinc-200 hover:bg-white/[0.1]'
                      }`}
                    >
                      {INTIMACY_LEVEL_META[lvl].label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Subcategories */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setExploreSubcategory('all')}
                className={`min-h-[30px] px-3 rounded-full text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                  exploreSubcategory === 'all'
                    ? 'bg-accent-500/20 text-accent-200 border border-accent-400/40'
                    : 'bg-white/[0.04] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                All Topics
              </button>
              {subcategoriesForExplore.map((s) => (
                <button
                  key={s.slug}
                  type="button"
                  onClick={() => setExploreSubcategory(s.slug)}
                  className={`min-h-[30px] px-3 rounded-full text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                    exploreSubcategory === s.slug
                      ? 'bg-accent-500/20 text-accent-200 border border-accent-400/40'
                      : 'bg-white/[0.04] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {s.title}
                </button>
              ))}
            </div>
          </div>

          {/* Prompt List */}
          {loadingExplore ? (
            <div className="py-12 flex justify-center">
              <Loader2 className="w-6 h-6 text-accent-400 animate-spin" />
            </div>
          ) : exploreQuestions.length === 0 ? (
            <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-8 text-center text-sm text-zinc-400">
              No questions match your current filter.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
              {exploreQuestions.map((qItem) => {
                const subTitle =
                  QUESTION_SUBCATEGORIES.find((s) => s.slug === qItem.subcategorySlug)?.title ?? '';
                const busy = startingQuestionId === qItem.id;
                return (
                  <button
                    key={qItem.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void handleStartExploreQuestion(qItem)}
                    className="text-left rounded-3xl bg-[#0A0A0F] hover:bg-white/[0.05] border border-white/[0.08] p-4 flex flex-col justify-between gap-3 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-accent-300 truncate">{subTitle}</span>
                        {qItem.intimacyLevel && (
                          <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-[10px] font-medium text-rose-200 shrink-0">
                            {INTIMACY_LEVEL_META[qItem.intimacyLevel].label}
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-white leading-snug">{qItem.prompt}</p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.05]">
                      {questionTypeChip(qItem.questionType)}
                      <span className="text-xs font-semibold text-zinc-200 inline-flex items-center gap-1">
                        {busy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : qItem.activeSessionId ? (
                          'Resume'
                        ) : qItem.answeredCount && qItem.answeredCount > 0 ? (
                          `Asked ${qItem.answeredCount}×`
                        ) : (
                          'Ask'
                        )}
                        <ChevronRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── HISTORY TAB ────────────────────────────────────────────────────── */}
      {subTab === 'history' && (
        <QuestionHistoryView
          onOpenSession={handleOpenSession}
          onOpenChatThread={onOpenChatThread}
          refreshToken={historyRefreshToken}
        />
      )}

      {/* Session Modal */}
      <QuestionSessionModal
        open={sessionModalOpen}
        session={activeSession}
        sessionIdToLoad={deepLinkSessionId}
        selfUserId={currentUserId}
        selfName={selfName}
        partnerUserId={partnerId}
        partnerName={partnerName}
        driveConnected={driveConnected}
        onClose={() => {
          setSessionModalOpen(false);
          setDeepLinkSessionId(null);
        }}
        onSessionUpdated={handleSessionUpdated}
        onOpenChatThread={onOpenChatThread}
        onOpenSettings={onOpenSettings}
      />

      {/* Swipeable Multi-Question Deck Modal */}
      <QuestionSwipeDeckModal
        open={deckOpen}
        cards={deckCards}
        selfUserId={currentUserId}
        selfName={selfName}
        partnerUserId={partnerId}
        partnerName={partnerName}
        driveConnected={driveConnected}
        onClose={() => setDeckOpen(false)}
        onIgnoreCard={handleIgnoreCard}
        onUndoIgnore={handleUndoIgnore}
        onSessionUpdated={handleSessionUpdated}
        onOpenChatThread={onOpenChatThread}
        onOpenSettings={onOpenSettings}
      />

      {/* Streak Calendar Modal */}
      <StreakDetailModal
        open={streakModalOpen}
        streak={overview?.streak ?? null}
        onClose={() => setStreakModalOpen(false)}
      />
    </section>
  );
};
