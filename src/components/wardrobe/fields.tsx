// Tap-to-choose controls for the closet forms.
import React, { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Pencil, Pipette, SlidersHorizontal, Trash2 } from 'lucide-react';
import { extractHexColour, isLightColourHex } from '../../../shared/colour';
import type { WardrobeColorOption } from '../../types';
import { fieldClass } from '../skin/formControls';
import { isPresetColorName, mergeWardrobeColors } from './colours';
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
  replaceName?: string;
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
  onSaveColor?: (color: WardrobeColorOption, replaceName?: string) => Promise<boolean>;
  onDeleteColor?: (colorName: string) => Promise<boolean>;
}> = ({ value, onChange, photoUrl, imageMediaId, savedColors, draft, onDraftChange, onSaveColor, onDeleteColor }) => {
  const allColors = useMemo(() => mergeWardrobeColors(savedColors), [savedColors]);
  const customColors = useMemo(() => allColors.filter((c) => !isPresetColorName(c.name)), [allColors]);
  const selectedPreset = allColors.find((c) => c.name.toLowerCase() === value.trim().toLowerCase());
  const selectedCustom = !draft.active && selectedPreset && !isPresetColorName(selectedPreset.name) ? selectedPreset : null;

  const [pickerOpen, setPickerOpen] = useState(false);
  const [savingColor, setSavingColor] = useState(false);
  const [managingCustom, setManagingCustom] = useState(false);
  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);
  const [deletingName, setDeletingName] = useState<string | null>(null);

  // If the editing piece carries a legacy hex-only colour string, populate the swatch without using hex as the name.
  useEffect(() => {
    if (!photoUrl) setPickerOpen(false);
  }, [photoUrl]);

  useEffect(() => {
    if (customColors.length === 0) {
      setManagingCustom(false);
      setConfirmDeleteName(null);
    }
  }, [customColors.length]);

  const handleSaveCustom = async () => {
    const cleanName = draft.name.trim();
    if (!cleanName || !onSaveColor || savingColor) return;
    setSavingColor(true);
    try {
      const ok = await onSaveColor({ name: cleanName, hex: draft.hex }, draft.replaceName);
      if (ok) {
        onChange(cleanName);
        onDraftChange({ active: false, name: '', hex: draft.hex, hasPickedHex: false });
        setPickerOpen(false);
      }
    } finally {
      setSavingColor(false);
    }
  };

  const handleDeleteCustom = async (colorName: string) => {
    if (!onDeleteColor || deletingName) return;
    if (confirmDeleteName !== colorName) {
      setConfirmDeleteName(colorName);
      return;
    }
    setDeletingName(colorName);
    try {
      const ok = await onDeleteColor(colorName);
      if (ok) {
        if (value.trim().toLowerCase() === colorName.trim().toLowerCase()) {
          onChange('');
        }
        setConfirmDeleteName(null);
      }
    } finally {
      setDeletingName(null);
    }
  };

  const startEditCustom = (c: WardrobeColorOption) => {
    setManagingCustom(false);
    setConfirmDeleteName(null);
    setPickerOpen(false);
    onDraftChange({
      active: true,
      name: c.name,
      hex: c.hex,
      hasPickedHex: true,
      replaceName: c.name,
    });
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-1" role="radiogroup" aria-label="Colour">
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
                setConfirmDeleteName(null);
                onDraftChange({ ...draft, active: false, replaceName: undefined });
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
            setManagingCustom(false);
            setConfirmDeleteName(null);
            if (nextActive) {
              const legacyHex = extractHexColour(value);
              const seededName = legacyHex || selectedPreset ? '' : value;
              onDraftChange({
                active: true,
                name: draft.name || seededName,
                hex: draft.hasPickedHex ? draft.hex : legacyHex || '#8D5B3C',
                hasPickedHex: draft.hasPickedHex || Boolean(legacyHex),
                replaceName: undefined,
              });
              if (photoUrl) setPickerOpen(true);
            } else {
              setPickerOpen(false);
              onDraftChange({ ...draft, active: false, replaceName: undefined });
            }
          }}
          className={`${pill(draft.active)} border-dashed`}
        >
          {draft.active ? 'Cancel' : '+ New colour'}
        </button>
        {customColors.length > 0 && onDeleteColor && !draft.active && (
          <button
            type="button"
            onClick={() => {
              setManagingCustom((v) => !v);
              setConfirmDeleteName(null);
            }}
            aria-expanded={managingCustom}
            className={`hit-44 min-h-[36px] rounded-full border px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 transition-colors active:scale-95 ${
              managingCustom
                ? 'border-white/30 bg-white/10 text-white'
                : 'border-white/10 bg-black text-zinc-400 hover:text-white'
            }`}
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>Custom ({customColors.length})</span>
          </button>
        )}
      </div>

      {!draft.active && !managingCustom && selectedCustom && (onSaveColor || onDeleteColor) && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-white/10 bg-white/[0.025] px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/25"
              style={{ backgroundColor: selectedCustom.hex }}
            />
            <span className="truncate text-xs font-medium text-zinc-200">{selectedCustom.name}</span>
            <span className="text-[10px] font-medium text-zinc-500">Saved</span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onSaveColor && (
              <button
                type="button"
                onClick={() => startEditCustom(selectedCustom)}
                className="min-h-[34px] rounded-xl border border-white/10 bg-white/[0.04] px-2.5 text-[11px] font-medium text-zinc-300 hover:bg-white/10 hover:text-white flex items-center gap-1"
              >
                <Pencil className="h-3 w-3" />
                <span>Edit</span>
              </button>
            )}
            {onDeleteColor && (
              confirmDeleteName === selectedCustom.name ? (
                <>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteName(null)}
                    className="min-h-[34px] rounded-xl border border-white/10 bg-white/[0.04] px-2.5 text-[11px] font-medium text-zinc-300 hover:text-white"
                  >
                    Keep
                  </button>
                  <button
                    type="button"
                    disabled={deletingName === selectedCustom.name}
                    onClick={() => void handleDeleteCustom(selectedCustom.name)}
                    className="min-h-[34px] rounded-xl bg-rose-600 px-2.5 text-[11px] font-semibold text-white hover:bg-rose-500 flex items-center gap-1 disabled:opacity-50"
                  >
                    {deletingName === selectedCustom.name ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Trash2 className="h-3 w-3" />
                    )}
                    <span>Delete</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteName(selectedCustom.name)}
                  aria-label={`Delete custom colour ${selectedCustom.name}`}
                  className="min-h-[34px] rounded-xl border border-white/10 bg-white/[0.04] px-2.5 text-[11px] font-medium text-zinc-300 hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 flex items-center gap-1"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Delete</span>
                </button>
              )
            )}
          </div>
        </div>
      )}

      {!draft.active && managingCustom && customColors.length > 0 && (
        <div className="space-y-1.5 rounded-2xl border border-white/10 bg-white/[0.02] p-2.5">
          <div className="flex items-center justify-between px-1 pb-1">
            <span className="text-[11px] font-medium text-zinc-400">Saved custom colours</span>
            <button
              type="button"
              onClick={() => {
                setManagingCustom(false);
                setConfirmDeleteName(null);
              }}
              className="text-[11px] font-medium text-zinc-400 hover:text-white"
            >
              Done
            </button>
          </div>
          {customColors.map((c) => {
            const confirming = confirmDeleteName === c.name;
            const busy = deletingName === c.name;
            return (
              <div
                key={c.name}
                className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-black/40 px-2.5 py-1.5"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/25"
                    style={{ backgroundColor: c.hex }}
                  />
                  <span className="truncate text-xs font-medium text-zinc-200">{c.name}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {onSaveColor && !confirming && (
                    <button
                      type="button"
                      onClick={() => startEditCustom(c)}
                      className="min-h-[32px] rounded-lg border border-white/10 bg-white/[0.04] px-2 text-[11px] text-zinc-300 hover:text-white flex items-center gap-1"
                    >
                      <Pencil className="h-3 w-3" />
                      <span>Edit</span>
                    </button>
                  )}
                  {onDeleteColor && (
                    confirming ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteName(null)}
                          className="min-h-[32px] rounded-lg border border-white/10 bg-white/[0.04] px-2 text-[11px] text-zinc-300 hover:text-white"
                        >
                          Keep
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteCustom(c.name)}
                          className="min-h-[32px] rounded-lg bg-rose-600 px-2.5 text-[11px] font-semibold text-white hover:bg-rose-500 flex items-center gap-1 disabled:opacity-50"
                        >
                          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                          <span>Delete</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteName(c.name)}
                        aria-label={`Delete custom colour ${c.name}`}
                        className="min-h-[32px] rounded-lg border border-white/10 bg-white/[0.04] px-2 text-[11px] text-zinc-300 hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 flex items-center gap-1"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Delete</span>
                      </button>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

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
