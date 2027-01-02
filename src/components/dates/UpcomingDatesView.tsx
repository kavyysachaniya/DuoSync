// Compact Upcoming Date tiles on grid + FullScreenDateModal for full Prep Checklist,
// Fits integration, Surprise Mystery Mode, Google Maps, .ics export, Chat, and Memory conversion.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  CalendarPlus,
  Check,
  ChevronRight,
  EyeOff,
  Layers,
  MapPin,
  MessageCircle,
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
  formatYmdCalendarParts,
  googleMapsSearchUrl,
  isExpiredCompletedUpcoming,
} from '../../../shared/dates';
import type {
  DateChecklistItem,
  DateChecklistNotifyScope,
  DateChecklistReminderDoc,
  DateCustomField,
  DatesBundle,
  OutfitDoc,
  UpcomingDateDoc,
  UpcomingDateStatus,
  WardrobeItemDoc,
} from '../../types';
import { AnimatedCheck, AnimatedCheckbox, Button, Field, FoldSend, type FoldSendHandle, HoldToConfirmButton, IconMorph, Sheet, TextArea, TextInput, useToast } from '../ui';
import { DuoDatePicker } from '../ui/DuoDatePicker';
import { DuoTimeField } from '../ui/DuoTimeField';
import { CustomFieldsEditor } from './CustomFieldsEditor';
import { DateFitCard, resolveDateFitPieces } from './DateFitCard';
import { DateFitPickerSheet, type DateFitBuilderConfig } from './DateFitPickerSheet';
import { FullScreenDateModal } from './FullScreenDateModal';
import { ClothingViewSheet } from '../wardrobe/ClothingViewSheet';

