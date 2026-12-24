// Persistent app-level background upload queue for Dates (Memories & Ideas).
// Survives modal closes and section switches; atomically removes finished items as soon as
// the updated DatesBundle lands so completed photos never appear twice at 100%.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/apiClient';
import type { DatesBundle } from '../types';
import {
  clearBgTaskNotification,
  finishBgTaskNotification,
  nudgeNotificationPermissionOnce,
  updateBgTaskNotification,
  withBackgroundWorkLock,
} from '../utils/bgTaskNotification';

const UPLOAD_BG_TAG = 'duosync-bg-upload';

export const MAX_DATES_UPLOAD_BATCH = 10;

export type UploadItemStatus = 'pending' | 'uploading' | 'failed';

export interface DatesUploadItem {
  localId: string;
  targetType: 'memory' | 'idea';
  targetId: string;
  targetLabel: string;
  file: File;
  previewUrl: string;
  status: UploadItemStatus;
  pct: number;
  error: string | null;
  makeCover: boolean;
}

interface EnqueueInput {
  targetType: 'memory' | 'idea';
  targetId: string;
  targetLabel: string;
  files: File[];
  coverIdx?: number | null;
}

interface DatesUploadContextValue {
  items: DatesUploadItem[];
  justFinished: boolean;
  enqueueUploads: (input: EnqueueInput) => void;
  retryItem: (localId: string) => void;
  dismissItem: (localId: string) => void;
  dismissAllFailed: () => void;
  pendingForTarget: (targetType: 'memory' | 'idea', targetId: string) => DatesUploadItem[];
}

const DatesUploadContext = createContext<DatesUploadContextValue | null>(null);

export function useDatesUploadQueue(): DatesUploadContextValue {
  const ctx = useContext(DatesUploadContext);
  if (!ctx) throw new Error('useDatesUploadQueue must be used within DatesUploadProvider');
  return ctx;
}

