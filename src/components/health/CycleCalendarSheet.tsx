import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Pencil, Trash2 } from 'lucide-react';
import {
  classifyCycleCalendarDay,
  validatePeriodRange,
  type CyclePeriodData,
  type CycleSummary,
} from '../../../shared/cycle';
import { Button, InlineError, Sheet } from '../ui';
import { DuoDatePicker } from '../ui/DuoDatePicker';

interface CycleCalendarSheetProps {
  open: boolean;
  onClose: () => void;
  readOnly?: boolean;
  selectedDate: string;
  todayDate: string;
  onSelectDate: (date: string) => void;
  periods: CyclePeriodData[];
  summary: CycleSummary;
  onStartPeriod: (startDate: string) => Promise<unknown>;
  onEndPeriod: (id: string, endDate: string) => Promise<unknown>;
  onUpdatePeriod: (id: string, input: { startDate?: string; endDate?: string | null }) => Promise<unknown>;
  onDeletePeriod: (id: string) => Promise<unknown>;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

function parseMonth(dateStr: string): { year: number; month: number } {
  const [y, m] = dateStr.split('-').map(Number);
  return {
    year: Number.isFinite(y) ? y : new Date().getFullYear(),
    month: Number.isFinite(m) && m >= 1 && m <= 12 ? m - 1 : new Date().getMonth(),
  };
}

function formatShort(dateStr: string | null): string {
  if (!dateStr) return 'Ongoing';
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const CycleCalendarSheet: React.FC<CycleCalendarSheetProps> = ({
  open,
  onClose,
  readOnly = false,
  selectedDate,
  todayDate,
  onSelectDate,
  periods,
  summary,
  onStartPeriod,
  onEndPeriod,
  onUpdatePeriod,
  onDeletePeriod,
}) => {
  const [view, setView] = useState(() => parseMonth(selectedDate || todayDate));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setView(parseMonth(selectedDate || todayDate));
    setEditingId(null);
    setEditError(null);
    setConfirmDeleteId(null);
  }, [open, selectedDate, todayDate]);

  const { monthLabel, cells } = useMemo(() => {
    const first = new Date(view.year, view.month, 1);
    const label = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const firstWeekday = first.getDay();
    const totalDays = new Date(view.year, view.month + 1, 0).getDate();
    const items: (null | { day: number; dateStr: string; kind: ReturnType<typeof classifyCycleCalendarDay> })[] = [];
    for (let i = 0; i < firstWeekday; i++) items.push(null);
    for (let day = 1; day <= totalDays; day++) {
      const mm = String(view.month + 1).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      const dateStr = `${view.year}-${mm}-${dd}`;
      items.push({
        day,
        dateStr,
        kind: classifyCycleCalendarDay(dateStr, periods, summary),
      });
    }
    return { monthLabel: label, cells: items };
  }, [view.year, view.month, periods, summary]);

