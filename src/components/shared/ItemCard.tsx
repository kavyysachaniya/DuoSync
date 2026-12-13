import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { resolveColourHex } from '../../../shared/colour';
import { SeamlessCarousel } from './SeamlessCarousel';

interface SmoothCardImageProps {
  src: string;
  alt: string;
  className?: string;
}

const SmoothCardImage: React.FC<SmoothCardImageProps> = ({ src, alt, className = '' }) => {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setLoaded(Boolean(imgRef.current?.complete && imgRef.current.naturalWidth > 0));
  }, [src]);

  return (
    <div className="relative h-full w-full bg-zinc-900/80">
      {!loaded && (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-br from-white/[0.05] via-white/[0.02] to-transparent animate-pulse"
        />
      )}
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={() => setLoaded(true)}
        className={`h-full w-full object-cover transition-opacity duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] ${
          loaded ? 'opacity-100' : 'opacity-0'
        } ${className}`}
      />
    </div>
  );
};

export interface ItemCardProps {
  id: string;
  name: string;
  brand: string;
  category: string;
  color?: string; // hex or color name (e.g. 'Navy Blue' or 'Rust')
  colorHex?: string | null;
  imageUrl?: string;
  imageUrls?: string[];
  thumbnailUrl?: string;
  disableCarousel?: boolean;
  index?: number;
  onClick?: () => void;
  onLongPress?: () => void;
  className?: string;
}

export const ItemCard: React.FC<ItemCardProps> = ({
  id,
  name,
  brand,
  category,
  color,
  colorHex,
  imageUrl,
  imageUrls,
  thumbnailUrl,
  disableCarousel = false,
  index = 0,
  onClick,
  onLongPress,
  className = '',
}) => {
  const displayImage = thumbnailUrl || imageUrl;
  const gallery = imageUrls && imageUrls.length > 0 ? imageUrls : displayImage ? [displayImage] : [];
  const resolvedColor = colorHex || resolveColourHex(color);

  // Soft gradient palette tint for image-less items (no icon)
  const tintGradients = [
    'from-white/[0.06] via-[#0A0A0F] to-white/[0.02]',
    'from-accent-500/[0.06] via-[#0A0A0F] to-white/[0.02]',
    'from-sky-500/[0.06] via-[#0A0A0F] to-white/[0.02]',
    'from-violet-500/[0.06] via-[#0A0A0F] to-white/[0.02]',
  ];
  const placeholderGradient = tintGradients[index % tintGradients.length];

  return (
    <motion.div
      whileTap={{ scale: 0.98 }}
      onClick={onClick}
      onContextMenu={(e) => {
        if (onLongPress) {
          e.preventDefault();
          onLongPress();
        }
      }}
      className={`rounded-[22px] bg-[#0A0A0F] border border-white/[0.08] hover:border-white/[0.16] overflow-hidden cursor-pointer transition-colors shadow-lg active:scale-[0.98] select-none flex flex-col justify-between ${className}`}
    >
      {/* Top: 3:4 Aspect Ratio Image Area (seamless horizontal carousel when 2+ photos exist) */}
      <div className="w-full p-2 pb-0">
        {gallery.length > 1 ? (
          <SeamlessCarousel
            slideCount={gallery.length}
            resetKey={gallery.join('|')}
            disabled={disableCarousel}
            onTap={onClick}
          >
            {gallery.map((src, photoIdx) => (
              <div
                key={`${src}-${photoIdx}`}
                className="h-full w-full shrink-0 snap-center select-none"
              >
                <SmoothCardImage
                  src={src}
                  alt={photoIdx === 0 ? name : `${name} (${photoIdx + 1})`}
                />
              </div>
            ))}
          </SeamlessCarousel>
        ) : (
          <div className="aspect-[3/4] w-full rounded-[16px] overflow-hidden relative bg-zinc-900/60">
            {gallery[0] ? (
              <SmoothCardImage
                src={gallery[0]}
                alt={name}
                className="transition-transform duration-300 hover:scale-105"
              />
            ) : (
              /* Soft gradient tile with faint palette tint - NO ICON on placeholder */
              <div
                className={`w-full h-full bg-gradient-to-br ${placeholderGradient} flex items-center justify-center`}
              />
            )}
          </div>
        )}
      </div>

      {/* Below Image: brand row then name, 12px padding (p-3) */}
      <div className="p-3 pt-2.5 space-y-1">
        {/* Line 1: Brand, with the category pill (and colour dot) on the right */}
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1 truncate text-xs text-white/60 font-medium leading-tight">
            {brand || 'Custom'}
          </div>
          {color ? (
            <span
              className={`w-2.5 h-2.5 rounded-full border border-white/20 shrink-0 ${resolvedColor ? '' : 'bg-zinc-600'}`}
              style={resolvedColor ? { backgroundColor: resolvedColor } : undefined}
              title={color}
            />
          ) : null}
          <span className="max-w-[60%] shrink-0 truncate rounded-full border border-white/[0.06] bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-white/70">
            {category}
          </span>
        </div>

        {/* Line 2: Item Name (14px, --text, max 2 lines, ellipsis) */}
        <h4 className="text-sm font-medium text-white line-clamp-2 leading-snug">
          {name}
        </h4>
      </div>
    </motion.div>
  );
};
