// Position, zoom and turn a chosen photo before it is saved. Nothing is uploaded until "Use photo".
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCcw, RotateCw } from 'lucide-react';
import { Crop, MAX_ZOOM, centredCrop, clampCrop, panCrop, rotateCrop } from '../../utils/cropMath';
import { PHOTO_SHAPES, PhotoShape, LoadedPhoto, drawCrop, loadPhoto, renderPhoto } from '../../utils/imageCropper';
import { Button, InlineError, Sheet } from '../ui';

interface Props {
  /** The chosen file; null keeps the sheet closed. */
  file: File | null;
  shape: PhotoShape;
  onCancel: () => void;
  /** Receives the adjusted photo as a JPEG data URL. */
  onConfirm: (dataUrl: string) => void;
}

const round = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-black text-zinc-200 transition-colors hover:border-white/30 hover:text-white active:scale-90 disabled:opacity-40';

export const PhotoAdjustSheet: React.FC<Props> = ({ file, shape, onCancel, onConfirm }) => {
  const { aspect } = PHOTO_SHAPES[shape];
  const [photo, setPhoto] = useState<LoadedPhoto | null>(null);
  const [crop, setCrop] = useState<Crop | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const fingers = useRef(new Map<number, { x: number; y: number }>());

  useEffect(() => {
    if (!file) return;
    let current = true;
    setPhoto(null);
    setCrop(null);
    setError(null);
    fingers.current.clear();
    loadPhoto(file)
      .then((loaded) => {
        if (!current) return;
        setPhoto(loaded);
        setCrop(centredCrop(loaded));
      })
      .catch((err) => current && setError(err instanceof Error ? err.message : 'Could not open that photo.'));
    return () => {
      current = false;
    };
  }, [file]);

  // The preview is drawn with the same routine that saves, so what is shown is what is kept.
  useEffect(() => {
    if (!canvas || !photo || !crop) return;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round((canvas.clientWidth || 270) * ratio);
    canvas.width = width;
    canvas.height = Math.round(width / aspect);
    drawCrop(canvas, photo, crop, aspect);
  }, [canvas, photo, crop, aspect]);

  const change = useCallback(
    (next: (c: Crop, p: LoadedPhoto) => Crop) => setCrop((c) => (c && photo ? next(c, photo) : c)),
    [photo]
  );
  const zoomBy = (factor: number) => change((c, p) => clampCrop(p, { ...c, zoom: c.zoom * factor }, aspect));
  const pan = (dx: number, dy: number) => change((c, p) => panCrop(p, c, aspect, dx, dy, canvas?.clientWidth || 270));

  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const before = fingers.current.get(e.pointerId);
    if (!before) return;
    const after = { x: e.clientX, y: e.clientY };
    const other = [...fingers.current.entries()].find(([id]) => id !== e.pointerId)?.[1];
    fingers.current.set(e.pointerId, after);
    if (!other) return pan(after.x - before.x, after.y - before.y);
    // Two fingers: the change in their distance zooms.
    const was = Math.hypot(before.x - other.x, before.y - other.y);
    const is = Math.hypot(after.x - other.x, after.y - other.y);
    if (was > 0) zoomBy(is / was);
  };
  const onPointerEnd = (e: React.PointerEvent) => fingers.current.delete(e.pointerId);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = 12;
    const moves: Record<string, () => void> = {
      ArrowLeft: () => pan(step, 0),
      ArrowRight: () => pan(-step, 0),
      ArrowUp: () => pan(0, step),
      ArrowDown: () => pan(0, -step),
      '+': () => zoomBy(1.1),
      '=': () => zoomBy(1.1),
      '-': () => zoomBy(1 / 1.1),
    };
    if (!moves[e.key]) return;
    e.preventDefault();
    moves[e.key]();
  };

  const ready = Boolean(photo && crop);
  const use = () => {
    if (!photo || !crop) return;
    try {
      onConfirm(renderPhoto(photo, crop, shape));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not prepare that photo.');
    }
  };

  return (
    <Sheet
      open={Boolean(file)}
      onClose={onCancel}
      eyebrow="Photo"
      title="Adjust photo"
      footer={
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={!ready} onClick={use}>
            Use photo
          </Button>
        </div>
      }
    >
      <div
        className="relative mx-auto w-full overflow-hidden rounded-2xl border border-white/10 bg-black"
        // Never taller than the room the sheet has, so the buttons stay in view on short phones.
        style={{ maxWidth: `min(280px, ${(42 * aspect).toFixed(2)}dvh)`, aspectRatio: String(aspect) }}
      >
        <canvas
          ref={setCanvas}
          tabIndex={0}
          role="img"
          aria-label="Photo preview. Drag or use the arrow keys to move it, plus and minus to zoom."
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onWheel={(e) => zoomBy(e.deltaY < 0 ? 1.08 : 1 / 1.08)}
          onKeyDown={onKeyDown}
          className="block h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
        />
        {/* The profile photo is shown as a circle in the app. */}
        {shape === 'square' && <span aria-hidden className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_999px_rgba(0,0,0,0.55)]" />}
        {!ready && !error && <span role="status" className="absolute inset-0 flex items-center justify-center text-xs text-zinc-400">Opening photo…</span>}
      </div>

      {/* One row, so the controls and buttons fit on the shortest phones. */}
      <div className="flex items-center gap-3">
        <button type="button" className={round} disabled={!ready} aria-label="Rotate left" onClick={() => change((c, p) => rotateCrop(p, c, aspect, 'left'))}>
          <RotateCcw className="h-4 w-4" />
        </button>
        <input
          type="range"
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={crop?.zoom ?? 1}
          disabled={!ready}
          aria-label="Zoom"
          onChange={(e) => change((c, p) => clampCrop(p, { ...c, zoom: Number(e.target.value) }, aspect))}
          className="h-11 min-w-0 flex-1 accent-white"
        />
        <button type="button" className={round} disabled={!ready} aria-label="Rotate right" onClick={() => change((c, p) => rotateCrop(p, c, aspect, 'right'))}>
          <RotateCw className="h-4 w-4" />
        </button>
      </div>
      <InlineError message={error} />
    </Sheet>
  );
};
