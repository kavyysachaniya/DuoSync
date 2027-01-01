// Full-screen Dates Photo Editor supporting Crop (7 predefined ratios with visual previews + Original),
// Rotate Left/Right (90 deg), Flip Horizontal/Vertical, pinch-zoom & pan, and high-res export.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, FlipHorizontal2, FlipVertical2, RotateCcw, RotateCw, Undo2 } from 'lucide-react';
import {
  CROP_ASPECT_PRESETS,
  Crop,
  MAX_ZOOM,
  centredCrop,
  clampCrop,
  flipCrop,
  panCrop,
  rotateCrop,
  rotatedPresetRatioKey,
  resolveAspectAfterRotate,
} from '../../utils/cropMath';
import {
  EditedPhotoResult,
  LoadedPhoto,
  drawCrop,
  loadPhoto,
  renderEditedBlob,
} from '../../utils/imageCropper';
import { useBackLayer } from '../../design/backStack';
import { Button } from '../ui';

interface PhotoEditorSheetProps {
  open: boolean;
  /** Source File or Blob to edit (loaded locally or fetched from Drive original endpoint). */
  source: File | Blob | null;
  sourceName?: string;
  sourceMimeType?: string;
  saving?: boolean;
  onCancel: () => void;
  onSave: (result: EditedPhotoResult) => Promise<void> | void;
}

