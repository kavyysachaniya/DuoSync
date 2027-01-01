// Compact floating circular upload progress indicator docked bottom-right just above the mobile bottom navbar pill.
import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, Check, RotateCcw, X } from 'lucide-react';
import { useDatesUploadQueue } from '../../state/datesUploadQueue';
import { spring } from '../../design/motion';

export const FloatingUploadIndicator: React.FC = () => {
  const { items, justFinished, retryItem, dismissItem, dismissAllFailed } = useDatesUploadQueue();
  const [expanded, setExpanded] = useState(false);

  React.useEffect(() => {
    if (items.length === 0) setExpanded(false);
  }, [items.length]);

  const activeItems = items.filter((i) => i.status === 'pending' || i.status === 'uploading');
  const failedItems = items.filter((i) => i.status === 'failed');
  const visible = items.length > 0 || justFinished;

  if (!visible) return null;

  const avgPct =
    activeItems.length > 0
      ? Math.round(activeItems.reduce((acc, it) => acc + it.pct, 0) / activeItems.length)
      : justFinished
        ? 100
        : 0;

  const radius = 19;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (avgPct / 100) * circumference;

  return (
    <div className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] right-4 sm:bottom-6 sm:right-6 z-[49] flex flex-col items-end gap-2 pointer-events-none">
      <AnimatePresence>
        {expanded && items.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={spring.snappy}
            className="pointer-events-auto w-72 max-w-[calc(100vw-2rem)] rounded-[18px] bg-[#0A0A0F]/95 backdrop-blur-xl border border-white/12 shadow-2xl overflow-hidden"
          >
            <div className="px-3.5 py-2.5 border-b border-white/[0.07] flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white">
                {activeItems.length > 0
                  ? `Uploading ${activeItems.length} photo${activeItems.length === 1 ? '' : 's'}`
                  : `${failedItems.length} upload${failedItems.length === 1 ? '' : 's'} failed`}
              </span>
              <div className="flex items-center gap-1.5">
                {failedItems.length > 0 && (
                  <button
                    type="button"
                    onClick={dismissAllFailed}
                    className="text-[10px] font-medium text-zinc-400 hover:text-white px-1.5 py-0.5 rounded-md cursor-pointer"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  aria-label="Collapse upload queue"
                  className="w-6 h-6 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="max-h-56 overflow-y-auto divide-y divide-white/[0.06]">
              {items.map((it) => (
                <div key={it.localId} className="px-3 py-2 flex items-center gap-2.5">
                  <img
                    src={it.previewUrl}
                    alt={it.file.name}
                    className="w-9 h-9 rounded-lg object-cover bg-zinc-900 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-medium text-white truncate">{it.file.name}</p>
                    <p className="text-[10px] text-zinc-400 truncate">
                      {it.status === 'failed'
                        ? it.error || 'Upload failed'
                        : it.status === 'uploading'
                          ? `${it.targetLabel} · ${it.pct}%`
                          : `${it.targetLabel} · Queued`}
                    </p>
                    {it.status !== 'failed' && (
                      <div className="mt-1 h-1 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-accent-400 transition-[width] duration-200"
                          style={{ width: `${Math.max(4, it.pct)}%` }}
                        />
                      </div>
                    )}
                  </div>
                  {it.status === 'failed' && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => retryItem(it.localId)}
                        aria-label={`Retry ${it.file.name}`}
                        className="w-7 h-7 rounded-full bg-accent-500/15 hover:bg-accent-500/25 border border-accent-400/35 text-accent-300 flex items-center justify-center cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => dismissItem(it.localId)}
                        aria-label={`Dismiss ${it.file.name}`}
                        className="w-7 h-7 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <motion.button
        type="button"
        initial={{ scale: 0.7, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.7, opacity: 0 }}
        transition={spring.snappy}
        onClick={() => items.length > 0 && setExpanded((e) => !e)}
        aria-label={
          activeItems.length > 0
            ? `Uploading photos (${avgPct}%)`
            : failedItems.length > 0
              ? `${failedItems.length} failed uploads`
              : 'Uploads complete'
        }
        className="pointer-events-auto relative w-12 h-12 rounded-full bg-[#0A0A0F]/95 backdrop-blur-xl border border-white/15 shadow-2xl flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
      >
        <svg className="absolute inset-0 w-12 h-12 -rotate-90" viewBox="0 0 48 48" aria-hidden="true">
          <circle
            cx="24"
            cy="24"
            r={radius}
            fill="none"
            stroke="rgba(255,255,255,0.1)"
            strokeWidth="3"
          />
          <circle
            cx="24"
            cy="24"
            r={radius}
            fill="none"
            stroke={
              failedItems.length > 0 && activeItems.length === 0
                ? '#fb7185'
                : justFinished && activeItems.length === 0
                  ? '#34d399'
                  : 'var(--color-accent-400, #93c5fd)'
            }
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={failedItems.length > 0 && activeItems.length === 0 ? 0 : dashOffset}
            className="transition-[stroke-dashoffset] duration-200"
          />
        </svg>

        {activeItems.length > 0 ? (
          <span className="text-[11px] font-mono font-bold text-white tabular-nums">
            {activeItems.length}
          </span>
        ) : failedItems.length > 0 ? (
          <AlertCircle className="w-4.5 h-4.5 text-rose-400" />
        ) : (
          <Check className="w-4.5 h-4.5 text-emerald-400 stroke-[2.5]" />
        )}
      </motion.button>
    </div>
  );
};
