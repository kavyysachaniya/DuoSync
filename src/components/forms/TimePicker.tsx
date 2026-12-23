// A time row that opens a sheet with a 3D inertial React Bits TimeWheel, in the app's own style.
import React, { useEffect, useState } from 'react';
import { ChevronRight, Clock } from 'lucide-react';
import { TimeParts, fromParts, toParts } from '../../utils/timeParts';
import { Button, Sheet, TimeWheel } from '../ui';

const PRESETS = [
  { label: 'Morning', time: '08:00' },
  { label: 'Afternoon', time: '13:00' },
  { label: 'Evening', time: '20:00' },
  { label: 'Night', time: '22:00' },
];

const two = (n: number) => String(n).padStart(2, '0');

interface TimeWheelSheetProps {
  open: boolean;
  onClose: () => void;
  eyebrow?: string;
  label: string;
  value: string;
  hint?: string;
  onSave: (time: string) => void;
}

export const TimeWheelSheet: React.FC<TimeWheelSheetProps> = ({
  open,
  onClose,
  eyebrow = 'Select time',
  label,
  value,
  hint,
  onSave,
}) => {
  const [draft, setDraft] = useState<TimeParts>(() => toParts(value || '19:00'));

  useEffect(() => {
    if (open) setDraft(toParts(value || '19:00'));
  }, [open, value]);

  const chosen = fromParts(draft);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      eyebrow={eyebrow}
      title={label}
      footer={
        <Button
          block
          onClick={() => {
            onClose();
            if (chosen !== value) onSave(chosen);
          }}
        >
          Set for {draft.hour}:{two(draft.minute)} {draft.period}
        </Button>
      }
    >
      <div className="flex justify-center py-1">
        <TimeWheel
          value={chosen}
          format="12h"
          minuteStep={1}
          rowHeight={42}
          visibleRows={5}
          surfaceColor="#000000"
          selectionColor="color-mix(in srgb, var(--color-accent-500, #f4a0c1) 14%, #0A0A0F)"
          inkColor="#fafafa"
          ariaLabel={label}
          onChange={(hhmm) => setDraft(toParts(hhmm))}
        />
      </div>

      <div className="grid grid-cols-4 gap-2" role="group" aria-label="Quick choices">
        {PRESETS.map((p) => {
          const on = chosen === p.time;
          return (
            <button
              key={p.label}
              type="button"
              aria-pressed={on}
              onClick={() => setDraft(toParts(p.time))}
              className={`min-h-[44px] min-w-0 rounded-xl border px-1 text-[11px] font-semibold transition-colors active:scale-95 ${
                on
                  ? 'border-accent-500 bg-accent-500 text-zinc-950'
                  : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:border-white/25 hover:text-white'
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>
      {hint && <p className="text-center text-xs leading-relaxed text-zinc-500">{hint}</p>}
    </Sheet>
  );
};

interface Props {
  label: string;
  /** HH:MM */
  value: string;
  disabled?: boolean;
  /** A short line under the wheels. */
  hint?: string;
  onSave: (time: string) => void;
}

export const TimePicker: React.FC<Props> = ({ label, value, disabled, hint, onSave }) => {
  const [open, setOpen] = useState(false);
  const shown = toParts(value);

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-label={`${label}: ${shown.hour}:${two(shown.minute)} ${shown.period}. Change`}
        onClick={() => setOpen(true)}
        className="flex min-h-[60px] w-full items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-3 text-left transition-colors hover:border-white/20 hover:bg-white/[0.06] active:scale-[0.99] disabled:opacity-60"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-500/15 text-accent-300">
          <Clock className="h-4 w-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1 text-[13px] font-medium text-zinc-300">{label}</span>
        <span className="flex shrink-0 items-baseline gap-1">
          <span className="font-mono text-xl font-semibold tabular-nums text-white">
            {shown.hour}:{two(shown.minute)}
          </span>
          <span className="text-[11px] font-semibold text-accent-300">{shown.period}</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden />
      </button>

      <TimeWheelSheet
        open={open}
        onClose={() => setOpen(false)}
        eyebrow="Daily reminder"
        label={label}
        value={value}
        hint={hint}
        onSave={onSave}
      />
    </>
  );
};
