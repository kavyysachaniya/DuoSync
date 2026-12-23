import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { motion, useReducedMotion } from 'motion/react';
import './FoldSend.css';

const ease = [0.22, 1, 0.36, 1] as const;

const folds = [
  [
    'M4 12 Q2 11 4 10.4 L26 3.8 Q29 3 28 6 L21 28 Q20.4 30 19.3 28 L14 18 Q13.8 17.5 13.2 17.2 Z',
    'M4 11 Q2 10 4 10 L28 9 Q30 9 28 11 L9 23 Q7 24 8 22 L12 16 Q12.5 15 11 14.5 Z',
    'M4 9 Q2 7 5 7.4 L29 11 Q31 11.4 29 13 L9 27 Q7 28 8 26 L11 16 Q11.2 15.4 10.5 15 Z',
  ],
  ['M14 18 L27.5 4.5', 'M12 15 L28 10', 'M11 15.5 L29 12'],
  ['M14 18 L14 18 L14 18', 'M12 15 L9 22 L15 18', 'M11 15.5 L16 22 L17 14.5'],
] as const;

export interface FoldSendHandle {
  trigger: () => void;
}

export interface FoldSendProps {
  onSend?: () => void | Promise<unknown>;
  onSuccess?: () => void;
  onError?: (reason: unknown) => void;
  label?: string;
  pendingLabel?: string;
  successLabel?: string;
  retryLabel?: string;
  /** Visual preset matching DuoSync surfaces without overriding user theme colors. */
  tone?: 'primary' | 'matte';
  background?: string;
  color?: string;
  successColor?: string;
  errorColor?: string;
  width?: number | string;
  block?: boolean;
  size?: 'sm' | 'md';
  height?: number;
  radius?: number;
  foldDuration?: number;
  flightDuration?: number;
  resetDelay?: number;
  disabled?: boolean;
  iconOnly?: boolean;
  type?: 'button' | 'submit';
  ariaLabel?: string;
  className?: string;
}

type Stage = 'ready' | 'fold' | 'wait' | 'fly' | 'done' | 'error';