export const DatesUploadProvider: React.FC<{
  onBundleChange: (bundle: DatesBundle) => void;
  onNotify?: (msg: string, kind?: 'info' | 'error') => void;
  children: React.ReactNode;
}> = ({ onBundleChange, onNotify, children }) => {
  const [items, setItems] = useState<DatesUploadItem[]>([]);
  const [justFinished, setJustFinished] = useState(false);

  const itemsRef = useRef<DatesUploadItem[]>([]);
  itemsRef.current = items;
  const processingRef = useRef(false);
  const onBundleChangeRef = useRef(onBundleChange);
  onBundleChangeRef.current = onBundleChange;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const hideTimerRef = useRef<number | null>(null);
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const sessionStatsRef = useRef<{ total: number; done: number; failed: number; targetLabel: string }>({
    total: 0,
    done: 0,
    failed: 0,
    targetLabel: 'Dates',
  });

  const emitBgUploadProgress = useCallback((force = false) => {
    const active = itemsRef.current.filter((it) => it.status === 'pending' || it.status === 'uploading');
    if (active.length === 0) return;
    const { total, done, targetLabel } = sessionStatsRef.current;
    const safeTotal = Math.max(total, done + active.length);
    const current = active.find((it) => it.status === 'uploading') ?? active[0];
    const currentIdx = Math.min(safeTotal, done + 1);
    void updateBgTaskNotification({
      tag: UPLOAD_BG_TAG,
      title: `Uploading to ${targetLabel}`,
      body: `Photo ${currentIdx} of ${safeTotal} · ${Math.round(current?.pct ?? 0)}%`,
      url: '/?open=dates',
      force,
    });
  }, []);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        emitBgUploadProgress(true);
      } else {
        void clearBgTaskNotification(UPLOAD_BG_TAG);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      if (hideTimerRef.current != null) window.clearTimeout(hideTimerRef.current);
      abortControllersRef.current.forEach((ctrl) => ctrl.abort());
      abortControllersRef.current.clear();
      itemsRef.current.forEach((it) => URL.revokeObjectURL(it.previewUrl));
    };
  }, [emitBgUploadProgress]);

  const flashSavedIfIdle = useCallback(() => {
    const remaining = itemsRef.current;
    if (remaining.length === 0) {
      const { done, total } = sessionStatsRef.current;
      sessionStatsRef.current = { total: 0, done: 0, failed: 0, targetLabel: 'Dates' };
      void finishBgTaskNotification({
        tag: UPLOAD_BG_TAG,
        title: 'Photos uploaded to Google Drive',
        body: `Saved ${Math.max(1, done || total)} photo${(done || total) === 1 ? '' : 's'} safely.`,
        url: '/?open=dates',
      });
      setJustFinished(true);
      if (hideTimerRef.current != null) window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = window.setTimeout(() => {
        setJustFinished(false);
        hideTimerRef.current = null;
      }, 2200);
    } else if (!remaining.some((it) => it.status === 'pending' || it.status === 'uploading')) {
      const failedCount = remaining.filter((it) => it.status === 'failed').length;
      if (failedCount > 0) {
        void finishBgTaskNotification({
          tag: UPLOAD_BG_TAG,
          title: 'Some photo uploads paused',
          body: `${failedCount} failed to upload — reopen DuoSync to retry.`,
          url: '/?open=dates',
        });
      }
    }
  }, []);

  const pump = useCallback(async () => {
    if (processingRef.current) return;
    processingRef.current = true;
    try {
      await withBackgroundWorkLock(UPLOAD_BG_TAG, async () => {
        while (true) {
          const next = itemsRef.current.find((it) => it.status === 'pending');
          if (!next) break;

          setItems((prev) => {
            const nextItems = prev.map((p) =>
              p.localId === next.localId ? { ...p, status: 'uploading' as const, pct: 5, error: null } : p
            );
            itemsRef.current = nextItems;
            return nextItems;
          });

          const controller = new AbortController();
          abortControllersRef.current.set(next.localId, controller);

          try {
            const result = await api.dates.uploadPhotoToDriveDetailed(
              next.file,
              { targetType: next.targetType, targetId: next.targetId },
              (pct) => {
                setItems((prev) => {
                  const nextItems = prev.map((p) => (p.localId === next.localId ? { ...p, pct } : p));
                  itemsRef.current = nextItems;
                  return nextItems;
                });
                emitBgUploadProgress(false);
              },
              controller.signal
            );

            if (!itemsRef.current.some((it) => it.localId === next.localId)) continue;

            let finalBundle = result.bundle;
            if (next.makeCover && next.targetType === 'memory' && result.uploadedPhotoId) {
              try {
                finalBundle = await api.dates.setMemoryCover(next.targetId, result.uploadedPhotoId);
              } catch {
                // Non-fatal: uploaded photo is still safely attached to memory
              }
            }

            // Atomically update bundle FIRST and remove the queued tile so it never renders twice at 100%.
            onBundleChangeRef.current(finalBundle);
            sessionStatsRef.current.done += 1;
            const removedTarget = itemsRef.current.find((p) => p.localId === next.localId);
            const remaining = itemsRef.current.filter((p) => p.localId !== next.localId);
            itemsRef.current = remaining;
            setItems(remaining);
            if (removedTarget) URL.revokeObjectURL(removedTarget.previewUrl);
            emitBgUploadProgress(true);
          } catch (err) {
            if (controller.signal.aborted || !itemsRef.current.some((it) => it.localId === next.localId)) {
              continue;
            }
            const message = err instanceof Error ? err.message : `Could not upload ${next.file.name}`;
            sessionStatsRef.current.failed += 1;
            setItems((prev) => {
              const nextItems = prev.map((p) =>
                p.localId === next.localId ? { ...p, status: 'failed' as const, error: message } : p
              );
              itemsRef.current = nextItems;
              return nextItems;
            });
            onNotifyRef.current?.(message, 'error');
          } finally {
            abortControllersRef.current.delete(next.localId);
          }
        }
        flashSavedIfIdle();
      });
    } finally {
      processingRef.current = false;
    }
  }, [flashSavedIfIdle, emitBgUploadProgress]);

  // Auto-resume queued/network-interrupted uploads when connection returns after switching apps
  useEffect(() => {
    const onOnline = () => {
      const hasFailedNetwork = itemsRef.current.some(
        (it) =>
          it.status === 'failed' &&
          typeof it.error === 'string' &&
          /network|timeout|offline|fetch|connection/i.test(it.error)
      );
      if (hasFailedNetwork) {
        const next = itemsRef.current.map((it) =>
          it.status === 'failed' &&
          typeof it.error === 'string' &&
          /network|timeout|offline|fetch|connection/i.test(it.error)
            ? { ...it, status: 'pending' as const, pct: 0, error: null }
            : it
        );
        itemsRef.current = next;
        setItems(next);
      }
      if (itemsRef.current.some((it) => it.status === 'pending')) {
        void pump();
      }
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [pump]);

  const enqueueUploads = useCallback(
    ({ targetType, targetId, targetLabel, files, coverIdx = null }: EnqueueInput) => {
      const clean = files
        .filter((f) => f.type.startsWith('image/') || !f.type)
        .slice(0, MAX_DATES_UPLOAD_BATCH);
      if (clean.length === 0) return;

      if (hideTimerRef.current != null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      setJustFinished(false);

      const batch: DatesUploadItem[] = clean.map((file, idx) => ({
        localId: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2)}`,
        targetType,
        targetId,
        targetLabel,
        file,
        previewUrl: URL.createObjectURL(file),
        status: 'pending',
        pct: 0,
        error: null,
        makeCover: coverIdx === idx,
      }));

      setItems((prev) => [...prev, ...batch]);
      itemsRef.current = [...itemsRef.current, ...batch];
      sessionStatsRef.current.total += batch.length;
      sessionStatsRef.current.targetLabel = targetLabel || 'Dates';
      nudgeNotificationPermissionOnce();
      emitBgUploadProgress(true);
      void pump();
    },
    [pump, emitBgUploadProgress]
  );

  const retryItem = useCallback(
    (localId: string) => {
      setItems((prev) => {
        const next = prev.map((p) =>
          p.localId === localId ? { ...p, status: 'pending' as const, pct: 0, error: null } : p
        );
        itemsRef.current = next;
        return next;
      });
      void pump();
    },
    [pump]
  );

  const dismissItem = useCallback((localId: string) => {
    const ctrl = abortControllersRef.current.get(localId);
    if (ctrl) {
      ctrl.abort();
      abortControllersRef.current.delete(localId);
    }
    const target = itemsRef.current.find((p) => p.localId === localId);
    const next = itemsRef.current.filter((p) => p.localId !== localId);
    itemsRef.current = next;
    setItems(next);
    if (target) URL.revokeObjectURL(target.previewUrl);
  }, []);

  const dismissAllFailed = useCallback(() => {
    const toRemove = itemsRef.current.filter((p) => p.status === 'failed');
    const next = itemsRef.current.filter((p) => p.status !== 'failed');
    itemsRef.current = next;
    setItems(next);
    toRemove.forEach((p) => URL.revokeObjectURL(p.previewUrl));
  }, []);

  const pendingForTarget = useCallback(
    (targetType: 'memory' | 'idea', targetId: string) =>
      items.filter((it) => it.targetType === targetType && it.targetId === targetId),
    [items]
  );

  const value = useMemo<DatesUploadContextValue>(
    () => ({
      items,
      justFinished,
      enqueueUploads,
      retryItem,
      dismissItem,
      dismissAllFailed,
      pendingForTarget,
    }),
    [items, justFinished, enqueueUploads, retryItem, dismissItem, dismissAllFailed, pendingForTarget]
  );

  return <DatesUploadContext.Provider value={value}>{children}</DatesUploadContext.Provider>;
};
