// Minimal planner for Upcoming & Confirmed Dates, reminder toggles, custom details, and Memory conversion.
import React, { useEffect, useState } from 'react';
import { Bell, BellOff, Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../../services/apiClient';
import { formatShortDateLabel, formatTime12h } from '../../../shared/dates';
import type { DateCustomField, DatesBundle, UpcomingDateDoc, UpcomingDateStatus } from '../../types';
import { Button, Field, Sheet, TextArea, TextInput, useToast } from '../ui';
import { DuoDatePicker } from '../ui/DuoDatePicker';
import { CustomFieldsEditor } from './CustomFieldsEditor';

interface UpcomingDatesViewProps {
  upcoming: UpcomingDateDoc[];
  todayDate: string;
  openCreateToken?: number;
  onBundleChange: (bundle: DatesBundle) => void;
  onOpenMemoryById: (memoryId: string) => void;
}

const STATUS_BADGE: Record<UpcomingDateStatus, { label: string; cls: string }> = {
  planned: { label: 'Planned', cls: 'bg-white/[0.06] border-white/12 text-zinc-300' },
  confirmed: { label: 'Confirmed', cls: 'bg-accent-500/15 border-accent-400/35 text-accent-300' },
  completed: { label: 'Completed', cls: 'bg-white/[0.1] border-white/20 text-white' },
};

function countdownLabel(plannedDate: string, todayDate: string): string {
  const ms = Date.parse(`${plannedDate}T12:00:00Z`) - Date.parse(`${todayDate}T12:00:00Z`);
  const days = Math.round(ms / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days > 1) return `In ${days}d`;
  if (days === -1) return 'Yesterday';
  return `${Math.abs(days)}d ago`;
}

export const UpcomingDatesView: React.FC<UpcomingDatesViewProps> = ({
  upcoming,
  todayDate,
  openCreateToken = 0,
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
  const [customFields, setCustomFields] = useState<DateCustomField[]>([]);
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
    setCustomFields(d.customFields ?? []);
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
      const cleanCustom = customFields
        .map((f) => ({ label: f.label.trim() || 'Detail', value: f.value.trim() }))
        .filter((f) => f.value.length > 0);
      const payload = {
        title: title.trim(),
        plannedDate: plannedDate || todayDate,
        plannedTime: plannedTime.trim() ? plannedTime.trim() : null,
        venue: venue.trim(),
        description: description.trim(),
        status,
        remindDayBefore,
        remindSameDay,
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
              Schedule a date directly or invite your partner on a saved idea.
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
                      <span className="font-mono text-accent-300">{formatShortDateLabel(d.plannedDate)}</span>
                      {d.plannedTime && <span className="font-mono">{formatTime12h(d.plannedTime)}</span>}
                      {d.venue && <span className="text-zinc-300">{d.venue}</span>}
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
                            ? 'bg-accent-500/15 border-accent-400/35 text-accent-300'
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
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {d.description && (
                  <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-wrap">{d.description}</p>
                )}

                {d.customFields.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {d.customFields.map((cf, i) => (
                      <span
                        key={i}
                        className="px-2.5 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-[10px] text-zinc-300"
                      >
                        {cf.label}: {cf.value}
                      </span>
                    ))}
                  </div>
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

      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={editingItem ? 'Edit Planned Date' : 'Plan a Date'}
        description="Schedule details & optional reminders"
      >
        <form onSubmit={handleSave} className="space-y-4 pb-2">
          <Field label="Title">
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

          <div className="rounded-2xl bg-black/55 border border-white/[0.08] p-3 space-y-2">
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
