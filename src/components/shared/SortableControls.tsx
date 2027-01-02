import React from 'react';
import { ArrowUpDown, Check, GripVertical } from 'lucide-react';
import { GlideSelect } from '../ui/GlideSelect';

export interface SortOption<K extends string> {
  id: K;
  label: string;
}

/** Compact inline Sort dropdown powered by GlideSelect, matching Search/Filter controls in TodayRow. */
export function InlineSortButton<K extends string>({
  options,
  sortKey,
  onChangeSort,
  itemCount,
  triggerClassName = '',
}: {
  options: ReadonlyArray<SortOption<K>>;
  sortKey: K;
  onChangeSort: (key: K) => void;
  itemCount: number;
  triggerClassName?: string;
}) {
  if (itemCount === 0) return null;
  const activeLabel = options.find((o) => o.id === sortKey)?.label ?? options[0]?.label ?? 'Sort';
  const isCustom = sortKey === (options[0]?.id ?? 'custom');

  return (
    <GlideSelect
      ariaLabel={`Sort: ${activeLabel}`}
      value={sortKey}
      onChange={(val) => onChangeSort(val as K)}
      options={options.map((opt) => ({ value: opt.id, label: opt.label }))}
      align="right"
      size="sm"
      radius={14}
      menuWidth={184}
      surfaceColor="#111117"
      highlightColor="rgba(255, 255, 255, 0.08)"
      accentColor="var(--color-accent-400, #f7b3ce)"
      textColor="#f4f4f5"
      className="shrink-0"
      triggerClassName={
        `${
          !isCustom
            ? '!bg-accent-500/20 !text-accent-300 !border-accent-500/40'
            : '!bg-white/[0.04] !text-white/70 hover:!text-white hover:!bg-white/[0.08] !border-white/[0.08]'
        } ${triggerClassName}`.trim()
      }
      iconTrigger={
        <>
          <ArrowUpDown className="w-3.5 h-3.5" strokeWidth={1.75} />
          {!isCustom && (
            <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-accent-400" />
          )}
        </>
      }
    />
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
