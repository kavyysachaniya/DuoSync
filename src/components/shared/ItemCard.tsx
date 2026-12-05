import React from 'react';
import { motion } from 'motion/react';
import { resolveColourHex } from '../../../shared/colour';

export interface ItemCardProps {
  id: string;
  name: string;
  brand: string;
  category: string;
  color?: string; // hex or color name (e.g. 'Navy Blue' or 'Rust')
  colorHex?: string | null;
  imageUrl?: string;
  thumbnailUrl?: string;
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
  thumbnailUrl,
  index = 0,
  onClick,
  onLongPress,
  className = '',
}) => {
  const displayImage = thumbnailUrl || imageUrl;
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
      {/* Top: 3:4 Aspect Ratio Image Area */}
      <div className="w-full p-2 pb-0">
        <div className="aspect-[3/4] w-full rounded-[16px] overflow-hidden relative bg-zinc-900/60">
          {displayImage ? (
            <img
              src={displayImage}
              alt={name}
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover transition-transform duration-300 hover:scale-105"
            />
          ) : (
            /* Soft gradient tile with faint palette tint - NO ICON on placeholder */
            <div
              className={`w-full h-full bg-gradient-to-br ${placeholderGradient} flex items-center justify-center`}
            />
          )}
        </div>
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
