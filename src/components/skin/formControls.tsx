// Compact controls shared by the care product form and the bottle sheets.
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Minus, Plus, X } from 'lucide-react';
import { categoryError, normalizeCategory, packPills, parseSize,formatSize, stepSize, SIZE_MAX, SizeUnit } from '../../../shared/careProduct';
import { spring, tween } from '../../design/motion';

export const fieldClass =
  'w-full min-w-0 min-h-[44px] bg-black border border-white/10 rounded-2xl px-3.5 text-base sm:text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-accent-400 transition-colors';

export const SectionLabel: React.FC<{ children: React.ReactNode; aside?: React.ReactNode }> = ({ children, aside }) => (
  <div className="flex items-center justify-between gap-2">
    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-accent-400">{children}</h3>
    {aside}
  </div>
);

export const Labelled: React.FC<{ label: string; children: (id: string) => React.ReactNode }> = ({ label, children }) => {
  const id = useId();
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={id} className="block text-[11px] font-medium leading-4 text-zinc-400">
        {label}
      </label>
      {children(id)}
    </div>
  );
};

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className = '',
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
  className?: string;
}) {
  const activeIdx = Math.max(
    0,
    options.findIndex((o) => o.id === value)
  );
  return (
    <div role="radiogroup" aria-label={label} className={`relative flex rounded-2xl border border-white/10 bg-black p-1 ${className}`}>
      <motion.div
        aria-hidden="true"
        initial={false}
        className="pointer-events-none absolute top-1 bottom-1 rounded-xl bg-white"
        style={{
          left: '4px',
          width: `calc((100% - 8px) / ${Math.max(1, options.length)})`,
        }}
        animate={{ x: `${activeIdx * 100}%` }}
        transition={spring.pill}
      />
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.id)}
            className={`hit-44 relative z-10 min-h-[40px] flex-1 rounded-xl px-2 text-xs font-semibold transition-colors ${on ? 'text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'}`}
          >
            <span className="relative z-10 whitespace-nowrap">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

const roundButton =
  'flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.06] text-white transition-transform hover:bg-white/10 active:scale-95 disabled:opacity-35 disabled:active:scale-100';

export const Stepper: React.FC<{ label: string; value: number; min: number; max: number; onChange: (v: number) => void }> = ({
  label,
  value,
  min,
  max,
  onChange,
}) => (
  <div className="flex items-center gap-1.5" role="group" aria-label={label}>
    <button type="button" className={roundButton} aria-label={`Decrease ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onChange(value - 1)}>
      <Minus className="h-4 w-4" />
    </button>
    <span className="w-8 text-center font-mono text-lg tabular-nums text-white" aria-live="polite">
      {value}
    </span>
    <button type="button" className={roundButton} aria-label={`Increase ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(value + 1)}>
      <Plus className="h-4 w-4" />
    </button>
  </div>
);

