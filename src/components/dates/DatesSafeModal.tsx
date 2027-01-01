// Stealth Couple Secret Safe Album (accessed exclusively via long-press on the Dates tab).
// Features a custom 4-digit number-only passcode screen (Snapchat My Eyes Only style),
// exact Date Memories Bento UI + Memory Detail 2-col masonry gallery for hidden photos,
// and instant re-lock on close or app backgrounding.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Delete,
  Download,
  FolderOutput,
  KeyRound,
  Loader2,
  Lock,
  MapPin,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../services/apiClient';
import { formatShortDateLabel, formatTime12h, googleMapsSearchUrl } from '../../../shared/dates';
import type { DateMemoryDoc, DateMemoryPhotoDoc, DatesBundle } from '../../types';
import { useBackLayer } from '../../design/backStack';
import { useScrollLock } from '../../design/hooks';
import { Button, Sheet, useToast } from '../ui';
import { InlineSortButton, type SortOption } from '../shared/SortableControls';
import { DrivePhotoImg } from './DrivePhotoImg';
import { MemoriesGrid } from './MemoriesGrid';

interface DatesSafeModalProps {
  open: boolean;
  onClose: () => void;
  onBundleChange: (bundle: DatesBundle) => void;
}

const KEYPAD_ROWS: ReadonlyArray<ReadonlyArray<string>> = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
];

type SafePhotoSortKey = 'custom' | 'newest' | 'oldest' | 'random';

const SAFE_PHOTO_SORT_OPTIONS: ReadonlyArray<SortOption<SafePhotoSortKey>> = [
  { id: 'custom', label: 'Custom Order' },
  { id: 'newest', label: 'New to Old' },
  { id: 'oldest', label: 'Old to New' },
  { id: 'random', label: 'Randomize' },
];

