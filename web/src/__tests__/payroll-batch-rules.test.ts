/** PAYE, payroll batch and payslip rules: sums, double payment, posting, approval and files. */
import { describe, expect, it } from "vitest";

import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import {
  NO_CHANGES,
  addWorkingDays,
  copiedLines,
  doublePaid,
  payRates,
  payrollActions,
  payrollBankCsv,
  payrollSaveIssues,
  periodKey,
  periodLabel,
  periodOptions,
  previousBatch,
  refreshedLines,
  remittancesDue,
  staffChoices,
  staffLine,
  staffPay,
  weekdaysInMonth,
  type PayChanges,
  type PaySettings,
} from "@/components/transactions/payroll-batch-rules";
import { loadedPay, newPayslipDetails, payslipPaye, payslipSaveIssues } from "@/components/transactions/payslip-rules";
import { annualTax, payeForPeriod, rentRelief } from "@/lib/paye-rules";
import { payrollBatchProblem, payrollTotals } from "@/lib/payroll-batch-posting";
import { approvePayrollBatchViaBff } from "@/lib/payroll-batch-bff";
import { buildPostingPlan, cashMovement, computePayslip, isPostingTransaction, type PostingChartAccount } from "@/lib/posting-rules";
import type { AuthorizedActorContext } from "@/lib/auth-bff";

const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1115", name: "GTBank Salary Account", category: "ASSET" },
  { code: "2240", name: "PAYE Payable", category: "LIABILITY" },
  { code: "2245", name: "Pension Payable", category: "LIABILITY" },
  { code: "2246", name: "NHF Payable", category: "LIABILITY" },
  { code: "6110", name: "Staff Salaries", category: "EXPENSE" },
];

function staff(id: string, name: string, details: Record<string, string> = {}, isActive = true): AdminRecord {
  return {
    id, module: "employees", name, code: id.toUpperCase(), category: "", primaryMetricLabel: "", primaryMetricValue: "", contactOrNote: "", isActive,
    details: {
      basicSalary: "300000", housingAllowance: "100000", transportAllowance: "50000", otherAllowances: "50000", hireDate: "2024-01-01",
      salaryBankName: "Access Bank", salaryAccountNumber: "0123456789", pfaName: "Leadway Pensure PFA", lirsTaxState: "LIRS (Lagos State)", ...details,
    },
  } as unknown as AdminRecord;
}
const ada = staff("e1", "Ada Obi");
const bola = staff("e2", "Bola Ojo", { salaryAccountNumber: "", lirsTaxState: "Ogun IRS" });
const settings = (partial: Partial<PaySettings> = {}): PaySettings => ({ payType: "Salary", rates: payRates({}), workingDays: 20, ...partial });
const lineFor = (e: AdminRecord, c: Partial<PayChanges> = {}, s = settings()) => staffLine(e, { ...NO_CHANGES, ...c }, s, "6110 Staff Salaries");

function batch(partial: Partial<TransactionRecord> = {}): TransactionRecord {
  const lineItems = partial.lineItems ?? [lineFor(ada), lineFor(bola)];
  return {
    id: "b1", typeId: "select-for-payroll", reference: "PRB-2026-011", counterparty: "December 2026 salaries", date: "2026-12-23", status: "Posted",
    amountNgn: payrollTotals(lineItems).net, vatAmountNgn: 0, whtRatePct: 0, whtAmountNgn: 0, paymentMethod: "Salary", bankOrGlAccount: "", memo: "",
    details: { payPeriod: "2026-12", workingDays: "20", payFromAccountCode: "1115" }, ...partial, lineItems,
  } as TransactionRecord;
}
const slip = (partial: Partial<TransactionRecord> = {}) =>
  batch({ id: "s1", typeId: "payroll-entry", reference: "PAY-1", counterparty: "Ada Obi", counterpartyId: "e1", lineItems: [], details: { payPeriod: "2026-12", payFrequency: "Monthly" }, ...partial });

