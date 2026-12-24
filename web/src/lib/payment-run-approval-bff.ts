/**
 * Approving supplier payment runs. A run is approved by the signed-in member (never a name sent
 * by the browser) when the money leaving the bank is within their approval limit (Admin → Users,
 * the same limit as purchase orders and purchase requests); a member with no limit set may approve
 * any run. Above the limit the run waits for someone whose limit covers it. Every approval goes on
 * the audit trail. The browser then saves the run as scheduled or paid with the stamp.
 */
import { memberControls, recordAuditTrailForMutation, type AuthorizedActorContext } from "@/lib/auth-bff";
import type { TransactionLineItem } from "@/components/transactions/transactions-data";
import { runTotals } from "@/components/transactions/payment-run-rules";

export interface PaymentRunApproval {
  readonly approvedBy: string;
  readonly approvedById: string;
  readonly approvedAt: string;
  /** The approver also prepared the run. */
  readonly selfApproved: boolean;
}

type ApprovalResult =
  | { readonly status: 200; readonly body: PaymentRunApproval }
  | { readonly status: number; readonly body: { readonly code: string; readonly message: string } };

function fail(status: number, code: string, message: string): ApprovalResult {
  return { status, body: { code, message } };
}

const naira = (n: number) =>
  `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface RunPayload {
  readonly id?: unknown;
  readonly typeId?: unknown;
  readonly status?: unknown;
  readonly reference?: unknown;
  readonly counterparty?: unknown;
  readonly lineItems?: unknown;
  readonly details?: Readonly<Record<string, string>>;
}

export function approvePaymentRunViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  now: Date = new Date(),
): ApprovalResult {
  let run: RunPayload | null = null;
  try {
    const obj = JSON.parse(rawJsonText) as { record?: unknown };
    run = obj.record && typeof obj.record === "object" ? (obj.record as RunPayload) : null;
  } catch {
    return fail(400, "VALIDATION_ERROR", "Malformed JSON payload.");
  }
  if (!run || typeof run.id !== "string" || !run.id) {
    return fail(400, "VALIDATION_ERROR", "The payment run to approve is missing.");
  }
  if (run.typeId !== "select-for-payment") {
    return fail(422, "NOT_A_PAYMENT_RUN", "Only supplier payment runs are approved here.");
  }
  if (run.status === "Voided") {
    return fail(422, "CANCELLED", "This payment run was cancelled.");
  }
  const lines = (Array.isArray(run.lineItems) ? run.lineItems : []) as TransactionLineItem[];
  const counterparty = typeof run.counterparty === "string" ? run.counterparty : "";
  const totals = runTotals(lines, counterparty);
  if (totals.bills === 0 || totals.netNgn <= 0) {
    return fail(422, "INCOMPLETE", "Tick at least one unpaid bill to pay.");
  }

  const { approvalLimitNgn } = memberControls(ctx.workspaceId, ctx.userId);
  if (approvalLimitNgn !== null && totals.netNgn > approvalLimitNgn) {
    return fail(
      403,
      "APPROVAL_LIMIT_EXCEEDED",
      `This run pays out ${naira(totals.netNgn)}, above your ${naira(approvalLimitNgn)} approval limit. It is waiting for someone with a higher limit to approve it.`,
    );
  }

  const preparedById = run.details?.preparedById;
  const approval: PaymentRunApproval = {
    approvedBy: ctx.fullName || ctx.email || "A team member",
    approvedById: ctx.userId,
    approvedAt: now.toISOString(),
    selfApproved: !preparedById || preparedById === ctx.userId,
  };
  recordAuditTrailForMutation({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: "APPROVE_PAYMENT_RUN",
    entityType: "TransactionRecord",
    entityId: run.id,
    payload: {
      reference: typeof run.reference === "string" ? run.reference : "",
      suppliers: totals.suppliers,
      bills: totals.bills,
      grossNgn: totals.grossNgn,
      whtNgn: totals.whtNgn,
      netNgn: totals.netNgn,
      selfApproved: approval.selfApproved,
    },
  });
  return { status: 200, body: approval };
}
