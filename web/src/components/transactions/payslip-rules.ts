/**
 * The single payslip: loading the picked employee's pay, working out PAYE, what it needs before it
 * posts, copying the last one, what is owed afterwards, and totals for the year. Pure. State:
 * usePayslipEditor.ts; sums and posting: computePayslip / payslipProblem in lib/posting-rules.ts.
 * Payslips saved before this keep the figures they were saved with.
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { employeePay } from "@/components/admin/employee-rules";
import {
  alreadyPaid,
  paidStaff,
  payRates,
  payslipKind,
  periodKey,
  periodLabel,
  remittancesDue,
  samePerson,
  weekdaysInMonth,
  type PaidStaff,
  type RemittanceDue,
} from "@/components/transactions/payroll-batch-rules";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { payeForPeriod } from "@/lib/paye-rules";
import { staffPayLines, type PayrollLinePay } from "@/lib/payroll-batch-posting";
import { PAYSLIP_ROUNDING_KEY, computePayslip, isPostingTransaction, payslipProblem, roundNaira, toAmount } from "@/lib/posting-rules";

type Details = Readonly<Record<string, string>>;

// ---------------------------------------------------------------------------------------
// How often they are paid
// ---------------------------------------------------------------------------------------

export const PAY_CYCLES = ["Monthly", "Every two weeks", "Bonus / 13th Month"] as const;

/** The pay cycle in today's words: older payslips say "Bi-Weekly". */
export function payCycleLabel(payFrequency: string | undefined): string {
  if (payslipKind(payFrequency) === "fortnight") return "Every two weeks";
  return payFrequency?.trim() || "Monthly";
}

const isBonus = (d: Details) => payslipKind(d.payFrequency) === "bonus";
const periodsPerYear = (d: Details) => (payslipKind(d.payFrequency) === "fortnight" ? 26 : 12);

/** Working days unpaid days are taken from: the month's weekdays, or ten in two weeks. */
export function usualWorkingDays(d: Details): string {
  return payslipKind(d.payFrequency) === "fortnight" ? "10" : String(weekdaysInMonth(d.payPeriod ?? ""));
}

/** A change to the month or cycle, moving the working days with it unless they were typed by hand. */
export function withPeriod(d: Details, change: { readonly payPeriod?: string; readonly payFrequency?: string }): Record<string, string> {
  const next: Record<string, string> = { ...d, ...change };
  if (!d.workingDays || d.workingDays === usualWorkingDays(d)) next.workingDays = usualWorkingDays(next);
  return next;
}

// ---------------------------------------------------------------------------------------
// Starting, loading and keeping typed pay
// ---------------------------------------------------------------------------------------

/** Amounts for this payslip only. They belong to the person, so they go when the pay is loaded again. */
const ONE_OFFS = {
  bonusNgn: "",
  overtimeNgn: "",
  unpaidDays: "",
  loanRepaymentNgn: "",
  unionDuesNgn: "",
  otherDeductionNgn: "",
  otherDeductionFor: "",
  usualMonthlyPay: "",
};

const PAY_BOXES = ["basicSalary", "housingAllowance", "transportAllowance", "otherAllowances"] as const;

/** A new payslip starts blank, for this month, with PAYE worked out as pay is entered. */
export function newPayslipDetails(todayIso: string): Record<string, string> {
  return withPeriod(
    {
      basicSalary: "",
      housingAllowance: "",
      transportAllowance: "",
      otherAllowances: "",
      payeTax: "",
      payeAuto: "true",
      payFrequency: "Monthly",
      [PAYSLIP_ROUNDING_KEY]: "kobo",
    },
    { payPeriod: todayIso.slice(0, 7) },
  );
}

export const isNewStylePayslip = (d: Details) => d[PAYSLIP_ROUNDING_KEY] === "kobo";

/** An older draft brought up to date with its figures (and its PAYE) kept as they were typed. */
export function upgradedDraft(d: Details, dateIso: string, employee: Pick<AdminRecord, "id"> | null): Record<string, string> {
  const slip = computePayslip(d);
  const next: Record<string, string> = {
    ...d,
    basicSalary: String(slip.basic),
    housingAllowance: String(slip.housing),
    transportAllowance: String(slip.transport),
    otherAllowances: String(slip.other),
    payeTax: String(slip.paye),
    payeAuto: "false",
    payTyped: "true",
    payFrequency: payCycleLabel(d.payFrequency),
    [PAYSLIP_ROUNDING_KEY]: "kobo",
  };
  if (employee) next.payLoadedFor = payslipLoadKey(employee, next);
  return withPeriod(next, { payPeriod: periodKey(d.payPeriod) ?? dateIso.slice(0, 7) });
}

