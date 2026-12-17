// Full-screen swipeable lightbox for Memory gallery photos (loads full resolution from Google Drive via Bearer auth).
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, ExternalLink, Star, Trash2, X } from 'lucide-react';
import { useBackLayer } from '../../design/backStack';
import { spring } from '../../design/motion';
import type { DateMemoryPhotoDoc } from '../../types';
import { DrivePhotoImg } from './DrivePhotoImg';

interface MemoryLightboxProps {
  photos: DateMemoryPhotoDoc[];
  initialIndex: number;
  open: boolean;
  coverPhotoId: string | null;
  driveFolderUrl: string | null;
  onClose: () => void;
  onSetCover: (photoId: string) => void;
  onDeletePhoto: (photoId: string) => void;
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
}) => {
  const [index, setIndex] = useState(initialIndex);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const touchStartX = useRef<number | null>(null);

  useBackLayer(open, onClose);

  useEffect(() => {
    if (open) {
      setIndex(Math.min(Math.max(0, initialIndex), Math.max(0, photos.length - 1)));
      setConfirmDelete(false);
    }
  }, [open, initialIndex, photos.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(photos.length - 1, i + 1));
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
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
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-[90] bg-black/95 backdrop-blur-xl flex flex-col select-none"
          style={{ paddingTop: 'var(--sat)', paddingBottom: 'var(--sab)' }}
          onTouchStart={(e) => {
            touchStartX.current = e.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(e) => {
            const start = touchStartX.current;
            const end = e.changedTouches[0]?.clientX;
            touchStartX.current = null;
            if (start == null || end == null) return;
            const dx = end - start;
            if (dx < -48 && index < photos.length - 1) setIndex((i) => i + 1);
            if (dx > 48 && index > 0) setIndex((i) => i - 1);
          }}
        >
          <header className="shrink-0 h-14 px-4 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close photo"
              className="w-10 h-10 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-white flex items-center justify-center cursor-pointer"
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
                  className="w-10 h-10 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-zinc-200 flex items-center justify-center"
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
              initial={{ opacity: 0.4, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={spring.snappy}
              className="w-full h-full flex items-center justify-center"
            >
              <DrivePhotoImg
                photoId={current.id}
                thumbnailUrl={current.thumbnailUrl}
                preferOriginal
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

          <footer className="shrink-0 px-4 py-3 flex items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => onSetCover(current.id)}
              disabled={coverPhotoId === current.id}
              className={`h-10 px-4 rounded-full text-xs font-semibold flex items-center gap-1.5 border transition-colors cursor-pointer ${
                coverPhotoId === current.id
                  ? 'bg-rose-400/20 border-rose-400/45 text-rose-200 cursor-default'
                  : 'bg-white/[0.07] hover:bg-white/[0.14] border-white/10 text-zinc-100'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${coverPhotoId === current.id ? 'fill-current' : ''}`} />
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
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
