// Silky Tinder-style two-direction swipe row for the Skin Day/Night checklist.
// - Swipe Left  -> Mark Completed (squash/pulse + SVG checkmark draw + secondary glow ring)
// - Swipe Right -> Remind Tomorrow (feathered edge-free slide-off exit, moved cleanly to bottom tray)
// Zero harsh edges, slow progressive soft-blur & frosted underlay reveal, origin-aware tap feedback.
import React, { useEffect, useRef, useState } from 'react';
import { animate, motion, useMotionValue, useTransform } from 'motion/react';
import { Check, Clock, Star } from 'lucide-react';
import type { CareProduct } from '../../types';
import { spring } from '../../design/motion';
import { useReduced } from '../../design/hooks';
import { AnimatedCheck } from '../ui/AnimatedCheck';

const SWIPE_DISTANCE = 88;
const SWIPE_VELOCITY = 400;

interface SwipeableRoutineRowProps {
  product: CareProduct;
  done: boolean;
  isHighlight: boolean;
  fromYesterday: boolean;
  frequencyTag: string;
  readOnly: boolean;
  index?: number;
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
  index = 0,
  onToggleComplete,
  onRemindTomorrow,
}) => {
  const reduced = useReduced();
  const x = useMotionValue(0);
  const crossedRef = useRef(false);
  const draggedRef = useRef(false);
  const actingRef = useRef(false);
  const timersRef = useRef<number[]>([]);
  const [pulseDone, setPulseDone] = useState(false);
  const [isSwiping, setIsSwiping] = useState(false);
  const [tapOrigin, setTapOrigin] = useState('50% 50%');

  useEffect(() => () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  // Slow progressive reveal + slow soft-blur depth as card glides horizontally (never tilts, no harsh cut edges)
  const rightBgOpacity = useTransform(x, [0, 22, 68, SWIPE_DISTANCE * 1.3], [0, 0.08, 0.55, 1]);
  const leftBgOpacity = useTransform(x, [-SWIPE_DISTANCE * 1.3, -68, -22, 0], [1, 0.55, 0.08, 0]);
  const cardBlur = useTransform(
    x,
    [-145, -105, -55, -20, 0, 20, 55, 105, 145],
    ['blur(9px)', 'blur(5.5px)', 'blur(1.8px)', 'blur(0.35px)', 'blur(0px)', 'blur(0.35px)', 'blur(1.8px)', 'blur(5.5px)', 'blur(9px)']
  );
  const cardFade = useTransform(x, [-145, -75, 0, 75, 145], [0.58, 0.88, 1, 0.88, 0.58]);
  const frostVeilOpacity = useTransform(
    x,
    [-140, -65, -18, 0, 18, 65, 140],
    [0.95, 0.45, 0.08, 0, 0.08, 0.45, 0.95]
  );
  const rightScale = useTransform(x, [16, 65, SWIPE_DISTANCE * 1.3], [0.78, 0.96, 1.05]);
  const leftScale = useTransform(x, [-SWIPE_DISTANCE * 1.3, -65, -16], [1.05, 0.96, 0.78]);
  const rightX = useTransform(x, [0, 70, SWIPE_DISTANCE * 1.2], [-14, -2, 2]);
  const leftX = useTransform(x, [-SWIPE_DISTANCE * 1.2, -70, 0], [-2, 2, 14]);
  const arcY = useTransform(x, [-120, 0, 120], [-1.5, 0, -1.5]);

  const snapHome = () => {
    animate(x, 0, {
      ...spring.swipe,
      onComplete: () => setIsSwiping(false),
    });
  };

  const triggerComplete = () => {
    setPulseDone(true);
    onToggleComplete();
    timersRef.current.push(window.setTimeout(() => setPulseDone(false), 340));
  };

  const finishSwipeRight = async () => {
    if (actingRef.current) return;
    actingRef.current = true;
    if (!reduced) {
      await animate(x, 380, { duration: 0.24, ease: [0.22, 1, 0.36, 1] });
    }
    setIsSwiping(false);
    onRemindTomorrow();
    actingRef.current = false;
  };

  const finishSwipeLeft = () => {
    if (actingRef.current) return;
    actingRef.current = true;
    triggerComplete();
    snapHome();
    timersRef.current.push(
      window.setTimeout(() => {
        actingRef.current = false;
      }, 200)
    );
  };

  const staggerDelay = reduced ? 0 : Math.min(index, 6) * 0.025;

  return (
    <motion.div
      layout="position"
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={
        reduced
          ? { opacity: 0 }
          : { opacity: 0, height: 0, filter: 'blur(6px)', transition: { duration: 0.24, ease: [0.22, 1, 0.36, 1] } }
      }
      transition={{
        layout: spring.swipe,
        opacity: { duration: 0.22, delay: staggerDelay },
        y: { duration: 0.24, delay: staggerDelay, ease: [0.22, 1, 0.36, 1] },
      }}
      className="relative rounded-2xl bg-[#0A0A0F] overflow-hidden select-none shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
    >
      {/* Underlay action tracks revealed slowly & softly behind the feathered sliding card */}
      {!readOnly && (
        <>
          <motion.div
            style={{ opacity: rightBgOpacity }}
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-r from-amber-500/20 via-amber-500/8 to-transparent backdrop-blur-lg flex items-center justify-start pl-4 gap-2 pointer-events-none"
          >
            <motion.span
              style={{ scale: rightScale, x: rightX }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/15 border border-amber-400/30 text-xs font-semibold text-amber-200 shadow-sm"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Remind Tomorrow</span>
            </motion.span>
          </motion.div>

          <motion.div
            style={{ opacity: leftBgOpacity }}
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-l from-emerald-500/20 via-emerald-500/8 to-transparent backdrop-blur-lg flex items-center justify-end pr-4 gap-2 pointer-events-none"
          >
            <motion.span
              style={{ scale: leftScale, x: leftX }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-400/15 border border-emerald-400/30 text-xs font-semibold text-emerald-200 shadow-sm"
            >
              <Check className="w-3.5 h-3.5 stroke-[2.6]" />
              <span>{done ? 'Undo Done' : 'Completed'}</span>
            </motion.span>
          </motion.div>
        </>
      )}

      {/* Draggable foreground surface — feathered edges when swiped so zero hard vertical seams appear */}
      <motion.div
        style={{
          x: readOnly ? 0 : x,
          y: readOnly || reduced ? 0 : arcY,
          touchAction: 'pan-y',
          transformOrigin: tapOrigin,
          ...(isSwiping && !reduced
            ? {
                maskImage: 'linear-gradient(to right, transparent 0%, black 22px, black calc(100% - 22px), transparent 100%)',
                WebkitMaskImage: 'linear-gradient(to right, transparent 0%, black 22px, black calc(100% - 22px), transparent 100%)',
              }
            : {}),
        }}
        animate={
          pulseDone && !reduced
            ? { scaleX: [1, 0.985, 1.015, 1], scaleY: [1, 1.02, 0.99, 1] }
            : { scaleX: 1, scaleY: 1 }
        }
        transition={spring.squash}
        drag={readOnly ? false : 'x'}
        dragDirectionLock
        dragConstraints={{ left: -140, right: 140 }}
        dragElastic={{ left: 0.35, right: 0.5 }}
        onDragStart={() => {
          draggedRef.current = false;
          crossedRef.current = false;
          setIsSwiping(true);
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
          if (offset >= SWIPE_DISTANCE || (offset > 38 && velocity >= SWIPE_VELOCITY)) {
            if (!crossedRef.current) hapticTick();
            void finishSwipeRight();
          } else if (offset <= -SWIPE_DISTANCE || (offset < -38 && velocity <= -SWIPE_VELOCITY)) {
            if (!crossedRef.current) hapticTick();
            finishSwipeLeft();
          } else {
            snapHome();
          }
          timersRef.current.push(
            window.setTimeout(() => {
              draggedRef.current = false;
            }, 90)
          );
        }}
        className="relative rounded-2xl bg-[#0A0A0F]/95 border border-white/[0.08] will-change-transform flex items-center"
      >
        {/* Slow progressive frosted-blur glass veil over moving surface */}
        {!readOnly && (
          <motion.div
            style={{ opacity: frostVeilOpacity }}
            aria-hidden="true"
            className="absolute inset-0 rounded-2xl bg-white/[0.035] backdrop-blur-lg pointer-events-none z-10"
          />
        )}
        <motion.button
          type="button"
          role="checkbox"
          aria-checked={done}
          disabled={readOnly}
          onPointerDown={(e) => {
            if (readOnly || reduced) return;
            const rect = e.currentTarget.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              const px = Math.round(((e.clientX - rect.left) / rect.width) * 100);
              const py = Math.round(((e.clientY - rect.top) / rect.height) * 100);
              setTapOrigin(`${Math.max(0, Math.min(100, px))}% ${Math.max(0, Math.min(100, py))}%`);
            }
          }}
          style={readOnly || reduced ? undefined : { filter: cardBlur, opacity: cardFade }}
          onClick={() => {
            if (draggedRef.current || readOnly || actingRef.current) return;
            triggerComplete();
          }}
          className="flex-1 min-w-0 flex items-center justify-between gap-3 px-3.5 py-3 min-h-[60px] text-left hover:bg-white/[0.03] active:bg-white/[0.05] transition-colors cursor-pointer disabled:cursor-default will-change-[filter,opacity]"
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <span className="relative shrink-0">
              <motion.span
                animate={done && !reduced ? { scale: [1, 1.2, 0.96, 1] } : { scale: 1 }}
                transition={spring.pulse}
                className={`w-6 h-6 rounded-lg border flex items-center justify-center transition-colors duration-200 ${
                  done
                    ? 'bg-emerald-500 border-emerald-400 text-zinc-950'
                    : 'bg-white/[0.04] border-white/20 text-transparent'
                }`}
              >
                {done && <AnimatedCheck checked className="w-3.5 h-3.5" strokeWidth={2.8} />}
              </motion.span>
              {pulseDone && !reduced && (
                <motion.span
                  initial={{ scale: 0.7, opacity: 0.65 }}
                  animate={{ scale: 1.85, opacity: 0 }}
                  transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                  className="absolute inset-0 rounded-lg ring-2 ring-emerald-400/70 pointer-events-none"
                  aria-hidden="true"
                />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <p
                  className={`text-sm font-semibold truncate transition-colors duration-200 ${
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
        </motion.button>
      </motion.div>
    </motion.div>
  );
};
