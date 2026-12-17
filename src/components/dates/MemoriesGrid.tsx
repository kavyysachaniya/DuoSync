// Scrapbook timeline of shared Memories grouped by year with instant search & cover thumbnails.
import React, { useMemo, useState } from 'react';
import { Camera, Heart, MapPin, Plus, Search, X } from 'lucide-react';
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
        m.moments.toLowerCase().includes(q)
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
      {/* Search + Add toolbar */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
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
        <button
          type="button"
          onClick={onAddMemory}
          className="h-11 px-4 rounded-2xl bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer active:scale-95"
        >
          <Plus className="w-4 h-4" />
          <span>Add Memory</span>
        </button>
      </div>

      {/* Year Filter Pills */}
      {years.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          {['all', ...years].map((yr) => (
            <button
              key={yr}
              type="button"
              onClick={() => setYearFilter(yr)}
              className={`h-8 px-3.5 rounded-full text-xs font-semibold border transition-colors shrink-0 cursor-pointer ${
                yearFilter === yr
                  ? 'bg-white text-zinc-950 border-white'
                  : 'bg-[#0A0A0F] text-zinc-400 border-white/10 hover:text-white'
              }`}
            >
              {yr === 'all' ? 'All Years' : yr}
            </button>
          ))}
        </div>
      )}

      {memories.length === 0 ? (
        <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-400/30 text-rose-300 flex items-center justify-center mx-auto">
            <Heart className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold text-white">Your shared memory book starts here</h3>
            <p className="text-xs text-zinc-400 max-w-sm mx-auto">
              Save special dates, little moments, and full-resolution photo galleries together.
            </p>
          </div>
          <button
            type="button"
            onClick={onAddMemory}
            className="h-10 px-5 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Create First Memory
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
                <h3 className="text-sm font-bold font-display text-zinc-200">{yr}</h3>
                <span className="text-[11px] font-mono text-zinc-500">
                  {list.length} {list.length === 1 ? 'memory' : 'memories'}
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
                      className="group text-left rounded-[26px] bg-[#0A0A0F] border border-white/[0.08] hover:border-white/20 overflow-hidden transition-all cursor-pointer flex flex-col"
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
                          <div className="w-full h-full bg-gradient-to-br from-rose-500/15 via-zinc-900 to-black flex flex-col items-center justify-center gap-1.5 text-zinc-500">
                            <Camera className="w-6 h-6 text-rose-300/60" />
                            <span className="text-[11px]">No photos yet</span>
                          </div>
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent pointer-events-none" />
                        {mem.photos.length > 0 && (
                          <span className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-black/70 border border-white/15 text-[10px] font-mono text-zinc-200 flex items-center gap-1">
                            <Camera className="w-3 h-3" />
                            {mem.photos.length}
                          </span>
                        )}
                        <div className="absolute bottom-3 left-3.5 right-3.5 space-y-0.5">
                          <p className="text-[11px] font-medium text-rose-200/90">
                            {formatShortDateLabel(mem.memoryDate)}
                          </p>
                          <h4 className="text-base font-bold font-display text-white truncate">
                            {mem.title}
                          </h4>
                        </div>
                      </div>

                      {(mem.venue || mem.moments || mem.description) && (
                        <div className="p-3.5 space-y-1.5">
                          {mem.venue && (
                            <p className="text-xs text-zinc-300 flex items-center gap-1.5 truncate">
                              <MapPin className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                              <span className="truncate">{mem.venue}</span>
                            </p>
                          )}
                          {(mem.moments || mem.description) && (
                            <p className="text-xs text-zinc-400 line-clamp-2 leading-relaxed">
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
      )}
    </div>
  );
};
