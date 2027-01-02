// Unified Couple Monthly Calendar modal merging Memories, Upcoming Dates, and Anniversary milestones (no cycle items).
import React, { useEffect, useMemo, useState } from 'react';
import { CalendarHeart, ChevronLeft, ChevronRight, Heart, MapPin, Plus, Sparkles } from 'lucide-react';
import { formatShortDateLabel, formatTime12h } from '../../../shared/dates';
import type { DateMemoryDoc, UpcomingDateDoc } from '../../types';
import { getMonthCalendarCells } from '../../utils/dateThrowbacks';
import { FullScreenDateModal } from './FullScreenDateModal';
import { DrivePhotoImg } from './DrivePhotoImg';

interface CoupleCalendarModalProps {
  open: boolean;
  onClose: () => void;
  todayDate: string;
  anniversaryDate: string | null;
  memories: DateMemoryDoc[];
  upcoming: UpcomingDateDoc[];
  onOpenMemory: (memoryId: string) => void;
  onOpenUpcoming: (upcomingId: string) => void;
  onPlanDateOnDay: (ymd: string) => void;
  onAddMemoryOnDay: () => void;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export const CoupleCalendarModal: React.FC<CoupleCalendarModalProps> = ({
  open,
  onClose,
  todayDate,
  anniversaryDate,
  memories,
  upcoming,
  onOpenMemory,
  onOpenUpcoming,
  onPlanDateOnDay,
  onAddMemoryOnDay,
}) => {
  const [viewYm, setViewYm] = useState<{ year: number; month: number }>(() => {
    const [y, m] = todayDate.split('-').map(Number);
    return { year: y || 2027, month: m || 1 };
  });
  const [selectedYmd, setSelectedYmd] = useState<string>(todayDate);

  useEffect(() => {
    if (!open) return;
    const [y, m] = todayDate.split('-').map(Number);
    if (y && m) setViewYm({ year: y, month: m });
    setSelectedYmd(todayDate);
  }, [open, todayDate]);

  const cells = useMemo(
    () =>
      getMonthCalendarCells({
        year: viewYm.year,
        month: viewYm.month,
        todayDate,
        anniversaryDate,
        memories,
        upcoming,
      }),
    [viewYm.year, viewYm.month, todayDate, anniversaryDate, memories, upcoming]
  );

  const monthTitle = useMemo(() => {
    const dt = new Date(Date.UTC(viewYm.year, viewYm.month - 1, 1));
    return dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  }, [viewYm.year, viewYm.month]);

  const selectedCell = useMemo(
    () => cells.find((c) => c.ymd === selectedYmd) ?? cells.find((c) => c.isToday) ?? cells[0] ?? null,
    [cells, selectedYmd]
  );

  const shiftMonth = (delta: number) => {
    const dt = new Date(Date.UTC(viewYm.year, viewYm.month - 1 + delta, 1));
    const nextYear = dt.getUTCFullYear();
    const nextMonth = dt.getUTCMonth() + 1;
    setViewYm({ year: nextYear, month: nextMonth });
    setSelectedYmd(`${nextYear}-${String(nextMonth).padStart(2, '0')}-01`);
  };

  const jumpToToday = () => {
    const [y, m] = todayDate.split('-').map(Number);
    if (y && m) setViewYm({ year: y, month: m });
    setSelectedYmd(todayDate);
  };

  const isViewingCurrentMonth = useMemo(() => {
    const [y, m] = todayDate.split('-').map(Number);
    return y === viewYm.year && m === viewYm.month;
  }, [todayDate, viewYm.year, viewYm.month]);

  const monthStats = useMemo(() => {
    let memCount = 0;
    let upCount = 0;
    for (const c of cells) {
      if (!c.inCurrentMonth) continue;
      memCount += c.memories.length;
      upCount += c.upcoming.filter((u) => u.status !== 'completed').length;
    }
    return { memCount, upCount };
  }, [cells]);

  return (
    <FullScreenDateModal
      open={open}
      onClose={onClose}
      eyebrow="COUPLE CALENDAR"
      title="Our Month"
      subtitle={`${monthStats.memCount} ${monthStats.memCount === 1 ? 'memory' : 'memories'} · ${monthStats.upCount} planned`}
    >
      <div className="space-y-4">
        {/* Month Switcher Bar */}
        <div className="rounded-[24px] bg-[#0A0A0F] border border-white/[0.08] p-3.5 sm:p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-bold font-display text-white px-1">{monthTitle}</h3>

            <div className="flex items-center gap-1.5">
              {!isViewingCurrentMonth && (
                <button
                  type="button"
                  onClick={jumpToToday}
                  className="h-9 px-3 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-accent-300 cursor-pointer transition-colors"
                >
                  Today
                </button>
              )}
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                aria-label="Previous month"
                className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-200 flex items-center justify-center cursor-pointer transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                aria-label="Next month"
                className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-200 flex items-center justify-center cursor-pointer transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Weekday Headings */}
          <div className="grid grid-cols-7 gap-1 text-center">
            {WEEKDAYS.map((wd) => (
              <span key={wd} className="text-[11px] font-medium text-zinc-500 py-1">
                {wd}
              </span>
            ))}
          </div>

          {/* Month Grid */}
          <div className="grid grid-cols-7 gap-1">
            {cells.map((cell) => {
              const isSelected = selectedCell?.ymd === cell.ymd;
              const hasMem = cell.memories.length > 0;
              const hasUp = cell.upcoming.some((u) => u.status !== 'completed');
              const hasAnniv = cell.anniversaryKind !== null;

              return (
                <button
                  key={cell.ymd}
                  type="button"
                  onClick={() => {
                    if (!cell.inCurrentMonth) {
                      const [cy, cm] = cell.ymd.split('-').map(Number);
                      if (cy && cm) setViewYm({ year: cy, month: cm });
                    }
                    setSelectedYmd(cell.ymd);
                  }}
                  aria-label={`${formatShortDateLabel(cell.ymd)}`}
                  aria-pressed={isSelected}
                  className={`relative h-12 sm:h-14 rounded-[14px] flex flex-col items-center justify-center gap-1 transition-all cursor-pointer active:scale-95 ${
                    isSelected
                      ? 'bg-white text-zinc-950 font-bold shadow-md'
                      : cell.isToday
                        ? 'bg-accent-500/15 border border-accent-400/45 text-white font-semibold'
                        : cell.inCurrentMonth
                          ? 'bg-white/[0.025] hover:bg-white/[0.07] border border-white/[0.05] text-zinc-200'
                          : 'bg-transparent text-zinc-600 hover:bg-white/[0.03]'
                  }`}
                >
                  <span className="text-xs sm:text-[13px] tabular-nums leading-none">{cell.day}</span>
                  {(hasMem || hasUp || hasAnniv) && (
                    <span className="flex items-center justify-center gap-1 h-2">
                      {hasUp && (
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isSelected ? 'bg-zinc-950' : 'bg-accent-400'
                          }`}
                        />
                      )}
                      {hasMem && (
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isSelected ? 'bg-zinc-600' : 'bg-white'
                          }`}
                        />
                      )}
                      {hasAnniv && (
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isSelected ? 'bg-rose-600' : 'bg-rose-400'
                          }`}
                        />
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Legend */}
          <div className="flex flex-wrap items-center justify-center gap-4 pt-1 border-t border-white/[0.06] text-[11px] text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-accent-400" />
              <span>Upcoming</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-white" />
              <span>Memory</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-rose-400" />
              <span>Anniversary</span>
            </span>
          </div>
        </div>

        {/* Selected Day Agenda */}
        {selectedCell && (
          <div className="rounded-[24px] bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                  {selectedCell.isToday ? 'Today' : 'Selected Day'}
                </p>
                <h4 className="text-sm font-bold font-display text-white">
                  {formatShortDateLabel(selectedCell.ymd)}
                </h4>
              </div>
              {selectedCell.ymd >= todayDate ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onPlanDateOnDay(selectedCell.ymd);
                  }}
                  className="h-9 px-3.5 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-transform"
                >
                  <Plus className="w-3.5 h-3.5" strokeWidth={2.3} />
                  <span>Plan Date</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onAddMemoryOnDay();
                  }}
                  className="h-9 px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/10 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-transform"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Memory</span>
                </button>
              )}
            </div>

            {selectedCell.anniversaryKind && (
              <div className="rounded-[16px] bg-rose-500/10 border border-rose-400/25 px-3.5 py-2.5 flex items-center gap-2.5">
                <Heart className="w-4 h-4 text-rose-300 shrink-0" />
                <p className="text-xs font-medium text-rose-100">
                  {selectedCell.anniversaryKind === 'yearly'
                    ? 'Yearly Anniversary Day'
                    : 'Monthly Together Milestone'}
                </p>
              </div>
            )}

            {selectedCell.upcoming.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => {
                  onClose();
                  onOpenUpcoming(u.id);
                }}
                className="w-full text-left rounded-[16px] bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 p-3 flex items-center justify-between gap-3 cursor-pointer transition-colors"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-accent-500/15 border border-accent-400/30 text-[10px] font-semibold text-accent-300 capitalize">
                      <CalendarHeart className="w-3 h-3" />
                      {u.status}
                    </span>
                    {u.plannedTime && (
                      <span className="text-[11px] font-mono text-zinc-400">{formatTime12h(u.plannedTime)}</span>
                    )}
                  </div>
                  <p className="text-sm font-semibold text-white truncate">{u.title}</p>
                  {u.venue && (
                    <p className="text-xs text-zinc-400 truncate flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-accent-400 shrink-0" />
                      <span className="truncate">{u.venue}</span>
                    </p>
                  )}
                </div>
                <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
              </button>
            ))}

            {selectedCell.memories.map((m) => {
              const cover = m.photos.find((p) => p.id === m.coverPhotoId) ?? m.photos[0] ?? null;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenMemory(m.id);
                  }}
                  className="w-full text-left rounded-[16px] bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 p-2.5 flex items-center gap-3 cursor-pointer transition-colors"
                >
                  {cover ? (
                    <div className="w-12 h-12 rounded-[10px] overflow-hidden bg-zinc-900 shrink-0">
                      <DrivePhotoImg
                        photoId={cover.id}
                        thumbnailUrl={cover.thumbnailUrl}
                        version={cover.version}
                        alt={m.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  ) : (
                    <div className="w-12 h-12 rounded-[10px] bg-white/[0.06] border border-white/10 text-zinc-300 flex items-center justify-center shrink-0">
                      <Sparkles className="w-4 h-4 text-accent-300" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 block">
                      Memory · {m.photos.length} {m.photos.length === 1 ? 'photo' : 'photos'}
                    </span>
                    <p className="text-sm font-semibold text-white truncate">{m.title}</p>
                    {m.venue && (
                      <p className="text-xs text-zinc-400 truncate flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-accent-400 shrink-0" />
                        <span className="truncate">{m.venue}</span>
                      </p>
                    )}
                  </div>
                  <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
                </button>
              );
            })}

            {!selectedCell.anniversaryKind &&
              selectedCell.upcoming.length === 0 &&
              selectedCell.memories.length === 0 && (
                <p className="text-xs text-zinc-400 py-2">
                  Nothing logged on this day yet.
                </p>
              )}
          </div>
        )}
      </div>
    </FullScreenDateModal>
  );
};
