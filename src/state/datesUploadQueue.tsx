// Persistent app-level background upload queue for Dates (Memories & Ideas).
// Survives modal closes and section switches; atomically removes finished items as soon as
// the updated DatesBundle lands so completed photos never appear twice at 100%.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/apiClient';
import type { DateMemoryDoc, DatesBundle } from '../types';
import {
  clearBgTaskNotification,
  finishBgTaskNotification,
  nudgeNotificationPermissionOnce,
  updateBgTaskNotification,
  withBackgroundWorkLock,
} from '../utils/bgTaskNotification';

const UPLOAD_BG_TAG = 'duosync-bg-upload';

export const MAX_DATES_UPLOAD_BATCH = 50;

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
  inSafe?: boolean;
  safeToken?: string;
  onSafeMemoriesChange?: (memories: DateMemoryDoc[]) => void;
}

interface EnqueueInput {
  targetType: 'memory' | 'idea';
  targetId: string;
  targetLabel: string;
  files: File[];
  coverIdx?: number | null;
  existingPhotos?: ReadonlyArray<{ fileName: string; byteSize: number }>;
  inSafe?: boolean;
  safeToken?: string;
  onSafeMemoriesChange?: (memories: DateMemoryDoc[]) => void;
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
  const repumpRequestedRef = useRef(false);
  const onBundleChangeRef = useRef(onBundleChange);
  onBundleChangeRef.current = onBundleChange;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const hideTimerRef = useRef<number | null>(null);
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const deferredQueueRef = useRef<Array<Omit<DatesUploadItem, 'previewUrl'>>>([]);
  const sessionStatsRef = useRef<{ total: number; done: number; failed: number; targetLabel: string }>({
    total: 0,
    done: 0,
    failed: 0,
    targetLabel: 'Dates',
  });

  const promoteNextWaveIfIdle = useCallback(() => {
    const activePendingOrUploading = itemsRef.current.some(
      (it) => it.status === 'pending' || it.status === 'uploading'
    );
    if (activePendingOrUploading || deferredQueueRef.current.length === 0) return false;
    const chunk = deferredQueueRef.current.splice(0, MAX_DATES_UPLOAD_BATCH).map((entry) => ({
      ...entry,
      previewUrl: URL.createObjectURL(entry.file),
    }));
    const next = [...itemsRef.current, ...chunk];
    itemsRef.current = next;
    setItems(next);
    return true;
  }, []);

