// Pure date math for "On This Day" memory throwbacks and the Unified Couple Monthly Calendar.
import type { DateMemoryDoc, UpcomingDateDoc } from '../../shared/dates';

export interface OnThisDayMatch {
  memory: DateMemoryDoc;
  badge: string;
  yearsAgo: number | null;
  monthsAgo: number | null;
}

export interface CalendarDayCell {
  ymd: string;
  day: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  anniversaryKind: 'yearly' | 'monthly' | null;
  memories: DateMemoryDoc[];
  upcoming: UpcomingDateDoc[];
}

function isValidYmd(ymd: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(ymd);
}

function daysInMonth(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function formatYmd(year: number, month1To12: number, day: number): string {
  return `${year}-${String(month1To12).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function getOnThisDayMemories(
  memories: readonly DateMemoryDoc[],
  todayDate: string
): OnThisDayMatch[] {
  if (!isValidYmd(todayDate) || memories.length === 0) return [];
  const [ty, tm, td] = todayDate.split('-').map(Number);

  const matches: OnThisDayMatch[] = [];

  for (const memory of memories) {
    if (!isValidYmd(memory.memoryDate) || memory.memoryDate >= todayDate) continue;
    const [my, mm, md] = memory.memoryDate.split('-').map(Number);

    // 1. Yearly match (including Feb 29 memories celebrated on Feb 28 in non-leap years)
    const isFeb29Match = mm === 2 && md === 29 && tm === 2 && !isLeapYear(ty) && td === 28;
    if ((mm === tm && md === td) || isFeb29Match) {
      const yearsAgo = ty - my;
      if (yearsAgo >= 1) {
        matches.push({
          memory,
          badge: yearsAgo === 1 ? '1 Year Ago' : `${yearsAgo} Years Ago`,
          yearsAgo,
          monthsAgo: null,
        });
        continue;
      }
    }

    // 2. Intra-year monthly milestones (1, 3, 6 months ago)
    const totalMonthDiff = (ty - my) * 12 + (tm - mm);
    if (totalMonthDiff === 1 || totalMonthDiff === 3 || totalMonthDiff === 6) {
      const clampedExpectedDay = Math.min(md, daysInMonth(ty, tm));
      if (td === clampedExpectedDay) {
        matches.push({
          memory,
          badge: totalMonthDiff === 1 ? '1 Month Ago' : `${totalMonthDiff} Months Ago`,
          yearsAgo: null,
          monthsAgo: totalMonthDiff,
        });
      }
    }
  }

  // Prioritize yearly matches first (newest year milestone to oldest), then month milestones
  matches.sort((a, b) => {
    if (a.yearsAgo != null && b.yearsAgo == null) return -1;
    if (a.yearsAgo == null && b.yearsAgo != null) return 1;
    if (a.yearsAgo != null && b.yearsAgo != null) {
      return a.yearsAgo - b.yearsAgo || b.memory.memoryDate.localeCompare(a.memory.memoryDate);
    }
    return (b.monthsAgo ?? 0) - (a.monthsAgo ?? 0) || b.memory.memoryDate.localeCompare(a.memory.memoryDate);
  });

  return matches;
}

export function getMonthCalendarCells(opts: {
  year: number;
  month: number; // 1..12
  todayDate: string;
  anniversaryDate: string | null;
  memories: readonly DateMemoryDoc[];
  upcoming: readonly UpcomingDateDoc[];
}): CalendarDayCell[] {
  const { year, month, todayDate, anniversaryDate, memories, upcoming } = opts;

  const memByDate = new Map<string, DateMemoryDoc[]>();
  for (const m of memories) {
    if (!isValidYmd(m.memoryDate)) continue;
    const list = memByDate.get(m.memoryDate);
    if (list) list.push(m);
    else memByDate.set(m.memoryDate, [m]);
  }

  const upByDate = new Map<string, UpcomingDateDoc[]>();
  for (const u of upcoming) {
    if (u.status === 'completed' || !isValidYmd(u.plannedDate)) continue;
    const list = upByDate.get(u.plannedDate);
    if (list) list.push(u);
    else upByDate.set(u.plannedDate, [u]);
  }

  const validAnniv = anniversaryDate && isValidYmd(anniversaryDate) ? anniversaryDate : null;
  const [, annivMonth, annivDay] = validAnniv ? validAnniv.split('-').map(Number) : [0, 0, 0];

  const firstDayDt = new Date(Date.UTC(year, month - 1, 1));
  // Monday-first grid: Mon=0 .. Sun=6
  const startOffset = (firstDayDt.getUTCDay() + 6) % 7;
  const curDays = daysInMonth(year, month);
  const totalSlots = Math.ceil((startOffset + curDays) / 7) * 7;

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < totalSlots; i++) {
    const dayNum = i - startOffset + 1;
    const dt = new Date(Date.UTC(year, month - 1, dayNum));
    const cy = dt.getUTCFullYear();
    const cm = dt.getUTCMonth() + 1;
    const cd = dt.getUTCDate();
    const ymd = formatYmd(cy, cm, cd);
    const inCurrentMonth = cm === month && cy === year;

    let anniversaryKind: 'yearly' | 'monthly' | null = null;
    if (validAnniv && ymd >= validAnniv) {
      const clampedDay = Math.min(annivDay, daysInMonth(cy, cm));
      if (cd === clampedDay) {
        anniversaryKind = cm === annivMonth && ymd > validAnniv ? 'yearly' : ymd === validAnniv ? 'yearly' : 'monthly';
      }
    }

    cells.push({
      ymd,
      day: cd,
      inCurrentMonth,
      isToday: ymd === todayDate,
      anniversaryKind,
      memories: memByDate.get(ymd) ?? [],
      upcoming: upByDate.get(ymd) ?? [],
    });
  }

  return cells;
}
