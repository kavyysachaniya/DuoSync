import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpDown, Check, GripVertical } from 'lucide-react';

export interface SortOption<K extends string> {
  id: K;
  label: string;
}

interface SortAndReorderBarProps<K extends string> {
  options: ReadonlyArray<SortOption<K>>;
  sortKey: K;
  onChangeSort: (key: K) => void;
  canReorder: boolean;
  reordering: boolean;
  onToggleReorder: () => void;
  itemCount: number;
}

/** Compact inline toolbar offering both Sort presets and touch/mouse drag-to-reorder mode. */
export function SortAndReorderBar<K extends string>({
  options,
  sortKey,
  onChangeSort,
  canReorder,
  reordering,
  onToggleReorder,
  itemCount,
}: SortAndReorderBarProps<K>) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [menuOpen]);

  const activeLabel = options.find((o) => o.id === sortKey)?.label ?? options[0]?.label ?? 'Sort';

  if (itemCount === 0 && !reordering) return null;

  return (
    <div className="flex items-center justify-between gap-2">
      <div ref={menuRef} className="relative">
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          aria-expanded={menuOpen}
          className="min-h-[34px] px-3 rounded-full bg-[#0A0A0F] hover:bg-white/5 border border-white/10 text-[11px] font-medium text-zinc-300 hover:text-white flex items-center gap-1.5 transition-colors active:scale-95 cursor-pointer"
        >
          <ArrowUpDown className="w-3 h-3 text-accent-400 shrink-0" />
          <span>Sort: {activeLabel}</span>
        </button>

        {menuOpen && (
          <div
            role="menu"
            className="absolute left-0 top-full mt-1.5 z-40 min-w-[170px] rounded-2xl bg-[#111117] border border-white/[0.12] p-1.5 shadow-2xl backdrop-blur-xl space-y-0.5"
          >
            {options.map((opt) => {
              const active = opt.id === sortKey;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => {
                    onChangeSort(opt.id);
                    setMenuOpen(false);
                  }}
                  className={`w-full min-h-[36px] px-2.5 rounded-xl text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    active
                      ? 'bg-accent-500/15 text-accent-300 font-semibold'
                      : 'text-zinc-300 hover:bg-white/[0.06] hover:text-white'
                  }`}
                >
                  <span>{opt.label}</span>
                  {active && <Check className="w-3.5 h-3.5 text-accent-400 shrink-0" />}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {canReorder && (
        <div className="flex items-center gap-2">
          {reordering && (
            <span className="hidden min-[380px]:inline text-[11px] text-zinc-400">
              Drag cards to rearrange
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              onToggleReorder();
            }}
            className={`min-h-[34px] px-3 rounded-full border text-[11px] font-semibold flex items-center gap-1.5 transition-colors active:scale-95 cursor-pointer ${
              reordering
                ? 'bg-white border-white text-zinc-950 shadow-md'
                : 'bg-[#0A0A0F] border-white/10 text-zinc-300 hover:text-white hover:bg-white/5'
            }`}
          >
            {reordering ? (
              <>
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>Done</span>
              </>
            ) : (
              <>
                <GripVertical className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                <span>Reorder</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
