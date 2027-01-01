// Stealth Couple Secret Safe Album (accessed exclusively via long-press on the Dates tab).
// Features a custom 4-digit number-only passcode screen (Snapchat My Eyes Only style),
// date-wise grouped Safe gallery, and instant re-lock on close or app backgrounding.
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
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../services/apiClient';
import { formatShortDateLabel } from '../../../shared/dates';
import type { DatesBundle, SafePhotoDoc } from '../../types';
import { useBackLayer } from '../../design/backStack';
import { useScrollLock } from '../../design/hooks';
import { useToast } from '../ui';
import { DrivePhotoImg } from './DrivePhotoImg';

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

export const DatesSafeModal: React.FC<DatesSafeModalProps> = ({ open, onClose, onBundleChange }) => {
  const toast = useToast();
  useScrollLock(open);

  const [checking, setChecking] = useState(true);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [safeToken, setSafeToken] = useState<string | null>(null);
  const [photos, setPhotos] = useState<SafePhotoDoc[]>([]);

  const [pin, setPin] = useState('');
  const [setupFirstPin, setSetupFirstPin] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const mountedRef = useRef(true);
  const submitTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (submitTimerRef.current != null) window.clearTimeout(submitTimerRef.current);
    };
  }, []);

  const clearSubmitTimer = useCallback(() => {
    if (submitTimerRef.current != null) {
      window.clearTimeout(submitTimerRef.current);
      submitTimerRef.current = null;
    }
  }, []);

  const lockAndReset = useCallback(() => {
    clearSubmitTimer();
    setSafeToken(null);
    setPhotos([]);
    setPin('');
    setSetupFirstPin(null);
    setError(null);
    setBusy(false);
    setLightboxIdx(null);
    setMovingId(null);
    setConfirmDelete(false);
    setDeleting(false);
  }, [clearSubmitTimer]);

  const handleCloseAndLock = useCallback(() => {
    lockAndReset();
    onClose();
  }, [lockAndReset, onClose]);

  useBackLayer(open && lightboxIdx !== null, () => {
    setLightboxIdx(null);
    setConfirmDelete(false);
  });
  useBackLayer(open && lightboxIdx === null, handleCloseAndLock, !busy && !deleting && !movingId);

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
          setPhotos([]);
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
          setPhotos(res.photos);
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

  // Support physical/hardware keyboard numbers & Backspace while passcode screen is visible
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

  // Sort & group Safe photos date-wise (newest date first, preserving order for lightbox navigation)
  const { orderedPhotos, dateGroups } = useMemo(() => {
    const sorted = [...photos].sort((a, b) => {
      const dateCmp = (b.memoryDate || '').localeCompare(a.memoryDate || '');
      if (dateCmp !== 0) return dateCmp;
      return (b.safeMovedAt || b.createdAt || '').localeCompare(a.safeMovedAt || a.createdAt || '');
    });
    const groups: Array<{
      date: string;
      label: string;
      items: Array<{ photo: SafePhotoDoc; globalIdx: number }>;
    }> = [];
    const byDate = new Map<string, (typeof groups)[number]>();
    sorted.forEach((photo, idx) => {
      const key = photo.memoryDate || 'Unknown';
      let g = byDate.get(key);
      if (!g) {
        g = {
          date: key,
          label: photo.memoryDate ? formatShortDateLabel(photo.memoryDate) : 'Unknown Date',
          items: [],
        };
        byDate.set(key, g);
        groups.push(g);
      }
      g.items.push({ photo, globalIdx: idx });
    });
    return { orderedPhotos: sorted, dateGroups: groups };
  }, [photos]);

  const handleMoveBackToAlbum = async (photo: SafePhotoDoc) => {
    if (!safeToken || movingId) return;
    setMovingId(photo.id);
    try {
      const res = await api.dates.movePhotoSafe(photo.id, false, safeToken);
      onBundleChange(res.bundle);
      const nextList = res.safePhotos ?? orderedPhotos.filter((p) => p.id !== photo.id);
      setPhotos(nextList);
      setLightboxIdx((idx) => {
        if (idx === null || nextList.length <= 0) return null;
        return Math.min(idx, nextList.length - 1);
      });
      toast(`Moved back to ${photo.memoryTitle}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not move photo back.', 'error');
    } finally {
      if (mountedRef.current) setMovingId(null);
    }
  };

  const handleDeletePhoto = async (photo: SafePhotoDoc) => {
    if (!safeToken || deleting) return;
    setDeleting(true);
    try {
      const bundle = await api.dates.deletePhoto(photo.id, false, safeToken);
      onBundleChange(bundle);
      const nextPhotos = orderedPhotos.filter((p) => p.id !== photo.id);
      setPhotos(nextPhotos);
      setConfirmDelete(false);
      setLightboxIdx((idx) => {
        if (idx === null || nextPhotos.length === 0) return null;
        return Math.min(idx, nextPhotos.length - 1);
      });
      toast('Photo removed');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not remove photo.', 'error');
    } finally {
      if (mountedRef.current) setDeleting(false);
    }
  };

  const handleDownload = async (photo: SafePhotoDoc) => {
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

  const currentLightbox = lightboxIdx !== null ? orderedPhotos[lightboxIdx] ?? null : null;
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
          className="fixed inset-0 z-[130] bg-black/98 backdrop-blur-2xl flex flex-col"
          role="dialog"
          aria-modal="true"
          aria-label="Private Safe"
        >
          {/* Header */}
          <header className="shrink-0 h-14 px-4 border-b border-white/[0.08] flex items-center justify-between gap-3 pt-[env(safe-area-inset-top,0px)]">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-full bg-white/[0.07] border border-white/10 flex items-center justify-center text-accent-300 shrink-0">
                <Lock className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm font-bold font-display text-white truncate">Safe</h2>
                {safeToken && (
                  <p className="text-[11px] text-zinc-400">
                    {orderedPhotos.length} {orderedPhotos.length === 1 ? 'photo' : 'photos'}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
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
          <div className="flex-1 min-h-0 overflow-y-auto px-4 py-5 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))]">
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

                  {/* 4-dot passcode indicator */}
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

                  {/* Fixed-height error / status feedback slot */}
                  <div className="min-h-[22px] mb-4 flex items-center justify-center text-center">
                    {busy ? (
                      <span className="text-[11px] font-medium text-zinc-400">Verifying…</span>
                    ) : error ? (
                      <span className="text-xs font-medium text-rose-400">{error}</span>
                    ) : null}
                  </div>

                  {/* Custom Number-Only Keypad */}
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

                    {/* Bottom Left: Start Over during confirm step, otherwise balanced blank */}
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
            ) : orderedPhotos.length === 0 ? (
              <div className="min-h-full flex items-center justify-center">
                <div className="w-full max-w-sm rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-7 text-center space-y-3">
                  <div className="w-11 h-11 rounded-2xl bg-white/[0.06] border border-white/10 text-accent-300 flex items-center justify-center mx-auto">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <h3 className="text-base font-bold font-display text-white">Your Safe is empty</h3>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    Long-press any photo inside a Memory to move it into your private Safe folder.
                  </p>
                </div>
              </div>
            ) : (
              /* Date-Wise Grouped Safe Photos */
              <div className="max-w-3xl mx-auto space-y-6">
                {dateGroups.map((group) => (
                  <section key={group.date} className="space-y-2.5">
                    <div className="flex items-baseline justify-between gap-2 px-1 border-b border-white/[0.06] pb-1.5">
                      <h3 className="text-xs font-bold font-display tracking-wide text-zinc-200 uppercase">
                        {group.label}
                      </h3>
                      <span className="text-[11px] font-mono text-zinc-500">
                        {group.items.length} {group.items.length === 1 ? 'photo' : 'photos'}
                      </span>
                    </div>

                    <div className="columns-2 sm:columns-3 gap-2.5 space-y-2.5">
                      {group.items.map(({ photo, globalIdx }) => (
                        <button
                          key={photo.id}
                          type="button"
                          onClick={() => {
                            setConfirmDelete(false);
                            setLightboxIdx(globalIdx);
                          }}
                          className="group relative w-full break-inside-avoid rounded-2xl overflow-hidden border border-white/10 hover:border-white/25 bg-zinc-900 text-left block cursor-pointer"
                        >
                          <DrivePhotoImg
                            photoId={photo.id}
                            thumbnailUrl={photo.thumbnailUrl}
                            safeToken={safeToken}
                            version={photo.version}
                            alt={photo.fileName}
                            className="w-full h-auto object-cover block transition-transform duration-300 group-hover:scale-[1.02]"
                          />
                          <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-2.5 pb-2 pt-5">
                            <span className="block text-[11px] font-semibold text-white truncate">
                              {photo.memoryTitle}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </div>

          {/* Unlocked Safe Fullscreen Lightbox */}
          {currentLightbox && safeToken && (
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
                  aria-label="Back to Safe grid"
                  className="w-11 h-11 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-white flex items-center justify-center cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="text-center min-w-0">
                  <span className="text-xs font-semibold text-white truncate block">{currentLightbox.memoryTitle}</span>
                  <span className="text-[11px] font-mono text-zinc-400 block">
                    {formatShortDateLabel(currentLightbox.memoryDate)} · {(lightboxIdx ?? 0) + 1}/{orderedPhotos.length}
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

                {lightboxIdx! < orderedPhotos.length - 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDelete(false);
                      setLightboxIdx((i) => Math.min(orderedPhotos.length - 1, (i ?? 0) + 1));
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
