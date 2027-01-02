// Full-screen swipeable lightbox for Memory gallery photos (loads full resolution from Google Drive via Bearer auth).
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, animate, motion, useMotionValue } from 'motion/react';
import { ArrowLeft, ChevronLeft, ChevronRight, ExternalLink, FolderOutput, Pencil, Trash2 } from 'lucide-react';
import { api } from '../../services/apiClient';
import { useBackLayer } from '../../design/backStack';
import { rubberBandOffset, spring } from '../../design/motion';
import type { DateMemoryDoc, DateMemoryPhotoDoc, DatesBundle } from '../../types';
import { AnimatedCheck, HoldToConfirmButton, IconMorph, useToast } from '../ui';
import { DrivePhotoImg } from './DrivePhotoImg';
import { PhotoEditorSheet } from './PhotoEditorSheet';

interface MemoryLightboxProps {
  photos: DateMemoryPhotoDoc[];
  initialIndex: number;
  open: boolean;
  coverPhotoId: string | null;
  driveFolderUrl: string | null;
  safeToken?: string;
  onClose: () => void;
  onSetCover: (photoId: string) => void;
  onDeletePhoto: (photoId: string, permanent?: boolean) => Promise<boolean | void> | boolean | void;
  onPhotoReplaced?: (photoId: string) => void;
  onBundleChange?: (bundle: DatesBundle) => void;
  onSafeMemoriesChange?: (memories: DateMemoryDoc[]) => void;
  onMoveOutOfSafe?: (photoId: string) => Promise<void> | void;
}

interface EditTargetState {
  id: string;
  fileName: string;
  mimeType: string;
  blob: Blob;
}

