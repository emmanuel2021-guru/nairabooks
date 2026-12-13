import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { AdminRecordEditorWorkspace } from "@/components/admin/AdminRecordEditorWorkspace";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { loadAdminRecords, resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import { resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import {
  BUDGET_KIND_OPTIONS,
  OVER_BUDGET_BLOCK,
  budgetAccountChoices,
  budgetVsActual,
  checkPostingAgainstBudgets,
  validateBudgetAccounts,
  varianceLabel,
} from "@/components/admin/budget-actuals";
import { draftLedgerMovements, postedLedgerMovements, type LedgerMovement } from "@/components/reports/ledger-report-rows";
import { budgetVsActualRows } from "@/components/reports/budget-report-rows";
import { REPORTS_CATALOG } from "@/components/reports/reports-data";

beforeEach(() => {
  resetAdminStore();
  resetTransactionsStore();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());

const JUNE = new Date(2026, 5, 15);
const ctx = { startIdx: 0, today: JUNE };
const move = (code: string, date: string, debit: number, credit = 0, txId = "t"): LedgerMovement => ({ txId, code, date, debit, credit });
const budget = (details: Record<string, string>, cap = "100000", extra: Partial<AdminRecord> = {}): AdminRecord => ({
  id: "b1",
  module: "budgets",
  name: "Diesel",
  code: "BDG-1",
  category: "Ops",
  primaryMetricLabel: "Monthly Cap",
  primaryMetricValue: cap,
  contactOrNote: "",
  isActive: true,
  details: { fiscalYear: "FY 2026 (Jan–Dec 2026)", budgetAccounts: "6130", ...details },
  ...extra,
});

describe("budget vs actual", () => {
  it("nets debits and credits on the linked accounts per month, to date", () => {
    const r = budgetVsActual(
      budget({}),
      [
        move("6130", "2026-01-10", 60000),
        move("6130", "2026-01-20", 0, 10000), // a credit (refund) reduces spending
        move("6130", "2026-06-02", 120000),
        move("6110", "2026-06-02", 999999), // not linked
        move("6130", "2025-12-31", 50000), // previous year
        move("6130", "2026-07-01", 70000), // after today: in the year, not to date
      ],
      ctx,
    );
    expect(r.months[0]).toMatchObject({ label: "Jan 2026", budget: 100000, actual: 50000, variance: 50000 });
    expect(r.months[5]).toMatchObject({ actual: 120000, variance: -20000 });
    expect(r.monthsElapsed).toBe(6);
    expect([r.ytdBudget, r.ytdActual, r.ytdVariance]).toEqual([600000, 170000, 430000]);
    expect(r.annualBudget).toBe(1200000);
    expect(r.status).toBe("On track");
  });

  it("shows Alert at the trigger, Over budget above it, and Not started before the year", () => {
    const spend = (amount: number) => [move("6130", "2026-03-01", amount)];
    expect(budgetVsActual(budget({ alertThresholdPct: "80" }), spend(480000), ctx).status).toBe("Alert");
    expect(budgetVsActual(budget({}), spend(600000.01), ctx).status).toBe("Over budget");
    expect(budgetVsActual(budget({ fiscalYear: "FY 2027 (Jan–Dec 2027)" }), spend(1), ctx).status).toBe("Not started");
    expect(budgetVsActual(budget({ budgetAccounts: "" }), spend(1), ctx).status).toBe("No accounts linked");
  });

  it("treats an income target the other way round", () => {
    const target = budget({ accountFilterType: BUDGET_KIND_OPTIONS.revenue, budgetAccounts: "4010" });
    const r = budgetVsActual(target, [move("4010", "2026-02-01", 0, 700000)], ctx);
    expect(r.ytdActual).toBe(700000);
    expect(r.ytdVariance).toBe(100000);
    expect(r.status).toBe("On target");
    expect(varianceLabel(r.ytdVariance)).toBe("Favourable ₦100,000.00");
    expect(varianceLabel(-5)).toBe("Adverse ₦5.00");
  });

  it("follows a fiscal year that starts in April", () => {
    const r = budgetVsActual(budget({ fiscalYear: "FY 2026/27 (Apr 2026–Mar 2027)" }), [move("6130", "2026-04-03", 10)], {
      startIdx: 3,
      today: JUNE,
    });
    expect(r.months[0]).toMatchObject({ key: "2026-04", actual: 10 });
    expect(r.months[11]!.key).toBe("2027-03");
    expect(r.monthsElapsed).toBe(3);
  });
});

describe("budget accounts", () => {
  const records = () => loadAdminRecords();

  it("offers expense, revenue or PPE accounts by budget type", () => {
    const codes = (kind: "expense" | "revenue" | "capex") => budgetAccountChoices(kind, records()).map((a) => a.code);
    expect(codes("expense")).toEqual(expect.arrayContaining(["5010", "6110", "6130"]));
    expect(codes("expense")).not.toContain("4010");
    expect(codes("revenue")).toContain("4010");
    expect(codes("revenue")).not.toContain("6130");
    expect(codes("capex")).not.toContain("6130");
    expect(codes("capex").some((c) => c.startsWith("15"))).toBe(true);
    expect(codes("capex")).not.toContain("1590"); // accumulated depreciation is a contra account
  });

  it("requires at least one account of the budget's type", () => {
    expect(validateBudgetAccounts({ budgetAccounts: "" }, records())[0]).toMatch(/at least one Budgeted Account/);
    expect(validateBudgetAccounts({ budgetAccounts: "4010" }, records())[0]).toMatch(/^4010 can't be used/);
    expect(validateBudgetAccounts({ budgetAccounts: "6130" }, records())).toEqual([]);
  });
});

describe("posting check", () => {
  const draft = [move("6130", "2026-06-20", 30000, 0, "new")];

  it("warns when a posting takes the month over budget, and blocks only when set and new", () => {
    const others = [move("6130", "2026-06-01", 80000)];
    const warn = checkPostingAgainstBudgets(draft, others, [budget({})], { ...ctx, allowBlock: true });
    expect(warn).toHaveLength(1);
    expect(warn[0]!.block).toBe(false);
    expect(warn[0]!.message).toContain("taking it to ₦110,000.00 of a ₦100,000.00 budget (over by ₦10,000.00)");

    const strict = budget({ overBudgetAction: OVER_BUDGET_BLOCK });
    expect(checkPostingAgainstBudgets(draft, others, [strict], { ...ctx, allowBlock: true })[0]!.block).toBe(true);
    expect(checkPostingAgainstBudgets(draft, others, [strict], { ...ctx, allowBlock: false })[0]!.block).toBe(false);
  });

  it("warns at the alert level, and ignores inactive budgets, income targets and other years", () => {
    const others = [move("6130", "2026-06-01", 60000)];
    const near = checkPostingAgainstBudgets(draft, others, [budget({})], { ...ctx, allowBlock: true });
    expect(near[0]!.message).toContain("to 90% of its ₦100,000.00 budget (alert at 90%)");
    expect(checkPostingAgainstBudgets(draft, [], [budget({})], { ...ctx, allowBlock: true })).toEqual([]);
    const big = [move("6130", "2026-06-20", 500000)];
    expect(checkPostingAgainstBudgets(big, [], [budget({}, "100000", { isActive: false })], { ...ctx, allowBlock: true })).toEqual([]);
    expect(
      checkPostingAgainstBudgets(big, [], [budget({ accountFilterType: BUDGET_KIND_OPTIONS.revenue })], { ...ctx, allowBlock: true }),
    ).toEqual([]);
    expect(
      checkPostingAgainstBudgets(big, [], [budget({ fiscalYear: "FY 2027 (Jan–Dec 2027)" })], { ...ctx, allowBlock: true }),
    ).toEqual([]);
  });
});

// The rest runs against the real books and today's date (the sample budgets cover the current year).
const today = new Date();
const thisMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
const journal = (id: string, amount: number, status = "Posted") => ({
  id,
  typeId: "general-journal",
  reference: id.toUpperCase(),
  counterparty: "General",
  date: `${thisMonth}-05`,
  status,
  amountNgn: amount,
  vatAmountNgn: 0,
  whtRatePct: 0,
  whtAmountNgn: 0,
  paymentMethod: "",
  bankOrGlAccount: "",
  memo: "Diesel",
  lineItems: [
    { id: "l1", description: "", accountCode: "6130 Power, Diesel & Generator Maintenance", quantity: 1, unitPriceNgn: 0, vatApplicable: false, debitNgn: amount },
    { id: "l2", description: "", accountCode: "1105 Cash in Hand", quantity: 1, unitPriceNgn: 0, vatApplicable: false, creditNgn: amount },
  ],
});

describe("budgets against the posted books", () => {
  it("reads posted journals (not drafts) for the sample diesel budget and reports them", () => {
    const pwr = loadAdminRecords().find((r) => r.code === "BDG-PWR")!;
    const before = budgetVsActual(pwr, postedLedgerMovements(), { startIdx: 0 });
    expect(before.months.find((m) => m.key === thisMonth)?.actual).toBe(0); // sample diesel is in earlier months

    upsertTransaction(journal("jv-a", 2_500_000) as never);
    upsertTransaction(journal("jv-draft", 9_000_000, "Draft") as never);
    const movements = postedLedgerMovements();
    expect(movements.filter((m) => m.txId === "jv-a").map((m) => [m.code, m.debit, m.credit])).toEqual([
      ["6130", 2_500_000, 0],
      ["1105", 0, 2_500_000],
    ]);
    expect(movements.some((m) => m.txId === "jv-draft")).toBe(false);
    expect(draftLedgerMovements({ ...journal("x", 5), status: "Draft" } as never)).toEqual([]);

    const r = budgetVsActual(pwr, movements, { startIdx: 0 });
    expect(r.months.find((m) => m.key === thisMonth)).toMatchObject({ budget: 2_800_000, actual: 2_500_000 });
    expect(r.ytdActual).toBe(before.ytdActual + 2_500_000);

    const def = REPORTS_CATALOG.find((d) => d.id === "budget-vs-actual")!;
    expect(def.category).toBe("general-ledger");
    const report = budgetVsActualRows(undefined, { period: "month", showAccounts: true });
    const row = report.rows.find((x) => x.id === pwr.id)!;
    expect(row.values).toMatchObject({ budgetNgn: 2_800_000, actualNgn: 2_500_000, variance: "Favourable ₦300,000.00", usedPct: "89.3%" });
    expect(report.rows.find((x) => x.id === `${pwr.id}-6130`)?.values.actualNgn).toBe(2_500_000);
    expect(report.rows.at(-1)?.isTotal).toBe(true);
  });

  it("the journal editor warns, and a blocking budget stops a new over-budget journal from saving", () => {
    upsertTransaction(journal("jv-a", 2_500_000) as never);
    upsertTransaction(journal("jv-b", 400_000) as never);
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    // Editing: warned, not blocked.
    const view = render(<TransactionRecordEditorWorkspace mode="edit" typeId="general-journal" recordId="jv-b" />);
    expect(screen.getByTestId("budget-warning").textContent).toMatch(/BDG-PWR .*over by ₦100,000\.00/);
    view.unmount();

    const pwr = loadAdminRecords().find((r) => r.code === "BDG-PWR")!;
    upsertAdminRecord({ ...pwr, details: { ...pwr.details, overBudgetAction: OVER_BUDGET_BLOCK } });
    const r = checkPostingAgainstBudgets(
      draftLedgerMovements(journal("jv-new", 400_000) as never),
      postedLedgerMovements("jv-new"),
      loadAdminRecords(),
      { startIdx: 0, allowBlock: true },
    );
    expect(r.find((i) => i.budgetCode === "BDG-PWR")?.block).toBe(true);
  });

  it("the budget form needs a linked account and shows actuals once linked", () => {
    upsertTransaction(journal("jv-a", 2_500_000) as never);
    render(<AdminRecordEditorWorkspace mode="create" moduleId="budgets" />);
    fireEvent.change(screen.getByLabelText(/Budget Cap Name/i), { target: { value: "Diesel 2" } });
    fireEvent.change(screen.getByLabelText(/^Monthly Cap$/), { target: { value: "3,000,000" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Budget Cap/i }));
    expect(screen.getByRole("alert").textContent).toMatch(/at least one Budgeted Account/);

    fireEvent.click(screen.getByRole("checkbox", { name: /6130/ }));
    fireEvent.click(screen.getByRole("button", { name: /Switch to Full Creation/i }));
    const expected = budgetVsActual(
      { details: { budgetAccounts: "6130" }, primaryMetricValue: "3000000" },
      postedLedgerMovements(),
      { startIdx: 0 },
    ).ytdActual;
    expect(expected).toBeGreaterThanOrEqual(2_500_000);
    expect(screen.getByTestId("budget-actuals-summary").textContent).toContain(
      `Actual to date ₦${expected.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    );

    fireEvent.click(screen.getByRole("button", { name: /Create Budget Cap/i }));
    const saved = loadAdminRecords().find((r) => r.name === "Diesel 2");
    expect(saved?.details?.budgetAccounts).toBe("6130");
  });
});
