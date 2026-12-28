/** Single payslip rules: sums, PAYE on one-offs, posting, the server's checks, email and year to date. */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import {
  copiedPayslip,
  hasTypedPay,
  loadedPay,
  newPayslipDetails,
  payCycleLabel,
  payeGap,
  payslipDue,
  payslipPaye,
  payslipSaveIssues,
  payslipYearToDate,
  previousPayslip,
  upgradedDraft,
  usualWorkingDays,
  withPeriod,
} from "@/components/transactions/payslip-rules";
import { NO_CHANGES, payRates, samePerson, staffPay } from "@/components/transactions/payroll-batch-rules";
import { approvePayrollBatchViaBff, payslipPaidTwice } from "@/lib/payroll-batch-bff";
import { emailPayslipViaBff } from "@/lib/payslip-email-bff";
import { listOutbox } from "@/lib/email";
import { writeDocument } from "@/lib/persistence";
import { buildPostingPlan, cashMovement, computePayslip, isPostingTransaction, payslipProblem, type PostingChartAccount } from "@/lib/posting-rules";
import type { AuthorizedActorContext } from "@/lib/auth-bff";

const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1115", name: "GTBank Salary Account", category: "ASSET" },
  { code: "6110", name: "Staff Salaries", category: "EXPENSE" },
];
const person = (id: string, name: string, details: Record<string, string> = {}) =>
  ({ id, module: "employees", name, code: id, isActive: true, details: { basicSalary: "300000", housingAllowance: "100000", transportAllowance: "50000", otherAllowances: "50000", lirsTaxState: "LIRS (Lagos State)", pfaName: "Leadway Pensure PFA", ...details } }) as unknown as AdminRecord;
const ada = person("e1", "Ada Obi", { email: "ada@example.ng" });
const noPay = person("e9", "Nneka Eze", { basicSalary: "", housingAllowance: "", transportAllowance: "", otherAllowances: "" });

function detailsFor(employee: AdminRecord, extra: Record<string, string> = {}): Record<string, string> {
  const start = { ...newPayslipDetails("2026-12-23"), ...extra };
  const d = { ...start, ...loadedPay(employee, start), ...extra };
  return d.payeAuto === "true" ? { ...d, payeTax: String(payslipPaye(d, employee)) } : d;
}
const slip = (partial: Partial<TransactionRecord> = {}): TransactionRecord => ({
  id: "p1", typeId: "payroll-entry", reference: "PAYSLIP-2026-001", counterparty: "Ada Obi", counterpartyId: "e1", date: "2026-12-23", dueDate: "2026-12-23", status: "Posted",
  amountNgn: 500_000, vatAmountNgn: 0, whtRatePct: 0, whtAmountNgn: 0, paymentMethod: "Bank transfer", bankOrGlAccount: "", memo: "", lineItems: [], details: detailsFor(ada), ...partial,
});
const plan = (tx: TransactionRecord) => buildPostingPlan(tx, { chart: CHART });

