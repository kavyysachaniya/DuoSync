import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Camera,
  ChevronRight,
  Coffee,
  Compass,
  Flame,
  Gamepad2,
  Heart,
  Layers,
  Loader2,
  MessageCircle,
  MessageCircleHeart,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import {
  QUESTION_COLLECTIONS,
  type IntimacyLevel,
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
import { getQuestionCardTheme } from './questionTheme';

type QuestionsSubTab = 'today' | 'chats' | 'games';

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

interface ThemedDeckTileSpec {
  id: string;
  collectionSlug: string;
  intimacyLevel?: IntimacyLevel;
  kicker: string;
  hook: string;
  badge?: string;
}

// 10 balanced 2-column dark DuoSync deck tiles covering all 7 collections + 4 immediate Intimacy levels
const THEMED_DECK_TILES: ReadonlyArray<ThemedDeckTileSpec> = [
  {
    id: 'lr',
    collectionSlug: 'love-romance',
    kicker: 'Love & Romance',
    hook: 'Skip past the small talk.',
  },
  {
    id: 'fp',
    collectionSlug: 'fun-playful',
    kicker: 'Fun & Playful',
    hook: 'Playful prompts & icebreakers.',
  },
  {
    id: 'dt',
    collectionSlug: 'deep-talks',
    kicker: 'Deep Talks',
    hook: 'Real talk for real growth.',
  },
  {
    id: 'om',
    collectionSlug: 'our-memories',
    kicker: 'Our Memories',
    hook: 'A look back at good times.',
  },
  {
    id: 'ft',
    collectionSlug: 'future-together',
    kicker: 'Future Together',
    hook: 'Dream big together.',
  },
  {
    id: 'eu',
    collectionSlug: 'everyday-us',
    kicker: 'Everyday Us',
    hook: 'Habits, vibes & honesty.',
  },
  {
    id: 'id-soft',
    collectionSlug: 'intimacy-desire',
    intimacyLevel: 'soft',
    kicker: 'Intimacy · Soft',
    hook: 'Gentle closeness & cuddles.',
    badge: 'Soft',
  },
  {
    id: 'id-rom',
    collectionSlug: 'intimacy-desire',
    intimacyLevel: 'romantic',
    kicker: 'Intimacy · Romantic',
    hook: 'Sparks, kissing & chemistry.',
    badge: 'Romantic',
  },
  {
    id: 'id-spi',
    collectionSlug: 'intimacy-desire',
    intimacyLevel: 'spicy',
    kicker: 'Intimacy · Spicy',
    hook: 'Playful desires & confessions.',
    badge: 'Spicy',
  },
  {
    id: 'id-deep',
    collectionSlug: 'intimacy-desire',
    intimacyLevel: 'deep_intimacy',
    kicker: 'Intimacy · Deep',
    hook: 'Trust, consent & aftercare.',
    badge: 'Deep',
  },
];

function collectionGlyph(slug: string, className = 'w-5 h-5') {
  switch (slug) {
    case 'love-romance':
      return <Heart className={className} strokeWidth={1.7} />;
    case 'deep-talks':
      return <MessageCircleHeart className={className} strokeWidth={1.7} />;
    case 'intimacy-desire':
      return <Flame className={className} strokeWidth={1.7} />;
    case 'fun-playful':
      return <Sparkles className={className} strokeWidth={1.7} />;
    case 'our-memories':
      return <Camera className={className} strokeWidth={1.7} />;
    case 'future-together':
      return <Compass className={className} strokeWidth={1.7} />;
    default:
      return <Coffee className={className} strokeWidth={1.7} />;
  }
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

  const [activeSession, setActiveSession] = useState<QuestionSessionDoc | null>(null);
  const [deepLinkSessionId, setDeepLinkSessionId] = useState<string | null>(null);
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [streakModalOpen, setStreakModalOpen] = useState(false);

  const [deckOpen, setDeckOpen] = useState(false);
  const [deckTitle, setDeckTitle] = useState('Daily Challenge');
  const [deckMode, setDeckMode] = useState<'challenge' | 'explore'>('challenge');
  const [customDeckCards, setCustomDeckCards] = useState<DeckCardItem[] | null>(null);
  const [deckInitialKey, setDeckInitialKey] = useState<string | null>(null);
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
    if (!requestedNav) return;
    if (requestedNav.tab) {
      setSubTab(requestedNav.tab === 'history' ? 'chats' : 'today');
    }
    if (requestedNav.sessionId) {
      setActiveSession(null);
      setDeepLinkSessionId(requestedNav.sessionId);
      setSessionModalOpen(true);
    }
  }, [requestedNav]);

  const handleOpenSession = (session: QuestionSessionDoc) => {
    setDeepLinkSessionId(null);
    setActiveSession(session);
    setSessionModalOpen(true);
  };

  const handleSessionUpdated = (updated: QuestionSessionDoc) => {
    setActiveSession(updated);
    setHistoryRefreshToken((n) => n + 1);
    void loadOverview(true);
  };

  const openDailyChallenge = (startSessionId?: string) => {
    setCustomDeckCards(null);
    setDeckMode('challenge');
    setDeckTitle('Daily Challenge');
    setDeckInitialKey(startSessionId ? `session:${startSessionId}` : null);
    setDeckOpen(true);
  };

  const openDeckTile = async (tile: ThemedDeckTileSpec) => {
    setLaunchingTileId(tile.id);
    try {
      const res = await api.questions.explore({
        collection: tile.collectionSlug,
        intimacyLevel: tile.intimacyLevel,
      });
      const cards = buildDeckCards([], [], [], res.questions, ignoredKeys, {
        sourceBadgeFallback: tile.badge ? tile.badge : 'Themed Deck',
      });
      const colTitle = QUESTION_COLLECTIONS.find((c) => c.slug === tile.collectionSlug)?.title ?? tile.kicker;
      setCustomDeckCards(cards);
      setDeckMode('explore');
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

  const challengeCards = useMemo(() => {
    if (!overview) return [];
    return buildDeckCards(
      overview.pendingFromPartner,
      overview.daily3,
      overview.exploreActive,
      overview.challengePool ?? [],
      ignoredKeys,
      { sourceBadgeFallback: 'Daily Challenge', maxCards: 24 }
    );
  }, [overview, ignoredKeys]);

  const activeModalDeck = customDeckCards ?? challengeCards;

  return (
    <section className="space-y-5 pb-6">
      {/* Header Row */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white font-[family-name:var(--font-display)]">
            Us
          </h1>
          {overview && (
            <span className="px-2.5 py-0.5 rounded-full bg-accent-500/15 border border-accent-500/30 text-[11px] font-semibold text-accent-300">
              {overview.dailyQuota.used} / {overview.dailyQuota.limit} today
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setStreakModalOpen(true)}
          className="shrink-0 min-h-[38px] px-3.5 py-1.5 rounded-full bg-[#0A0A0F] hover:bg-white/[0.06] border border-white/10 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          aria-label="Open streak calendar"
        >
          <Flame className="w-4 h-4 text-accent-400" strokeWidth={1.8} />
          <span className="text-xs font-bold text-white">{streakCount}</span>
        </button>
      </div>

      {/* Sub-view Pill Switcher: Today | Chats | Games */}
      <div className="relative p-1 rounded-full bg-[#0A0A0F] border border-white/[0.09] grid grid-cols-3 items-center max-w-md">
        <motion.div
          initial={false}
          className="absolute top-1 bottom-1 rounded-full bg-white shadow-sm pointer-events-none"
          style={{ width: 'calc((100% - 8px) / 3)', left: '4px' }}
          animate={{
            x: subTab === 'today' ? '0%' : subTab === 'chats' ? '100%' : '200%',
          }}
          transition={spring.pill}
        />
        {(['today', 'chats', 'games'] as const).map((tabId) => (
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

      {/* ── TODAY ──────────────────────────────────────────────────────────── */}
      {subTab === 'today' && (
        <div className="space-y-6">
          {loadingOverview && !overview ? (
            <div className="py-16 flex justify-center">
              <Loader2 className="w-6 h-6 text-accent-400 animate-spin" />
            </div>
          ) : !overview ? (
            <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-6 text-center text-sm text-zinc-400">
              Could not load your Us feed right now.
            </div>
          ) : (
            <>
              {/* Start Daily Challenge Card (DuoSync Dark + Adaptive Accent) */}
              <div className="space-y-2">
                <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.1] p-4 sm:p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-accent-300">
                          <Layers className="w-3.5 h-3.5" />
                          Daily Challenge
                        </span>
                        {overview.pendingFromPartner.length > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-accent-500/15 border border-accent-500/35 text-[10px] font-semibold text-accent-300">
                            {overview.pendingFromPartner.length} from {partnerName || 'Partner'} waiting ❤️
                          </span>
                        )}
                      </div>
                      <h2 className="text-lg sm:text-xl font-bold text-white font-[family-name:var(--font-display)]">
                        {overview.dailyQuota.remaining === 0
                          ? 'Daily Challenge Complete'
                          : 'Swipe prompts, answer any 3'}
                      </h2>
                      <p className="text-xs text-zinc-400">
                        {overview.dailyQuota.remaining === 0
                          ? 'Play any themed deck below anytime.'
                          : `${challengeCards.length} cards ready · Swipe to skip, answer below each card`}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => openDailyChallenge()}
                    className="w-full min-h-[48px] px-5 rounded-full bg-white hover:bg-zinc-100 active:scale-[0.99] text-zinc-950 font-bold text-sm transition-all cursor-pointer flex items-center justify-center gap-2"
                  >
                    <span>Start Daily Challenge</span>
                    <span className="px-2 py-0.5 rounded-full bg-zinc-950/10 text-xs font-bold">
                      {overview.dailyQuota.used}/{overview.dailyQuota.limit}
                    </span>
                  </button>
                </div>

                {ignoredKeys.size > 0 && (
                  <div className="flex justify-end px-1">
                    <button
                      type="button"
                      onClick={resetIgnoredCards}
                      className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-accent-300 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restore {ignoredKeys.size} skipped</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Themed Decks (2-Col Candle Cards using DuoSync Health/Cycle Pastels) */}
              <div className="space-y-3">
                <div className="px-1">
                  <h2 className="text-base font-bold text-white">Themed Decks</h2>
                  <p className="text-[11px] text-zinc-400">Unlimited play across all moods · Swipe to discover prompts</p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {THEMED_DECK_TILES.map((tile) => {
                    const busy = launchingTileId === tile.id;
                    const theme = getQuestionCardTheme(tile.collectionSlug, tile.intimacyLevel);
                    return (
                      <button
                        key={tile.id}
                        type="button"
                        disabled={Boolean(launchingTileId)}
                        onClick={() => void openDeckTile(tile)}
                        style={{ backgroundColor: theme.cardHex, color: theme.inkHex }}
                        className="relative text-left rounded-[22px] border border-black/10 p-4 min-h-[158px] flex flex-col justify-between gap-3 transition-transform active:scale-[0.98] hover:brightness-[1.03] shadow-lg shadow-black/40 overflow-hidden cursor-pointer disabled:opacity-70"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="w-8 h-8 rounded-2xl bg-black/10 border border-black/10 flex items-center justify-center text-zinc-950">
                            {busy ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              collectionGlyph(tile.collectionSlug, 'w-4 h-4')
                            )}
                          </span>
                          {tile.badge ? (
                            <span className="px-2 py-0.5 rounded-full bg-zinc-950 text-[10px] font-semibold text-white">
                              {tile.badge}
                            </span>
                          ) : (
                            <ChevronRight className="w-4 h-4 text-zinc-900/70 shrink-0" />
                          )}
                        </div>

                        <div className="space-y-1">
                          <span className="text-[11px] font-semibold text-zinc-900/75 block truncate">
                            {tile.kicker}
                          </span>
                          <p className="text-sm sm:text-[15px] font-bold text-zinc-950 leading-snug font-[family-name:var(--font-display)]">
                            {tile.hook}
                          </p>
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
                      onClick={() => setSubTab('chats')}
                      className="text-xs font-medium text-accent-300 hover:text-accent-200 cursor-pointer"
                    >
                      All Chats
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    {overview.recentCompleted.slice(0, 4).map((sess) => (
                      <div
                        key={sess.id}
                        className="rounded-[22px] bg-[#0A0A0F] border border-white/[0.08] p-3.5 flex flex-col justify-between gap-2.5"
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenSession(sess)}
                          className="text-left space-y-1 cursor-pointer"
                        >
                          <span className="text-[10px] text-zinc-400 block truncate">
                            {sess.collectionTitle}
                          </span>
                          <p className="text-xs font-semibold text-white leading-snug line-clamp-2 font-[family-name:var(--font-display)]">
                            {sess.prompt}
                          </p>
                        </button>
                        {sess.chatThreadId && (
                          <button
                            type="button"
                            onClick={() => onOpenChatThread(sess.chatThreadId!)}
                            className="self-start min-h-[28px] px-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.13] text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                          >
                            <MessageCircle className="w-3 h-3 text-accent-300" />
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

      {/* ── CHATS TAB (Day-wise Q&A + Chat History, no filters) ───────────── */}
      {subTab === 'chats' && (
        <QuestionHistoryView
          currentUserId={currentUserId}
          todayIst={overview?.todayIst}
          onOpenSession={handleOpenSession}
          onOpenChatThread={onOpenChatThread}
          refreshToken={historyRefreshToken}
        />
      )}

      {/* ── GAMES TAB ──────────────────────────────────────────────────────── */}
      {subTab === 'games' && (
        <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-8 sm:p-10 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-accent-500/15 border border-accent-500/30 flex items-center justify-center text-accent-300">
            <Gamepad2 className="w-7 h-7" strokeWidth={1.7} />
          </div>
          <div className="space-y-1.5">
            <span className="inline-block px-3 py-0.5 rounded-full bg-accent-500/15 border border-accent-500/30 text-[11px] font-semibold text-accent-300">
              Coming soon
            </span>
            <h2 className="text-xl font-bold text-white font-[family-name:var(--font-display)]">
              Games
            </h2>
            <p className="text-xs text-zinc-400 max-w-xs mx-auto leading-relaxed">
              Shared mini-games and playful couple challenges are coming soon.
            </p>
          </div>
        </div>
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

      {/* Swipeable Challenge / Deck Modal */}
      <QuestionSwipeDeckModal
        open={deckOpen}
        title={deckTitle}
        mode={deckMode}
        dailyQuota={overview?.dailyQuota}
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
