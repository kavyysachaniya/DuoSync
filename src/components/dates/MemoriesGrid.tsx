// Clean Obsidian editorial grid of shared Memories grouped by year.
import React, { useMemo, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import { formatShortDateLabel } from '../../../shared/dates';
import type { DateMemoryDoc } from '../../types';
import { DrivePhotoImg } from './DrivePhotoImg';

interface MemoriesGridProps {
  memories: DateMemoryDoc[];
  onAddMemory: () => void;
  onOpenMemory: (memory: DateMemoryDoc) => void;
}

export const MemoriesGrid: React.FC<MemoriesGridProps> = ({ memories, onAddMemory, onOpenMemory }) => {
  const [query, setQuery] = useState('');
  const [yearFilter, setYearFilter] = useState<string>('all');

  const years = useMemo(() => {
    const set = new Set(memories.map((m) => m.memoryDate.slice(0, 4)));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [memories]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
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
  }, [memories, query, yearFilter]);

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

  return (
    <div className="space-y-4">
      {memories.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search memories, places, notes..."
              className="w-full h-11 rounded-2xl bg-[#0A0A0F] border border-white/10 pl-10 pr-9 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/25"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {years.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
              {['all', ...years].map((yr) => (
                <button
                  key={yr}
                  type="button"
                  onClick={() => setYearFilter(yr)}
                  className={`h-9 px-3.5 rounded-full text-xs font-semibold border transition-colors shrink-0 cursor-pointer ${
                    yearFilter === yr
                      ? 'bg-white text-zinc-950 border-white'
                      : 'bg-[#0A0A0F] text-zinc-400 border-white/10 hover:text-white'
                  }`}
                >
                  {yr === 'all' ? 'All' : yr}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {memories.length === 0 ? (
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
              Add photos, where you went, and any notes or moments you want to keep private together.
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
      ) : groupedByYear.length === 0 ? (
        <p className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-8 text-center text-xs text-zinc-500">
          No memories match &ldquo;{query}&rdquo;.
        </p>
      ) : (
        <div className="space-y-6">
          {groupedByYear.map(([yr, list]) => (
            <section key={yr} className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">{yr}</h3>
                <span className="text-[11px] font-mono text-zinc-500">
                  {list.length} {list.length === 1 ? 'entry' : 'entries'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {list.map((mem) => {
                  const cover =
                    mem.photos.find((p) => p.id === mem.coverPhotoId) || mem.photos[0] || null;
                  return (
                    <button
                      key={mem.id}
                      type="button"
                      onClick={() => onOpenMemory(mem)}
                      className="group text-left rounded-[24px] bg-[#0A0A0F] border border-white/[0.08] hover:border-white/20 overflow-hidden transition-all cursor-pointer flex flex-col"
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
                          <div className="w-full h-full bg-gradient-to-br from-white/[0.04] via-zinc-950 to-black flex flex-col items-center justify-center gap-1.5 text-zinc-500">
                            <span className="text-xs font-medium text-zinc-500">Text memory</span>
                          </div>
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent pointer-events-none" />
                        {mem.photos.length > 0 && (
                          <span className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-black/75 border border-white/15 text-[10px] font-mono text-zinc-200">
                            {mem.photos.length} {mem.photos.length === 1 ? 'photo' : 'photos'}
                          </span>
                        )}
                        <div className="absolute bottom-3 left-3.5 right-3.5 space-y-0.5">
                          <p className="text-[11px] font-mono text-accent-300">
                            {formatShortDateLabel(mem.memoryDate)}
                          </p>
                          <h4 className="text-base font-bold font-display text-white truncate">
                            {mem.title}
                          </h4>
                        </div>
                      </div>

                      {(mem.venue || mem.moments || mem.description || mem.customFields.length > 0) && (
                        <div className="p-3.5 space-y-1.5">
                          {mem.venue && (
                            <p className="text-xs font-medium text-zinc-300 truncate">{mem.venue}</p>
                          )}
                          {(mem.moments || mem.description) && (
                            <p className="text-xs text-zinc-400 line-clamp-2 leading-relaxed">
                              {mem.moments || mem.description}
                            </p>
                          )}
                          {mem.customFields.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {mem.customFields.slice(0, 3).map((cf, i) => (
                                <span
                                  key={i}
                                  className="px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-[10px] text-zinc-300"
                                >
                                  {cf.label}: {cf.value}
                                </span>
                              ))}
                            </div>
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
      )}
    </div>
  );
};
