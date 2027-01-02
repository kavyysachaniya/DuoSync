import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { api } from '../../services/apiClient';

interface Props {
  answerId: string;
  thumbnailUrl?: string | null;
  alt?: string;
  className?: string;
}

export const QuestionPhotoImg: React.FC<Props> = ({
  answerId,
  thumbnailUrl,
  alt = 'Question photo',
  className = 'w-full max-h-80 object-cover rounded-xl',
}) => {
  const [src, setSrc] = useState<string | null>(thumbnailUrl ?? null);
  const [loadingOriginal, setLoadingOriginal] = useState(false);

  useEffect(() => {
    setSrc(thumbnailUrl ?? null);
    let cancelled = false;
    let objUrl: string | null = null;
    setLoadingOriginal(true);

    api.questions
      .fetchOriginalBlob(answerId)
      .then((blob) => {
        if (cancelled) return;
        objUrl = URL.createObjectURL(blob);
        setSrc(objUrl);
      })
      .catch(() => {
        /* Keep thumbnail fallback if original offline/unavailable */
      })
      .finally(() => {
        if (!cancelled) setLoadingOriginal(false);
      });

    return () => {
      cancelled = true;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [answerId, thumbnailUrl]);

  if (!src) {
    return (
      <div className="w-full h-44 rounded-xl bg-white/[0.04] border border-white/[0.08] flex items-center justify-center">
        <Loader2 className="w-5 h-5 text-zinc-400 animate-spin" />
      </div>
    );
  }

  return (
    <div className="relative overflow-hidden rounded-xl border border-white/[0.08] bg-black/40">
      <img src={src} alt={alt} className={className} loading="lazy" />
      {loadingOriginal && !thumbnailUrl && (
        <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-black/70 text-[10px] text-zinc-300">
          Loading…
        </span>
      )}
    </div>
  );
};
