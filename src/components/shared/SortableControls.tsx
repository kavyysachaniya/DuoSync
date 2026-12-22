import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpDown, Check, GripVertical } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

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

/** Compact inline Sort dropdown icon button matching Search/Filter controls in TodayRow. */
export function InlineSortButton<K extends string>({
  options,
  sortKey,
  onChangeSort,
  itemCount,
}: {
  options: ReadonlyArray<SortOption<K>>;
  sortKey: K;
  onChangeSort: (key: K) => void;
  itemCount: number;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [menuOpen]);

  if (itemCount === 0) return null;
  const activeLabel = options.find((o) => o.id === sortKey)?.label ?? options[0]?.label ?? 'Sort';
  const isCustom = sortKey === (options[0]?.id ?? 'custom');

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setMenuOpen((v) => !v)}
        aria-expanded={menuOpen}
        aria-label={`Sort: ${activeLabel}`}
        title={`Sort: ${activeLabel}`}
        className={`hit-44 relative w-8 h-8 rounded-full flex items-center justify-center transition-colors active:scale-95 cursor-pointer ${
          !isCustom
            ? 'bg-accent-500/20 text-accent-300 border border-accent-500/40'
            : 'bg-white/[0.04] text-white/70 hover:text-white hover:bg-white/[0.08] border border-white/[0.08]'
        }`}
      >
        <ArrowUpDown className="w-3.5 h-3.5" strokeWidth={1.75} />
        {!isCustom && (
          <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-accent-400" />
        )}
      </button>

      <AnimatePresence>
        {menuOpen && (
          <motion.div
            role="menu"
            initial={{ opacity: 0, y: -4, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.96 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="absolute right-0 top-full mt-1.5 z-40 min-w-[176px] rounded-2xl bg-[#111117] border border-white/[0.12] p-1.5 shadow-2xl space-y-0.5"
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
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Compact inline Reorder toggle button matching Search/Filter controls in TodayRow. */
export const InlineReorderButton: React.FC<{
  canReorder: boolean;
  reordering: boolean;
  onToggleReorder: () => void;
  itemCount: number;
}> = ({ canReorder, reordering, onToggleReorder, itemCount }) => {
  if (!canReorder || (itemCount === 0 && !reordering)) return null;
  return (
    <button
      type="button"
      onClick={onToggleReorder}
      aria-pressed={reordering}
      aria-label={reordering ? 'Done reordering' : 'Reorder items'}
      title={reordering ? 'Done reordering' : 'Reorder items'}
      className={`hit-44 shrink-0 h-8 rounded-full border flex items-center justify-center gap-1 transition-colors active:scale-95 cursor-pointer ${
        reordering
          ? 'px-2.5 bg-white border-white text-zinc-950 text-[11px] font-semibold shadow-md'
          : 'w-8 bg-white/[0.04] text-white/70 hover:text-white hover:bg-white/[0.08] border-white/[0.08]'
      }`}
    >
      {reordering ? (
        <>
          <Check className="w-3.5 h-3.5 shrink-0" />
          <span>Done</span>
        </>
      ) : (
        <GripVertical className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
      )}
    </button>
  );
};
