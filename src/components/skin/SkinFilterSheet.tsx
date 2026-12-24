import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { spring } from '../../design/motion';
import { useBackLayer } from '../../design/backStack';
import { useScrollLock } from '../../design/hooks';
import type { SkinRoutineFilter, SkinStockFilter } from '../../../shared/filters';

interface SkinFilterSheetProps {
  isOpen: boolean;
  onClose: () => void;
  routineFilter: SkinRoutineFilter;
  stockFilter: SkinStockFilter;
  onApply: (routine: SkinRoutineFilter, stock: SkinStockFilter) => void;
  onReset: () => void;
}

const ROUTINE_OPTIONS: ReadonlyArray<{ id: SkinRoutineFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'am', label: 'Morning' },
  { id: 'pm', label: 'Night' },
  { id: 'both', label: 'AM & PM' },
  { id: 'weekly', label: 'Weekly' },
];

const STOCK_OPTIONS: ReadonlyArray<{ id: SkinStockFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'in_use', label: 'In Use' },
  { id: 'sealed', label: 'Has Backup' },
  { id: 'low', label: 'No Backup' },
  { id: 'expiring', label: 'Expiring Soon' },
];

export const SkinFilterSheet: React.FC<SkinFilterSheetProps> = ({
  isOpen,
  onClose,
  routineFilter,
  stockFilter,
  onApply,
  onReset,
}) => {
  const [tempRoutine, setTempRoutine] = useState<SkinRoutineFilter>(routineFilter);
  const [tempStock, setTempStock] = useState<SkinStockFilter>(stockFilter);

  useBackLayer(isOpen, onClose);
  useScrollLock(isOpen);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (isOpen) {
      setTempRoutine(routineFilter);
      setTempStock(stockFilter);
    }
  }, [isOpen, routineFilter, stockFilter]);

  const handleApply = () => {
    onApply(tempRoutine, tempStock);
    onClose();
  };

  const handleReset = () => {
    setTempRoutine('all');
    setTempStock('all');
    onReset();
    onClose();
  };

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Filter care products"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0"
          />

          <motion.div
            initial={{ y: '100%', opacity: 0.5 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '100%', opacity: 0 }}
            transition={spring.sheet}
            className="relative z-10 w-full max-w-md rounded-t-[28px] sm:rounded-[28px] bg-[#0E0E13] border border-white/[0.12] p-5 sm:p-6 space-y-5 max-h-[85vh] overflow-y-auto no-scrollbar shadow-2xl"
          >
            <div
              onTouchStart={(e) => {
                if (e.touches.length === 1) (e.currentTarget as HTMLDivElement).dataset.sy = String(e.touches[0].clientY);
              }}
              onTouchEnd={(e) => {
                const startY = Number((e.currentTarget as HTMLDivElement).dataset.sy || 0);
                delete (e.currentTarget as HTMLDivElement).dataset.sy;
                if (startY && (e.changedTouches[0]?.clientY ?? 0) - startY > 68) onClose();
              }}
              className="flex items-center justify-between pb-1 border-b border-white/[0.06]"
            >
              <div>
                <h3 className="text-base font-semibold text-white">Filter Products</h3>
                <p className="text-xs text-white/60 mt-0.5">Filter by routine and bottle stock</p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-white/60 hover:text-white flex items-center justify-center transition-colors"
                aria-label="Close filter sheet"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <span className="text-[11px] font-semibold text-white/50 uppercase tracking-wider block">
                Routine
              </span>
              <div className="flex flex-wrap gap-1.5">
                {ROUTINE_OPTIONS.map((opt) => {
                  const selected = tempRoutine === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTempRoutine(opt.id)}
                      className={`min-h-[32px] px-3.5 rounded-full text-xs font-medium transition-all active:scale-95 ${
                        selected
                          ? 'bg-accent-500 text-zinc-950 font-semibold shadow-sm shadow-accent-500/20'
                          : 'bg-white/[0.04] text-white/60 hover:text-white border border-white/[0.08]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-[11px] font-semibold text-white/50 uppercase tracking-wider block">
                Bottle Stock
              </span>
              <div className="flex flex-wrap gap-1.5">
                {STOCK_OPTIONS.map((opt) => {
                  const selected = tempStock === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTempStock(opt.id)}
                      className={`min-h-[32px] px-3.5 rounded-full text-xs font-medium transition-all active:scale-95 ${
                        selected
                          ? 'bg-accent-500 text-zinc-950 font-semibold shadow-sm shadow-accent-500/20'
                          : 'bg-white/[0.04] text-white/60 hover:text-white border border-white/[0.08]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t border-white/[0.06] flex items-center gap-3">
              <button
                type="button"
                onClick={handleReset}
                className="flex-1 min-h-[44px] rounded-full bg-white/[0.06] hover:bg-white/[0.1] text-white/70 hover:text-white text-xs font-semibold transition-colors"
              >
                Reset
              </button>
              <button
                type="button"
                onClick={handleApply}
                className="flex-2 min-h-[44px] rounded-full bg-white hover:bg-white/90 text-zinc-950 text-xs font-semibold transition-all shadow-lg active:scale-95"
              >
                Apply Filters
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
};
