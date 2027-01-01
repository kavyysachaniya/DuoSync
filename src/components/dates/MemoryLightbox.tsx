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
  onDeletePhoto: (photoId: string, permanent?: boolean) => void;
  onBundleChange?: (bundle: DatesBundle) => void;
  onSafeMemoriesChange?: (memories: DateMemoryDoc[]) => void;
  onMoveOutOfSafe?: (photoId: string) => Promise<void> | void;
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
  onBundleChange,
  onSafeMemoriesChange,
  onMoveOutOfSafe,
}) => {
  const toast = useToast();
  const [index, setIndex] = useState(initialIndex);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editSource, setEditSource] = useState<Blob | null>(null);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [captionEditing, setCaptionEditing] = useState(false);
  const [captionDraft, setCaptionDraft] = useState('');
  const [savingCaption, setSavingCaption] = useState(false);
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);
  const wasOpenRef = useRef(false);
  const dragX = useMotionValue(0);

  useBackLayer(open, onClose, !editSource && !captionEditing);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setIndex(Math.min(Math.max(0, initialIndex), Math.max(0, photos.length - 1)));
      setConfirmDelete(false);
      setCaptionEditing(false);
    } else if (open) {
      setIndex((prev) => Math.min(prev, Math.max(0, photos.length - 1)));
    }
    wasOpenRef.current = open;
  }, [open, initialIndex, photos.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (editSource) return;
      if (captionEditing) {
        if (e.key === 'Escape') setCaptionEditing(false);
        return;
      }
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') {
        setConfirmDelete(false);
        setIndex((i) => Math.min(photos.length - 1, i + 1));
      }
      if (e.key === 'ArrowLeft') {
        setConfirmDelete(false);
        setIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, captionEditing, photos.length, onClose]);

  const current = photos[index];
  useEffect(() => {
    setCaptionDraft(current?.caption || '');
    setCaptionEditing(false);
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
            touchStartX.current = e.touches[0]?.clientX ?? null;
            touchStartY.current = e.touches[0]?.clientY ?? null;
          }}
          onTouchMove={(e) => {
            const startX = touchStartX.current;
            const curX = e.touches[0]?.clientX;
            if (startX == null || curX == null) return;
            const dx = curX - startX;
            const atStart = index === 0 && dx > 0;
            const atEnd = index === photos.length - 1 && dx < 0;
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
            if (startX == null || endX == null) return;
            const dx = endX - startX;
            const dy = startY != null && endY != null ? endY - startY : 0;
            // Left-edge swipe back, first-photo right-swipe back, or downward swipe back
            if (
              (startX <= 28 && dx > 76 && Math.abs(dx) > Math.abs(dy) * 1.2) ||
              (index === 0 && dx > 86 && Math.abs(dx) > Math.abs(dy) * 1.35) ||
              (dy > 96 && Math.abs(dy) > Math.abs(dx) * 1.35)
            ) {
              onClose();
              return;
            }
            if (dx < -48 && index < photos.length - 1) {
              setConfirmDelete(false);
              setIndex((i) => i + 1);
            }
            if (dx > 48 && index > 0) {
              setConfirmDelete(false);
              setIndex((i) => i - 1);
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
                {index + 1} / {photos.length}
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
            {index > 0 && (
              <button
                type="button"
                onClick={() => {
                  setConfirmDelete(false);
                  setIndex((i) => i - 1);
                }}
                aria-label="Previous photo"
                className="hidden sm:flex absolute left-4 z-10 w-10 h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-white items-center justify-center cursor-pointer"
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

            {index < photos.length - 1 && (
              <button
                type="button"
                onClick={() => {
                  setConfirmDelete(false);
                  setIndex((i) => i + 1);
                }}
                aria-label="Next photo"
                className="hidden sm:flex absolute right-4 z-10 w-10 h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-white items-center justify-center cursor-pointer"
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
                disabled={loadingEdit}
                onClick={async () => {
                  setLoadingEdit(true);
                  try {
                    const blob = await api.dates.fetchOriginalBlob(current.id, current.version, safeToken);
                    setEditSource(blob);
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
                onClick={async () => {
                  const pid = current.id;
                  await onMoveOutOfSafe(pid);
                  if (photos.length <= 1) onClose();
                  else setIndex((i) => Math.max(0, i - 1));
                }}
                className="h-10 px-4 rounded-full text-xs font-semibold flex items-center gap-1.5 border bg-white text-zinc-950 hover:bg-zinc-200 border-white cursor-pointer"
              >
                <FolderOutput className="w-3.5 h-3.5" />
                <span>Move to Album</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onSetCover(current.id)}
              disabled={coverPhotoId === current.id}
              className={`min-h-[44px] px-4 rounded-full text-xs font-semibold flex items-center gap-1.5 border transition-all cursor-pointer active:scale-95 ${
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
                  onClick={() => setConfirmDelete(false)}
                  className="h-10 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/10 text-xs font-semibold text-zinc-200 cursor-pointer shrink-0"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const id = current.id;
                    setConfirmDelete(false);
                    onDeletePhoto(id, false);
                    if (photos.length <= 1) onClose();
                    else setIndex((i) => Math.max(0, i - 1));
                  }}
                  className="h-10 px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/10 text-xs font-semibold text-zinc-200 whitespace-nowrap cursor-pointer"
                >
                  Trash
                </button>
                <HoldToConfirmButton
                  size="sm"
                  radius={999}
                  tone="danger"
                  className="!min-h-[40px] !h-10 !px-3.5 !text-xs"
                  label="Delete Permanently"
                  holdMessage="Hold to Delete Photo Permanently"
                  holdingLabel="Deleting…"
                  onConfirm={() => {
                    const id = current.id;
                    setConfirmDelete(false);
                    onDeletePhoto(id, true);
                    if (photos.length <= 1) onClose();
                    else setIndex((i) => Math.max(0, i - 1));
                  }}
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="h-10 px-4 rounded-full bg-white/[0.07] hover:bg-rose-500/20 border border-white/10 hover:border-rose-400/40 text-xs font-semibold text-rose-300 flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            )}
          </footer>

          <PhotoEditorSheet
            open={Boolean(editSource)}
            source={editSource}
            sourceName={current.fileName}
            sourceMimeType={current.mimeType}
            saving={savingEdit}
            onCancel={() => setEditSource(null)}
            onSave={async (result) => {
              if (!onBundleChange) return;
              setSavingEdit(true);
              try {
                const next = await api.dates.replacePhotoInDrive(
                  result.blob,
                  { targetType: 'memory', targetId: current.id },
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
                onBundleChange(next);
                setEditSource(null);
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
