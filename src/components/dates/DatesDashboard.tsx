// Main Shared Couple Dates Section: Custom Space Name, Unified "+ Add" Chooser,
// Pending Requests, Drive Status, and consistent Obsidian + Dynamic Accent UI.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CalendarClock, Check, Cloud, MessageCircle, Pencil, Plus, X } from 'lucide-react';
import { api } from '../../services/apiClient';
import { spring } from '../../design/motion';
import { formatShortDateLabel, formatTime12h } from '../../../shared/dates';
import type {
  DateIdeaRequestDoc,
  DateMemoryDoc,
  DatesBundle,
  DatesSubTab,
} from '../../types';
import { Button, Field, Sheet, Skeleton, TextInput, useToast } from '../ui';
import { MemoriesGrid } from './MemoriesGrid';
import { MemoryDetailSheet } from './MemoryDetailSheet';
import { UpcomingDatesView } from './UpcomingDatesView';
import { DateIdeasView } from './DateIdeasView';
import { DateRequestModal } from './DateRequestModal';

const SUB_TAB_STORAGE_KEY = 'duosync_dates_active_tab';

interface DatesDashboardProps {
  currentUserId: string;
  partnerName: string | null;
  coupleName: string;
  defaultCoupleName: string;
  todayDate: string;
  bundle: DatesBundle | null;
  loading: boolean;
  requestedSubTab?: { tab: DatesSubTab; token: number } | null;
  renameCoupleSignal?: number;
  onSaveCoupleName: (name: string) => Promise<void>;
  onBundleChange: (bundle: DatesBundle) => void;
  onOpenSettings: () => void;
  onOpenChatThread?: (threadId: string) => void;
}

export const DatesDashboard: React.FC<DatesDashboardProps> = ({
  currentUserId,
  partnerName,
  coupleName,
  defaultCoupleName,
  todayDate,
  bundle,
  loading,
  requestedSubTab = null,
  renameCoupleSignal = 0,
  onSaveCoupleName,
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
    if (requestedSubTab?.tab) setSubTab(requestedSubTab.tab);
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

  // Unified "+ Add anything" chooser & sub-sheet triggers
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const [upcomingCreateToken, setUpcomingCreateToken] = useState(0);
  const [ideaCreateToken, setIdeaCreateToken] = useState(0);

  // Couple / Space rename sheet
  const [renameOpen, setRenameOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState(coupleName);
  const [renaming, setRenaming] = useState(false);

  useEffect(() => {
    if (renameCoupleSignal > 0) {
      setNameDraft(coupleName);
      setRenameOpen(true);
    }
  }, [renameCoupleSignal]);

  useEffect(() => {
    if (!addMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!addMenuRef.current?.contains(e.target as Node)) setAddMenuOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [addMenuOpen]);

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

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRenaming(true);
    try {
      await onSaveCoupleName(nameDraft.trim());
      setRenameOpen(false);
    } finally {
      setRenaming(false);
    }
  };

  if (loading && !bundle) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading Dates">
        <div className="h-12 rounded-full bg-[#0A0A0F] border border-white/[0.06]" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {[0, 1, 2].map((k) => (
            <div key={k} className="rounded-[24px] bg-[#0A0A0F] border border-white/[0.06] overflow-hidden">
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

  const displayTitle = coupleName.trim() || defaultCoupleName;
  const tabIndex = subTab === 'memories' ? 0 : subTab === 'upcoming' ? 1 : 2;

  return (
    <div className="space-y-5">
      {/* Editable Space Title + Unified "+ Add" Chooser */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => {
              setNameDraft(coupleName);
              setRenameOpen(true);
            }}
            className="group inline-flex items-center gap-2 text-left cursor-pointer"
            title="Edit shared space name"
          >
            <h1 className="text-xl sm:text-2xl font-bold font-display tracking-tight text-white truncate">
              {displayTitle}
            </h1>
            <Pencil className="w-3.5 h-3.5 text-zinc-500 group-hover:text-accent-400 transition-colors shrink-0" />
          </button>
          <p className="text-xs text-zinc-400">Memories, upcoming dates &amp; shared ideas</p>
        </div>

        <div ref={addMenuRef} className="relative shrink-0">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={addMenuOpen}
            onClick={() => setAddMenuOpen((v) => !v)}
            className="h-10 px-4 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer active:scale-95"
          >
            <Plus className="w-4 h-4" />
            <span>Add</span>
          </button>

          <AnimatePresence>
            {addMenuOpen && (
              <motion.div
                initial={{ opacity: 0, y: 6, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 4, scale: 0.96 }}
                transition={{ duration: 0.16 }}
                role="menu"
                className="absolute right-0 top-full mt-2 z-40 w-48 rounded-2xl bg-[#12121A] border border-white/[0.12] p-1.5 shadow-2xl space-y-0.5"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAddMenuOpen(false);
                    setSelectedMemoryId(null);
                    setSubTab('memories');
                    setMemorySheetOpen(true);
                  }}
                  className="w-full px-3 py-2.5 rounded-xl text-left text-xs font-semibold text-zinc-100 hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  New Memory &amp; Photos
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAddMenuOpen(false);
                    setSubTab('upcoming');
                    setUpcomingCreateToken((n) => n + 1);
                  }}
                  className="w-full px-3 py-2.5 rounded-xl text-left text-xs font-semibold text-zinc-100 hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  Plan Upcoming Date
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAddMenuOpen(false);
                    setSubTab('ideas');
                    setIdeaCreateToken((n) => n + 1);
                  }}
                  className="w-full px-3 py-2.5 rounded-xl text-left text-xs font-semibold text-zinc-100 hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  Add Date Idea
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Sub-Navigation Sliding Pill */}
      <div className="relative grid grid-cols-3 p-1 rounded-full bg-[#0A0A0F] border border-white/10 w-full sm:w-[360px]">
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
          openCreateToken={upcomingCreateToken}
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
          openCreateToken={ideaCreateToken}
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

      {/* Shared Couple Space Name Sheet */}
      <Sheet
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        title="Space Name"
        description="Shown on your Dates header for both partners"
      >
        <form onSubmit={handleRenameSubmit} className="space-y-4 pb-2">
          <Field label="Name" hint={`Leave blank to default to "${defaultCoupleName}"`} optional>
            {(props) => (
              <TextInput
                {...props}
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                placeholder={defaultCoupleName}
                maxLength={50}
              />
            )}
          </Field>
          <div className="flex items-center gap-2">
            {coupleName.trim() && (
              <Button
                type="button"
                variant="secondary"
                disabled={renaming}
                onClick={async () => {
                  setRenaming(true);
                  try {
                    await onSaveCoupleName('');
                    setRenameOpen(false);
                  } finally {
                    setRenaming(false);
                  }
                }}
              >
                Reset
              </Button>
            )}
            <Button type="submit" block loading={renaming}>
              Save Name
            </Button>
          </div>
        </form>
      </Sheet>
    </div>
  );
};
