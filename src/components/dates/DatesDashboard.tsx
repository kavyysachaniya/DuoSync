// Main Shared Couple Dates Section: 1:1 visual parity with Skin & Fits
// (ScreenHeader, full-width segmented pill + circular "+", TodayRow Anniversary/Search/Filter).
import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Calendar, CalendarClock, Check, ChevronRight, Cloud, Heart, MessageCircle, Plus, Shuffle, Sparkles, X } from 'lucide-react';
import { api } from '../../services/apiClient';
import { spring } from '../../design/motion';
import { useBackLayer } from '../../design/backStack';
import { getOnThisDayMemories } from '../../utils/dateThrowbacks';
import {
  DATE_VIBE_TAGS,
  computeRelationshipMilestones,
  formatShortDateLabel,
  formatTime12h,
} from '../../../shared/dates';
import type {
  DateIdeaRequestDoc,
  DateMemoryDoc,
  DatesBundle,
  DatesSubTab,
  OutfitDoc,
  UpcomingDateDoc,
  UpcomingDateStatus,
  WardrobeItemDoc,
} from '../../types';
import { ScreenHeader, TodayRow } from '../shared';
import { Button, Sheet, Skeleton, useToast } from '../ui';
import { MemoriesGrid } from './MemoriesGrid';
import { MemoryDetailSheet } from './MemoryDetailSheet';
import { UpcomingDatesView } from './UpcomingDatesView';
import type { DateFitBuilderConfig } from './DateFitPickerSheet';
import { DateIdeasView } from './DateIdeasView';
import { DateRequestModal } from './DateRequestModal';
import { AnniversarySheet } from './AnniversarySheet';
import { CoupleCalendarModal } from './CoupleCalendarModal';
import { DrivePhotoImg } from './DrivePhotoImg';
import { collectMergedVibeTags } from './bentoLayout';

const SUB_TAB_STORAGE_KEY = 'duosync_dates_active_tab';

interface DatesDashboardProps {
  currentUserId: string;
  selfName: string;
  partnerId: string | null;
  partnerName: string | null;
  anniversaryDate: string | null;
  todayDate: string;
  bundle: DatesBundle | null;
  loading: boolean;
  outfits: OutfitDoc[];
  wardrobeItems: WardrobeItemDoc[];
  fitBuilder?: DateFitBuilderConfig;
  requestedSubTab?: { tab: DatesSubTab; upcomingId?: string | null; checkItemId?: string | null; token: number } | null;
  onSaveAnniversaryDate: (date: string | null) => Promise<void>;
  onBundleChange: (bundle: DatesBundle) => void;
  onOpenSettings: () => void;
  onOpenChatThread?: (threadId: string) => void;
  onOpenFitsForDate?: (date: UpcomingDateDoc, forPartner: boolean) => void;
  isActive?: boolean;
}

