/**
 * Payroll batches and single payslips on the server: checked before one is posted, whether the
 * preparer posts it themselves or someone approves one submitted to them.
 *
 * Follows supplier payment approval (supplier-payment-bff.ts): the approver is the signed-in
 * member (never a name sent by the browser), the net pay leaving the bank must be within their
 * approval limit, the member who submitted a batch can't approve it, and every approval goes on
 * the audit trail. Nobody already paid for the month can be paid again. Posting the approved
 * batch is the usual POST /api/transactions.
 */
import { memberControls, recordAuditTrailForMutation, type AuthorizedActorContext } from "@/lib/auth-bff";
import { readDocument } from "@/lib/persistence";
import { computePayslip, isPostingTransaction, payslipProblem } from "@/lib/posting-rules";
import { isPayrollAwaitingApproval, payrollBatchProblem, payrollTotals, staffPayLines } from "@/lib/payroll-batch-posting";
import { doublePaid, payTypeOf, periodKey } from "@/components/transactions/payroll-batch-rules";
import { alreadyPaidMessage, isNewStylePayslip, payslipAlreadyPaid } from "@/components/transactions/payslip-rules";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

export interface PayrollApproval {
  readonly approvedBy: string;
  readonly approvedById: string;
  readonly approvedAt: string;
  /** Posted by the person who prepared it, without a second person. */
  readonly selfApproved: boolean;
}

type Result<T> =
  | { readonly status: 200; readonly body: T }
  | { readonly status: number; readonly body: { readonly code: string; readonly message: string } };

function fail<T>(status: number, code: string, message: string): Result<T> {
  return { status, body: { code, message } };
}

const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function savedTransactions(workspaceId: string): TransactionRecord[] {
  const raw = readDocument<unknown>(`records:transactions:${workspaceId}`);
  return (Array.isArray(raw) ? (raw as TransactionRecord[]) : []).filter((t) => t && Array.isArray(t.lineItems));
}

/** Why a payslip can't be paid again, or null. Payslips saved in the older style aren't re-checked. */
export function payslipPaidTwice(workspaceId: string, slip: TransactionRecord): string | null {
  if (slip.typeId !== "payroll-entry" || !isNewStylePayslip(slip.details ?? {}) || !isPostingTransaction(slip)) return null;
  const hit = payslipAlreadyPaid({ ...slip, counterparty: slip.counterparty ?? "", date: slip.date ?? "" }, savedTransactions(workspaceId));
  return hit ? alreadyPaidMessage(slip.counterparty, slip.details?.payPeriod ?? "", hit) : null;
}

/** What is being approved, and why it can't be yet. */
interface PayrollCheck {
  readonly noun: string;
  readonly problem: string | null;
  readonly staff: number;
  readonly grossNgn: number;
  readonly netNgn: number;
}

function checkPayslip(slip: TransactionRecord): PayrollCheck {
  const pay = computePayslip(slip.details);
  const problem = !slip.counterpartyId
    ? "Pick the staff member from your staff list."
    : (payslipProblem(slip.details) ?? (pay.netPay <= 0 ? "The deductions take all of the pay." : null));
  return { noun: "payslip", problem, staff: 1, grossNgn: pay.gross, netNgn: pay.netPay };
}

function checkBatch(batch: TransactionRecord): PayrollCheck {
  const totals = payrollTotals(batch.lineItems);
  const problem =
    staffPayLines(batch.lineItems).length === 0 ? "Tick at least one staff member to pay." : payrollBatchProblem(batch.lineItems);
  return { noun: "batch", problem, staff: totals.staff, grossNgn: totals.gross, netNgn: totals.net };
}

export function approvePayrollBatchViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  now: Date = new Date(),
): Result<PayrollApproval> {
  let batch: TransactionRecord | null = null;
  try {
    const obj = JSON.parse(rawJsonText) as { record?: unknown } | null;
    batch = obj?.record && typeof obj.record === "object" ? (obj.record as TransactionRecord) : null;
  } catch {
    return fail(400, "VALIDATION_ERROR", "Malformed JSON payload.");
  }
  if (!batch || typeof batch.id !== "string" || !batch.id || !Array.isArray(batch.lineItems)) {
    return fail(400, "VALIDATION_ERROR", "The payroll to approve is missing.");
  }
  const single = batch.typeId === "payroll-entry";
  if (!single && batch.typeId !== "select-for-payroll") {
    return fail(422, "NOT_A_PAYROLL_BATCH", "Only payroll batches and payslips are approved here.");
  }
  if (batch.status === "Voided") return fail(422, "VOIDED", `This ${single ? "payslip" : "payroll batch"} was voided.`);
  const check = single ? checkPayslip(batch) : checkBatch(batch);
  if (check.problem) return fail(422, "INCOMPLETE", check.problem);
  const period = periodKey(batch.details?.payPeriod);
  if (!period) return fail(422, "INCOMPLETE", "Pick the month the pay is for.");

  const saved = savedTransactions(ctx.workspaceId);

  // The saved batch says who submitted it, whatever the browser sent.
  const stored = saved.find((t) => t.id === batch.id);
  const submitters = [stored, batch].filter((t) => t && isPayrollAwaitingApproval(t)).map((t) => t?.details?.submittedById);
  if (submitters.includes(ctx.userId)) {
    return fail(403, "SELF_APPROVAL", `You submitted this ${check.noun}, so someone else has to approve it.`);
  }

  const hit = single ? payslipAlreadyPaid(batch, saved) : undefined;
  const twice = single
    ? hit
      ? [alreadyPaidMessage(batch.counterparty, period, hit)]
      : []
    : doublePaid({ id: batch.id, period, payType: payTypeOf(batch.paymentMethod), lineItems: batch.lineItems }, saved);
  if (twice.length > 0) return fail(409, "ALREADY_PAID", twice.join(" "));

  const { approvalLimitNgn } = memberControls(ctx.workspaceId, ctx.userId);
  if (approvalLimitNgn !== null && check.netNgn > approvalLimitNgn) {
    return fail(
      403,
      "APPROVAL_LIMIT_EXCEEDED",
      `This ${check.noun} takes ${naira(check.netNgn)} out of the bank, above your ${naira(approvalLimitNgn)} approval limit. It needs someone with a higher limit to approve it.`,
    );
  }

  const approval: PayrollApproval = {
    approvedBy: ctx.fullName || ctx.email || "A team member",
    approvedById: ctx.userId,
    approvedAt: now.toISOString(),
    selfApproved: submitters.length === 0,
  };
  recordAuditTrailForMutation({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: single ? "APPROVE_PAYSLIP" : "APPROVE_PAYROLL_BATCH",
    entityType: "TransactionRecord",
    entityId: batch.id,
    payload: {
      reference: batch.reference ?? "",
      period,
      ...(single ? { employee: batch.counterparty ?? "" } : {}),
      staff: check.staff,
      grossNgn: check.grossNgn,
      netNgn: check.netNgn,
      submittedBy: batch.details?.submittedBy ?? "",
      selfApproved: approval.selfApproved,
    },
  });
  return { status: 200, body: approval };
}
