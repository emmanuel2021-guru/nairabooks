/**
 * How a staff time / expense ticket reaches the books (posting-rules.ts uses these):
 * - hours on their own post nothing (they are billed later on a time & expense invoice);
 * - an expense the staff member paid is owed back to them (Staff Expense Claims Payable);
 * - one paid on the company card or from petty cash leaves that bank / cash account;
 * - a ticket waiting for approval is not in the books until someone approves it.
 * The editor's own rules (what a ticket needs, reimbursing, labour cost) are in
 * components/transactions/staff-ticket-rules.ts.
 */

/** Who paid for the expenses on a ticket. */
export type TicketPaidBy = "staff" | "card" | "cash";

export const TICKET_PAID_BY_LABELS: Readonly<Record<TicketPaidBy, string>> = {
  staff: "Staff paid — reimburse them",
  card: "Company card",
  cash: "Petty cash",
};

/** The "How was it paid?" choices, in order. */
export const TICKET_PAYMENT_METHODS: readonly string[] = [
  TICKET_PAID_BY_LABELS.staff,
  TICKET_PAID_BY_LABELS.card,
  TICKET_PAID_BY_LABELS.cash,
];

/**
 * Who paid, from the saved payment method. Older tickets read: "Corporate Card Receipt" as the
 * company card; "Staff Reimbursement Claim", "Billable to Client Job" and anything else as the
 * staff member (how they always posted).
 */
export function ticketPaidBy(method: string | undefined): TicketPaidBy {
  const m = (method ?? "").toLowerCase();
  if (/company card|corporate card|card receipt/.test(m)) return "card";
  if (/petty cash/.test(m)) return "cash";
  return "staff";
}

/** A ticket waiting for a manager to approve it: it posts nothing until approved. */
export function isTicketAwaitingApproval(tx: {
  readonly typeId: string;
  readonly status?: string;
  readonly details?: Readonly<Record<string, string>>;
}): boolean {
  return tx.typeId === "time-expense" && tx.status === "Pending" && tx.details?.approvalStage === "awaiting-approval";
}

/** Whether any line carries money (quantity × price above zero). */
export function ticketHasMoneyLines(
  lines: readonly { readonly quantity?: number; readonly unitPriceNgn?: number; readonly selected?: boolean }[],
): boolean {
  return lines.some((l) => l.selected !== false && (l.quantity ?? 0) * (l.unitPriceNgn ?? 0) > 0);
}

/** Write-checks lines that pay a staff member back for a ticket (linkedTxId = the ticket). */
export const STAFF_CLAIM_KIND = "staff-claim";
