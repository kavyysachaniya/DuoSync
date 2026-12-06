// The photo tile used by the "add a product" and "add a piece" forms, with its upload handling.
import React, { useCallback, useRef, useState } from 'react';
import { Camera, Loader2, Plus, Star, Trash2, X } from 'lucide-react';
import { api } from '../../services/apiClient';
import { PhotoAdjustSheet } from './PhotoAdjustSheet';

export interface UploadedPhotoEntry {
  mediaId: string;
  url: string;
  sampleUrl?: string;
}

/** Multi-photo upload & queue manager for clothing pieces (up to `maxPhotos`). */
export function useMultiPhotoUpload(kind: 'wardrobe', maxPhotos = 8) {
  const session = useRef(0);
  const drafts = useRef<string[]>([]);
  const dirtyRef = useRef(false);
  const [photos, setPhotos] = useState<UploadedPhotoEntry[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [queue, setQueue] = useState<File[]>([]);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const discard = (keepIds: ReadonlySet<string> = new Set()) => {
    const ids = drafts.current.filter((id) => !keepIds.has(id));
    drafts.current = [];
    ids.forEach((id) => void api.media.remove(id).catch(() => undefined));
  };

  const reset = useCallback((initial: Array<{ mediaId?: string | null; url?: string }>) => {
    session.current += 1;
    drafts.current = [];
    dirtyRef.current = false;
    const cleaned: UploadedPhotoEntry[] = [];
    const seen = new Set<string>();
    for (const entry of initial) {
      if (entry.mediaId && entry.url && !seen.has(entry.mediaId)) {
        seen.add(entry.mediaId);
        cleaned.push({ mediaId: entry.mediaId, url: entry.url, sampleUrl: entry.url });
      }
    }
    setPhotos(cleaned);
    setSelectedIndex(0);
    setQueue([]);
    setUploadingCount(0);
    setError(null);
  }, []);

  const pickFiles = (input: FileList | File[]) => {
    const incoming = Array.from(input);
    if (!incoming.length) return;
    setError(null);
    const remainingSlots = Math.max(0, maxPhotos - (photos.length + queue.length + uploadingCount));
    if (remainingSlots <= 0) {
      setError(`A piece can hold up to ${maxPhotos} photos.`);
      return;
    }
    const accepted = incoming.slice(0, remainingSlots);
    if (incoming.length > remainingSlots) {
      setError(`Only added ${remainingSlots} ${remainingSlots === 1 ? 'photo' : 'photos'} (max ${maxPhotos} per piece).`);
    }
    setQueue((prevQueue) => [...prevQueue, ...accepted]);
  };

  const confirm = async (dataUrl: string) => {
    setQueue((q) => q.slice(1));
    const mine = session.current;
    setUploadingCount((n) => n + 1);
    setError(null);
    try {
      const media = await api.media.upload(kind, dataUrl);
      if (session.current !== mine) {
        void api.media.remove(media.id).catch(() => undefined);
        return;
      }
      drafts.current.push(media.id);
      dirtyRef.current = true;
      setPhotos((prev) => {
        const next = [...prev, { mediaId: media.id, url: media.url, sampleUrl: dataUrl }];
        return next.slice(0, maxPhotos);
      });
    } catch (err) {
      if (session.current === mine) {
        setError(err instanceof Error ? err.message : 'Photo upload failed.');
      }
    } finally {
      if (session.current === mine) {
        setUploadingCount((n) => Math.max(0, n - 1));
      }
    }
  };

  const remove = (idx: number) => {
    dirtyRef.current = true;
    setError(null);
    setPhotos((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      setSelectedIndex((cur) => (next.length === 0 ? 0 : Math.min(cur, next.length - 1)));
      return next;
    });
  };

  const makePrimary = (idx: number) => {
    if (idx <= 0) return;
    setPhotos((prev) => {
      if (idx >= prev.length) return prev;
      dirtyRef.current = true;
      const picked = prev[idx];
      return [picked, ...prev.slice(0, idx), ...prev.slice(idx + 1)];
    });
    setSelectedIndex(0);
  };

  const dirtyMediaIds = () => (dirtyRef.current ? photos.map((p) => p.mediaId) : undefined);

  return {
    photos,
    selectedIndex,
    setSelectedIndex,
    pending: queue[0] ?? null,
    uploading: uploadingCount > 0,
    uploadingCount,
    error,
    maxPhotos,
    reset,
    pickFiles,
    confirm,
    cancelAdjust: () => setQueue([]),
    remove,
    makePrimary,
    dirtyMediaIds,
    cancel: () => {
      session.current += 1;
      setQueue([]);
      discard();
    },
    saved: () => discard(new Set(photos.map((p) => p.mediaId))),
  };
}

export const MultiPhotoField: React.FC<{
  upload: ReturnType<typeof useMultiPhotoUpload>;
  placeholder: React.ReactNode;
  highlightSelected?: boolean;
}> = ({ upload, placeholder, highlightSelected = false }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const { photos, uploadingCount, maxPhotos, selectedIndex } = upload;
  const totalCount = photos.length + uploadingCount;
  const canAddMore = totalCount < maxPhotos;

  return (
    <div className="space-y-2">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) upload.pickFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <PhotoAdjustSheet
        file={upload.pending}
        shape="portrait"
        onCancel={upload.cancelAdjust}
        onConfirm={(dataUrl) => void upload.confirm(dataUrl)}
      />

      <div className="flex items-start gap-2.5 overflow-x-auto no-scrollbar pb-1">
        {photos.map((entry, idx) => {
          const isSelected = highlightSelected && idx === selectedIndex;
          return (
            <div
              key={entry.mediaId}
              onClick={() => upload.setSelectedIndex(idx)}
              className={`relative h-[124px] w-[93px] shrink-0 overflow-hidden rounded-2xl border bg-zinc-950 transition-all cursor-pointer ${
                isSelected
                  ? 'border-accent-400 ring-2 ring-accent-500/40'
                  : 'border-white/12 hover:border-white/25'
              }`}
            >
              <img src={entry.url} alt="" className="h-full w-full object-cover" />

              {idx === 0 && photos.length > 1 && (
                <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-md bg-black/75 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white backdrop-blur-sm">
                  Main
                </span>
              )}

              {idx > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    upload.makePrimary(idx);
                  }}
                  aria-label={`Set photo ${idx + 1} as main`}
                  title="Set as main cover"
                  className="absolute bottom-1.5 left-1.5 flex items-center gap-0.5 rounded-md bg-black/75 hover:bg-black px-1.5 py-1 text-[9px] font-semibold text-white/90 backdrop-blur-sm transition-colors"
                >
                  <Star className="h-2.5 w-2.5 text-accent-400" />
                  <span>Main</span>
                </button>
              )}

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  upload.remove(idx);
                }}
                aria-label={`Remove photo ${idx + 1}`}
                className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/80 text-white hover:bg-rose-600 transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}

        {Array.from({ length: uploadingCount }).map((_, idx) => (
          <div
            key={`uploading-${idx}`}
            role="status"
            className="flex h-[124px] w-[93px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-2xl border border-white/15 bg-black text-[11px] text-zinc-300"
          >
            <Loader2 className="h-5 w-5 animate-spin text-accent-400" />
            <span>Uploading</span>
          </div>
        ))}

        {canAddMore && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            aria-label={photos.length > 0 ? 'Add another photo' : 'Add clothing photos'}
            className="flex h-[124px] w-[93px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-white/20 bg-black text-zinc-400 transition-colors hover:border-white/40 hover:text-white active:scale-[0.98]"
          >
            {photos.length === 0 ? (
              <>
                {placeholder}
                <span className="flex items-center gap-1 text-[11px] font-medium">
                  <Camera className="h-3 w-3" />
                  Add photos
                </span>
              </>
            ) : (
              <>
                <Plus className="h-5 w-5" />
                <span className="text-[11px] font-medium">Add more</span>
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
};

/**
 * Upload state for one form. Photos uploaded but never saved with the record are deleted again, so closing a form
 * leaves nothing behind in storage.
 */
export function usePhotoUpload(kind: 'skincare' | 'wardrobe' | 'outfit') {
  const session = useRef(0);
  const drafts = useRef<string[]>([]);
  const [photo, setPhoto] = useState('');
  const [sampleUrl, setSampleUrl] = useState('');
  // undefined = unchanged, null = removed, string = newly uploaded
  const [mediaId, setMediaId] = useState<string | null | undefined>(undefined);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The chosen file while it is being adjusted. The current photo stays until it is confirmed. */
  const [pending, setPending] = useState<File | null>(null);

  const discard = (keep?: string | null) => {
    const ids = drafts.current.filter((id) => id !== keep);
    drafts.current = [];
    ids.forEach((id) => void api.media.remove(id).catch(() => undefined));
  };

  /** Call when the form opens. */
  const reset = useCallback((url: string) => {
    session.current += 1;
    drafts.current = [];
    setPhoto(url);
    setSampleUrl(url);
    setMediaId(undefined);
    setUploading(false);
    setError(null);
    setPending(null);
  }, []);

  const pick = (file: File) => {
    setError(null);
    setPending(file);
  };

  /** The adjusted photo was confirmed: upload it. */
  const upload = async (dataUrl: string) => {
    setPending(null);
    const mine = session.current;
    const previous = photo;
    setUploading(true);
    setError(null);
    try {
      setPhoto(dataUrl);
      setSampleUrl(dataUrl);
      const media = await api.media.upload(kind, dataUrl);
      if (session.current !== mine) {
        void api.media.remove(media.id).catch(() => undefined); // form was closed mid-upload
        return;
      }
      drafts.current.push(media.id);
      setPhoto(media.url);
      setMediaId(media.id);
    } catch (err) {
      if (session.current !== mine) return;
      setPhoto(previous);
      setError(err instanceof Error ? err.message : 'Photo upload failed.');
    } finally {
      if (session.current === mine) setUploading(false);
    }
  };

  return {
    photo,
    sampleUrl,
    mediaId,
    uploading,
    error,
    reset,
    pick,
    pending,
    confirm: upload,
    cancelAdjust: () => setPending(null),
    remove: () => {
      setPhoto('');
      setSampleUrl('');
      setMediaId(null);
    },
    /** The form was closed without saving. */
    cancel: () => {
      session.current += 1;
      setPending(null);
      discard();
    },
    /** The record was saved: keep the attached photo, drop the rest. */
    saved: () => discard(mediaId),
  };
}

export const PhotoField: React.FC<{
  upload: ReturnType<typeof usePhotoUpload>;
  /** "product" or "clothing", used in the button's accessible name. */
  noun: string;
  placeholder: React.ReactNode;
}> = ({ upload, noun, placeholder }) => {
  const input = useRef<HTMLInputElement>(null);
  const { photo, uploading } = upload;
  return (
    <div className="shrink-0 space-y-1">
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) upload.pick(file);
        }}
      />
      <PhotoAdjustSheet file={upload.pending} shape="portrait" onCancel={upload.cancelAdjust} onConfirm={(dataUrl) => void upload.confirm(dataUrl)} />
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={uploading}
        aria-label={photo ? `Change ${noun} photo` : `Add ${noun} photo`}
        className="relative block h-[136px] w-[102px] overflow-hidden rounded-2xl border border-white/10 bg-black transition-colors hover:border-white/30 active:scale-[0.98]"
      >
        {photo ? (
          <img src={photo} alt="" className="h-full w-full object-cover" />
        ) : (
          <span className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-zinc-500">
            {placeholder}
            <span className="text-[11px] font-medium">Add photo</span>
          </span>
        )}
        {!uploading && (
          <span className="absolute bottom-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full border border-white/20 bg-black/80 text-white">
            <Camera className="h-3.5 w-3.5" />
          </span>
        )}
        {uploading && (
          <span role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/75 text-[11px] text-white">
            <Loader2 className="h-5 w-5 animate-spin text-accent-400" />
            Uploading
          </span>
        )}
      </button>
      {photo && !uploading && (
        <button type="button" onClick={upload.remove} className="flex min-h-[44px] w-[102px] items-center justify-center gap-1 text-[11px] font-medium text-zinc-400 hover:text-rose-400">
          <Trash2 className="h-3.5 w-3.5" /> Remove
        </button>
      )}
    </div>
  );
};
