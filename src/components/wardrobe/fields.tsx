// Tap-to-choose controls for the closet forms.
import React, { useState } from 'react';
import { Check } from 'lucide-react';
import { fieldClass } from '../skin/formControls';
import { PRESET_COLORS } from './colours';

const pill = (on: boolean) =>
  `hit-44 min-h-[36px] rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors active:scale-95 ${
    on ? 'border-rose-500 bg-rose-500 text-white' : 'border-white/10 bg-black text-zinc-400 hover:text-white'
  }`;

/**
 * Pills for a short list. Tapping the chosen pill again clears it when `clearable`. With `otherLabel`, a last pill
 * opens a text box for anything not listed (and shows a value saved that way).
 */
export const PillChoice: React.FC<{
  label: string;
  options: string[];
  value: string;
  onChange: (v: string) => void;
  clearable?: boolean;
  otherLabel?: string;
  otherPlaceholder?: string;
}> = ({ label, options, value, onChange, clearable = false, otherLabel, otherPlaceholder }) => {
  const custom = value !== '' && !options.includes(value);
  const [typing, setTyping] = useState(false);
  const open = Boolean(otherLabel) && (typing || custom);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-x-1.5 gap-y-2" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={value === o}
            onClick={() => {
              setTyping(false);
              onChange(clearable && value === o ? '' : o);
            }}
            className={pill(value === o)}
          >
            {o}
          </button>
        ))}
        {otherLabel && (
          <button
            type="button"
            role="radio"
            aria-checked={open}
            onClick={() => {
              setTyping(true);
              if (!custom) onChange('');
            }}
            className={`${pill(open)} border-dashed`}
          >
            {otherLabel}
          </button>
        )}
      </div>
      {open && (
        <input
          type="text"
          autoFocus={typing && !custom}
          maxLength={20}
          value={custom ? value : ''}
          onChange={(e) => {
            setTyping(true);
            onChange(e.target.value);
          }}
          aria-label={`Other ${label.toLowerCase()}`}
          placeholder={otherPlaceholder}
          className={fieldClass}
        />
      )}
    </div>
  );
};

/** Colour swatches. A colour typed earlier ("Rust") is kept and can still be edited under "Other". */
export const ColourChoice: React.FC<{ value: string; onChange: (v: string) => void }> = ({ value, onChange }) => {
  const preset = PRESET_COLORS.find((c) => c.name.toLowerCase() === value.trim().toLowerCase());
  const custom = value !== '' && !preset;
  const [typing, setTyping] = useState(false);
  const open = typing || custom;
  return (
    <div className="space-y-2">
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
            setTyping(true);
            if (!custom) onChange('');
          }}
          className={`${pill(open)} mt-1 border-dashed`}
        >
          Other
        </button>
      </div>
      {open && (
        <input
          type="text"
          autoFocus={typing && !custom}
          maxLength={40}
          value={custom ? value : ''}
          onChange={(e) => {
            setTyping(true);
            onChange(e.target.value);
          }}
          aria-label="Other colour"
          placeholder="e.g. Rust, Off-White"
          className={fieldClass}
        />
      )}
    </div>
  );
};