export const PhotoEditorSheet: React.FC<PhotoEditorSheetProps> = ({
  open,
  source,
  sourceName = 'photo',
  sourceMimeType,
  saving = false,
  onCancel,
  onSave,
}) => {
  const [photo, setPhoto] = useState<LoadedPhoto | null>(null);
  const [crop, setCrop] = useState<Crop | null>(null);
  const [ratioKey, setRatioKey] = useState<string>('orig');
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [frameSize, setFrameSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const sourceNameRef = useRef(sourceName);
  sourceNameRef.current = sourceName;
  const sourceMimeTypeRef = useRef(sourceMimeType);
  sourceMimeTypeRef.current = sourceMimeType;

  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const lastTapAtRef = useRef<number>(0);
  const edgeSwipeRef = useRef<{ x0: number; y0: number } | null>(null);

  useBackLayer(open, onCancel, !saving && !exporting);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving && !exporting) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving, exporting, onCancel]);

  useEffect(() => {
    const el = frameRef.current;
    if (!open || !el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setFrameSize({ w: Math.round(rect.width - 24), h: Math.round(rect.height - 24) });
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  useEffect(() => {
    if (!open || !source) return;
    let active = true;
    setPhoto(null);
    setCrop(null);
    setError(null);
    setRatioKey('orig');
    fingers.current.clear();

    const fileObj =
      source instanceof File
        ? source
        : new File([source], sourceNameRef.current, {
            type: source.type || sourceMimeTypeRef.current || 'image/jpeg',
          });

    loadPhoto(fileObj)
      .then((loaded) => {
        if (!active) return;
        setPhoto(loaded);
        setCrop(centredCrop(loaded));
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Could not open image for editing.');
      });

    return () => {
      active = false;
    };
  }, [open, source]);

  const activeAspect = useMemo(() => {
    if (ratioKey !== 'orig') {
      const preset = CROP_ASPECT_PRESETS.find((p) => p.id === ratioKey);
      if (preset) return preset.aspect;
    }
    if (!photo) return 1;
    const isTurned = crop?.rotation === 90 || crop?.rotation === 270;
    const w = isTurned ? photo.height : photo.width;
    const h = isTurned ? photo.width : photo.height;
    return w / Math.max(1, h);
  }, [ratioKey, photo, crop?.rotation]);

  // Draw crisp live preview whenever frame ratio, pan, zoom, rotate, or flip changes.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!open || !canvas || !photo || !crop) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const maxW = frameSize.w > 0 ? Math.min(frameSize.w, 520) : Math.min(window.innerWidth - 32, 520);
    const maxH = frameSize.h > 0 ? Math.max(180, frameSize.h) : Math.max(220, window.innerHeight - 310);
    let drawW = maxW;
    let drawH = drawW / activeAspect;
    if (drawH > maxH) {
      drawH = maxH;
      drawW = drawH * activeAspect;
    }
    canvas.style.width = `${Math.round(drawW)}px`;
    canvas.style.height = `${Math.round(drawH)}px`;
    canvas.width = Math.max(1, Math.round(drawW * dpr));
    canvas.height = Math.max(1, Math.round(drawH * dpr));
    drawCrop(canvas, photo, crop, activeAspect);
  }, [open, photo, crop, activeAspect, frameSize.w, frameSize.h]);

  const changeCrop = useCallback(
    (updater: (c: Crop, p: LoadedPhoto) => Crop) => {
      setCrop((c) => (c && photo ? updater(c, photo) : c));
    },
    [photo]
  );

  const selectRatio = (key: string, nextAspect: number) => {
    setRatioKey(key);
    changeCrop((c, p) => clampCrop(p, c, nextAspect));
  };

  const pan = (dx: number, dy: number) => {
    const width = canvasRef.current?.clientWidth || 300;
    changeCrop((c, p) => panCrop(p, c, activeAspect, dx, dy, width));
  };

  const zoomBy = (factor: number) => {
    changeCrop((c, p) => clampCrop(p, { ...c, zoom: c.zoom * factor }, activeAspect));
  };

  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.current.size === 1) {
      const now = Date.now();
      if (now - lastTapAtRef.current < 260) {
        lastTapAtRef.current = 0;
        changeCrop((c, p) => clampCrop(p, { ...c, zoom: c.zoom > 1.2 ? 1 : 2 }, activeAspect));
      } else {
        lastTapAtRef.current = now;
      }
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const before = fingers.current.get(e.pointerId);
    if (!before) return;
    const after = { x: e.clientX, y: e.clientY };
    const other = [...fingers.current.entries()].find(([id]) => id !== e.pointerId)?.[1];
    fingers.current.set(e.pointerId, after);
    if (!other) return pan(after.x - before.x, after.y - before.y);
    const was = Math.hypot(before.x - other.x, before.y - other.y);
    const is = Math.hypot(after.x - other.x, after.y - other.y);
    if (was > 0) zoomBy(is / was);
  };

  const onPointerEnd = (e: React.PointerEvent) => fingers.current.delete(e.pointerId);

  const handleSave = async () => {
    if (!photo || !crop) return;
    setExporting(true);
    setError(null);
    try {
      const mime =
        source instanceof File
          ? source.type || sourceMimeType
          : source?.type || sourceMimeType;
      const result = await renderEditedBlob(photo, crop, activeAspect, {
        sourceMimeType: mime,
        maxSide: 2400,
        quality: 0.92,
      });
      await onSave(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save edited image.');
    } finally {
      setExporting(false);
    }
  };

  const resetAll = () => {
    if (!photo) return;
    setRatioKey('orig');
    setCrop(centredCrop(photo));
  };

  const busy = saving || exporting;
  const ready = Boolean(photo && crop);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Edit photo"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onTouchStart={(e) => {
            if (busy || e.touches.length !== 1) {
              edgeSwipeRef.current = null;
              return;
            }
            const t = e.touches[0];
            edgeSwipeRef.current = t.clientX <= 26 ? { x0: t.clientX, y0: t.clientY } : null;
          }}
          onTouchEnd={(e) => {
            const s = edgeSwipeRef.current;
            edgeSwipeRef.current = null;
            if (!s || busy) return;
            const end = e.changedTouches[0];
            if (!end) return;
            const dx = end.clientX - s.x0;
            const dy = end.clientY - s.y0;
            if (dx > 82 && Math.abs(dx) > Math.abs(dy) * 1.35) {
              onCancel();
            }
          }}
          className="fixed inset-0 z-[100] bg-black text-white flex flex-col select-none"
          style={{ paddingTop: 'var(--sat)', paddingBottom: 'var(--sab)' }}
        >
          {/* Header */}
          <header className="shrink-0 h-14 px-3 sm:px-5 border-b border-white/[0.08] flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              aria-label="Back"
              className="w-11 h-11 rounded-full bg-white/[0.07] hover:bg-white/[0.14] flex items-center justify-center text-zinc-200 cursor-pointer disabled:opacity-40"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="text-center min-w-0">
              <p className="text-sm font-bold font-display text-white">Edit Photo</p>
              <p className="text-[10px] text-zinc-500">Drag or pinch to zoom</p>
            </div>
            <button
              type="button"
              disabled={!ready || busy}
              onClick={resetAll}
              aria-label="Reset edits"
              title="Reset"
              className="w-11 h-11 rounded-full bg-white/[0.07] hover:bg-white/[0.14] flex items-center justify-center text-zinc-300 hover:text-white cursor-pointer disabled:opacity-40"
            >
              <Undo2 className="w-4 h-4" />
            </button>
          </header>

          {/* Canvas Stage */}
          <div
            ref={frameRef}
            className="flex-1 min-h-0 flex items-center justify-center p-4 overflow-hidden"
          >
            {error ? (
              <div className="rounded-2xl bg-rose-500/10 border border-rose-400/30 px-4 py-3 text-xs text-rose-200 max-w-xs text-center">
                {error}
              </div>
            ) : !ready ? (
              <div className="w-60 aspect-square rounded-2xl bg-white/[0.04] animate-pulse" />
            ) : (
              <div
                data-no-swipe-back="true"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerEnd}
                onPointerCancel={onPointerEnd}
                className="relative touch-none cursor-grab active:cursor-grabbing rounded-xl overflow-hidden ring-1 ring-white/25 shadow-2xl"
              >
                <canvas ref={canvasRef} className="block" />
                {/* Subtle rule-of-thirds grid overlay */}
                <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                  {Array.from({ length: 9 }).map((_, idx) => (
                    <div key={idx} className="border border-white/[0.12]" />
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Controls Dock */}
          <div className="shrink-0 border-t border-white/[0.08] bg-[#0A0A0F]/95 px-3 sm:px-5 pt-3 pb-4 space-y-3">
            {/* Aspect Ratio Presets with Proportional Mini Previews */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              <button
                type="button"
                disabled={!ready || busy}
                onClick={() => {
                  if (!photo) return;
                  const isTurned = crop?.rotation === 90 || crop?.rotation === 270;
                  const w = isTurned ? photo.height : photo.width;
                  const h = isTurned ? photo.width : photo.height;
                  selectRatio('orig', w / Math.max(1, h));
                }}
                className={`shrink-0 h-11 px-2.5 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                  ratioKey === 'orig'
                    ? 'bg-accent-500/20 border-accent-400/50 text-accent-200'
                    : 'bg-white/[0.04] border-white/10 text-zinc-400 hover:text-white'
                }`}
              >
                <span className="text-[10px] font-semibold">Original</span>
              </button>

              {CROP_ASPECT_PRESETS.map((preset) => {
                const active = ratioKey === preset.id;
                const boxW = preset.aspect >= 1 ? 18 : Math.max(8, Math.round(18 * preset.aspect));
                const boxH = preset.aspect <= 1 ? 18 : Math.max(8, Math.round(18 / preset.aspect));
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={!ready || busy}
                    onClick={() => selectRatio(preset.id, preset.aspect)}
                    className={`shrink-0 min-w-[46px] h-11 px-2 rounded-xl border flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                      active
                        ? 'bg-accent-500/20 border-accent-400/50 text-accent-200'
                        : 'bg-white/[0.04] border-white/10 text-zinc-400 hover:text-white'
                    }`}
                  >
                    <span
                      className={`block rounded-[2px] border ${
                        active ? 'border-accent-300 bg-accent-400/25' : 'border-zinc-500'
                      }`}
                      style={{ width: boxW, height: boxH }}
                      aria-hidden="true"
                    />
                    <span className="text-[9px] font-mono leading-none">{preset.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Transform Controls + Zoom Slider */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={!ready || busy}
                  onClick={() => {
                    const nextKey = rotatedPresetRatioKey(ratioKey);
                    if (nextKey !== ratioKey) setRatioKey(nextKey);
                    changeCrop((c, p) => {
                      const nextRot = ((c.rotation + 270) % 360) as 0 | 90 | 180 | 270;
                      const nextAspect = resolveAspectAfterRotate(nextKey, nextRot, p);
                      return rotateCrop(p, c, nextAspect, 'left');
                    });
                  }}
                  aria-label="Rotate left 90 degrees"
                  title="Rotate left"
                  className="w-11 h-11 rounded-full bg-white/[0.06] hover:bg-white/[0.14] border border-white/10 text-zinc-200 flex items-center justify-center active:scale-95 transition-transform cursor-pointer disabled:opacity-40"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={!ready || busy}
                  onClick={() => {
                    const nextKey = rotatedPresetRatioKey(ratioKey);
                    if (nextKey !== ratioKey) setRatioKey(nextKey);
                    changeCrop((c, p) => {
                      const nextRot = ((c.rotation + 90) % 360) as 0 | 90 | 180 | 270;
                      const nextAspect = resolveAspectAfterRotate(nextKey, nextRot, p);
                      return rotateCrop(p, c, nextAspect, 'right');
                    });
                  }}
                  aria-label="Rotate right 90 degrees"
                  title="Rotate right"
                  className="w-11 h-11 rounded-full bg-white/[0.06] hover:bg-white/[0.14] border border-white/10 text-zinc-200 flex items-center justify-center active:scale-95 transition-transform cursor-pointer disabled:opacity-40"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={!ready || busy}
                  onClick={() => changeCrop((c, p) => flipCrop(p, c, activeAspect, 'x'))}
                  aria-label="Flip horizontally"
                  title="Flip horizontal"
                  className={`w-11 h-11 rounded-full border flex items-center justify-center active:scale-95 transition-transform cursor-pointer disabled:opacity-40 ${
                    crop?.flipX
                      ? 'bg-accent-500/20 border-accent-400/50 text-accent-200'
                      : 'bg-white/[0.06] hover:bg-white/[0.14] border-white/10 text-zinc-200'
                  }`}
                >
                  <FlipHorizontal2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={!ready || busy}
                  onClick={() => changeCrop((c, p) => flipCrop(p, c, activeAspect, 'y'))}
                  aria-label="Flip vertically"
                  title="Flip vertical"
                  className={`w-11 h-11 rounded-full border flex items-center justify-center active:scale-95 transition-transform cursor-pointer disabled:opacity-40 ${
                    crop?.flipY
                      ? 'bg-accent-500/20 border-accent-400/50 text-accent-200'
                      : 'bg-white/[0.06] hover:bg-white/[0.14] border-white/10 text-zinc-200'
                  }`}
                >
                  <FlipVertical2 className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-2 flex-1 justify-end min-w-0">
                <input
                  type="range"
                  aria-label="Zoom"
                  min={1}
                  max={MAX_ZOOM}
                  step={0.02}
                  disabled={!ready || busy}
                  value={crop?.zoom ?? 1}
                  onChange={(e) => {
                    const z = Number(e.target.value);
                    changeCrop((c, p) => clampCrop(p, { ...c, zoom: z }, activeAspect));
                  }}
                  className="flex-1 max-w-[140px] accent-accent-400"
                />
                <span className="text-[11px] font-mono tabular-nums text-zinc-400 w-9 text-right shrink-0">
                  {(crop?.zoom ?? 1).toFixed(1)}×
                </span>
              </div>
            </div>

            {/* Footer Save / Cancel */}
            <div className="flex items-center gap-2 pt-0.5">
              <Button variant="secondary" disabled={busy} onClick={onCancel} className="flex-1">
                Cancel
              </Button>
              <Button disabled={!ready} loading={busy} onClick={() => void handleSave()} className="flex-1">
                Save Changes
              </Button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