export const Toggle: React.FC<{ checked: boolean; onChange: (v: boolean) => void; label: string }> = ({ checked, onChange, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left text-[13px] text-zinc-200"
  >
    <span className="min-w-0">{label}</span>
    <span className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${checked ? 'bg-accent-500' : 'border border-white/10 bg-zinc-800'}`}>
      <span className={`h-5 w-5 rounded-full bg-white transition-transform ${checked ? 'translate-x-5' : ''}`} />
    </span>
  </button>
);

/**
 * Bottle size: − value + with a g / ml switch. Each press moves by exactly 5; unset stays empty.
 * `value` is the stored text ("30 ml"). Free text saved by older versions is shown and left alone until changed.
 */
export const SizeSelector: React.FC<{ value: string; onChange: (v: string) => void }> = ({ value, onChange }) => {
  const parsed = parseSize(value);
  const [unit, setUnit] = useState<SizeUnit>(parsed?.unit ?? 'ml');
  const [draft, setDraft] = useState(parsed ? String(parsed.value) : '');
  const emitted = useRef(value);

  useEffect(() => {
    // Re-sync only when the value was changed from outside (opening the form for another product).
    if (value === emitted.current) return;
    emitted.current = value;
    const p = parseSize(value);
    setDraft(p ? String(p.value) : '');
    if (p) setUnit(p.unit);
  }, [value]);

  const emit = (n: number | null, u: SizeUnit) => {
    const next = formatSize(n, u);
    emitted.current = next;
    onChange(next);
  };
  const current = draft === '' ? null : Number(draft);

  const step = (dir: 1 | -1) => {
    const n = stepSize(current, dir);
    setDraft(n == null ? '' : String(n));
    emit(n, unit);
  };

  const legacy = value !== '' && !parsed;

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5" role="group" aria-label="Size per bottle">
          <button type="button" className={roundButton} aria-label="Decrease size" disabled={current == null} onClick={() => step(-1)}>
            <Minus className="h-4 w-4" />
          </button>
          <input
            type="text"
            inputMode="decimal"
            aria-label={`Size in ${unit}`}
            placeholder="—"
            value={draft}
            onChange={(e) => {
              const text = e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').slice(0, 6);
              const n = text === '' || text === '.' ? null : Math.min(SIZE_MAX, Number(text));
              setDraft(n != null && Number(text) > SIZE_MAX ? String(SIZE_MAX) : text);
              emit(n, unit);
            }}
            className={`${fieldClass} w-16 flex-1 !px-1 text-center font-mono tabular-nums`}
          />
          <button type="button" className={roundButton} aria-label="Increase size" disabled={current != null && current >= SIZE_MAX} onClick={() => step(1)}>
            <Plus className="h-4 w-4" />
          </button>
        </div>
        <Segmented<SizeUnit>
          label="Size unit"
          className="w-[108px] shrink-0"
          value={unit}
          options={[
            { id: 'g', label: 'g' },
            { id: 'ml', label: 'ml' },
          ]}
          onChange={(u) => {
            setUnit(u);
            if (current != null) emit(current, u);
          }}
        />
      </div>
      {legacy && <p className="text-[11px] text-zinc-500">Saved as “{value}”. Set a number here to replace it.</p>}
    </div>
  );
};

const PILL_GAP = 6; // gap-x-1.5

/** Measures the rendered pills and returns the display order that packs them most tightly at the current width. */
function usePackedOrder(list: string[], withAdd: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const natural = Array.from({ length: list.length + (withAdd ? 1 : 0) }, (_, i) => i);
  const key = `${list.join('\n')}|${withAdd}`;
  const [packed, setPacked] = useState<{ key: string; order: number[] } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      // offsetWidth ignores the sheet's open animation (transforms), so measurements are stable.
      const widths = new Map(Array.from(el.querySelectorAll<HTMLElement>('[data-pill]'), (n) => [Number(n.dataset.pill), n.offsetWidth + 0.5]));
      if (!el.clientWidth || list.some((_, i) => !widths.has(i))) return;
      const order = packPills(list.map((_, i) => widths.get(i)!), el.clientWidth, PILL_GAP, withAdd ? widths.get(list.length) ?? 36 : undefined);
      setPacked((prev) => (prev?.key === key && prev.order.join() === order.join() ? prev : { key, order }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    void document.fonts?.ready.then(measure); // the web font arriving changes pill widths
    return () => observer.disconnect();
    // `key` stands for list and withAdd
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Until a changed list has been measured, fall back to list order.
  return { ref, order: packed?.key === key ? packed.order : natural };
}

/** Category pills with a trailing "+" that reveals an inline input. Persists through the caller's `onAdd`. */
export const CategoryPicker: React.FC<{
  categories: string[];
  value: string;
  onChange: (v: string) => void;
  onAdd: (name: string) => Promise<boolean>;
  /** Show this many at first, with a button for the rest. For long lists such as clothing. */
  limit?: number;
}> = ({ categories, value, onChange, onAdd, limit }) => {
  const [showAll, setShowAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const all = value && !categories.includes(value) ? [...categories, value] : categories;
  const folds = limit !== undefined && all.length > limit + 2;
  // Folded, the first few are shown plus whichever one is chosen.
  const list = folds && !showAll ? all.filter((c, i) => i < limit! || c === value) : all;
  const { ref, order } = usePackedOrder(list, !adding);

  const close = () => {
    setAdding(false);
    setDraft('');
    setError(null);
  };

  const confirm = async () => {
    if (saving) return;
    const problem = categoryError(categories, draft);
    if (problem) return setError(problem);
    setSaving(true);
    const name = normalizeCategory(draft);
    const ok = await onAdd(name);
    setSaving(false);
    if (!ok) return setError('Could not save that category. Try again.');
    onChange(name);
    close();
  };

  const pill = (index: number) => {
    const c = list[index];
    const on = c === value;
    return (
      <button
        key={c}
        data-pill={index}
        type="button"
        role="radio"
        aria-checked={on}
        onClick={() => onChange(c)}
        className={`hit-44 min-h-[36px] max-w-full rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors active:scale-95 ${
          on ? 'border-accent-500 bg-accent-500 text-zinc-950' : 'border-white/10 bg-black text-zinc-400 hover:text-white'
        }`}
      >
        {c}
      </button>
    );
  };

  const addPill = (
    <button
      key="__add"
      data-pill={list.length}
      type="button"
      aria-label="Add a new category"
      onClick={() => setAdding(true)}
      className="hit-44 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-dashed border-white/25 text-zinc-300 transition-colors hover:border-white/50 hover:text-white active:scale-95"
    >
      <Plus className="h-4 w-4" />
    </button>
  );

  return (
    <div className="space-y-2">
      {/* Pills keep their own width; rows are packed so short names fill gaps. The row gap keeps touch targets apart. */}
      <div ref={ref} className="flex flex-wrap gap-x-1.5 gap-y-2" role="radiogroup" aria-label="Category">
        {order.map((index, at) => {
          // The "+" wraps together with the pill before it, so it is never left alone on a row.
          if (order[at + 1] === list.length) return null;
          if (index !== list.length) return pill(index);
          if (at === 0) return addPill;
          return (
            <span key="__tail" className="flex max-w-full gap-x-1.5">
              {pill(order[at - 1])}
              {addPill}
            </span>
          );
        })}
      </div>
      {folds && (
        <button type="button" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)} className="min-h-[44px] text-xs font-semibold text-zinc-400 hover:text-white">
          {showAll ? 'Show fewer' : `Show all ${all.length} categories`}
        </button>
      )}
      <AnimatePresence initial={false}>
        {adding && (
          <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0, transition: tween.fast }} exit={{ opacity: 0, transition: tween.fast }} className="space-y-1">
            <div className="flex items-center gap-1.5">
              <input
                autoFocus
                type="text"
                maxLength={40}
                value={draft}
                aria-label="New category name"
                aria-invalid={error ? true : undefined}
                placeholder="New category"
                onChange={(e) => {
                  setDraft(e.target.value);
                  setError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void confirm();
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.nativeEvent.stopImmediatePropagation();
                    close();
                  }
                }}
                className={`${fieldClass} flex-1`}
              />
              <button type="button" className={roundButton} aria-label="Save category" disabled={saving || !draft.trim()} onClick={() => void confirm()}>
                <Check className="h-4 w-4" />
              </button>
              <button type="button" className={roundButton} aria-label="Cancel new category" onClick={close}>
                <X className="h-4 w-4" />
              </button>
            </div>
            {error && (
              <p role="alert" className="text-xs text-rose-400">
                {error}
              </p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export function newRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
}