describe("sums and PAYE", () => {
  it("taxes a one-off bonus, overtime and unpaid days exactly as a batch does", () => {
    const changes = { ...NO_CHANGES, bonus: 1_000_000, overtime: 20_000, unpaidDays: 2, loanRepayment: 5_000 };
    const batch = staffPay(ada, changes, { payType: "Salary", rates: payRates({}), workingDays: 23 });
    const one = computePayslip(detailsFor(ada, { bonusNgn: "1000000", overtimeNgn: "20000", unpaidDays: "2", workingDays: "23", loanRepaymentNgn: "5000" }));
    expect(one).toMatchObject({ basic: batch.basic, gross: batch.gross, paye: batch.paye, employeePension: batch.employeePension, nhf: batch.nhf, netPay: batch.net });
  });
  it("takes the lower PAYE for a one-off than for a rise of the same amount", () => {
    const oneOff = payslipPaye(detailsFor(ada, { bonusNgn: "1000000" }), ada);
    const rise = payslipPaye({ ...detailsFor(ada), otherAllowances: "1050000" }, ada);
    expect(oneOff).toBeLessThan(rise);
  });
  it("knows when PAYE can't be worked out", () => {
    expect(payeGap(detailsFor(ada), ada)).toBeNull();
    expect(payeGap(detailsFor(ada, { payPeriod: "2025-12" }), ada)).toBe("before-2026");
    const bonus = { ...newPayslipDetails("2026-12-23"), payFrequency: "Bonus / 13th Month", bonusNgn: "500000" };
    expect(payeGap(bonus, noPay)).toBe("no-usual-pay");
    expect(payeGap({ ...bonus, usualMonthlyPay: "400000" }, noPay)).toBeNull();
    expect(payslipPaye({ ...bonus, usualMonthlyPay: "400000" }, noPay)).toBe(90_000); // all of it at 18%
  });
  it("moves the working days with the month and cycle unless they were typed", () => {
    const d = newPayslipDetails("2026-12-23");
    expect([d.workingDays, withPeriod(d, { payPeriod: "2026-02" }).workingDays, withPeriod(d, { payFrequency: "Every two weeks" }).workingDays]).toEqual(["23", "20", "10"]);
    expect(withPeriod({ ...d, workingDays: "21" }, { payPeriod: "2026-02" }).workingDays).toBe("21");
    expect(usualWorkingDays({ payFrequency: "Bi-Weekly" })).toBe("10");
  });
  it("reads older pay cycles and drafts without changing their figures", () => {
    expect([payCycleLabel("Bi-Weekly"), payCycleLabel(undefined), payCycleLabel("Bonus / 13th Month")]).toEqual(["Every two weeks", "Monthly", "Bonus / 13th Month"]);
    const old = { basicSalary: "200000", housingAllowance: "100000", transportAllowance: "50000", payeTax: "30000" };
    const now = upgradedDraft(old, "2026-03-28", ada);
    expect(computePayslip(now).netPay).toBe(computePayslip(old).netPay);
    expect(now).toMatchObject({ payPeriod: "2026-03", payeAuto: "false", payLoadedFor: "e1|Monthly" });
  });
  it("counts one-off amounts and typed PAYE as typed", () => {
    expect(hasTypedPay(detailsFor(ada))).toBe(false);
    for (const typed of <Record<string, string>[]>[{ payTyped: "true" }, { payeAuto: "false" }, { loanRepaymentNgn: "5" }]) expect(hasTypedPay({ ...detailsFor(ada), ...typed })).toBe(true);
  });
});

