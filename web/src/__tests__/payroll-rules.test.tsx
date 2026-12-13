import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { AdminRecordEditorWorkspace } from "@/components/admin/AdminRecordEditorWorkspace";
import { loadAdminRecords, resetAdminStore } from "@/components/admin/admin-store";
import { resetTransactionsStore } from "@/components/transactions/transactions-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { accountChoices } from "@/components/admin/account-pickers";
import {
  normalizePayrollRecord,
  payrollRateLabel,
  payslipRuleDetails,
  presetDetails,
  validatePayrollRule,
} from "@/components/admin/payroll-rules";
import { buildPostingPlan, computePayslip, type PostingChartAccount } from "@/lib/posting-rules";

beforeEach(() => {
  resetAdminStore();
  resetTransactionsStore();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());

const rule = (id: string, authority: string, details: Record<string, string> = {}, isActive = true): AdminRecord => ({
  id,
  module: "payroll",
  name: `${authority} rule`,
  code: `PR-${id}`,
  category: authority,
  primaryMetricLabel: "Rates",
  primaryMetricValue: "",
  contactOrNote: "",
  isActive,
  details: { authority, ...details },
});

describe("payroll rule checks", () => {
  const check = (details: Record<string, string>) => validatePayrollRule({ id: "new", isActive: true, details }, []);

  it("accepts each statutory body's preset", () => {
    for (const body of ["PENCOM", "PAYE", "NHF", "NSITF", "ITF"] as const) {
      expect(check(presetDetails(body))).toEqual([]);
    }
  });

  it("rejects rates outside 0-100% and below the PenCom minimums", () => {
    const pencom = presetDetails("PENCOM");
    expect(check({ ...pencom, employerRatePct: "-5" }).join(" ")).toMatch(/0 to 100/);
    expect(check({ ...pencom, employeeRatePct: "250" }).join(" ")).toMatch(/0 to 100/);
    expect(check({ ...pencom, employerRatePct: "8", employeeRatePct: "8" }).join(" ")).toMatch(/at least 18%/);
    expect(check({ ...pencom, employerRatePct: "12", employeeRatePct: "6" }).join(" ")).toMatch(/below 8%/);
    // An employer may carry the whole contribution at 20% or more.
    expect(check({ ...pencom, employerRatePct: "20", employeeRatePct: "0" })).toEqual([]);
  });

  it("keeps employer-only levies off staff pay and NHF off the employer", () => {
    expect(check({ ...presetDetails("NSITF"), employeeRatePct: "1" }).join(" ")).toMatch(/employer only/);
    expect(check({ ...presetDetails("ITF"), employeeRatePct: "1" }).join(" ")).toMatch(/employer only/);
    expect(check({ ...presetDetails("NHF"), employerRatePct: "2.5" }).join(" ")).toMatch(/no employer share/);
  });

  it("allows one active rule per statutory body", () => {
    const others = [rule("a", "PenCom Nigeria")];
    expect(validatePayrollRule({ id: "b", isActive: true, details: presetDetails("PENCOM") }, others).join(" ")).toMatch(
      /already the active PenCom Nigeria rule/,
    );
    expect(validatePayrollRule({ id: "b", isActive: false, details: presetDetails("PENCOM") }, others)).toEqual([]);
  });

  it("describes the rates instead of a typed figure", () => {
    expect(payrollRateLabel(presetDetails("PENCOM"))).toBe("10% employer / 8% employee");
    expect(payrollRateLabel(presetDetails("NHF"))).toBe("2.5% employee");
    expect(payrollRateLabel(presetDetails("PAYE"))).toBe("Tax bands");
  });
});

describe("saved rules from before the derived list text", () => {
  it("show their body, rates and deadline instead of the old typed text", () => {
    const old: AdminRecord = {
      id: "pay-2",
      module: "payroll",
      name: "Lagos LIRS PAYE Monthly Run",
      code: "PR-PAYE",
      category: "LIRS Tax",
      primaryMetricLabel: "Payday",
      primaryMetricValue: "28th Monthly",
      contactOrNote: "CRA & statutory reliefs auto-applied",
      isActive: true,
    };
    expect(normalizePayrollRecord(old)).toMatchObject({
      category: "LIRS / State IRS PAYE",
      primaryMetricLabel: "Rates",
      primaryMetricValue: "Tax bands",
      contactOrNote: "10th of the following month",
    });
    const pencom = normalizePayrollRecord({ ...old, id: "pay-1", category: "PenCom Nigeria", primaryMetricValue: "10% Co / 8% Staff" });
    expect(pencom.primaryMetricValue).toBe("10% employer / 8% employee");
  });
});

describe("payslips follow the active rules", () => {
  const chart: PostingChartAccount[] = [
    { code: "1110", name: "Operating Bank Accounts (NGN)", category: "ASSET" },
    { code: "6110", name: "Employee Benefits & Salaries", category: "EXPENSE" },
    { code: "6120", name: "Employer Pension Expense", category: "EXPENSE" },
    { code: "2245", name: "PenCom Pension Contributions Payable", category: "LIABILITY" },
    { code: "2250", name: "Pension Payable - Staff RSA", category: "LIABILITY" },
  ];
  const pay = { basicSalary: "300000", housingAllowance: "100000", transportAllowance: "50000", payeTax: "40000" };

  it("uses statutory rates when no rule exists, and payslips saved earlier keep them", () => {
    expect(payslipRuleDetails([])).toMatchObject({ pensionEmployerPct: "10", pensionEmployeePct: "8", nhfEmployeePct: "2.5", nsitfEmployerPct: "0" });
    const slip = computePayslip(pay);
    expect([slip.employeePension, slip.employerPension, slip.nhf, slip.nsitf]).toEqual([36000, 45000, 7500, 0]);
  });

  it("applies a changed PenCom rate, an inactive NHF rule and an NSITF levy, and posts to the mapped accounts", () => {
    const stamped = payslipRuleDetails([
      rule("p", "PenCom Nigeria", {
        employerRatePct: "12",
        employeeRatePct: "8",
        expenseAcct: "6120 Employer Pension Expense",
        liabilityAcct: "2250 Pension Payable - Staff RSA",
      }),
      rule("n", "FMBN NHF (2.5%)", { employeeRatePct: "2.5" }, false),
      rule("s", "NSITF ECA (1%)", { employerRatePct: "1" }),
      rule("t", "ITF", { employerRatePct: "1" }),
    ]);
    const slip = computePayslip({ ...pay, ...stamped });
    expect(slip.employerPension).toBe(54000);
    expect(slip.nhf).toBe(0);
    expect(slip.nsitf).toBe(4500);
    expect(slip.netPay).toBe(450000 - 36000 - 40000);

    const plan = buildPostingPlan(
      { typeId: "payroll-entry", reference: "PAY-1", date: "2026-12-01", details: { ...pay, ...stamped } },
      { chart },
    );
    expect(plan.kind).toBe("post");
    if (plan.kind !== "post") return;
    const sum = (side: "debitKobo" | "creditKobo") => plan.lines.reduce((t, l) => t + l[side], 0);
    expect(sum("debitKobo")).toBe(sum("creditKobo"));
    const on = (code: string) => plan.lines.filter((l) => l.accountCode === code);
    expect(on("6120")[0]?.debitKobo).toBe(54000_00);
    expect(on("2250")[0]?.creditKobo).toBe((36000 + 54000) * 100);
    expect(plan.lines.some((l) => /NSITF 1%/.test(l.memo) && l.creditKobo === 4500_00)).toBe(true);
    expect(plan.newAccounts.some((a) => a.code === "2247")).toBe(true);
  });
});

describe("payroll rule form", () => {
  it("fills the statutory rates when the body changes and saves the body and rates it shows", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="payroll" />);
    expect(screen.queryByLabelText(/^Statutory Body$/, { selector: "input" })).toBeNull();

    fireEvent.change(screen.getByLabelText(/^Statutory Body$/, { selector: "select" }), {
      target: { value: "FMBN NHF (2.5%)" },
    });
    expect((screen.getByLabelText(/^Employer Contribution/) as HTMLInputElement).value).toBe("0");
    expect((screen.getByLabelText(/^Employee Deduction/) as HTMLInputElement).value).toBe("2.5");
    expect(screen.getByLabelText(/^Rates$/).textContent).toBe("2.5% employee");
    expect(screen.getByLabelText(/^Statutory Body$/, { selector: "output" }).textContent).toBe("FMBN NHF (2.5%)");

    fireEvent.change(screen.getByLabelText(/Payroll Rule Name/), { target: { value: "Housing fund" } });
    fireEvent.change(screen.getByLabelText(/^Employee Deduction/), { target: { value: "250" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Payroll Rule/i }));
    expect(screen.getByRole("alert").textContent).toMatch(/0 to 100/);
    expect(loadAdminRecords().some((r) => r.name === "Housing fund")).toBe(false);

    fireEvent.change(screen.getByLabelText(/^Employee Deduction/), { target: { value: "2.5" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Payroll Rule/i }));
    const saved = loadAdminRecords().find((r) => r.name === "Housing fund");
    expect(saved?.category).toBe("FMBN NHF (2.5%)");
    expect(saved?.primaryMetricValue).toBe("2.5% employee");
    expect(saved?.contactOrNote).toBe("Within 1 month of the deduction");
  });

  it("opens the seeded PAYE rule as PAYE, with no flat rate", () => {
    render(<AdminRecordEditorWorkspace mode="edit" moduleId="payroll" recordId="pay-2" />);
    expect((screen.getByLabelText(/^Statutory Body$/, { selector: "select" }) as HTMLSelectElement).value).toBe(
      "LIRS / State IRS PAYE",
    );
    expect((screen.getByLabelText(/^Employer Contribution/) as HTMLInputElement).readOnly).toBe(true);
    expect(screen.getByLabelText(/^Rates$/).textContent).toBe("Tax bands");
  });

  it("offers only employee-benefit expenses and current payroll liabilities", () => {
    const acct = (code: string, name: string, el: string): AdminRecord => ({
      id: `a-${code}`,
      module: "accounts",
      name,
      code,
      category: el,
      ifrsElement: el as AdminRecord["ifrsElement"],
      accountLevel: "INDIVIDUAL",
      primaryMetricLabel: "Balance",
      primaryMetricValue: "₦0.00",
      contactOrNote: "",
      isActive: true,
    });
    const chart = [
      acct("5010", "Cost of Goods Sold (COGS)", "Expenses"),
      acct("6110", "Employee Benefits & Salaries", "Expenses"),
      acct("6190", "Depreciation & Amortisation Expense", "Expenses"),
      acct("2210", "7.5% Output VAT Payable", "Liabilities — Current"),
      acct("2245", "PenCom Pension Contributions Payable", "Liabilities — Current"),
      acct("2510", "Staff Housing Loan", "Liabilities — Non-Current"),
    ];
    expect(accountChoices("payroll", "expenseAcct", chart).map((a) => a.code)).toEqual(["6110"]);
    expect(accountChoices("payroll", "liabilityAcct", chart).map((a) => a.code)).toEqual(["2245"]);
  });
});
