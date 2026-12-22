import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { arrayMove, computeEdgeScrollSpeed } from '../../../shared/sorting';

interface UseGridReorderOptions {
  itemIds: string[];
  enabled: boolean;
  onCommitOrder: (nextVisibleIds: string[]) => void | Promise<void>;
}

/**
 * Touch + mouse pointer drag-and-drop hook for 2D grids (2-column mobile shelves & multi-column Fits).
 * Tracking active drags on `window` prevents pointer loss when DOM nodes swap or the finger leaves the handle,
 * while non-handle card surfaces keep native vertical scrolling untouched.
 */
export function useGridReorder({ itemIds, enabled, onCommitOrder }: UseGridReorderOptions) {
  const [draftIds, setDraftIds] = useState<string[]>(itemIds);
  const draftIdsRef = useRef<string[]>(itemIds);
  const onCommitOrderRef = useRef(onCommitOrder);
  onCommitOrderRef.current = onCommitOrder;

  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [offset, setOffset] = useState<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  const itemElsRef = useRef<Map<string, HTMLElement>>(new Map());
  const autoScrollRafRef = useRef<number | null>(null);
  const cleanupWindowRef = useRef<(() => void) | null>(null);
  const dragSessionRef = useRef<{
    id: string;
    pointerId: number;
    originX: number;
    originY: number;
    pointerX: number;
    pointerY: number;
    prevCellRect: DOMRect | null;
    startOrderKey: string;
    lastSwapAt: number;
  } | null>(null);

  const itemIdsKey = itemIds.join('\0');
  useEffect(() => {
    if (!dragSessionRef.current) {
      draftIdsRef.current = itemIds;
      setDraftIds(itemIds);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemIdsKey, enabled]);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current !== null) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopAutoScroll();
      cleanupWindowRef.current?.();
      cleanupWindowRef.current = null;
      dragSessionRef.current = null;
    };
  }, [stopAutoScroll]);

  // Adjust origin coordinates immediately after React reflows the swapped grid cell so the card doesn't jump.
  useLayoutEffect(() => {
    const sess = dragSessionRef.current;
    if (!sess || !sess.prevCellRect) return;
    const el = itemElsRef.current.get(sess.id);
    if (!el) return;

    const prevRect = sess.prevCellRect;
    sess.prevCellRect = null;

    const currentTransform = el.style.transform;
    el.style.transform = '';
    const naturalRect = el.getBoundingClientRect();
    el.style.transform = currentTransform;

    const shiftX = naturalRect.left - prevRect.left;
    const shiftY = naturalRect.top - prevRect.top;
    if (shiftX !== 0 || shiftY !== 0) {
      sess.originX += shiftX;
      sess.originY += shiftY;
      setOffset({
        dx: sess.pointerX - sess.originX,
        dy: sess.pointerY - sess.originY,
      });
    }
  }, [draftIds]);

  const registerRef = (id: string) => (el: HTMLElement | null) => {
    if (el) itemElsRef.current.set(id, el);
    else itemElsRef.current.delete(id);
  };

  const findHoverTarget = useCallback((activeId: string, clientX: number, clientY: number): string | null => {
    for (const [candidateId, el] of itemElsRef.current.entries()) {
      if (candidateId === activeId) continue;
      const rect = el.getBoundingClientRect();
      const padX = Math.min(20, rect.width * 0.16);
      const padY = Math.min(20, rect.height * 0.16);
      if (
        clientX >= rect.left + padX &&
        clientX <= rect.right - padX &&
        clientY >= rect.top + padY &&
        clientY <= rect.bottom - padY
      ) {
        return candidateId;
      }
    }
    return null;
  }, []);

  const trySwapAtPointer = useCallback(
    (id: string, clientX: number, clientY: number) => {
      const sess = dragSessionRef.current;
      if (!sess || sess.id !== id) return;
      const now = Date.now();
      if (now - sess.lastSwapAt < 150) return;

      const targetId = findHoverTarget(id, clientX, clientY);
      if (!targetId) return;

      const currentIds = draftIdsRef.current;
      const fromIdx = currentIds.indexOf(id);
      const toIdx = currentIds.indexOf(targetId);
      if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;

      const el = itemElsRef.current.get(id);
      if (el) {
        const prevTransform = el.style.transform;
        el.style.transform = '';
        sess.prevCellRect = el.getBoundingClientRect();
        el.style.transform = prevTransform;
      }
      sess.lastSwapAt = now;
      const nextIds = arrayMove(currentIds, fromIdx, toIdx);
      draftIdsRef.current = nextIds;
      setDraftIds(nextIds);
    },
    [findHoverTarget]
  );

  const ensureAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current !== null) return;
    const step = () => {
      const sess = dragSessionRef.current;
      if (!sess) {
        autoScrollRafRef.current = null;
        return;
      }
      const speed = computeEdgeScrollSpeed(sess.pointerY, window.innerHeight);
      if (speed !== 0) {
        const beforeY = window.scrollY;
        window.scrollBy(0, speed);
        const scrolledY = window.scrollY - beforeY;
        if (scrolledY !== 0) {
          sess.originY -= scrolledY;
          setOffset({
            dx: sess.pointerX - sess.originX,
            dy: sess.pointerY - sess.originY,
          });
          trySwapAtPointer(sess.id, sess.pointerX, sess.pointerY);
        }
      }
      autoScrollRafRef.current = requestAnimationFrame(step);
    };
    autoScrollRafRef.current = requestAnimationFrame(step);
  }, [trySwapAtPointer]);

  const endDrag = useCallback(() => {
    stopAutoScroll();
    cleanupWindowRef.current?.();
    cleanupWindowRef.current = null;

    const sess = dragSessionRef.current;
    if (!sess) return;
    dragSessionRef.current = null;
    setDraggedId(null);
    setOffset({ dx: 0, dy: 0 });

    const finalOrder = [...draftIdsRef.current];
    if (finalOrder.join('\0') !== sess.startOrderKey) {
      void onCommitOrderRef.current(finalOrder);
    }
  }, [stopAutoScroll]);

  const startDrag = useCallback(
    (id: string, e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      e.stopPropagation();

      cleanupWindowRef.current?.();

      const sess = {
        id,
        pointerId: e.pointerId,
        originX: e.clientX,
        originY: e.clientY,
        pointerX: e.clientX,
        pointerY: e.clientY,
        prevCellRect: null as DOMRect | null,
        startOrderKey: draftIdsRef.current.join('\0'),
        lastSwapAt: 0,
      };
      dragSessionRef.current = sess;

      const onWindowPointerMove = (ev: PointerEvent) => {
        if (!dragSessionRef.current || ev.pointerId !== dragSessionRef.current.pointerId) return;
        const active = dragSessionRef.current;
        active.pointerX = ev.clientX;
        active.pointerY = ev.clientY;
        setOffset({
          dx: ev.clientX - active.originX,
          dy: ev.clientY - active.originY,
        });
        trySwapAtPointer(active.id, ev.clientX, ev.clientY);
      };

      const onWindowPointerUp = (ev: PointerEvent) => {
        if (dragSessionRef.current?.pointerId === ev.pointerId) {
          endDrag();
        }
      };

      const onWindowTouchMove = (ev: TouchEvent) => {
        if (dragSessionRef.current) {
          ev.preventDefault();
        }
      };

      const onWindowBlur = () => endDrag();

      window.addEventListener('pointermove', onWindowPointerMove);
      window.addEventListener('pointerup', onWindowPointerUp);
      window.addEventListener('pointercancel', onWindowPointerUp);
      window.addEventListener('touchmove', onWindowTouchMove, { passive: false });
      window.addEventListener('blur', onWindowBlur);

      cleanupWindowRef.current = () => {
        window.removeEventListener('pointermove', onWindowPointerMove);
        window.removeEventListener('pointerup', onWindowPointerUp);
        window.removeEventListener('pointercancel', onWindowPointerUp);
        window.removeEventListener('touchmove', onWindowTouchMove);
        window.removeEventListener('blur', onWindowBlur);
      };

      setDraggedId(id);
      setOffset({ dx: 0, dy: 0 });
      ensureAutoScroll();
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(10);
      }
    },
    [endDrag, ensureAutoScroll, trySwapAtPointer]
  );

  const getDragProps = (id: string) => {
    const isDragged = draggedId === id;
    const style: React.CSSProperties = isDragged
      ? {
          transform: `translate3d(${offset.dx}px, ${offset.dy}px, 0) scale(1.03)`,
          zIndex: 35,
          transition: 'box-shadow 180ms ease',
        }
      : {
          transition: draggedId ? 'transform 360ms cubic-bezier(0.22, 1, 0.36, 1)' : undefined,
        };

    if (!enabled) {
      return { style, isDragged: false, handleProps: undefined };
    }

    return {
      style,
      isDragged,
      handleProps: {
        style: { touchAction: 'none' } as React.CSSProperties,
        onPointerDown: (e: React.PointerEvent<HTMLElement>) => startDrag(id, e),
      },
    };
  };

  return {
    orderedIds: draftIds,
    isDragging: draggedId !== null,
    draggedId,
    registerRef,
    getDragProps,
  };
}