  const stepMonth = (delta: number) => {
    setView((prev) => {
      const d = new Date(prev.year, prev.month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  };

  const selectedDayPeriod = useMemo(
    () =>
      periods.find((p) => {
        if (p.endDate) return selectedDate >= p.startDate && selectedDate <= p.endDate;
        return summary.activePeriod?.id === p.id && selectedDate >= p.startDate;
      }) ?? null,
    [periods, selectedDate, summary.activePeriod]
  );

  const canEndActiveOnSelected = Boolean(
    summary.activePeriod && selectedDate >= summary.activePeriod.startDate && !summary.activePeriod.endDate
  );

  const saveEdit = async (periodId: string) => {
    const cleanEnd = editEnd.trim() ? editEnd.trim() : null;
    const problem = validatePeriodRange(editStart.trim(), cleanEnd, periods, periodId);
    if (problem) {
      setEditError(problem);
      return;
    }
    setBusyId(periodId);
    setEditError(null);
    try {
      await onUpdatePeriod(periodId, { startDate: editStart.trim(), endDate: cleanEnd });
      setEditingId(null);
    } finally {
      setBusyId(null);
    }
  };

  const removePeriod = async (periodId: string) => {
    setBusyId(periodId);
    try {
      await onDeletePeriod(periodId);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="lg"
      eyebrow="Cycle Calendar"
      title="Cycle & History"
      description={readOnly ? 'Logged cycles and estimated dates.' : 'Tap any day to inspect or update logged periods.'}
    >
      {/* Calendar Card matching DuoDatePicker style */}
      <div className="rounded-3xl bg-black border border-white/[0.08] p-3.5 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.08]">
          <span className="text-sm font-bold font-display text-white">{monthLabel}</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setView(parseMonth(todayDate))}
              className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-medium text-zinc-300 hover:text-white transition-colors"
            >
              Current
            </button>
            <button
              type="button"
              onClick={() => stepMonth(-1)}
              aria-label="Previous month"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => stepMonth(1)}
              aria-label="Next month"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center">
          {WEEKDAYS.map((d) => (
            <div key={d} className="text-[11px] font-medium text-zinc-500 py-0.5">
              {d}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {cells.map((cell, idx) => {
            if (!cell) return <div key={`empty-${idx}`} className="h-9" />;
            const isSelected = cell.dateStr === selectedDate;
            const isToday = cell.dateStr === todayDate;
            let tone = 'bg-transparent border-transparent text-zinc-200 hover:bg-white/10';
            if (cell.kind === 'logged_period') {
              tone = 'bg-[#f4a0c1]/25 border-[#f4a0c1]/60 text-white font-semibold';
            } else if (cell.kind === 'predicted_period') {
              tone = 'bg-[#f4a0c1]/[0.06] border-dashed border-[#f4a0c1]/55 text-[#f4a0c1]';
            } else if (cell.kind === 'ovulation') {
              tone = 'bg-purple-300/20 border-purple-300/60 text-purple-200 font-semibold';
            } else if (cell.kind === 'fertile') {
              tone = 'bg-purple-300/[0.08] border-purple-300/25 text-purple-200/80';
            }

            return (
              <button
                key={cell.dateStr}
                type="button"
                onClick={() => onSelectDate(cell.dateStr)}
                className={`relative h-9 rounded-xl border text-xs font-mono tabular-nums flex items-center justify-center transition-colors ${tone} ${
                  isSelected ? 'ring-2 ring-white text-white font-bold' : isToday ? 'ring-1 ring-white/30' : ''
                }`}
              >
                <span>{cell.day}</span>
                {cell.kind === 'ovulation' && (
                  <span className="absolute bottom-1 h-1 w-1 rounded-full bg-purple-300" aria-hidden />
                )}
              </button>
            );
          })}
        </div>

        {/* Clean 4-item legend */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2.5 border-t border-white/[0.08] text-[11px] text-zinc-400">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#f4a0c1]/35 border border-[#f4a0c1]/70" />
            Period
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-[#f4a0c1]/70" />
            Predicted
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-purple-300/20 border border-purple-300/60" />
            Ovulation
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-purple-300/10 border border-purple-300/30" />
            Fertile
          </span>
        </div>
      </div>

      {/* Selected day quick trigger */}
      {!readOnly && (
        <div className="rounded-2xl bg-black/70 border border-white/[0.08] p-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-zinc-400">
            Selected: <span className="font-mono text-white font-medium">{formatShort(selectedDate)}</span>
          </span>
          <div>
            {canEndActiveOnSelected && summary.activePeriod ? (
              <Button
                size="sm"
                variant="secondary"
                loading={busyId === summary.activePeriod.id}
                onClick={async () => {
                  if (!summary.activePeriod) return;
                  setBusyId(summary.activePeriod.id);
                  try {
                    await onEndPeriod(summary.activePeriod.id, selectedDate);
                  } finally {
                    setBusyId(null);
                  }
                }}
              >
                End Period ({formatShort(selectedDate)})
              </Button>
            ) : !selectedDayPeriod ? (
              <Button
                size="sm"
                variant="secondary"
                loading={busyId === 'start-new'}
                onClick={async () => {
                  setBusyId('start-new');
                  try {
                    await onStartPeriod(selectedDate);
                  } finally {
                    setBusyId(null);
                  }
                }}
              >
                Start Period ({formatShort(selectedDate)})
              </Button>
            ) : (
              <span className="text-[11px] font-medium text-[#f4a0c1]">Logged Period Day</span>
            )}
          </div>
        </div>
      )}

      {/* Cycle history */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            History
          </h3>
          {summary.averages.cycleSampleCount >= 2 && (
            <span className="text-[11px] font-mono text-zinc-500">
              {summary.averages.effectiveCycleLength}d cycle · {summary.averages.effectivePeriodLength}d period
            </span>
          )}
        </div>

        {summary.cycleHistory.length === 0 ? (
          <p className="rounded-2xl border border-white/[0.06] bg-black/60 p-4 text-xs text-zinc-500 text-center">
            No logged cycles yet.
          </p>
        ) : (
          <div className="space-y-2">
            {summary.cycleHistory.slice(0, 12).map((entry) => {
              const isEditing = editingId === entry.id;
              const isConfirmDelete = confirmDeleteId === entry.id;
              return (
                <div
                  key={entry.id}
                  className="rounded-2xl border border-white/[0.08] bg-black/70 p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white">
                        {formatShort(entry.startDate)} – {formatShort(entry.endDate)}
                      </p>
                      <p className="text-[11px] font-mono text-zinc-400">
                        {entry.periodDays !== null ? `${entry.periodDays}d flow` : 'Ongoing'}
                        {entry.cycleLengthDays !== null ? ` · ${entry.cycleLengthDays}-day cycle` : ''}
                      </p>
                    </div>
                    {!readOnly && !isEditing && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(entry.id);
                            setEditStart(entry.startDate);
                            setEditEnd(entry.endDate ?? '');
                            setEditError(null);
                            setConfirmDeleteId(null);
                          }}
                          aria-label="Edit period dates"
                          className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {isConfirmDelete ? (
                          <button
                            type="button"
                            disabled={busyId === entry.id}
                            onClick={() => void removePeriod(entry.id)}
                            className="min-h-[44px] px-3 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-500 disabled:opacity-50"
                          >
                            {busyId === entry.id ? 'Deleting…' : 'Confirm'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(entry.id)}
                            aria-label="Delete period"
                            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {!readOnly && isEditing && (
                    <div className="space-y-2.5 border-t border-white/[0.06] pt-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <DuoDatePicker
                          label="Start date"
                          value={editStart}
                          onChange={(val) => setEditStart(val)}
                        />
                        <DuoDatePicker
                          label="End date"
                          placeholder="Ongoing"
                          clearable
                          value={editEnd}
                          onChange={(val) => setEditEnd(val)}
                        />
                      </div>
                      <InlineError message={editError} />
                      <div className="flex items-center justify-end gap-2">
                        <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                          Cancel
                        </Button>
                        <Button size="sm" loading={busyId === entry.id} onClick={() => void saveEdit(entry.id)}>
                          Save Dates
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Sheet>
  );
};
