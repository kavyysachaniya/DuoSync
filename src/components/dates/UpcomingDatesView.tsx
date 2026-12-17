// Planner for Upcoming & Confirmed Dates: Shared Prep Checklist, Fits styling integration,
// Surprise Mystery Mode, 1-tap Google Maps & Calendar (.ics) export, Chat link, and Memory conversion.
import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  CalendarPlus,
  Check,
  EyeOff,
  Layers,
  MapPin,
  MessageCircle,
  Pencil,
  Plus,
  Shirt,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../services/apiClient';
import {
  buildDateIcsContent,
  formatShortDateLabel,
  formatTime12h,
  googleMapsSearchUrl,
} from '../../../shared/dates';
import type {
  DateChecklistItem,
  DateCustomField,
  DatesBundle,
  OutfitDoc,
  UpcomingDateDoc,
  UpcomingDateStatus,
  WardrobeItemDoc,
} from '../../types';
import { Button, Field, Sheet, TextArea, TextInput, useToast } from '../ui';
import { DuoDatePicker } from '../ui/DuoDatePicker';
import { CustomFieldsEditor } from './CustomFieldsEditor';
import { DateFitPickerSheet } from './DateFitPickerSheet';

interface UpcomingDatesViewProps {
  upcoming: UpcomingDateDoc[];
  currentUserId: string;
  partnerId: string | null;
  partnerName: string | null;
  todayDate: string;
  outfits: OutfitDoc[];
  wardrobeItems: WardrobeItemDoc[];
  openCreateToken?: number;
  onBundleChange: (bundle: DatesBundle) => void;
  onOpenMemoryById: (memoryId: string) => void;
  onOpenChatThread?: (threadId: string) => void;
  onOpenFitsForDate?: (date: UpcomingDateDoc, forPartner: boolean) => void;
}

const STATUS_BADGE: Record<UpcomingDateStatus, { label: string; cls: string }> = {
  planned: { label: 'Planned', cls: 'bg-white/[0.06] border-white/12 text-zinc-300' },
  confirmed: { label: 'Confirmed', cls: 'bg-accent-500/15 border-accent-400/35 text-accent-300' },
  completed: { label: 'Completed', cls: 'bg-white/[0.1] border-white/20 text-white' },
};

const PREP_SUGGESTIONS = ['Book table', 'Pick outfit', 'Confirm timing', 'Carry charger'];

function countdownLabel(plannedDate: string, todayDate: string): string {
  const ms = Date.parse(`${plannedDate}T12:00:00Z`) - Date.parse(`${todayDate}T12:00:00Z`);
  const days = Math.round(ms / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days > 1) return `In ${days}d`;
  if (days === -1) return 'Yesterday';
  return `${Math.abs(days)}d ago`;
}

