/**
 * Date rules behind the editor's calendar (DateField): ISO dates (YYYY-MM-DD) in local time,
 * month grids that start on Monday, and moving around by day, week and month. No time zones:
 * a document date is a calendar day.
 */

export interface CalendarDay {
  readonly iso: string;
  readonly day: number;
  /** False for the days of the previous/next month that fill the first and last weeks. */
  readonly inMonth: boolean;
}

export const WEEKDAY_SHORT = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] as const;
export const WEEKDAY_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const pad = (n: number) => String(n).padStart(2, "0");

/** A local calendar date as YYYY-MM-DD. */
export function toIso(year: number, monthIndex: number, day: number): string {
  const d = new Date(year, monthIndex, day);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Today's date (local) as YYYY-MM-DD. */
export function todayIso(now: Date = new Date()): string {
  return toIso(now.getFullYear(), now.getMonth(), now.getDate());
}

/** { year, monthIndex, day } for a valid YYYY-MM-DD, or null (empty or not a real date). */
export function parseIso(iso: string | undefined | null): { year: number; monthIndex: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!m) return null;
  const year = Number(m[1]);
  const monthIndex = Number(m[2]) - 1;
  const day = Number(m[3]);
  const d = new Date(year, monthIndex, day);
  if (d.getFullYear() !== year || d.getMonth() !== monthIndex || d.getDate() !== day) return null;
  return { year, monthIndex, day };
}

/** `iso` moved by whole days (negative goes back). */
export function addDays(iso: string, days: number): string {
  const p = parseIso(iso);
  if (!p) return iso;
  return toIso(p.year, p.monthIndex, p.day + days);
}

/**
 * `iso` moved by whole months, keeping the day where the month has it and otherwise using the
 * month's last day (31 January + 1 month is 28 or 29 February).
 */
export function addMonths(iso: string, months: number): string {
  const p = parseIso(iso);
  if (!p) return iso;
  const target = new Date(p.year, p.monthIndex + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return toIso(target.getFullYear(), target.getMonth(), Math.min(p.day, lastDay));
}

/** Monday-first weekday, 0 (Monday) to 6 (Sunday). */
export function weekdayIndex(iso: string): number {
  const p = parseIso(iso);
  if (!p) return 0;
  return (new Date(p.year, p.monthIndex, p.day).getDay() + 6) % 7;
}

/** The Monday (start) or Sunday (end) of `iso`'s week. */
export function weekEdge(iso: string, edge: "start" | "end"): string {
  const w = weekdayIndex(iso);
  return addDays(iso, edge === "start" ? -w : 6 - w);
}

/**
 * The weeks shown for a month: Monday to Sunday, including the days from the months either side
 * that complete the first and last weeks (always whole weeks, 4 to 6 of them).
 */
export function monthGrid(year: number, monthIndex: number): CalendarDay[][] {
  const first = toIso(year, monthIndex, 1);
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  const start = weekEdge(first, "start");
  const end = weekEdge(toIso(year, monthIndex, lastDay), "end");
  const weeks: CalendarDay[][] = [];
  let cursor = start;
  while (cursor <= end) {
    const week: CalendarDay[] = [];
    for (let i = 0; i < 7; i++) {
      const p = parseIso(cursor)!;
      week.push({ iso: cursor, day: p.day, inMonth: p.year === year && p.monthIndex === monthIndex });
      cursor = addDays(cursor, 1);
    }
    weeks.push(week);
  }
  return weeks;
}

/** "Tuesday 16 December 2026": what a screen reader says for a day. */
export function longDateLabel(iso: string): string {
  const p = parseIso(iso);
  if (!p) return iso;
  return `${WEEKDAY_LONG[weekdayIndex(iso)]} ${p.day} ${MONTH_NAMES[p.monthIndex]} ${p.year}`;
}

export type CalendarKey = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "Home" | "End" | "PageUp" | "PageDown";

/** Where a key moves the highlighted day (Shift+Page moves a year). Null for other keys. */
export function moveByKey(iso: string, key: string, shift = false): string | null {
  switch (key) {
    case "ArrowLeft":
      return addDays(iso, -1);
    case "ArrowRight":
      return addDays(iso, 1);
    case "ArrowUp":
      return addDays(iso, -7);
    case "ArrowDown":
      return addDays(iso, 7);
    case "Home":
      return weekEdge(iso, "start");
    case "End":
      return weekEdge(iso, "end");
    case "PageUp":
      return addMonths(iso, shift ? -12 : -1);
    case "PageDown":
      return addMonths(iso, shift ? 12 : 1);
    default:
      return null;
  }
}
