// Main Shared Couple Dates Section: Memories, Upcoming Dates, Date Ideas, Pending Requests & Drive Banner.
import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Calendar, CalendarClock, Check, Cloud, Heart, MessageCircle, Sparkles, X } from 'lucide-react';
import { api } from '../../services/apiClient';
import { spring } from '../../design/motion';
import { formatShortDateLabel, formatTime12h } from '../../../shared/dates';
import type {
  DateIdeaRequestDoc,
  DateMemoryDoc,
  DatesBundle,
  DatesSubTab,
} from '../../types';
import { Skeleton, useToast } from '../ui';
import { MemoriesGrid } from './MemoriesGrid';
import { MemoryDetailSheet } from './MemoryDetailSheet';
import { UpcomingDatesView } from './UpcomingDatesView';
import { DateIdeasView } from './DateIdeasView';
import { DateRequestModal } from './DateRequestModal';

const SUB_TAB_STORAGE_KEY = 'duosync_dates_active_tab';

interface DatesDashboardProps {
  currentUserId: string;
  partnerName: string | null;
  todayDate: string;
  bundle: DatesBundle | null;
  loading: boolean;
  requestedSubTab?: { tab: DatesSubTab; token: number } | null;
  onBundleChange: (bundle: DatesBundle) => void;
  onOpenSettings: () => void;
  onOpenChatThread?: (threadId: string) => void;
}

