/**
 * Staff time / expense tickets on the server: approving one that was submitted for approval.
 *
 * Follows supplier payment approval (supplier-payment-bff.ts): the approver is the signed-in
 * member (never a name sent by the browser), the member who submitted the ticket can't approve
 * it themselves, and every approval goes on the audit trail. Posting the approved ticket is the
 * usual POST /api/transactions.
 */
import { recordAuditTrailForMutation, type AuthorizedActorContext } from "@/lib/auth-bff";
import { isTicketAwaitingApproval } from "@/lib/staff-ticket-posting";

export interface TicketApproval {
  readonly approvedBy: string;
  readonly approvedById: string;
  readonly approvedAt: string;
}

type Result<T> =
  | { readonly status: 200; readonly body: T }
  | { readonly status: number; readonly body: { readonly code: string; readonly message: string } };

function fail<T>(status: number, code: string, message: string): Result<T> {
  return { status, body: { code, message } };
}

interface TicketPayload {
  readonly id?: unknown;
  readonly typeId?: unknown;
  readonly status?: string;
  readonly reference?: unknown;
  readonly counterparty?: unknown;
  readonly amountNgn?: unknown;
  readonly details?: Readonly<Record<string, string>>;
}

export function approveStaffTicketViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  now: Date = new Date(),
): Result<TicketApproval> {
  let ticket: TicketPayload | null = null;
  try {
    const obj = JSON.parse(rawJsonText) as { record?: unknown };
    ticket = obj.record && typeof obj.record === "object" ? (obj.record as TicketPayload) : null;
  } catch {
    return fail(400, "VALIDATION_ERROR", "Malformed JSON payload.");
  }
  if (!ticket || typeof ticket.id !== "string" || !ticket.id) {
    return fail(400, "VALIDATION_ERROR", "The ticket to approve is missing.");
  }
  if (ticket.typeId !== "time-expense") {
    return fail(422, "NOT_A_TICKET", "Only staff time / expense tickets are approved here.");
  }
  if (!isTicketAwaitingApproval({ typeId: ticket.typeId, status: ticket.status, details: ticket.details })) {
    return fail(422, "NOT_AWAITING_APPROVAL", "This ticket isn't waiting for approval.");
  }
  if (ticket.details?.submittedById && ticket.details.submittedById === ctx.userId) {
    return fail(403, "SELF_APPROVAL", "You submitted this ticket, so someone else has to approve it.");
  }
  const approval: TicketApproval = {
    approvedBy: ctx.fullName || ctx.email || "A team member",
    approvedById: ctx.userId,
    approvedAt: now.toISOString(),
  };
  recordAuditTrailForMutation({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: "APPROVE_STAFF_TICKET",
    entityType: "TransactionRecord",
    entityId: ticket.id,
    payload: {
      reference: typeof ticket.reference === "string" ? ticket.reference : "",
      staff: typeof ticket.counterparty === "string" ? ticket.counterparty : "",
      amountNgn: typeof ticket.amountNgn === "number" ? ticket.amountNgn : 0,
      submittedBy: ticket.details?.submittedBy ?? "",
    },
  });
  return { status: 200, body: approval };
}
