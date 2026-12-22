import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, Check } from 'lucide-react';
import { tween } from '../../design/motion';

// ── Badge ──────────────────────────────────────────────────────────────────
export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const TONES: Record<Tone, string> = {
  neutral: 'bg-white/[0.06] text-zinc-300 border-white/10',
  success: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
  warning: 'bg-amber-500/10 text-amber-300 border-amber-500/25',
  danger: 'bg-rose-500/10 text-rose-300 border-rose-500/25',
  info: 'bg-sky-500/10 text-sky-300 border-sky-500/25',
};

export const Badge: React.FC<{ tone?: Tone; children: React.ReactNode; className?: string }> = ({ tone = 'neutral', children, className = '' }) => (
  <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold leading-none whitespace-nowrap ${TONES[tone]} ${className}`}>
    {children}
  </span>
);

// ── Skeleton ───────────────────────────────────────────────────────────────
export const Skeleton: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`rounded-2xl bg-white/[0.05] motion-safe:animate-pulse ${className}`} aria-hidden />
);

// ── Inline message ─────────────────────────────────────────────────────────
export const InlineError: React.FC<{ message?: string | null }> = ({ message }) =>
  message ? (
    <div role="alert" className="flex items-start gap-2 rounded-2xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-3 text-[13px] leading-relaxed text-rose-200">
      <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden />
      <span className="min-w-0 text-pretty">{message}</span>
    </div>
  ) : null;

// ── Toasts ─────────────────────────────────────────────────────────────────
interface ToastItem {
  id: number;
  text: string;
  tone: 'success' | 'error' | 'info';
}
const ToastContext = createContext<(text: string, tone?: 'success' | 'error' | 'info') => void>(() => {});
export const useToast = () => useContext(ToastContext);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((text: string, tone: 'success' | 'error' | 'info' = 'success') => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev.slice(-2), { id, text, tone }]);
    window.setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), tone === 'error' ? 4500 : 2400);
  }, []);
  const value = useMemo(() => push, [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 top-0 z-[110] flex flex-col items-center gap-2 px-4 pt-[max(0.75rem,env(safe-area-inset-top,0px))]"
        aria-live="polite"
      >
        <AnimatePresence initial={false}>
          {items.map((t) => (
            <motion.div
              key={t.id}
              layout="position"
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0, transition: tween.base }}
              exit={{ opacity: 0, y: -8, transition: tween.fast }}
              className={`pointer-events-auto flex max-w-[min(92vw,420px)] items-start gap-2 rounded-2xl px-4 py-2.5 text-[13px] font-medium shadow-xl ${
                t.tone === 'error'
                  ? 'bg-rose-500 text-white'
                  : t.tone === 'info'
                    ? 'bg-zinc-900/95 text-white border border-white/15 backdrop-blur-xl'
                    : 'bg-white text-zinc-950'
              }`}
            >
              {t.tone === 'error' ? (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              ) : t.tone === 'info' ? (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-accent-300" />
              ) : (
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" strokeWidth={3} />
              )}
              <span className="min-w-0 text-pretty">{t.text}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
};