function downloadIcsFile(d: UpcomingDateDoc) {
  const content = buildDateIcsContent({
    id: d.id,
    title: d.title,
    plannedDate: d.plannedDate,
    plannedTime: d.plannedTime,
    venue: d.venue,
    description: d.description,
  });
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(d.title || 'date').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${d.plannedDate}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const UpcomingDatesView: React.FC<UpcomingDatesViewProps> = ({
  upcoming,
  currentUserId,
  partnerId,
  partnerName,
  todayDate,
  outfits,
  wardrobeItems,
  openCreateToken = 0,
  onBundleChange,
  onOpenMemoryById,
  onOpenChatThread,
  onOpenFitsForDate,
}) => {
  const toast = useToast();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<UpcomingDateDoc | null>(null);
  const [title, setTitle] = useState('');
  const [plannedDate, setPlannedDate] = useState(todayDate);
  const [plannedTime, setPlannedTime] = useState('');
  const [venue, setVenue] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<UpcomingDateStatus>('planned');
  const [remindDayBefore, setRemindDayBefore] = useState(true);
  const [remindSameDay, setRemindSameDay] = useState(true);
  const [isSurprise, setIsSurprise] = useState(false);
  const [checklist, setChecklist] = useState<DateChecklistItem[]>([]);
  const [newFormTask, setNewFormTask] = useState('');
  const [customFields, setCustomFields] = useState<DateCustomField[]>([]);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Per-card quick states
  const [inlineTaskByCard, setInlineTaskByCard] = useState<Record<string, string>>({});
  const [fitAskTarget, setFitAskTarget] = useState<UpcomingDateDoc | null>(null);
  const [fitAskNote, setFitAskNote] = useState('');
  const [sendingFitReq, setSendingFitReq] = useState(false);
  const [fitPicker, setFitPicker] = useState<{ date: UpcomingDateDoc; targetUserId: string } | null>(null);

  const openCreate = () => {
    setEditingItem(null);
    setTitle('');
    setPlannedDate(todayDate);
    setPlannedTime('');
    setVenue('');
    setDescription('');
    setStatus('planned');
    setRemindDayBefore(true);
    setRemindSameDay(true);
    setIsSurprise(false);
    setChecklist([]);
    setNewFormTask('');
    setCustomFields([]);
    setSheetOpen(true);
  };

  useEffect(() => {
    if (openCreateToken > 0) openCreate();
  }, [openCreateToken]);

  const openEdit = (d: UpcomingDateDoc) => {
    setEditingItem(d);
    setTitle(d.title);
    setPlannedDate(d.plannedDate);
    setPlannedTime(d.plannedTime || '');
    setVenue(d.venue);
    setDescription(d.description);
    setStatus(d.status);
    setRemindDayBefore(d.remindDayBefore);
    setRemindSameDay(d.remindSameDay);
    setIsSurprise(Boolean(d.isSurprise));
    setChecklist(d.checklist ?? []);
    setNewFormTask('');
    setCustomFields(d.customFields ?? []);
    setSheetOpen(true);
  };

  const addChecklistItemToForm = (text: string) => {
    const clean = text.trim();
    if (!clean || checklist.length >= 25) return;
    setChecklist((prev) => [
      ...prev,
      { id: `chk-${Date.now().toString(36)}-${prev.length}`, text: clean.slice(0, 120), done: false },
    ]);
    setNewFormTask('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      toast('Give this date a short title.', 'error');
      return;
    }
    setSaving(true);
    try {
      const cleanCustom = customFields
        .map((f) => ({ label: f.label.trim() || 'Detail', value: f.value.trim() }))
        .filter((f) => f.value.length > 0);
      const pendingTask = newFormTask.trim();
      const nextChecklist = pendingTask
        ? [
            ...checklist,
            { id: `chk-${Date.now().toString(36)}-${checklist.length}`, text: pendingTask.slice(0, 120), done: false },
          ]
        : checklist;
      const payload = {
        title: title.trim(),
        plannedDate: plannedDate || todayDate,
        plannedTime: plannedTime.trim() ? plannedTime.trim() : null,
        venue: venue.trim(),
        description: description.trim(),
        status,
        remindDayBefore,
        remindSameDay,
        isSurprise,
        checklist: nextChecklist,
        customFields: cleanCustom,
      };
      const next = editingItem
        ? await api.dates.updateUpcoming(editingItem.id, payload)
        : await api.dates.createUpcoming(payload);
      onBundleChange(next);
      toast(editingItem ? 'Date updated' : 'Date added');
      setSheetOpen(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save planned date.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (d: UpcomingDateDoc, nextStatus: UpcomingDateStatus) => {
    setBusyId(d.id);
    try {
      const next = await api.dates.updateUpcoming(d.id, { status: nextStatus });
      onBundleChange(next);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update status.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleChecklistItem = async (d: UpcomingDateDoc, itemId: string) => {
    const nextList = d.checklist.map((item) =>
      item.id === itemId ? { ...item, done: !item.done } : item
    );
    setBusyId(d.id);
    try {
      const next = await api.dates.updateUpcoming(d.id, { checklist: nextList });
      onBundleChange(next);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update checklist.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleAddInlineChecklistItem = async (d: UpcomingDateDoc) => {
    const text = (inlineTaskByCard[d.id] || '').trim();
    if (!text) return;
    const nextList = [
      ...d.checklist,
      { id: `chk-${Date.now().toString(36)}-${d.checklist.length}`, text: text.slice(0, 120), done: false },
    ].slice(0, 25);
    setBusyId(d.id);
    try {
      const next = await api.dates.updateUpcoming(d.id, { checklist: nextList });
      onBundleChange(next);
      setInlineTaskByCard((prev) => ({ ...prev, [d.id]: '' }));
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not add checklist item.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleReminders = async (d: UpcomingDateDoc) => {
    const enable = !(d.remindDayBefore || d.remindSameDay);
    setBusyId(d.id);
    try {
      const next = await api.dates.updateUpcoming(d.id, {
        remindDayBefore: enable,
        remindSameDay: enable,
      });
      onBundleChange(next);
      toast(enable ? 'Push reminders on' : 'Reminders muted');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update reminders.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenChat = async (d: UpcomingDateDoc) => {
    if (!onOpenChatThread) return;
    setBusyId(d.id);
    try {
      const { threadId } = await api.dates.openEntryChat('upcoming', d.id);
      onOpenChatThread(threadId);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not open chat.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSendFitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fitAskTarget) return;
    setSendingFitReq(true);
    try {
      const next = await api.dates.requestDateFit(fitAskTarget.id, fitAskNote.trim());
      onBundleChange(next);
      toast(`Asked ${partnerName || 'your partner'} to pick a fit`);
      setFitAskTarget(null);
      setFitAskNote('');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not send fit request.', 'error');
    } finally {
      setSendingFitReq(false);
    }
  };

  const handleToMemory = async (d: UpcomingDateDoc) => {
    if (d.linkedMemoryId) {
      onOpenMemoryById(d.linkedMemoryId);
      return;
    }
    setBusyId(d.id);
    try {
      const res = await api.dates.upcomingToMemory(d.id);
      onBundleChange(res.bundle);
      toast('Saved as Memory — add photos anytime');
      onOpenMemoryById(res.memoryId);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not convert to memory.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setSaving(true);
    try {
      const next = await api.dates.deleteUpcoming(id);
      onBundleChange(next);
      toast('Planned date removed');
      setSheetOpen(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete date.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {upcoming.length === 0 ? (
        <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-8 text-center space-y-4">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            className="w-8 h-8 mx-auto text-accent-400"
            aria-hidden="true"
          >
            <rect x="3" y="5" width="18" height="16" rx="3" stroke="currentColor" strokeWidth="1.6" />
            <path d="M3 10h18M8 3v4M16 3v4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <div className="space-y-1">
            <h4 className="text-base font-bold font-display text-white">No upcoming dates yet</h4>
            <p className="text-xs text-zinc-400 max-w-sm mx-auto">
              Plan a date, set a prep checklist, pick outfits together, or keep it a surprise.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="h-10 px-5 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-transform"
          >
            <Plus className="w-3.5 h-3.5" />
            Plan a Date
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {upcoming.map((d) => {
            const badge = STATUS_BADGE[d.status];
            const remOn = d.remindDayBefore || d.remindSameDay;
            const hiddenForMe = Boolean(d.surpriseHiddenForViewer);
            const myOutfit = d.plannedOutfits?.[currentUserId] ?? null;
            const partnerOutfit = partnerId ? (d.plannedOutfits?.[partnerId] ?? null) : null;
            const doneCount = d.checklist.filter((c) => c.done).length;
            const pendingPartnerStyleReq =
              d.fitRequest && d.fitRequest.requestedBy !== currentUserId ? d.fitRequest : null;
            const waitingMyStyleReq =
              d.fitRequest && d.fitRequest.requestedBy === currentUserId ? d.fitRequest : null;

            return (
              <div
                key={d.id}
                className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3.5"
              >
                {/* Header */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`px-2.5 py-0.5 rounded-full border text-[10px] font-semibold ${badge.cls}`}>
                        {badge.label}
                      </span>
                      {d.isSurprise && (
                        <span className="px-2.5 py-0.5 rounded-full bg-accent-500/15 border border-accent-400/35 text-[10px] font-semibold text-accent-300 inline-flex items-center gap-1">
                          <EyeOff className="w-2.5 h-2.5" />
                          <span>{hiddenForMe ? 'Surprise' : 'Surprise Mode'}</span>
                        </span>
                      )}
                      <span className="text-[11px] font-mono text-zinc-400">
                        {countdownLabel(d.plannedDate, todayDate)}
                      </span>
                    </div>

                    <h4 className="text-base font-bold font-display text-white">
                      {hiddenForMe ? 'Mystery Surprise Date' : d.title}
                    </h4>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
                      <span className="font-mono text-accent-300">{formatShortDateLabel(d.plannedDate)}</span>
                      {d.plannedTime && <span className="font-mono">{formatTime12h(d.plannedTime)}</span>}
                      {!hiddenForMe && d.venue && (
                        <a
                          href={googleMapsSearchUrl(d.venue)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-zinc-300 hover:text-white transition-colors"
                          title="Open in Google Maps"
                        >
                          <MapPin className="w-3 h-3 text-accent-400 shrink-0" />
                          <span className="underline decoration-white/20 underline-offset-2">{d.venue}</span>
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {!hiddenForMe && (
                      <button
                        type="button"
                        onClick={() => {
                          downloadIcsFile(d);
                          toast('Calendar invite downloaded (.ics)');
                        }}
                        title="Add to phone calendar (.ics)"
                        aria-label="Add to calendar"
                        className="w-8 h-8 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-zinc-300 flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <CalendarPlus className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {partnerId && onOpenChatThread && (
                      <button
                        type="button"
                        disabled={busyId === d.id}
                        onClick={() => void handleOpenChat(d)}
                        title="Chat about this date"
                        aria-label="Chat about this date"
                        className="w-8 h-8 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-zinc-300 flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {d.status !== 'completed' && !hiddenForMe && (
                      <button
                        type="button"
                        disabled={busyId === d.id}
                        onClick={() => void handleToggleReminders(d)}
                        title={remOn ? 'Reminders enabled' : 'Reminders muted'}
                        aria-label={remOn ? 'Disable reminders' : 'Enable reminders'}
                        className={`w-8 h-8 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
                          remOn
                            ? 'bg-accent-500/15 border-accent-400/35 text-accent-300'
                            : 'bg-white/[0.04] border-white/10 text-zinc-500'
                        }`}
                      >
                        {remOn ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
                      </button>
                    )}
                    {!hiddenForMe && (
                      <button
                        type="button"
                        onClick={() => openEdit(d)}
                        aria-label="Edit date"
                        className="w-8 h-8 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-zinc-300 flex items-center justify-center cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {hiddenForMe ? (
                  <p className="rounded-2xl bg-black/55 border border-white/[0.07] px-3 py-2.5 text-xs text-zinc-400 leading-relaxed">
                    {partnerName || 'Your partner'} planned a surprise for you. Venue &amp; details reveal automatically on{' '}
                    <span className="text-zinc-200 font-medium">{formatShortDateLabel(d.plannedDate)}</span>.
                  </p>
                ) : (
                  <>
                    {d.description && (
                      <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-wrap">{d.description}</p>
                    )}
                    {d.customFields.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {d.customFields.map((cf, idx) => (
                          <span
                            key={idx}
                            className="px-2.5 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-[10px] text-zinc-300"
                          >
                            {cf.label}: {cf.value}
                          </span>
                        ))}
                      </div>
                    )}
                  </>
                )}

                {/* Partner Fit Request Banner */}
                {pendingPartnerStyleReq && (
                  <div className="rounded-2xl bg-accent-500/10 border border-accent-400/35 p-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs font-semibold text-accent-200">
                        {partnerName || 'Partner'} asked you to pick their fit
                      </p>
                      {pendingPartnerStyleReq.note && (
                        <p className="text-[11px] text-zinc-300 italic truncate">
                          &ldquo;{pendingPartnerStyleReq.note}&rdquo;
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => partnerId && setFitPicker({ date: d, targetUserId: partnerId })}
                      className="h-8 px-3 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-[11px] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <Shirt className="w-3.5 h-3.5" />
                      <span>Style {partnerName || 'Partner'}</span>
                    </button>
                  </div>
                )}

                {/* Linked Outfits Strip (Your Fit & Partner's Fit) */}
                {(myOutfit || partnerOutfit) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {myOutfit && (
                      <button
                        type="button"
                        onClick={() => setFitPicker({ date: d, targetUserId: currentUserId })}
                        className="rounded-2xl bg-black/55 border border-white/[0.08] hover:border-white/20 p-2 flex items-center gap-2.5 text-left cursor-pointer transition-colors"
                      >
                        <div className="w-10 h-10 rounded-xl bg-zinc-900 border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                          {myOutfit.coverUrl ? (
                            <img src={myOutfit.coverUrl} alt={myOutfit.outfitName} className="w-full h-full object-cover" />
                          ) : (
                            <Layers className="w-4 h-4 text-zinc-500" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">Your Fit</p>
                          <p className="text-xs font-semibold text-white truncate">{myOutfit.outfitName}</p>
                        </div>
                      </button>
                    )}
                    {partnerOutfit && partnerId && (
                      <button
                        type="button"
                        onClick={() => setFitPicker({ date: d, targetUserId: partnerId })}
                        className="rounded-2xl bg-black/55 border border-white/[0.08] hover:border-white/20 p-2 flex items-center gap-2.5 text-left cursor-pointer transition-colors"
                      >
                        <div className="w-10 h-10 rounded-xl bg-zinc-900 border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                          {partnerOutfit.coverUrl ? (
                            <img
                              src={partnerOutfit.coverUrl}
                              alt={partnerOutfit.outfitName}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Layers className="w-4 h-4 text-zinc-500" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                            {partnerName || 'Partner'}&apos;s Fit
                          </p>
                          <p className="text-xs font-semibold text-white truncate">{partnerOutfit.outfitName}</p>
                        </div>
                      </button>
                    )}
                  </div>
                )}

                {/* Shared Interactive Prep Checklist */}
                {!hiddenForMe && (d.checklist.length > 0 || d.status !== 'completed') && (
                  <div className="rounded-2xl bg-black/55 border border-white/[0.07] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                        Prep Checklist
                      </span>
                      {d.checklist.length > 0 && (
                        <span className="text-[10px] font-mono text-zinc-500">
                          {doneCount}/{d.checklist.length} done
                        </span>
                      )}
                    </div>

                    {d.checklist.length > 0 && (
                      <div className="space-y-1">
                        {d.checklist.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            disabled={busyId === d.id}
                            onClick={() => void handleToggleChecklistItem(d, item.id)}
                            className="w-full flex items-center gap-2.5 py-1 text-left text-xs cursor-pointer group"
                          >
                            <span
                              className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                                item.done
                                  ? 'bg-accent-500 border-accent-400 text-zinc-950'
                                  : 'border-white/25 bg-black group-hover:border-white/50'
                              }`}
                            >
                              {item.done && <Check className="w-3 h-3 stroke-[2.5]" />}
                            </span>
                            <span className={item.done ? 'text-zinc-500 line-through' : 'text-zinc-200'}>
                              {item.text}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {d.status !== 'completed' && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleAddInlineChecklistItem(d);
                        }}
                        className="flex items-center gap-1.5 pt-0.5"
                      >
                        <input
                          type="text"
                          value={inlineTaskByCard[d.id] || ''}
                          onChange={(e) =>
                            setInlineTaskByCard((prev) => ({ ...prev, [d.id]: e.target.value }))
                          }
                          placeholder="+ Add prep task..."
                          maxLength={120}
                          className="flex-1 h-8 rounded-lg bg-white/[0.03] border border-white/[0.08] px-2.5 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/25"
                        />
                        {(inlineTaskByCard[d.id] || '').trim() && (
                          <button
                            type="submit"
                            disabled={busyId === d.id}
                            className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white cursor-pointer"
                          >
                            Add
                          </button>
                        )}
                      </form>
                    )}
                  </div>
                )}

                {/* Fits & Status Footer Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!hiddenForMe &&
                      (['planned', 'confirmed', 'completed'] as UpcomingDateStatus[]).map((st) => {
                        const active = d.status === st;
                        return (
                          <button
                            key={st}
                            type="button"
                            disabled={busyId === d.id}
                            onClick={() => void handleStatusChange(d, st)}
                            className={`h-8 px-3 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                              active
                                ? 'bg-white text-zinc-950 border-white'
                                : 'bg-white/[0.04] text-zinc-400 border-white/10 hover:text-white'
                            }`}
                          >
                            {STATUS_BADGE[st].label}
                          </button>
                        );
                      })}

                    {d.status !== 'completed' && !myOutfit && partnerId && !waitingMyStyleReq && (
                      <button
                        type="button"
                        onClick={() => {
                          setFitAskTarget(d);
                          setFitAskNote('');
                        }}
                        className="h-8 px-3 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Shirt className="w-3 h-3 text-accent-400" />
                        <span>Ask {partnerName || 'Partner'} for Fit</span>
                      </button>
                    )}
                    {waitingMyStyleReq && (
                      <span className="h-8 px-2.5 rounded-full bg-accent-500/10 border border-accent-400/25 text-[10px] font-medium text-accent-300 inline-flex items-center">
                        Fit requested
                      </span>
                    )}
                    {d.status !== 'completed' && !myOutfit && (
                      <button
                        type="button"
                        onClick={() => setFitPicker({ date: d, targetUserId: currentUserId })}
                        className="h-8 px-3 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/10 text-[11px] font-medium text-zinc-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Layers className="w-3 h-3" />
                        <span>My Fit</span>
                      </button>
                    )}
                    {d.status !== 'completed' && !partnerOutfit && partnerId && !pendingPartnerStyleReq && (
                      <button
                        type="button"
                        onClick={() => setFitPicker({ date: d, targetUserId: partnerId })}
                        className="h-8 px-3 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/10 text-[11px] font-medium text-zinc-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Shirt className="w-3 h-3" />
                        <span>Style {partnerName || 'Partner'}</span>
                      </button>
                    )}
                  </div>

                  {!hiddenForMe && (
                    <button
                      type="button"
                      disabled={busyId === d.id}
                      onClick={() => void handleToMemory(d)}
                      className="h-8 px-3.5 rounded-full bg-accent-500/20 hover:bg-accent-500/30 border border-accent-400/40 text-[11px] font-semibold text-accent-200 flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      {d.linkedMemoryId && <Check className="w-3.5 h-3.5" />}
                      <span>{d.linkedMemoryId ? 'Open Memory' : 'Save as Memory'}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Ask Partner to Pick Your Fit Modal */}
      <Sheet
        open={Boolean(fitAskTarget)}
        onClose={() => setFitAskTarget(null)}
        title={`Ask ${partnerName || 'Partner'} for a Fit`}
        description={fitAskTarget ? `For ${fitAskTarget.title}` : undefined}
      >
        <form onSubmit={handleSendFitRequest} className="space-y-4 pb-2">
          <Field label="Dress vibe or hint" optional>
            {(props) => (
              <TextArea
                {...props}
                rows={2}
                value={fitAskNote}
                onChange={(e) => setFitAskNote(e.target.value)}
                placeholder="Cozy evening outdoors, pastel or black look..."
                maxLength={240}
              />
            )}
          </Field>
          <Button type="submit" block loading={sendingFitReq}>
            Send Fit Request
          </Button>
        </form>
      </Sheet>

      {/* Link Existing or Open Studio Fit Picker */}
      <DateFitPickerSheet
        open={Boolean(fitPicker)}
        upcomingDate={fitPicker?.date ?? null}
        targetUserId={fitPicker?.targetUserId ?? currentUserId}
        targetName={
          fitPicker?.targetUserId === partnerId ? partnerName || 'Partner' : 'Yourself'
        }
        isForPartner={Boolean(fitPicker && fitPicker.targetUserId === partnerId)}
        outfits={outfits}
        items={wardrobeItems}
        onClose={() => setFitPicker(null)}
        onBundleChange={onBundleChange}
        onCreateNewInStudio={onOpenFitsForDate}
      />

      {/* Plan / Edit Date Sheet */}
      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={editingItem ? 'Edit Planned Date' : 'Plan a Date'}
        description="Schedule details, prep tasks & optional reminders"
      >
        <form onSubmit={handleSave} className="space-y-4 pb-2">
          <Field label="Title">
            {(props) => (
              <TextInput
                {...props}
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Dinner on Sindhu Bhavan Road, Pottery workshop..."
                maxLength={120}
              />
            )}
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <DuoDatePicker
              label="Date"
              value={plannedDate}
              onChange={(val) => setPlannedDate(val || todayDate)}
              clearable={false}
            />
            <Field label="Time" optional>
              {(props) => (
                <TextInput
                  {...props}
                  type="time"
                  value={plannedTime}
                  onChange={(e) => setPlannedTime(e.target.value)}
                />
              )}
            </Field>
          </div>

          <Field label="Venue / Destination" optional>
            {(props) => (
              <TextInput
                {...props}
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
                placeholder="Sindhu Bhavan Road, Manek Chowk, Riverfront..."
                maxLength={160}
              />
            )}
          </Field>

          <Field label="Notes" optional>
            {(props) => (
              <TextArea
                {...props}
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Reservation details, dress vibe, things to bring..."
                maxLength={2000}
              />
            )}
          </Field>

          {/* Prep Checklist Builder */}
          <div className="space-y-2 rounded-2xl bg-black/55 border border-white/[0.08] p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-200">Prep Checklist (optional)</span>
              {checklist.length > 0 && (
                <span className="text-[10px] font-mono text-zinc-500">{checklist.length}/25</span>
              )}
            </div>

            {checklist.map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-2 text-xs text-zinc-200">
                <span className="truncate">{item.text}</span>
                <button
                  type="button"
                  onClick={() => setChecklist((prev) => prev.filter((x) => x.id !== item.id))}
                  aria-label="Remove task"
                  className="p-1 text-zinc-500 hover:text-rose-300 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newFormTask}
                onChange={(e) => setNewFormTask(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addChecklistItemToForm(newFormTask);
                  }
                }}
                placeholder="Add prep task (e.g. Book table)..."
                maxLength={120}
                className="flex-1 h-9 rounded-xl bg-black border border-white/10 px-3 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/25"
              />
              <button
                type="button"
                onClick={() => addChecklistItemToForm(newFormTask)}
                className="h-9 px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white cursor-pointer"
              >
                Add
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {PREP_SUGGESTIONS.filter((s) => !checklist.some((c) => c.text.toLowerCase() === s.toLowerCase())).map(
                (label) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => addChecklistItemToForm(label)}
                    className="px-2.5 py-0.5 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-[10px] text-zinc-400 hover:text-white cursor-pointer"
                  >
                    + {label}
                  </button>
                )
              )}
            </div>
          </div>

          <CustomFieldsEditor
            fields={customFields}
            onChange={setCustomFields}
            suggestions={['Dress code', 'Budget', 'Booking', 'Bring']}
          />

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-zinc-400">Status</span>
            <div className="grid grid-cols-3 gap-2">
              {(['planned', 'confirmed', 'completed'] as UpcomingDateStatus[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatus(st)}
                  className={`h-10 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                    status === st
                      ? 'bg-white text-zinc-950 border-white'
                      : 'bg-white/[0.04] text-zinc-300 border-white/10'
                  }`}
                >
                  {STATUS_BADGE[st].label}
                </button>
              ))}
            </div>
          </div>

          {/* Surprise & Reminders Switches */}
          <div className="rounded-2xl bg-black/55 border border-white/[0.08] p-3 space-y-2.5">
            <label className="flex items-start justify-between gap-3 text-xs text-zinc-200 cursor-pointer">
              <div>
                <span className="block font-medium text-white">Surprise Mode</span>
                <span className="text-[11px] text-zinc-500">
                  Hides title, venue, notes &amp; checklist from {partnerName || 'your partner'} until the date
                </span>
              </div>
              <input
                type="checkbox"
                checked={isSurprise}
                onChange={(e) => setIsSurprise(e.target.checked)}
                className="accent-accent-500 w-4 h-4 mt-0.5 shrink-0"
              />
            </label>
            <div className="border-t border-white/[0.06] pt-2 space-y-2">
              <label className="flex items-center justify-between text-xs text-zinc-200 cursor-pointer">
                <span>Remind 1 day before</span>
                <input
                  type="checkbox"
                  checked={remindDayBefore}
                  onChange={(e) => setRemindDayBefore(e.target.checked)}
                  className="accent-accent-500 w-4 h-4"
                />
              </label>
              <label className="flex items-center justify-between text-xs text-zinc-200 cursor-pointer">
                <span>Remind on date day</span>
                <input
                  type="checkbox"
                  checked={remindSameDay}
                  onChange={(e) => setRemindSameDay(e.target.checked)}
                  className="accent-accent-500 w-4 h-4"
                />
              </label>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-2">
            {editingItem && (
              <Button
                type="button"
                variant="ghost"
                className="text-rose-300"
                leading={<Trash2 className="w-4 h-4" />}
                onClick={() => void handleDelete(editingItem.id)}
                disabled={saving}
              >
                Delete
              </Button>
            )}
            <Button type="submit" block loading={saving}>
              {editingItem ? 'Save Changes' : 'Add Planned Date'}
            </Button>
          </div>
        </form>
      </Sheet>
    </div>
  );
};
