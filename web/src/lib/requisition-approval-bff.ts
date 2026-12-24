/**
 * Approving a purchase request batch ("Select for Purchase Orders"). The approver is the signed-in
 * member (never a name sent by the browser), the batch total must be within their approval limit
 * (Admin → Users, the same limit that applies to payments), and the approval goes on the audit
 * trail. The browser then saves the batch as Approved with the stamp returned here.
 */
import { memberControls, recordAuditTrailForMutation, type AuthorizedActorContext } from "@/lib/auth-bff";
import { computeRecordTotals, type PostingTransactionInput } from "@/lib/posting-rules";
import { requisitionSaveIssue } from "@/components/transactions/requisition-rules";
import type { TransactionLineItem } from "@/components/transactions/transactions-data";

export interface RequisitionApproval {
  readonly approvedBy: string;
  readonly approvedById: string;
  readonly approvedAt: string;
  /** The approver also asked for it (shown on the batch; not blocked, see the ADR). */
  readonly selfApproved: boolean;
}

type ApprovalResult =
  | { readonly status: 200; readonly body: RequisitionApproval }
  | { readonly status: number; readonly body: { readonly code: string; readonly message: string } };

function fail(status: number, code: string, message: string): ApprovalResult {
  return { status, body: { code, message } };
}

const naira = (n: number) =>
  `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface BatchPayload extends PostingTransactionInput {
  readonly lineItems?: readonly TransactionLineItem[];
  readonly details?: Readonly<Record<string, string>>;
}

export function approveRequisitionViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  now: Date = new Date(),
): ApprovalResult {
  let batch: BatchPayload | null = null;
  try {
    const obj = JSON.parse(rawJsonText) as { record?: unknown };
    batch = obj.record && typeof obj.record === "object" ? (obj.record as BatchPayload) : null;
  } catch {
    return fail(400, "VALIDATION_ERROR", "Malformed JSON payload.");
  }
  if (!batch || typeof batch.id !== "string" || !batch.id) {
    return fail(400, "VALIDATION_ERROR", "The purchase request to approve is missing.");
  }
  if (batch.typeId !== "select-for-purchase-orders") {
    return fail(422, "NOT_A_REQUISITION", "Only purchase requests are approved here.");
  }
  if (batch.status !== "Pending") {
    return fail(422, "NOT_WAITING", "Only a request that is waiting for approval can be approved.");
  }
  const issue = requisitionSaveIssue(
    typeof batch.counterparty === "string" ? batch.counterparty : "",
    Array.isArray(batch.lineItems) ? batch.lineItems : [],
  );
  if (issue) return fail(422, "INCOMPLETE", issue);

  const total = computeRecordTotals(batch).grandTotal;
  const { approvalLimitNgn } = memberControls(ctx.workspaceId, ctx.userId);
  if (approvalLimitNgn !== null && total > approvalLimitNgn) {
    return fail(
      403,
      "APPROVAL_LIMIT_EXCEEDED",
      `This request is for ${naira(total)}, above your ${naira(approvalLimitNgn)} approval limit. Ask someone with a higher limit to approve it.`,
    );
  }

  const approval: RequisitionApproval = {
    approvedBy: ctx.fullName || ctx.email || "A team member",
    approvedById: ctx.userId,
    approvedAt: now.toISOString(),
    selfApproved: !!batch.details?.requestedById && batch.details.requestedById === ctx.userId,
  };
  recordAuditTrailForMutation({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: "APPROVE_REQUISITION",
    entityType: "TransactionRecord",
    entityId: batch.id,
    payload: {
      reference: typeof batch.reference === "string" ? batch.reference : "",
      totalNgn: total,
      selfApproved: approval.selfApproved,
    },
  });
  return { status: 200, body: approval };
}
