// Reusable collapsible "Add anything else" key/value detail list for Memories, Upcoming Dates, and Ideas.
import React from 'react';
import { Plus, X } from 'lucide-react';
import type { DateCustomField } from '../../types';
import { inputClass } from '../ui';

interface CustomFieldsEditorProps {
  fields: DateCustomField[];
  onChange: (next: DateCustomField[]) => void;
  suggestions?: readonly string[];
}

export const CustomFieldsEditor: React.FC<CustomFieldsEditorProps> = ({
  fields,
  onChange,
  suggestions = ['Outfit', 'Song', 'Food', 'Spent', 'Highlight'],
}) => {
  const addRow = (presetLabel = '') => {
    if (fields.length >= 12) return;
    onChange([...fields, { label: presetLabel, value: '' }]);
  };

  const updateRow = (idx: number, patch: Partial<DateCustomField>) => {
    onChange(fields.map((f, i) => (i === idx ? { ...f, ...patch } : f)));
  };

  const removeRow = (idx: number) => {
    onChange(fields.filter((_, i) => i !== idx));
  };

  const unusedSuggestions = suggestions.filter(
    (s) => !fields.some((f) => f.label.trim().toLowerCase() === s.toLowerCase())
  );

  return (
    <div className="space-y-2.5 pt-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-zinc-200">Extra details</span>
        <button
          type="button"
          onClick={() => addRow('')}
          disabled={fields.length >= 12}
          className="h-8 px-3 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-zinc-200 flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add detail</span>
        </button>
      </div>

      {fields.length === 0 && unusedSuggestions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {unusedSuggestions.slice(0, 4).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => addRow(preset)}
              className="px-2.5 py-1 rounded-full bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] text-zinc-400 hover:text-white transition-colors cursor-pointer"
            >
              + {preset}
            </button>
          ))}
        </div>
      )}

      {fields.length > 0 && (
        <div className="space-y-2">
          {fields.map((f, idx) => (
            <div key={idx} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] gap-2 items-center">
              <input
                type="text"
                value={f.label}
                onChange={(e) => updateRow(idx, { label: e.target.value })}
                placeholder="Label (e.g. Song)"
                maxLength={40}
                className={`${inputClass} min-h-[42px] px-3 text-xs`}
              />
              <input
                type="text"
                value={f.value}
                onChange={(e) => updateRow(idx, { value: e.target.value })}
                placeholder="Value"
                maxLength={300}
                className={`${inputClass} min-h-[42px] px-3 text-xs`}
              />
              <button
                type="button"
                onClick={() => removeRow(idx)}
                aria-label="Remove detail"
                className="w-9 h-9 rounded-xl bg-white/[0.04] hover:bg-white/[0.1] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