interface UpcomingDatesViewProps {
  upcoming: UpcomingDateDoc[];
  currentUserId: string;
  partnerId: string | null;
  partnerName: string | null;
  todayDate: string;
  outfits: OutfitDoc[];
  wardrobeItems: WardrobeItemDoc[];
  fitBuilder?: DateFitBuilderConfig;
  searchQuery: string;
  statusFilter: 'all' | UpcomingDateStatus;
  openCreateToken?: number;
  onConsumedCreateToken?: () => void;
  openDateIdToken?: { id: string; checkItemId?: string | null; token: number } | null;
  onConsumedOpenToken?: () => void;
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
  fitBuilder,
  searchQuery,
  statusFilter,
  openCreateToken = 0,
  onConsumedCreateToken,
  openDateIdToken = null,
  onConsumedOpenToken,
  onBundleChange,
  onOpenMemoryById,
  onOpenChatThread,
  onOpenFitsForDate,
}) => {
  const toast = useToast();
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fitAskFoldRef = useRef<FoldSendHandle>(null);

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
  const [optimisticPatch, setOptimisticPatch] = useState<Record<string, Partial<UpcomingDateDoc>>>({});
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const hasCompletedItem = useMemo(() => upcoming.some((d) => d.status === 'completed'), [upcoming]);

  useEffect(() => {
    setNowMs(Date.now());
    if (!hasCompletedItem) return;
    const tick = () => setNowMs(Date.now());
    const id = window.setInterval(tick, 60_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [hasCompletedItem]);

  const [inlineTask, setInlineTask] = useState('');
  const [fitAskTarget, setFitAskTarget] = useState<UpcomingDateDoc | null>(null);
  const [fitAskNote, setFitAskNote] = useState('');
  const [sendingFitReq, setSendingFitReq] = useState(false);
  const [fitPicker, setFitPicker] = useState<{ date: UpcomingDateDoc; targetUserId: string } | null>(null);
  const [viewedPiece, setViewedPiece] = useState<{ item: WardrobeItemDoc; ownerName: string } | null>(null);
  const [highlightedCheckId, setHighlightedCheckId] = useState<string | null>(null);
  const [checkRemTarget, setCheckRemTarget] = useState<{ date: UpcomingDateDoc; item: DateChecklistItem } | null>(null);
  const [checkRemDate, setCheckRemDate] = useState(todayDate);
  const [checkRemTime, setCheckRemTime] = useState('18:00');
  const [checkRemScope, setCheckRemScope] = useState<DateChecklistNotifyScope>('self');
  const [savingCheckRem, setSavingCheckRem] = useState(false);

  const formatIstShort = (isoStr: string) => {
    try {
      const dt = new Date(isoStr);
      return new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(dt);
    } catch {
      return '';
    }
  };

  const toIstParts = (isoStr: string): { date: string; time: string } => {
    try {
      const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', {
          timeZone: 'Asia/Kolkata',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        })
          .formatToParts(new Date(isoStr))
          .map((p) => [p.type, p.value])
      );
      return {
        date: `${parts.year}-${parts.month}-${parts.day}`,
        time: `${parts.hour}:${parts.minute}`,
      };
    } catch {
      return { date: todayDate, time: '18:00' };
    }
  };

  const openChecklistReminderPicker = (d: UpcomingDateDoc, item: DateChecklistItem) => {
    const existing = d.checklistReminders?.[item.id];
    if (existing) {
      const p = toIstParts(existing.remindAt);
      setCheckRemDate(p.date);
      setCheckRemTime(p.time);
      setCheckRemScope(existing.notifyScope ?? 'self');
    } else {
      setCheckRemDate(d.plannedDate || todayDate);
      setCheckRemTime('18:00');
      setCheckRemScope('self');
    }
    setCheckRemTarget({ date: d, item });
  };

  const handleSaveChecklistReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkRemTarget) return;
    if (!checkRemDate || !/^\d{2}:\d{2}$/.test(checkRemTime)) {
      toast('Choose a valid date and time in IST.', 'error');
      return;
    }
    const isoIst = `${checkRemDate}T${checkRemTime}:00+05:30`;
    setSavingCheckRem(true);
    try {
      const next = await api.dates.setChecklistItemReminder(checkRemTarget.date.id, checkRemTarget.item.id, {
        remindAt: isoIst,
        timezone: 'Asia/Kolkata',
        notifyScope: checkRemScope,
      });
      onBundleChange(next);
      setCheckRemTarget(null);
      toast(
        checkRemScope === 'both'
          ? 'Reminder set for both of you (IST)'
          : 'Reminder set for you (IST)'
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save reminder.', 'error');
    } finally {
      setSavingCheckRem(false);
    }
  };

  const handleDeleteChecklistReminder = async () => {
    if (!checkRemTarget) return;
    setSavingCheckRem(true);
    try {
      const next = await api.dates.deleteChecklistItemReminder(checkRemTarget.date.id, checkRemTarget.item.id);
      onBundleChange(next);
      setCheckRemTarget(null);
      toast('Checklist reminder removed');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not remove reminder.', 'error');
    } finally {
      setSavingCheckRem(false);
    }
  };

  const outfitsById = useMemo(
    () => new Map(outfits.map((o) => [o.id, { itemIds: o.itemIds, coverUrl: o.coverUrl }])),
    [outfits]
  );
  const itemsById = useMemo(() => new Map(wardrobeItems.map((i) => [i.id, i])), [wardrobeItems]);

  const selectedDate: UpcomingDateDoc | null = useMemo(() => {
    if (!selectedId) return null;
    const base = upcoming.find((u) => u.id === selectedId) ?? null;
    if (!base) return null;
    const patch = optimisticPatch[base.id];
    return patch ? { ...base, ...patch } : base;
  }, [upcoming, selectedId, optimisticPatch]);

  const visibleUpcoming = useMemo(
    () => upcoming.filter((d) => !isExpiredCompletedUpcoming(d, nowMs)),
    [upcoming, nowMs]
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleUpcoming.filter((d) => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.venue.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        d.customFields.some(
          (f) => f.label.toLowerCase().includes(q) || f.value.toLowerCase().includes(q)
        )
      );
    });
  }, [visibleUpcoming, searchQuery, statusFilter]);

  const populateForm = (d: UpcomingDateDoc | null) => {
    setTitle(d?.title || '');
    setPlannedDate(d?.plannedDate || todayDate);
    setPlannedTime(d?.plannedTime || '');
    setVenue(d?.venue || '');
    setDescription(d?.description || '');
    setStatus(d?.status || 'planned');
    setRemindDayBefore(d ? d.remindDayBefore : true);
    setRemindSameDay(d ? Boolean(d.remindSameDay) : true);
    setIsSurprise(d ? Boolean(d.isSurprise) : false);
    setChecklist(d?.checklist ?? []);
    setNewFormTask('');
    setCustomFields(d?.customFields ?? []);
  };

  const openCreate = () => {
    setSelectedId(null);
    setEditing(true);
    setConfirmDelete(false);
    populateForm(null);
    setModalOpen(true);
  };

  const openDetail = (d: UpcomingDateDoc) => {
    setSelectedId(d.id);
    setEditing(false);
    setConfirmDelete(false);
    setInlineTask('');
    populateForm(d);
    setModalOpen(true);
  };

  useEffect(() => {
    if (openCreateToken > 0) {
      openCreate();
      onConsumedCreateToken?.();
    }
  }, [openCreateToken]);

  const lastOpenTokenRef = useRef<number>(0);

  useEffect(() => {
    if (openDateIdToken?.id && openDateIdToken.token !== lastOpenTokenRef.current) {
      const target = upcoming.find((u) => u.id === openDateIdToken.id);
      if (target) {
        lastOpenTokenRef.current = openDateIdToken.token;
        openDetail(target);
        onConsumedOpenToken?.();
        if (openDateIdToken.checkItemId) {
          const cid = openDateIdToken.checkItemId;
          setHighlightedCheckId(cid);
          window.setTimeout(() => {
            document.getElementById(`date-chk-${cid}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }, 320);
          window.setTimeout(() => setHighlightedCheckId((cur) => (cur === cid ? null : cur)), 3600);
        }
      }
    }
  }, [openDateIdToken?.token, openDateIdToken?.id, openDateIdToken?.checkItemId, upcoming]);

  useEffect(() => {
    if (selectedDate && !editing) populateForm(selectedDate);
  }, [selectedDate, editing]);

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
      if (selectedDate) {
        const next = await api.dates.updateUpcoming(selectedDate.id, payload);
        onBundleChange(next);
        toast('Date updated');
        setEditing(false);
      } else {
        const next = await api.dates.createUpcoming(payload);
        onBundleChange(next);
        toast('Date added');
        setModalOpen(false);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save planned date.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const optSeqRef = useRef<Record<string, Partial<Record<'status' | 'checklist' | 'remindDayBefore' | 'remindSameDay', number>>>>({});

  const applyOptimistic = (
    id: string,
    field: 'status' | 'checklist' | 'remindDayBefore' | 'remindSameDay',
    patch: Partial<UpcomingDateDoc>
  ): number => {
    const prevMap = optSeqRef.current[id] ?? {};
    const seq = (prevMap[field] ?? 0) + 1;
    optSeqRef.current[id] = { ...prevMap, [field]: seq };
    setOptimisticPatch((cur) => ({ ...cur, [id]: { ...cur[id], ...patch } }));
    return seq;
  };

  const clearOptimisticField = (
    id: string,
    field: 'status' | 'checklist' | 'remindDayBefore' | 'remindSameDay',
    seq: number
  ) => {
    if (optSeqRef.current[id]?.[field] !== seq) return;
    setOptimisticPatch((cur) => {
      const existing = cur[id];
      if (!existing || !(field in existing)) return cur;
      const nextEntry = { ...existing };
      delete nextEntry[field];
      const next = { ...cur };
      if (Object.keys(nextEntry).length === 0) delete next[id];
      else next[id] = nextEntry;
      return next;
    });
  };

  const handleStatusChange = async (d: UpcomingDateDoc, nextStatus: UpcomingDateStatus) => {
    const seq = applyOptimistic(d.id, 'status', { status: nextStatus });
    try {
      const next = await api.dates.updateUpcoming(d.id, { status: nextStatus });
      onBundleChange(next);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update status.', 'error');
    } finally {
      clearOptimisticField(d.id, 'status', seq);
    }
  };

  const handleToggleChecklistItem = async (d: UpcomingDateDoc, itemId: string) => {
    const nextList = d.checklist.map((item) =>
      item.id === itemId ? { ...item, done: !item.done } : item
    );
    const seq = applyOptimistic(d.id, 'checklist', { checklist: nextList });
    try {
      const next = await api.dates.updateUpcoming(d.id, { checklist: nextList });
      onBundleChange(next);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update checklist.', 'error');
    } finally {
      clearOptimisticField(d.id, 'checklist', seq);
    }
  };

  const handleAddInlineChecklistItem = async (d: UpcomingDateDoc) => {
    const text = inlineTask.trim();
    if (!text) return;
    const nextList = [
      ...d.checklist,
      { id: `chk-${Date.now().toString(36)}-${d.checklist.length}`, text: text.slice(0, 120), done: false },
    ].slice(0, 25);
    setInlineTask('');
    const seq = applyOptimistic(d.id, 'checklist', { checklist: nextList });
    try {
      const next = await api.dates.updateUpcoming(d.id, { checklist: nextList });
      onBundleChange(next);
    } catch (err) {
      setInlineTask(text);
      toast(err instanceof Error ? err.message : 'Could not add checklist item.', 'error');
    } finally {
      clearOptimisticField(d.id, 'checklist', seq);
    }
  };

  const handleToggleReminders = async (d: UpcomingDateDoc) => {
    const enable = !d.remindDayBefore;
    const seq = applyOptimistic(d.id, 'remindDayBefore', { remindDayBefore: enable });
    toast(enable ? 'Reminders on (2d & 1d at 9:30 PM IST)' : 'Reminders muted');
    try {
      const next = await api.dates.updateUpcoming(d.id, {
        remindDayBefore: enable,
      });
      onBundleChange(next);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update reminders.', 'error');
    } finally {
      clearOptimisticField(d.id, 'remindDayBefore', seq);
    }
  };

  const handleToggleSameDay = async (d: UpcomingDateDoc) => {
    const enable = !d.remindSameDay;
    const seq = applyOptimistic(d.id, 'remindSameDay', { remindSameDay: enable });
    toast(enable ? 'Same-day / 2h alert on' : 'Same-day alert muted');
    try {
      const next = await api.dates.updateUpcoming(d.id, {
        remindSameDay: enable,
      });
      onBundleChange(next);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update reminder.', 'error');
    } finally {
      clearOptimisticField(d.id, 'remindSameDay', seq);
    }
  };

  const handleOpenChat = async (d: UpcomingDateDoc) => {
    if (!onOpenChatThread) return;
    setBusyId(d.id);
    try {
      const { threadId } = await api.dates.openEntryChat('upcoming', d.id);
      setModalOpen(false);
      onOpenChatThread(threadId);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not open chat.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const sendFitRequest = async () => {
    if (!fitAskTarget) throw new Error('No upcoming date selected.');
    setSendingFitReq(true);
    try {
      const next = await api.dates.requestDateFit(fitAskTarget.id, fitAskNote.trim());
      onBundleChange(next);
      toast(`Asked ${partnerName || 'your partner'} to pick a fit`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not send fit request.', 'error');
      throw err;
    } finally {
      setSendingFitReq(false);
    }
  };

  const handleSendFitRequest = (e: React.FormEvent) => {
    e.preventDefault();
    fitAskFoldRef.current?.trigger();
  };

  const handleToMemory = async (d: UpcomingDateDoc) => {
    if (d.linkedMemoryId) {
      setModalOpen(false);
      onOpenMemoryById(d.linkedMemoryId);
      return;
    }
    setBusyId(d.id);
    try {
      const res = await api.dates.upcomingToMemory(d.id);
      onBundleChange(res.bundle);
      toast('Saved as Memory — add photos anytime');
      setModalOpen(false);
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
      setModalOpen(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete date.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const active = selectedDate;
  const hiddenForMe = Boolean(active?.surpriseHiddenForViewer);
  const myOutfit = active?.plannedOutfits?.[currentUserId] ?? null;
  const partnerOutfit = active && partnerId ? (active.plannedOutfits?.[partnerId] ?? null) : null;
  const doneCount = active ? active.checklist.filter((c) => c.done).length : 0;
  const pendingPartnerStyleReq =
    active?.fitRequest && active.fitRequest.requestedBy !== currentUserId ? active.fitRequest : null;
  const waitingMyStyleReq =
    active?.fitRequest && active.fitRequest.requestedBy === currentUserId ? active.fitRequest : null;

  return (
    <div className="space-y-4">
      {visibleUpcoming.length === 0 ? (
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
      ) : filtered.length === 0 ? (
        <p className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-8 text-center text-xs text-zinc-500">
          No upcoming dates match your current search or filter.
        </p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {filtered.map((d, idx) => {
            const badge = STATUS_BADGE[d.status];
            const masked = Boolean(d.surpriseHiddenForViewer);
            const fitCount = Object.keys(d.plannedOutfits || {}).length;
            const checkDone = d.checklist.filter((c) => c.done).length;
            const hasFitAsk = d.fitRequest && d.fitRequest.requestedBy !== currentUserId;
            const dp = formatYmdCalendarParts(d.plannedDate);
            const linkedList = Object.values(d.plannedOutfits || {});
            const fullWidthLg = idx === filtered.length - 1 && filtered.length % 2 === 1;
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => openDetail(d)}
                className={`group w-full text-left rounded-[24px] bg-[#0A0A0F] border border-white/[0.08] hover:border-white/25 overflow-hidden transition-all cursor-pointer active:scale-[0.99] grid grid-cols-[100px_1fr] sm:grid-cols-[118px_1fr] min-h-[126px] ${
                  fullWidthLg ? 'lg:col-span-2' : ''
                }`}
              >
                {/* Left Bento Calendar Tile */}
                <div className="relative h-full bg-gradient-to-br from-accent-500/15 via-white/[0.03] to-black border-r border-white/[0.07] p-3 flex flex-col justify-between">
                  <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
                    <span>{dp.weekday}</span>
                    <span>{dp.year}</span>
                  </div>
                  <div className="my-auto">
                    <span className="block text-[10px] font-semibold tracking-widest text-accent-400">
                      {dp.monthShort}
                    </span>
                    <span className="block text-3xl font-bold font-mono leading-none text-white">
                      {dp.day}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-zinc-300 truncate">
                    {d.plannedTime ? formatTime12h(d.plannedTime) : 'Flexible'}
                  </div>
                </div>

                {/* Right Bento Details Cell */}
                <div className="p-3.5 sm:p-4 flex flex-col justify-between gap-2.5 min-w-0">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1 min-w-0">
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold whitespace-nowrap shrink-0 ${badge.cls}`}>
                          {badge.label}
                        </span>
                        {d.isSurprise && (
                          <span className="px-2 py-0.5 rounded-full bg-accent-500/15 border border-accent-400/35 text-[10px] font-semibold text-accent-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                            <EyeOff className="w-2.5 h-2.5" />
                            <span>Surprise</span>
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono text-zinc-400 shrink-0 whitespace-nowrap">
                        {countdownLabel(d.plannedDate, todayDate)}
                      </span>
                    </div>

                    <h4 className="text-[15px] font-bold font-display text-white line-clamp-2 leading-snug">
                      {masked ? 'Mystery Surprise Date' : d.title}
                    </h4>

                    {!masked && d.venue && (
                      <p className="text-xs text-zinc-300 truncate flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-accent-400 shrink-0" />
                        <span className="truncate">{d.venue}</span>
                      </p>
                    )}
                    {!masked && d.description && (
                      <p className="text-xs text-zinc-400 line-clamp-1">{d.description}</p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-[11px] text-zinc-400">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      {hasFitAsk && (
                        <span className="text-accent-300 font-semibold">Fit requested</span>
                      )}
                      {!masked && d.checklist.length > 0 && (
                        <span>
                          {checkDone}/{d.checklist.length} tasks
                        </span>
                      )}
                      {fitCount > 0 && (
                        <span className="inline-flex items-center gap-1.5">
                          <span className="flex -space-x-1.5">
                            {linkedList.slice(0, 2).map((o) => (
                              <span
                                key={o.userId}
                                className="w-4 h-4 rounded-full bg-zinc-900 border border-white/25 overflow-hidden inline-flex items-center justify-center"
                              >
                                {o.coverUrl ? (
                                  <img src={o.coverUrl} alt="" className="w-full h-full object-cover" />
                                ) : (
                                  <Layers className="w-2.5 h-2.5 text-zinc-400" />
                                )}
                              </span>
                            ))}
                          </span>
                          <span>
                            {fitCount} {fitCount === 1 ? 'fit' : 'fits'}
                          </span>
                        </span>
                      )}
                    </div>
                    <ChevronRight className="w-4 h-4 text-zinc-500 group-hover:text-white transition-colors shrink-0" />
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Full-Screen Upcoming Date View & Editor */}
      <FullScreenDateModal
        open={modalOpen}
        onClose={() => {
          if (active && editing) {
            setEditing(false);
          } else {
            setModalOpen(false);
          }
        }}
        dismissible={!saving && !fitPicker && !fitAskTarget && !viewedPiece && !checkRemTarget}
        eyebrow={active ? (editing ? 'EDIT DATE' : 'UPCOMING DATE') : 'PLAN A DATE'}
        title={
          active
            ? editing
              ? 'Edit Planned Date'
              : hiddenForMe
                ? 'Mystery Surprise Date'
                : active.title
            : 'Plan a Date'
        }
        subtitle={
          active && !editing
            ? [formatShortDateLabel(active.plannedDate), active.plannedTime ? formatTime12h(active.plannedTime) : '']
                .filter(Boolean)
                .join(' · ')
            : 'Schedule details, checklist & surprise settings'
        }
        headerAction={
          active && !editing ? (
            <div className="flex items-center gap-1.5">
              {!hiddenForMe && (
                <button
                  type="button"
                  onClick={() => {
                    downloadIcsFile(active);
                    toast('Calendar invite downloaded (.ics)');
                  }}
                  title="Add to phone calendar (.ics)"
                  aria-label="Add to calendar"
                  className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-200 flex items-center justify-center cursor-pointer"
                >
                  <CalendarPlus className="w-4 h-4" />
                </button>
              )}
              {partnerId && onOpenChatThread && (
                <button
                  type="button"
                  disabled={busyId === active.id}
                  onClick={() => void handleOpenChat(active)}
                  title="Chat about this date"
                  aria-label="Chat about this date"
                  className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-200 flex items-center justify-center cursor-pointer"
                >
                  <MessageCircle className="w-4 h-4" />
                </button>
              )}
              {!hiddenForMe && (
                <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
                  Edit
                </Button>
              )}
            </div>
          ) : undefined
        }
      >
        {editing || !active ? (
          <form onSubmit={handleSave} className="space-y-4">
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
                hideRawValue
              />
              <DuoTimeField
                label="Time"
                value={plannedTime}
                onChange={setPlannedTime}
                optional
              />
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
            <div className="space-y-2 rounded-2xl bg-[#0A0A0F] border border-white/[0.08] p-3.5">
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
                {PREP_SUGGESTIONS.filter(
                  (s) => !checklist.some((c) => c.text.toLowerCase() === s.toLowerCase())
                ).map((label) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => addChecklistItemToForm(label)}
                    className="px-2.5 py-0.5 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-[10px] text-zinc-400 hover:text-white cursor-pointer"
                  >
                    + {label}
                  </button>
                ))}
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

            <div className="rounded-2xl bg-[#0A0A0F] border border-white/[0.08] p-3.5 space-y-2.5">
              <label className="flex items-start justify-between gap-3 text-xs text-zinc-200 cursor-pointer min-h-[36px]">
                <div>
                  <span className="block font-medium text-white">Surprise Mode</span>
                  <span className="text-[11px] text-zinc-500">
                    Hides title, venue, notes &amp; checklist from {partnerName || 'your partner'} until the date
                  </span>
                </div>
                <AnimatedCheckbox
                  checked={isSurprise}
                  onChange={setIsSurprise}
                  ariaLabel="Surprise Mode"
                  className="mt-0.5"
                />
              </label>
              <div className="border-t border-white/[0.06] pt-2.5 space-y-2.5">
                <label className="flex items-start justify-between gap-3 text-xs text-zinc-200 cursor-pointer min-h-[36px]">
                  <div>
                    <span className="block font-medium text-white">Automatic reminders</span>
                    <span className="text-[11px] text-zinc-500">
                      Sends 2 days before &amp; 1 day before at 9:30 PM IST
                    </span>
                  </div>
                  <AnimatedCheckbox
                    checked={remindDayBefore}
                    onChange={setRemindDayBefore}
                    ariaLabel="Automatic reminders"
                    className="mt-0.5"
                  />
                </label>
                <label className="flex items-start justify-between gap-3 text-xs text-zinc-200 cursor-pointer min-h-[36px]">
                  <div>
                    <span className="block font-medium text-white">Same-day / 2-hour alert</span>
                    <span className="text-[11px] text-zinc-500">
                      Notifies 2 hours before planned time (or 9:00 AM IST)
                    </span>
                  </div>
                  <AnimatedCheckbox
                    checked={remindSameDay}
                    onChange={setRemindSameDay}
                    ariaLabel="Same-day / 2-hour alert"
                    className="mt-0.5"
                  />
                </label>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2">
              {active && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setEditing(false)}
                  disabled={saving}
                >
                  Cancel
                </Button>
              )}
              <Button type="submit" block loading={saving}>
                {active ? 'Save Changes' : 'Add Planned Date'}
              </Button>
            </div>
          </form>
        ) : (
          <div className="space-y-5">
            {/* Meta Badges + Google Maps Link + Reminders Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`px-3 py-1 rounded-full border text-xs font-semibold ${STATUS_BADGE[active.status].cls}`}>
                  {STATUS_BADGE[active.status].label}
                </span>
                {active.isSurprise && (
                  <span className="px-3 py-1 rounded-full bg-accent-500/15 border border-accent-400/35 text-xs font-semibold text-accent-300 inline-flex items-center gap-1.5">
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>{hiddenForMe ? 'Surprise' : 'Surprise Mode'}</span>
                  </span>
                )}
                <span className="px-3 py-1 rounded-full bg-white/[0.05] border border-white/[0.08] font-mono text-xs text-zinc-300">
                  {countdownLabel(active.plannedDate, todayDate)}
                </span>
              </div>

              {active.status !== 'completed' && !hiddenForMe && (
                <>
                  <button
                    type="button"
                    disabled={busyId === active.id}
                    onClick={() => void handleToggleReminders(active)}
                    className={`h-8 px-3 rounded-full border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                      active.remindDayBefore
                        ? 'bg-accent-500/15 border-accent-400/35 text-accent-300'
                        : 'bg-white/[0.04] border-white/10 text-zinc-400'
                    }`}
                  >
                    {active.remindDayBefore ? (
                      <>
                        <Bell className="w-3.5 h-3.5" />
                        <span>2d &amp; 1d On</span>
                      </>
                    ) : (
                      <>
                        <BellOff className="w-3.5 h-3.5" />
                        <span>2d &amp; 1d Off</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === active.id}
                    onClick={() => void handleToggleSameDay(active)}
                    className={`h-8 px-3 rounded-full border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                      active.remindSameDay
                        ? 'bg-accent-500/15 border-accent-400/35 text-accent-300'
                        : 'bg-white/[0.04] border-white/10 text-zinc-400'
                    }`}
                  >
                    {active.remindSameDay ? (
                      <>
                        <BellRing className="w-3.5 h-3.5" />
                        <span>{active.plannedTime ? '2h Before On' : 'Same-Day On'}</span>
                      </>
                    ) : (
                      <>
                        <BellOff className="w-3.5 h-3.5" />
                        <span>Same-Day Off</span>
                      </>
                    )}
                  </button>
                </>
              )}
            </div>

            {!hiddenForMe && active.venue && (
              <a
                href={googleMapsSearchUrl(active.venue)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-3 rounded-2xl bg-[#0A0A0F] border border-white/[0.08] hover:border-white/20 px-4 py-3 text-sm text-white transition-colors"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <MapPin className="w-4 h-4 text-accent-400 shrink-0" />
                  <span className="truncate font-medium">{active.venue}</span>
                </span>
                <span className="text-[11px] font-semibold text-accent-300 shrink-0">Open Maps</span>
              </a>
            )}

            {hiddenForMe ? (
              <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 text-xs text-zinc-300 leading-relaxed">
                {partnerName || 'Your partner'} planned a surprise for you. Venue, notes, and prep checklist reveal automatically on{' '}
                <span className="text-white font-semibold">{formatShortDateLabel(active.plannedDate)}</span>.
              </div>
            ) : (
              (active.description || active.customFields.length > 0) && (
                <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3">
                  {active.description && (
                    <p className="text-sm text-zinc-200 leading-relaxed whitespace-pre-wrap">{active.description}</p>
                  )}
                  {active.customFields.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-white/[0.06]">
                      {active.customFields.map((cf, idx) => (
                        <div key={idx} className="rounded-xl bg-white/[0.03] px-3 py-2">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">{cf.label}</p>
                          <p className="text-xs text-zinc-200 mt-0.5">{cf.value}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            )}

            {/* Fits Integration Section */}
            <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Date Outfits
                </span>
                {waitingMyStyleReq && (
                  <span className="text-[11px] font-medium text-accent-300">
                    Waiting on {partnerName || 'partner'}
                  </span>
                )}
              </div>

              {pendingPartnerStyleReq && (
                <div className="rounded-2xl bg-accent-500/10 border border-accent-400/35 p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-xs font-semibold text-accent-200">
                      {partnerName || 'Partner'} asked you to pick their fit
                    </p>
                    {pendingPartnerStyleReq.note && (
                      <p className="text-[11px] text-zinc-300 italic">&ldquo;{pendingPartnerStyleReq.note}&rdquo;</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => partnerId && setFitPicker({ date: active, targetUserId: partnerId })}
                    className="h-8 px-3.5 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Shirt className="w-3.5 h-3.5" />
                    <span>Style {partnerName || 'Partner'}</span>
                  </button>
                </div>
              )}

              {(myOutfit || partnerOutfit) && (
                <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                  {myOutfit && (() => {
                    const resolved = resolveDateFitPieces(myOutfit, outfitsById, itemsById);
                    return (
                      <DateFitCard
                        fitName={myOutfit.outfitName}
                        occasion={myOutfit.occasion}
                        coverUrl={resolved.coverUrl}
                        items={resolved.items}
                        ownerLabel="Your Fit"
                        compactPieces
                        onTapFit={() => setFitPicker({ date: active, targetUserId: currentUserId })}
                        onTapPiece={(item) => setViewedPiece({ item, ownerName: 'You' })}
                        footerAction={
                          active.status !== 'completed' ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setFitPicker({ date: active, targetUserId: currentUserId })}
                                className="flex-1 min-w-[68px] h-7 px-2 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-[10px] font-semibold text-white cursor-pointer"
                              >
                                Change
                              </button>
                              <button
                                type="button"
                                disabled={busyId === active.id}
                                onClick={async () => {
                                  setBusyId(active.id);
                                  try {
                                    const next = await api.dates.linkDateOutfit(active.id, null, currentUserId);
                                    onBundleChange(next);
                                    toast('Removed linked fit');
                                  } catch (err) {
                                    toast(err instanceof Error ? err.message : 'Could not remove fit.', 'error');
                                  } finally {
                                    setBusyId(null);
                                  }
                                }}
                                className="h-7 px-2.5 rounded-full bg-white/[0.04] hover:bg-white/[0.1] text-[10px] text-zinc-400 hover:text-white cursor-pointer"
                              >
                                Remove
                              </button>
                            </div>
                          ) : undefined
                        }
                      />
                    );
                  })()}
                  {partnerOutfit && partnerId && (() => {
                    const resolved = resolveDateFitPieces(partnerOutfit, outfitsById, itemsById);
                    return (
                      <DateFitCard
                        fitName={partnerOutfit.outfitName}
                        occasion={partnerOutfit.occasion}
                        coverUrl={resolved.coverUrl}
                        items={resolved.items}
                        ownerLabel={`${partnerName || 'Partner'}'s Fit`}
                        compactPieces
                        onTapFit={() => setFitPicker({ date: active, targetUserId: partnerId })}
                        onTapPiece={(item) => setViewedPiece({ item, ownerName: partnerName || 'Partner' })}
                        footerAction={
                          active.status !== 'completed' ? (
                            <button
                              type="button"
                              onClick={() => setFitPicker({ date: active, targetUserId: partnerId })}
                              className="w-full h-7 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-[10px] font-semibold text-white cursor-pointer"
                            >
                              Restyle {partnerName || 'Partner'}
                            </button>
                          ) : undefined
                        }
                      />
                    );
                  })()}
                </div>
              )}

              {active.status !== 'completed' && (
                <div className="flex flex-wrap gap-2">
                  {!myOutfit && partnerId && !waitingMyStyleReq && (
                    <button
                      type="button"
                      onClick={() => {
                        setFitAskTarget(active);
                        setFitAskNote('');
                      }}
                      className="h-9 px-3.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Shirt className="w-3.5 h-3.5 text-accent-400" />
                      <span>Ask {partnerName || 'Partner'} for Fit</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setFitPicker({ date: active, targetUserId: currentUserId })}
                    className="h-9 px-3.5 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>{myOutfit ? 'Change My Fit' : 'Pick My Fit'}</span>
                  </button>
                  {partnerId && (
                    <button
                      type="button"
                      onClick={() => setFitPicker({ date: active, targetUserId: partnerId })}
                      className="h-9 px-3.5 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Shirt className="w-3.5 h-3.5" />
                      <span>{partnerOutfit ? `Restyle ${partnerName || 'Partner'}` : `Style ${partnerName || 'Partner'}`}</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Interactive Prep Checklist */}
            {!hiddenForMe && (active.checklist.length > 0 || active.status !== 'completed') && (
              <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Prep Checklist
                  </span>
                  {active.checklist.length > 0 && (
                    <span className="text-[11px] font-mono text-zinc-400">
                      {doneCount}/{active.checklist.length} done
                    </span>
                  )}
                </div>

                {active.checklist.length > 0 && (
                  <div className="space-y-1.5">
                    {active.checklist.map((item) => {
                      const rem: DateChecklistReminderDoc | undefined = active.checklistReminders?.[item.id];
                      const hasActiveRem = Boolean(rem && !rem.notifiedAt && !rem.cancelledAt);
                      const isHighlighted = highlightedCheckId === item.id;
                      return (
                        <div
                          key={item.id}
                          id={`date-chk-${item.id}`}
                          className={`flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 transition-colors ${
                            isHighlighted ? 'bg-accent-500/15 ring-1 ring-accent-400/50' : ''
                          }`}
                        >
                          <button
                            type="button"
                            disabled={busyId === active.id}
                            onClick={() => void handleToggleChecklistItem(active, item.id)}
                            className="flex-1 min-w-0 flex items-center gap-3 text-left text-sm cursor-pointer group"
                          >
                            <span
                              className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                                item.done
                                  ? 'bg-accent-500 border-accent-400 text-zinc-950'
                                  : 'border-white/25 bg-black group-hover:border-white/50'
                              }`}
                            >
                              {item.done && <AnimatedCheck checked className="w-3.5 h-3.5" strokeWidth={2.6} />}
                            </span>
                            <span
                              className={`truncate ${item.done ? 'text-zinc-500 line-through' : 'text-zinc-100'}`}
                            >
                              {item.text}
                            </span>
                          </button>

                          {!item.done && active.status !== 'completed' && (
                            <button
                              type="button"
                              onClick={() => openChecklistReminderPicker(active, item)}
                              aria-label={hasActiveRem ? `Edit reminder for ${item.text}` : `Set reminder for ${item.text}`}
                              className={`relative shrink-0 h-8 px-2.5 rounded-full text-[10px] font-semibold inline-flex items-center gap-1 border transition-colors cursor-pointer active:scale-95 before:absolute before:-inset-1.5 ${
                                hasActiveRem
                                  ? 'bg-accent-500/15 border-accent-400/40 text-accent-300'
                                  : 'bg-white/[0.04] hover:bg-white/[0.1] border-white/10 text-zinc-400 hover:text-white'
                              }`}
                            >
                              <IconMorph iconKey={hasActiveRem ? 'ring' : 'bell'}>
                                {hasActiveRem ? <BellRing className="w-3 h-3" /> : <Bell className="w-3 h-3" />}
                              </IconMorph>
                              {hasActiveRem ? (
                                <span className="max-w-[96px] truncate">{formatIstShort(rem!.remindAt)}</span>
                              ) : (
                                <span>Remind</span>
                              )}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {active.status !== 'completed' && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleAddInlineChecklistItem(active);
                    }}
                    className="flex items-center gap-2 pt-1"
                  >
                    <input
                      type="text"
                      value={inlineTask}
                      onChange={(e) => setInlineTask(e.target.value)}
                      placeholder="+ Add prep task..."
                      maxLength={120}
                      className="flex-1 h-10 rounded-xl bg-black border border-white/10 px-3 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/25"
                    />
                    {inlineTask.trim() && (
                      <Button type="submit" size="sm" loading={busyId === active.id}>
                        Add
                      </Button>
                    )}
                  </form>
                )}
              </div>
            )}

            {/* Status Switcher & Convert to Memory */}
            {!hiddenForMe && (
              <div className="space-y-3 pt-2 border-t border-white/[0.06]">
                <div className="grid grid-cols-3 gap-2">
                  {(['planned', 'confirmed', 'completed'] as UpcomingDateStatus[]).map((st) => {
                    const isSt = active.status === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        disabled={busyId === active.id}
                        onClick={() => void handleStatusChange(active, st)}
                        className={`h-10 rounded-2xl text-xs font-semibold border transition-colors cursor-pointer ${
                          isSt
                            ? 'bg-white text-zinc-950 border-white'
                            : 'bg-white/[0.04] text-zinc-300 border-white/10 hover:text-white'
                        }`}
                      >
                        {STATUS_BADGE[st].label}
                      </button>
                    );
                  })}
                </div>

                <Button
                  type="button"
                  block
                  loading={busyId === active.id}
                  onClick={() => void handleToMemory(active)}
                >
                  {active.linkedMemoryId ? 'Open Saved Memory' : 'Save as Memory'}
                </Button>

                {confirmDelete ? (
                  <div className="rounded-[22px] bg-rose-500/10 border border-rose-400/30 p-3 space-y-2.5">
                    <p className="text-xs font-semibold text-rose-100">Delete this planned date permanently?</p>
                    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2 items-center">
                      <Button
                        size="sm"
                        variant="secondary"
                        className="!rounded-[9px] !px-4 !text-xs whitespace-nowrap"
                        disabled={saving}
                        onClick={() => setConfirmDelete(false)}
                      >
                        Keep
                      </Button>
                      <HoldToConfirmButton
                        size="sm"
                        radius={9}
                        block
                        tone="danger"
                        className="!px-3 !text-xs"
                        label="Delete Permanently"
                        holdMessage="Hold to Delete Planned Date"
                        holdingLabel="Deleting…"
                        loading={saving}
                        onConfirm={() => handleDelete(active.id)}
                      />
                    </div>
                  </div>
                ) : (
                  <Button
                    block
                    variant="ghost"
                    size="sm"
                    className="text-rose-300"
                    leading={<Trash2 className="w-4 h-4" />}
                    onClick={() => setConfirmDelete(true)}
                  >
                    Delete Planned Date
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </FullScreenDateModal>

      {/* Ask Partner to Pick Your Fit Sheet */}
      <Sheet
        open={Boolean(fitAskTarget)}
        onClose={() => {
          if (!sendingFitReq) setFitAskTarget(null);
        }}
        dismissible={!sendingFitReq}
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
          <FoldSend
            ref={fitAskFoldRef}
            type="submit"
            block
            label="Send Fit Request"
            pendingLabel="Sending"
            successLabel="Sent"
            onSend={sendFitRequest}
            onSuccess={() => {
              window.setTimeout(() => {
                setFitAskTarget(null);
                setFitAskNote('');
              }, 420);
            }}
          />
        </form>
      </Sheet>

      {/* Link Existing or Create Fit In-Place */}
      <DateFitPickerSheet
        open={Boolean(fitPicker)}
        upcomingDate={fitPicker?.date ?? null}
        targetUserId={fitPicker?.targetUserId ?? currentUserId}
        targetName={
          fitPicker?.targetUserId === partnerId ? partnerName || 'Partner' : 'Yourself'
        }
        partnerName={partnerName}
        isForPartner={Boolean(fitPicker && fitPicker.targetUserId === partnerId)}
        outfits={outfits}
        items={wardrobeItems}
        fitBuilder={fitBuilder}
        onClose={() => setFitPicker(null)}
        onBundleChange={onBundleChange}
        onCreateNewInStudio={(d, forPartner) => {
          setModalOpen(false);
          onOpenFitsForDate?.(d, forPartner);
        }}
      />

      <ClothingViewSheet
        item={viewedPiece?.item ?? null}
        ownerName={viewedPiece?.ownerName ?? ''}
        onClose={() => setViewedPiece(null)}
      />

      {/* Individual Checklist Item Reminder Sheet (IST + Just me / Both of us) */}
      <Sheet
        open={Boolean(checkRemTarget)}
        onClose={() => setCheckRemTarget(null)}
        title="Checklist Reminder"
      >
        {checkRemTarget && (
          <form onSubmit={handleSaveChecklistReminder} className="space-y-4">
            <p className="text-xs text-zinc-400 -mt-1 truncate">
              {checkRemTarget.item.text} · {checkRemTarget.date.title}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <DuoDatePicker
                label="Date (IST)"
                value={checkRemDate}
                onChange={(val) => setCheckRemDate(val || checkRemTarget.date.plannedDate)}
                clearable={false}
                hideRawValue
              />
              <DuoTimeField
                label="Time (IST)"
                value={checkRemTime}
                onChange={setCheckRemTime}
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-zinc-400">Notify who?</span>
              <div className="grid grid-cols-2 gap-2">
                {([
                  { id: 'self' as const, label: 'Just me' },
                  { id: 'both' as const, label: 'Both of us' },
                ]).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setCheckRemScope(opt.id)}
                    className={`h-10 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                      checkRemScope === opt.id
                        ? 'bg-accent-500/20 border-accent-400/50 text-accent-200'
                        : 'bg-white/[0.04] border-white/10 text-zinc-300 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {checkRemScope === 'both' && checkRemTarget.date.isSurprise && (
                <p className="text-[11px] text-zinc-500">
                  Surprise Mode stays protected: {partnerName || 'your partner'} won&apos;t see the item text or date details.
                </p>
              )}
            </div>

            <div className="flex items-center gap-2 pt-1">
              {checkRemTarget.date.checklistReminders?.[checkRemTarget.item.id] && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={savingCheckRem}
                  onClick={() => void handleDeleteChecklistReminder()}
                  className="text-rose-300"
                >
                  Remove
                </Button>
              )}
              <Button type="submit" block loading={savingCheckRem}>
                Save Reminder
              </Button>
            </div>
          </form>
        )}
      </Sheet>
    </div>
  );
};
