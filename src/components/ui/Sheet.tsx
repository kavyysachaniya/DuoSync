import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, animate, motion, useMotionValue } from 'motion/react';
import { X } from 'lucide-react';
import { backdrop, sheetVariants, spring } from '../../design/motion';
import { useIsDesktop, useReduced, useScrollLock } from '../../design/hooks';
import { useBackLayer } from '../../design/backStack';

interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  eyebrow?: string;
  description?: string;
  children: React.ReactNode;
  /** Pinned under the scrolling content (primary actions). */
  footer?: React.ReactNode;
  size?: 'md' | 'lg' | 'full';
  /** Keep closed on backdrop tap, e.g. while a request is in flight. */
  dismissible?: boolean;
  /** Optional control placed cleanly beside the close button in the top header. */
  headerAction?: React.ReactNode;
}

const WIDTH = { md: 'sm:max-w-md', lg: 'sm:max-w-xl', full: 'sm:max-w-3xl' } as const;

/** Open sheets, oldest first, so Esc only closes the one on top. */
const openStack: string[] = [];

/**
 * One presentation for every dialog: a bottom sheet on phones, a centred card from 640px up.
 * Scrolls internally, respects safe areas and the on-screen keyboard (dvh), closes with Esc or a backdrop tap.
 */
export const Sheet: React.FC<SheetProps> = ({
  open,
  onClose,
  title,
  eyebrow,
  description,
  children,
  footer,
  size = 'md',
  dismissible = true,
  headerAction,
}) => {
  const isDesktop = useIsDesktop();
  const reduced = useReduced();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const dragY = useMotionValue(0);
  const touchSwipeRef = useRef<{ x0: number; y0: number; active: boolean } | null>(null);
  useScrollLock(open);
  useBackLayer(open, onClose, dismissible);

  useEffect(() => {
    dragY.set(0);
    touchSwipeRef.current = null;
  }, [open, dragY]);

  // Kept in a ref so a parent re-render (e.g. a background sync) never re-runs the effect and steals input focus.
  const latest = useRef({ onClose, dismissible });
  latest.current = { onClose, dismissible };

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    openStack.push(titleId);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openStack[openStack.length - 1] === titleId && latest.current.dismissible) latest.current.onClose();
    };
    document.addEventListener('keydown', onKey);
    const t = window.setTimeout(() => {
      if (!panelRef.current?.contains(document.activeElement)) panelRef.current?.focus({ preventScroll: true });
    }, 30);
    return () => {
      const idx = openStack.indexOf(titleId);
      if (idx !== -1) openStack.splice(idx, 1);
      document.removeEventListener('keydown', onKey);
      window.clearTimeout(t);
      previous?.focus?.({ preventScroll: true });
    };
  }, [open, titleId]);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-6" role="presentation">
          <motion.div
            variants={backdrop}
            initial="hidden"
            animate="show"
            exit="exit"
            className={`absolute inset-0 bg-black/72 ${reduced ? '' : 'backdrop-blur-[6px]'}`}
            onClick={dismissible ? onClose : undefined}
          />
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            style={!isDesktop ? { y: dragY } : undefined}
            variants={sheetVariants(isDesktop, reduced)}
            initial="hidden"
            animate="show"
            exit="exit"
            className={`relative w-full ${WIDTH[size]} max-h-[92dvh] sm:max-h-[88dvh] flex flex-col rounded-t-[28px] sm:rounded-[28px] bg-[#0A0A0F] border border-white/10 text-zinc-100 shadow-2xl outline-none overflow-hidden will-change-transform`}
          >
            <div
              onTouchStart={(e) => {
                if (isDesktop || !dismissible || reduced || e.touches.length !== 1) return;
                touchSwipeRef.current = { x0: e.touches[0].clientX, y0: e.touches[0].clientY, active: true };
              }}
              onTouchMove={(e) => {
                const s = touchSwipeRef.current;
                if (!s?.active || isDesktop || !dismissible || e.touches.length !== 1) return;
                const dy = e.touches[0].clientY - s.y0;
                const dx = Math.abs(e.touches[0].clientX - s.x0);
                if (dy > 8 && dy > dx * 1.1) dragY.set(dy);
              }}
              onTouchEnd={() => {
                const s = touchSwipeRef.current;
                touchSwipeRef.current = null;
                if (!s?.active) return;
                if (dragY.get() > 76 && dismissible) {
                  dragY.set(0);
                  onClose();
                } else {
                  animate(dragY, 0, spring.swipe);
                }
              }}
              onTouchCancel={() => {
                touchSwipeRef.current = null;
                animate(dragY, 0, spring.swipe);
              }}
            >
              <div className="sm:hidden mx-auto mt-2.5 h-1 w-9 rounded-full bg-white/15 shrink-0" aria-hidden />
              <header className="shrink-0 flex items-start justify-between gap-3 px-5 pt-4 pb-3">
              <div className="min-w-0 flex-1">
                {eyebrow && <p className="text-[11px] font-semibold uppercase tracking-wider text-accent-400">{eyebrow}</p>}
                <h2 id={titleId} className="text-lg sm:text-xl font-semibold text-white text-balance leading-snug">
                  {title}
                </h2>
                {description && <p className="mt-1 text-sm text-zinc-400 leading-relaxed text-pretty">{description}</p>}
              </div>
              <div className="flex items-center gap-1 shrink-0 -mr-2 -mt-1">
                {headerAction}
                {dismissible && (
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close"
                    className="w-11 h-11 shrink-0 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                )}
              </div>
            </header>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-5 pb-5 space-y-4">{children}</div>
            {footer && (
              <footer className="shrink-0 border-t border-white/10 bg-[#0A0A0F] px-3.5 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom,0px))]">
                {footer}
              </footer>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
};
