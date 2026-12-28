/**
 * How a payroll batch reaches the books (posting-rules.ts uses these).
 *
 * Each staff line keeps the pay worked out when the batch was saved, so a later pay rise or rate
 * change never restates it. A line's price is the net pay, so the batch total is the money that
 * leaves the bank. Batches saved before this have lines without `pay`: they keep posting salaries
 * straight against the bank, as they always did.
 */
export interface PayrollLinePay {
  readonly employeeId: string;
  readonly staffCode: string;
  // What is paid this period (after unpaid days).
  readonly basic: number;
  readonly housing: number;
  readonly transport: number;
  readonly other: number;
  // One-off changes typed on the batch.
  readonly bonus: number;
  readonly overtime: number;
  readonly unpaidDays: number;
  readonly loanRepayment: number;
  /** PAYE typed by hand instead of the worked-out figure. */
  readonly payeOverride?: number;
  // The result.
  readonly gross: number;
  readonly employeePension: number;
  readonly employerPension: number;
  readonly nhf: number;
  readonly nsitf: number;
  readonly paye: number;
  readonly net: number;
  // Who and where, as they were when paid.
  readonly jobTitle: string;
  readonly department: string;
  readonly bankName: string;
  readonly accountNumber: string;
  readonly pfaName: string;
  readonly rsaPin: string;
  readonly taxState: string;
  readonly taxId: string;
}

interface BatchLine {
  readonly description?: string;
  readonly quantity?: number;
  readonly unitPriceNgn?: number;
  readonly selected?: boolean;
  readonly pay?: PayrollLinePay;
}

export type StaffLine<L extends BatchLine = BatchLine> = L & { readonly pay: PayrollLinePay };

/** The lines that pay a named staff member. */
export function staffPayLines<L extends BatchLine>(lines: readonly L[] | undefined): StaffLine<L>[] {
  return (lines ?? []).filter((l): l is StaffLine<L> => l.selected !== false && Boolean(l.pay));
}

const kobo = (n: number) => Math.round(n * 100);

export interface PayrollTotals {
  readonly staff: number;
  readonly gross: number;
  readonly employeePension: number;
  readonly employerPension: number;
  readonly nhf: number;
  readonly nsitf: number;
  readonly paye: number;
  readonly loanRepayment: number;
  readonly net: number;
}

export function payrollTotals(lines: readonly BatchLine[] | undefined): PayrollTotals {
  const staff = staffPayLines(lines);
  const sum = (key: Exclude<keyof PayrollTotals, "staff">) => staff.reduce((t, l) => t + kobo(l.pay[key]), 0) / 100;
  return {
    staff: staff.length,
    gross: sum("gross"),
    employeePension: sum("employeePension"),
    employerPension: sum("employerPension"),
    nhf: sum("nhf"),
    nsitf: sum("nsitf"),
    paye: sum("paye"),
    loanRepayment: sum("loanRepayment"),
    net: sum("net"),
  };
}

const PAY_NUMBERS = ["gross", "employeePension", "employerPension", "nhf", "nsitf", "paye", "loanRepayment", "net"] as const;

/** Why a batch built from staff can't post: a line with no staff member, or figures that don't add up. */
export function payrollBatchProblem(lines: readonly BatchLine[] | undefined): string | null {
  const active = (lines ?? []).filter((l) => l.selected !== false);
  const seen = new Set<string>();
  for (const [i, line] of active.entries()) {
    const pay = line.pay;
    if (!pay) return `Line ${i + 1} has no staff member. Tick the staff to pay instead.`;
    const who = line.description?.trim() || `Line ${i + 1}`;
    if (seen.has(pay.employeeId)) return `${who} is in this batch twice.`;
    seen.add(pay.employeeId);
    if (PAY_NUMBERS.some((k) => !Number.isFinite(pay[k]) || pay[k] < 0)) return `${who}: the pay figures aren't valid.`;
    if (pay.gross <= 0) return `${who} has no pay to post.`;
    if (pay.net <= 0) return `${who}: the deductions take all of their pay. Lower the loan repayment or unpaid days.`;
    const net = kobo(pay.gross) - kobo(pay.employeePension) - kobo(pay.nhf) - kobo(pay.paye) - kobo(pay.loanRepayment);
    if (net !== kobo(pay.net) || kobo((line.quantity ?? 1) * (line.unitPriceNgn ?? 0)) !== net) {
      return `${who}: gross pay less deductions doesn't match the net pay.`;
    }
  }
  return null;
}

/** A batch or payslip waiting for someone else to approve it: no money has moved, so it posts nothing. */
export function isPayrollAwaitingApproval(tx: {
  readonly typeId: string;
  readonly status?: string;
  readonly details?: Readonly<Record<string, string>>;
}): boolean {
  return (tx.typeId === "select-for-payroll" || tx.typeId === "payroll-entry") && tx.status === "Pending" && tx.details?.approvalStage === "awaiting-approval";
}
