// Reusable iOS/Instagram-style full-screen overlay for Memories, Upcoming Dates, and Date Ideas.
// Stages focus with a soft dimmed/blurred backdrop and expands smoothly using spring physics.
import React from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft } from 'lucide-react';
import { useBackLayer } from '../../design/backStack';
import { useReduced, useScrollLock } from '../../design/hooks';
import { backdrop, spring } from '../../design/motion';

interface FullScreenDateModalProps {
  open: boolean;
  onClose: () => void;
  dismissible?: boolean;
  eyebrow?: string;
  title: string;
  subtitle?: string;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}

export const FullScreenDateModal: React.FC<FullScreenDateModalProps> = ({
  open,
  onClose,
  dismissible = true,
  eyebrow,
  title,
  subtitle,
  headerAction,
  children,
}) => {
  const reduced = useReduced();
  useScrollLock(open);
  useBackLayer(open && dismissible, onClose);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50" role="presentation">
          {/* Staged Focus Backdrop */}
          <motion.div
            variants={backdrop}
            initial="hidden"
            animate="show"
            exit="exit"
            className={`absolute inset-0 bg-black/75 ${reduced ? '' : 'backdrop-blur-[6px]'}`}
            aria-hidden="true"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 14 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 10 }}
            transition={spring.expand}
            className="relative w-full h-full bg-black text-zinc-100 flex flex-col origin-center will-change-transform"
          >
            {/* Sticky Top Bar */}
            <header className="shrink-0 sticky top-0 z-20 border-b border-white/[0.08] bg-black/90 backdrop-blur-xl pt-[env(safe-area-inset-top,0px)]">
              <div className="max-w-2xl mx-auto px-3 sm:px-5 h-16 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    disabled={!dismissible}
                    onClick={onClose}
                    aria-label="Back"
                    className="w-11 h-11 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-white flex items-center justify-center shrink-0 transition-colors active:scale-95 cursor-pointer disabled:opacity-45"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div className="min-w-0">
                    {eyebrow && (
                      <span className="block text-[10px] font-semibold uppercase tracking-wider text-accent-400 truncate">
                        {eyebrow}
                      </span>
                    )}
                    <h2 className="text-base sm:text-lg font-bold font-display text-white truncate">
                      {title}
                    </h2>
                    {subtitle && (
                      <p className="text-[11px] text-zinc-400 truncate">{subtitle}</p>
                    )}
                  </div>
                </div>

                {headerAction && <div className="shrink-0">{headerAction}</div>}
              </div>
            </header>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain">
              <div className="max-w-2xl mx-auto px-4 sm:px-6 pt-5 pb-[calc(3.5rem+env(safe-area-inset-bottom,0px))] space-y-5">
                {children}
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
};
