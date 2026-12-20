"use client";

/**
 * A date box with our own calendar. You can still type the date (it is a real date input, so
 * forms, Enter-to-move and tests work as before); the browser's own calendar icon is hidden and
 * this button opens a calendar drawn with the --nb-* tokens. Rules: calendar-rules.ts.
 *
 * On a touch screen, tapping a date input would open the phone's own calendar on top of ours, so
 * there the box is read-only and a tap on it opens (or closes) our calendar instead.
 *
 * Keys in the calendar: arrows move a day/week, Home/End the week's ends, Page Up/Down a month
 * (with Shift a year), Enter or Space picks, Escape closes.
 */
import React from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import {
  MONTH_NAMES,
  WEEKDAY_LONG,
  WEEKDAY_SHORT,
  longDateLabel,
  monthGrid,
  moveByKey,
  parseIso,
  todayIso,
} from "@/components/transactions/calendar-rules";

interface DateFieldProps {
  readonly id: string;
  readonly value: string;
  readonly onChange: (iso: string) => void;
  /** Classes for the box itself (border, height, text). */
  readonly className?: string;
  /** Classes for the wrapper (e.g. its top margin). */
  readonly wrapperClassName?: string;
  readonly "aria-describedby"?: string;
}

const NAV_BUTTON =
  "inline-flex h-9 w-9 items-center justify-center rounded-full text-mutedInk transition hover:bg-surfaceAlt hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(var(--nb-focus-ring))]";
const FOOTER_BUTTON =
  "inline-flex min-h-[36px] items-center rounded-full px-3 text-sm font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(var(--nb-focus-ring))]";

