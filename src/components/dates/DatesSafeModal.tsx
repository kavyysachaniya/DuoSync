// Stealth Couple Secret Safe Album (accessed exclusively via long-press on the Dates tab).
// Locks immediately on close, tab switch, or app backgrounding; zero tokens or photos persist locally.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderOutput,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../services/apiClient';
import { formatShortDateLabel } from '../../../shared/dates';
import type { DatesBundle, SafePhotoDoc } from '../../types';
import { useBackLayer } from '../../design/backStack';
import { useScrollLock } from '../../design/hooks';
import { Button, InlineError, PasswordInput, useToast } from '../ui';
import { DrivePhotoImg } from './DrivePhotoImg';

interface DatesSafeModalProps {
  open: boolean;
  onClose: () => void;
  onBundleChange: (bundle: DatesBundle) => void;
}

export const DatesSafeModal: React.FC<DatesSafeModalProps> = ({ open, onClose, onBundleChange }) => {
  const toast = useToast();
  useScrollLock(open);

  const [checking, setChecking] = useState(true);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [safeToken, setSafeToken] = useState<string | null>(null);
  const [photos, setPhotos] = useState<SafePhotoDoc[]>([]);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const lockAndReset = useCallback(() => {
    setSafeToken(null);
    setPhotos([]);
    setPassword('');
    setConfirmPassword('');
    setError(null);
    setBusy(false);
    setLightboxIdx(null);
    setMovingId(null);
    setConfirmDelete(false);
    setDeleting(false);
  }, []);

  const handleCloseAndLock = useCallback(() => {
    lockAndReset();
    onClose();
  }, [lockAndReset, onClose]);

  useBackLayer(open && lightboxIdx !== null, () => {
    setLightboxIdx(null);
    setConfirmDelete(false);
  });
  useBackLayer(open && lightboxIdx === null, handleCloseAndLock, !busy && !deleting && !movingId);

  // Immediately lock and close when backgrounding / switching apps (no peeking via app switcher)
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

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 4) {
      setError('Choose a Safe password of at least 4 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.dates.safeSetup(password);
      if (!mountedRef.current) return;
      setSafeToken(res.safeToken);
      setConfigured(true);
      setPassword('');
      setConfirmPassword('');
      setPhotos([]);
      toast('Shared Safe password saved');
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : 'Could not set Safe password.');
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError('Enter the shared Safe password.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.dates.safeUnlock(password);
      if (!mountedRef.current) return;
      setSafeToken(res.safeToken);
      setPhotos(res.photos);
      setPassword('');
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : 'Could not unlock Safe.');
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleMoveBackToAlbum = async (photo: SafePhotoDoc) => {
    if (!safeToken || movingId) return;
    setMovingId(photo.id);
    try {
      const res = await api.dates.movePhotoSafe(photo.id, false, safeToken);
      onBundleChange(res.bundle);
      if (res.safePhotos) {
        setPhotos(res.safePhotos);
      } else {
        setPhotos((prev) => prev.filter((p) => p.id !== photo.id));
      }
      setLightboxIdx((idx) => {
        if (idx === null) return null;
        const nextLen = (res.safePhotos?.length ?? Math.max(0, photos.length - 1));
        if (nextLen <= 0) return null;
        return Math.min(idx, nextLen - 1);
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
      const nextPhotos = photos.filter((p) => p.id !== photo.id);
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

  const currentLightbox = lightboxIdx !== null ? photos[lightboxIdx] ?? null : null;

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
                    {photos.length} {photos.length === 1 ? 'photo' : 'photos'}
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
          <div className="flex-1 min-h-0 overflow-y-auto px-4 py-6">
            {checking ? (
              <div className="h-full flex items-center justify-center">
                <Loader2 className="w-6 h-6 animate-spin text-zinc-400" />
              </div>
            ) : !safeToken ? (
              <div className="min-h-full flex items-center justify-center">
                <div className="w-full max-w-sm rounded-3xl bg-[#0A0A0F] border border-white/[0.09] p-6 space-y-5 shadow-2xl">
                  <div className="text-center space-y-2">
                    <div className="w-12 h-12 rounded-2xl bg-white/[0.06] border border-white/10 text-accent-300 flex items-center justify-center mx-auto">
                      {configured ? <Lock className="w-5 h-5" /> : <KeyRound className="w-5 h-5" />}
                    </div>
                    <h3 className="text-lg font-bold font-display text-white">
                      {configured ? 'Unlock Safe' : 'Create Safe Password'}
                    </h3>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      {configured
                        ? 'Enter your shared Safe password to view hidden date photos.'
                        : 'Set one shared password between you two. You can update it anytime in Settings.'}
                    </p>
                  </div>

                  {configured ? (
                    <form onSubmit={handleUnlock} className="space-y-3">
                      <PasswordInput
                        autoFocus
                        autoComplete="off"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Shared Safe password"
                        aria-label="Shared Safe password"
                      />
                      <InlineError message={error} />
                      <Button type="submit" block loading={busy} disabled={!password}>
                        Unlock Safe
                      </Button>
                    </form>
                  ) : (
                    <form onSubmit={handleSetup} className="space-y-3">
                      <PasswordInput
                        autoFocus
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Shared Safe password (min 4 chars)"
                        aria-label="Shared Safe password"
                      />
                      <PasswordInput
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Confirm Safe password"
                        aria-label="Confirm Safe password"
                      />
                      <InlineError message={error} />
                      <Button type="submit" block loading={busy} disabled={password.length < 4 || !confirmPassword}>
                        Save & Open Safe
                      </Button>
                    </form>
                  )}
                </div>
              </div>
            ) : photos.length === 0 ? (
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
              <div className="max-w-3xl mx-auto columns-2 sm:columns-3 gap-3 space-y-3">
                {photos.map((photo, idx) => (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => {
                      setConfirmDelete(false);
                      setLightboxIdx(idx);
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
                      <span className="block text-[11px] font-semibold text-white truncate">{photo.memoryTitle}</span>
                      <span className="block text-[10px] font-mono text-zinc-300">
                        {formatShortDateLabel(photo.memoryDate)}
                      </span>
                    </span>
                  </button>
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
                    {formatShortDateLabel(currentLightbox.memoryDate)} · {(lightboxIdx ?? 0) + 1}/{photos.length}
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

                {lightboxIdx! < photos.length - 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDelete(false);
                      setLightboxIdx((i) => Math.min(photos.length - 1, (i ?? 0) + 1));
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
