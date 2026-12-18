// A time row that opens a sheet with hour, minute and AM/PM wheels, in the app's own style.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, Clock } from 'lucide-react';
import { Period, TimeParts, fromParts, minuteChoices, toParts } from '../../utils/timeParts';
import { Button, Sheet } from '../ui';

const ROW = 44;
const VISIBLE = 5;

interface WheelProps<T> {
  label: string;
  values: T[];
  value: T;
  show: (value: T) => string;
  onChange: (value: T) => void;
}

/** One column: scroll, tap or use the arrow keys; the middle row is the choice. */
function Wheel<T extends string | number>({ label, values, value, show, onChange }: WheelProps<T>) {
  const list = useRef<HTMLDivElement | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const index = Math.max(0, values.indexOf(value));
  const latest = useRef({ values, value, onChange });
  latest.current = { values, value, onChange };

  // Placed without animation when it first appears; later changes (presets, keys, taps) glide.
  const attach = useCallback((node: HTMLDivElement | null) => {
    list.current = node;
    if (node) node.scrollTop = Math.max(0, latest.current.values.indexOf(latest.current.value)) * ROW;
  }, []);
  useEffect(() => {
    const node = list.current;
    if (node && Math.round(node.scrollTop / ROW) !== index) node.scrollTo({ top: index * ROW, behavior: 'smooth' });
  }, [index]);
  useEffect(() => () => clearTimeout(settle.current), []);

  const onScroll = () => {
    clearTimeout(settle.current);
    // Read once the wheel has come to rest, so passing rows are not chosen on the way.
    settle.current = setTimeout(() => {
      const node = list.current;
      if (!node) return;
      const { values: all, value: current, onChange: change } = latest.current;
      const next = all[Math.min(all.length - 1, Math.max(0, Math.round(node.scrollTop / ROW)))];
      if (next !== current) change(next);
    }, 90);
  };

  const step = (by: number) => onChange(values[Math.min(values.length - 1, Math.max(0, index + by))]);

  return (
    <div
      ref={attach}
      role="listbox"
      aria-label={label}
      aria-activedescendant={`${label}-${value}`}
      tabIndex={0}
      onScroll={onScroll}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        step(e.key === 'ArrowUp' ? -1 : 1);
      }}
      className="no-scrollbar relative min-w-0 flex-1 snap-y snap-mandatory overflow-y-auto overscroll-contain rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-white/40"
      style={{ height: ROW * VISIBLE, paddingBlock: (ROW * (VISIBLE - 1)) / 2 }}
    >
      {values.map((v) => {
        const on = v === value;
        return (
          <button
            key={v}
            id={`${label}-${v}`}
            type="button"
            role="option"
            aria-selected={on}
            tabIndex={-1}
            onClick={() => onChange(v)}
            className={`flex w-full snap-center items-center justify-center font-mono tabular-nums transition-all duration-200 ${on ? 'text-2xl font-semibold text-white' : 'text-lg text-zinc-600 hover:text-zinc-400'}`}
            style={{ height: ROW }}
          >
            {show(v)}
          </button>
        );
      })}
    </div>
  );
}

const PRESETS = [
  { label: 'Morning', time: '08:00' },
  { label: 'Afternoon', time: '13:00' },
  { label: 'Evening', time: '20:00' },
  { label: 'Night', time: '22:00' },
];

const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const PERIODS: Period[] = ['AM', 'PM'];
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
  const set = (change: Partial<TimeParts>) => setDraft((d) => ({ ...d, ...change }));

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
      <div className="relative mx-auto flex w-full max-w-[300px] gap-2">
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 rounded-2xl border border-accent-500/25 bg-accent-500/10"
          style={{ height: ROW }}
        />
        <div
          className="relative flex w-full gap-1"
          style={{
            maskImage: 'linear-gradient(to bottom, transparent, black 30%, black 70%, transparent)',
            WebkitMaskImage: 'linear-gradient(to bottom, transparent, black 30%, black 70%, transparent)',
          }}
        >
          <Wheel label="Hour" values={HOURS} value={draft.hour} show={String} onChange={(hour) => set({ hour })} />
          <Wheel label="Minute" values={minuteChoices(draft.minute)} value={draft.minute} show={two} onChange={(minute) => set({ minute })} />
          <Wheel label="AM or PM" values={PERIODS} value={draft.period} show={String} onChange={(period) => set({ period })} />
        </div>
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
