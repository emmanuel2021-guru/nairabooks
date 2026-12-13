import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { AdminRecordEditorWorkspace } from "@/components/admin/AdminRecordEditorWorkspace";
import { loadAdminRecords, resetAdminStore } from "@/components/admin/admin-store";
import {
  budgetAnnualTotal,
  budgetDetailsForSave,
  budgetMonthInputs,
  budgetMonthLabels,
  fiscalStartIndex,
  fiscalYearLabel,
  fiscalYearOptions,
  validateBudget,
} from "@/components/admin/budget-rules";

beforeEach(() => {
  resetAdminStore();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());

const labels = budgetMonthLabels("FY 2026 (Jan–Dec 2026)", 0);
const check = (capInput: string, details: Record<string, string> = {}) =>
  validateBudget({ capInput, details, monthLabels: labels });

describe("budget fiscal year", () => {
  it("reads the company's year-start month", () => {
    expect(fiscalStartIndex("January (Jan – Dec)")).toBe(0);
    expect(fiscalStartIndex("April")).toBe(3);
    expect(fiscalStartIndex("")).toBe(0);
  });

  it("names calendar and split years with their months", () => {
    expect(fiscalYearLabel(2026, 0)).toBe("FY 2026 (Jan–Dec 2026)");
    expect(fiscalYearLabel(2026, 3)).toBe("FY 2026/27 (Apr 2026–Mar 2027)");
  });

  it("offers last, this and next year around today", () => {
    expect(fiscalYearOptions(3, new Date(2026, 1, 10))).toEqual([
      "FY 2024/25 (Apr 2024–Mar 2025)",
      "FY 2025/26 (Apr 2025–Mar 2026)",
      "FY 2026/27 (Apr 2026–Mar 2027)",
    ]);
  });

  it("labels the grid months from the chosen year, including older saved values", () => {
    expect(budgetMonthLabels("FY 2027 (Jan–Dec 2027)", 0)[0]).toBe("Jan 2027");
    const split = budgetMonthLabels("FY 2026/27 (Apr 2026–Mar 2027)", 3);
    expect([split[0], split[8], split[11]]).toEqual(["Apr 2026", "Dec 2026", "Mar 2027"]);
    expect(budgetMonthLabels("2027 (Jan–Dec)", 0)[11]).toBe("Dec 2027");
    expect(budgetMonthLabels("FY 2025/2026", 6)[0]).toBe("Jul 2025");
  });
});

describe("budget amounts", () => {
  it("starts every month at the Monthly Cap, with no hidden floor or made-up default", () => {
    expect(budgetMonthInputs({}, "50,000")[5]).toBe("50000");
    expect(budgetMonthInputs({}, "")[0]).toBe("");
    expect(budgetMonthInputs({}, "abc")[0]).toBe("");
    expect(budgetMonthInputs({ month_2: "" }, "50000")[2]).toBe("");
  });

  it("adds the months in kobo", () => {
    expect(budgetAnnualTotal(["0.1", "0.2", "", "x", "-5"])).toBe(0.3);
  });

  it("rejects a missing, non-numeric or zero cap", () => {
    expect(check("")).toContain("Enter a Monthly Cap, e.g. ₦500,000.");
    expect(check("abc")[0]).toMatch(/must be an amount/);
    expect(check("0")[0]).toMatch(/more than ₦0/);
    expect(check("₦500,000")).toEqual([]);
  });

  it("rejects negative, fractional-kobo and scientific months, and an all-zero year", () => {
    expect(check("500000", { month_0: "-250000" })).toEqual(["Jan 2026: a budget allocation can't be negative."]);
    expect(check("500000", { month_3: "100.555" })[0]).toMatch(/^Apr 2026: enter an amount/);
    expect(check("500000", { month_2: "1e9" })[0]).toMatch(/^Mar 2026/);
    const zeros = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`month_${i}`, "0"]));
    expect(check("500000", zeros)).toEqual(["The 12 months add up to ₦0: enter at least one month's allocation."]);
  });

  it("keeps the alert trigger between 1% and 100%", () => {
    expect(check("1", { alertThresholdPct: "250" })).toHaveLength(1);
    expect(check("1", { alertThresholdPct: "-5" })).toHaveLength(1);
    expect(check("1", { alertThresholdPct: "85" })).toEqual([]);
  });

  it("saves all 12 months and the annual total", () => {
    const saved = budgetDetailsForSave({ month_0: "100", month_1: "" }, "200");
    expect(saved.month_0).toBe("100");
    expect(saved.month_1).toBe("0");
    expect(saved.month_11).toBe("200");
    expect(saved.annualTotal).toBe("2100");
  });
});

describe("budget form", () => {
  it("blocks an invalid cap and saves a valid budget with every month written out", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="budgets" />);
    fireEvent.change(screen.getByLabelText(/Budget Cap Name/i), { target: { value: "Diesel" } });
    fireEvent.change(screen.getByLabelText(/^Monthly Cap$/), { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Budget Cap/i }));
    expect(screen.getByRole("alert").textContent).toMatch(/Monthly Cap must be an amount/);
    expect(loadAdminRecords().some((r) => r.name === "Diesel")).toBe(false);

    fireEvent.change(screen.getByLabelText(/^Monthly Cap$/), { target: { value: "₦300,000" } });
    fireEvent.change(screen.getByLabelText(/^Budget Owner$/), { target: { value: "Ops Lead" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /6130/ }));
    fireEvent.click(screen.getByRole("button", { name: /Create Budget Cap/i }));
    const saved = loadAdminRecords().find((r) => r.name === "Diesel");
    expect(saved?.details?.month_11).toBe("300000");
    expect(saved?.details?.annualTotal).toBe("3600000");
    expect(saved?.primaryMetricValue).toBe("₦300,000.00");
    expect(saved?.contactOrNote).toBe("Annual ₦3,600,000.00 · Ops Lead · Alert at 90%");
  });
});
