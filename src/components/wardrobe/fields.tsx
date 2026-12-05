// Tap-to-choose controls for the closet forms.
import React, { useEffect, useState } from 'react';
import { Check, Pipette } from 'lucide-react';
import { extractHexColour, resolveColourHex } from '../../../shared/colour';
import { fieldClass } from '../skin/formControls';
import { PRESET_COLORS } from './colours';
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

/** Colour swatches. A colour typed earlier ("Rust") or picked from the photo ("#A3523A") can be edited under "Other". */
export const ColourChoice: React.FC<{
  value: string;
  onChange: (v: string) => void;
  photoUrl?: string;
  imageMediaId?: string | null;
}> = ({ value, onChange, photoUrl, imageMediaId }) => {
  const preset = PRESET_COLORS.find((c) => c.name.toLowerCase() === value.trim().toLowerCase());
  const custom = value !== '' && !preset;
  const [typing, setTyping] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const open = typing || custom;
  const swatchHex = resolveColourHex(value) ?? '#a1a1aa';
  const pickerHex = extractHexColour(swatchHex) ?? '#a1a1aa';

  useEffect(() => {
    if (!photoUrl) setPickerOpen(false);
  }, [photoUrl]);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Colour">
        {PRESET_COLORS.map((c) => {
          const on = preset?.name === c.name;
          return (
            <button
              key={c.name}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={c.name}
              title={c.name}
              onClick={() => {
                setTyping(false);
                setPickerOpen(false);
                onChange(on ? '' : c.name);
              }}
              className="flex h-11 w-11 items-center justify-center rounded-full active:scale-90"
            >
              <span
                className={`flex h-8 w-8 items-center justify-center rounded-full border border-white/25 ${on ? 'ring-2 ring-white ring-offset-2 ring-offset-[#0A0A0F]' : ''}`}
                style={{ backgroundColor: c.hex }}
              >
                {on && <Check className={`h-4 w-4 ${c.name === 'White' || c.name === 'Beige / Cream' ? 'text-zinc-900' : 'text-white'}`} strokeWidth={3} />}
              </span>
            </button>
          );
        })}
        <button
          type="button"
          role="radio"
          aria-checked={open}
          onClick={() => {
            const nextOpen = !open;
            setTyping(nextOpen);
            if (nextOpen && !custom) onChange('');
            if (nextOpen && photoUrl) setPickerOpen(true);
            if (!nextOpen) {
              setPickerOpen(false);
              if (custom) onChange('');
            }
          }}
          className={`${pill(open)} mt-1 border-dashed`}
        >
          Other
        </button>
      </div>
      {open && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <label
              className="relative flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-black overflow-hidden"
              title="Adjust colour swatch"
            >
              <span
                className="h-7 w-7 rounded-full border border-white/25"
                style={{ backgroundColor: custom ? swatchHex : '#3f3f46' }}
              />
              <input
                type="color"
                aria-label="Custom colour swatch"
                value={custom ? pickerHex : '#a1a1aa'}
                onChange={(e) => {
                  setTyping(true);
                  onChange(e.target.value.toUpperCase());
                }}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </label>
            <input
              type="text"
              autoFocus={typing && !custom && !photoUrl}
              maxLength={40}
              value={custom ? value : ''}
              onChange={(e) => {
                setTyping(true);
                onChange(e.target.value);
              }}
              aria-label="Other colour"
              placeholder={photoUrl ? 'Pick from photo or type name' : 'e.g. Rust, Off-White'}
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
              Add a photo above to pick a colour straight from the image.
            </p>
          )}
          {photoUrl && pickerOpen && (
            <ImageColorPicker
              photoUrl={photoUrl}
              imageMediaId={imageMediaId}
              value={value}
              onChange={(hex) => {
                setTyping(true);
                onChange(hex);
              }}
              onClose={() => setPickerOpen(false)}
            />
          )}
        </div>
      )}
    </div>
  );
};
