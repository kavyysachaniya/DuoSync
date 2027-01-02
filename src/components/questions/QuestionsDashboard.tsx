import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Camera,
  ChevronRight,
  Clock,
  Coffee,
  Compass,
  Flame,
  Heart,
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
import {
  QuestionSwipeDeckModal,
  buildDeckCards,
  type DeckCardItem,
} from './QuestionSwipeDeckModal';
import { StreakDetailModal } from './StreakDetailModal';

type QuestionsSubTab = 'today' | 'explore' | 'history';

interface Props {
  currentUserId: string;
  selfName: string;
  selfPhotoUrl?: string | null;
  partnerId: string | null;
  partnerName: string | null;
  partnerPhotoUrl?: string | null;
  driveConnected: boolean;
  isActive: boolean;
  syncVersion?: number;
  requestedNav?: {
    sessionId?: string | null;
    tab?: 'overview' | 'explore' | 'history';
    token: number;
  } | null;
  onOpenChatThread: (threadId: string) => void;
  onOpenSettings: () => void;
}

interface CandleDeckTileSpec {
  id: string;
  collectionSlug: string;
  intimacyLevel?: IntimacyLevel;
  kicker: string;
  hook: string;
  bgClass: string;
  badge?: string;
}

// 10 balanced 2-column Candle-style vibrant deck tiles covering all 7 collections + 4 immediate Intimacy levels
const CANDLE_DECK_TILES: ReadonlyArray<CandleDeckTileSpec> = [
  {
    id: 'lr',
    collectionSlug: 'love-romance',
    kicker: 'love & romance',
    hook: 'Skip past the small talk.',
    bgClass: 'bg-[#7619AD]',
  },
  {
    id: 'fp',
    collectionSlug: 'fun-playful',
    kicker: 'fun & playful',
    hook: 'Unhinged icebreakers.',
    bgClass: 'bg-[#0C7D87]',
  },
  {
    id: 'dt',
    collectionSlug: 'deep-talks',
    kicker: 'deep talks',
    hook: 'Real talk for real growth.',
    bgClass: 'bg-[#0E7F74]',
  },
  {
    id: 'om',
    collectionSlug: 'our-memories',
    kicker: 'our memories',
    hook: 'A look back at good times.',
    bgClass: 'bg-[#EB7621]',
  },
  {
    id: 'ft',
    collectionSlug: 'future-together',
    kicker: 'future together',
    hook: 'Dream big together.',
    bgClass: 'bg-[#1D5EA8]',
  },
  {
    id: 'eu',
    collectionSlug: 'everyday-us',
    kicker: 'everyday us',
    hook: 'Habits, vibes & honesty.',
    bgClass: 'bg-[#EA2584]',
  },
  {
    id: 'id-soft',
    collectionSlug: 'intimacy-desire',
    intimacyLevel: 'soft',
    kicker: 'soft intimacy',
    hook: 'Gentle closeness & cuddles.',
    bgClass: 'bg-[#DF5B26]',
    badge: 'Soft',
  },
  {
    id: 'id-rom',
    collectionSlug: 'intimacy-desire',
    intimacyLevel: 'romantic',
    kicker: 'romantic desire',
    hook: 'Sparks, kissing & chemistry.',
    bgClass: 'bg-[#7B1BA3]',
    badge: 'Romantic',
  },
  {
    id: 'id-spi',
    collectionSlug: 'intimacy-desire',
    intimacyLevel: 'spicy',
    kicker: 'hot & spicy',
    hook: 'Make it interesting.',
    bgClass: 'bg-[#751B27]',
    badge: 'Spicy',
  },
  {
    id: 'id-deep',
    collectionSlug: 'intimacy-desire',
    intimacyLevel: 'deep_intimacy',
    kicker: 'deep intimacy',
    hook: 'Trust, consent & aftercare.',
    bgClass: 'bg-[#165396]',
    badge: 'Deep',
  },
];

function collectionGlyph(slug: string, className = 'w-6 h-6 text-white/85') {
  switch (slug) {
    case 'love-romance':
      return <Heart className={className} strokeWidth={1.8} />;
    case 'deep-talks':
      return <MessageCircleHeart className={className} strokeWidth={1.8} />;
    case 'intimacy-desire':
      return <Flame className={className} strokeWidth={1.8} />;
    case 'fun-playful':
      return <Sparkles className={className} strokeWidth={1.8} />;
    case 'our-memories':
      return <Camera className={className} strokeWidth={1.8} />;
    case 'future-together':
      return <Compass className={className} strokeWidth={1.8} />;
    default:
      return <Coffee className={className} strokeWidth={1.8} />;
  }
}

