import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { arrayMove, computeEdgeScrollSpeed } from '../../../shared/sorting';

interface UseGridReorderOptions {
  itemIds: string[];
  enabled: boolean;
  onCommitOrder: (nextVisibleIds: string[]) => void | Promise<void>;
}

/**
 * Smooth touch + mouse pointer drag-and-drop hook for 2D grids (2-column mobile shelves & multi-column Fits).
 * Attach `dragHandleProps` to a dedicated drag handle so the rest of each card scrolls freely,
 * while auto-scrolling smoothly when dragging near the top or bottom of the viewport.
 */
export function useGridReorder({ itemIds, enabled, onCommitOrder }: UseGridReorderOptions) {
  const [draftIds, setDraftIds] = useState<string[]>(itemIds);
  const draftIdsRef = useRef<string[]>(itemIds);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [offset, setOffset] = useState<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  const itemElsRef = useRef<Map<string, HTMLElement>>(new Map());
  const autoScrollRafRef = useRef<number | null>(null);
  const dragSessionRef = useRef<{
    id: string;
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

  useEffect(() => () => stopAutoScroll(), [stopAutoScroll]);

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
      const padX = Math.min(12, rect.width * 0.12);
      const padY = Math.min(12, rect.height * 0.12);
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

  const trySwapAtPointer = useCallback((id: string, clientX: number, clientY: number) => {
    const sess = dragSessionRef.current;
    if (!sess || sess.id !== id) return;
    const now = Date.now();
    if (now - sess.lastSwapAt < 85) return;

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
  }, [findHoverTarget]);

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

  const endDrag = () => {
    stopAutoScroll();
    const sess = dragSessionRef.current;
    if (!sess) return;
    dragSessionRef.current = null;
    setDraggedId(null);
    setOffset({ dx: 0, dy: 0 });

    const finalOrder = [...draftIdsRef.current];
    if (finalOrder.join('\0') !== sess.startOrderKey) {
      void onCommitOrder(finalOrder);
    }
  };

  const getDragProps = (id: string) => {
    const isDragged = draggedId === id;
    const style: React.CSSProperties = isDragged
      ? {
          transform: `translate3d(${offset.dx}px, ${offset.dy}px, 0) scale(1.03)`,
          zIndex: 35,
          transition: 'box-shadow 150ms ease',
        }
      : {
          transition: draggedId ? 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)' : undefined,
        };

    if (!enabled) {
      return { style, isDragged: false, handleProps: undefined };
    }

    const handleProps = {
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        dragSessionRef.current = {
          id,
          originX: e.clientX,
          originY: e.clientY,
          pointerX: e.clientX,
          pointerY: e.clientY,
          prevCellRect: null,
          startOrderKey: draftIdsRef.current.join('\0'),
          lastSwapAt: 0,
        };
        setDraggedId(id);
        setOffset({ dx: 0, dy: 0 });
        ensureAutoScroll();
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(10);
        }
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        const sess = dragSessionRef.current;
        if (!sess || sess.id !== id) return;
        sess.pointerX = e.clientX;
        sess.pointerY = e.clientY;
        setOffset({
          dx: e.clientX - sess.originX,
          dy: e.clientY - sess.originY,
        });
        trySwapAtPointer(id, e.clientX, e.clientY);
      },
      onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
        if (dragSessionRef.current?.id === id) {
          e.currentTarget.releasePointerCapture?.(e.pointerId);
          endDrag();
        }
      },
      onPointerCancel: () => {
        if (dragSessionRef.current?.id === id) {
          endDrag();
        }
      },
    };

    return {
      style,
      isDragged,
      handleProps,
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
