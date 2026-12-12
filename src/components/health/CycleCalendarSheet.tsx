import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Pencil, Trash2 } from 'lucide-react';
import {
  classifyCycleCalendarDay,
  validatePeriodRange,
  type CyclePeriodData,
  type CycleSummary,
} from '../../../shared/cycle';
import { Button, InlineError, Sheet } from '../ui';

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

  const canEndActiveOnSelected = Boolean(summary.activePeriod && selectedDate >= summary.activePeriod.startDate && !summary.activePeriod.endDate);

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
      title="Period & Prediction Calendar"
      description={readOnly ? 'View logged cycles and upcoming estimated dates.' : 'Tap any date to inspect, start, or update logged periods.'}
    >
      {/* Month controls */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => stepMonth(-1)}
          aria-label="Previous month"
          className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.04] hover:bg-white/10 border border-white/10 flex items-center justify-center text-zinc-300"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-semibold text-white truncate">{monthLabel}</span>
          <button
            type="button"
            onClick={() => setView(parseMonth(todayDate))}
            className="min-h-[36px] px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/10 text-[11px] font-medium text-zinc-300"
          >
            Current
          </button>
        </div>
        <button
          type="button"
          onClick={() => stepMonth(1)}
          aria-label="Next month"
          className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.04] hover:bg-white/10 border border-white/10 flex items-center justify-center text-zinc-300"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Calendar grid */}
      <div className="rounded-2xl bg-black border border-white/[0.08] p-3">
        <div className="grid grid-cols-7 gap-1 pb-2 text-center text-[10px] font-mono uppercase text-zinc-500">
          {WEEKDAYS.map((d) => (
            <div key={d}>{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {cells.map((cell, idx) => {
            if (!cell) return <div key={`empty-${idx}`} className="h-10" />;
            const isSelected = cell.dateStr === selectedDate;
            const isToday = cell.dateStr === todayDate;
            let tone = 'bg-transparent border-transparent text-zinc-300 hover:bg-white/[0.05]';
            if (cell.kind === 'logged_period') {
              tone = 'bg-[#f4a0c1]/25 border-[#f4a0c1]/60 text-white font-semibold';
            } else if (cell.kind === 'predicted_period') {
              tone = 'bg-[#f4a0c1]/[0.06] border-dashed border-[#f4a0c1]/55 text-[#f4a0c1]';
            } else if (cell.kind === 'ovulation') {
              tone = 'bg-violet-400/15 border-violet-400/60 text-violet-200 font-semibold';
            } else if (cell.kind === 'fertile') {
              tone = 'bg-emerald-400/10 border-emerald-400/30 text-emerald-200';
            }

            return (
              <button
                key={cell.dateStr}
                type="button"
                onClick={() => onSelectDate(cell.dateStr)}
                className={`relative h-10 rounded-xl border text-xs font-mono tabular-nums flex items-center justify-center transition-colors ${tone} ${
                  isSelected ? 'ring-2 ring-white/80' : isToday ? 'ring-1 ring-white/30' : ''
                }`}
              >
                <span>{cell.day}</span>
                {cell.kind === 'ovulation' && (
                  <span className="absolute bottom-1 h-1 w-1 rounded-full bg-violet-300" aria-hidden />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-zinc-400 px-1">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-[#f4a0c1]/35 border border-[#f4a0c1]/70" />
          Logged
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-[#f4a0c1]/70" />
          Predicted
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-violet-400/20 border border-violet-400/65" />
          Ovulation
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-emerald-400/15 border border-emerald-400/40" />
          Fertile
        </span>
      </div>

      {/* Quick selected date action */}
      {!readOnly && (
        <div className="rounded-2xl bg-white/[0.03] border border-white/[0.08] p-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-zinc-300">
            Selected: <span className="font-mono text-white">{formatShort(selectedDate)}</span>
          </span>
          <div className="flex items-center gap-2">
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
                End active period on {formatShort(selectedDate)}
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
                Start period on {formatShort(selectedDate)}
              </Button>
            ) : (
              <span className="text-[11px] font-medium text-[#f4a0c1]">Logged period day</span>
            )}
          </div>
        </div>
      )}

      {/* Cycle history */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Recent Cycle History
          </h3>
          {summary.averages.cycleSampleCount >= 2 && (
            <span className="text-[11px] font-mono text-zinc-500">
              Avg {summary.averages.effectiveCycleLength}d cycle · {summary.averages.effectivePeriodLength}d period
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
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] text-zinc-400 mb-1">Start date</label>
                          <input
                            type="date"
                            value={editStart}
                            onChange={(e) => setEditStart(e.target.value)}
                            className="w-full min-h-[44px] rounded-xl bg-[#0A0A0F] border border-white/10 px-2.5 text-xs font-mono text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-zinc-400 mb-1">End date (optional)</label>
                          <input
                            type="date"
                            value={editEnd}
                            onChange={(e) => setEditEnd(e.target.value)}
                            className="w-full min-h-[44px] rounded-xl bg-[#0A0A0F] border border-white/10 px-2.5 text-xs font-mono text-white"
                          />
                        </div>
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
