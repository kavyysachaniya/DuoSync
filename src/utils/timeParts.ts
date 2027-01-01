// Converting between a stored time (HH:MM, 24-hour) and the three wheels of the time picker.

export type Period = 'AM' | 'PM';

export interface TimeParts {
  /** 1–12 */
  hour: number;
  minute: number;
  period: Period;
}

export function toParts(time: string): TimeParts {
  const [rawH, rawM] = (time || '').split(':');
  const parsedH = Number(rawH);
  const parsedM = Number(rawM);
  const h = Number.isInteger(parsedH) && parsedH >= 0 && parsedH <= 23 ? parsedH : 0;
  const m = Number.isInteger(parsedM) && parsedM >= 0 && parsedM <= 59 ? parsedM : 0;
  return { hour: h % 12 || 12, minute: m, period: h < 12 ? 'AM' : 'PM' };
}

export function fromParts({ hour, minute, period }: TimeParts): string {
  const h = (hour % 12) + (period === 'PM' ? 12 : 0);
  return `${String(h).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** Five-minute steps, plus the current minute if it falls between them, so no saved time is changed by looking at it. */
export function minuteChoices(current: number): number[] {
  const steps = Array.from({ length: 12 }, (_, i) => i * 5);
  return steps.includes(current) ? steps : [...steps, current].sort((a, b) => a - b);
}
