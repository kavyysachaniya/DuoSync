// A row that slides left to show a Delete button on the right. Sliding never deletes by itself: the button has to be pressed.
// Without touch, the same button is reached from a small control shown on hover or keyboard focus, or the Delete key.
import React, { useEffect, useRef, useState } from 'react';
import { animate, motion, useMotionValue } from 'motion/react';
import { Trash2 } from 'lucide-react';
import { spring } from '../design/motion';

const REVEAL = 92;

interface Props {
  revealed: boolean;
  onRevealChange: (revealed: boolean) => void;
  onDelete: () => void;
  /** Accessible name for the non-touch control, e.g. "Delete notification". */
  label: string;
  children: React.ReactNode;
}

export const SwipeToDelete: React.FC<Props> = ({ revealed, onRevealChange, onDelete, label, children }) => {
  const x = useMotionValue(0);
  const deleteButton = useRef<HTMLButtonElement>(null);
  /** True from the start of a drag until just after it ends, so letting go does not also open the row. */
  const dragged = useRef(false);
  const [dragging, setDragging] = useState(false);
  const settle = (open: boolean) => void animate(x, open ? -REVEAL : 0, spring.pill);

  useEffect(() => {
    settle(revealed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealed]);

  /** Opening without a swipe moves focus to the Delete button. */
  const reveal = () => {
    onRevealChange(true);
    requestAnimationFrame(() => deleteButton.current?.focus({ preventScroll: true }));
  };

  return (
    <div
      className="group relative overflow-hidden rounded-2xl"
      onKeyDown={(e) => {
        if (e.key === 'Delete' && !revealed) {
          e.preventDefault();
          reveal();
        } else if (e.key === 'Escape' && revealed) {
          e.preventDefault();
          e.nativeEvent.stopImmediatePropagation(); // close the row, not the whole sheet
          onRevealChange(false);
        }
      }}
    >
      <button
        ref={deleteButton}
        type="button"
        onClick={onDelete}
        tabIndex={revealed ? 0 : -1}
        aria-hidden={!revealed}
        className={`absolute inset-y-1 right-0 flex w-[84px] flex-col items-center justify-center gap-1 rounded-2xl bg-rose-600 text-xs font-semibold text-white active:scale-95 ${revealed || dragging ? 'visible' : 'invisible'}`}
      >
        <Trash2 className="h-5 w-5" aria-hidden />
        Delete
      </button>
      <motion.div
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: -REVEAL, right: 0 }}
        dragElastic={{ left: 0.08, right: 0 }}
        dragMomentum={false}
        onDragStart={() => {
          dragged.current = true;
          setDragging(true);
        }}
        onDragEnd={(_, info) => {
          const open = revealed ? info.offset.x < REVEAL / 3 : info.offset.x < -REVEAL / 2 || (info.velocity.x < -400 && info.offset.x < -24);
          setDragging(false);
          onRevealChange(open);
          settle(open);
          window.setTimeout(() => (dragged.current = false), 0);
        }}
        onClickCapture={(e) => {
          if (!dragged.current && !revealed) return;
          // A swipe, or a tap on an opened row, never opens the notification.
          e.preventDefault();
          e.stopPropagation();
          if (!dragged.current) onRevealChange(false);
        }}
        // Vertical drags still scroll the list.
        style={{ x, touchAction: 'pan-y' }}
        className="relative bg-[#0A0A0F]"
      >
        {children}
      </motion.div>
      {!revealed && (
        <button
          type="button"
          aria-label={label}
          title={label}
          onClick={reveal}
          className="pointer-events-none absolute right-1 top-1 flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-[#0A0A0F] text-zinc-300 opacity-0 hover:text-rose-400 focus-visible:pointer-events-auto focus-visible:opacity-100 [@media(hover:hover)]:group-hover:pointer-events-auto [@media(hover:hover)]:group-hover:opacity-100"
        >
          <Trash2 className="h-4 w-4" aria-hidden />
        </button>
      )}
    </div>
  );
};