describe("PAYE under the 2026 bands", () => {
  it("taxes each band at its own rate", () => {
    expect(annualTax(800_000)).toBe(0);
    expect(annualTax(3_000_000)).toBe(330_000);
    expect(annualTax(12_000_000)).toBe(1_950_000);
    expect(annualTax(25_000_000)).toBe(4_680_000);
    expect(annualTax(50_000_000)).toBe(10_430_000);
    expect(annualTax(60_000_000)).toBe(12_930_000);
  });
  it("caps rent relief at ₦500,000 and exempts the minimum wage", () => {
    expect(rentRelief(1_000_000)).toBe(200_000);
    expect(rentRelief(9_000_000)).toBe(500_000);
    const low = { gross: 70_000, pension: 0, nhf: 0 };
    expect(payeForPeriod({ usual: low, paid: low })).toBe(0);
  });
  it("taxes a month's extra at the rate it adds to the year", () => {
    const usual = { gross: 500_000, pension: 0, nhf: 0 }; // ₦6m a year: 330,000 + 18% of 3m = 870,000
    expect(payeForPeriod({ usual, paid: usual })).toBe(72_500);
    expect(payeForPeriod({ usual, paid: { ...usual, gross: 600_000 } })).toBe(72_500 + 18_000);
    expect(payeForPeriod({ usual, paid: { gross: 100_000, pension: 0, nhf: 0 }, onTop: true })).toBe(18_000);
  });
});

describe("one person's pay", () => {
  it("works out pension, NHF, PAYE and net", () => {
    // Year: 6,000,000 - pension 432,000 - NHF 90,000 = 5,478,000 → 330,000 + 18% × 2,478,000 = 776,040
    expect(staffPay(ada, NO_CHANGES, settings())).toMatchObject({
      gross: 500_000, employeePension: 36_000, employerPension: 45_000, nhf: 7_500, nsitf: 0, paye: 64_670, net: 391_830,
    });
  });
  it("applies unpaid days, bonus, overtime, a loan and typed PAYE", () => {
    const p = staffPay(ada, { bonus: 20_000, overtime: 10_000, unpaidDays: 2, loanRepayment: 15_000, payeOverride: 50_000 }, settings());
    expect(p).toMatchObject({ basic: 270_000, gross: 450_000 + 30_000, employeePension: 32_400, nhf: 6_750, paye: 50_000 });
    expect(p.net).toBe(480_000 - 32_400 - 6_750 - 50_000 - 15_000);
  });
  it("pays only the bonus on a bonus run, with no pension or NHF", () => {
    expect(staffPay(ada, { ...NO_CHANGES, bonus: 100_000 }, settings({ payType: "Bonus" }))).toMatchObject({
      gross: 100_000, employeePension: 0, employerPension: 0, nhf: 0, paye: 18_000, net: 82_000,
    });
  });
  it("follows a pay rise until posted, and keeps someone no longer in Admin", () => {
    const lines = [lineFor(ada, { bonus: 5_000 }), lineFor(bola)];
    const next = refreshedLines(lines, [staff("e1", "Ada Obi", { basicSalary: "400000" })], settings());
    expect(next[0]!.pay).toMatchObject({ basic: 400_000, bonus: 5_000 });
    expect(next[1]).toEqual(lines[1]);
  });
});

describe("months", () => {
  it("reads old typed months and offers a range starting around today", () => {
    expect([periodKey("October 2026"), periodKey("2026-12"), periodKey("soon"), periodKey("2026-13")]).toEqual(["2026-10", "2026-12", null, null]);
    expect(periodLabel("2026-12")).toBe("December 2026");
    expect(periodOptions("2026-12-31")[0]).toBe("2027-03");
    expect(periodOptions("2026-12-31", "October 2020")).toContain("2020-10");
    expect(weekdaysInMonth("2026-12")).toBe(23);
  });
});