export const FoldSend = forwardRef<FoldSendHandle, FoldSendProps>(function FoldSend(
  {
    onSend,
    onSuccess,
    onError,
    label = 'Send',
    pendingLabel = 'Sending',
    successLabel = 'Sent',
    retryLabel = 'Try again',
    tone = 'primary',
    background,
    color,
    successColor,
    errorColor,
    width,
    block = false,
    size = 'md',
    height,
    radius,
    foldDuration = 360,
    flightDuration = 460,
    resetDelay = 1400,
    disabled = false,
    iconOnly = false,
    type = 'button',
    ariaLabel,
    className = '',
  },
  ref
) {
  const reduce = useReducedMotion();
  const [stage, setStage] = useState<Stage>('ready');
  const [measuredWidth, setMeasuredWidth] = useState<number>(typeof width === 'number' ? width : 166);

  const btnRef = useRef<HTMLButtonElement | null>(null);
  const lock = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const version = useRef(0);
  const onSendRef = useRef(onSend);
  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);
  onSendRef.current = onSend;
  onSuccessRef.current = onSuccess;
  onErrorRef.current = onError;

  useEffect(
    () => () => {
      version.current++;
      if (timer.current !== undefined) window.clearTimeout(timer.current);
    },
    []
  );

  const resolvedHeight = height ?? (iconOnly ? 44 : size === 'sm' ? 38 : 44);
  const resolvedRadius = radius ?? (iconOnly ? resolvedHeight / 2 : size === 'sm' ? 12 : 14);
  const resolvedBg = background ?? (tone === 'matte' ? '#242426' : '#ffffff');
  const resolvedColor = color ?? (tone === 'matte' ? '#fafafa' : '#09090b');
  const resolvedSuccessColor = successColor ?? (tone === 'matte' ? '#8cd8b6' : '#059669');
  const resolvedErrorColor = errorColor ?? (tone === 'matte' ? '#f29b91' : '#e11d48');

  useLayoutEffect(() => {
    const el = btnRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setMeasuredWidth(w);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [block, width, iconOnly, label]);

  const safeLabel = label?.trim() || 'Send';
  const safeSuccess = successLabel?.trim() || 'Sent';
  const safeRetry = retryLabel?.trim() || 'Try again';

  const pending = stage === 'fold' || stage === 'wait' || stage === 'fly';
  const done = stage === 'done';
  const failed = stage === 'error';
  const flying = stage === 'fly';
  const visuallyDisabled = disabled && !pending && !done;
  const text = done ? safeSuccess : failed ? safeRetry : pending ? pendingLabel : safeLabel;
  const fold = reduce ? 0 : Math.max(0, foldDuration);
  const flight = reduce ? 0 : Math.max(0, flightDuration);

  const send = useCallback(() => {
    if (visuallyDisabled || lock.current) return;
    lock.current = true;
    const token = ++version.current;
    const active = () => token === version.current;
    const later = (ms: number, fn: () => void) => {
      timer.current = window.setTimeout(() => {
        if (active()) fn();
      }, ms);
    };
    const finish = () => {
      setStage('done');
      later(Math.max(0, resetDelay), () => {
        setStage('ready');
        lock.current = false;
      });
      onSuccessRef.current?.();
    };
    let folded = false;
    let result: 'pending' | 'sent' | 'failed' = 'pending';
    let error: unknown;

    const settle = () => {
      if (!active() || !folded) return;
      if (result === 'pending') {
        setStage('wait');
        return;
      }
      if (result === 'failed') {
        lock.current = false;
        setStage('error');
        onErrorRef.current?.(error);
        return;
      }
      if (!flight) {
        finish();
        return;
      }
      setStage('fly');
      later(flight, finish);
    };

    setStage('fold');
    later(fold, () => {
      folded = true;
      settle();
    });

    Promise.resolve()
      .then(() => {
        if (active()) return onSendRef.current?.();
      })
      .then(
        () => {
          result = 'sent';
          settle();
        },
        (reason) => {
          error = reason;
          result = 'failed';
          settle();
        }
      );
  }, [visuallyDisabled, flight, fold, resetDelay]);

  useImperativeHandle(ref, () => ({ trigger: send }), [send]);

  const numericWidth =
    typeof width === 'number'
      ? width
      : iconOnly
        ? resolvedHeight
        : Math.max(resolvedHeight + 24, measuredWidth);
  const glyph = iconOnly ? Math.round(resolvedHeight * 0.42) : Math.round(resolvedHeight * 0.46);
  const weight = reduce ? 0 : Math.min(fold / 1000, 0.32);
  const collapseDelay = pending ? weight * 0.22 : 0;
  const waiting = stage === 'wait' && !reduce;
  const travel = iconOnly ? resolvedHeight * 1.45 : Math.min(numericWidth * 0.65, resolvedHeight * 2.35);

  const surfaceAnimateWidth = iconOnly
    ? resolvedHeight
    : pending
      ? resolvedHeight + 12
      : done
        ? Math.min(numericWidth, resolvedHeight + 37 + safeSuccess.length * resolvedHeight * 0.145)
        : numericWidth;

  return (
    <motion.button
      ref={btnRef}
      type={type}
      className={`fold-send${iconOnly ? ' fold-send--icon-only' : ''}${block ? ' w-full' : ''}${className ? ` ${className}` : ''}`}
      data-state={stage}
      disabled={visuallyDisabled}
      aria-label={ariaLabel || (failed ? `Send failed. ${safeRetry}` : text)}
      aria-disabled={visuallyDisabled || pending || done}
      aria-busy={pending}
      onClick={(e) => {
        if (type === 'submit') e.preventDefault();
        send();
      }}
      style={{
        color: resolvedColor,
        width: iconOnly ? resolvedHeight : block ? '100%' : width,
        height: resolvedHeight,
        borderRadius: Math.min(resolvedHeight / 2, resolvedRadius),
        fontSize: iconOnly ? 12 : size === 'sm' ? 12 : 14,
        cursor: visuallyDisabled ? 'not-allowed' : pending ? 'progress' : done ? 'default' : 'pointer',
        opacity: visuallyDisabled ? 0.42 : 1,
      }}
      initial={false}
      whileTap={disabled || pending || done || reduce ? undefined : { scale: 0.965 }}
      transition={{ scale: { type: 'spring', stiffness: 520, damping: 27 } }}
    >
      <motion.span
        aria-hidden="true"
        className="fold-send__surface"
        style={{ background: resolvedBg }}
        initial={false}
        animate={{
          width: surfaceAnimateWidth,
          borderRadius: pending
            ? Math.min(resolvedHeight / 2, resolvedRadius + 4)
            : Math.min(resolvedHeight / 2, resolvedRadius),
        }}
        transition={{ duration: weight, ease, delay: collapseDelay }}
      />
      <span className="fold-send__row" aria-hidden="true">
        <span className="fold-send__tile" style={{ width: glyph, height: glyph }}>
          {failed || done ? (
            <motion.svg
              key="status"
              className="fold-send__paper"
              viewBox="0 0 32 32"
              fill="none"
              stroke={failed ? resolvedErrorColor : resolvedSuccessColor}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2.8"
              initial={reduce ? false : { scale: 0.65, rotate: failed ? -120 : -10, opacity: 0 }}
              animate={{ scale: 1, rotate: 0, opacity: 1 }}
              transition={{ duration: weight, ease }}
            >
              {failed ? (
                <path d="M5 11 A12 12 0 1 1 5 21 M5 4 V12 H13" />
              ) : (
                <motion.path
                  d="M5.5 16 L12.5 23 L26.5 9"
                  initial={reduce ? false : { pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: weight, ease }}
                />
              )}
            </motion.svg>
          ) : (
            <>
              {flying && !reduce && (
                <svg
                  aria-hidden="true"
                  className="fold-send__trail"
                  viewBox="0 0 32 32"
                  fill="none"
                  stroke="currentColor"
                  strokeLinecap="round"
                >
                  {[0, 1].map((i) => (
                    <motion.path
                      key={i}
                      d={i ? 'M2 23 Q45 22 103 -42' : 'M-6 17 Q55 14 148 -114'}
                      initial={{ pathLength: 0, pathOffset: 0, opacity: 0 }}
                      animate={{
                        pathLength: [0, 0.16, 0.28, 0],
                        pathOffset: [0, 0, 0.24, 0.98],
                        opacity: [0, 0.5, 0.36, 0],
                      }}
                      transition={{ duration: flight / 1000, times: [0, 0.4, 0.7, 1], ease: 'easeIn' }}
                      strokeWidth={i ? 1.5 : 2}
                    />
                  ))}
                </svg>
              )}
              <motion.span
                key="plane"
                className="fold-send__plane"
                initial={reduce ? false : { scale: 0.86, opacity: 0 }}
                animate={
                  flying && !reduce
                    ? {
                        x: [0, -6, travel * 0.15, travel * 0.57, travel],
                        y: [0, 2, -resolvedHeight * 0.1, -resolvedHeight * 0.76, -resolvedHeight * 2.2],
                        rotate: [0, 6, -6, -23, -43],
                        rotateX: [0, 23, 4, -24, -55],
                        scale: [1, 0.94, 1.1, 0.94, 0.55],
                        opacity: [1, 1, 1, 0.92, 0],
                      }
                    : waiting
                      ? { y: [0, -2, 0], rotate: [0, -4, 0] }
                      : { scale: 1, opacity: 1, x: 0, y: 0, rotate: 0, rotateX: 0 }
                }
                transition={
                  flying
                    ? { duration: flight / 1000, times: [0, 0.18, 0.46, 0.74, 1], ease: 'easeIn' }
                    : waiting
                      ? { duration: 1.15, ease: 'easeInOut', repeat: Infinity }
                      : { duration: reduce ? 0 : 0.18 }
                }
              >
                <motion.svg
                  className="fold-send__paper"
                  viewBox="0 0 32 32"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.15"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={false}
                  animate={
                    stage === 'fold' && !reduce
                      ? { scale: [1, 0.86, 1], rotate: [0, -16, 0], rotateX: [0, 58, -10, 0], rotateY: [0, 20, 0] }
                      : { scale: 1, rotate: 0, rotateX: 0, rotateY: 0 }
                  }
                  transition={{ duration: fold / 1000, ease: 'easeInOut' }}
                >
                  {folds.map(([start, mid, end], i) => (
                    <motion.path
                      key={i}
                      initial={false}
                      fill="currentColor"
                      fillOpacity={i === 2 ? 0.29 : 0}
                      strokeWidth={i === 2 ? 1.45 : 2.15}
                      animate={{
                        d: stage === 'fold' && !reduce ? [start, mid, end] : pending ? end : start,
                        opacity: i === 2 ? (pending ? 0.85 : 0) : 1,
                      }}
                      transition={{ duration: stage === 'fold' ? fold / 1000 : 0, ease: 'easeInOut' }}
                    />
                  ))}
                </motion.svg>
              </motion.span>
            </>
          )}
        </span>
        {!iconOnly && (
          <motion.span
            className="fold-send__label"
            initial={false}
            animate={{
              width: pending ? 0 : 'auto',
              opacity: pending ? 0 : 1,
              x: pending ? -6 : 0,
              filter: pending && !reduce ? 'blur(3px)' : 'blur(0px)',
            }}
            transition={{
              duration: weight,
              ease,
              width: { duration: weight, ease, delay: collapseDelay },
              opacity: { duration: weight * (pending ? 0.22 : 0.58), delay: pending ? 0 : weight * 0.35 },
            }}
          >
            <motion.span
              className="fold-send__text"
              style={{
                width: 'max-content',
                maxWidth: Math.max(40, numericWidth - glyph - 24),
              }}
              key={done || failed ? text : safeLabel}
              initial={reduce || pending ? false : { opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: weight * 0.8, ease }}
            >
              {text}
            </motion.span>
          </motion.span>
        )}
      </span>
      <span className="fold-send__sr" role="status">
        {pending ? pendingLabel : done ? safeSuccess : failed ? 'Send failed' : ''}
      </span>
    </motion.button>
  );
});
