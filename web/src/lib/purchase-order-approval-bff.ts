/**
 * Issuing and approving purchase orders. An order is issued by the signed-in member (never a
 * name sent by the browser) when its total is within their approval limit (Admin → Users, the
 * same limit that applies to payments and purchase requests); a member with no limit set may
 * issue any order. Above the limit the order waits for someone whose limit covers it. Every
 * approval goes on the audit trail. The browser then saves the order as Open with the stamp.
 */
import { memberControls, recordAuditTrailForMutation, type AuthorizedActorContext } from "@/lib/auth-bff";
import { computeRecordTotals, type PostingTransactionInput } from "@/lib/posting-rules";
import { orderedLines, purchaseOrderSaveIssue } from "@/components/transactions/purchase-order-rules";
import type { TransactionLineItem } from "@/components/transactions/transactions-data";

export interface PurchaseOrderApproval {
  readonly approvedBy: string;
  readonly approvedById: string;
  readonly approvedAt: string;
  /** The approver also raised the order (within their own limit). */
  readonly selfApproved: boolean;
}

type ApprovalResult =
  | { readonly status: 200; readonly body: PurchaseOrderApproval }
  | { readonly status: number; readonly body: { readonly code: string; readonly message: string } };

function fail(status: number, code: string, message: string): ApprovalResult {
  return { status, body: { code, message } };
}

const naira = (n: number) =>
  `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface OrderPayload extends PostingTransactionInput {
  /** The expected delivery date. */
  readonly dueDate?: string;
  readonly lineItems?: readonly TransactionLineItem[];
  readonly details?: Readonly<Record<string, string>>;
}

export function approvePurchaseOrderViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  now: Date = new Date(),
): ApprovalResult {
  let order: OrderPayload | null = null;
  try {
    const obj = JSON.parse(rawJsonText) as { record?: unknown };
    order = obj.record && typeof obj.record === "object" ? (obj.record as OrderPayload) : null;
  } catch {
    return fail(400, "VALIDATION_ERROR", "Malformed JSON payload.");
  }
  if (!order || typeof order.id !== "string" || !order.id) {
    return fail(400, "VALIDATION_ERROR", "The purchase order to approve is missing.");
  }
  if (order.typeId !== "purchase-orders") {
    return fail(422, "NOT_A_PURCHASE_ORDER", "Only purchase orders are approved here.");
  }
  if (order.status !== "Draft" && order.status !== "Pending") {
    return fail(422, "ALREADY_ISSUED", "This purchase order has already been issued or cancelled.");
  }
  const lines = Array.isArray(order.lineItems) ? order.lineItems : [];
  if (typeof order.counterparty !== "string" || !order.counterparty.trim()) {
    return fail(422, "INCOMPLETE", "Pick the supplier this order is for.");
  }
  const total = computeRecordTotals(order).grandTotal;
  if (orderedLines(lines).length === 0 || total <= 0) {
    return fail(422, "INCOMPLETE", "Add at least one line with a quantity and a price.");
  }
  const issue = purchaseOrderSaveIssue({
    date: typeof order.date === "string" ? order.date : "",
    expectedDelivery: typeof order.dueDate === "string" ? order.dueDate : "",
    lines,
  });
  if (issue) return fail(422, "INCOMPLETE", issue);

  const { approvalLimitNgn } = memberControls(ctx.workspaceId, ctx.userId);
  if (approvalLimitNgn !== null && total > approvalLimitNgn) {
    return fail(
      403,
      "APPROVAL_LIMIT_EXCEEDED",
      `This order is for ${naira(total)}, above your ${naira(approvalLimitNgn)} approval limit. It has been sent for approval by someone with a higher limit.`,
    );
  }

  const raisedById = order.details?.raisedById;
  const approval: PurchaseOrderApproval = {
    approvedBy: ctx.fullName || ctx.email || "A team member",
    approvedById: ctx.userId,
    approvedAt: now.toISOString(),
    selfApproved: !raisedById || raisedById === ctx.userId,
  };
  recordAuditTrailForMutation({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: "APPROVE_PURCHASE_ORDER",
    entityType: "TransactionRecord",
    entityId: order.id,
    payload: {
      reference: typeof order.reference === "string" ? order.reference : "",
      supplier: order.counterparty,
      totalNgn: total,
      selfApproved: approval.selfApproved,
    },
  });
  return { status: 200, body: approval };
}