/** True on phones and tablets (a finger is the main pointer). False until mounted. */
function useTouchScreen(): boolean {
  const [touch, setTouch] = React.useState(false);
  React.useEffect(() => {
    const query = window.matchMedia?.("(pointer: coarse)");
    if (!query) return;
    const update = () => setTouch(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);
  return touch;
}

export function DateField({ id, value, onChange, className = "", wrapperClassName = "", ...rest }: DateFieldProps) {
  const touch = useTouchScreen();
  const [open, setOpen] = React.useState(false);
  const [above, setAbove] = React.useState(false);
  const [alignLeft, setAlignLeft] = React.useState(false);
  const [active, setActive] = React.useState(() => (parseIso(value) ? value : todayIso()));
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const gridRef = React.useRef<HTMLTableElement>(null);
  const popupId = `${id}-calendar`;
  const titleId = `${id}-calendar-title`;
  const today = todayIso();
  const shown = parseIso(active) ?? parseIso(today)!;

  const close = React.useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) inputRef.current?.focus();
  }, []);

  function openCalendar() {
    setActive(parseIso(value) ? value : todayIso());
    // Open upwards when there isn't room below (e.g. a date near the bottom of the screen).
    const rect = wrapperRef.current?.getBoundingClientRect();
    setAbove(rect ? rect.bottom + 380 > window.innerHeight && rect.top > 380 : false);
    // Line up with the box's left edge when right-aligning would run off the left of the screen.
    setAlignLeft(rect ? rect.right - 296 < 8 : false);
    setOpen(true);
  }

  function toggleCalendar() {
    if (open) close(true);
    else openCalendar();
  }

  function pick(iso: string) {
    onChange(iso);
    close(true);
  }

  // The highlighted day takes the focus, so arrow keys and screen readers follow it.
  React.useEffect(() => {
    if (!open) return;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-iso="${active}"]`)?.focus();
  }, [open, active]);

  // A click anywhere else closes it.
  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!wrapperRef.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open, close]);

  function onGridKey(e: React.KeyboardEvent) {
    const next = moveByKey(active, e.key, e.shiftKey);
    if (!next) return;
    e.preventDefault();
    setActive(next);
  }

  const weeks = monthGrid(shown.year, shown.monthIndex);
  const monthStep = (n: number) => {
    const d = new Date(shown.year, shown.monthIndex + n, 1);
    const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    const day = Math.min(shown.day, lastDay);
    setActive(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
  };

  return (
    <div
      ref={wrapperRef}
      className={`nb-date-field relative ${wrapperClassName}`}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          close(true);
        }
      }}
    >
      <input
        ref={inputRef}
        id={id}
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        readOnly={touch}
        onClick={touch ? toggleCalendar : undefined}
        aria-describedby={rest["aria-describedby"]}
        className={`${className} pr-12`}
      />
      <button
        type="button"
        aria-label="Open calendar"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popupId : undefined}
        onClick={toggleCalendar}
        className="absolute right-1 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-mutedInk transition hover:bg-surfaceAlt hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-[rgb(var(--nb-focus-ring))]"
      >
        <CalendarDays className="h-4 w-4" aria-hidden="true" />
      </button>

      {open && (
        <div
          id={popupId}
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          className={`nb-calendar absolute ${alignLeft ? "left-0" : "right-0"} z-40 w-[296px] max-w-[calc(100vw-2rem)] rounded-2xl border border-borderInteractive bg-surface p-3 text-ink shadow-lg ${
            above ? "bottom-full mb-2" : "top-full mt-2"
          }`}
        >
          <div className="mb-2 flex items-center justify-between gap-2 pl-2">
            <p id={titleId} aria-live="polite" className="text-sm font-semibold">
              {MONTH_NAMES[shown.monthIndex]} {shown.year}
            </p>
            <div className="flex items-center gap-1">
              <button type="button" aria-label="Previous month" onClick={() => monthStep(-1)} className={NAV_BUTTON}>
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <button type="button" aria-label="Next month" onClick={() => monthStep(1)} className={NAV_BUTTON}>
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <table ref={gridRef} role="grid" aria-labelledby={titleId} className="w-full border-collapse" onKeyDown={onGridKey}>
            <thead>
              <tr>
                {WEEKDAY_SHORT.map((d, i) => (
                  <th key={d} scope="col" abbr={WEEKDAY_LONG[i]} className="pb-1 text-center text-xs font-medium text-mutedInk">
                    {d}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {weeks.map((week) => (
                <tr key={week[0]!.iso}>
                  {week.map((d) => {
                    const selected = d.iso === value;
                    const isToday = d.iso === today;
                    return (
                      <td key={d.iso} role="gridcell" aria-selected={selected} className="p-0.5 text-center">
                        <button
                          type="button"
                          data-iso={d.iso}
                          tabIndex={d.iso === active ? 0 : -1}
                          aria-label={`${longDateLabel(d.iso)}${isToday ? ", today" : ""}`}
                          aria-current={isToday ? "date" : undefined}
                          onClick={() => pick(d.iso)}
                          className={`relative inline-flex h-9 w-full items-center justify-center rounded-full text-sm tabular-nums transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[rgb(var(--nb-focus-ring))] ${
                            selected
                              ? "bg-ink font-semibold text-surface"
                              : d.inMonth
                                ? "font-medium text-ink hover:bg-surfaceAlt"
                                : "text-mutedInk/60 hover:bg-surfaceAlt"
                          }`}
                        >
                          {d.day}
                          {isToday && !selected && (
                            <span aria-hidden="true" className="absolute bottom-1 h-1 w-1 rounded-full bg-positive" />
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>

          <div className="mt-2 flex items-center justify-between border-t border-borderSubtle pt-2">
            {value ? (
              <button type="button" onClick={() => pick("")} className={`${FOOTER_BUTTON} text-mutedInk hover:bg-surfaceAlt hover:text-ink`}>
                Clear
              </button>
            ) : (
              <span />
            )}
            <button type="button" onClick={() => pick(today)} className={`${FOOTER_BUTTON} font-semibold text-ink hover:bg-surfaceAlt`}>
              Today
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
