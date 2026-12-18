// Custom Time Picker input visually matched pixel-for-pixel to DuoDatePicker.
import React, { useId, useState } from 'react';
import { Clock, X } from 'lucide-react';
import { formatTime12h } from '../../../shared/dates';
import { TimeWheelSheet } from '../forms/TimePicker';

export interface DuoTimeFieldProps {
  value: string; // 'HH:MM' or ''
  onChange: (value: string) => void;
  label?: string;
  placeholder?: string;
  optional?: boolean;
  clearable?: boolean;
  disabled?: boolean;
  className?: string;
}

export const DuoTimeField: React.FC<DuoTimeFieldProps> = ({
  value,
  onChange,
  label = 'Time',
  placeholder = 'Any time',
  optional = false,
  clearable = true,
  disabled = false,
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const id = useId();
  const formatted = formatTime12h(value);

  const handleClear = (e: React.MouseEvent | React.KeyboardEvent) => {
    e.stopPropagation();
    onChange('');
  };

  return (
    <div className={`relative w-full ${className}`}>
      {label && (
        <label
          htmlFor={id}
          className="block text-xs font-medium text-zinc-300 mb-1.5 flex items-center justify-between"
        >
          <span>{label}</span>
          {optional && <span className="text-[11px] text-zinc-500 font-normal">Optional</span>}
        </label>
      )}

      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className={`w-full min-h-[44px] px-3 py-2.5 rounded-2xl bg-black border text-left text-sm flex items-center justify-between gap-1.5 transition-all outline-none cursor-pointer ${
          disabled
            ? 'opacity-50 cursor-not-allowed border-white/5 bg-zinc-950 text-zinc-600'
            : open
              ? 'border-white/30 ring-1 ring-white/10 bg-[#0A0A0F]'
              : 'border-white/10 hover:border-white/20 hover:bg-white/5'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Clock
            className={`w-4 h-4 shrink-0 transition-colors ${
              value ? 'text-accent-400' : 'text-zinc-500'
            }`}
          />
          {formatted ? (
            <span className="text-zinc-100 font-medium text-[13px] whitespace-nowrap">
              {formatted}
            </span>
          ) : (
            <span className="text-zinc-500 font-normal text-[13px] truncate">{placeholder}</span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {clearable && value && !disabled && (
            <span
              role="button"
              tabIndex={0}
              onClick={handleClear}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleClear(e);
                }
              }}
              title="Clear time"
              className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </span>
          )}
        </div>
      </button>

      <TimeWheelSheet
        open={open}
        onClose={() => setOpen(false)}
        eyebrow="Schedule"
        label={label || 'Time'}
        value={value || '19:30'}
        onSave={onChange}
      />
    </div>
  );
};
