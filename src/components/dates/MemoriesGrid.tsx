// Clean Obsidian editorial 2/3-col grid of shared Memories grouped by year; tapping any tile opens FullScreen.
import React, { useMemo } from 'react';
import { Plus } from 'lucide-react';
import { formatShortDateLabel } from '../../../shared/dates';
import type { DateMemoryDoc } from '../../types';
import { DrivePhotoImg } from './DrivePhotoImg';

interface MemoriesGridProps {
  memories: DateMemoryDoc[];
  searchQuery: string;
  yearFilter: string;
  onAddMemory: () => void;
  onOpenMemory: (memory: DateMemoryDoc) => void;
}

export const MemoriesGrid: React.FC<MemoriesGridProps> = ({
  memories,
  searchQuery,
  yearFilter,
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
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [filtered]);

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
          <h3 className="text-base font-bold font-display text-white">No memories saved yet</h3>
          <p className="text-xs text-zinc-400 max-w-sm mx-auto">
            Add photos, where you went, and any notes you want to keep private together.
          </p>
        </div>
        <button
          type="button"
          onClick={onAddMemory}
          className="h-10 px-5 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-transform"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Memory
        </button>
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
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">{yr}</h3>
            <span className="text-[11px] font-mono text-zinc-500">
              {list.length} {list.length === 1 ? 'entry' : 'entries'}
            </span>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            {list.map((mem) => {
              const cover =
                mem.photos.find((p) => p.id === mem.coverPhotoId) || mem.photos[0] || null;
              return (
                <button
                  key={mem.id}
                  type="button"
                  onClick={() => onOpenMemory(mem)}
                  className="group text-left rounded-[22px] bg-[#0A0A0F] border border-white/[0.08] hover:border-white/25 overflow-hidden transition-all cursor-pointer flex flex-col active:scale-[0.99]"
                >
                  <div className="relative aspect-[4/3] w-full bg-zinc-950 overflow-hidden">
                    {cover ? (
                      <DrivePhotoImg
                        photoId={cover.id}
                        thumbnailUrl={cover.thumbnailUrl}
                        alt={mem.title}
                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-white/[0.04] via-zinc-950 to-black flex items-center justify-center px-3 text-center">
                        <span className="text-[11px] font-medium text-zinc-500">Journal entry</span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent pointer-events-none" />
                    {mem.photos.length > 0 && (
                      <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full bg-black/75 border border-white/15 text-[10px] font-mono text-zinc-200">
                        {mem.photos.length}
                      </span>
                    )}
                    <div className="absolute bottom-2.5 left-3 right-3 space-y-0.5">
                      <p className="text-[10px] font-mono text-accent-300 truncate">
                        {formatShortDateLabel(mem.memoryDate)}
                      </p>
                      <h4 className="text-sm font-bold font-display text-white truncate">
                        {mem.title}
                      </h4>
                    </div>
                  </div>

                  {(mem.venue || mem.moments || mem.description) && (
                    <div className="p-3 space-y-1">
                      {mem.venue && (
                        <p className="text-[11px] font-medium text-zinc-300 truncate">{mem.venue}</p>
                      )}
                      {(mem.moments || mem.description) && (
                        <p className="text-[11px] text-zinc-400 line-clamp-1">
                          {mem.moments || mem.description}
                        </p>
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
};
