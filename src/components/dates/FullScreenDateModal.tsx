// Reusable iOS/Instagram-style full-screen overlay for Memories, Upcoming Dates, and Date Ideas.
// Stages focus with a soft dimmed/blurred backdrop and expands smoothly using spring physics.
// Supports consistent Back button, hardware Back, Escape, and non-conflicting right-swipe back navigation.
import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, animate, motion, useMotionValue, useTransform } from 'motion/react';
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

const SWIPE_CONFLICT_SELECTOR =
  '[data-carousel="true"], .snap-x, [data-no-swipe-back="true"], input, textarea, select, [contenteditable="true"]';

function hasHorizontalScrollAncestor(target: HTMLElement | null, boundary: HTMLElement | null): boolean {
  let el: HTMLElement | null = target;
  while (el && el !== boundary) {
    if (el.scrollWidth > el.clientWidth + 6 && el.scrollLeft > 2) return true;
    el = el.parentElement;
  }
  return false;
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

  const panelRef = useRef<HTMLDivElement>(null);
  const swipeX = useMotionValue(0);
  const backdropDim = useTransform(swipeX, [0, 260], [1, 0.25]);
  const gestureRef = useRef<{
    x0: number;
    y0: number;
    t0: number;
    axis: 'undecided' | 'horizontal' | 'ignored';
    edgeStart: boolean;
  } | null>(null);

  useEffect(() => {
    swipeX.set(0);
    gestureRef.current = null;
  }, [open, title, swipeX]);

  useEffect(() => {
    if (!open || !dismissible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, dismissible, onClose]);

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
            style={{ opacity: backdropDim }}
            className={`absolute inset-0 bg-black/75 ${reduced ? '' : 'backdrop-blur-[6px]'}`}
            aria-hidden="true"
          />

          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            style={{ x: swipeX }}
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 14 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 10 }}
            transition={spring.expand}
            onTouchStart={(e) => {
              if (!dismissible || reduced || e.touches.length !== 1) {
                gestureRef.current = null;
                return;
              }
              const touch = e.touches[0];
              const target = e.target as HTMLElement | null;
              const edgeStart = touch.clientX <= 28;
              const inConflict =
                !edgeStart &&
                (Boolean(target?.closest(SWIPE_CONFLICT_SELECTOR)) ||
                  hasHorizontalScrollAncestor(target, panelRef.current));
              gestureRef.current = {
                x0: touch.clientX,
                y0: touch.clientY,
                t0: Date.now(),
                axis: inConflict ? 'ignored' : 'undecided',
                edgeStart,
              };
            }}
            onTouchMove={(e) => {
              const g = gestureRef.current;
              if (!g || g.axis === 'ignored' || !dismissible || e.touches.length !== 1) return;
              const dx = e.touches[0].clientX - g.x0;
              const dy = e.touches[0].clientY - g.y0;
              if (g.axis === 'undecided') {
                if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
                const clearHorizontal = dx > 0 && (g.edgeStart ? dx > Math.abs(dy) * 0.9 : dx > Math.abs(dy) * 1.45);
                if (clearHorizontal) {
                  g.axis = 'horizontal';
                } else {
                  g.axis = 'ignored';
                  return;
                }
              }
              if (g.axis === 'horizontal') {
                swipeX.set(Math.max(0, dx * 0.92));
              }
            }}
            onTouchEnd={(e) => {
              const g = gestureRef.current;
              gestureRef.current = null;
              if (!g || g.axis !== 'horizontal') {
                if (swipeX.get() !== 0) animate(swipeX, 0, spring.swipe);
                return;
              }
              const endX = e.changedTouches[0]?.clientX ?? g.x0;
              const dx = endX - g.x0;
              const dt = Math.max(1, Date.now() - g.t0);
              const vx = (dx / dt) * 1000;
              if (dx >= 92 || (dx >= 46 && vx >= 520)) {
                animate(swipeX, 0, { duration: 0.12 });
                onClose();
              } else {
                animate(swipeX, 0, spring.swipe);
              }
            }}
            onTouchCancel={() => {
              gestureRef.current = null;
              if (swipeX.get() !== 0) animate(swipeX, 0, spring.swipe);
            }}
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