describe("nobody is paid twice", () => {
  it("checks other batches and single payslips for the same month", () => {
    const next = batch({ id: "b2", reference: "PRB-2026-012", lineItems: [lineFor(ada)] });
    const check = (others: TransactionRecord[], b = next) =>
      doublePaid({ id: b.id, period: "2026-12", payType: "Salary", lineItems: b.lineItems }, others);
    expect(check([batch()])).toEqual(["Ada Obi has already been paid for December 2026 on PRB-2026-011."]);
    expect(check([slip()])[0]).toMatch(/PAY-1/);
    expect(check([slip({ counterpartyId: undefined, counterparty: "Ada Obi — Accountant", details: {} })])).toHaveLength(1);
    expect(check([batch({ status: "Pending", details: { payPeriod: "2026-12", approvalStage: "awaiting-approval" } })])).toHaveLength(1);
    // Another month, a draft, a voided one, a bonus, and the batch itself don't count.
    expect(
      check([
        batch({ details: { payPeriod: "2026-11" } }), batch({ status: "Draft" }), batch({ status: "Voided" }), batch({ paymentMethod: "Bonus" }), next,
        slip({ details: { payPeriod: "2026-12", payFrequency: "Bonus / 13th Month" } }),
      ]),
    ).toEqual([]);
  });
  it("blocks ticking someone who is paid, has no pay or hasn't started", () => {
    const people = [ada, staff("e3", "Chi", { basicSalary: "" }), staff("e4", "Dayo", { hireDate: "2027-01-05" }), staff("e5", "Efe", {}, false), staff("e6", "Femi", { hireDate: "2026-12-14" })];
    const choices = staffChoices(people, "2026-12", "Salary", [{ txId: "x", reference: "PRB-1", employeeId: "e1", name: "Ada Obi", period: "2026-12", kind: "salary", date: "2026-12-01" }]);
    expect(choices.map((c) => [c.employee.name, c.blockedKind ?? null])).toEqual([["Ada Obi", "paid"], ["Chi", "no-pay"], ["Dayo", "not-started"], ["Femi", null]]);
    expect(choices[3]!.note).toMatch(/Started this month/);
  });
});

describe("saving a batch", () => {
  const issues = (partial: Partial<Parameters<typeof payrollSaveIssues>[0]> = {}) =>
    payrollSaveIssues({ id: "b1", status: "Posted", name: "Dec", details: { payPeriod: "2026-12", workingDays: "20", payFromAccountCode: "1115" }, payType: "Salary", lineItems: [lineFor(ada)], bankCodes: ["1110", "1115"], transactions: [], ...partial });
  it("needs a name, a month, a bank and staff", () => {
    expect(issues()).toEqual([]);
    expect(issues({ name: " ", details: {}, lineItems: [] })).toHaveLength(4);
    expect(issues({ status: "Draft", lineItems: [] })).toEqual([]);
  });
  it("refuses empty bonuses, deductions above pay, too many unpaid days and lines with no staff", () => {
    expect(issues({ payType: "Bonus", lineItems: [lineFor(ada, {}, settings({ payType: "Bonus" }))] })).toEqual(["Enter Ada Obi's bonus."]);
    expect(issues({ lineItems: [lineFor(ada, { loanRepayment: 900_000 })] })[0]).toMatch(/deductions take all/);
    expect(issues({ lineItems: [lineFor(ada, { unpaidDays: 21 })] })[0]).toMatch(/more unpaid days/);
    const { pay: _pay, ...noStaff } = lineFor(bola);
    expect(issues({ lineItems: [lineFor(ada), noStaff] })[0]).toMatch(/Line 2 has no staff member/);
  });
  it("offers the right buttons at each stage", () => {
    const at = (status: string, details = {}) => payrollActions("edit", { typeId: "select-for-payroll", status, details });
    expect(at("Draft")).toMatchObject({ canPost: true, canSubmit: true, locked: false });
    expect(at("Pending", { approvalStage: "awaiting-approval" })).toMatchObject({ awaitingApproval: true, locked: true, canVoid: false, canRemove: true });
    expect(at("Posted")).toMatchObject({ canVoid: true, canRemove: false, locked: true });
    expect(at("Pending")).toMatchObject({ canVoid: true, awaitingApproval: false }); // an older posted "Pending" batch
  });
});