/** Which employee and pay cycle the pay on the slip was loaded for. */
export function payslipLoadKey(employee: Pick<AdminRecord, "id">, details: Details): string {
  return `${employee.id}|${details.payFrequency ?? "Monthly"}`;
}

/** The employee's pay for one cycle: a month's, two weeks' worth, or blank for a bonus. */
export function loadedPay(employee: AdminRecord, details: Details): Record<string, string> {
  const d = employee.details ?? {};
  const pay = employeePay(d);
  const share = 12 / periodsPerYear(details);
  const text = (n: number) => (isBonus(details) || n <= 0 ? "" : String(roundNaira(n * share)));
  return {
    ...ONE_OFFS,
    basicSalary: text(pay.basic),
    housingAllowance: text(pay.housing),
    transportAllowance: text(pay.transport),
    otherAllowances: text(pay.other),
    ...personDetails(employee),
    payeAuto: "true",
    payTyped: "",
    payLoadedFor: payslipLoadKey(employee, details),
  };
}

/** What PAYE and the amounts owed need from the staff record, kept on the payslip. */
function personDetails(employee: AdminRecord): Record<string, string> {
  const d = employee.details ?? {};
  return {
    annualRent: String(toAmount(d.annualRent ?? 0) || ""),
    pfaName: d.pfaName?.trim() ?? "",
    taxState: d.lirsTaxState?.trim() ?? "",
  };
}

/** No pay, for when nobody from the staff list is picked. */
export function blankPay(): Record<string, string> {
  return {
    ...ONE_OFFS,
    ...Object.fromEntries(PAY_BOXES.map((k) => [k, ""])),
    annualRent: "",
    pfaName: "",
    taxState: "",
    payeAuto: "true",
    payTyped: "",
    payLoadedFor: "",
  };
}

/** Someone typed on this payslip, so loading pay over it would lose their work. */
export function hasTypedPay(d: Details): boolean {
  return (
    d.payTyped === "true" ||
    (d.payeAuto !== undefined && d.payeAuto !== "true") ||
    Object.keys(ONE_OFFS).some((k) => toAmount(d[k] ?? 0) !== 0)
  );
}

/** Keep what was typed, for the person and cycle now picked. */
export function keepTypedPay(d: Details, employee: AdminRecord): Record<string, string> {
  return { ...d, ...personDetails(employee), payTyped: "true", payLoadedFor: payslipLoadKey(employee, d) };
}

// ---------------------------------------------------------------------------------------
// PAYE
// ---------------------------------------------------------------------------------------

/** What a bonus is taxed on top of: the pay in Admin, else the usual monthly pay typed on the slip. */
function usualMonth(details: Details, employee: AdminRecord | null) {
  const usual = employeePay(employee?.details ?? {});
  const rates = payRates(details);
  if (usual.gross > 0) {
    return {
      gross: usual.gross,
      pension: roundNaira((usual.pensionable * rates.pensionEmployeePct) / 100),
      nhf: roundNaira((usual.basic * rates.nhfPct) / 100),
    };
  }
  // Only one figure is known, so no pension or NHF is taken off it before tax.
  return { gross: Math.max(0, toAmount(details.usualMonthlyPay ?? 0)), pension: 0, nhf: 0 };
}

export type PayeGap = "before-2026" | "no-usual-pay";

/** Why the PAYE can't be worked out and has to be typed, or null when it can. */
export function payeGap(details: Details, employee: AdminRecord | null): PayeGap | null {
  const period = periodKey(details.payPeriod);
  if (period && period < "2026-01") return "before-2026";
  return isBonus(details) && usualMonth(details, employee).gross <= 0 ? "no-usual-pay" : null;
}

export function payslipPaye(details: Details, employee: AdminRecord | null): number {
  const taxable = (d: Details) => {
    const slip = computePayslip({ ...d, payeTax: "0" });
    return { gross: slip.gross, pension: slip.employeePension, nhf: slip.nhf };
  };
  const paid = taxable(details);
  const annualRentNgn = toAmount(details.annualRent ?? 0);
  // A bonus is taxed on top of the employee's usual year.
  if (isBonus(details)) return payeForPeriod({ usual: usualMonth(details, employee), paid, onTop: true, annualRentNgn });
  // A one-off bonus, overtime or unpaid day is taxed once, not as if it came every period.
  const usual = taxable({ ...details, bonusNgn: "", overtimeNgn: "", unpaidDays: "" });
  return payeForPeriod({ usual, paid, annualRentNgn, periodsPerYear: periodsPerYear(details) });
}

