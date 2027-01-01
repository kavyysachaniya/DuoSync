export function formatYmd(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDays(dateStr: string, delta: number): string {
  const d = new Date(`${dateStr}T12:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  d.setDate(d.getDate() + delta);
  return formatYmd(d);
}

export function buildDateRange(startStr: string, endStr: string, maxDays = 450): string[] {
  if (startStr > endStr) return [endStr];
  const out: string[] = [];
  const cur = new Date(`${startStr}T12:00:00`);
  const end = new Date(`${endStr}T12:00:00`);
  let guard = 0;
  while (cur <= end && guard < maxDays) {
    out.push(formatYmd(cur));
    cur.setDate(cur.getDate() + 1);
    guard++;
  }
  return out;
}

/**
 * Computes continuous date sequences for the scrollable 5-date top strip
 * and the scrollable 7-day trend bar charts.
 */
export function buildHealthTimelineDates(
  todayDate: string,
  selectedDate: string,
  loggedDates: Iterable<string>
): { dateStrip: string[]; trendDates: string[] } {
  const minDefault = addDays(todayDate, -89);
  const floorCap = addDays(todayDate, -420);
  let earliest = minDefault;

  const consider = (dStr?: string) => {
    if (!dStr || !/^\d{4}-\d{2}-\d{2}$/.test(dStr)) return;
    if (dStr < earliest) earliest = dStr < floorCap ? floorCap : dStr;
  };

  for (const dStr of loggedDates) consider(dStr);
  consider(selectedDate);
  if (earliest < minDefault) {
    earliest = addDays(earliest, -3);
    if (earliest < floorCap) earliest = floorCap;
  }

  const defaultStripEnd = addDays(todayDate, 2);
  const stripEnd = selectedDate > defaultStripEnd ? selectedDate : defaultStripEnd;
  const trendEnd = selectedDate > todayDate ? selectedDate : todayDate;

  return {
    dateStrip: buildDateRange(earliest, stripEnd),
    trendDates: buildDateRange(earliest, trendEnd),
  };
}

export function formatCompactSteps(steps: number): string {
  if (!steps || steps <= 0) return '—';
  if (steps >= 1000) return `${(steps / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(steps);
}

export function formatCompactSleep(totalMinutes: number): string {
  if (!totalMinutes || totalMinutes <= 0) return '—';
  if (totalMinutes < 60) return `${Math.round(totalMinutes)}m`;
  const hrs = Math.floor(totalMinutes / 60);
  const mins = Math.round(totalMinutes % 60);
  return mins > 0 ? `${hrs}h${String(mins).padStart(2, '0')}` : `${hrs}h`;
}

/** Computes total sleep duration (0..1440m) between 24h HH:MM bedtime and wake-up time across midnight. */
export function computeSleepWindowMinutes(bedHhmm: string, wakeHhmm: string): number {
  const m1 = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(bedHhmm);
  const m2 = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(wakeHhmm);
  if (!m1 || !m2) return 0;
  const bed = Number(m1[1]) * 60 + Number(m1[2]);
  const wake = Number(m2[1]) * 60 + Number(m2[2]);
  if (bed === wake) return 0;
  let diff = wake - bed;
  if (diff < 0) diff += 1440;
  return Math.max(0, Math.min(1440, diff));
}
