// Tap-to-choose controls for the closet forms.
import React, { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Pipette } from 'lucide-react';
import { extractHexColour, isLightColourHex } from '../../../shared/colour';
import type { WardrobeColorOption } from '../../types';
import { fieldClass } from '../skin/formControls';
import { mergeWardrobeColors } from './colours';
import { ImageColorPicker } from './ImageColorPicker';

const pill = (on: boolean) =>
  `hit-44 min-h-[36px] rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors active:scale-95 ${
    on ? 'border-accent-500 bg-accent-500 text-zinc-950' : 'border-white/10 bg-black text-zinc-400 hover:text-white'
  }`;

/** Pills for a short list where one is always chosen. */
export const PillChoice: React.FC<{ label: string; options: string[]; value: string; onChange: (v: string) => void }> = ({ label, options, value, onChange }) => (
  <div className="flex flex-wrap gap-x-1.5 gap-y-2" role="radiogroup" aria-label={label}>
    {options.map((o) => (
      <button key={o} type="button" role="radio" aria-checked={value === o} onClick={() => onChange(o)} className={pill(value === o)}>
        {o}
      </button>
    ))}
  </div>
);

export interface CustomColourDraft {
  active: boolean;
  name: string;
  hex: string;
  hasPickedHex: boolean;
}

/** Colour swatches (12 defaults + DB custom colours). Adding a custom colour keeps its hex separate from its name. */
export const ColourChoice: React.FC<{
  value: string;
  onChange: (v: string) => void;
  photoUrl?: string;
  imageMediaId?: string | null;
  savedColors?: WardrobeColorOption[];
  draft: CustomColourDraft;
  onDraftChange: (next: CustomColourDraft) => void;
  onSaveColor?: (color: WardrobeColorOption) => Promise<boolean>;
}> = ({ value, onChange, photoUrl, imageMediaId, savedColors, draft, onDraftChange, onSaveColor }) => {
  const allColors = useMemo(() => mergeWardrobeColors(savedColors), [savedColors]);
  const selectedPreset = allColors.find((c) => c.name.toLowerCase() === value.trim().toLowerCase());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [savingColor, setSavingColor] = useState(false);

  // If the editing piece carries a legacy hex-only colour string, populate the swatch without using hex as the name.
  useEffect(() => {
    if (!photoUrl) setPickerOpen(false);
  }, [photoUrl]);

  const handleSaveCustom = async () => {
    const cleanName = draft.name.trim();
    if (!cleanName || !onSaveColor || savingColor) return;
    setSavingColor(true);
    try {
      const ok = await onSaveColor({ name: cleanName, hex: draft.hex });
      if (ok) {
        onChange(cleanName);
        onDraftChange({ active: false, name: '', hex: draft.hex, hasPickedHex: false });
        setPickerOpen(false);
      }
    } finally {
      setSavingColor(false);
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Colour">
        {allColors.map((c) => {
          const on = !draft.active && selectedPreset?.name === c.name;
          const darkCheck = isLightColourHex(c.hex);
          return (
            <button
              key={c.name}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={c.name}
              title={c.name}
              onClick={() => {
                setPickerOpen(false);
                onDraftChange({ ...draft, active: false });
                onChange(on ? '' : c.name);
              }}
              className="flex h-11 w-11 items-center justify-center rounded-full active:scale-90"
            >
              <span
                className={`flex h-8 w-8 items-center justify-center rounded-full border border-white/25 ${
                  on ? 'ring-2 ring-white ring-offset-2 ring-offset-[#0A0A0F]' : ''
                }`}
                style={{ backgroundColor: c.hex }}
              >
                {on && <Check className={`h-4 w-4 ${darkCheck ? 'text-zinc-900' : 'text-white'}`} strokeWidth={3} />}
              </span>
            </button>
          );
        })}
        <button
          type="button"
          role="radio"
          aria-checked={draft.active}
          onClick={() => {
            const nextActive = !draft.active;
            if (nextActive) {
              const legacyHex = extractHexColour(value);
              const seededName = legacyHex || selectedPreset ? '' : value;
              onDraftChange({
                active: true,
                name: draft.name || seededName,
                hex: draft.hasPickedHex ? draft.hex : legacyHex || '#8D5B3C',
                hasPickedHex: draft.hasPickedHex || Boolean(legacyHex),
              });
              if (photoUrl) setPickerOpen(true);
            } else {
              setPickerOpen(false);
              onDraftChange({ ...draft, active: false });
            }
          }}
          className={`${pill(draft.active)} mt-1 border-dashed`}
        >
          {draft.active ? 'Cancel' : '+ New colour'}
        </button>
      </div>

      {draft.active && (
        <div className="space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.02] p-3">
          <div className="flex items-center gap-2">
            <label
              className="relative flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-black overflow-hidden"
              title="Choose colour shade"
            >
              <span
                className="h-7 w-7 rounded-full border border-white/25"
                style={{ backgroundColor: draft.hex }}
              />
              <input
                type="color"
                aria-label="Colour swatch picker"
                value={draft.hex}
                onChange={(e) =>
                  onDraftChange({
                    ...draft,
                    active: true,
                    hex: e.target.value.toUpperCase(),
                    hasPickedHex: true,
                  })
                }
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </label>
            <input
              type="text"
              autoFocus={!photoUrl}
              maxLength={40}
              value={draft.name}
              onChange={(e) =>
                onDraftChange({
                  ...draft,
                  active: true,
                  name: e.target.value,
                })
              }
              aria-label="New colour name"
              placeholder="Name this colour (e.g. Rust, Cream)"
              className={`${fieldClass} flex-1 min-w-0`}
            />
            {photoUrl && (
              <button
                type="button"
                onClick={() => setPickerOpen((v) => !v)}
                aria-expanded={pickerOpen}
                className={`min-h-[44px] shrink-0 rounded-xl border px-3 text-xs font-semibold flex items-center gap-1.5 transition-colors active:scale-95 cursor-pointer ${
                  pickerOpen
                    ? 'border-accent-500 bg-accent-500/15 text-accent-300'
                    : 'border-white/10 bg-white/[0.04] text-zinc-200 hover:bg-white/10'
                }`}
              >
                <Pipette className="h-3.5 w-3.5" />
                <span className="hidden min-[360px]:inline">Photo</span>
              </button>
            )}
          </div>

          {!photoUrl && (
            <p className="text-[11px] text-zinc-500">
              Add a piece photo above to sample a colour straight from the image.
            </p>
          )}

          {photoUrl && pickerOpen && (
            <ImageColorPicker
              photoUrl={photoUrl}
              imageMediaId={imageMediaId}
              value={draft.hex}
              onChange={(hex) =>
                onDraftChange({
                  ...draft,
                  active: true,
                  hex: hex.toUpperCase(),
                  hasPickedHex: true,
                })
              }
              onClose={() => setPickerOpen(false)}
            />
          )}

          {onSaveColor && draft.name.trim() && (
            <button
              type="button"
              onClick={() => void handleSaveCustom()}
              disabled={savingColor}
              className="w-full min-h-[40px] rounded-xl bg-accent-500 hover:bg-accent-400 text-zinc-950 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors active:scale-[0.99] cursor-pointer disabled:opacity-50"
            >
              {savingColor ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              <span>Save “{draft.name.trim()}” to palette</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
