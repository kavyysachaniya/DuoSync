import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { animate, motion, motionValue, MotionValue, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { Check } from 'lucide-react';
import './CodeSlots.css';

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const CHECK_RISE = 6;
const SINK_FADE = 0.6;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export interface CodeSlotsProps {
  id?: string;
  length?: number;
  alphanumeric?: boolean;
  groupSeparatorAfter?: number;
  value?: string;
  defaultValue?: string;
  onChange?: (code: string) => void;
  onComplete?: (code: string) => void;
  status?: 'idle' | 'error' | 'success';
  mask?: boolean;
  caret?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  accentColor?: string;
  inkColor?: string;
  slotColor?: string;
  digitColor?: string;
  dangerColor?: string;
  slotHeight?: number;
  fontSize?: number;
  gap?: number;
  radius?: number;
  bounce?: number;
  settle?: number;
  rise?: number;
  cascade?: number;
  ariaLabel?: string;
  className?: string;
}

export const CodeSlots: React.FC<CodeSlotsProps> = ({
  id: explicitId,
  length = 6,
  alphanumeric = false,
  groupSeparatorAfter,
  value,
  defaultValue = '',
  onChange,
  onComplete,
  status = 'idle',
  mask = false,
  caret = true,
  disabled = false,
  autoFocus = false,
  accentColor = 'var(--color-accent-400, #f7b3ce)',
  inkColor = '#f4f4f5',
  slotColor = '#0A0A0F',
  digitColor = '#fafafa',
  dangerColor = '#fb7185',
  slotHeight = 42,
  fontSize = 15,
  gap = 4,
  radius = 10,
  bounce = 0.2,
  settle = 0.3,
  rise = 8,
  cascade = 20,
  ariaLabel = 'One-time code',
  className = '',
}) => {
  const uid = useId();
  const inputId = explicitId ?? uid;
  const reduce = useReducedMotion();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);

  const cleanInput = useCallback(
    (raw: unknown) => {
      const s = String(raw ?? '');
      return alphanumeric ? s.replace(/[^A-Za-z0-9]/g, '').toUpperCase() : s.replace(/\D/g, '');
    },
    [alphanumeric]
  );

  const toSlots = useCallback(
    (raw: unknown, n: number) => {
      const d = cleanInput(raw).slice(0, n);
      return Array.from({ length: n }, (_, i) => d[i] ?? '');
    },
    [cleanInput]
  );

  const firstEmptyOf = (arr: string[]) => {
    const i = arr.indexOf('');
    return i === -1 ? arr.length - 1 : i;
  };
  const isFull = (arr: string[]) => arr.every(Boolean);

  const [slots, setSlots] = useState<string[]>(() => toSlots(value ?? defaultValue, length));
  const [active, setActive] = useState(() => firstEmptyOf(slots));
  const [focused, setFocused] = useState(false);
  const [veiled, setVeiled] = useState(status === 'success');
  const activeMv = useMotionValue(active);
  const openMv = useMotionValue(status === 'success' ? 1 : 0);
  const checkMv = useMotionValue(status === 'success' ? 1 : 0);
  const glide = useRef(new Set<number>());
  const target = useRef<number[]>([]);
  const draining = useRef(false);
  const statusRef = useRef(status);
  const emitted = useRef(cleanInput(value ?? defaultValue).slice(0, length));
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const live = useRef({ settle, bounce, cascade, reduce });
  live.current = { settle, bounce, cascade, reduce };

  const mvs = useMemo(() => Array.from({ length }, (_, i) => motionValue(slotsRef.current[i] ? 1 : 0)), [length]);
  const shake = useMotionValue(0);

  const drive = useCallback(
    (i: number, to: number, delayMs = 0) => {
      const mv = mvs[i];
      if (!mv) return;
      target.current[i] = to;
      const L = live.current;
      if (L.reduce) {
        mv.jump(to);
        return;
      }
      animate(mv, to, { type: 'spring', duration: L.settle, bounce: L.bounce, delay: delayMs / 1000 });
    },
    [mvs]
  );

  const land = useCallback(
    (i: number, delayMs = 0) => {
      if (mvs[i].get() > 0) mvs[i].jump(0);
      drive(i, 1, delayMs);
    },
    [mvs, drive]
  );

  const moveActive = useCallback(
    (next: number, crossed: number[]) => {
      crossed.forEach((j) => glide.current.add(j));
      activeMv.jump(next);
      setActive(next);
    },
    [activeMv]
  );

  const jumpActive = useCallback(
    (next: number) => {
      glide.current.clear();
      activeMv.jump(next);
      setActive(next);
    },
    [activeMv]
  );

  const caretX = useTransform(() => {
    const a = activeMv.get();
    let x = a;
    for (let j = 0; j < mvs.length; j++) {
      const h = clamp01(mvs[j].get());
      if (!glide.current.has(j)) continue;
      const to = target.current[j];
      if (to === undefined || h === clamp01(to)) {
        glide.current.delete(j);
        continue;
      }
      x += j < a ? h - 1 : h;
    }
    return Math.min(Math.max(x, 0), mvs.length - 1);
  });

  const caretLeft = useTransform(
    caretX,
    (x) => `calc((100% + var(--cs-gap)) * ${(x + 0.5) / length} - var(--cs-gap) / 2 - 0.75px)`
  );
  const cellsOpacity = useTransform(openMv, [0, 0.52, 1], [1, 1, 0]);
  const cellGap = useTransform(openMv, (t) => `calc(var(--cs-gap) * ${1 - clamp01(t)})`);
  const checkTransform = useTransform(
    checkMv,
    (c) => `translateY(${(1 - c) * CHECK_RISE}px) scale(${0.85 + 0.15 * Math.max(c, 0)})`
  );
  const checkOpacity = useTransform(checkMv, clamp01);

  const commit = useCallback(
    (next: string[]) => {
      const prev = slotsRef.current;
      slotsRef.current = next;
      setSlots(next);
      const code = next.join('');
      emitted.current = code;
      onChange?.(code);
      if (!isFull(prev) && isFull(next)) onComplete?.(code);
    },
    [onChange, onComplete]
  );

  const insert = (raw: unknown, from = active) => {
    if (isFull(slotsRef.current)) return;
    const chars = cleanInput(raw);
    if (!chars) return;
    const next = [...slotsRef.current];
    const crossed: number[] = [];
    const step = reduce ? 0 : cascade;
    let i = from;
    for (const ch of chars) {
      if (i >= length) break;
      next[i] = ch;
      land(i, (i - from) * step);
      crossed.push(i);
      i += 1;
    }
    if (!crossed.length) return;
    commit(next);
    moveActive(Math.min(i, length - 1), crossed);
  };

  const clearSlot = (i: number, stepBack = false) => {
    if (!slotsRef.current[i]) {
      if (stepBack) jumpActive(i);
      return;
    }
    const next = [...slotsRef.current];
    next[i] = '';
    drive(i, 0);
    commit(next);
    if (stepBack) moveActive(i, [i]);
  };

  const busy = disabled || status === 'success';
  const backspace = () => {
    if (slots[active]) clearSlot(active);
    else if (active > 0) clearSlot(active - 1, true);
  };

  const charRegex = alphanumeric ? /^[A-Za-z0-9]$/ : /^[0-9]$/;

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (busy || draining.current || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (charRegex.test(k)) {
      e.preventDefault();
      insert(k);
    } else if (k === 'Backspace') {
      e.preventDefault();
      backspace();
    } else if (k === 'Delete') {
      e.preventDefault();
      clearSlot(active);
    } else if (k === 'ArrowLeft') {
      e.preventDefault();
      jumpActive(Math.max(active - 1, 0));
    } else if (k === 'ArrowRight') {
      e.preventDefault();
      jumpActive(Math.min(active + 1, length - 1));
    } else if (k === 'Home') {
      e.preventDefault();
      jumpActive(0);
    } else if (k === 'End') {
      e.preventDefault();
      jumpActive(length - 1);
    }
  };

  const onPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    if (busy || draining.current) return;
    e.preventDefault();
    const chars = cleanInput(e.clipboardData.getData('text'));
    insert(chars, chars.length >= length ? 0 : active);
  };

  const onInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (busy || draining.current) return;
    const input = e.nativeEvent as InputEvent;
    if (input.inputType === 'deleteContentBackward') return backspace();
    if (input.inputType === 'deleteContentForward') return clearSlot(active);
    const prevLen = slotsRef.current.filter(Boolean).length;
    const nextVal = cleanInput(e.target.value);
    if (!input.data && nextVal.length < prevLen) return backspace();
    const chars = cleanInput(input.data ?? e.target.value);
    insert(chars, chars.length >= length ? 0 : active);
  };

  const onRowMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    const row = rowRef.current;
    if (row && !draining.current && status !== 'success') {
      const rect = row.getBoundingClientRect();
      const zoom = rect.width / (row.offsetWidth || rect.width) || 1;
      const slotPitch = (row.offsetWidth + gap) / length;
      const i = Math.floor(((e.clientX - rect.left) / zoom + gap / 2) / slotPitch);
      jumpActive(Math.max(0, Math.min(i, firstEmptyOf(slotsRef.current))));
    }
    inputRef.current?.focus();
  };

  useLayoutEffect(() => {
    glide.current.clear();
    target.current = [];
    const next = Array.from({ length }, (_, i) => slotsRef.current[i] ?? '');
    slotsRef.current = next;
    setSlots(next);
    jumpActive(firstEmptyOf(next));
    const code = next.join('');
    if (code !== emitted.current) {
      emitted.current = code;
      onChange?.(code);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [length]);

  useLayoutEffect(() => {
    if (value === undefined) return;
    const clean = cleanInput(value).slice(0, length);
    if (clean === emitted.current) return;
    emitted.current = clean;
    const prev = slotsRef.current;
    const next = toSlots(clean, length);
    const hidden = statusRef.current === 'success';
    const landing: number[] = [];
    const leaving: number[] = [];
    next.forEach((ch, i) => {
      if (ch === prev[i]) return;
      (ch ? landing : leaving).push(i);
    });
    const step = live.current.reduce || hidden ? 0 : live.current.cascade;
    landing.forEach((i, k) => land(i, k * step));
    leaving.reverse().forEach((i, k) => {
      if (hidden) {
        target.current[i] = 0;
        mvs[i].jump(0);
      } else drive(i, 0, k * step);
    });
    slotsRef.current = next;
    setSlots(next);
    moveActive(firstEmptyOf(next), [...landing, ...leaving]);
    if (!isFull(prev) && isFull(next)) onComplete?.(clean);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, length]);

  useLayoutEffect(() => {
    const success = status === 'success';
    statusRef.current = status;
    const goal = success ? 1 : 0;
    if (reduce || (openMv.get() === goal && checkMv.get() === goal)) {
      openMv.jump(goal);
      checkMv.jump(goal);
      setVeiled(success);
      return;
    }
    setVeiled(true);
    const check = animate(
      checkMv,
      goal,
      success
        ? { type: 'spring', duration: 0.36, bounce: live.current.bounce, delay: 0.22 }
        : { duration: 0.12, ease: EASE_OUT }
    );
    const merge = animate(openMv, goal, {
      duration: success ? 0.34 : 0.22,
      ease: success ? [0.4, 0, 0.2, 1] : EASE_OUT,
      delay: success ? 0 : 0.04,
      onComplete: () => setVeiled(success),
    });
    return () => {
      merge.stop();
      check.stop();
    };
  }, [status, reduce, openMv, checkMv]);

  useLayoutEffect(() => {
    if (status !== 'error') return;
    const filled = slotsRef.current
      .map((c, i) => (c ? i : -1))
      .filter((i) => i >= 0)
      .reverse();
    if (!filled.length) return;
    draining.current = true;
    const { reduce: red, cascade: cas, settle: set } = live.current;
    const hold = red ? 300 : 180;
    if (!red) {
      animate(shake, [0, -4, 3, -2, 1, 0], { duration: 0.28, ease: 'easeInOut' });
      filled.forEach((i, k) => drive(i, 0, hold + k * cas));
    }
    jumpActive(0);
    const timer = window.setTimeout(
      () => {
        draining.current = false;
        filled.forEach((i) => mvs[i].jump(0));
        commit(Array.from({ length }, () => ''));
      },
      hold + (red ? 0 : (filled.length - 1) * cas + set * 1000)
    );
    return () => {
      window.clearTimeout(timer);
      shake.jump(0);
      if (!draining.current) return;
      draining.current = false;
      mvs.forEach((mv, i) => mv.jump(slotsRef.current[i] ? 1 : 0));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, length]);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const view = slots.length === length ? slots : Array.from({ length }, (_, i) => slots[i] ?? '');
  const editing = focused && !busy && !veiled && (status === 'idle' || status === 'error');
  const showCaret = caret && editing && !view[active] && !groupSeparatorAfter;

  return (
    <motion.div
      className={`code-slots${className ? ` ${className}` : ''}`}
      data-focused={editing ? '' : undefined}
      data-disabled={disabled ? '' : undefined}
      style={
        {
          x: shake,
          '--cs-accent': accentColor,
          '--cs-ink': inkColor,
          '--cs-slot': slotColor,
          '--cs-digit': digitColor,
          '--cs-danger': dangerColor,
          '--cs-height': `${slotHeight}px`,
          '--cs-gap': `${gap}px`,
          '--cs-radius': `${radius}px`,
          '--cs-font': `${fontSize}px`,
        } as unknown as React.CSSProperties
      }
    >
      <div
        ref={rowRef}
        className="code-slots__row"
        data-status={status}
        data-disabled={disabled ? '' : undefined}
        onMouseDown={onRowMouseDown}
      >
        <input
          id={inputId}
          ref={inputRef}
          className="code-slots__input"
          type={mask ? 'password' : 'text'}
          inputMode={alphanumeric ? 'text' : 'numeric'}
          autoCapitalize={alphanumeric ? 'characters' : undefined}
          autoComplete={alphanumeric ? 'off' : 'one-time-code'}
          pattern={alphanumeric ? '[A-Za-z0-9]*' : '[0-9]*'}
          value={view.join('')}
          aria-label={ariaLabel}
          aria-invalid={status === 'error'}
          aria-describedby={`${uid}-count`}
          disabled={disabled}
          readOnly={status === 'success'}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onChange={onInput}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
        <motion.div className="code-slots__cells" style={{ opacity: cellsOpacity, gap: cellGap }}>
          {view.map((ch, i) => (
            <React.Fragment key={i}>
              {groupSeparatorAfter && i === groupSeparatorAfter && (
                <span aria-hidden="true" className="code-slots__sep">
                  -
                </span>
              )}
              <Slot
                mv={mvs[i]}
                merge={openMv}
                delay={(0.28 * i) / Math.max(length - 1, 1)}
                char={mask && ch ? '•' : ch}
                active={editing && i === active}
                rise={rise}
                sink={Math.round(slotHeight * 0.36)}
              />
            </React.Fragment>
          ))}
        </motion.div>
        <motion.span className="code-slots__wash" aria-hidden="true" style={{ opacity: openMv }}>
          <motion.span className="code-slots__check" style={{ transform: checkTransform, opacity: checkOpacity }}>
            <Check size={Math.round(slotHeight * 0.55)} strokeWidth={2.5} />
          </motion.span>
        </motion.span>
        <motion.span
          className="code-slots__caret"
          aria-hidden="true"
          data-show={showCaret ? '' : undefined}
          style={{ left: caretLeft }}
        >
          <span key={active} className="code-slots__caret-line" />
        </motion.span>
      </div>
      <span id={`${uid}-count`} className="code-slots__sr" aria-live="polite">
        {status === 'success'
          ? 'Code accepted'
          : status === 'error'
            ? 'Code rejected. Try again.'
            : `${view.filter(Boolean).length} of ${length} characters entered`}
      </span>
    </motion.div>
  );
};

interface SlotProps {
  mv: MotionValue<number>;
  merge: MotionValue<number>;
  delay: number;
  char: string;
  active: boolean;
  rise: number;
  sink: number;
}

const Slot: React.FC<SlotProps> = ({ mv, merge, delay, char, active, rise, sink }) => {
  const [shown, setShown] = useState(char);
  if (char && char !== shown) setShown(char);
  const drop = useTransform(() => clamp01((merge.get() - delay) / (1 - delay)));
  const lift = useTransform(() => `translateY(${(1 - mv.get()) * rise + drop.get() * sink}px)`);
  const ink = useTransform(() => clamp01(mv.get()) * (1 - clamp01(drop.get() / SINK_FADE)));
  return (
    <span
      className="code-slots__slot"
      data-active={active ? '' : undefined}
      data-filled={char && !active ? '' : undefined}
      aria-hidden="true"
    >
      {!active && !char && <span className="code-slots__dash" />}
      {shown ? (
        <motion.span className="code-slots__digit" style={{ transform: lift, opacity: ink }}>
          {shown}
        </motion.span>
      ) : null}
    </span>
  );
};
