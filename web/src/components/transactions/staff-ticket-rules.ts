/**
 * Staff time / expense tickets (blueprint flag `staffTicket`): what a ticket needs before it is
 * saved, its buttons (draft, submit for approval, approve, post, void), why a posted ticket can't
 * be voided yet, paying staff back for what they spent, and the labour cost of logged hours.
 * How a ticket posts is in lib/staff-ticket-posting.ts and lib/posting-rules.ts.
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { parseStrictNaira } from "@/components/admin/party-rules";
import { documentActions, type DocumentActions } from "@/components/transactions/invoice-rules";
import type { DepositAccountOption } from "@/components/transactions/receipt-rules";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { isPostingTransaction, parseAccountCode, type PostingChartAccount } from "@/lib/posting-rules";
import {
  STAFF_CLAIM_KIND,
  isTicketAwaitingApproval,
  ticketHasMoneyLines,
  ticketPaidBy,
  type TicketPaidBy,
} from "@/lib/staff-ticket-posting";

type Details = Readonly<Record<string, string>>;

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

/** Whether the ticket is to be billed to a customer (older tickets without the field: yes). */
export function isBillableTicketDetails(details: Details | undefined): boolean {
  return !/^no\b/i.test(details?.billableToClient ?? "Yes");
}

/** The hours on a ticket: 0 when blank, null when not a number of hours. */
export function parseTicketHours(text: string | undefined): number | null {
  const t = (text ?? "").trim();
  if (t === "") return 0;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// ---------------------------------------------------------------------------------------
// What a ticket needs
// ---------------------------------------------------------------------------------------

export interface TicketCheckInput {
  /** The status it is being saved as: a draft needs only the staff member. */
  readonly status: string;
  readonly staffName: string;
  readonly details: Details;
  readonly paymentMethod: string;
  readonly lines: readonly Pick<TransactionLineItem, "description" | "quantity" | "unitPriceNgn" | "accountCode" | "selected">[];
  readonly chart: readonly PostingChartAccount[];
  /** The bank / cash accounts a card or petty-cash expense can be paid from. */
  readonly paidFromOptions: readonly Pick<DepositAccountOption, "code">[];
}

/** Every problem that stops the ticket being saved, in the order they appear on the page. */
export function ticketSaveIssues(input: TicketCheckInput): string[] {
  const issues: string[] = [];
  const { details } = input;
  if (!input.staffName.trim()) issues.push("Pick the staff member or contractor this ticket is for.");
  const hours = parseTicketHours(details.hours);
  if (hours === null) issues.push("Billable Hours must be a number of hours, e.g. 6.5.");
  else if (hours > 744) issues.push("Billable Hours is more than a month has. Split the time into separate tickets.");
  const rateText = (details.rate ?? "").trim();
  const rate = rateText ? parseStrictNaira(rateText) : 0;
  if (rate === null || rate < 0) issues.push("Bill Rate must be an amount in naira, e.g. 15000, or left blank.");

  const lines = input.lines.filter((l) => l.selected !== false);
  lines.forEach((l, i) => {
    const n = i + 1;
    if (l.unitPriceNgn < 0) issues.push(`Line ${n} has a negative amount. Enter what was spent.`);
    if (l.unitPriceNgn > 0 && !(l.quantity > 0)) issues.push(`Line ${n} has an amount but no quantity. Enter a quantity above zero.`);
    if (l.unitPriceNgn > 0 && !l.description.trim()) issues.push(`Line ${n} needs a description of what the money was spent on.`);
    const code = parseAccountCode(l.accountCode);
    const account = code ? input.chart.find((a) => a.code === code) : undefined;
    if (l.unitPriceNgn > 0 && account && account.category !== "EXPENSE") {
      issues.push(`Line ${n} is on ${account.code} ${account.name}. Staff expenses go to an expense account.`);
    }
  });
  if (input.status === "Draft") return issues;

  const hasMoney = ticketHasMoneyLines(lines);
  if (!(hours !== null && hours > 0) && !hasMoney && hours !== null) {
    issues.push("Enter the hours worked, or add an expense line with an amount.");
  }
  if (isBillableTicketDetails(details) && !details.customerId?.trim() && !details.client?.trim() && !details.jobId?.trim()) {
    issues.push("Pick the customer or job to bill, or set Billable to Customer to No.");
  }
  const paidBy = ticketPaidBy(input.paymentMethod);
  if (hasMoney && paidBy !== "staff" && input.paidFromOptions.length > 0) {
    const picked = details.paidFromAccountCode?.trim();
    if (!picked || !input.paidFromOptions.some((o) => o.code === picked)) {
      issues.push(paidBy === "card" ? "Pick the bank account the company card is paid from." : "Pick the petty cash account it was paid from.");
    }
  }
  return issues;
}

/** The bank / cash account to start on for a way of paying (card: a bank; petty cash: cash). */
export function suggestPaidFrom(
  paidBy: TicketPaidBy,
  options: readonly DepositAccountOption[],
  current?: string,
): string | undefined {
  if (paidBy === "staff") return undefined;
  const suits = (o: DepositAccountOption) => (paidBy === "cash" ? o.kind === "cash" : o.kind !== "cash");
  const now = options.find((o) => o.code === current);
  if (now && suits(now)) return now.code;
  return (options.find(suits) ?? options[0])?.code;
}

/** The headline over the ticket's total (a time-only ticket has no money on it). */
export function ticketTotalLabel(paidBy: TicketPaidBy, hasMoney = true): string {
  if (!hasMoney) return "Expenses on this ticket";
  return paidBy === "staff" ? "Owed to staff" : paidBy === "card" ? "Paid on company card" : "Paid from petty cash";
}

/** The customer a job is for, so picking the job fills the customer in. */
export function customerOfJob(job: AdminRecord | undefined, customers: readonly AdminRecord[]): AdminRecord | undefined {
  const id = job?.details?.forCustomerId;
  if (id) return customers.find((c) => c.id === id);
  const name = job?.details?.forCustomer?.trim().toLowerCase();
  return name ? customers.find((c) => c.name.trim().toLowerCase() === name) : undefined;
}

// ---------------------------------------------------------------------------------------
// Buttons and approval
// ---------------------------------------------------------------------------------------

export interface TicketActions extends DocumentActions {
  readonly awaitingApproval: boolean;
  /** "Submit for approval": a new ticket or a draft. */
  readonly canSubmit: boolean;
  /** "Approve & post" and "Send back": a ticket waiting for approval. */
  readonly canApprove: boolean;
}

/**
 * New or draft: Save draft, Submit for approval, or Post. Waiting for approval: Approve & post,
 * Send back to draft, or Remove (it never reached the books); its boxes are locked so the
 * approver approves what was submitted. Posted: read only, Void. Voided: read only.
 */
export function ticketActions(
  mode: "create" | "edit",
  record: { readonly typeId: string; readonly status: string; readonly details?: Details },
): TicketActions {
  if (mode === "edit" && isTicketAwaitingApproval(record)) {
    return {
      canSaveDraft: false,
      canPost: false,
      canSaveChanges: false,
      canVoid: false,
      canRemove: true,
      locked: true,
      awaitingApproval: true,
      canSubmit: false,
      canApprove: true,
    };
  }
  const base = documentActions(mode, record.status, { lockPosted: true });
  return { ...base, awaitingApproval: false, canSubmit: base.canPost, canApprove: false };
}

export interface TicketUser {
  readonly id: string;
  readonly name: string;
}

/** Details saved with a ticket submitted for approval (any earlier approval stamp removed). */
export function submittedDetails(details: Details, who: TicketUser | null, at: string): Record<string, string> {
  const { approvedBy: _a, approvedById: _b, approvedAt: _c, ...rest } = details;
  return {
    ...rest,
    approvalStage: "awaiting-approval",
    submittedAt: at,
    ...(who ? { submittedBy: who.name, submittedById: who.id } : {}),
  };
}

/** Details saved with an approved ticket: the approver's stamp, the waiting flag gone. */
export function approvedTicketDetails(
  details: Details,
  approval: { readonly approvedBy: string; readonly approvedById: string; readonly approvedAt: string },
): Record<string, string> {
  const { approvalStage: _s, ...rest } = details;
  return { ...rest, approvedBy: approval.approvedBy, approvedById: approval.approvedById, approvedAt: approval.approvedAt };
}

/** Details of a ticket sent back to draft: no longer waiting, the submit stamp kept for history. */
export function sentBackDetails(details: Details): Record<string, string> {
  const { approvalStage: _s, ...rest } = details;
  return rest;
}

/** Why the signed-in member can't approve this ticket, or null when they can. */
export function selfApprovalIssue(details: Details | undefined, userId: string): string | null {
  return details?.submittedById && details.submittedById === userId
    ? "You submitted this ticket, so someone else has to approve it."
    : null;
}

// ---------------------------------------------------------------------------------------
// Billed and reimbursed
// ---------------------------------------------------------------------------------------

/** The invoice a ticket was billed on, when it has been. */
export function ticketBilledOn(details: Details | undefined): { readonly id: string; readonly reference: string } | null {
  const id = details?.billedOnInvoiceId?.trim();
  return id ? { id, reference: details?.billedOnInvoiceRef?.trim() || "an invoice" } : null;
}

const isLive = (t: Pick<TransactionRecord, "status">) => t.status !== "Draft" && t.status !== "Voided";

/** Payouts (Write Checks) that paid a staff member back for this ticket, and how much each paid. */
export function ticketReimbursements(
  ticketId: string,
  transactions: readonly TransactionRecord[],
): { readonly id: string; readonly reference: string; readonly amountNgn: number }[] {
  const out: { id: string; reference: string; amountNgn: number }[] = [];
  for (const t of transactions) {
    if (t.typeId !== "write-checks" || !isLive(t)) continue;
    const paid = t.lineItems
      .filter((l) => l.entryKind === STAFF_CLAIM_KIND && l.linkedTxId === ticketId && l.selected !== false)
      .reduce((s, l) => s + l.quantity * l.unitPriceNgn, 0);
    if (paid > 0) out.push({ id: t.id, reference: t.reference, amountNgn: round2(paid) });
  }
  return out;
}

/** What the company owes the staff member for this ticket in total (0 unless they paid). */
export function ticketOwedNgn(ticket: TransactionRecord): number {
  if (ticket.typeId !== "time-expense" || !isPostingTransaction(ticket)) return 0;
  if (ticketPaidBy(ticket.paymentMethod) !== "staff" || !ticketHasMoneyLines(ticket.lineItems)) return 0;
  return round2(Math.max(0, ticket.amountNgn));
}

/** What is still to pay the staff member back for this ticket. */
export function ticketOutstandingNgn(ticket: TransactionRecord, transactions: readonly TransactionRecord[]): number {
  const paid = ticketReimbursements(ticket.id, transactions).reduce((s, r) => s + r.amountNgn, 0);
  return Math.max(0, round2(ticketOwedNgn(ticket) - paid));
}

/** Why a posted ticket can't be voided yet, or null when it can. */
export function ticketVoidBlocker(ticket: TransactionRecord, transactions: readonly TransactionRecord[]): string | null {
  const billed = ticketBilledOn(ticket.details);
  if (billed) {
    const invoice = transactions.find((t) => t.id === billed.id);
    if (!invoice || invoice.status !== "Voided") {
      return `This ticket is billed on ${billed.reference}. Take it off that invoice (or void the invoice) first, then void the ticket.`;
    }
  }
  const paid = ticketReimbursements(ticket.id, transactions);
  if (paid.length > 0) {
    const refs = paid.map((p) => p.reference).join(", ");
    return `${refs} paid the staff member back for this ticket. Void ${paid.length === 1 ? "that payout" : "those payouts"} first, then void the ticket.`;
  }
  return null;
}

function staffKey(t: Pick<TransactionRecord, "counterparty">): string {
  return t.counterparty.split(/[—(]/)[0]!.trim().toLowerCase();
}

/** Whether two records are for the same staff member (by Admin record, else by name). */
function sameStaff(a: Pick<TransactionRecord, "counterparty" | "counterpartyId">, b: { readonly name: string; readonly id?: string }): boolean {
  if (a.counterpartyId && b.id) return a.counterpartyId === b.id;
  return staffKey(a) === b.name.split(/[—(]/)[0]!.trim().toLowerCase();
}

export interface ClaimToPay {
  readonly ticket: TransactionRecord;
  readonly outstandingNgn: number;
}

/** A staff member's posted claims not yet paid back in full, oldest first. */
export function claimsToReimburse(
  staff: { readonly name: string; readonly id?: string },
  transactions: readonly TransactionRecord[],
): ClaimToPay[] {
  return transactions
    .filter((t) => t.typeId === "time-expense" && sameStaff(t, staff))
    .map((ticket) => ({ ticket, outstandingNgn: ticketOutstandingNgn(ticket, transactions) }))
    .filter((c) => c.outstandingNgn > 0)
    .sort((a, b) => a.ticket.date.localeCompare(b.ticket.date) || a.ticket.reference.localeCompare(b.ticket.reference));
}

export interface ReimbursementInput {
  readonly id: string;
  readonly reference: string;
  readonly date: string;
  readonly staffName: string;
  readonly staffId?: string;
  readonly claims: readonly ClaimToPay[];
  readonly payFrom: Pick<DepositAccountOption, "code" | "label">;
  /** The Staff Expense Claims Payable account, as "2230 Staff Expense Claims Payable". */
  readonly staffPayableLabel: string;
}

/**
 * The payout (a Write Checks record) that pays a staff member back: one line per claim, each
 * clearing what that ticket put in Staff Expense Claims Payable, paid from the account picked.
 */
export function reimbursementPayout(input: ReimbursementInput): TransactionRecord {
  const lines: TransactionLineItem[] = input.claims.map((c, i) => ({
    id: `${input.id}-line-${i + 1}`,
    description: `${c.ticket.reference} — expense claim of ${c.ticket.date}`,
    accountCode: input.staffPayableLabel,
    quantity: 1,
    unitPriceNgn: c.outstandingNgn,
    vatApplicable: false,
    entryKind: STAFF_CLAIM_KIND,
    linkedTxId: c.ticket.id,
  }));
  const total = round2(input.claims.reduce((s, c) => s + c.outstandingNgn, 0));
  return {
    id: input.id,
    typeId: "write-checks",
    reference: input.reference,
    counterparty: input.staffName,
    ...(input.staffId ? { counterpartyId: input.staffId } : {}),
    date: input.date,
    status: "Posted",
    amountNgn: total,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "Bank transfer (NIP)",
    bankOrGlAccount: input.payFrom.label,
    memo: `Expense claims paid back: ${input.claims.map((c) => c.ticket.reference).join(", ")}`,
    lineItems: lines,
    details: {
      payFromAccountCode: input.payFrom.code,
      payFromAccountLabel: input.payFrom.label,
      reimbursesStaff: "true",
    },
  };
}

// ---------------------------------------------------------------------------------------
// Labour cost of logged hours (job profit)
// ---------------------------------------------------------------------------------------

/** 40 hours a week × 52 weeks ÷ 12 months. */
export const WORK_HOURS_PER_MONTH = 173.33;

/**
 * What an hour of a staff member's time costs the business: their Cost per Hour (Admin →
 * Employees), else their monthly basic + housing + transport ÷ 173.33 hours. Null when neither
 * is set.
 */
export function staffCostRate(employee: AdminRecord | undefined): number | null {
  const d = employee?.details ?? {};
  const own = parseStrictNaira(d.costRate?.trim() ?? "");
  if (own !== null && own > 0) return own;
  const pay = ["basicSalary", "housingAllowance", "transportAllowance"]
    .map((k) => parseStrictNaira(d[k]?.trim() ?? "") ?? 0)
    .reduce((s, n) => s + Math.max(0, n), 0);
  return pay > 0 ? round2(pay / WORK_HOURS_PER_MONTH) : null;
}

export interface JobLabour {
  readonly hours: number;
  readonly costNgn: number;
  /** Hours by staff with no cost rate or pay set (not in the cost). */
  readonly uncostedHours: number;
}

/**
 * Labour on a job from its posted (or approved) time tickets: hours × each staff member's cost
 * rate. A management figure for job profit: it is not posted, as salaries are already in the
 * books through payroll.
 */
export function jobLabour(
  jobId: string,
  transactions: readonly TransactionRecord[],
  employees: readonly AdminRecord[],
): JobLabour {
  let hours = 0;
  let cost = 0;
  let uncosted = 0;
  for (const t of transactions) {
    if (t.typeId !== "time-expense" || t.details?.jobId !== jobId || !isPostingTransaction(t)) continue;
    const h = parseTicketHours(t.details?.hours) ?? 0;
    if (!(h > 0)) continue;
    const staff =
      (t.counterpartyId ? employees.find((e) => e.id === t.counterpartyId) : undefined) ??
      employees.find((e) => e.name.trim().toLowerCase() === staffKey(t));
    const rate = staffCostRate(staff);
    hours += h;
    if (rate === null) uncosted += h;
    else cost += h * rate;
  }
  return { hours: round2(hours), costNgn: round2(cost), uncostedHours: round2(uncosted) };
}
