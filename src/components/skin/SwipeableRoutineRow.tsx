// Silky Tinder-style two-direction swipe row for the Skin Day/Night checklist.
// - Swipe Left  -> Mark Completed (pulse + SVG checkmark draw, then spring-glides to bottom so next item slides up)
// - Swipe Right -> Remind Tomorrow (clean slide-off exit right, remaining rows glide up seamlessly)
// Uses `touch-action: pan-y` + `dragDirectionLock` so vertical scrolling stays 100% smooth.
import React, { useEffect, useRef, useState } from 'react';
import { animate, motion, useMotionValue, useTransform } from 'motion/react';
import { Check, Clock, Star } from 'lucide-react';
import type { CareProduct } from '../../types';
import { spring } from '../../design/motion';
import { useReduced } from '../../design/hooks';
import { AnimatedCheck } from '../ui/AnimatedCheck';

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
  const reduced = useReduced();
  const x = useMotionValue(0);
  const crossedRef = useRef(false);
  const draggedRef = useRef(false);
  const actingRef = useRef(false);
  const timersRef = useRef<number[]>([]);
  const [pulseDone, setPulseDone] = useState(false);

  useEffect(() => () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  // Smooth directional slide feedback & soft-blue edge glow during swipe (zero rotation/tilt)
  const rightBgOpacity = useTransform(x, [0, SWIPE_DISTANCE * 1.15], [0, 1]);
  const leftBgOpacity = useTransform(x, [-SWIPE_DISTANCE * 1.15, 0], [1, 0]);
  const blueWashRightOpacity = useTransform(x, [6, 36, SWIPE_DISTANCE * 1.2], [0, 0.45, 0.9]);
  const blueWashLeftOpacity = useTransform(x, [-SWIPE_DISTANCE * 1.2, -36, -6], [0.9, 0.45, 0]);
  const blueRimOpacity = useTransform(x, [-110, -8, 0, 8, 110], [0.9, 0.2, 0, 0.2, 0.9]);
  const rightScale = useTransform(x, [10, SWIPE_DISTANCE, SWIPE_DISTANCE * 1.35], [0.85, 1, 1.06]);
  const leftScale = useTransform(x, [-SWIPE_DISTANCE * 1.35, -SWIPE_DISTANCE, -10], [1.06, 1, 0.85]);
  const rightX = useTransform(x, [0, SWIPE_DISTANCE], [-8, 0]);
  const leftX = useTransform(x, [-SWIPE_DISTANCE, 0], [0, 8]);

  const snapHome = () => {
    animate(x, 0, spring.swipe);
  };

  const triggerComplete = () => {
    setPulseDone(true);
    onToggleComplete();
    timersRef.current.push(window.setTimeout(() => setPulseDone(false), 320));
  };

  const finishSwipeRight = async () => {
    if (actingRef.current) return;
    actingRef.current = true;
    if (!reduced) {
      await animate(x, 380, { duration: 0.19, ease: [0.32, 0.72, 0, 1] });
    }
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
      }, 180)
    );
  };

  return (
    <motion.div
      layout="position"
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0, transition: { duration: 0.2, ease: [0.32, 0.72, 0, 1] } }}
      transition={{ layout: spring.swipe, opacity: { duration: 0.18 } }}
      className="relative rounded-2xl border border-white/[0.08] bg-[#0A0A0F] overflow-hidden select-none shadow-[0_1px_0_rgba(255,255,255,0.03)]"
    >
      {/* Soft-blue directional rim highlight while swiping */}
      {!readOnly && (
        <motion.div
          style={{ opacity: blueRimOpacity }}
          aria-hidden="true"
          className="absolute inset-0 rounded-2xl ring-1 ring-inset ring-[#8ab4f8]/45 pointer-events-none z-20"
        />
      )}

      {/* Underlay action tracks revealed smoothly during drag */}
      {!readOnly && (
        <>
          <motion.div
            style={{ opacity: rightBgOpacity }}
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-r from-[#8ab4f8]/25 via-amber-500/14 to-transparent flex items-center justify-start pl-4 gap-2 pointer-events-none"
          >
            <motion.span
              style={{ scale: rightScale, x: rightX }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-400/15 border border-amber-400/35 text-xs font-semibold text-amber-200"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Remind Tomorrow</span>
            </motion.span>
          </motion.div>

          <motion.div
            style={{ opacity: leftBgOpacity }}
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-l from-[#8ab4f8]/25 via-emerald-500/14 to-transparent flex items-center justify-end pr-4 gap-2 pointer-events-none"
          >
            <motion.span
              style={{ scale: leftScale, x: leftX }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-400/15 border border-emerald-400/35 text-xs font-semibold text-emerald-200"
            >
              <Check className="w-3.5 h-3.5 stroke-[2.6]" />
              <span>{done ? 'Undo Done' : 'Completed'}</span>
            </motion.span>
          </motion.div>
        </>
      )}

      {/* Draggable foreground surface — strictly linear translation, never tilts */}
      <motion.div
        style={{
          x: readOnly ? 0 : x,
          touchAction: 'pan-y',
        }}
        animate={pulseDone && !reduced ? { scale: [1, 1.015, 1] } : { scale: 1 }}
        transition={spring.pulse}
        drag={readOnly ? false : 'x'}
        dragDirectionLock
        dragConstraints={{ left: -120, right: 120 }}
        dragElastic={{ left: 0.35, right: 0.52 }}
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
        className="relative bg-[#0A0A0F] will-change-transform flex items-center"
      >
        {/* Subtle soft-blue directional wash sweeping across the moving card */}
        {!readOnly && (
          <>
            <motion.div
              style={{ opacity: blueWashRightOpacity }}
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-r from-[#8ab4f8]/[0.16] via-[#8ab4f8]/[0.05] to-transparent pointer-events-none"
            />
            <motion.div
              style={{ opacity: blueWashLeftOpacity }}
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-l from-[#8ab4f8]/[0.16] via-[#8ab4f8]/[0.05] to-transparent pointer-events-none"
            />
          </>
        )}
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          disabled={readOnly}
          onClick={() => {
            if (draggedRef.current || readOnly || actingRef.current) return;
            triggerComplete();
          }}
          className="flex-1 min-w-0 flex items-center justify-between gap-3 px-3.5 py-3 min-h-[60px] text-left hover:bg-white/[0.03] active:bg-white/[0.05] transition-colors cursor-pointer disabled:cursor-default"
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <motion.span
              animate={done && !reduced ? { scale: [1, 1.18, 1] } : { scale: 1 }}
              transition={spring.pulse}
              className={`w-6 h-6 rounded-lg border flex items-center justify-center transition-colors duration-200 shrink-0 ${
                done
                  ? 'bg-emerald-500 border-emerald-400 text-zinc-950'
                  : 'bg-white/[0.04] border-white/20 text-transparent'
              }`}
            >
              {done && <AnimatedCheck checked className="w-3.5 h-3.5" strokeWidth={2.8} />}
            </motion.span>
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
        </button>
        {!readOnly && !done && (
          <button
            type="button"
            onClick={() => {
              if (actingRef.current) return;
              void finishSwipeRight();
            }}
            title="Move to tomorrow's routine"
            aria-label={`Move ${product.name} to tomorrow's routine`}
            className="relative shrink-0 mr-2 w-8 h-8 rounded-full flex items-center justify-center text-zinc-500 hover:text-amber-300 hover:bg-white/[0.06] transition-colors cursor-pointer before:absolute before:-inset-1.5"
          >
            <Clock className="w-3.5 h-3.5" />
          </button>
        )}
      </motion.div>
    </motion.div>
  );
};