// ---------------------------------------------------------------------------------------
// What it needs before it is saved
// ---------------------------------------------------------------------------------------

export function payslipSaveIssues(input: {
  readonly recordId: string;
  readonly status: string;
  readonly date: string;
  readonly employeeName: string;
  readonly employeeId?: string;
  /** Their staff record: says whether the PAYE on a bonus can be worked out. */
  readonly employee?: AdminRecord | null;
  readonly details: Details;
  readonly bankCodes?: readonly string[];
  readonly transactions: readonly TransactionRecord[];
}): string[] {
  const { details } = input;
  if (input.status === "Draft" || input.status === "Voided") return [];
  const issues: string[] = [];
  const name = input.employeeName.trim();
  if (!name) issues.push("Pick the staff member this payslip is for.");
  else if (!input.employeeId) {
    issues.push(`${name} isn't on your staff list. Pick someone from the list, or add them in Admin → Employees first.`);
  }
  if (input.employee && details.payLoadedFor !== payslipLoadKey(input.employee, details)) {
    issues.push(`The pay wasn't entered for ${name}. Choose whether to use ${name}'s pay or keep what you typed.`);
  }
  const period = periodKey(details.payPeriod);
  if (!period) issues.push("Pick the month the pay is for.");
  const from = details.payFromAccountCode ?? "";
  if (input.bankCodes && input.bankCodes.length > 0 && !input.bankCodes.includes(from)) {
    issues.push("Pick the account the pay leaves from.");
  }
  const figures = { ...details, payeTax: details.payeTax ?? "0" };
  const problem = payslipProblem(figures);
  if (computePayslip(figures).gross <= 0 && toAmount(details.unpaidDays ?? 0) <= 0) {
    issues.push(
      isBonus(details)
        ? "Enter the bonus."
        : "Enter the pay. To have it filled in, add this person's monthly pay in Admin → Employees.",
    );
  } else if (problem) issues.push(problem);
  else if (computePayslip(figures).netPay <= 0) issues.push("The deductions take all of the pay. Lower the deductions or check the pay.");
  if (details.payeAuto === "true" && input.employee) {
    const gap = payeGap(details, input.employee);
    if (gap === "before-2026") issues.push("Type the PAYE: it is only worked out for pay from January 2026, when the tax bands changed.");
    if (gap === "no-usual-pay") issues.push(`Enter ${name}'s usual monthly pay so the PAYE can be worked out, or type the PAYE yourself.`);
  }
  if (toAmount(details.otherDeductionNgn ?? 0) > 0 && !details.otherDeductionFor?.trim()) {
    issues.push("Say what the other deduction is for.");
  }
  if (period && name) {
    const hit = payslipAlreadyPaid(
      { id: input.recordId, date: input.date, counterparty: name, counterpartyId: input.employeeId, details },
      input.transactions,
    );
    if (hit) issues.push(alreadyPaidMessage(name, period, hit));
  }
  return issues;
}

/** The record that already pays this person for the period (the page and the server both ask). */
export function payslipAlreadyPaid(
  slip: Pick<TransactionRecord, "id" | "date" | "counterparty" | "counterpartyId" | "details">,
  transactions: readonly TransactionRecord[],
): PaidStaff | undefined {
  const period = periodKey(slip.details?.payPeriod);
  if (!period) return undefined;
  return alreadyPaid(
    {
      ...(slip.counterpartyId ? { employeeId: slip.counterpartyId } : {}),
      name: slip.counterparty,
      period,
      kind: payslipKind(slip.details?.payFrequency),
      date: slip.date,
    },
    paidStaff(transactions, slip.id),
  );
}

export const alreadyPaidMessage = (name: string, period: string, hit: Pick<PaidStaff, "reference">) =>
  `${name.trim()} has already been paid for ${periodLabel(period)} on ${hit.reference}.`;

// ---------------------------------------------------------------------------------------
// Copying the last payslip
// ---------------------------------------------------------------------------------------

/** The person's latest payslip of the same kind (not drafts, voided ones or this one). */
export function previousPayslip(
  transactions: readonly TransactionRecord[],
  who: { readonly id: string; readonly employeeId: string; readonly name: string; readonly payFrequency?: string },
): TransactionRecord | undefined {
  return transactions
    .filter(
      (t) =>
        t.typeId === "payroll-entry" &&
        t.id !== who.id &&
        isPostingTransaction(t) &&
        payslipKind(t.details?.payFrequency) === payslipKind(who.payFrequency) &&
        samePerson({ employeeId: t.counterpartyId, name: t.counterparty }, { employeeId: who.employeeId, name: who.name }),
    )
    .sort((a, b) => b.date.localeCompare(a.date) || b.reference.localeCompare(a.reference))[0];
}

