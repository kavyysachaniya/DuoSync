// Full-width responsive Bento grid for shared Memories grouped by year; tapping any tile opens FullScreen.
import React, { useMemo } from 'react';
import { Clock, MapPin, Plus } from 'lucide-react';
import { formatTime12h, formatYmdCalendarParts } from '../../../shared/dates';
import type { DateMemoryDoc } from '../../types';
import { computeMemoryBentoPlacements } from './bentoLayout';
import { DrivePhotoImg } from './DrivePhotoImg';
import { MaskedReveal } from '../ui';

interface MemoriesGridProps {
  memories: DateMemoryDoc[];
  searchQuery: string;
  yearFilter: string;
  sortOrder?: 'newest' | 'oldest' | 'title';
  safeToken?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  hideEmptyAction?: boolean;
  onAddMemory: () => void;
  onOpenMemory: (memory: DateMemoryDoc) => void;
}

export const MemoriesGrid: React.FC<MemoriesGridProps> = ({
  memories,
  searchQuery,
  yearFilter,
  sortOrder = 'newest',
  safeToken,
  emptyTitle = 'No memories saved yet',
  emptyDescription = 'Add photos, where you went, and any notes you want to keep private together.',
  hideEmptyAction = false,
  onAddMemory,
  onOpenMemory,
}) => {
  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return memories.filter((m) => {
      if (yearFilter !== 'all' && !m.memoryDate.startsWith(yearFilter)) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.venue.toLowerCase().includes(q) ||
        m.whereWent.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.moments.toLowerCase().includes(q) ||
        m.customFields.some(
          (f) => f.label.toLowerCase().includes(q) || f.value.toLowerCase().includes(q)
        )
      );
    });
  }, [memories, searchQuery, yearFilter]);

  const groupedByYear = useMemo(() => {
    const map = new Map<string, DateMemoryDoc[]>();
    for (const m of filtered) {
      const yr = m.memoryDate.slice(0, 4);
      const list = map.get(yr) ?? [];
      list.push(m);
      map.set(yr, list);
    }
    const entries = Array.from(map.entries());
    if (sortOrder === 'oldest') {
      return entries.sort((a, b) => a[0].localeCompare(b[0]));
    }
    return entries.sort((a, b) => b[0].localeCompare(a[0]));
  }, [filtered, sortOrder]);

  if (memories.length === 0) {
    return (
      <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-8 text-center space-y-4">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className="w-8 h-8 mx-auto text-accent-400"
          aria-hidden="true"
        >
          <rect x="3" y="5" width="18" height="14" rx="3" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="8.5" cy="10" r="1.4" stroke="currentColor" strokeWidth="1.5" />
          <path
            d="M5 17l4.8-4.5a1.5 1.5 0 0 1 2.1.1L15 15.8l2.1-2a1.5 1.5 0 0 1 2.1 0L21 15.5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <div className="space-y-1">
          <h3 className="text-base font-bold font-display text-white">{emptyTitle}</h3>
          <p className="text-xs text-zinc-400 max-w-sm mx-auto">{emptyDescription}</p>
        </div>
        {!hideEmptyAction && (
          <button
            type="button"
            onClick={onAddMemory}
            className="h-10 px-5 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-transform"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Memory
          </button>
        )}
      </div>
    );
  }

  if (groupedByYear.length === 0) {
    return (
      <p className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-8 text-center text-xs text-zinc-500">
        No memories match your current search or filter.
      </p>
    );
  }

  return (
    <div className="space-y-6">
      {groupedByYear.map(([yr, list]) => (
        <section key={yr} className="space-y-3">
          <MaskedReveal rounded="8px">
            <div className="flex items-center justify-between px-1">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">{yr}</h3>
              <span className="text-[11px] font-mono text-zinc-500">
                {list.length} {list.length === 1 ? 'entry' : 'entries'}
              </span>
            </div>
          </MaskedReveal>

          {/* Full-width on mobile; parity-balanced Bento layout on lg+ */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {computeMemoryBentoPlacements(list).map(({ memory: mem, variant, fullWidthLg, cover, extras }) => {
              const dp = formatYmdCalendarParts(mem.memoryDate);
              const snippet = mem.moments || mem.description || mem.whereWent;

              // Case 1: Multi-photo Bento Collage (2 or 3+ photos)
              if (cover && (variant === 'hero-3plus' || variant === 'hero-2')) {
                const showThree = variant === 'hero-3plus';
                const extraCount = mem.photos.length - 3;
                return (
                  <button
                    key={mem.id}
                    type="button"
                    onClick={() => onOpenMemory(mem)}
                    className={`group w-full text-left rounded-[24px] bg-[#0A0A0F] border border-white/[0.08] hover:border-white/25 overflow-hidden transition-all cursor-pointer active:scale-[0.99] flex flex-col ${
                      fullWidthLg ? 'lg:col-span-2' : ''
                    }`}
                  >
                    {/* Top Bento Media Collage */}
                    <div
                      className={`relative w-full shrink-0 overflow-hidden grid gap-1 bg-black p-1.5 pb-0 ${
                        showThree
                          ? 'h-52 sm:h-64 grid-cols-[1.55fr_1fr]'
                          : 'h-48 sm:h-56 grid-cols-2'
                      }`}
                    >
                      <div className="relative h-full min-h-0 rounded-[17px] overflow-hidden bg-zinc-950 ring-1 ring-inset ring-white/[0.08]">
                        <DrivePhotoImg
                          photoId={cover.id}
                          thumbnailUrl={cover.thumbnailUrl}
                          safeToken={safeToken}
                          version={cover.version}
                          alt={mem.title}
                          className="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                        />
                      </div>

                      {showThree ? (
                        <div className="grid grid-rows-[minmax(0,1fr)_minmax(0,1fr)] gap-1 h-full min-h-0 overflow-hidden">
                          <div className="relative h-full min-h-0 rounded-[17px] overflow-hidden bg-zinc-950 ring-1 ring-inset ring-white/[0.08]">
                            <DrivePhotoImg
                              photoId={extras[0].id}
                              thumbnailUrl={extras[0].thumbnailUrl}
                              safeToken={safeToken}
                              version={extras[0].version}
                              alt=""
                              className="absolute inset-0 w-full h-full object-cover"
                            />
                          </div>
                          <div className="relative h-full min-h-0 rounded-[17px] overflow-hidden bg-zinc-950 ring-1 ring-inset ring-white/[0.08]">
                            <DrivePhotoImg
                              photoId={extras[1].id}
                              thumbnailUrl={extras[1].thumbnailUrl}
                              safeToken={safeToken}
                              version={extras[1].version}
                              alt=""
                              className="absolute inset-0 w-full h-full object-cover"
                            />
                            {extraCount > 0 && (
                              <span className="absolute inset-0 bg-black/55 flex items-center justify-center text-xs font-mono font-bold text-white">
                                +{extraCount}
                              </span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="relative h-full min-h-0 rounded-[17px] overflow-hidden bg-zinc-950 ring-1 ring-inset ring-white/[0.08]">
                          <DrivePhotoImg
                            photoId={extras[0].id}
                            thumbnailUrl={extras[0].thumbnailUrl}
                            safeToken={safeToken}
                            version={extras[0].version}
                            alt=""
                            className="absolute inset-0 w-full h-full object-cover"
                          />
                        </div>
                      )}

                      <span className="pointer-events-none absolute top-3 right-3 px-2.5 py-0.5 rounded-full bg-black/70 backdrop-blur-md border border-white/15 text-[10px] font-mono font-medium text-white shadow-sm">
                        {mem.photos.length} photos
                      </span>
                    </div>

                    {/* Bottom Aligned Details Bento Strip */}
                    <div className="p-3.5 sm:p-4 flex items-center gap-3.5">
                      <div className="w-13 h-14 rounded-[9px] bg-black border border-white/[0.08] flex flex-col items-center justify-center shrink-0">
                        <span className="text-[9px] font-semibold tracking-wider text-accent-400">
                          {dp.monthShort}
                        </span>
                        <span className="text-lg font-bold font-mono leading-tight text-white">
                          {dp.day}
                        </span>
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <h4 className="text-base font-bold font-display text-white line-clamp-2 sm:truncate">
                          {mem.title}
                        </h4>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
                          {mem.memoryTime && (
                            <span className="inline-flex items-center gap-1 font-mono text-zinc-300 shrink-0">
                              <Clock className="w-3 h-3 text-accent-400 shrink-0" />
                              <span>{formatTime12h(mem.memoryTime)}</span>
                            </span>
                          )}
                          {mem.venue && (
                            <span className="inline-flex items-center gap-1 min-w-0 max-w-full">
                              <MapPin className="w-3 h-3 text-accent-400 shrink-0" />
                              <span className="truncate">{mem.venue}</span>
                            </span>
                          )}
                        </div>
                        {snippet && (
                          <p className="text-xs text-zinc-400 line-clamp-1">{snippet}</p>
                        )}
                      </div>
                    </div>
                  </button>
                );
              }

              // Case 2: Single Photo OR Default Editorial Cover -> Horizontal Full-Width Bento Card
              return (
                <button
                  key={mem.id}
                  type="button"
                  onClick={() => onOpenMemory(mem)}
                  className={`group w-full text-left rounded-[24px] bg-[#0A0A0F] border border-white/[0.08] hover:border-white/25 overflow-hidden transition-all cursor-pointer active:scale-[0.99] grid min-h-[132px] ${
                    cover
                      ? 'grid-cols-[120px_1fr] sm:grid-cols-[144px_1fr]'
                      : 'grid-cols-[104px_1fr] sm:grid-cols-[120px_1fr]'
                  } ${fullWidthLg ? 'lg:col-span-2' : ''}`}
                >
                  {/* Left Bento Media / Default Date Tile */}
                  {cover ? (
                    <div className="relative h-full min-h-[132px] bg-zinc-950 border-r border-white/[0.08] overflow-hidden">
                      <DrivePhotoImg
                        photoId={cover.id}
                        thumbnailUrl={cover.thumbnailUrl}
                        safeToken={safeToken}
                        version={cover.version}
                        alt={mem.title}
                        className="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent pointer-events-none" />
                      <div className="absolute bottom-2 left-2.5 px-2 py-0.5 rounded-[15px] bg-black/75 border border-white/15 text-[10px] font-mono text-white">
                        {dp.monthShort} {dp.day}
                      </div>
                    </div>
                  ) : (
                    <div className="relative h-full min-h-[132px] bg-gradient-to-br from-accent-500/15 via-white/[0.03] to-black border-r border-white/[0.07] p-3 flex flex-col justify-between">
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
                      <div className="flex items-center gap-1.5 text-[10px] text-zinc-500">
                        <svg viewBox="0 0 24 24" fill="none" className="w-3 h-3 text-accent-400/80 shrink-0" aria-hidden="true">
                          <rect x="3" y="5" width="18" height="14" rx="3" stroke="currentColor" strokeWidth="1.7" />
                          <circle cx="8.5" cy="10" r="1.3" stroke="currentColor" strokeWidth="1.6" />
                          <path d="M5 17l4.5-4.2a1.4 1.4 0 0 1 2 .1L15 16l2-1.8a1.4 1.4 0 0 1 2 0L21 15.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                        </svg>
                        <span>{mem.isSafe ? 'Safe Note' : 'Journal'}</span>
                      </div>
                    </div>
                  )}

                  {/* Right Details Bento Cell */}
                  <div className="p-3.5 sm:p-4 flex flex-col justify-between gap-2 min-w-0">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-zinc-400">
                        <span className="text-accent-300 truncate">
                          {dp.monthShort} {dp.day}, {dp.year}
                        </span>
                        {mem.memoryTime && (
                          <span className="shrink-0 whitespace-nowrap text-zinc-300">
                            {formatTime12h(mem.memoryTime)}
                          </span>
                        )}
                      </div>
                      <h4 className="text-[15px] font-bold font-display text-white line-clamp-2 leading-snug">
                        {mem.title}
                      </h4>
                      {mem.venue && (
                        <p className="text-xs text-zinc-300 truncate flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-accent-400 shrink-0" />
                          <span className="truncate">{mem.venue}</span>
                        </p>
                      )}
                      {snippet && (
                        <p className="text-xs text-zinc-400 line-clamp-2 leading-relaxed">
                          {snippet}
                        </p>
                      )}
                    </div>

                    {mem.customFields.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5 min-w-0">
                        {mem.customFields.slice(0, 2).map((cf, idx) => (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-[10px] text-zinc-300 truncate max-w-full sm:max-w-[185px]"
                          >
                            {cf.label}: {cf.value}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
};