export const MemoryLightbox: React.FC<MemoryLightboxProps> = ({
  photos,
  initialIndex,
  open,
  coverPhotoId,
  driveFolderUrl,
  safeToken,
  onClose,
  onSetCover,
  onDeletePhoto,
  onPhotoReplaced,
  onBundleChange,
  onSafeMemoriesChange,
  onMoveOutOfSafe,
}) => {
  const toast = useToast();
  const [index, setIndex] = useState(initialIndex);
  const [activePhotoId, setActivePhotoId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editTarget, setEditTarget] = useState<EditTargetState | null>(null);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [captionEditing, setCaptionEditing] = useState(false);
  const [captionDraft, setCaptionDraft] = useState('');
  const [savingCaption, setSavingCaption] = useState(false);
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);
  const wasOpenRef = useRef(false);
  const dragX = useMotionValue(0);

  useBackLayer(open, onClose, !editTarget && !captionEditing && !deleting);

  useEffect(() => {
    if (!open) {
      setActivePhotoId(null);
      setEditTarget(null);
      setDeleting(false);
      setConfirmDelete(false);
      setCaptionEditing(false);
      wasOpenRef.current = false;
      return;
    }

    if (!wasOpenRef.current) {
      const nextIdx = Math.min(Math.max(0, initialIndex), Math.max(0, photos.length - 1));
      setIndex(nextIdx);
      setActivePhotoId(photos[nextIdx]?.id ?? null);
      setConfirmDelete(false);
      setCaptionEditing(false);
      setDeleting(false);
      setEditTarget(null);
    } else if (activePhotoId) {
      const matched = photos.findIndex((p) => p.id === activePhotoId);
      if (matched >= 0) {
        if (matched !== index) setIndex(matched);
      } else {
        const clamped = Math.min(index, Math.max(0, photos.length - 1));
        setIndex(clamped);
        setActivePhotoId(photos[clamped]?.id ?? null);
      }
    } else {
      const clamped = Math.min(index, Math.max(0, photos.length - 1));
      setIndex(clamped);
      setActivePhotoId(photos[clamped]?.id ?? null);
    }
    wasOpenRef.current = open;
  }, [open, initialIndex, photos, activePhotoId, index]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (editTarget || deleting) return;
      if (captionEditing) {
        if (e.key === 'Escape') setCaptionEditing(false);
        return;
      }
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') {
        const nextIdx = Math.min(photos.length - 1, index + 1);
        setConfirmDelete(false);
        setIndex(nextIdx);
        setActivePhotoId(photos[nextIdx]?.id ?? null);
      }
      if (e.key === 'ArrowLeft') {
        const prevIdx = Math.max(0, index - 1);
        setConfirmDelete(false);
        setIndex(prevIdx);
        setActivePhotoId(photos[prevIdx]?.id ?? null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, editTarget, deleting, captionEditing, photos, index, onClose]);

  const matchedIndex = activePhotoId ? photos.findIndex((p) => p.id === activePhotoId) : -1;
  const effectiveIndex = matchedIndex >= 0 ? matchedIndex : Math.min(Math.max(0, index), Math.max(0, photos.length - 1));
  const current = photos[effectiveIndex];

  useEffect(() => {
    setCaptionDraft(current?.caption || '');
    setCaptionEditing(false);
    setConfirmDelete(false);
  }, [current?.id, current?.caption]);
  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && current && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Photo lightbox"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-[90] bg-black/95 backdrop-blur-xl flex flex-col select-none"
          style={{ paddingTop: 'var(--sat)', paddingBottom: 'var(--sab)' }}
          onTouchStart={(e) => {
            if (deleting || editTarget) return;
            touchStartX.current = e.touches[0]?.clientX ?? null;
            touchStartY.current = e.touches[0]?.clientY ?? null;
          }}
          onTouchMove={(e) => {
            if (deleting || editTarget) return;
            const startX = touchStartX.current;
            const curX = e.touches[0]?.clientX;
            if (startX == null || curX == null) return;
            const dx = curX - startX;
            const atStart = effectiveIndex === 0 && dx > 0;
            const atEnd = effectiveIndex === photos.length - 1 && dx < 0;
            const edgeDismiss = startX <= 28 && dx > 0;
            dragX.set(edgeDismiss ? dx * 0.7 : atStart || atEnd ? rubberBandOffset(dx, 32) : dx * 0.45);
          }}
          onTouchEnd={(e) => {
            const startX = touchStartX.current;
            const startY = touchStartY.current;
            const endX = e.changedTouches[0]?.clientX;
            const endY = e.changedTouches[0]?.clientY;
            touchStartX.current = null;
            touchStartY.current = null;
            animate(dragX, 0, spring.swipe);
            if (deleting || editTarget || startX == null || endX == null) return;
            const dx = endX - startX;
            const dy = startY != null && endY != null ? endY - startY : 0;
            // Left-edge swipe back, first-photo right-swipe back, or downward swipe back
            if (
              (startX <= 28 && dx > 76 && Math.abs(dx) > Math.abs(dy) * 1.2) ||
              (effectiveIndex === 0 && dx > 86 && Math.abs(dx) > Math.abs(dy) * 1.35) ||
              (dy > 96 && Math.abs(dy) > Math.abs(dx) * 1.35)
            ) {
              onClose();
              return;
            }
            if (dx < -48 && effectiveIndex < photos.length - 1) {
              const nextIdx = effectiveIndex + 1;
              setConfirmDelete(false);
              setIndex(nextIdx);
              setActivePhotoId(photos[nextIdx]?.id ?? null);
            }
            if (dx > 48 && effectiveIndex > 0) {
              const prevIdx = effectiveIndex - 1;
              setConfirmDelete(false);
              setIndex(prevIdx);
              setActivePhotoId(photos[prevIdx]?.id ?? null);
            }
          }}
        >
          <header className="shrink-0 h-14 px-4 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="w-11 h-11 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-white flex items-center justify-center cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="text-center min-w-0">
              <span className="text-xs font-mono text-zinc-300 block">
                {effectiveIndex + 1} / {photos.length}
              </span>
              {current.uploadedByName && (
                <span className="text-[11px] text-zinc-400 truncate block">
                  Added by {current.uploadedByName}
                  {current.createdAt
                    ? ` · ${new Date(current.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
                    : ''}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {driveFolderUrl && (
                <a
                  href={driveFolderUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open in Google Drive"
                  className="w-11 h-11 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-zinc-200 flex items-center justify-center"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
              )}
            </div>
          </header>

          <div className="relative flex-1 min-h-0 flex items-center justify-center px-3 sm:px-12">
            {effectiveIndex > 0 && (
              <button
                type="button"
                disabled={deleting}
                onClick={() => {
                  const prevIdx = Math.max(0, effectiveIndex - 1);
                  setConfirmDelete(false);
                  setIndex(prevIdx);
                  setActivePhotoId(photos[prevIdx]?.id ?? null);
                }}
                aria-label="Previous photo"
                className="hidden sm:flex absolute left-4 z-10 w-10 h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-white items-center justify-center cursor-pointer disabled:opacity-40"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <motion.div
              key={current.id}
              style={{ x: dragX }}
              initial={{ opacity: 0.4, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={spring.expand}
              className="w-full h-full flex items-center justify-center will-change-transform"
            >
              <DrivePhotoImg
                photoId={current.id}
                thumbnailUrl={current.thumbnailUrl}
                preferOriginal
                safeToken={safeToken}
                version={current.version}
                alt={current.fileName}
                className="max-h-full max-w-full object-contain rounded-xl"
              />
            </motion.div>

            {effectiveIndex < photos.length - 1 && (
              <button
                type="button"
                disabled={deleting}
                onClick={() => {
                  const nextIdx = Math.min(photos.length - 1, effectiveIndex + 1);
                  setConfirmDelete(false);
                  setIndex(nextIdx);
                  setActivePhotoId(photos[nextIdx]?.id ?? null);
                }}
                aria-label="Next photo"
                className="hidden sm:flex absolute right-4 z-10 w-10 h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-white items-center justify-center cursor-pointer disabled:opacity-40"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>

          {onBundleChange && (
            <div className="shrink-0 px-4 pt-2 flex justify-center">
              {captionEditing ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setSavingCaption(true);
                    try {
                      const next = await api.dates.updatePhotoCaption(
                        current.id,
                        captionDraft.trim(),
                        safeToken,
                        onSafeMemoriesChange
                      );
                      onBundleChange(next);
                      setCaptionEditing(false);
                      toast(captionDraft.trim() ? 'Caption saved' : 'Caption cleared');
                    } catch (err) {
                      toast(err instanceof Error ? err.message : 'Could not save caption.', 'error');
                    } finally {
                      setSavingCaption(false);
                    }
                  }}
                  className="w-full max-w-md flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={captionDraft}
                    onChange={(e) => setCaptionDraft(e.target.value)}
                    placeholder="Write a note about this moment..."
                    maxLength={500}
                    autoFocus
                    className="flex-1 h-9 rounded-full bg-white/[0.08] border border-white/15 px-3.5 text-xs text-white placeholder:text-zinc-400 focus:outline-none focus:border-white/35"
                  />
                  <button
                    type="submit"
                    disabled={savingCaption}
                    className="h-9 px-3.5 rounded-full bg-white text-zinc-950 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {savingCaption ? '…' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCaptionDraft(current.caption || '');
                      setCaptionEditing(false);
                    }}
                    className="h-9 px-3 rounded-full bg-white/[0.08] text-xs font-medium text-zinc-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setCaptionEditing(true)}
                  className="max-w-lg text-center px-3 py-1 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-200 transition-colors cursor-pointer"
                >
                  {current.caption ? current.caption : '+ Add photo caption'}
                </button>
              )}
            </div>
          )}

          <footer className="shrink-0 px-4 py-3 flex flex-wrap items-center justify-center gap-2">
            {onBundleChange && (
              <button
                type="button"
                disabled={loadingEdit || deleting}
                onClick={async () => {
                  const target = { id: current.id, fileName: current.fileName, mimeType: current.mimeType, version: current.version };
                  setLoadingEdit(true);
                  try {
                    const blob = await api.dates.fetchOriginalBlob(target.id, target.version, safeToken);
                    setEditTarget({ id: target.id, fileName: target.fileName, mimeType: target.mimeType, blob });
                  } catch (err) {
                    toast(err instanceof Error ? err.message : 'Could not load original photo.', 'error');
                  } finally {
                    setLoadingEdit(false);
                  }
                }}
                className="h-10 px-4 rounded-full text-xs font-semibold flex items-center gap-1.5 border bg-white/[0.07] hover:bg-white/[0.14] border-white/10 text-zinc-100 cursor-pointer disabled:opacity-50"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>{loadingEdit ? 'Loading…' : 'Edit'}</span>
              </button>
            )}

            {onMoveOutOfSafe && (
              <button
                type="button"
                disabled={deleting}
                onClick={async () => {
                  const pid = current.id;
                  const fallbackPhoto = photos[effectiveIndex + 1] ?? photos[effectiveIndex - 1] ?? null;
                  setDeleting(true);
                  try {
                    await onMoveOutOfSafe(pid);
                    if (photos.length <= 1 || !fallbackPhoto) {
                      onClose();
                    } else {
                      setActivePhotoId(fallbackPhoto.id);
                      setIndex((i) => Math.max(0, Math.min(i, photos.length - 2)));
                    }
                  } finally {
                    setDeleting(false);
                  }
                }}
                className="h-10 px-4 rounded-full text-xs font-semibold flex items-center gap-1.5 border bg-white text-zinc-950 hover:bg-zinc-200 border-white cursor-pointer disabled:opacity-50"
              >
                <FolderOutput className="w-3.5 h-3.5" />
                <span>Move to Album</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onSetCover(current.id)}
              disabled={coverPhotoId === current.id || deleting}
              className={`min-h-[44px] px-4 rounded-full text-xs font-semibold flex items-center gap-1.5 border transition-all cursor-pointer active:scale-95 disabled:opacity-50 ${
                coverPhotoId === current.id
                  ? 'bg-accent-500/20 border-accent-400/45 text-accent-200 cursor-default'
                  : 'bg-white/[0.07] hover:bg-white/[0.14] border-white/10 text-zinc-100'
              }`}
            >
              <IconMorph iconKey={coverPhotoId === current.id ? 'cover' : 'plain'}>
                {coverPhotoId === current.id ? <AnimatedCheck className="w-3.5 h-3.5" strokeWidth={2.5} /> : null}
              </IconMorph>
              <span>{coverPhotoId === current.id ? 'Cover Photo' : 'Set as Cover'}</span>
            </button>

            {confirmDelete ? (
              <div className="flex items-center justify-center gap-1.5">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(false)}
                  className="h-10 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/10 text-xs font-semibold text-zinc-200 cursor-pointer shrink-0 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={async () => {
                    const id = current.id;
                    const fallbackPhoto = photos[effectiveIndex + 1] ?? photos[effectiveIndex - 1] ?? null;
                    setDeleting(true);
                    try {
                      const ok = await onDeletePhoto(id, false);
                      if (ok !== false) {
                        setConfirmDelete(false);
                        if (photos.length <= 1 || !fallbackPhoto) onClose();
                        else {
                          setActivePhotoId(fallbackPhoto.id);
                          setIndex((i) => Math.max(0, Math.min(i, photos.length - 2)));
                        }
                      }
                    } finally {
                      setDeleting(false);
                    }
                  }}
                  className="h-10 px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/10 text-xs font-semibold text-zinc-200 whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  {deleting ? 'Removing…' : 'Trash'}
                </button>
                <HoldToConfirmButton
                  size="sm"
                  radius={999}
                  tone="danger"
                  className="!min-h-[40px] !h-10 !px-3.5 !text-xs"
                  label="Delete Permanently"
                  holdMessage="Hold to Delete Photo Permanently"
                  holdingLabel="Deleting…"
                  loading={deleting}
                  disabled={deleting}
                  onConfirm={async () => {
                    const id = current.id;
                    const fallbackPhoto = photos[effectiveIndex + 1] ?? photos[effectiveIndex - 1] ?? null;
                    setDeleting(true);
                    try {
                      const ok = await onDeletePhoto(id, true);
                      if (ok !== false) {
                        setConfirmDelete(false);
                        if (photos.length <= 1 || !fallbackPhoto) onClose();
                        else {
                          setActivePhotoId(fallbackPhoto.id);
                          setIndex((i) => Math.max(0, Math.min(i, photos.length - 2)));
                        }
                      }
                    } finally {
                      setDeleting(false);
                    }
                  }}
                />
              </div>
            ) : (
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDelete(true)}
                className="h-10 px-4 rounded-full bg-white/[0.07] hover:bg-rose-500/20 border border-white/10 hover:border-rose-400/40 text-xs font-semibold text-rose-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            )}
          </footer>

          <PhotoEditorSheet
            open={Boolean(editTarget)}
            source={editTarget?.blob ?? null}
            sourceName={editTarget?.fileName}
            sourceMimeType={editTarget?.mimeType}
            saving={savingEdit}
            onCancel={() => {
              if (!savingEdit) setEditTarget(null);
            }}
            onSave={async (result) => {
              if (!onBundleChange || !editTarget) return;
              const targetId = editTarget.id;
              setSavingEdit(true);
              try {
                const next = await api.dates.replacePhotoInDrive(
                  result.blob,
                  { targetType: 'memory', targetId },
                  {
                    mimeType: result.mimeType,
                    width: result.width,
                    height: result.height,
                    thumbnailData: result.thumbnailData,
                  },
                  undefined,
                  undefined,
                  safeToken,
                  onSafeMemoriesChange
                );
                onPhotoReplaced?.(targetId);
                onBundleChange(next);
                setEditTarget(null);
                toast('Photo updated in Google Drive');
              } catch (err) {
                toast(err instanceof Error ? err.message : 'Could not update photo in Drive.', 'error');
              } finally {
                setSavingEdit(false);
              }
            }}
          />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
