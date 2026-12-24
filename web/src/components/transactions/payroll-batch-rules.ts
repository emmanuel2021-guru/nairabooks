/**
 * Paying staff in a batch: who can be paid, what each person gets, who has been paid already,
 * what the batch needs before it is saved, its buttons, the bank file and what is owed to the
 * tax office, pension providers and NHF. Pure. PAYE: lib/paye-rules.ts; posting:
 * lib/payroll-batch-posting.ts; state: usePayrollBatchEditor.ts.
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { employeePay, type EmployeePay } from "@/components/admin/employee-rules";
import { documentActions, addMonths, type DocumentActions } from "@/components/transactions/invoice-rules";
import { csvCell } from "@/components/transactions/payment-run-rules";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { payeForPeriod, type TaxablePay } from "@/lib/paye-rules";
import {
  isPayrollAwaitingApproval,
  payrollBatchProblem,
  staffPayLines,
  type PayrollLinePay,
} from "@/lib/payroll-batch-posting";
import { roundNaira, toAmount } from "@/lib/posting-rules";

type Details = Readonly<Record<string, string>>;

// ---------------------------------------------------------------------------------------
// Pay period and pay type
// ---------------------------------------------------------------------------------------

export const PAY_TYPES = ["Salary", "Bonus"] as const;
export type PayType = (typeof PAY_TYPES)[number];

/** Older batches say "Monthly Salary Prep" and "Mid-Month Bonus Run". */
export function payTypeOf(method: string | undefined): PayType {
  return /bonus/i.test(method ?? "") ? "Bonus" : "Salary";
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-12" from "2026-12" or the older typed "October 2026"; null when it isn't a month. */
export function periodKey(value: string | undefined): string | null {
  const v = (value ?? "").trim();
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) return v;
  const m = v.match(/^([a-z]+)\s+(\d{4})$/i);
  const month = m ? MONTHS.findIndex((n) => n.toLowerCase().startsWith(m[1]!.toLowerCase()) && m[1]!.length >= 3) : -1;
  return m && month >= 0 ? `${m[2]}-${String(month + 1).padStart(2, "0")}` : null;
}

export function periodLabel(value: string | undefined): string {
  const key = periodKey(value);
  if (!key) return (value ?? "").trim();
  return `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}`;
}

/** Months offered: a year back to three months ahead, newest first, plus the one already saved. */
export function periodOptions(todayIso: string, saved?: string): string[] {
  const out: string[] = [];
  for (let i = 3; i >= -12; i--) out.push(addMonths(`${todayIso.slice(0, 7)}-01`, i).slice(0, 7));
  const key = periodKey(saved);
  return key && !out.includes(key) ? [...out, key].sort().reverse() : out;
}

export function batchName(period: string, type: PayType): string {
  return `${periodLabel(period)} ${type === "Bonus" ? "bonus" : "salaries"}`;
}

