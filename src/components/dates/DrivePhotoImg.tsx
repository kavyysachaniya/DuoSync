// Renders a private Date photo: uses fast signed Neon S3 thumbnail when present, and streams full-resolution
// bytes from Google Drive via authenticated Bearer fetch when `preferOriginal` is requested or thumbnail is missing.
import React, { useEffect, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { api } from '../../services/apiClient';

interface DrivePhotoImgProps {
  photoId: string;
  thumbnailUrl?: string | null;
  preferOriginal?: boolean;
  safeToken?: string;
  version?: number;
  alt: string;
  className?: string;
  style?: React.CSSProperties;
  onDimensions?: (w: number, h: number) => void;
}

export const DrivePhotoImg: React.FC<DrivePhotoImgProps> = ({
  photoId,
  thumbnailUrl,
  preferOriginal = false,
  safeToken,
  version,
  alt,
  className = '',
  style,
  onDimensions,
}) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loadingOriginal, setLoadingOriginal] = useState(false);

  useEffect(() => {
    const needsOriginal = preferOriginal || !thumbnailUrl;
    if (!needsOriginal || !photoId) {
      setBlobUrl(null);
      return;
    }
    let cancelled = false;
    let createdUrl: string | null = null;
    setBlobUrl(null);
    setLoadingOriginal(true);
    api.dates
      .fetchOriginalBlob(photoId, version, safeToken)
      .then((blob) => {
        if (cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
      })
      .catch(() => {
        // Fallback to thumbnailUrl if available
      })
      .finally(() => {
        if (!cancelled) setLoadingOriginal(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [photoId, thumbnailUrl, preferOriginal, version, safeToken]);

  const src = preferOriginal ? blobUrl || thumbnailUrl : thumbnailUrl || blobUrl;

  if (!src) {
    return (
      <div style={style} className={`flex items-center justify-center bg-zinc-900/80 text-zinc-600 ${className}`}>
        <ImageIcon className={`w-6 h-6 ${loadingOriginal ? 'animate-pulse text-zinc-400' : ''}`} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      style={style}
      className={className}
      loading="lazy"
      onLoad={(e) => {
        const img = e.currentTarget;
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          onDimensions?.(img.naturalWidth, img.naturalHeight);
        }
      }}
    />
  );
};