describe("posting", () => {
  const plan = (b: TransactionRecord) => buildPostingPlan(b, { chart: CHART });
  it("posts one balanced entry with everything owed, from the chosen bank", () => {
    const b = batch({ lineItems: [lineFor(ada, { loanRepayment: 15_000 }), lineFor(bola)] });
    const p = plan(b);
    if (p.kind !== "post") throw new Error(JSON.stringify(p));
    const net = (code: string) => p.lines.filter((l) => l.accountCode === code).reduce((t, l) => t + l.debitKobo - l.creditKobo, 0) / 100;
    expect(net("6110")).toBe(1_000_000 + 90_000);
    expect(net("2240")).toBe(-129_340);
    expect(net("2245")).toBe(-162_000);
    expect(net("2246")).toBe(-15_000);
    expect(net("1430")).toBe(-15_000); // Staff Loans, added to the chart when first used
    expect(net("1115")).toBe(-(391_830 * 2 - 15_000));
    expect(net("1110")).toBe(0);
    expect(p.lines.reduce((t, l) => t + l.debitKobo - l.creditKobo, 0)).toBe(0);
    expect(p.newAccounts.map((a) => a.code)).toEqual(["1430"]);
  });
  it("refuses figures that don't add up and the same person twice", () => {
    const l = lineFor(ada);
    expect(plan(batch({ lineItems: [{ ...l, unitPriceNgn: 1 }] })).kind).toBe("error");
    expect(payrollBatchProblem([l, l])).toMatch(/twice/);
  });
  it("keeps older batches posting net pay straight from the bank", () => {
    const { pay: _pay, ...old } = lineFor(ada);
    const p = plan(batch({ status: "Pending", details: {}, lineItems: [{ ...old, unitPriceNgn: 100_000 }] }));
    expect(p.kind === "post" && p.lines.map((l) => [l.accountCode, l.debitKobo, l.creditKobo])).toEqual([["6110", 10_000_000, 0], ["1110", 0, 10_000_000]]);
  });
  it("posts nothing while waiting for approval, and counts the lines' net as money out", () => {
    const waiting = batch({ status: "Pending", details: { payPeriod: "2026-12", approvalStage: "awaiting-approval" } });
    expect(isPostingTransaction(waiting)).toBe(false);
    expect(plan(waiting).kind).toBe("skip");
    expect(cashMovement({ ...batch(), amountNgn: 1 }).outNgn).toBe(783_660);
  });
});

describe("approval on the server", () => {
  const ctx = (userId: string) => ({ userId, email: "x@y.ng", fullName: userId, workspaceId: "ws-payroll", role: "OWNER" }) as unknown as AuthorizedActorContext;
  const approve = (b: unknown, who = "u-2") => approvePayrollBatchViaBff(ctx(who), JSON.stringify({ record: b }), new Date("2026-12-23T10:00:00Z"));
  const waiting = batch({ status: "Pending", details: { payPeriod: "2026-12", approvalStage: "awaiting-approval", submittedById: "u-1" } });
  it("needs a second person once submitted", () => {
    expect(approve(waiting, "u-1")).toMatchObject({ status: 403, body: { code: "SELF_APPROVAL" } });
    expect(approve(waiting)).toMatchObject({ status: 200, body: { approvedBy: "u-2", selfApproved: false } });
    expect(approve(batch(), "u-1")).toMatchObject({ status: 200, body: { selfApproved: true } });
  });
  it("refuses other records, voided or empty batches and bad data", () => {
    expect(approve(slip({ typeId: "bills" }))).toMatchObject({ status: 422, body: { code: "NOT_A_PAYROLL_BATCH" } });
    expect(approve(batch({ status: "Voided" })).status).toBe(422);
    expect(approve(batch({ lineItems: [] })).status).toBe(422);
    expect(approve(batch({ details: {} })).status).toBe(422);
    expect(approve(null).status).toBe(400);
    expect(approvePayrollBatchViaBff(ctx("u"), "nope").status).toBe(400);
  });
});

