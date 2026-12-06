// The photo tile used by the "add a product" and "add a piece" forms, with its upload handling.
import React, { useCallback, useRef, useState } from 'react';
import { Camera, Loader2, Trash2 } from 'lucide-react';
import { api } from '../../services/apiClient';
import { PhotoAdjustSheet } from './PhotoAdjustSheet';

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
