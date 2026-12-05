import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Pipette } from 'lucide-react';
import {
  extractDistinctPhotoColours,
  extractHexColour,
  isLightColourHex,
  sampleAveragePixelHex,
} from '../../../shared/colour';
import { api } from '../../services/apiClient';

interface ImageColorPickerProps {
  photoUrl: string;
  imageMediaId?: string | null;
  value: string;
  onChange: (hex: string) => void;
  onClose?: () => void;
}

interface PixelBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Interactive photo canvas letting the user tap or drag on a clothing image
 * to sample its exact colour (with extracted dominant shades as 1-tap shortcuts).
 */
export const ImageColorPicker: React.FC<ImageColorPickerProps> = ({
  photoUrl,
  imageMediaId,
  value,
  onChange,
  onClose,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const pixelsRef = useRef<PixelBuffer | null>(null);
  const draggingRef = useRef(false);

  const [displaySrc, setDisplaySrc] = useState<string>('');
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [palette, setPalette] = useState<string[]>([]);
  const [point, setPoint] = useState<{ xPct: number; yPct: number; hex: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrlToRevoke: string | null = null;

    const loadPixelsFromSrc = (src: string, crossOrigin?: string) => {
      const img = new Image();
      if (crossOrigin) img.crossOrigin = crossOrigin;
      img.onload = () => {
        if (cancelled) return;
        const maxSide = 320;
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          setStatus('error');
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        try {
          const imageData = ctx.getImageData(0, 0, width, height);
          const buffer: PixelBuffer = { data: imageData.data, width, height };
          pixelsRef.current = buffer;
          setPalette(extractDistinctPhotoColours(buffer.data, width, height, 6));
          setDisplaySrc(src);
          setStatus('ready');
        } catch {
          setStatus('error');
        }
      };
      img.onerror = () => {
        if (!cancelled) setStatus('error');
      };
      img.src = src;
    };

    const prepare = async () => {
      setStatus('loading');
      setPoint(null);
      setPalette([]);
      pixelsRef.current = null;

      if (!photoUrl) {
        setStatus('error');
        return;
      }

      if (photoUrl.startsWith('data:') || photoUrl.startsWith('blob:')) {
        loadPixelsFromSrc(photoUrl);
        return;
      }

      if (imageMediaId) {
        try {
          const blob = await api.media.fetchBlob(imageMediaId);
          if (cancelled) return;
          objectUrlToRevoke = URL.createObjectURL(blob);
          loadPixelsFromSrc(objectUrlToRevoke);
          return;
        } catch {
          /* fall through to direct CORS load attempt */
        }
      }

      loadPixelsFromSrc(photoUrl, 'anonymous');
    };

    void prepare();

    return () => {
      cancelled = true;
      if (objectUrlToRevoke) URL.revokeObjectURL(objectUrlToRevoke);
    };
  }, [photoUrl, imageMediaId]);

  const sampleAtClientPoint = (clientX: number, clientY: number) => {
    const stage = stageRef.current;
    const buf = pixelsRef.current;
    if (!stage || !buf) return;

    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const localX = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const localY = Math.max(0, Math.min(rect.height, clientY - rect.top));

    // Account for `object-cover` centering inside the 3:4 frame.
    const coverScale = Math.max(rect.width / buf.width, rect.height / buf.height);
    const drawnW = buf.width * coverScale;
    const drawnH = buf.height * coverScale;
    const offsetX = (rect.width - drawnW) / 2;
    const offsetY = (rect.height - drawnH) / 2;

    const nx = Math.max(0, Math.min(1, (localX - offsetX) / drawnW));
    const ny = Math.max(0, Math.min(1, (localY - offsetY) / drawnH));

    const hex = sampleAveragePixelHex(buf.data, buf.width, buf.height, nx, ny, 2);
    if (!hex) return;

    setPoint({
      xPct: (localX / rect.width) * 100,
      yPct: (localY / rect.height) * 100,
      hex,
    });
    onChange(hex);
  };

  const activeHex = point?.hex || extractHexColour(value);

  return (
    <div className="rounded-2xl border border-white/10 bg-black/70 p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
          <Pipette className="h-3.5 w-3.5 text-accent-400 shrink-0" />
          <span>Tap or drag on photo to pick a colour</span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="text-[11px] font-semibold text-accent-300 hover:text-accent-200 px-2 py-1 rounded-lg hover:bg-white/5 transition-colors cursor-pointer shrink-0"
          >
            Done
          </button>
        )}
      </div>

      {status === 'loading' && (
        <div className="mx-auto aspect-[3/4] w-full max-w-[196px] rounded-2xl border border-white/10 bg-zinc-950 flex flex-col items-center justify-center gap-2 text-xs text-zinc-400">
          <Loader2 className="h-5 w-5 animate-spin text-accent-400" />
          <span>Loading photo…</span>
        </div>
      )}

      {status === 'error' && (
        <div className="rounded-xl border border-white/10 bg-zinc-950 px-3 py-4 text-center text-xs text-zinc-400">
          Couldn’t read pixels from this image right now. You can still type a colour or use the swatch next to the field.
        </div>
      )}

      {status === 'ready' && displaySrc && (
        <div className="space-y-3">
          <div
            ref={stageRef}
            role="application"
            aria-label="Photo colour picker"
            onPointerDown={(e) => {
              e.preventDefault();
              draggingRef.current = true;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              sampleAtClientPoint(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (!draggingRef.current) return;
              sampleAtClientPoint(e.clientX, e.clientY);
            }}
            onPointerUp={(e) => {
              draggingRef.current = false;
              e.currentTarget.releasePointerCapture?.(e.pointerId);
            }}
            onPointerCancel={() => {
              draggingRef.current = false;
            }}
            className="relative mx-auto aspect-[3/4] w-full max-w-[196px] overflow-hidden rounded-2xl border border-white/15 bg-zinc-950 touch-none select-none cursor-crosshair shadow-lg"
          >
            <img
              src={displaySrc}
              alt="Clothing item for colour picking"
              draggable={false}
              className="h-full w-full object-cover pointer-events-none select-none"
            />

            {point && (
              <>
                {/* Sample reticle */}
                <div
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                  style={{ left: `${point.xPct}%`, top: `${point.yPct}%` }}
                >
                  <span
                    className="block h-7 w-7 rounded-full border-2 border-white shadow-[0_0_0_1.5px_rgba(0,0,0,0.85),0_4px_12px_rgba(0,0,0,0.65)]"
                    style={{ backgroundColor: point.hex }}
                  />
                </div>
                {/* Floating hex pill clear of fingertip */}
                <div
                  className="pointer-events-none absolute left-1/2 -translate-x-1/2 flex items-center gap-1.5 rounded-full border border-white/15 bg-black/85 px-2.5 py-1 text-[11px] font-mono font-semibold text-white shadow-lg backdrop-blur-md"
                  style={point.yPct < 26 ? { bottom: 8 } : { top: 8 }}
                >
                  <span
                    className="h-3 w-3 rounded-full border border-white/25"
                    style={{ backgroundColor: point.hex }}
                  />
                  <span>{point.hex}</span>
                </div>
              </>
            )}
          </div>

          {palette.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-500 text-center">
                Detected from photo
              </p>
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {palette.map((hex) => {
                  const selected = activeHex === hex;
                  return (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => {
                        setPoint(null);
                        onChange(hex);
                      }}
                      aria-label={`Select colour ${hex}`}
                      title={hex}
                      className={`h-8 w-8 rounded-full border transition-transform active:scale-90 cursor-pointer flex items-center justify-center ${
                        selected
                          ? 'border-white ring-2 ring-accent-500 ring-offset-2 ring-offset-black scale-105'
                          : 'border-white/25 hover:scale-105'
                      }`}
                      style={{ backgroundColor: hex }}
                    >
                      {selected && (
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            isLightColourHex(hex) ? 'bg-zinc-900' : 'bg-white'
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
