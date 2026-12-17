// Planner for Upcoming & Confirmed Dates, reminder toggles, and 1-tap "Preserve as Memory" conversion.
import React, { useState } from 'react';
import { Bell, BellOff, Calendar, CheckCircle2, Clock, Edit3, MapPin, Plus, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../../services/apiClient';
import { formatShortDateLabel, formatTime12h } from '../../../shared/dates';
import type { DatesBundle, UpcomingDateDoc, UpcomingDateStatus } from '../../types';
import { Button, Field, Sheet, TextArea, TextInput, useToast } from '../ui';
import { DuoDatePicker } from '../ui/DuoDatePicker';

interface UpcomingDatesViewProps {
  upcoming: UpcomingDateDoc[];
  todayDate: string;
  onBundleChange: (bundle: DatesBundle) => void;
  onOpenMemoryById: (memoryId: string) => void;
}

const STATUS_BADGE: Record<UpcomingDateStatus, { label: string; cls: string }> = {
  planned: { label: 'Planned', cls: 'bg-white/[0.07] border-white/15 text-zinc-200' },
  confirmed: { label: 'Confirmed', cls: 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300' },
  completed: { label: 'Completed', cls: 'bg-rose-500/15 border-rose-400/35 text-rose-200' },
};

function countdownLabel(plannedDate: string, todayDate: string): string {
  const ms = Date.parse(`${plannedDate}T12:00:00Z`) - Date.parse(`${todayDate}T12:00:00Z`);
  const days = Math.round(ms / 86_400_000);
  if (days === 0) return 'Today ✨';
  if (days === 1) return 'Tomorrow';
  if (days > 1) return `In ${days}d`;
  if (days === -1) return 'Yesterday';
  return `${Math.abs(days)}d ago`;
}

export const UpcomingDatesView: React.FC<UpcomingDatesViewProps> = ({
  upcoming,
  todayDate,
  onBundleChange,
  onOpenMemoryById,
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
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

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
    setSheetOpen(true);
  };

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
    setSheetOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      toast('Give this date a short title.', 'error');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        plannedDate: plannedDate || todayDate,
        plannedTime: plannedTime.trim() ? plannedTime.trim() : null,
        venue: venue.trim(),
        description: description.trim(),
        status,
        remindDayBefore,
        remindSameDay,
      };
      const next = editingItem
        ? await api.dates.updateUpcoming(editingItem.id, payload)
        : await api.dates.createUpcoming(payload);
      onBundleChange(next);
      toast(editingItem ? 'Date updated' : 'Date added to calendar');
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

  const handleToMemory = async (d: UpcomingDateDoc) => {
    if (d.linkedMemoryId) {
      onOpenMemoryById(d.linkedMemoryId);
      return;
    }
    setBusyId(d.id);
    try {
      const res = await api.dates.upcomingToMemory(d.id);
      onBundleChange(res.bundle);
      toast('Turned into a Memory ✨ — add your photos!');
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
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold font-display text-white">Upcoming Plans</h3>
          <p className="text-[11px] text-zinc-400">Scheduled moments & automatic gentle reminders</p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="h-10 px-4 rounded-2xl bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer active:scale-95"
        >
          <Plus className="w-4 h-4" />
          <span>Plan Date</span>
        </button>
      </div>

      {upcoming.length === 0 ? (
        <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-white/[0.05] border border-white/10 text-zinc-300 flex items-center justify-center mx-auto">
            <Calendar className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h4 className="text-base font-bold text-white">Nothing scheduled yet</h4>
            <p className="text-xs text-zinc-400 max-w-sm mx-auto">
              Plan a weekend outing directly, or invite your partner on an idea from the wishlist.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="h-10 px-5 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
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
            return (
              <div
                key={d.id}
                className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`px-2.5 py-0.5 rounded-full border text-[10px] font-semibold ${badge.cls}`}>
                        {badge.label}
                      </span>
                      <span className="text-[11px] font-mono text-zinc-400">
                        {countdownLabel(d.plannedDate, todayDate)}
                      </span>
                    </div>
                    <h4 className="text-base font-bold font-display text-white">{d.title}</h4>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-rose-300" />
                        {formatShortDateLabel(d.plannedDate)}
                      </span>
                      {d.plannedTime && (
                        <span className="flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-zinc-500" />
                          {formatTime12h(d.plannedTime)}
                        </span>
                      )}
                      {d.venue && (
                        <span className="flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-amber-300" />
                          {d.venue}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {d.status !== 'completed' && (
                      <button
                        type="button"
                        disabled={busyId === d.id}
                        onClick={() => void handleToggleReminders(d)}
                        title={remOn ? 'Reminders enabled' : 'Reminders off'}
                        aria-label={remOn ? 'Disable reminders' : 'Enable reminders'}
                        className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
                          remOn
                            ? 'bg-rose-500/15 border-rose-400/35 text-rose-300'
                            : 'bg-white/[0.04] border-white/10 text-zinc-500 hover:text-zinc-300'
                        }`}
                      >
                        {remOn ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openEdit(d)}
                      aria-label="Edit date"
                      className="w-9 h-9 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-zinc-300 flex items-center justify-center cursor-pointer"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {d.description && (
                  <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-wrap">{d.description}</p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                  <div className="flex items-center gap-1.5">
                    {(['planned', 'confirmed', 'completed'] as UpcomingDateStatus[]).map((st) => (
                      <button
                        key={st}
                        type="button"
                        disabled={busyId === d.id || d.status === st}
                        onClick={() => void handleStatusChange(d, st)}
                        className={`h-8 px-3 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                          d.status === st
                            ? 'bg-white text-zinc-950 border-white'
                            : 'bg-white/[0.03] text-zinc-400 border-white/10 hover:text-white'
                        }`}
                      >
                        {STATUS_BADGE[st].label}
                      </button>
                    ))}
                  </div>

                  {d.status === 'completed' && (
                    <button
                      type="button"
                      disabled={busyId === d.id}
                      onClick={() => void handleToMemory(d)}
                      className="h-8 px-3.5 rounded-full bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-[11px] font-semibold text-rose-200 flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      {d.linkedMemoryId ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Sparkles className="w-3.5 h-3.5" />}
                      <span>{d.linkedMemoryId ? 'Open Memory' : 'Preserve as Memory'}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={editingItem ? 'Edit Planned Date' : 'Plan a Date'}
        description="Keep plans relaxed & easy to adjust"
      >
        <form onSubmit={handleSave} className="space-y-4 pb-2">
          <Field label="What's the plan?">
            {(props) => (
              <TextInput
                {...props}
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Dinner at Pali Hill, Pottery class..."
                maxLength={120}
              />
            )}
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                placeholder="Location or neighborhood"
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

          <div className="rounded-2xl bg-black/55 border border-white/[0.08] p-3 space-y-2">
            <label className="flex items-center justify-between text-xs text-zinc-200 cursor-pointer">
              <span>Remind 1 day before</span>
              <input
                type="checkbox"
                checked={remindDayBefore}
                onChange={(e) => setRemindDayBefore(e.target.checked)}
                className="accent-rose-400 w-4 h-4"
              />
            </label>
            <label className="flex items-center justify-between text-xs text-zinc-200 cursor-pointer">
              <span>Remind on date day</span>
              <input
                type="checkbox"
                checked={remindSameDay}
                onChange={(e) => setRemindSameDay(e.target.checked)}
                className="accent-rose-400 w-4 h-4"
              />
            </label>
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
