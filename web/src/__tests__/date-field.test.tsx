/**
 * The editor's calendar: date rules (calendar-rules.ts) and the DateField box: typing still
 * works, the calendar opens on the chosen month, keys move the day, and picking, Today, Clear,
 * Escape and clicking away all behave.
 */
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import {
  addDays,
  addMonths,
  longDateLabel,
  monthGrid,
  moveByKey,
  parseIso,
  todayIso,
  weekdayIndex,
} from "@/components/transactions/calendar-rules";
import { DateField } from "@/components/transactions/DateField";

describe("date rules", () => {
  it("reads only real dates", () => {
    expect(parseIso("2026-12-16")).toEqual({ year: 2026, monthIndex: 11, day: 16 });
    expect(parseIso("2026-02-30")).toBeNull();
    expect(parseIso("")).toBeNull();
    expect(parseIso("16/12/2026")).toBeNull();
  });

  it("moves by days across months and years, and by months keeping the day where it can", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-12-16", -12)).toBe("2025-12-16");
  });

  it("weeks start on Monday and a month is whole weeks", () => {
    expect(weekdayIndex("2026-12-14")).toBe(0); // Monday
    expect(weekdayIndex("2026-12-20")).toBe(6); // Sunday
    const weeks = monthGrid(2026, 11);
    expect(weeks).toHaveLength(5);
    expect(weeks[0]![0]).toEqual({ iso: "2026-11-30", day: 30, inMonth: false });
    expect(weeks[0]![1]).toEqual({ iso: "2026-12-01", day: 1, inMonth: true });
    expect(weeks.at(-1)!.at(-1)).toEqual({ iso: "2027-01-03", day: 3, inMonth: false });
    expect(weeks.flat().filter((d) => d.inMonth)).toHaveLength(31);
    // February 2027 starts on a Monday and ends on a Sunday: exactly four weeks.
    expect(monthGrid(2027, 1)).toHaveLength(4);
  });

  it("keys move the day, week and month", () => {
    expect(moveByKey("2026-12-16", "ArrowRight")).toBe("2026-12-17");
    expect(moveByKey("2026-12-16", "ArrowUp")).toBe("2026-12-09");
    expect(moveByKey("2026-12-16", "Home")).toBe("2026-12-14");
    expect(moveByKey("2026-12-16", "End")).toBe("2026-12-20");
    expect(moveByKey("2026-12-16", "PageDown")).toBe("2027-01-16");
    expect(moveByKey("2026-12-16", "PageUp", true)).toBe("2025-12-16");
    expect(moveByKey("2026-12-16", "a")).toBeNull();
  });

  it("names a day in full for screen readers", () => {
    expect(longDateLabel("2026-12-16")).toBe("Wednesday 16 December 2026");
  });
});

describe("DateField", () => {
  afterEach(() => vi.useRealTimers());

  function Harness({ initial = "2026-12-16", onPick }: { initial?: string; onPick?: (v: string) => void }) {
    const [value, setValue] = React.useState(initial);
    return (
      <div>
        <label htmlFor="d">Posting Date</label>
        <DateField
          id="d"
          value={value}
          onChange={(v) => {
            setValue(v);
            onPick?.(v);
          }}
          className="box"
        />
        <button type="button">Elsewhere</button>
      </div>
    );
  }

  it("still takes a typed date", () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    fireEvent.change(screen.getByLabelText("Posting Date"), { target: { value: "2027-01-05" } });
    expect(onPick).toHaveBeenLastCalledWith("2027-01-05");
    expect((screen.getByLabelText("Posting Date") as HTMLInputElement).value).toBe("2027-01-05");
  });

  it("opens on the chosen month with that day selected and focused, and is accessible", async () => {
    const { container } = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    const dialog = screen.getByRole("dialog", { name: "December 2026" });
    const chosen = within(dialog).getByRole("button", { name: /Wednesday 16 December 2026/ });
    expect(document.activeElement).toBe(chosen);
    expect(chosen.closest("td")!.getAttribute("aria-selected")).toBe("true");
    expect(within(dialog).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]);
    expect((await axe.run(container)).violations).toHaveLength(0);
  });

  it("moves with the keys, changes month, and picks with a click", () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement!.getAttribute("data-iso")).toBe("2026-12-23");
    fireEvent.keyDown(document.activeElement!, { key: "PageDown" });
    expect(screen.getByRole("dialog", { name: "January 2027" })).toBeTruthy();
    expect(document.activeElement!.getAttribute("data-iso")).toBe("2027-01-23");
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(screen.getByRole("dialog", { name: "December 2026" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Monday 28 December 2026/ }));
    expect(onPick).toHaveBeenLastCalledWith("2026-12-28");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("Posting Date"));
  });

  it("Today and Clear, and an empty box opens on this month", () => {
    const onPick = vi.fn();
    render(<Harness initial="" onPick={onPick} />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    expect(document.activeElement!.getAttribute("data-iso")).toBe(todayIso());
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(onPick).toHaveBeenLastCalledWith(todayIso());
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(onPick).toHaveBeenLastCalledWith("");
  });

  it("Escape or a click elsewhere closes it without changing the date", () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("Posting Date"));
    fireEvent.click(screen.getByRole("button", { name: "Open calendar" }));
    fireEvent.pointerDown(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
  });

  it("on a phone, tapping the date uses our calendar only, and a second tap closes it", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)", media: query }));
    try {
      const onPick = vi.fn();
      render(<Harness onPick={onPick} />);
      const box = screen.getByLabelText("Posting Date") as HTMLInputElement;
      // Read-only is what stops the phone opening its own calendar.
      expect(box.readOnly).toBe(true);
      fireEvent.click(box);
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      fireEvent.click(box);
      expect(screen.queryByRole("dialog")).toBeNull();
      fireEvent.click(box);
      fireEvent.click(screen.getByRole("button", { name: /Monday 28 December 2026/ }));
      expect(onPick).toHaveBeenLastCalledWith("2026-12-28");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("with a mouse, clicking the date is for typing and leaves the calendar closed", () => {
    render(<Harness />);
    const box = screen.getByLabelText("Posting Date") as HTMLInputElement;
    expect(box.readOnly).toBe(false);
    fireEvent.click(box);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