/**
 * The last payslip at today's pay: the pay in Admin when there is some, else what was paid then.
 * Loan repayments, union dues and other deductions carry on; a bonus on a salary, overtime, unpaid
 * days and typed PAYE were for that payslip only.
 */
export function copiedPayslip(source: TransactionRecord, employee: AdminRecord, details: Details): Record<string, string> {
  const from = source.details ?? {};
  const next: Record<string, string> = { ...details, ...loadedPay(employee, details) };
  if (isBonus(details)) {
    // Older bonus payslips kept the bonus under other allowances.
    next.bonusNgn = String(toAmount(from.bonusNgn ?? 0) || toAmount(from.otherAllowances ?? 0) || "");
    next.usualMonthlyPay = from.usualMonthlyPay ?? "";
  } else if (employeePay(employee.details ?? {}).gross <= 0) {
    const { basic, housing, transport, other } = computePayslip({ ...from, unpaidDays: "" });
    Object.assign(next, {
      basicSalary: String(basic || ""),
      housingAllowance: String(housing || ""),
      transportAllowance: String(transport || ""),
      otherAllowances: String(other || ""),
    });
  }
  for (const k of ["loanRepaymentNgn", "unionDuesNgn", "otherDeductionNgn", "otherDeductionFor"]) next[k] = from[k] ?? "";
  next.payTyped = "true";
  return next;
}

// ---------------------------------------------------------------------------------------
// To pay over afterwards, and the year so far
// ---------------------------------------------------------------------------------------

export interface PayslipDue extends Omit<RemittanceDue, "kind"> {
  readonly kind: string;
}

/** What the payslip leaves owing, to whom and by when. */
export function payslipDue(details: Details, payDate: string): PayslipDue[] {
  const slip = computePayslip(details);
  const pay = {
    paye: slip.paye,
    employeePension: slip.employeePension,
    employerPension: slip.employerPension,
    nhf: slip.nhf,
    nsitf: slip.nsitf,
    taxState: details.taxState ?? "",
    pfaName: details.pfaName ?? "",
  } as PayrollLinePay;
  const own = (kind: string, payTo: string, amountNgn: number): PayslipDue[] =>
    amountNgn > 0 ? [{ kind, payTo, staff: 1, amountNgn, dueDate: "", missing: false }] : [];
  return [
    ...remittancesDue([{ id: "slip", description: "", accountCode: "", quantity: 1, unitPriceNgn: 0, vatApplicable: false, pay }], payDate),
    ...own("Union dues", "Their union", slip.unionDues),
    ...own("Other deduction", details.otherDeductionFor?.trim() || "As agreed with them", slip.otherDeduction),
  ];
}

export interface YearToDate {
  readonly year: string;
  readonly gross: number;
  readonly paye: number;
  readonly pension: number;
  readonly nhf: number;
  readonly net: number;
}

/** The person's pay from January to this payslip's date: payslips and payroll batches, this one included. */
export function payslipYearToDate(slip: TransactionRecord, transactions: readonly TransactionRecord[]): YearToDate {
  const year = slip.date.slice(0, 4);
  const who = { employeeId: slip.counterpartyId, name: slip.counterparty };
  const sum = { gross: 0, paye: 0, pension: 0, nhf: 0, net: 0 };
  const add = (gross: number, paye: number, pension: number, nhf: number, net: number) => {
    sum.gross = roundNaira(sum.gross + gross);
    sum.paye = roundNaira(sum.paye + paye);
    sum.pension = roundNaira(sum.pension + pension);
    sum.nhf = roundNaira(sum.nhf + nhf);
    sum.net = roundNaira(sum.net + net);
  };
  for (const t of [...transactions.filter((x) => x.id !== slip.id && isPostingTransaction(x)), slip]) {
    if (t.date.slice(0, 4) !== year || t.date > slip.date) continue;
    if (t.typeId === "payroll-entry" && (t.id === slip.id || samePerson({ employeeId: t.counterpartyId, name: t.counterparty }, who))) {
      const p = computePayslip(t.details);
      add(p.gross, p.paye, p.employeePension, p.nhf, p.netPay);
    } else if (t.typeId === "select-for-payroll") {
      for (const { pay, description } of staffPayLines(t.lineItems)) {
        if (samePerson({ employeeId: pay.employeeId, name: description }, who)) add(pay.gross, pay.paye, pay.employeePension, pay.nhf, pay.net);
      }
    }
  }
  return { year, ...sum };
}