/** Mondays to Fridays in the month (public holidays aren't taken off). */
export function weekdaysInMonth(period: string): number {
  const key = periodKey(period);
  if (!key) return 22;
  const [y, m] = key.split("-").map(Number) as [number, number];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let n = 0;
  for (let d = 1; d <= days; d++) {
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

// ---------------------------------------------------------------------------------------
// One person's pay
// ---------------------------------------------------------------------------------------

export interface PayRates {
  readonly pensionEmployeePct: number;
  readonly pensionEmployerPct: number;
  readonly nhfPct: number;
  readonly nsitfPct: number;
}

/** The rates kept on the batch (payslipRuleDetails), else the statutory ones. */
export function payRates(details: Details): PayRates {
  const pct = (key: string, statutory: number) => {
    const n = Number(details[key]?.trim() || statutory);
    return Number.isFinite(n) && n >= 0 && n <= 100 ? n : statutory;
  };
  return {
    pensionEmployeePct: pct("pensionEmployeePct", 8),
    pensionEmployerPct: pct("pensionEmployerPct", 10),
    nhfPct: pct("nhfEmployeePct", 2.5),
    nsitfPct: pct("nsitfEmployerPct", 0),
  };
}

/** What can be changed for one person on one batch. */
export interface PayChanges {
  readonly bonus: number;
  readonly overtime: number;
  readonly unpaidDays: number;
  readonly loanRepayment: number;
  readonly payeOverride?: number;
}

export const NO_CHANGES: PayChanges = { bonus: 0, overtime: 0, unpaidDays: 0, loanRepayment: 0 };

const pctOf = (n: number, pct: number) => roundNaira((n * pct) / 100);

function taxable(pay: Pick<EmployeePay, "basic" | "pensionable" | "gross">, rates: PayRates): TaxablePay {
  return { gross: pay.gross, pension: pctOf(pay.pensionable, rates.pensionEmployeePct), nhf: pctOf(pay.basic, rates.nhfPct) };
}

export interface PaySettings {
  readonly payType: PayType;
  readonly rates: PayRates;
  readonly workingDays: number;
}

export function staffPay(employee: AdminRecord, changes: PayChanges, settings: PaySettings): PayrollLinePay {
  const d = employee.details ?? {};
  const usual = employeePay(d);
  const { rates, payType } = settings;
  const bonusRun = payType === "Bonus";
  const unpaidDays = bonusRun ? 0 : Math.max(0, changes.unpaidDays);
  const days = Math.max(1, settings.workingDays);
  // A bonus run pays the bonus on its own; salary is paid less any unpaid days.
  const share = bonusRun ? 0 : Math.max(0, days - unpaidDays) / days;
  const basic = roundNaira(usual.basic * share);
  const housing = roundNaira(usual.housing * share);
  const transport = roundNaira(usual.transport * share);
  const other = roundNaira(usual.other * share);
  const bonus = roundNaira(Math.max(0, changes.bonus));
  const overtime = bonusRun ? 0 : roundNaira(Math.max(0, changes.overtime));
  const loanRepayment = roundNaira(Math.max(0, changes.loanRepayment));
  const pensionable = roundNaira(basic + housing + transport);
  const gross = roundNaira(pensionable + other + bonus + overtime);
  const paid = taxable({ basic, pensionable, gross }, rates);
  const paye =
    changes.payeOverride !== undefined
      ? roundNaira(Math.max(0, changes.payeOverride))
      : payeForPeriod({ usual: taxable(usual, rates), paid, onTop: bonusRun, annualRentNgn: toAmount(d.annualRent ?? 0) });
  return {
    employeeId: employee.id,
    staffCode: employee.code,
    basic,
    housing,
    transport,
    other,
    bonus,
    overtime,
    unpaidDays,
    loanRepayment,
    ...(changes.payeOverride !== undefined ? { payeOverride: paye } : {}),
    gross,
    employeePension: paid.pension,
    employerPension: pctOf(pensionable, rates.pensionEmployerPct),
    nhf: paid.nhf,
    nsitf: pctOf(gross, rates.nsitfPct),
    paye,
    net: roundNaira(gross - paid.pension - paid.nhf - paye - loanRepayment),
    jobTitle: d.jobTitle?.trim() ?? "",
    department: d.department?.trim() ?? "",
    bankName: d.salaryBankName?.trim() ?? "",
    accountNumber: (d.salaryAccountNumber ?? "").replace(/\s/g, ""),
    pfaName: d.pfaName?.trim() ?? "",
    rsaPin: d.rsaPin?.trim() ?? "",
    taxState: d.lirsTaxState?.trim() ?? "",
    taxId: d.taxId?.trim() ?? "",
  };
}

export function changesOf(pay: PayrollLinePay): PayChanges {
  return {
    bonus: pay.bonus,
    overtime: pay.overtime,
    unpaidDays: pay.unpaidDays,
    loanRepayment: pay.loanRepayment,
    ...(pay.payeOverride !== undefined ? { payeOverride: pay.payeOverride } : {}),
  };
}

export function staffLine(
  employee: AdminRecord,
  changes: PayChanges,
  settings: PaySettings,
  accountCode: string,
): TransactionLineItem {
  const pay = staffPay(employee, changes, settings);
  return {
    id: `staff-${employee.id}`,
    description: employee.name,
    accountCode,
    quantity: 1,
    unitPriceNgn: Math.max(0, pay.net),
    vatApplicable: false,
    selected: true,
    pay,
  };
}

/** Lines worked out again from today's staff records. Someone no longer in Admin keeps their figures. */
export function refreshedLines(
  lines: readonly TransactionLineItem[],
  employees: readonly AdminRecord[],
  settings: PaySettings,
): TransactionLineItem[] {
  return lines.map((l) => {
    const employee = l.pay ? employees.find((e) => e.id === l.pay!.employeeId) : undefined;
    return l.pay && employee ? { ...staffLine(employee, changesOf(l.pay), settings, l.accountCode), id: l.id } : l;
  });
}

// ---------------------------------------------------------------------------------------
// Paid already
// ---------------------------------------------------------------------------------------

type PaidRecord = Pick<TransactionRecord, "id" | "typeId" | "reference" | "status" | "date" | "counterparty" | "counterpartyId" | "paymentMethod" | "details" | "lineItems">;

export interface PaidStaff {
  readonly txId: string;
  readonly reference: string;
  readonly employeeId?: string;
  readonly name: string;
  readonly period: string;
  readonly kind: "salary" | "fortnight" | "bonus";
  readonly date: string;
}

/** What a single payslip pays. Older ones say "Bi-Weekly" where new ones say "Every two weeks". */
export function payslipKind(payFrequency: string | undefined): PaidStaff["kind"] {
  const cycle = payFrequency ?? "";
  return /bonus/i.test(cycle) ? "bonus" : /bi-?weekly|two weeks/i.test(cycle) ? "fortnight" : "salary";
}

const cleanName = (n: string) => n.split("—")[0]!.trim().toLowerCase();

/** The same person: by staff record when both have one, else by name (without a job title after a dash). */
export function samePerson(
  a: { readonly employeeId?: string; readonly name: string },
  b: { readonly employeeId?: string; readonly name: string },
): boolean {
  return a.employeeId && b.employeeId ? a.employeeId === b.employeeId : cleanName(a.name) === cleanName(b.name);
}

/** Everyone paid, or waiting to be paid, on batches and single payslips. Drafts and voided ones don't count. */
export function paidStaff(transactions: readonly PaidRecord[], exceptId?: string): PaidStaff[] {
  const out: PaidStaff[] = [];
  for (const t of transactions) {
    if (t.id === exceptId || t.status === "Draft" || t.status === "Voided") continue;
    const base = { txId: t.id, reference: t.reference, date: t.date, period: periodKey(t.details?.payPeriod) ?? t.date.slice(0, 7) };
    if (t.typeId === "payroll-entry") {
      out.push({
        ...base,
        ...(t.counterpartyId ? { employeeId: t.counterpartyId } : {}),
        name: t.counterparty,
        kind: payslipKind(t.details?.payFrequency),
      });
    } else if (t.typeId === "select-for-payroll") {
      const kind = payTypeOf(t.paymentMethod) === "Bonus" ? "bonus" : "salary";
      for (const l of staffPayLines(t.lineItems)) {
        out.push({ ...base, employeeId: l.pay.employeeId, name: l.description, kind });
      }
    }
  }
  return out;
}

/** The record that already pays this person's salary for the period, if there is one. */
export function alreadyPaid(
  who: { readonly employeeId?: string; readonly name: string; readonly period: string; readonly kind: PaidStaff["kind"]; readonly date?: string },
  paid: readonly PaidStaff[],
): PaidStaff | undefined {
  // Bonuses can be paid more than once; two fortnights fit in a month if they are on different days.
  if (who.kind === "bonus") return undefined;
  return paid.find((p) => {
    if (p.kind === "bonus" || p.period !== who.period) return false;
    return samePerson(p, who) && !(p.kind === "fortnight" && who.kind === "fortnight" && p.date !== who.date);
  });
}

/** Staff on this batch whose salary for the period is on another record. */
export function doublePaid(
  batch: { readonly id?: string; readonly period: string; readonly payType: PayType; readonly lineItems: readonly TransactionLineItem[] },
  transactions: readonly PaidRecord[],
): string[] {
  if (batch.payType === "Bonus") return [];
  const paid = paidStaff(transactions, batch.id);
  return staffPayLines(batch.lineItems).flatMap((l) => {
    const hit = alreadyPaid({ employeeId: l.pay.employeeId, name: l.description, period: batch.period, kind: "salary" }, paid);
    return hit ? [`${l.description} has already been paid for ${periodLabel(batch.period)} on ${hit.reference}.`] : [];
  });
}

// ---------------------------------------------------------------------------------------
// Who can be ticked
// ---------------------------------------------------------------------------------------

export interface StaffChoice {
  readonly employee: AdminRecord;
  /** Why they can't be ticked, or null. */
  readonly blocked: string | null;
  readonly blockedKind?: "no-pay" | "paid" | "not-started";
  readonly note: string | null;
}

export function staffChoices(
  employees: readonly AdminRecord[],
  period: string,
  payType: PayType,
  paid: readonly PaidStaff[],
): StaffChoice[] {
  return employees
    .filter((e) => e.isActive)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((employee): StaffChoice => {
      const started = employee.details?.hireDate?.trim() ?? "";
      if (started && started.slice(0, 7) > period) {
        return { employee, blocked: `Starts work after ${periodLabel(period)}.`, blockedKind: "not-started", note: null };
      }
      if (employeePay(employee.details ?? {}).basic <= 0) {
        return { employee, blocked: "No monthly pay in Admin yet.", blockedKind: "no-pay", note: null };
      }
      const hit = alreadyPaid({ employeeId: employee.id, name: employee.name, period, kind: payType === "Bonus" ? "bonus" : "salary" }, paid);
      if (hit) return { employee, blocked: `Already paid on ${hit.reference}.`, blockedKind: "paid", note: null };
      const midMonth = started.slice(0, 7) === period && Number(started.slice(8, 10)) > 1;
      return {
        employee,
        blocked: null,
        note: midMonth && payType === "Salary" ? "Started this month: enter the days before they started as unpaid days." : null,
      };
    });
}

// ---------------------------------------------------------------------------------------
// Copying last month
// ---------------------------------------------------------------------------------------

/** The latest batch of this kind, before the period, that names its staff. */
export function previousBatch(
  transactions: readonly TransactionRecord[],
  period: string,
  payType: PayType,
  exceptId?: string,
): TransactionRecord | undefined {
  const of = (t: TransactionRecord) => periodKey(t.details?.payPeriod) ?? t.date.slice(0, 7);
  return transactions
    .filter(
      (t) =>
        t.typeId === "select-for-payroll" &&
        t.id !== exceptId &&
        t.status !== "Draft" &&
        t.status !== "Voided" &&
        payTypeOf(t.paymentMethod) === payType &&
        of(t) < period &&
        staffPayLines(t.lineItems).length > 0,
    )
    .sort((a, b) => of(b).localeCompare(of(a)) || b.date.localeCompare(a.date))[0];
}

/**
 * Last batch's staff at today's pay. Loan repayments carry on; bonuses, overtime, unpaid days and
 * typed PAYE were for that month only (a bonus run keeps its amounts, or it would be empty).
 */
export function copiedLines(
  source: TransactionRecord,
  choices: readonly StaffChoice[],
  settings: PaySettings,
  accountCode: string,
): { readonly lines: TransactionLineItem[]; readonly leftOut: string[] } {
  const lines: TransactionLineItem[] = [];
  const leftOut: string[] = [];
  for (const l of staffPayLines(source.lineItems)) {
    const choice = choices.find((c) => c.employee.id === l.pay.employeeId);
    if (!choice || choice.blocked) {
      leftOut.push(l.description);
      continue;
    }
    const changes =
      settings.payType === "Bonus" ? { ...NO_CHANGES, bonus: l.pay.bonus } : { ...NO_CHANGES, loanRepayment: l.pay.loanRepayment };
    lines.push(staffLine(choice.employee, changes, settings, accountCode));
  }
  return { lines, leftOut };
}

// ---------------------------------------------------------------------------------------
// What a batch needs, and its buttons
// ---------------------------------------------------------------------------------------

export function payrollSaveIssues(input: {
  readonly id: string;
  readonly status: string;
  readonly name: string;
  readonly details: Details;
  readonly payType: PayType;
  readonly lineItems: readonly TransactionLineItem[];
  readonly bankCodes: readonly string[];
  readonly transactions: readonly PaidRecord[];
}): string[] {
  const issues: string[] = [];
  if (!input.name.trim()) issues.push("Give the batch a name.");
  const period = periodKey(input.details.payPeriod);
  if (!period) issues.push("Pick the month the pay is for.");
  if (input.status === "Draft" || input.status === "Voided") return issues;

  const staff = staffPayLines(input.lineItems);
  if (staff.length === 0) issues.push("Tick at least one staff member to pay.");
  const from = input.details.payFromAccountCode ?? "";
  if (input.bankCodes.length > 0 && !input.bankCodes.includes(from)) issues.push("Pick the bank account the pay leaves from.");
  const days = Number(input.details.workingDays);
  for (const l of staff) {
    if (l.pay.unpaidDays > 0 && l.pay.unpaidDays > days) {
      issues.push(`${l.description} has more unpaid days than the ${days} working days in the month.`);
    } else if (l.pay.gross <= 0) {
      issues.push(input.payType === "Bonus" ? `Enter ${l.description}'s bonus.` : `${l.description} has no pay for this month.`);
    } else if (l.pay.net <= 0) {
      issues.push(`${l.description}'s deductions take all of their pay. Lower the loan repayment or unpaid days.`);
    }
  }
  if (issues.length === 0 && staff.length > 0) {
    const problem = payrollBatchProblem(input.lineItems);
    if (problem) issues.push(problem);
  }
  if (period) issues.push(...doublePaid({ id: input.id, period, payType: input.payType, lineItems: input.lineItems }, input.transactions));
  return issues;
}

export interface PayrollActions extends DocumentActions {
  readonly awaitingApproval: boolean;
  readonly canSubmit: boolean;
}

/**
 * New or draft: Save draft, Submit for approval or Post. Waiting for approval: approve, send back
 * or remove, with the boxes locked so what was submitted is what gets approved. Posted: Void only.
 */
export function payrollActions(
  mode: "create" | "edit",
  record: { readonly typeId: string; readonly status: string; readonly details?: Details },
): PayrollActions {
  if (mode === "edit" && isPayrollAwaitingApproval(record)) {
    return {
      canSaveDraft: false,
      canPost: false,
      canSaveChanges: false,
      canVoid: false,
      canRemove: true,
      locked: true,
      awaitingApproval: true,
      canSubmit: false,
    };
  }
  const base = documentActions(mode, record.status, { lockPosted: true });
  return { ...base, awaitingApproval: false, canSubmit: base.canPost };
}

// ---------------------------------------------------------------------------------------
// Bank file and remittances
// ---------------------------------------------------------------------------------------

/** One transfer per person for the bank's bulk upload. People without a full bank account are listed, not included. */
export function payrollBankCsv(batch: Pick<TransactionRecord, "reference" | "date" | "counterparty" | "lineItems">): {
  readonly csv: string;
  readonly rows: number;
  readonly missing: readonly string[];
} {
  const rows: string[][] = [];
  const missing: string[] = [];
  for (const l of staffPayLines(batch.lineItems)) {
    if (!l.pay.bankName || !/^\d{10}$/.test(l.pay.accountNumber)) {
      missing.push(l.description);
      continue;
    }
    rows.push([
      l.description,
      l.pay.bankName,
      l.pay.accountNumber,
      l.pay.net.toFixed(2),
      `${batch.reference} ${batch.counterparty}`.slice(0, 100),
      batch.date,
    ]);
  }
  const header = ["Beneficiary name", "Bank", "Account number", "Amount (NGN)", "Narration", "Payment date"];
  return { csv: [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n"), rows: rows.length, missing };
}

/** The date `days` working days (Monday to Friday) after a date. */
export function addWorkingDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  for (let left = days; left > 0; ) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}

export interface RemittanceDue {
  readonly kind: "PAYE" | "Pension" | "NHF" | "NSITF";
  readonly payTo: string;
  readonly staff: number;
  readonly amountNgn: number;
  /** Blank when the body sets its own date. */
  readonly dueDate: string;
  readonly missing: boolean;
}

/** What the batch leaves owing, by who it is paid to and when. */
export function remittancesDue(lines: readonly TransactionLineItem[], payDate: string): RemittanceDue[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(payDate)) return [];
  const staff = staffPayLines(lines);
  const group = (
    kind: RemittanceDue["kind"],
    amountOf: (p: PayrollLinePay) => number,
    payTo: (p: PayrollLinePay) => string,
    whenMissing: string,
    dueDate: string,
  ): RemittanceDue[] => {
    const by = new Map<string, { staff: number; amount: number }>();
    for (const { pay } of staff) {
      const amount = amountOf(pay);
      if (amount <= 0) continue;
      const g = by.get(payTo(pay)) ?? { staff: 0, amount: 0 };
      by.set(payTo(pay), { staff: g.staff + 1, amount: g.amount + amount });
    }
    return [...by.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([to, g]) => ({ kind, payTo: to || whenMissing, staff: g.staff, amountNgn: roundNaira(g.amount), dueDate, missing: !to }));
  };
  const nextMonth = addMonths(`${payDate.slice(0, 7)}-01`, 1).slice(0, 7);
  return [
    ...group("PAYE", (p) => p.paye, (p) => p.taxState, "No state set in Admin", `${nextMonth}-10`),
    ...group("Pension", (p) => p.employeePension + p.employerPension, (p) => p.pfaName, "No pension provider set in Admin", addWorkingDays(payDate, 7)),
    ...group("NHF", (p) => p.nhf, () => "Federal Mortgage Bank (NHF)", "", addMonths(payDate, 1)),
    ...group("NSITF", (p) => p.nsitf, () => "NSITF", "", ""),
  ];
}

export function remittancesCsv(rows: readonly RemittanceDue[]): string {
  const header = ["What", "Pay to", "Staff", "Amount (NGN)", "Due by"];
  return [header, ...rows.map((r) => [r.kind, r.payTo, String(r.staff), r.amountNgn.toFixed(2), r.dueDate || "As set by NSITF"])]
    .map((r) => r.map(csvCell).join(","))
    .join("\r\n");
}