export const DatesDashboard: React.FC<DatesDashboardProps> = ({
  currentUserId,
  partnerName,
  todayDate,
  bundle,
  loading,
  requestedSubTab = null,
  onBundleChange,
  onOpenSettings,
  onOpenChatThread,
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
    if (requestedSubTab?.tab) {
      setSubTab(requestedSubTab.tab);
    }
  }, [requestedSubTab?.token, requestedSubTab?.tab]);

  useEffect(() => {
    try {
      localStorage.setItem(SUB_TAB_STORAGE_KEY, subTab);
    } catch {
      /* ignore */
    }
  }, [subTab]);

  const [memorySheetOpen, setMemorySheetOpen] = useState(false);
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(null);
  const [counterRequest, setCounterRequest] = useState<DateIdeaRequestDoc | null>(null);
  const [busyReqId, setBusyReqId] = useState<string | null>(null);

  const selectedMemory: DateMemoryDoc | null = useMemo(
    () => (selectedMemoryId && bundle ? bundle.memories.find((m) => m.id === selectedMemoryId) ?? null : null),
    [bundle, selectedMemoryId]
  );

  const activeRequests = useMemo(
    () => (bundle?.requests ?? []).filter((r) => r.status === 'pending' || r.status === 'countered'),
    [bundle]
  );

  const handleRequestAction = async (r: DateIdeaRequestDoc, action: 'accept' | 'decline' | 'cancel') => {
    setBusyReqId(r.id);
    try {
      const next = await api.dates.respondToRequest(r.id, { action });
      onBundleChange(next);
      if (action === 'accept') {
        toast('Confirmed! Added to Upcoming Dates ❤️');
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
      <div className="space-y-4" aria-busy="true" aria-label="Loading Dates">
        <div className="h-12 rounded-full bg-[#0A0A0F] border border-white/[0.06]" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {[0, 1, 2].map((k) => (
            <div key={k} className="rounded-[26px] bg-[#0A0A0F] border border-white/[0.06] overflow-hidden">
              <Skeleton className="aspect-[4/3] w-full" />
              <div className="p-3.5 space-y-2">
                <Skeleton className="h-4 w-36 rounded" />
                <Skeleton className="h-3 w-48 rounded" />
              </div>
            </div>
          ))}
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

  const tabIndex = subTab === 'memories' ? 0 : subTab === 'upcoming' ? 1 : 2;

  return (
    <div className="space-y-5">
      {/* Shared Header Copy + Sub-Navigation Sliding Pill */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display tracking-tight text-white">
            Our Dates
          </h1>
          <p className="text-xs text-zinc-400">
            {partnerName ? `Shared space for you & ${partnerName}` : 'Your private scrapbook, plans & wishlist'}
          </p>
        </div>

        <div className="relative grid grid-cols-3 p-1 rounded-full bg-[#0A0A0F] border border-white/10 w-full sm:w-[340px] shrink-0">
          <motion.div
            initial={false}
            className="absolute top-1 bottom-1 rounded-full bg-white shadow-sm pointer-events-none"
            style={{ width: 'calc((100% - 8px) / 3)', left: '4px' }}
            animate={{ x: `${tabIndex * 100}%` }}
            transition={spring.pill}
          />
          {(
            [
              { id: 'memories', label: 'Memories', count: data.memories.length },
              { id: 'upcoming', label: 'Upcoming', count: data.upcoming.filter((u) => u.status !== 'completed').length },
              { id: 'ideas', label: 'Ideas', count: data.ideas.length },
            ] as const
          ).map((t) => {
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`relative z-10 h-9 rounded-full text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                  active ? 'text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <span>{t.label}</span>
                {t.count > 0 && (
                  <span className={`text-[10px] font-mono ${active ? 'text-zinc-700' : 'text-zinc-500'}`}>
                    {t.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Shared Google Drive Prompt when disconnected */}
      {data.drive.status !== 'connected' && (
        <div className="rounded-2xl bg-[#0A0A0F] border border-white/[0.08] px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white/[0.05] border border-white/10 text-zinc-300 flex items-center justify-center shrink-0">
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
                  ? 'Stores private full-resolution memories under DuoSync Memories/'
                  : 'OAuth credentials not set yet on this server; text notes & planning still work.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="h-8 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white shrink-0 cursor-pointer"
          >
            {data.drive.status === 'needs_reauth' ? 'Reconnect' : 'Open Settings'}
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
                className="rounded-3xl bg-gradient-to-br from-rose-500/[0.12] via-[#0A0A0F] to-[#0A0A0F] border border-rose-400/30 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-rose-200">
                      <Heart className="w-3.5 h-3.5 fill-current" />
                      {myTurn
                        ? req.status === 'countered'
                          ? `${partnerName || 'Partner'} suggested another date`
                          : `Date invite from ${partnerName || 'your partner'}`
                        : `Waiting for ${partnerName || 'partner'} to reply`}
                    </span>
                    <h4 className="text-base font-bold font-display text-white">{req.ideaTitle}</h4>
                    <p className="text-xs text-zinc-300 flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-rose-300" />
                      <span>
                        {formatShortDateLabel(req.proposedDate)}
                        {req.proposedTime ? ` at ${formatTime12h(req.proposedTime)}` : ''}
                      </span>
                    </p>
                  </div>
                  {onOpenChatThread && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleOpenChat(req)}
                      aria-label="Chat about this date"
                      className="h-8 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[11px] font-semibold text-zinc-100 flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>Chat</span>
                    </button>
                  )}
                </div>

                {(req.responseNote || req.message) && (
                  <p className="rounded-2xl bg-black/45 border border-white/[0.06] px-3 py-2 text-xs text-zinc-200 italic leading-relaxed">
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
                      className="h-9 px-3 rounded-full bg-white/[0.04] hover:bg-rose-500/15 text-xs font-medium text-zinc-400 hover:text-rose-200 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Decline</span>
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                    <span className="flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5 text-rose-300" />
                      Sent · waiting for answer
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRequestAction(req, 'cancel')}
                      className="text-zinc-400 hover:text-rose-300 font-medium cursor-pointer"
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
      {subTab === 'memories' && (
        <MemoriesGrid
          memories={data.memories}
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
          todayDate={todayDate}
          onBundleChange={onBundleChange}
          onOpenMemoryById={handleOpenMemoryById}
        />
      )}

      {subTab === 'ideas' && (
        <DateIdeasView
          ideas={data.ideas}
          drive={data.drive}
          hasPartner={Boolean(partnerName)}
          todayDate={todayDate}
          onBundleChange={onBundleChange}
        />
      )}

      <MemoryDetailSheet
        open={memorySheetOpen}
        memory={selectedMemory}
        drive={data.drive}
        todayDate={todayDate}
        onClose={() => setMemorySheetOpen(false)}
        onBundleChange={onBundleChange}
        onOpenSettings={onOpenSettings}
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
    </div>
  );
};