describe("posting", () => {
  it("pays from the chosen account and holds union and cooperative money until it is paid over", () => {
    const p = plan(slip({ details: detailsFor(ada, { payFromAccountCode: "1115", loanRepaymentNgn: "15000", unionDuesNgn: "2000", otherDeductionNgn: "5000", otherDeductionFor: "Cooperative" }) }));
    if (p.kind !== "post") throw new Error(JSON.stringify(p));
    const net = (code: string) => p.lines.filter((l) => l.accountCode === code).reduce((t, l) => t + l.debitKobo - l.creditKobo, 0) / 100;
    expect([net("6110"), net("1115"), net("1110"), net("1430"), net("2248")]).toEqual([545_000, -(391_830 - 22_000), 0, -15_000, -7_000]);
    expect(p.lines.reduce((t, l) => t + l.debitKobo - l.creditKobo, 0)).toBe(0);
  });
  it("keeps older payslips on the main bank, and adds no unused accounts for a bonus", () => {
    const { payFromAccountCode: _f, ...details } = detailsFor(ada, { payFrequency: "Bonus / 13th Month", bonusNgn: "100000" });
    const p = plan(slip({ details }));
    if (p.kind !== "post") throw new Error("not posted");
    expect(p.lines.find((l) => l.accountCode === "1110")?.creditKobo).toBe(8_200_000);
    expect(p.newAccounts.map((a) => a.code)).toEqual(["2240"]);
  });
  it.each([
    ["payeTax", "-5000", /PAYE tax can't be a minus/],
    ["otherAllowances", "-1", /Other allowances can't be a minus/],
    ["loanRepaymentNgn", "900000", /more than the pay/],
    ["unpaidDays", "40", /more unpaid days/],
  ])("refuses %s of %s", (key, value, message) => {
    const tx = slip({ details: { ...detailsFor(ada), [key]: value } });
    expect(payslipProblem(tx.details)).toMatch(message);
    expect(plan(tx)).toMatchObject({ kind: "error" });
  });
  it("posts nothing while waiting, but an older Pending payslip still posts", () => {
    const waiting = slip({ status: "Pending", details: { ...detailsFor(ada), approvalStage: "awaiting-approval" } });
    expect([isPostingTransaction(waiting), plan(waiting).kind, cashMovement(waiting).outNgn]).toEqual([false, "skip", 0]);
    expect(isPostingTransaction(slip({ status: "Pending" }))).toBe(true);
  });
});

describe("before it is saved", () => {
  const issues = (over: Partial<Parameters<typeof payslipSaveIssues>[0]> = {}) =>
    payslipSaveIssues({ recordId: "p2", status: "Posted", date: "2026-12-23", employeeName: "Ada Obi", employeeId: "e1", employee: ada, details: detailsFor(ada, { payFromAccountCode: "1110" }), bankCodes: ["1110"], transactions: [], ...over });
  it("passes a complete payslip and never holds up a draft", () => {
    expect(issues()).toEqual([]);
    expect(issues({ status: "Draft", employeeName: "" })).toEqual([]);
  });
  it("names what is wrong", () => {
    expect(issues({ employeeId: undefined, employee: null })[0]).toMatch(/isn't on your staff list/);
    expect(issues({ details: detailsFor(ada, { payFromAccountCode: "9999" }) })).toEqual(["Pick the account the pay leaves from."]);
    expect(issues({ transactions: [slip()] })).toEqual(["Ada Obi has already been paid for December 2026 on PAYSLIP-2026-001."]);
  });
});

describe("the server", () => {
  const ctx = (workspaceId: string, userId = "u-2") => ({ userId, email: "x@y.ng", fullName: userId, workspaceId, role: "OWNER" }) as unknown as AuthorizedActorContext;
  const approve = (record: unknown, ws = "ws-slip", who?: string) => approvePayrollBatchViaBff(ctx(ws, who), JSON.stringify({ record }), new Date("2026-12-23T10:00:00Z"));
  afterEach(() => vi.unstubAllEnvs());

  it("approves a payslip, but not by the person who submitted it", () => {
    const waiting = slip({ status: "Pending", details: { ...detailsFor(ada), approvalStage: "awaiting-approval", submittedById: "u-1" } });
    expect(approve(waiting, "ws-slip", "u-1")).toMatchObject({ status: 403, body: { code: "SELF_APPROVAL", message: expect.stringMatching(/this payslip/) } });
    expect(approve(waiting)).toMatchObject({ status: 200, body: { selfApproved: false } });
    expect(approve(slip({ counterpartyId: undefined })).status).toBe(422);
    expect(approve(slip({ details: { ...detailsFor(ada), payeTax: "-1" } })).status).toBe(422);
  });
  it("refuses to pay the same month twice, on approval and on posting", () => {
    writeDocument("records:transactions:ws-twice", [slip()]);
    const second = slip({ id: "p2", reference: "PAYSLIP-2026-002" });
    expect(approve(second, "ws-twice")).toMatchObject({ status: 409, body: { code: "ALREADY_PAID" } });
    expect(payslipPaidTwice("ws-twice", second)).toMatch(/already been paid for December 2026/);
    expect(payslipPaidTwice("ws-twice", slip())).toBeNull(); // itself
    expect(payslipPaidTwice("ws-twice", { ...second, status: "Draft" })).toBeNull();
    expect(payslipPaidTwice("ws-twice", { ...second, details: { basicSalary: "1" } })).toBeNull(); // older style
  });
  it("emails the payslip to the address on the staff record only", async () => {
    const send = (id: string) => emailPayslipViaBff(ctx("ws-mail"), JSON.stringify({ transactionId: id, to: "someone@else.ng" }));
    writeDocument("records:transactions:ws-mail", [slip(), slip({ id: "d", status: "Draft" }), slip({ id: "n", counterparty: "Ada Obi", counterpartyId: "gone" })]);
    writeDocument("records:admin-records:ws-mail", [ada]);
    expect(await send("p1")).toMatchObject({ status: 200, body: { sentTo: "ada@example.ng" } });
    const mail = listOutbox().find((m) => m.to === "ada@example.ng")!;
    expect(mail.subject).not.toMatch(/₦/);
    expect(mail.text).toContain("Net pay: ₦391,830.00.");
    expect((await send("d")).status).toBe(422);
    expect(await send("n")).toMatchObject({ status: 422, body: { code: "NO_EMPLOYEE_EMAIL" } });
    expect((await send("missing")).status).toBe(404);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RESEND_API_KEY", "");
    expect(await send("p1")).toMatchObject({ status: 503, body: { code: "EMAIL_NOT_CONFIGURED" } });
  });
});

describe("copying, what is owed and the year so far", () => {
  it("finds the last payslip of the same kind and carries regular deductions only", () => {
    const last = slip({ id: "p0", date: "2026-11-28", details: { ...detailsFor(ada, { loanRepaymentNgn: "10000", bonusNgn: "7" }), payPeriod: "2026-11" } });
    const who = { id: "new", employeeId: "e1", name: "Ada Obi", payFrequency: "Monthly" };
    expect(previousPayslip([last, slip({ id: "v", status: "Voided" })], who)?.id).toBe("p0");
    expect(previousPayslip([last], { ...who, payFrequency: "Bonus / 13th Month" })).toBeUndefined();
    expect(copiedPayslip(last, person("e1", "Ada Obi", { basicSalary: "350000" }), detailsFor(ada))).toMatchObject({ basicSalary: "350000", loanRepaymentNgn: "10000", bonusNgn: "", payeAuto: "true" });
    expect(copiedPayslip(last, noPay, detailsFor(noPay)).basicSalary).toBe("300000");
  });
  it("lists what to pay over, to whom and by when", () => {
    expect(payslipDue(detailsFor(ada, { unionDuesNgn: "2000" }), "2026-12-23").map((r) => [r.kind, r.payTo, r.amountNgn, r.dueDate])).toEqual([
      ["PAYE", "LIRS (Lagos State)", 64_670, "2027-01-10"],
      ["Pension", "Leadway Pensure PFA", 81_000, "2027-01-01"],
      ["NHF", "Federal Mortgage Bank (NHF)", 7_500, "2027-01-23"],
      ["Union dues", "Their union", 2_000, ""],
    ]);
  });
  it("adds up the year to this payslip, batches included, one person only", () => {
    const pay = staffPay(ada, NO_CHANGES, { payType: "Salary", rates: payRates({}), workingDays: 22 });
    const batch = slip({ id: "b", typeId: "select-for-payroll", date: "2026-10-28", counterparty: "October", lineItems: [{ id: "l", description: "Ada Obi", accountCode: "6110", quantity: 1, unitPriceNgn: pay.net, vatApplicable: false, selected: true, pay }] });
    const others = [batch, slip({ id: "p0", date: "2026-11-28" }), slip({ id: "x", counterpartyId: "e2" }), slip({ id: "v", status: "Voided" }), slip({ id: "y", date: "2025-12-28" }), slip({ id: "z", date: "2026-12-30" })];
    expect(payslipYearToDate(slip(), [...others, slip()])).toMatchObject({ year: "2026", gross: 1_500_000, paye: 194_010, net: 1_175_490 });
  });
  it("tells namesakes apart by staff record, and matches older payslips by name", () => {
    expect(samePerson({ employeeId: "e1", name: "Ada Obi" }, { employeeId: "e2", name: "Ada Obi" })).toBe(false);
    expect(samePerson({ name: "Ada Obi — Accountant" }, { employeeId: "e1", name: "ada obi" })).toBe(true);
  });
});