describe("copying, the bank file and what is owed", () => {
  it("copies last month's staff at today's pay, carrying loans but not one-offs", () => {
    const last = batch({ id: "b0", reference: "PRB-2026-010", details: { payPeriod: "2026-11" }, lineItems: [lineFor(ada, { bonus: 9_000, loanRepayment: 5_000 }), lineFor(bola)] });
    expect(previousBatch([last, batch({ status: "Draft", id: "d" })], "2026-12", "Salary")?.id).toBe("b0");
    expect(previousBatch([last], "2026-11", "Salary")).toBeUndefined();
    const raised = staff("e1", "Ada Obi", { basicSalary: "350000" });
    const copy = copiedLines(last, staffChoices([raised], "2026-12", "Salary", []), settings(), "6110");
    expect(copy.lines[0]!.pay).toMatchObject({ basic: 350_000, bonus: 0, loanRepayment: 5_000 });
    expect(copy.leftOut).toEqual(["Bola Ojo"]);
  });
  it("lists transfers and names staff without a bank account", () => {
    const file = payrollBankCsv(batch());
    expect(file.csv.split("\r\n")[1]).toBe("Ada Obi,Access Bank,0123456789,391830.00,PRB-2026-011 December 2026 salaries,2026-12-23");
    expect([file.rows, file.missing]).toEqual([1, ["Bola Ojo"]]);
  });
  it("splits PAYE by state and pension by provider, with due dates", () => {
    expect(addWorkingDays("2026-12-23", 7)).toBe("2027-01-01");
    expect(remittancesDue(batch().lineItems, "2026-12-23").map((r) => [r.kind, r.payTo, r.amountNgn, r.dueDate])).toEqual([
      ["PAYE", "LIRS (Lagos State)", 64_670, "2027-01-10"],
      ["PAYE", "Ogun IRS", 64_670, "2027-01-10"],
      ["Pension", "Leadway Pensure PFA", 162_000, "2027-01-01"],
      ["NHF", "Federal Mortgage Bank (NHF)", 15_000, "2027-01-23"],
    ]);
  });
});

describe("the single payslip", () => {
  it("loads the picked person's pay and works out PAYE for each pay cycle", () => {
    const start = newPayslipDetails("2026-12-23");
    expect(computePayslip(start).gross).toBe(0);
    const monthly = { ...start, payFrequency: "Monthly", ...loadedPay(ada, { ...start, payFrequency: "Monthly" }) };
    expect(payslipPaye(monthly, ada)).toBe(64_670);
    expect(computePayslip({ ...monthly, payeTax: "64670" })).toMatchObject({ gross: 500_000, other: 50_000, employeePension: 36_000, netPay: 391_830 });
    const fortnight: Record<string, string> = { ...start, payFrequency: "Bi-Weekly", ...loadedPay(ada, { payFrequency: "Bi-Weekly" }) };
    expect(fortnight.basicSalary).toBe("138461.54");
    const bonus: Record<string, string> = { ...start, payFrequency: "Bonus / 13th Month", ...loadedPay(ada, { payFrequency: "Bonus / 13th Month" }), otherAllowances: "100000" };
    expect(bonus.basicSalary).toBe("");
    expect(payslipPaye(bonus, ada)).toBe(18_000);
  });
  it("won't pay someone already paid in a batch", () => {
    const check = (details: Record<string, string>, transactions = [batch()]) =>
      payslipSaveIssues({ recordId: "s9", status: "Posted", date: "2026-12-23", employeeName: "Ada Obi", employeeId: "e1", details: { payPeriod: "2026-12", basicSalary: "1000", housingAllowance: "", transportAllowance: "", ...details }, transactions });
    expect(check({})).toEqual(["Ada Obi has already been paid for December 2026 on PRB-2026-011."]);
    expect(check({ payFrequency: "Bonus / 13th Month" })).toEqual([]);
    expect(check({ payFrequency: "Bi-Weekly" }, [slip({ date: "2026-12-10", details: { payPeriod: "2026-12", payFrequency: "Bi-Weekly" } })])).toEqual([]);
    expect(check({ basicSalary: "" }, [])[0]).toMatch(/Enter the pay/);
  });
});
