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

/** Slim right-edge scroll indicator visible only while Reorder mode is active on scrollable lists. */
const ReorderScrollRail: React.FC = () => {
  const [metrics, setMetrics] = useState<{ visible: boolean; topPct: number; heightPct: number }>({
    visible: false,
    topPct: 0,
    heightPct: 30,
  });

  useEffect(() => {
    const update = () => {
      const doc = document.documentElement;
      const scrollHeight = doc.scrollHeight;
      const clientHeight = window.innerHeight;
      const maxScroll = scrollHeight - clientHeight;
      if (maxScroll <= 40) {
        setMetrics({ visible: false, topPct: 0, heightPct: 100 });
        return;
      }
      const heightPct = Math.max(14, Math.min(70, (clientHeight / scrollHeight) * 100));
      const progress = Math.max(0, Math.min(1, window.scrollY / maxScroll));
      const topPct = progress * (100 - heightPct);
      setMetrics({ visible: true, topPct, heightPct });
    };

    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  if (!metrics.visible) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed right-1 top-20 bottom-24 z-30 w-1 rounded-full bg-white/10"
    >
      <div
        className="w-full rounded-full bg-accent-400/75 transition-[top] duration-75"
        style={{
          position: 'absolute',
          top: `${metrics.topPct}%`,
          height: `${metrics.heightPct}%`,
        }}
      />
    </div>
  );
};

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
    <>
      {reordering && <ReorderScrollRail />}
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
    </>
  );
};

/** Compact inline toolbar offering Sort presets and handle-based touch/mouse drag-to-reorder mode. */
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
    <>
      {reordering && <ReorderScrollRail />}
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
                Hold Drag to move · scroll freely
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
    </>
  );
}
