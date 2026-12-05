import React, { useEffect, useRef } from 'react';

export interface TrendBarItem {
  pct: number;
  hasValue: boolean;
  valueLabel: string;
}

interface ScrollableTrendBarsProps {
  title: string;
  goalText: string;
  dates: string[];
  selectedDate: string;
  selectionSource: 'top' | 'bar';
  selectionSeq: number;
  readOnly: boolean;
  activeBarClass: string;
  filledBarClass: string;
  emptyBarClass?: string;
  minBarPct?: number;
  getEntry: (dateStr: string) => TrendBarItem;
  onSelectDate: (dateStr: string) => void;
}

/**
 * Horizontally scrollable bar history showing 7 days per viewport width.
 * Auto-aligns horizontally when a date is chosen from the top date strip or calendar.
 * In partner view (readOnly), displays each day's recorded value above its bar.
 */
export const ScrollableTrendBars: React.FC<ScrollableTrendBarsProps> = ({
  title,
  goalText,
  dates,
  selectedDate,
  selectionSource,
  selectionSeq,
  readOnly,
  activeBarClass,
  filledBarClass,
  emptyBarClass = 'bg-zinc-800',
  minBarPct = 12,
  getEntry,
  onSelectDate,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const selectedBarRef = useRef<HTMLButtonElement | null>(null);
  const hasAlignedInitiallyRef = useRef(false);

  const alignToSelected = (behavior: ScrollBehavior, onlyIfOutOfView: boolean) => {
    const container = containerRef.current;
    const bar = selectedBarRef.current;
    if (!container || !bar || container.clientWidth === 0) return;

    const barLeft = bar.offsetLeft;
    const barRight = barLeft + bar.offsetWidth;
    const viewLeft = container.scrollLeft;
    const viewRight = viewLeft + container.clientWidth;

    if (onlyIfOutOfView && barLeft >= viewLeft - 2 && barRight <= viewRight + 2) {
      return;
    }

    // Align selectedDate as the rightmost (7th) bar of the 7-day window ending on selectedDate.
    const maxScroll = Math.max(0, container.scrollWidth - container.clientWidth);
    const targetLeft = Math.max(0, Math.min(maxScroll, barRight - container.clientWidth));
    container.scrollTo({ left: targetLeft, behavior });
  };

  useEffect(() => {
    const isInitial = !hasAlignedInitiallyRef.current;
    hasAlignedInitiallyRef.current = true;
    const behavior: ScrollBehavior = isInitial ? 'auto' : 'smooth';
    const onlyIfOutOfView = !isInitial && selectionSource === 'bar';

    const raf = requestAnimationFrame(() => {
      alignToSelected(behavior, onlyIfOutOfView);
    });
    return () => cancelAnimationFrame(raf);
  }, [selectedDate, dates.length, selectionSeq, selectionSource]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    let lastWidth = container.clientWidth;
    const observer = new ResizeObserver(() => {
      const nextWidth = container.clientWidth;
      if (nextWidth > 0 && nextWidth !== lastWidth) {
        lastWidth = nextWidth;
        alignToSelected('auto', false);
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [selectedDate]);

  return (
    <div
      className={`flex-1 ${readOnly ? 'min-h-[68px]' : 'min-h-[56px]'} flex flex-col gap-1 pt-1.5 border-t border-white/6`}
    >
      <div className="flex items-center justify-between text-[10px] text-zinc-400">
        <span>{title}</span>
        <span className="font-mono">{goalText}</span>
      </div>
      <div
        ref={containerRef}
        className="flex-1 min-h-0 flex items-stretch gap-1 overflow-x-auto no-scrollbar snap-x"
      >
        {dates.map((dStr) => {
          const { pct, hasValue, valueLabel } = getEntry(dStr);
          const dateObj = new Date(`${dStr}T12:00:00`);
          const dayLabel = dateObj.toLocaleDateString('en-US', { weekday: 'narrow' });
          const dayNum = dateObj.getDate();
          const isSelected = dStr === selectedDate;

          return (
            <button
              key={dStr}
              ref={isSelected ? selectedBarRef : null}
              type="button"
              onClick={() => onSelectDate(dStr)}
              aria-label={`${dStr}: ${valueLabel}`}
              className="snap-start w-[calc((100%-24px)/7)] shrink-0 flex min-h-0 flex-col items-center gap-0.5 group cursor-pointer"
            >
              {readOnly && (
                <span
                  className={`shrink-0 text-[9px] font-mono tabular-nums leading-none whitespace-nowrap ${
                    isSelected ? 'text-white font-bold' : hasValue ? 'text-zinc-300' : 'text-zinc-600'
                  }`}
                >
                  {valueLabel}
                </span>
              )}
              <div className="relative w-full flex-1 min-h-[24px] bg-zinc-900 rounded-md overflow-hidden">
                <div
                  className={`absolute inset-x-0.5 bottom-0.5 max-h-[calc(100%-4px)] rounded-[3px] transition-all ${
                    isSelected ? activeBarClass : hasValue ? filledBarClass : emptyBarClass
                  }`}
                  style={{ height: `${Math.max(minBarPct, pct)}%` }}
                />
              </div>
              <span
                className={`shrink-0 text-[9px] font-mono tabular-nums leading-none ${
                  isSelected ? 'text-white font-bold' : 'text-zinc-500'
                }`}
              >
                {dayLabel}
                <span className="text-[8px] opacity-65 ml-0.5">{dayNum}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