  const applyItems = useCallback((updater: (prev: DatesUploadItem[]) => DatesUploadItem[]) => {
    const next = updater(itemsRef.current);
    itemsRef.current = next;
    setItems(next);
    return next;
  }, []);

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
    if (remaining.length === 0 && deferredQueueRef.current.length === 0) {
      const { done } = sessionStatsRef.current;
      sessionStatsRef.current = { total: 0, done: 0, failed: 0, targetLabel: 'Dates' };
      if (done === 0) {
        void clearBgTaskNotification(UPLOAD_BG_TAG);
        return;
      }
      void finishBgTaskNotification({
        tag: UPLOAD_BG_TAG,
        title: 'Photos uploaded to Google Drive',
        body: `Saved ${done} photo${done === 1 ? '' : 's'} safely.`,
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
    if (processingRef.current) {
      repumpRequestedRef.current = true;
      return;
    }
    processingRef.current = true;
    repumpRequestedRef.current = false;
    try {
      await withBackgroundWorkLock(UPLOAD_BG_TAG, async () => {
        while (true) {
          let next = itemsRef.current.find((it) => it.status === 'pending');
          if (!next && promoteNextWaveIfIdle()) {
            next = itemsRef.current.find((it) => it.status === 'pending');
          }
          if (!next) break;

          applyItems((prev) =>
            prev.map((p) =>
              p.localId === next.localId ? { ...p, status: 'uploading' as const, pct: 5, error: null } : p
            )
          );

          const controller = new AbortController();
          abortControllersRef.current.set(next.localId, controller);

          try {
            const result = await api.dates.uploadPhotoToDriveDetailed(
              next.file,
              { targetType: next.targetType, targetId: next.targetId, inSafe: next.inSafe },
              (pct) => {
                applyItems((prev) => prev.map((p) => (p.localId === next.localId ? { ...p, pct } : p)));
                emitBgUploadProgress(false);
              },
              controller.signal,
              next.safeToken
            );

            if (!itemsRef.current.some((it) => it.localId === next.localId)) continue;

            let finalBundle = result.bundle;
            if (result.safeMemories) next.onSafeMemoriesChange?.(result.safeMemories);
            if (next.makeCover && next.targetType === 'memory' && result.uploadedPhotoId) {
              try {
                finalBundle = await api.dates.setMemoryCover(
                  next.targetId,
                  result.uploadedPhotoId,
                  next.safeToken,
                  next.onSafeMemoriesChange
                );
              } catch {
                // Non-fatal: uploaded photo is still safely attached to memory
              }
            }

            // Atomically update bundle FIRST and remove the queued tile so it never renders twice at 100%.
            onBundleChangeRef.current(finalBundle);
            sessionStatsRef.current.done += 1;
            const removedTarget = itemsRef.current.find((p) => p.localId === next.localId);
            applyItems((prev) => prev.filter((p) => p.localId !== next.localId));
            if (removedTarget) URL.revokeObjectURL(removedTarget.previewUrl);
            emitBgUploadProgress(true);
          } catch (err) {
            if (controller.signal.aborted || !itemsRef.current.some((it) => it.localId === next.localId)) {
              continue;
            }
            const message = err instanceof Error ? err.message : `Could not upload ${next.file.name}`;
            sessionStatsRef.current.failed += 1;
            applyItems((prev) =>
              prev.map((p) =>
                p.localId === next.localId ? { ...p, status: 'failed' as const, error: message } : p
              )
            );
            onNotifyRef.current?.(message, 'error');
          } finally {
            abortControllersRef.current.delete(next.localId);
          }
        }
        flashSavedIfIdle();
      });
    } finally {
      processingRef.current = false;
      if (
        repumpRequestedRef.current ||
        itemsRef.current.some((it) => it.status === 'pending') ||
        deferredQueueRef.current.length > 0
      ) {
        repumpRequestedRef.current = false;
        void pump();
      }
    }
  }, [applyItems, flashSavedIfIdle, emitBgUploadProgress, promoteNextWaveIfIdle]);

  // Auto-resume queued/network-interrupted uploads when connection returns after switching apps
  useEffect(() => {
    const onOnline = () => {
      const isRetryableError = (msg: string | null) =>
        typeof msg === 'string' && /network|timeout|timed out|offline|fetch|connection/i.test(msg);
      const hasFailedNetwork = itemsRef.current.some(
        (it) => it.status === 'failed' && isRetryableError(it.error)
      );
      if (hasFailedNetwork) {
        applyItems((prev) =>
          prev.map((it) =>
            it.status === 'failed' && isRetryableError(it.error)
              ? { ...it, status: 'pending' as const, pct: 0, error: null }
              : it
          )
        );
      }
      if (itemsRef.current.some((it) => it.status === 'pending')) {
        void pump();
      }
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [applyItems, pump]);

  const enqueueUploads = useCallback(
    ({
      targetType,
      targetId,
      targetLabel,
      files,
      coverIdx = null,
      existingPhotos = [],
      inSafe = false,
      safeToken,
      onSafeMemoriesChange,
    }: EnqueueInput) => {
      const imagesOnly = files.filter((f) => f.type.startsWith('image/') || !f.type);
      const seenKeys = new Set<string>([
        ...existingPhotos.map((p) => `${p.fileName.toLowerCase()}::${p.byteSize}`),
        ...itemsRef.current
          .filter((it) => it.targetType === targetType && it.targetId === targetId)
          .map((it) => `${it.file.name.toLowerCase()}::${it.file.size}`),
        ...deferredQueueRef.current
          .filter((it) => it.targetType === targetType && it.targetId === targetId)
          .map((it) => `${it.file.name.toLowerCase()}::${it.file.size}`),
      ]);
      const clean: File[] = [];
      let skippedDuplicates = 0;
      imagesOnly.forEach((file) => {
        const key = `${file.name.toLowerCase()}::${file.size}`;
        if (file.size > 0 && seenKeys.has(key)) {
          skippedDuplicates++;
          return;
        }
        if (file.size > 0) seenKeys.add(key);
        clean.push(file);
      });

      if (skippedDuplicates > 0) {
        onNotifyRef.current?.(
          `Skipped ${skippedDuplicates} duplicate photo${skippedDuplicates === 1 ? '' : 's'} already in ${targetLabel || 'this memory'}.`,
          'info'
        );
      }
      if (clean.length === 0) return;

      if (clean.length > MAX_DATES_UPLOAD_BATCH) {
        onNotifyRef.current?.(
          `Uploading ${clean.length} photos in waves of ${MAX_DATES_UPLOAD_BATCH}.`,
          'info'
        );
      }

      if (hideTimerRef.current != null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      setJustFinished(false);

      const activeCount = itemsRef.current.filter(
        (it) => it.status === 'pending' || it.status === 'uploading'
      ).length;
      const room = Math.max(0, MAX_DATES_UPLOAD_BATCH - activeCount);
      const stamp = Date.now();
      const makeEntry = (file: File, idx: number): Omit<DatesUploadItem, 'previewUrl'> => ({
        localId: `${stamp}-${idx}-${Math.random().toString(36).slice(2)}`,
        targetType,
        targetId,
        targetLabel,
        file,
        status: 'pending',
        pct: 0,
        error: null,
        makeCover: coverIdx === idx,
        inSafe,
        safeToken,
        onSafeMemoriesChange,
      });

      const entries = clean.map(makeEntry);
      const immediate = entries.slice(0, room).map((entry) => ({
        ...entry,
        previewUrl: URL.createObjectURL(entry.file),
      }));
      const deferred = entries.slice(room);
      if (deferred.length > 0) {
        deferredQueueRef.current.push(...deferred);
      }

      if (immediate.length > 0) {
        applyItems((prev) => [...prev, ...immediate]);
      }
      sessionStatsRef.current.total += entries.length;
      sessionStatsRef.current.targetLabel = targetLabel || 'Dates';
      nudgeNotificationPermissionOnce();
      emitBgUploadProgress(true);
      void pump();
    },
    [applyItems, pump, emitBgUploadProgress]
  );

  const retryItem = useCallback(
    (localId: string) => {
      applyItems((prev) =>
        prev.map((p) =>
          p.localId === localId ? { ...p, status: 'pending' as const, pct: 0, error: null } : p
        )
      );
      void pump();
    },
    [applyItems, pump]
  );

  const dismissItem = useCallback(
    (localId: string) => {
      const ctrl = abortControllersRef.current.get(localId);
      if (ctrl) {
        ctrl.abort();
        abortControllersRef.current.delete(localId);
      }
      const target = itemsRef.current.find((p) => p.localId === localId);
      if (target) {
        sessionStatsRef.current.total = Math.max(
          sessionStatsRef.current.done,
          sessionStatsRef.current.total - 1
        );
        if (target.status === 'failed') {
          sessionStatsRef.current.failed = Math.max(0, sessionStatsRef.current.failed - 1);
        }
      }
      applyItems((prev) => prev.filter((p) => p.localId !== localId));
      if (target) URL.revokeObjectURL(target.previewUrl);
    },
    [applyItems]
  );

  const dismissAllFailed = useCallback(() => {
    const toRemove = itemsRef.current.filter((p) => p.status === 'failed');
    if (toRemove.length > 0) {
      sessionStatsRef.current.total = Math.max(
        sessionStatsRef.current.done,
        sessionStatsRef.current.total - toRemove.length
      );
      sessionStatsRef.current.failed = 0;
    }
    applyItems((prev) => prev.filter((p) => p.status !== 'failed'));
    toRemove.forEach((p) => URL.revokeObjectURL(p.previewUrl));
  }, [applyItems]);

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