export const DatesDashboard: React.FC<DatesDashboardProps> = ({
  currentUserId,
  selfName,
  partnerId,
  partnerName,
  anniversaryDate,
  todayDate,
  bundle,
  loading,
  outfits,
  wardrobeItems,
  fitBuilder,
  requestedSubTab = null,
  onSaveAnniversaryDate,
  onBundleChange,
  onOpenSettings,
  onOpenChatThread,
  onOpenFitsForDate,
  isActive = true,
}) => {
  const toast = useToast();
  const [subTab, setSubTab] = useState<DatesSubTab>(() => {
    try {
      const saved = localStorage.getItem(SUB_TAB_STORAGE_KEY);
      if (saved === 'memories' || saved === 'upcoming' || saved === 'ideas') return saved;
    } catch {
      /* ignore */
    }
    return 'memories';
  });

  useEffect(() => {
    if (requestedSubTab?.tab) setSubTab(requestedSubTab.tab);
    if (requestedSubTab?.upcomingId) {
      setSubTab('upcoming');
      setOpenUpcomingToken({
        id: requestedSubTab.upcomingId,
        checkItemId: requestedSubTab.checkItemId ?? null,
        token: requestedSubTab.token,
      });
    }
  }, [requestedSubTab?.token, requestedSubTab?.tab, requestedSubTab?.upcomingId, requestedSubTab?.checkItemId]);

  useEffect(() => {
    try {
      localStorage.setItem(SUB_TAB_STORAGE_KEY, subTab);
    } catch {
      /* ignore */
    }
    if (subTab !== 'upcoming') {
      setUpcomingCreateToken(0);
      setOpenUpcomingToken(null);
    }
    if (subTab !== 'ideas') {
      setIdeaCreateToken(0);
    }
  }, [subTab]);

  // Shared TodayRow search & filter state
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [yearFilter, setYearFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | UpcomingDateStatus>('all');
  const [vibeFilter, setVibeFilter] = useState<string>('all');
  useBackLayer(isActive && searchOpen, () => {
    setSearchOpen(false);
    setSearchQuery('');
  });

  const [anniversaryOpen, setAnniversaryOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [throwbackCollapsed, setThrowbackCollapsed] = useState(false);
  const [memorySheetOpen, setMemorySheetOpen] = useState(false);
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(null);
  const [counterRequest, setCounterRequest] = useState<DateIdeaRequestDoc | null>(null);
  const [busyReqId, setBusyReqId] = useState<string | null>(null);
  const [upcomingCreateToken, setUpcomingCreateToken] = useState(0);
  const [openUpcomingToken, setOpenUpcomingToken] = useState<{
    id: string;
    checkItemId?: string | null;
    token: number;
  } | null>(null);
  const [ideaCreateToken, setIdeaCreateToken] = useState(0);
  const [randomIdeaToken, setRandomIdeaToken] = useState(0);

  const selectedMemory: DateMemoryDoc | null = useMemo(
    () => (selectedMemoryId && bundle ? bundle.memories.find((m) => m.id === selectedMemoryId) ?? null : null),
    [bundle, selectedMemoryId]
  );

  useEffect(() => {
    if (memorySheetOpen && selectedMemoryId && bundle && !bundle.memories.some((m) => m.id === selectedMemoryId)) {
      setMemorySheetOpen(false);
      setSelectedMemoryId(null);
    }
  }, [memorySheetOpen, selectedMemoryId, bundle]);

  const activeRequests = useMemo(
    () => (bundle?.requests ?? []).filter((r) => r.status === 'pending' || r.status === 'countered'),
    [bundle]
  );

  const milestoneInfo = useMemo(
    () => (anniversaryDate ? computeRelationshipMilestones(anniversaryDate, todayDate) : null),
    [anniversaryDate, todayDate]
  );

  const memoryYears = useMemo(() => {
    const set = new Set((bundle?.memories ?? []).map((m) => m.memoryDate.slice(0, 4)));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [bundle?.memories]);

  const onThisDayMatches = useMemo(
    () => getOnThisDayMemories(bundle?.memories ?? [], todayDate),
    [bundle?.memories, todayDate]
  );

  const handleContextAdd = () => {
    if (subTab === 'memories') {
      setSelectedMemoryId(null);
      setMemorySheetOpen(true);
    } else if (subTab === 'upcoming') {
      setUpcomingCreateToken((n) => n + 1);
    } else {
      setIdeaCreateToken((n) => n + 1);
    }
  };

  const addButtonLabel =
    subTab === 'memories' ? 'Add Memory' : subTab === 'upcoming' ? 'Plan Date' : 'Add Idea';

  const hasActiveFilters =
    subTab === 'memories'
      ? yearFilter !== 'all'
      : subTab === 'upcoming'
        ? statusFilter !== 'all'
        : vibeFilter !== 'all';

  const handleRequestAction = async (r: DateIdeaRequestDoc, action: 'accept' | 'decline' | 'cancel') => {
    setBusyReqId(r.id);
    try {
      const next = await api.dates.respondToRequest(r.id, { action });
      onBundleChange(next);
      if (action === 'accept') {
        toast('Confirmed & added to Upcoming Dates');
        setSubTab('upcoming');
      } else if (action === 'decline') {
        toast('Saved back to wishlist');
      } else {
        toast('Invite cancelled');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update invite.', 'error');
    } finally {
      setBusyReqId(null);
    }
  };

  const handleOpenChat = async (r: DateIdeaRequestDoc) => {
    setBusyReqId(r.id);
    try {
      const { threadId } = await api.dates.openRequestChat(r.id);
      onOpenChatThread?.(threadId);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not open chat.', 'error');
    } finally {
      setBusyReqId(null);
    }
  };

  const handleOpenMemoryById = (id: string) => {
    setSelectedMemoryId(id);
    setSubTab('memories');
    setMemorySheetOpen(true);
  };

  if (loading && !bundle) {
    return (
      <div className="space-y-4 pb-28 sm:pb-16" aria-busy="true" aria-label="Loading Dates">
        <div className="space-y-2">
          <Skeleton className="h-3.5 w-32 rounded" />
          <Skeleton className="h-8 w-64 rounded" />
          <Skeleton className="h-4 w-72 rounded" />
        </div>
        <div className="flex items-center gap-2.5">
          <Skeleton className="flex-1 h-12 rounded-full" />
          <Skeleton className="w-11 h-11 rounded-full shrink-0" />
        </div>
        <div className="border-y border-white/[0.08] py-3 flex items-center justify-between">
          <Skeleton className="h-9 w-36 rounded-full" />
          <div className="flex items-center gap-1.5">
            <Skeleton className="h-4 w-16 rounded" />
            <Skeleton className="w-8 h-8 rounded-full" />
            <Skeleton className="w-8 h-8 rounded-full" />
          </div>
        </div>
        <div className="space-y-3.5">
          {/* Full-width Bento hero skeleton */}
          <div className="rounded-[24px] bg-[#0A0A0F] border border-white/[0.06] overflow-hidden">
            <Skeleton className="h-52 sm:h-64 w-full" />
            <div className="p-3.5 sm:p-4 flex items-center gap-3.5">
              <Skeleton className="w-13 h-14 rounded-2xl shrink-0" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-44 rounded" />
                <Skeleton className="h-3 w-32 rounded" />
              </div>
            </div>
          </div>
          {/* Full-width horizontal Bento tile skeletons */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {[0, 1].map((k) => (
              <div
                key={k}
                className="rounded-[24px] bg-[#0A0A0F] border border-white/[0.06] overflow-hidden grid grid-cols-[120px_1fr] min-h-[132px]"
              >
                <Skeleton className="h-full w-full" />
                <div className="p-3.5 space-y-2">
                  <Skeleton className="h-3 w-20 rounded" />
                  <Skeleton className="h-4 w-40 rounded" />
                  <Skeleton className="h-3 w-28 rounded" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const data: DatesBundle = bundle ?? {
    drive: {
      oauthConfigured: false,
      status: 'disconnected',
      googleEmail: '',
      rootFolderId: null,
      rootFolderUrl: null,
      lastError: '',
    },
    memories: [],
    upcoming: [],
    ideas: [],
    requests: [],
  };

  const headerTitle = partnerName ? `${selfName} & ${partnerName}’s Dates` : `${selfName}’s Dates`;
  const statusText =
    subTab === 'memories'
      ? `${data.memories.length} ${data.memories.length === 1 ? 'memory' : 'memories'}`
      : subTab === 'upcoming'
        ? `${data.upcoming.filter((u) => u.status !== 'completed').length} upcoming`
        : `${data.ideas.length} ${data.ideas.length === 1 ? 'idea' : 'ideas'}`;

  return (
    <div className="space-y-4 pb-28 sm:pb-16 text-zinc-100 min-w-0">
      {/* 1. SHARED STUDIO HEADER (exact parity with Skin & Fits) */}
      <ScreenHeader
        eyebrow="SHARED DATE STUDIO"
        title={headerTitle}
        subtitle="Memories, upcoming plans, and shared ideas together."
      />

      {/* 2. NAVIGATION ROW (Memories / Upcoming / Ideas) + Round White "+" Button */}
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex-1 flex items-center p-1 rounded-full bg-[#0A0A0F] border border-white/10 shadow-lg">
          {(
            [
              { id: 'memories', label: 'Memories' },
              { id: 'upcoming', label: 'Upcoming' },
              { id: 'ideas', label: 'Ideas' },
            ] as const
          ).map((t) => {
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`relative flex-1 min-h-[40px] px-2 sm:px-4 rounded-full text-xs font-semibold flex items-center justify-center transition-colors cursor-pointer ${
                  active ? 'text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="datesSegmentPill"
                    transition={spring.pill}
                    className="absolute inset-0 rounded-full bg-white shadow-md"
                  />
                )}
                <span className="relative z-10">{t.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={handleContextAdd}
          className="w-11 h-11 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 flex items-center justify-center shadow-lg transition-transform active:scale-95 shrink-0 cursor-pointer"
          title={addButtonLabel}
          aria-label={addButtonLabel}
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
        </button>
      </div>

      {/* 3. TODAYROW: Together Anniversary Pill + Calendar + Search + Filter (+ Random Idea on Ideas) */}
      <TodayRow
        title="Together"
        leftAction={
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => setAnniversaryOpen(true)}
              className="hit-44 inline-flex items-center gap-1.5 sm:gap-2 h-9 px-3 sm:px-3.5 max-w-full overflow-hidden rounded-full bg-[#0A0A0F] hover:bg-white/[0.08] border border-white/12 text-xs font-semibold text-white transition-colors active:scale-95 cursor-pointer"
              title="View & edit couple anniversary milestones"
            >
              <Heart className="w-3.5 h-3.5 text-accent-400 shrink-0" />
              <span className="truncate">
                {milestoneInfo ? `Together · ${milestoneInfo.label}` : 'Set Anniversary'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setCalendarOpen(true)}
              aria-label="Open monthly couple calendar"
              title="Our Month Calendar"
              className="hit-44 w-9 h-9 rounded-full bg-[#0A0A0F] hover:bg-white/[0.08] border border-white/12 text-zinc-200 hover:text-white flex items-center justify-center shrink-0 transition-colors active:scale-95 cursor-pointer"
            >
              <Calendar className="w-3.5 h-3.5" />
            </button>
          </div>
        }
        statusText={statusText}
        showSearchFilter
        isSearchOpen={searchOpen}
        onToggleSearch={() => {
          if (searchOpen) setSearchQuery('');
          setSearchOpen((v) => !v);
        }}
        searchValue={searchQuery}
        searchPlaceholder={
          subTab === 'memories'
            ? 'Search memories, venues, notes...'
            : subTab === 'upcoming'
              ? 'Search upcoming dates...'
              : 'Search ideas, tags...'
        }
        onSearchChange={setSearchQuery}
        sortAction={
          subTab === 'ideas' && data.ideas.length > 1 ? (
            <button
              type="button"
              onClick={() => setRandomIdeaToken((n) => n + 1)}
              className="hit-44 w-8 h-8 rounded-full bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-accent-300 flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
              title="Pick a random date idea"
              aria-label="Pick a random date idea"
            >
              <Shuffle className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          ) : undefined
        }
        onOpenFilter={() => setFilterOpen(true)}
        hasActiveFilters={hasActiveFilters}
      />

      {/* Shared Google Drive Prompt when disconnected */}
      {data.drive.status !== 'connected' && (
        <div className="rounded-2xl bg-[#0A0A0F] border border-white/[0.08] px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white/[0.05] border border-white/10 text-accent-400 flex items-center justify-center shrink-0">
              <Cloud className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">
                {data.drive.status === 'needs_reauth'
                  ? 'Google Drive needs reconnection'
                  : 'Connect a shared Google Drive for date photos'}
              </p>
              <p className="text-[11px] text-zinc-400 truncate">
                {data.drive.oauthConfigured
                  ? 'Stores private full-resolution photos under DuoSync Memories/'
                  : 'OAuth credentials not configured on server; notes & planning still work.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="h-8 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white shrink-0 cursor-pointer"
          >
            {data.drive.status === 'needs_reauth' ? 'Reconnect' : 'Settings'}
          </button>
        </div>
      )}

      {/* Pending Partner Date Invites Banner */}
      {activeRequests.length > 0 && (
        <div className="space-y-2.5">
          {activeRequests.map((req) => {
            const myTurn = req.awaitingUserId === currentUserId;
            const busy = busyReqId === req.id;
            return (
              <div
                key={req.id}
                className="rounded-3xl bg-[#0A0A0F] border border-accent-400/35 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <span className="inline-block text-[11px] font-semibold text-accent-300">
                      {myTurn
                        ? req.status === 'countered'
                          ? `${partnerName || 'Partner'} suggested another date`
                          : `Date invite from ${partnerName || 'your partner'}`
                        : `Waiting on ${partnerName || 'partner'}`}
                    </span>
                    <h4 className="text-base font-bold font-display text-white">{req.ideaTitle}</h4>
                    <p className="text-xs font-mono text-zinc-300">
                      {formatShortDateLabel(req.proposedDate)}
                      {req.proposedTime ? ` · ${formatTime12h(req.proposedTime)}` : ''}
                    </p>
                  </div>
                  {onOpenChatThread && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleOpenChat(req)}
                      aria-label="Chat about this date"
                      className="h-8 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-[11px] font-semibold text-zinc-100 flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>Chat</span>
                    </button>
                  )}
                </div>

                {(req.responseNote || req.message) && (
                  <p className="rounded-2xl bg-black/55 border border-white/[0.06] px-3 py-2 text-xs text-zinc-200 italic leading-relaxed">
                    &ldquo;{req.status === 'countered' && req.responseNote ? req.responseNote : req.message}&rdquo;
                  </p>
                )}

                {myTurn ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRequestAction(req, 'accept')}
                      className="h-9 px-4 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Accept</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setCounterRequest(req)}
                      className="h-9 px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-zinc-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <CalendarClock className="w-3.5 h-3.5" />
                      <span>Suggest Another Date</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRequestAction(req, 'decline')}
                      className="h-9 px-3 rounded-full bg-white/[0.04] hover:bg-white/[0.1] text-xs font-medium text-zinc-400 hover:text-zinc-200 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Decline</span>
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                    <span>Invite sent · waiting for answer</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRequestAction(req, 'cancel')}
                      className="text-zinc-400 hover:text-white font-medium cursor-pointer"
                    >
                      Cancel Invite
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Active Sub-View */}
      {subTab === 'memories' &&
        onThisDayMatches.length > 0 &&
        !searchQuery.trim() &&
        yearFilter === 'all' &&
        !throwbackCollapsed && (
          <div className="rounded-[24px] bg-[#0A0A0F] border border-accent-400/25 p-3.5 sm:p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-[10px] bg-accent-500/15 border border-accent-400/35 text-accent-300 flex items-center justify-center">
                  <Sparkles className="w-3.5 h-3.5" />
                </span>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-accent-300">
                    On This Day
                  </p>
                  <p className="text-xs text-zinc-400">
                    {onThisDayMatches.length === 1
                      ? 'A memory from this exact date'
                      : `${onThisDayMatches.length} memories from this date`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setThrowbackCollapsed(true)}
                aria-label="Hide On This Day"
                className="w-7 h-7 rounded-full bg-white/[0.05] hover:bg-white/[0.1] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {onThisDayMatches.map(({ memory: tm, badge }) => {
                const cover = tm.photos.find((p) => p.id === tm.coverPhotoId) ?? tm.photos[0] ?? null;
                return (
                  <button
                    key={tm.id}
                    type="button"
                    onClick={() => {
                      setSelectedMemoryId(tm.id);
                      setMemorySheetOpen(true);
                    }}
                    className="w-full text-left rounded-[16px] bg-white/[0.035] hover:bg-white/[0.07] border border-white/[0.08] p-2.5 flex items-center gap-3 cursor-pointer transition-colors"
                  >
                    {cover ? (
                      <div className="w-12 h-12 rounded-[10px] overflow-hidden bg-zinc-900 shrink-0">
                        <DrivePhotoImg
                          photoId={cover.id}
                          thumbnailUrl={cover.thumbnailUrl}
                          version={cover.version}
                          alt={tm.title}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    ) : (
                      <div className="w-12 h-12 rounded-[10px] bg-accent-500/15 border border-accent-400/25 text-accent-300 flex items-center justify-center shrink-0">
                        <Sparkles className="w-4 h-4" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <span className="inline-block text-[10px] font-semibold text-accent-300">
                        {badge}
                      </span>
                      <p className="text-sm font-semibold text-white truncate">{tm.title}</p>
                      <p className="text-[11px] text-zinc-400 truncate">
                        {formatShortDateLabel(tm.memoryDate)}
                        {tm.venue ? ` · ${tm.venue}` : ''}
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
                  </button>
                );
              })}
            </div>
          </div>
        )}

      {subTab === 'memories' && (
        <MemoriesGrid
          memories={data.memories}
          searchQuery={searchQuery}
          yearFilter={yearFilter}
          onAddMemory={() => {
            setSelectedMemoryId(null);
            setMemorySheetOpen(true);
          }}
          onOpenMemory={(m) => {
            setSelectedMemoryId(m.id);
            setMemorySheetOpen(true);
          }}
        />
      )}

      {subTab === 'upcoming' && (
        <UpcomingDatesView
          upcoming={data.upcoming}
          currentUserId={currentUserId}
          partnerId={partnerId}
          partnerName={partnerName}
          todayDate={todayDate}
          outfits={outfits}
          wardrobeItems={wardrobeItems}
          fitBuilder={fitBuilder}
          searchQuery={searchQuery}
          statusFilter={statusFilter}
          openCreateToken={upcomingCreateToken}
          onConsumedCreateToken={() => setUpcomingCreateToken(0)}
          openDateIdToken={openUpcomingToken}
          onConsumedOpenToken={() => setOpenUpcomingToken(null)}
          onBundleChange={onBundleChange}
          onOpenMemoryById={handleOpenMemoryById}
          onOpenChatThread={onOpenChatThread}
          onOpenFitsForDate={onOpenFitsForDate}
        />
      )}

      {subTab === 'ideas' && (
        <DateIdeasView
          ideas={data.ideas}
          drive={data.drive}
          hasPartner={Boolean(partnerId)}
          todayDate={todayDate}
          searchQuery={searchQuery}
          vibeFilter={vibeFilter}
          openCreateToken={ideaCreateToken}
          onConsumedCreateToken={() => setIdeaCreateToken(0)}
          randomSignal={randomIdeaToken}
          onBundleChange={onBundleChange}
          onOpenChatThread={onOpenChatThread}
        />
      )}

      <MemoryDetailSheet
        open={memorySheetOpen}
        memory={selectedMemory}
        drive={data.drive}
        todayDate={todayDate}
        currentUserId={currentUserId}
        partnerId={partnerId}
        partnerName={partnerName}
        hasPartner={Boolean(partnerId)}
        outfits={outfits}
        wardrobeItems={wardrobeItems}
        fitBuilder={fitBuilder}
        onClose={() => setMemorySheetOpen(false)}
        onBundleChange={onBundleChange}
        onOpenSettings={onOpenSettings}
        onOpenChatThread={onOpenChatThread}
      />

      <DateRequestModal
        open={Boolean(counterRequest)}
        mode="counter"
        ideaTitle={counterRequest?.ideaTitle || ''}
        requestId={counterRequest?.id}
        defaultDate={counterRequest?.proposedDate || todayDate}
        defaultTime={counterRequest?.proposedTime || null}
        onClose={() => setCounterRequest(null)}
        onBundleChange={onBundleChange}
      />

      <AnniversarySheet
        open={anniversaryOpen}
        onClose={() => setAnniversaryOpen(false)}
        anniversaryDate={anniversaryDate}
        todayDate={todayDate}
        onSave={onSaveAnniversaryDate}
      />

      <CoupleCalendarModal
        open={calendarOpen}
        onClose={() => setCalendarOpen(false)}
        todayDate={todayDate}
        anniversaryDate={anniversaryDate}
        memories={data.memories}
        upcoming={data.upcoming}
        onOpenMemory={handleOpenMemoryById}
        onOpenUpcoming={(uid) => {
          setSubTab('upcoming');
          setOpenUpcomingToken({ id: uid, token: Date.now() });
        }}
        onPlanDateOnDay={() => {
          setSubTab('upcoming');
          setUpcomingCreateToken((n) => n + 1);
        }}
        onAddMemoryOnDay={() => {
          setSubTab('memories');
          setSelectedMemoryId(null);
          setMemorySheetOpen(true);
        }}
      />

      {/* Context Filter Sheet */}
      <Sheet
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        eyebrow="FILTER"
        title={
          subTab === 'memories'
            ? 'Filter Memories'
            : subTab === 'upcoming'
              ? 'Filter Upcoming Dates'
              : 'Filter Ideas'
        }
      >
        <div className="space-y-4 pb-2">
          {subTab === 'memories' && (
            <div className="flex flex-wrap gap-2">
              {['all', ...memoryYears].map((yr) => (
                <button
                  key={yr}
                  type="button"
                  onClick={() => {
                    setYearFilter(yr);
                    setFilterOpen(false);
                  }}
                  className={`h-9 px-4 rounded-full text-xs font-semibold border cursor-pointer ${
                    yearFilter === yr
                      ? 'bg-white text-zinc-950 border-white'
                      : 'bg-white/[0.04] text-zinc-300 border-white/10 hover:text-white'
                  }`}
                >
                  {yr === 'all' ? 'All Years' : yr}
                </button>
              ))}
            </div>
          )}

          {subTab === 'upcoming' && (
            <div className="flex flex-wrap gap-2">
              {(['all', 'planned', 'confirmed', 'completed'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    setStatusFilter(st);
                    setFilterOpen(false);
                  }}
                  className={`h-9 px-4 rounded-full text-xs font-semibold border capitalize cursor-pointer ${
                    statusFilter === st
                      ? 'bg-white text-zinc-950 border-white'
                      : 'bg-white/[0.04] text-zinc-300 border-white/10 hover:text-white'
                  }`}
                >
                  {st === 'all' ? 'All Dates' : st}
                </button>
              ))}
            </div>
          )}

          {subTab === 'ideas' && (
            <div className="flex flex-wrap gap-2">
              {['all', ...collectMergedVibeTags(DATE_VIBE_TAGS, data.ideas)].map((tag) => {
                const selected =
                  tag === 'all'
                    ? vibeFilter === 'all'
                    : vibeFilter.toLowerCase() === tag.toLowerCase();
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => {
                      setVibeFilter(tag);
                      setFilterOpen(false);
                    }}
                    className={`h-9 px-4 rounded-full text-xs font-semibold border cursor-pointer ${
                      selected
                        ? 'bg-white text-zinc-950 border-white'
                        : 'bg-white/[0.04] text-zinc-300 border-white/10 hover:text-white'
                    }`}
                  >
                    {tag === 'all' ? 'All Vibes' : tag}
                  </button>
                );
              })}
            </div>
          )}

          {hasActiveFilters && (
            <Button
              type="button"
              variant="secondary"
              block
              onClick={() => {
                setYearFilter('all');
                setStatusFilter('all');
                setVibeFilter('all');
                setFilterOpen(false);
              }}
            >
              Reset Filter
            </Button>
          )}
        </div>
      </Sheet>
    </div>
  );
};
