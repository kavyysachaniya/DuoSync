// Full-screen swipeable lightbox for Memory gallery photos (loads full resolution from Google Drive via Bearer auth).
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, animate, motion, useMotionValue } from 'motion/react';
import { ChevronLeft, ChevronRight, ExternalLink, Pencil, Trash2, X } from 'lucide-react';
import { api } from '../../services/apiClient';
import { useBackLayer } from '../../design/backStack';
import { rubberBandOffset, spring } from '../../design/motion';
import type { DateMemoryPhotoDoc, DatesBundle } from '../../types';
import { AnimatedCheck, IconMorph, useToast } from '../ui';
import { DrivePhotoImg } from './DrivePhotoImg';
import { PhotoEditorSheet } from './PhotoEditorSheet';

interface MemoryLightboxProps {
  photos: DateMemoryPhotoDoc[];
  initialIndex: number;
  open: boolean;
  coverPhotoId: string | null;
  driveFolderUrl: string | null;
  onClose: () => void;
  onSetCover: (photoId: string) => void;
  onDeletePhoto: (photoId: string) => void;
  onBundleChange?: (bundle: DatesBundle) => void;
}

export const MemoryLightbox: React.FC<MemoryLightboxProps> = ({
  photos,
  initialIndex,
  open,
  coverPhotoId,
  driveFolderUrl,
  onClose,
  onSetCover,
  onDeletePhoto,
  onBundleChange,
}) => {
  const toast = useToast();
  const [index, setIndex] = useState(initialIndex);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editSource, setEditSource] = useState<Blob | null>(null);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const touchStartX = useRef<number | null>(null);
  const wasOpenRef = useRef(false);
  const dragX = useMotionValue(0);

  useBackLayer(open && !editSource, onClose);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setIndex(Math.min(Math.max(0, initialIndex), Math.max(0, photos.length - 1)));
      setConfirmDelete(false);
    } else if (open) {
      setIndex((prev) => Math.min(prev, Math.max(0, photos.length - 1)));
    }
    wasOpenRef.current = open;
  }, [open, initialIndex, photos.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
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
  }, [open, photos.length, onClose]);

  const current = photos[index];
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
          }}
          onTouchMove={(e) => {
            const start = touchStartX.current;
            const cur = e.touches[0]?.clientX;
            if (start == null || cur == null) return;
            const dx = cur - start;
            const atStart = index === 0 && dx > 0;
            const atEnd = index === photos.length - 1 && dx < 0;
            dragX.set(atStart || atEnd ? rubberBandOffset(dx, 32) : dx * 0.45);
          }}
          onTouchEnd={(e) => {
            const start = touchStartX.current;
            const end = e.changedTouches[0]?.clientX;
            touchStartX.current = null;
            animate(dragX, 0, spring.swipe);
            if (start == null || end == null) return;
            const dx = end - start;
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
              aria-label="Close photo"
              className="w-11 h-11 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <span className="text-xs font-mono text-zinc-400">
              {index + 1} / {photos.length}
            </span>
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

          <footer className="shrink-0 px-4 py-3 flex flex-wrap items-center justify-center gap-2">
            {onBundleChange && (
              <button
                type="button"
                disabled={loadingEdit}
                onClick={async () => {
                  setLoadingEdit(true);
                  try {
                    const blob = await api.dates.fetchOriginalBlob(current.id, current.version);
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
              <button
                type="button"
                onClick={() => {
                  const id = current.id;
                  setConfirmDelete(false);
                  onDeletePhoto(id);
                  if (photos.length <= 1) onClose();
                  else setIndex((i) => Math.max(0, i - 1));
                }}
                className="h-10 px-4 rounded-full bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Move to Drive Trash</span>
              </button>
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
                  }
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