function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const arr = [...items];
  let s = (seed || 1) >>> 0;
  for (let i = arr.length - 1; i > 0; i--) {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    const j = s % (i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export const DatesSafeModal: React.FC<DatesSafeModalProps> = ({ open, onClose, onBundleChange }) => {
  const toast = useToast();
  useScrollLock(open);

  const [checking, setChecking] = useState(true);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [safeToken, setSafeToken] = useState<string | null>(null);
  const [memories, setMemories] = useState<DateMemoryDoc[]>([]);

  const [pin, setPin] = useState('');
  const [setupFirstPin, setSetupFirstPin] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(null);

  // Detail gallery state (mirrors MemoryDetailSheet 2-col Pinterest masonry)
  const [photoSort, setPhotoSort] = useState<SafePhotoSortKey>('custom');
  const [shuffleSeed, setShuffleSeed] = useState(1);
  const [galleryWidth, setGalleryWidth] = useState<number>(360);
  const [measuredDims, setMeasuredDims] = useState<Record<string, { w: number; h: number }>>({});
  const galleryRef = useRef<HTMLDivElement | null>(null);

  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [restoreCandidate, setRestoreCandidate] = useState<DateMemoryPhotoDoc | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const mountedRef = useRef(true);
  const submitTimerRef = useRef<number | null>(null);
  const pressTimerRef = useRef<number | null>(null);
  const pressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const longPressedRef = useRef(false);

  const clearPressTimer = useCallback(() => {
    if (pressTimerRef.current != null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    pressOriginRef.current = null;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (submitTimerRef.current != null) window.clearTimeout(submitTimerRef.current);
      clearPressTimer();
    };
  }, [clearPressTimer]);

  const clearSubmitTimer = useCallback(() => {
    if (submitTimerRef.current != null) {
      window.clearTimeout(submitTimerRef.current);
      submitTimerRef.current = null;
    }
  }, []);

  const lockAndReset = useCallback(() => {
    clearSubmitTimer();
    clearPressTimer();
    setSafeToken(null);
    setMemories([]);
    setPin('');
    setSetupFirstPin(null);
    setError(null);
    setBusy(false);
    setSearchOpen(false);
    setSearchQuery('');
    setSelectedMemoryId(null);
    setLightboxIdx(null);
    setMovingId(null);
    setRestoreCandidate(null);
    setConfirmDelete(false);
    setDeleting(false);
  }, [clearSubmitTimer, clearPressTimer]);

  const handleCloseAndLock = useCallback(() => {
    lockAndReset();
    onClose();
  }, [lockAndReset, onClose]);

  const selectedMemory = useMemo(
    () => (selectedMemoryId ? memories.find((m) => m.id === selectedMemoryId) ?? null : null),
    [memories, selectedMemoryId]
  );

  // Clean stacked Back button layers: Lightbox -> Memory Detail -> Safe Grid -> Close & Lock
  useBackLayer(open && lightboxIdx !== null, () => {
    setLightboxIdx(null);
    setConfirmDelete(false);
  });
  useBackLayer(open && Boolean(restoreCandidate), () => {
    if (!movingId) setRestoreCandidate(null);
  });
  useBackLayer(open && Boolean(selectedMemory) && lightboxIdx === null && !restoreCandidate, () => {
    setSelectedMemoryId(null);
    setPhotoSort('custom');
  });
  useBackLayer(open && !selectedMemory && lightboxIdx === null && !restoreCandidate, handleCloseAndLock, !busy && !deleting && !movingId);

  // Immediately lock and close when backgrounding / switching apps
  useEffect(() => {
    if (!open) return;
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        handleCloseAndLock();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [open, handleCloseAndLock]);

  // Query configured state on each open; clear everything when closed
  useEffect(() => {
    if (!open) {
      lockAndReset();
      setConfigured(null);
      return;
    }
    let active = true;
    setChecking(true);
    setError(null);
    api.dates
      .safeStatus()
      .then((res) => {
        if (!active) return;
        setConfigured(res.configured);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Could not open Safe.');
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [open, lockAndReset]);

  // Measure Safe Memory Detail gallery container width cleanly for 2-col masonry
  useEffect(() => {
    const el = galleryRef.current;
    if (!open || !selectedMemory || !el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setGalleryWidth(w);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, selectedMemory?.id, selectedMemory?.photos.length]);

  const triggerShake = useCallback((msg: string) => {
    setError(msg);
    setPin('');
    setShakeKey((k) => k + 1);
    try {
      navigator.vibrate?.([20, 40, 20]);
    } catch {
      /* ignore */
    }
  }, []);

  const submitPin = useCallback(
    async (entered: string) => {
      if (!/^\d{4}$/.test(entered) || busy) return;
      if (configured === false) {
        if (setupFirstPin === null) {
          setSetupFirstPin(entered);
          setPin('');
          setError(null);
          return;
        }
        if (entered !== setupFirstPin) {
          triggerShake('Passcodes did not match. Try again.');
          return;
        }
        setBusy(true);
        setError(null);
        try {
          const res = await api.dates.safeSetup(entered);
          if (!mountedRef.current) return;
          setSafeToken(res.safeToken);
          setConfigured(true);
          setSetupFirstPin(null);
          setPin('');
          setMemories([]);
          toast('4-digit Safe passcode saved');
        } catch (err) {
          if (mountedRef.current) {
            triggerShake(err instanceof Error ? err.message : 'Could not set Safe passcode.');
          }
        } finally {
          if (mountedRef.current) setBusy(false);
        }
        return;
      }

      if (configured === true) {
        setBusy(true);
        setError(null);
        try {
          const res = await api.dates.safeUnlock(entered);
          if (!mountedRef.current) return;
          setSafeToken(res.safeToken);
          setMemories(res.memories ?? []);
          setPin('');
        } catch (err) {
          if (mountedRef.current) {
            triggerShake(err instanceof Error ? err.message : 'Incorrect passcode.');
          }
        } finally {
          if (mountedRef.current) setBusy(false);
        }
      }
    },
    [busy, configured, setupFirstPin, toast, triggerShake]
  );

  const pressDigit = useCallback(
    (digit: string) => {
      if (busy || checking || safeToken || configured === null) return;
      if (!/^\d$/.test(digit)) return;
      setError(null);
      setPin((prev) => {
        if (prev.length >= 4) return prev;
        const next = prev + digit;
        try {
          navigator.vibrate?.(6);
        } catch {
          /* ignore */
        }
        if (next.length === 4) {
          clearSubmitTimer();
          submitTimerRef.current = window.setTimeout(() => {
            submitTimerRef.current = null;
            void submitPin(next);
          }, 110);
        }
        return next;
      });
    },
    [busy, checking, safeToken, configured, clearSubmitTimer, submitPin]
  );

  const pressBackspace = useCallback(() => {
    if (busy || checking || safeToken) return;
    clearSubmitTimer();
    setError(null);
    setPin((prev) => prev.slice(0, -1));
  }, [busy, checking, safeToken, clearSubmitTimer]);

  useEffect(() => {
    if (!open || safeToken || checking || configured === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        pressDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        pressBackspace();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, safeToken, checking, configured, pressDigit, pressBackspace]);

  const displayedPhotos = useMemo(() => {
    const raw = selectedMemory?.photos ?? [];
    if (photoSort === 'custom') return raw;
    if (photoSort === 'newest') {
      return [...raw].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    }
    if (photoSort === 'oldest') {
      return [...raw].sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
    }
    return seededShuffle(raw, shuffleSeed + (selectedMemory?.id ? selectedMemory.id.charCodeAt(0) : 0));
  }, [selectedMemory?.photos, selectedMemory?.id, photoSort, shuffleSeed]);

  const totalSafePhotos = useMemo(
    () => memories.reduce((sum, m) => sum + m.photos.length, 0),
    [memories]
  );

  const removePhotoFromSafeLocal = useCallback((photoId: string) => {
    setMemories((prev) =>
      prev
        .map((m) => {
          const nextPhotos = m.photos.filter((p) => p.id !== photoId);
          if (nextPhotos.length === m.photos.length) return m;
          return {
            ...m,
            photos: nextPhotos,
            coverPhotoId: m.coverPhotoId === photoId ? nextPhotos[0]?.id ?? null : m.coverPhotoId,
          };
        })
        .filter((m) => m.photos.length > 0)
    );
  }, []);

  const handleMoveBackToAlbum = async (photo: DateMemoryPhotoDoc) => {
    if (!safeToken || movingId) return;
    setMovingId(photo.id);
    try {
      const res = await api.dates.movePhotoSafe(photo.id, false, safeToken);
      onBundleChange(res.bundle);
      if (res.safeMemories) {
        setMemories(res.safeMemories);
        const stillMem = res.safeMemories.find((m) => m.id === photo.memoryId);
        if (!stillMem) {
          setSelectedMemoryId(null);
          setLightboxIdx(null);
        } else {
          setLightboxIdx((idx) => (idx === null ? null : Math.min(idx, Math.max(0, stillMem.photos.length - 1))));
        }
      } else {
        removePhotoFromSafeLocal(photo.id);
        setLightboxIdx(null);
      }
      setRestoreCandidate(null);
      toast('Moved back to album');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not move photo back.', 'error');
    } finally {
      if (mountedRef.current) setMovingId(null);
    }
  };

  const handleDeletePhoto = async (photo: DateMemoryPhotoDoc) => {
    if (!safeToken || deleting) return;
    setDeleting(true);
    try {
      const bundle = await api.dates.deletePhoto(photo.id, false, safeToken);
      onBundleChange(bundle);
      const curPhotos = displayedPhotos.filter((p) => p.id !== photo.id);
      removePhotoFromSafeLocal(photo.id);
      setConfirmDelete(false);
      if (curPhotos.length === 0) {
        setLightboxIdx(null);
        setSelectedMemoryId(null);
      } else {
        setLightboxIdx((idx) => (idx === null ? null : Math.min(idx, curPhotos.length - 1)));
      }
      toast('Photo removed');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not remove photo.', 'error');
    } finally {
      if (mountedRef.current) setDeleting(false);
    }
  };

  const handleDownload = async (photo: DateMemoryPhotoDoc) => {
    if (!safeToken) return;
    try {
      const blob = await api.dates.fetchOriginalBlob(photo.id, photo.version, safeToken);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = photo.fileName || 'safe-photo.jpg';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not download photo.', 'error');
    }
  };

  if (typeof document === 'undefined') return null;

  const currentLightbox = lightboxIdx !== null ? displayedPhotos[lightboxIdx] ?? null : null;
  const isConfirmStep = configured === false && setupFirstPin !== null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="dates-safe-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[130] bg-black flex flex-col"
          role="dialog"
          aria-modal="true"
          aria-label="Private Safe"
        >
          {/* Header: Matches Dates / FullScreenDateModal navigation */}
          <header className="shrink-0 h-14 px-4 border-b border-white/[0.08] bg-black/90 backdrop-blur-xl flex items-center justify-between gap-2 pt-[env(safe-area-inset-top,0px)]">
            {selectedMemory && safeToken ? (
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMemoryId(null);
                    setPhotoSort('custom');
                  }}
                  aria-label="Back to Safe memories"
                  className="w-10 h-10 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-zinc-200 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold font-display text-white truncate">{selectedMemory.title}</h2>
                  <p className="text-[11px] font-mono text-zinc-400 truncate">
                    {formatShortDateLabel(selectedMemory.memoryDate)}
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-full bg-white/[0.07] border border-white/10 flex items-center justify-center text-accent-300 shrink-0">
                  <Lock className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold font-display text-white truncate">Memories Safe</h2>
                  {safeToken && (
                    <p className="text-[11px] text-zinc-400">
                      {memories.length} {memories.length === 1 ? 'memory' : 'memories'} · {totalSafePhotos}{' '}
                      {totalSafePhotos === 1 ? 'photo' : 'photos'}
                    </p>
                  )}
                </div>
              </div>
            )}

            <div className="flex items-center gap-1.5 shrink-0">
              {safeToken && !selectedMemory && memories.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (searchOpen) setSearchQuery('');
                    setSearchOpen((v) => !v);
                  }}
                  aria-label="Search hidden memories"
                  className={`w-10 h-10 rounded-full border flex items-center justify-center cursor-pointer ${
                    searchOpen
                      ? 'bg-white text-zinc-950 border-white'
                      : 'bg-white/[0.07] hover:bg-white/[0.14] border-white/10 text-zinc-200'
                  }`}
                >
                  <Search className="w-4 h-4" />
                </button>
              )}
              {safeToken && (
                <button
                  type="button"
                  onClick={handleCloseAndLock}
                  className="h-9 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Lock</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleCloseAndLock}
                aria-label="Close Safe"
                className="w-10 h-10 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-zinc-200 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Body */}
          <div className="flex-1 min-h-0 overflow-y-auto px-3.5 sm:px-6 py-5 pb-[max(2rem,env(safe-area-inset-bottom,0px))]">
            {checking ? (
              <div className="h-full flex items-center justify-center">
                <Loader2 className="w-6 h-6 animate-spin text-zinc-400" />
              </div>
            ) : !safeToken ? (
              /* Custom Snapchat My Eyes Only–inspired 4-digit Number-Only Passcode Screen */
              <div className="min-h-full flex flex-col items-center justify-center py-2">
                <div className="w-full max-w-[300px] mx-auto flex flex-col items-center">
                  <div className="w-12 h-12 rounded-2xl bg-white/[0.06] border border-white/10 text-accent-300 flex items-center justify-center mb-4">
                    {configured ? <Lock className="w-5 h-5" /> : <KeyRound className="w-5 h-5" />}
                  </div>

                  <h3 className="text-xl font-bold font-display text-white tracking-tight text-center">
                    {configured ? 'Enter Passcode' : isConfirmStep ? 'Confirm Passcode' : 'Create Passcode'}
                  </h3>
                  <p className="mt-1.5 text-xs text-zinc-400 text-center max-w-[250px] leading-relaxed">
                    {configured
                      ? 'Enter your 4-digit Safe passcode'
                      : isConfirmStep
                        ? 'Re-enter your 4-digit passcode to lock it in'
                        : 'Choose a 4-digit number passcode for your Safe'}
                  </p>

                  <motion.div
                    key={shakeKey}
                    animate={shakeKey > 0 ? { x: [0, -10, 10, -8, 8, -4, 4, 0] } : { x: 0 }}
                    transition={{ duration: 0.36 }}
                    className="flex items-center justify-center gap-5 my-7"
                    aria-label={`${pin.length} of 4 digits entered`}
                  >
                    {[0, 1, 2, 3].map((idx) => {
                      const filled = idx < pin.length;
                      return (
                        <motion.span
                          key={idx}
                          animate={{
                            scale: busy ? [1, 0.85, 1] : filled ? 1.12 : 1,
                            opacity: busy ? 0.55 : 1,
                          }}
                          transition={
                            busy
                              ? { repeat: Infinity, duration: 0.8, delay: idx * 0.1 }
                              : { type: 'spring', stiffness: 460, damping: 26 }
                          }
                          className={`w-3.5 h-3.5 rounded-full transition-colors duration-150 ${
                            filled
                              ? 'bg-white shadow-[0_0_12px_rgba(255,255,255,0.4)]'
                              : 'border-[1.5px] border-white/30 bg-transparent'
                          }`}
                        />
                      );
                    })}
                  </motion.div>

                  <div className="min-h-[22px] mb-4 flex items-center justify-center text-center">
                    {busy ? (
                      <span className="text-[11px] font-medium text-zinc-400">Verifying…</span>
                    ) : error ? (
                      <span className="text-xs font-medium text-rose-400">{error}</span>
                    ) : null}
                  </div>

                  <div
                    className="grid grid-cols-3 gap-x-5 gap-y-3.5 w-full max-w-[264px]"
                    role="group"
                    aria-label="Passcode keypad"
                  >
                    {KEYPAD_ROWS.flat().map((digit) => (
                      <button
                        key={digit}
                        type="button"
                        disabled={busy}
                        onClick={() => pressDigit(digit)}
                        className="w-[72px] h-[72px] mx-auto rounded-full bg-white/[0.06] hover:bg-white/[0.12] active:bg-white/[0.22] border border-white/[0.09] text-2xl font-medium text-white tabular-nums flex items-center justify-center transition-all active:scale-90 select-none touch-manipulation cursor-pointer disabled:opacity-40"
                      >
                        {digit}
                      </button>
                    ))}

                    {isConfirmStep ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          clearSubmitTimer();
                          setSetupFirstPin(null);
                          setPin('');
                          setError(null);
                        }}
                        aria-label="Start over"
                        className="w-[72px] h-[72px] mx-auto rounded-full text-xs font-medium text-zinc-400 hover:text-white active:scale-90 flex flex-col items-center justify-center gap-0.5 select-none touch-manipulation cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span className="text-[10px]">Reset</span>
                      </button>
                    ) : (
                      <div aria-hidden="true" className="w-[72px] h-[72px]" />
                    )}

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => pressDigit('0')}
                      className="w-[72px] h-[72px] mx-auto rounded-full bg-white/[0.06] hover:bg-white/[0.12] active:bg-white/[0.22] border border-white/[0.09] text-2xl font-medium text-white tabular-nums flex items-center justify-center transition-all active:scale-90 select-none touch-manipulation cursor-pointer disabled:opacity-40"
                    >
                      0
                    </button>

                    <button
                      type="button"
                      disabled={busy || pin.length === 0}
                      onClick={pressBackspace}
                      aria-label="Delete digit"
                      className="w-[72px] h-[72px] mx-auto rounded-full text-zinc-300 hover:text-white active:bg-white/[0.1] active:scale-90 flex items-center justify-center transition-all select-none touch-manipulation cursor-pointer disabled:opacity-25"
                    >
                      <Delete className="w-6 h-6" strokeWidth={1.7} />
                    </button>
                  </div>
                </div>
              </div>
            ) : selectedMemory ? (
              /* Unlocked Memory Detail UI — identical 2-col Pinterest masonry + Meta Pills to MemoryDetailSheet */
              <div className="max-w-3xl mx-auto space-y-5 pb-4">
                <div className="flex flex-wrap gap-2 text-xs text-zinc-300">
                  <span className="px-3 py-1 rounded-full bg-white/[0.05] border border-white/[0.08] font-mono text-[11px] text-accent-300">
                    {formatShortDateLabel(selectedMemory.memoryDate)}
                  </span>
                  {selectedMemory.memoryTime && (
                    <span className="px-3 py-1 rounded-full bg-white/[0.05] border border-white/[0.08] font-mono text-[11px] text-zinc-300">
                      {formatTime12h(selectedMemory.memoryTime)}
                    </span>
                  )}
                  {selectedMemory.venue && (
                    <a
                      href={googleMapsSearchUrl(selectedMemory.venue)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1.5 transition-colors"
                    >
                      <MapPin className="w-3 h-3 text-accent-400" />
                      <span>{selectedMemory.venue}</span>
                    </a>
                  )}
                </div>

                {(selectedMemory.whereWent ||
                  selectedMemory.description ||
                  selectedMemory.moments ||
                  selectedMemory.customFields.length > 0) && (
                  <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3">
                    {selectedMemory.whereWent && (
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Where we went</p>
                        <p className="text-sm text-zinc-200 mt-0.5 leading-relaxed">{selectedMemory.whereWent}</p>
                      </div>
                    )}
                    {selectedMemory.description && (
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Notes</p>
                        <p className="text-sm text-zinc-200 mt-0.5 leading-relaxed whitespace-pre-wrap">
                          {selectedMemory.description}
                        </p>
                      </div>
                    )}
                    {selectedMemory.moments && (
                      <div className="rounded-2xl bg-white/[0.03] border border-white/[0.08] p-3">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 mb-1">Moments</p>
                        <p className="text-xs text-zinc-200 leading-relaxed whitespace-pre-wrap">
                          {selectedMemory.moments}
                        </p>
                      </div>
                    )}
                    {selectedMemory.customFields.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-white/[0.06]">
                        {selectedMemory.customFields.map((cf, idx) => (
                          <div key={idx} className="rounded-xl bg-white/[0.03] px-3 py-2">
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">{cf.label}</p>
                            <p className="text-xs text-zinc-200 mt-0.5">{cf.value}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                      Hidden Photos ({selectedMemory.photos.length})
                    </h4>
                    <InlineSortButton
                      options={SAFE_PHOTO_SORT_OPTIONS}
                      sortKey={photoSort}
                      onChangeSort={(k) => {
                        setPhotoSort(k);
                        if (k === 'random') setShuffleSeed(Math.floor(Date.now() % 100000) || 1);
                      }}
                      itemCount={selectedMemory.photos.length}
                    />
                  </div>

                  {(() => {
                    const colGap = galleryWidth >= 640 ? 12 : 10;
                    const colWidth = Math.max(110, (galleryWidth - colGap) / 2);
                    const colHeights: [number, number] = [0, 0];
                    const positions: Array<{
                      photo: DateMemoryPhotoDoc;
                      left: number;
                      top: number;
                      height: number;
                      idx: number;
                    }> = [];

                    displayedPhotos.forEach((photo, idx) => {
                      const dim =
                        photo.width && photo.height ? { w: photo.width, h: photo.height } : measuredDims[photo.id];
                      const ratio = dim && dim.w > 0 ? Math.max(0.2, Math.min(5, dim.h / dim.w)) : 1;
                      const estHeight = Math.round(colWidth * ratio);
                      const col = colHeights[0] <= colHeights[1] ? 0 : 1;
                      positions.push({
                        photo,
                        left: col === 0 ? 0 : colWidth + colGap,
                        top: colHeights[col],
                        height: estHeight,
                        idx,
                      });
                      colHeights[col] += estHeight + colGap;
                    });
                    const totalHeight = Math.max(120, colHeights[0], colHeights[1]);

                    return (
                      <div ref={galleryRef} className="relative w-full" style={{ height: `${totalHeight}px` }}>
                        {positions.map(({ photo, left, top, height, idx }) => (
                          <div
                            key={photo.id}
                            style={{
                              position: 'absolute',
                              left: `${left}px`,
                              top: `${top}px`,
                              width: `${colWidth}px`,
                              height: `${height}px`,
                            }}
                            className="group rounded-2xl overflow-hidden border border-white/10 hover:border-white/25 bg-zinc-900 select-none"
                          >
                            <button
                              type="button"
                              onPointerDown={(e) => {
                                if (e.button === 2) return;
                                clearPressTimer();
                                longPressedRef.current = false;
                                pressOriginRef.current = { x: e.clientX, y: e.clientY };
                                pressTimerRef.current = window.setTimeout(() => {
                                  pressTimerRef.current = null;
                                  pressOriginRef.current = null;
                                  longPressedRef.current = true;
                                  try {
                                    navigator.vibrate?.(12);
                                  } catch {
                                    /* ignore */
                                  }
                                  setRestoreCandidate(photo);
                                }, 520);
                              }}
                              onPointerMove={(e) => {
                                const origin = pressOriginRef.current;
                                if (!origin) return;
                                if (Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > 10) {
                                  clearPressTimer();
                                }
                              }}
                              onPointerUp={clearPressTimer}
                              onPointerCancel={clearPressTimer}
                              onPointerLeave={clearPressTimer}
                              onContextMenu={(e) => e.preventDefault()}
                              onClick={(e) => {
                                if (longPressedRef.current) {
                                  longPressedRef.current = false;
                                  e.preventDefault();
                                  return;
                                }
                                setConfirmDelete(false);
                                setLightboxIdx(idx);
                              }}
                              className="block w-full h-full text-left cursor-pointer"
                            >
                              <DrivePhotoImg
                                photoId={photo.id}
                                thumbnailUrl={photo.thumbnailUrl}
                                safeToken={safeToken}
                                version={photo.version}
                                alt={photo.fileName}
                                onDimensions={(w, h) => {
                                  setMeasuredDims((prev) => {
                                    const ex = prev[photo.id];
                                    if (ex && ex.w === w && ex.h === h) return prev;
                                    return { ...prev, [photo.id]: { w, h } };
                                  });
                                }}
                                className="w-full h-full object-cover block transition-transform duration-300 group-hover:scale-[1.02]"
                              />
                              {photo.caption && (
                                <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 pb-2 pt-5 text-[11px] leading-snug text-zinc-100 line-clamp-2">
                                  {photo.caption}
                                </span>
                              )}
                            </button>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              </div>
            ) : (
              /* Unlocked Memories Bento Grid — exact same UI as Dates -> Memories */
              <div className="max-w-4xl mx-auto space-y-4">
                {searchOpen && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      autoFocus
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search safe memories, venues, notes..."
                      className="w-full h-10 rounded-full bg-[#0A0A0F] border border-white/12 pl-9 pr-4 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
                    />
                  </div>
                )}

                <MemoriesGrid
                  memories={memories}
                  searchQuery={searchQuery}
                  yearFilter="all"
                  safeToken={safeToken}
                  hideEmptyAction
                  emptyTitle="Your Safe is empty"
                  emptyDescription="Long-press any photo inside a Memory to move it into your private Safe folder."
                  onAddMemory={() => {}}
                  onOpenMemory={(mem) => {
                    setSelectedMemoryId(mem.id);
                    setPhotoSort('custom');
                  }}
                />
              </div>
            )}
          </div>

          {/* Long-press confirmation to move photo back to public Memory album */}
          <Sheet
            open={Boolean(restoreCandidate)}
            onClose={() => {
              if (!movingId) setRestoreCandidate(null);
            }}
            dismissible={!movingId}
            title="Move back to Album?"
            description="Returns this photo to its regular Memory album and moves it out of Drive Safe."
            footer={
              <div className="grid grid-cols-2 gap-2">
                <Button variant="secondary" disabled={Boolean(movingId)} onClick={() => setRestoreCandidate(null)}>
                  Cancel
                </Button>
                <Button
                  loading={Boolean(movingId)}
                  onClick={() => restoreCandidate && void handleMoveBackToAlbum(restoreCandidate)}
                >
                  <FolderOutput className="w-3.5 h-3.5 mr-1.5" />
                  Move back
                </Button>
              </div>
            }
          >
            {restoreCandidate && (
              <div className="flex items-center gap-3 rounded-2xl bg-white/[0.03] border border-white/[0.08] p-2.5">
                <div className="w-14 h-14 rounded-xl overflow-hidden bg-zinc-900 shrink-0">
                  <DrivePhotoImg
                    photoId={restoreCandidate.id}
                    thumbnailUrl={restoreCandidate.thumbnailUrl}
                    safeToken={safeToken ?? undefined}
                    version={restoreCandidate.version}
                    alt={restoreCandidate.fileName}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white truncate">{restoreCandidate.fileName}</p>
                  <p className="text-[11px] text-zinc-400 truncate">
                    {selectedMemory?.title ?? 'Memory'}
                  </p>
                </div>
              </div>
            )}
          </Sheet>

          {/* Unlocked Safe Fullscreen Lightbox */}
          {currentLightbox && safeToken && selectedMemory && (
            <div
              className="fixed inset-0 z-[140] bg-black flex flex-col"
              role="dialog"
              aria-modal="true"
              aria-label="Safe photo preview"
            >
              <header className="shrink-0 h-14 px-4 flex items-center justify-between gap-2 pt-[env(safe-area-inset-top,0px)]">
                <button
                  type="button"
                  onClick={() => {
                    setLightboxIdx(null);
                    setConfirmDelete(false);
                  }}
                  aria-label="Back to Safe memory"
                  className="w-11 h-11 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-white flex items-center justify-center cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="text-center min-w-0">
                  <span className="text-xs font-semibold text-white truncate block">{selectedMemory.title}</span>
                  <span className="text-[11px] font-mono text-zinc-400 block">
                    {formatShortDateLabel(selectedMemory.memoryDate)} · {(lightboxIdx ?? 0) + 1}/{displayedPhotos.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDownload(currentLightbox)}
                  aria-label="Download photo"
                  className="w-11 h-11 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-zinc-200 flex items-center justify-center cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                </button>
              </header>

              <div className="relative flex-1 min-h-0 flex items-center justify-center px-3 sm:px-12">
                {lightboxIdx! > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDelete(false);
                      setLightboxIdx((i) => Math.max(0, (i ?? 0) - 1));
                    }}
                    aria-label="Previous Safe photo"
                    className="hidden sm:flex absolute left-4 z-10 w-10 h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-white items-center justify-center cursor-pointer"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                )}

                <DrivePhotoImg
                  photoId={currentLightbox.id}
                  thumbnailUrl={currentLightbox.thumbnailUrl}
                  preferOriginal
                  safeToken={safeToken}
                  version={currentLightbox.version}
                  alt={currentLightbox.fileName}
                  className="max-h-full max-w-full object-contain rounded-xl"
                />

                {lightboxIdx! < displayedPhotos.length - 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDelete(false);
                      setLightboxIdx((i) => Math.min(displayedPhotos.length - 1, (i ?? 0) + 1));
                    }}
                    aria-label="Next Safe photo"
                    className="hidden sm:flex absolute right-4 z-10 w-10 h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-white items-center justify-center cursor-pointer"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                )}
              </div>

              <footer className="shrink-0 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={movingId === currentLightbox.id || deleting}
                  onClick={() => void handleMoveBackToAlbum(currentLightbox)}
                  className="h-10 px-4 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <FolderOutput className="w-3.5 h-3.5" />
                  <span>{movingId === currentLightbox.id ? 'Moving…' : 'Move back to Album'}</span>
                </button>

                {confirmDelete ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => setConfirmDelete(false)}
                      className="h-10 px-3 rounded-full bg-white/[0.08] text-xs font-semibold text-zinc-200 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => void handleDeletePhoto(currentLightbox)}
                      className="h-10 px-4 rounded-full bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {deleting ? 'Deleting…' : 'Confirm Delete'}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={deleting || Boolean(movingId)}
                    onClick={() => setConfirmDelete(true)}
                    className="h-10 px-4 rounded-full bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                )}
              </footer>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
