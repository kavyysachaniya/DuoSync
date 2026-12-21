// Tinder-style two-direction swipe row for the Skin Day/Night checklist.
// - Swipe Left  -> Mark Completed (sorts item to bottom so the next pending item slides up)
// - Swipe Right -> Remind Tomorrow (moves item to tomorrow's same-slot checklist without duplicates)
// Uses `touch-action: pan-y` so vertical scrolling stays smooth and never accidentally triggers a swipe.
import React, { useRef } from 'react';
import { motion, useMotionValue, useTransform } from 'motion/react';
import { Check, Clock, Star } from 'lucide-react';
import type { CareProduct } from '../../types';

const SWIPE_DISTANCE = 84;
const SWIPE_VELOCITY = 420;

interface SwipeableRoutineRowProps {
  product: CareProduct;
  done: boolean;
  isHighlight: boolean;
  fromYesterday: boolean;
  frequencyTag: string;
  readOnly: boolean;
  onToggleComplete: () => void;
  onRemindTomorrow: () => void;
}

function hapticTick() {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(12);
    }
  } catch {
    /* ignore */
  }
}

export const SwipeableRoutineRow: React.FC<SwipeableRoutineRowProps> = ({
  product,
  done,
  isHighlight,
  fromYesterday,
  frequencyTag,
  readOnly,
  onToggleComplete,
  onRemindTomorrow,
}) => {
  const x = useMotionValue(0);
  const crossedRef = useRef(false);
  const draggedRef = useRef(false);

  // Subtle card rotation & directional reveal opacity for Tinder-like feedback
  const rotate = useTransform(x, [-160, 0, 160], [-2.2, 0, 2.2]);
  const rightRevealOpacity = useTransform(x, [12, SWIPE_DISTANCE], [0, 1]);
  const leftRevealOpacity = useTransform(x, [-SWIPE_DISTANCE, -12], [1, 0]);
  const rightScale = useTransform(x, [16, SWIPE_DISTANCE], [0.85, 1]);
  const leftScale = useTransform(x, [-SWIPE_DISTANCE, -16], [1, 0.85]);

  return (
    <motion.div
      layout="position"
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="relative overflow-hidden select-none"
    >
      {/* Underlay action labels revealed during swipe */}
      {!readOnly && (
        <>
          <motion.div
            style={{ opacity: rightRevealOpacity }}
            aria-hidden="true"
            className="absolute inset-0 bg-amber-500/18 flex items-center justify-start pl-4 gap-2 pointer-events-none"
          >
            <motion.span
              style={{ scale: rightScale }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300"
            >
              <Clock className="w-4 h-4" />
              <span>Remind Tomorrow</span>
            </motion.span>
          </motion.div>

          <motion.div
            style={{ opacity: leftRevealOpacity }}
            aria-hidden="true"
            className="absolute inset-0 bg-emerald-500/18 flex items-center justify-end pr-4 gap-2 pointer-events-none"
          >
            <motion.span
              style={{ scale: leftScale }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300"
            >
              <Check className="w-4 h-4 stroke-[2.5]" />
              <span>{done ? 'Undo Done' : 'Completed'}</span>
            </motion.span>
          </motion.div>
        </>
      )}

      {/* Draggable foreground card */}
      <motion.div
        style={{ x: readOnly ? 0 : x, rotate: readOnly ? 0 : rotate, touchAction: 'pan-y' }}
        drag={readOnly ? false : 'x'}
        dragDirectionLock
        dragConstraints={{ left: -140, right: 140 }}
        dragElastic={0.45}
        dragSnapToOrigin
        dragTransition={{ bounceStiffness: 420, bounceDamping: 32 }}
        onDragStart={() => {
          draggedRef.current = false;
          crossedRef.current = false;
        }}
        onDrag={(_e, info) => {
          if (Math.abs(info.offset.x) > 8) draggedRef.current = true;
          const crossed = Math.abs(info.offset.x) >= SWIPE_DISTANCE;
          if (crossed && !crossedRef.current) {
            crossedRef.current = true;
            hapticTick();
          } else if (!crossed && crossedRef.current) {
            crossedRef.current = false;
          }
        }}
        onDragEnd={(_e, info) => {
          const offset = info.offset.x;
          const velocity = info.velocity.x;
          if (offset >= SWIPE_DISTANCE || (offset > 36 && velocity >= SWIPE_VELOCITY)) {
            if (!crossedRef.current) hapticTick();
            onRemindTomorrow();
          } else if (offset <= -SWIPE_DISTANCE || (offset < -36 && velocity <= -SWIPE_VELOCITY)) {
            if (!crossedRef.current) hapticTick();
            onToggleComplete();
          }
          // Let click handler know a swipe just finished so it doesn't double-toggle
          window.setTimeout(() => {
            draggedRef.current = false;
          }, 80);
        }}
        className="relative bg-black/95"
      >
        <button
          type="button"
          disabled={readOnly}
          onClick={() => {
            if (draggedRef.current || readOnly) return;
            onToggleComplete();
          }}
          className="w-full flex items-center justify-between gap-3 px-3.5 py-3 min-h-[58px] text-left hover:bg-white/[0.03] transition-colors cursor-pointer disabled:cursor-default"
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <span
              className={`w-6 h-6 rounded-lg border flex items-center justify-center transition-colors shrink-0 ${
                done
                  ? 'bg-emerald-500 border-emerald-400 text-zinc-950'
                  : 'bg-white/[0.04] border-white/20 text-transparent'
              }`}
            >
              <Check className="w-3.5 h-3.5 stroke-[3]" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <p
                  className={`text-sm font-semibold truncate ${
                    done ? 'text-zinc-400 line-through' : 'text-white'
                  }`}
                >
                  {product.name}
                </p>
                {fromYesterday && !done && (
                  <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/30 text-[9px] font-semibold uppercase tracking-wide text-amber-300">
                    From yesterday
                  </span>
                )}
              </div>
              <p className="text-[11px] text-zinc-500 truncate">
                {[product.brand || null, product.subCategory, frequencyTag].filter(Boolean).join(' · ')}
              </p>
            </div>
          </div>

          {isHighlight && (
            <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/35 text-[10px] font-semibold text-amber-300">
              <Star className="w-2.5 h-2.5 fill-amber-300" />
              Highlight
            </span>
          )}
        </button>
      </motion.div>
    </motion.div>
  );
};
