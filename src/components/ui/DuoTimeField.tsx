// Custom Time Picker input visually matched pixel-for-pixel to DuoDatePicker.
import React, { useId, useState } from 'react';
import { Clock, X } from 'lucide-react';
import { formatTime12h } from '../../../shared/dates';
import { TimeWheelSheet } from '../forms/TimePicker';

export interface DuoTimeFieldProps {
  value: string; // 'HH:MM' or ''
  onChange: (value: string) => void;
  label?: string;
  hideLabel?: boolean;
  prefix?: string;
  compact?: boolean;
  icon?: React.ReactNode;
  eyebrow?: string;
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
  hideLabel = false,
  prefix,
  compact = false,
  icon,
  eyebrow = 'Schedule',
  placeholder = 'Any time',
  optional = false,
  clearable = true,
  disabled = false,
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const id = useId();
  const formatted = formatTime12h(value);

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange('');
  };

  return (
    <div className={`relative w-full ${className}`}>
      {label && !hideLabel && (
        <label
          htmlFor={id}
          className="block text-xs font-medium text-zinc-300 mb-1.5 flex items-center justify-between"
        >
          <span>{label}</span>
          {optional && <span className="text-[11px] text-zinc-500 font-normal">Optional</span>}
        </label>
      )}

      <div
        className={`w-full ${compact ? 'min-h-[40px] rounded-xl' : 'min-h-[44px] rounded-2xl'} bg-black border text-left text-sm flex items-center transition-all ${
          disabled
            ? 'opacity-50 border-white/5 bg-zinc-950 text-zinc-600'
            : open
              ? 'border-white/30 ring-1 ring-white/10 bg-[#0A0A0F]'
              : 'border-white/10 hover:border-white/20 hover:bg-white/5'
        }`}
      >
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-label={label || placeholder}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className={`flex-1 min-w-0 ${compact ? 'min-h-[40px] px-2.5 py-1.5' : 'min-h-[44px] px-3 py-2'} text-left flex items-center gap-1.5 outline-none ${
            disabled ? 'cursor-not-allowed' : 'cursor-pointer'
          }`}
        >
          {icon ?? (
            <Clock
              className={`${compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} shrink-0 transition-colors ${
                value ? 'text-accent-400' : 'text-zinc-500'
              }`}
            />
          )}
          {prefix && (
            <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 shrink-0">
              {prefix}
            </span>
          )}
          {formatted ? (
            <span className={`text-zinc-100 font-medium ${compact ? 'text-xs' : 'text-[13px]'} whitespace-nowrap ml-auto`}>
              {formatted}
            </span>
          ) : (
            <span className="text-zinc-500 font-normal text-[13px] truncate">{placeholder}</span>
          )}
        </button>

        {clearable && value && !disabled && (
          <button
            type="button"
            onClick={handleClear}
            title="Clear time"
            aria-label="Clear time"
            className="shrink-0 mr-1.5 w-8 h-8 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer relative before:absolute before:-inset-1.5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <TimeWheelSheet
        open={open}
        onClose={() => setOpen(false)}
        eyebrow={eyebrow}
        label={label || 'Time'}
        value={value || '19:30'}
        onSave={onChange}
      />
    </div>
  );
};