function questionTypeChip(type: 'text' | 'wml' | 'photo') {
  if (type === 'wml') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] text-[#8BB8FF]">
        <Users className="w-3 h-3" />
        More Likely
      </span>
    );
  }
  if (type === 'photo') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] text-amber-300">
        <Camera className="w-3 h-3" />
        Photo
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] text-zinc-400">
      <MessageCircleHeart className="w-3 h-3" />
      Question
    </span>
  );
}

export const QuestionsDashboard: React.FC<Props> = ({
  currentUserId,
  selfName,
  selfPhotoUrl = null,
  partnerId,
  partnerName,
  partnerPhotoUrl = null,
  driveConnected,
  isActive,
  syncVersion,
  requestedNav,
  onOpenChatThread,
  onOpenSettings,
}) => {
  const toast = useToast();

  const [subTab, setSubTab] = useState<QuestionsSubTab>('today');
  const [overview, setOverview] = useState<QuestionsOverviewDoc | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [historyRefreshToken, setHistoryRefreshToken] = useState(0);

  const [exploreCollection, setExploreCollection] = useState<string>('love-romance');
  const [exploreIntimacy, setExploreIntimacy] = useState<IntimacyLevel | 'all'>('all');
  const [exploreSubcategory, setExploreSubcategory] = useState<string>('all');
  const [exploreSearchInput, setExploreSearchInput] = useState('');
  const [exploreSearch, setExploreSearch] = useState('');
  const [exploreQuestions, setExploreQuestions] = useState<QuestionCatalogItem[]>([]);
  const [loadingExplore, setLoadingExplore] = useState(false);
  const [startingQuestionId, setStartingQuestionId] = useState<string | null>(null);

  const [activeSession, setActiveSession] = useState<QuestionSessionDoc | null>(null);
  const [deepLinkSessionId, setDeepLinkSessionId] = useState<string | null>(null);
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [streakModalOpen, setStreakModalOpen] = useState(false);

  const [deckOpen, setDeckOpen] = useState(false);
  const [deckTitle, setDeckTitle] = useState('Daily Challenge');
  const [customDeckCards, setCustomDeckCards] = useState<DeckCardItem[] | null>(null);
  const [deckInitialKey, setDeckInitialKey] = useState<string | null>(null);
  const [deckExtras, setDeckExtras] = useState<QuestionCatalogItem[]>([]);
  const [ignoredKeys, setIgnoredKeys] = useState<Set<string>>(() => new Set());
  const [launchingTileId, setLaunchingTileId] = useState<string | null>(null);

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

  const loadOverview = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingOverview(true);
      try {
        const res = await api.questions.overview();
        setOverview(res.overview);
      } catch (err) {
        if (!silent) toast(err instanceof Error ? err.message : 'Could not load Us.', 'error');
      } finally {
        setLoadingOverview(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

  useEffect(() => {
    if (isActive && overview) {
      void loadOverview(true);
    }
  }, [syncVersion, isActive]);

  useEffect(() => {
    let cancelled = false;
    api.questions
      .explore()
      .then((res) => {
        if (cancelled) return;
        const picked: QuestionCatalogItem[] = [];
        const perCol = new Map<string, number>();
        for (const item of res.questions) {
          const cnt = perCol.get(item.collectionSlug) ?? 0;
          if (cnt < 3) {
            picked.push(item);
            perCol.set(item.collectionSlug, cnt + 1);
          }
          if (picked.length >= 21) break;
        }
        setDeckExtras(picked);
      })
      .catch(() => {
        /* fallback cleanly to daily & open sessions */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!requestedNav) return;
    if (requestedNav.tab) {
      setSubTab(requestedNav.tab === 'overview' ? 'today' : requestedNav.tab);
    }
    if (requestedNav.sessionId) {
      setActiveSession(null);
      setDeepLinkSessionId(requestedNav.sessionId);
      setSessionModalOpen(true);
    }
  }, [requestedNav]);

  useEffect(() => {
    const t = window.setTimeout(() => setExploreSearch(exploreSearchInput.trim()), 260);
    return () => window.clearTimeout(t);
  }, [exploreSearchInput]);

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

  const openMainDeck = (startSessionId?: string) => {
    setCustomDeckCards(null);
    setDeckTitle('Daily Challenge');
    setDeckInitialKey(startSessionId ? `session:${startSessionId}` : null);
    setDeckOpen(true);
  };

  const openDeckTile = async (tile: CandleDeckTileSpec) => {
    setLaunchingTileId(tile.id);
    try {
      const res = await api.questions.explore({
        collection: tile.collectionSlug,
        intimacyLevel: tile.intimacyLevel,
      });
      const cards = buildDeckCards([], [], [], res.questions, ignoredKeys);
      const colTitle = QUESTION_COLLECTIONS.find((c) => c.slug === tile.collectionSlug)?.title ?? tile.kicker;
      setCustomDeckCards(cards);
      setDeckTitle(tile.badge ? `${colTitle} · ${tile.badge}` : colTitle);
      setDeckInitialKey(null);
      setDeckOpen(true);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not open deck.', 'error');
    } finally {
      setLaunchingTileId(null);
    }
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

  const activeModalDeck = customDeckCards ?? deckCards;
  const waitingAndDailySessions = useMemo(() => {
    if (!overview) return [];
    const seen = new Set<string>();
    const list: QuestionSessionDoc[] = [];
    for (const s of [...overview.pendingFromPartner, ...overview.daily3, ...overview.exploreActive]) {
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      list.push(s);
    }
    return list;
  }, [overview]);

  return (
    <section className="space-y-5 pb-6">
      {/* Candle-Style Top Bar: Serif "us." + Flame Streak Pill */}
      <div className="flex items-center justify-between gap-3">
        <h1
          className="text-3xl font-bold tracking-tight text-white lowercase"
          style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
        >
          us.
        </h1>

        <button
          type="button"
          onClick={() => setStreakModalOpen(true)}
          className="shrink-0 min-h-[38px] px-3.5 py-1.5 rounded-full bg-[#16161C] hover:bg-white/[0.1] border border-white/10 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          aria-label="Open streak calendar"
        >
          <Flame className="w-4 h-4 text-[#F59E0B] fill-[#F59E0B]/30" strokeWidth={1.8} />
          <span className="text-xs font-bold text-white">{streakCount}</span>
        </button>
      </div>

      {/* Sub-view Pill Switcher: Today | Explore | History */}
      <div className="relative p-1 rounded-full bg-[#0A0A0F] border border-white/[0.09] grid grid-cols-3 items-center max-w-md">
        <motion.div
          initial={false}
          className="absolute top-1 bottom-1 rounded-full bg-white shadow-sm pointer-events-none"
          style={{ width: 'calc((100% - 8px) / 3)', left: '4px' }}
          animate={{
            x: subTab === 'today' ? '0%' : subTab === 'explore' ? '100%' : '200%',
          }}
          transition={spring.pill}
        />
        {(['today', 'explore', 'history'] as const).map((tabId) => (
          <button
            key={tabId}
            type="button"
            onClick={() => setSubTab(tabId)}
            className={`relative z-10 min-h-[34px] rounded-full text-xs font-semibold capitalize transition-colors cursor-pointer ${
              subTab === tabId ? 'text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {tabId}
          </button>
        ))}
      </div>

      {/* ── TODAY (CANDLE HOME + 2-COL DECKS) ──────────────────────────────── */}
      {subTab === 'today' && (
        <div className="space-y-6">
          {loadingOverview && !overview ? (
            <div className="py-16 flex justify-center">
              <Loader2 className="w-6 h-6 text-[#F59E0B] animate-spin" />
            </div>
          ) : !overview ? (
            <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-6 text-center text-sm text-zinc-400">
              Could not load your Us feed right now.
            </div>
          ) : (
            <>
              {/* Candle Amber Pill CTA */}
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => openMainDeck()}
                  className="w-full min-h-[50px] px-5 rounded-full bg-[#F59E0B] hover:bg-[#FBBF24] active:scale-[0.99] text-zinc-950 font-bold text-sm sm:text-base transition-all shadow-lg shadow-amber-500/10 cursor-pointer flex items-center justify-center gap-2"
                >
                  <span>Start Daily Challenge</span>
                  {deckCards.length > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-black/15 text-xs font-bold">
                      {deckCards.length}
                    </span>
                  )}
                </button>

                {ignoredKeys.size > 0 && (
                  <div className="flex justify-end px-1">
                    <button
                      type="button"
                      onClick={resetIgnoredCards}
                      className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-[#F59E0B] cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restore {ignoredKeys.size} ignored</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Waiting & Today's Queue (Clean 2-Col Candle Tiles) */}
              {waitingAndDailySessions.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between px-1">
                    <h2 className="text-base font-bold text-white">Today</h2>
                    <span className="text-xs font-medium text-zinc-400">
                      {overview.dailyQuota.remaining} / {overview.dailyQuota.limit} daily left
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    {waitingAndDailySessions.map((sess) => {
                      const answeredByMe = Boolean(sess.myAnswer);
                      const partnerWaiting = sess.partnerAnswered && !sess.myAnswer;
                      return (
                        <button
                          key={sess.id}
                          type="button"
                          onClick={() => openMainDeck(sess.id)}
                          className={`text-left rounded-[22px] p-4 min-h-[158px] flex flex-col justify-between gap-3 transition-transform active:scale-[0.98] cursor-pointer border ${
                            partnerWaiting
                              ? 'bg-[#1D1528] border-[#8BB8FF]/40'
                              : 'bg-[#141418] border-white/[0.08] hover:border-white/20'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="w-7 h-7 rounded-xl bg-white/[0.07] flex items-center justify-center text-white/85">
                              {collectionGlyph(sess.collectionSlug, 'w-4 h-4')}
                            </span>
                            {partnerWaiting ? (
                              <span className="px-2 py-0.5 rounded-full bg-[#8BB8FF] text-zinc-950 text-[10px] font-bold">
                                Reply
                              </span>
                            ) : answeredByMe ? (
                              <span className="inline-flex items-center gap-1 text-[10px] text-amber-300 font-medium">
                                <Clock className="w-3 h-3" /> Wait
                              </span>
                            ) : (
                              <span className="w-3.5 h-3.5 rounded-full border border-white/25" />
                            )}
                          </div>

                          <div className="space-y-1">
                            <span className="text-[11px] text-zinc-400 lowercase block truncate">
                              {partnerWaiting ? `${partnerName || 'partner'} answered` : sess.subcategoryTitle}
                            </span>
                            <p
                              className="text-[15px] font-bold text-white leading-snug line-clamp-3"
                              style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
                            >
                              {sess.prompt}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Candle-Style 2-Column Colorful Decks Grid */}
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-base font-bold text-white">Questions</h2>
                  <button
                    type="button"
                    onClick={() => setSubTab('explore')}
                    className="text-xs font-semibold text-zinc-400 hover:text-white inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    <span>All decks</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {CANDLE_DECK_TILES.map((tile) => {
                    const busy = launchingTileId === tile.id;
                    return (
                      <button
                        key={tile.id}
                        type="button"
                        disabled={Boolean(launchingTileId)}
                        onClick={() => void openDeckTile(tile)}
                        className={`text-left rounded-[22px] ${tile.bgClass} p-4 min-h-[168px] flex flex-col justify-between gap-4 transition-transform active:scale-[0.97] hover:brightness-105 cursor-pointer disabled:opacity-75 shadow-lg shadow-black/40`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5">
                            {tile.badge && (
                              <span className="px-2 py-0.5 rounded-full bg-white text-zinc-950 text-[10px] font-bold">
                                {tile.badge}
                              </span>
                            )}
                          </span>
                          <span className="w-4 h-4 rounded-full border-2 border-white/35 shrink-0" />
                        </div>

                        <div className="space-y-2">
                          <div>
                            {busy ? (
                              <Loader2 className="w-6 h-6 text-white animate-spin" />
                            ) : (
                              collectionGlyph(tile.collectionSlug, 'w-6 h-6 text-white/90')
                            )}
                          </div>
                          <div>
                            <span className="text-[11px] font-medium text-white/80 block">
                              {tile.kicker}
                            </span>
                            <p
                              className="mt-0.5 text-[16px] sm:text-[17px] font-bold text-white leading-tight"
                              style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
                            >
                              {tile.hook}
                            </p>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Recently Completed */}
              {overview.recentCompleted.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between px-1">
                    <h2 className="text-sm font-bold text-zinc-300">Recently Completed</h2>
                    <button
                      type="button"
                      onClick={() => setSubTab('history')}
                      className="text-xs font-medium text-[#8BB8FF] hover:text-white cursor-pointer"
                    >
                      History
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    {overview.recentCompleted.slice(0, 4).map((sess) => (
                      <div
                        key={sess.id}
                        className="rounded-[22px] bg-[#141418] border border-white/[0.08] p-3.5 flex flex-col justify-between gap-2.5"
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenSession(sess)}
                          className="text-left space-y-1 cursor-pointer"
                        >
                          <span className="text-[10px] text-zinc-400 block truncate">
                            {sess.collectionTitle}
                          </span>
                          <p className="text-xs font-semibold text-white leading-snug line-clamp-2">
                            {sess.prompt}
                          </p>
                        </button>
                        {sess.chatThreadId && (
                          <button
                            type="button"
                            onClick={() => onOpenChatThread(sess.chatThreadId!)}
                            className="self-start min-h-[28px] px-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                          >
                            <MessageCircle className="w-3 h-3 text-[#8BB8FF]" />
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
          <div className="space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={exploreSearchInput}
                onChange={(e) => setExploreSearchInput(e.target.value)}
                placeholder="Search prompts in this collection…"
                className="w-full h-11 rounded-2xl bg-[#0A0A0F] border border-white/[0.09] pl-10 pr-9 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#8BB8FF]/50"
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

            {exploreCollection === 'intimacy-desire' && (
              <div className="rounded-2xl bg-pink-500/[0.07] border border-pink-400/20 p-3 space-y-2">
                <p className="text-[11px] font-medium text-pink-200">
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
                        ? 'bg-pink-400 text-zinc-950 font-semibold'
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
                          ? 'bg-pink-400 text-zinc-950 font-semibold'
                          : 'bg-white/[0.06] text-zinc-200 hover:bg-white/[0.1]'
                      }`}
                    >
                      {INTIMACY_LEVEL_META[lvl].label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setExploreSubcategory('all')}
                className={`min-h-[30px] px-3 rounded-full text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                  exploreSubcategory === 'all'
                    ? 'bg-[#8BB8FF]/20 text-[#B4D1FF] border border-[#8BB8FF]/40'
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
                      ? 'bg-[#8BB8FF]/20 text-[#B4D1FF] border border-[#8BB8FF]/40'
                      : 'bg-white/[0.04] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {s.title}
                </button>
              ))}
            </div>
          </div>

          {loadingExplore ? (
            <div className="py-12 flex justify-center">
              <Loader2 className="w-6 h-6 text-[#8BB8FF] animate-spin" />
            </div>
          ) : exploreQuestions.length === 0 ? (
            <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-8 text-center text-sm text-zinc-400">
              No questions match your current filter.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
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
                    className="text-left rounded-[22px] bg-[#141418] hover:bg-white/[0.07] border border-white/[0.08] p-3.5 sm:p-4 flex flex-col justify-between gap-3 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-[10px] sm:text-[11px] font-medium text-[#8BB8FF] truncate">
                          {subTitle}
                        </span>
                        {qItem.intimacyLevel && (
                          <span className="px-2 py-0.5 rounded-full bg-pink-500/15 text-[10px] font-medium text-pink-200 shrink-0">
                            {INTIMACY_LEVEL_META[qItem.intimacyLevel].label}
                          </span>
                        )}
                      </div>
                      <p
                        className="text-xs sm:text-sm font-bold text-white leading-snug line-clamp-3"
                        style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
                      >
                        {qItem.prompt}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-white/[0.05]">
                      {questionTypeChip(qItem.questionType)}
                      <span className="text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-0.5 shrink-0">
                        {busy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : qItem.activeSessionId ? (
                          'Resume'
                        ) : qItem.answeredCount && qItem.answeredCount > 0 ? (
                          `${qItem.answeredCount}×`
                        ) : (
                          'Ask'
                        )}
                        <ChevronRight className="w-3 h-3" />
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

      {/* Direct Single-Question / Notification Deep-Link Modal */}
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

      {/* Full-Screen Candle Card Stack Modal */}
      <QuestionSwipeDeckModal
        open={deckOpen}
        title={deckTitle}
        cards={activeModalDeck}
        initialKey={deckInitialKey}
        selfUserId={currentUserId}
        selfName={selfName}
        selfPhotoUrl={selfPhotoUrl}
        partnerUserId={partnerId}
        partnerName={partnerName}
        partnerPhotoUrl={partnerPhotoUrl}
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
