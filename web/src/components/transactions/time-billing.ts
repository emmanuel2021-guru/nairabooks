/**
 * Time & expense billing rules: what a line on a time & expense invoice bills (hours, a
 * re-billed cost or a stock item), the hourly rate it starts on, the customer's withholding
 * tax, and which staff tickets are still waiting to be billed (each ticket is billed once).
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { parseStrictNaira } from "@/components/admin/party-rules";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { isPostingTransaction } from "@/lib/posting-rules";
import { lineStartsWithVat } from "@/components/transactions/invoice-rules";

export type LineKind = "time" | "expense" | "item";

export const LINE_KIND_LABELS: Readonly<Record<LineKind, string>> = {
  time: "Time",
  expense: "Expense",
  item: "Item",
};

/** A line's kind; lines saved before kinds existed read as items when stock, otherwise time. */
export function lineKindOf(line: Pick<TransactionLineItem, "lineKind" | "itemId">): LineKind {
  return line.lineKind ?? (line.itemId ? "item" : "time");
}

function positiveAmount(text: string | undefined): number | null {
  const n = parseStrictNaira(text?.trim() ?? "");
  return n !== null && n > 0 ? n : null;
}

/**
 * The hourly rate a new time line starts on: the job's billing rate, else the customer's
 * hourly rate. Null when neither is set (the user types it).
 */
export function hourlyRateFor(customer?: AdminRecord, job?: AdminRecord): number | null {
  return positiveAmount(job?.details?.billingRate) ?? positiveAmount(customer?.details?.hourlyRate);
}

/** Options for the customer's "Withholding Tax Deducted" setting (Admin → Customers). */
export const CUSTOMER_WHT_OPTIONS = [
  "Not set — use the invoice default",
  "Pays in full — no WHT (individuals, small businesses)",
  "Deducts 5% — services & contracts (companies, government)",
  "Deducts 10% — professional fees, rent, royalties",
  "Deducts 2% — goods & supplies",
] as const;

/** The WHT rate a customer deducts from what they pay, or null when not set. */
export function customerWhtRatePct(customer?: AdminRecord): 0 | 2 | 5 | 10 | null {
  const setting = customer?.details?.whtDeducted?.trim();
  if (!setting || /not set/i.test(setting)) return null;
  if (/pays in full|no wht/i.test(setting)) return 0;
  const pct = Number(setting.match(/(\d+)\s*%/)?.[1]);
  return pct === 2 || pct === 5 || pct === 10 ? pct : null;
}

// ---------------------------------------------------------------------------------------
// Staff tickets waiting to be billed
// ---------------------------------------------------------------------------------------

/** True for a posted staff time / expense ticket marked billable to a customer. */
export function isBillableTicket(tx: TransactionRecord): boolean {
  return (
    tx.typeId === "time-expense" &&
    isPostingTransaction(tx) &&
    !/^no\b/i.test(tx.details?.billableToClient ?? "Yes")
  );
}

/** Billable tickets not yet on an invoice (or already on this one, so editing keeps them). */
export function unbilledTickets(
  transactions: readonly TransactionRecord[],
  invoiceId?: string,
): TransactionRecord[] {
  return transactions
    .filter(isBillableTicket)
    .filter((t) => !t.details?.billedOnInvoiceId || t.details.billedOnInvoiceId === invoiceId)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Whether a ticket was logged for this job or names this customer. */
export function ticketMatchesParty(
  ticket: TransactionRecord,
  party: { readonly customerName?: string; readonly jobId?: string; readonly jobName?: string },
): boolean {
  if (party.jobId && ticket.details?.jobId === party.jobId) return true;
  const text = `${ticket.details?.jobRef ?? ""} ${ticket.details?.client ?? ""} ${ticket.memo ?? ""}`.toLowerCase();
  const names = [party.customerName, party.jobName].map((n) => n?.trim().toLowerCase()).filter(Boolean) as string[];
  return names.some((n) => text.includes(n));
}

/** Ticket hours, when the ticket logged time (Billable Hours on the ticket). */
export function ticketHours(ticket: TransactionRecord): number {
  const hours = Number(ticket.details?.hours);
  return Number.isFinite(hours) && hours > 0 ? hours : 0;
}

export interface TicketLineOptions {
  /** Markup added to re-billed expenses, in percent (0 = bill at cost). */
  readonly markupPct: number;
  /** Rate for logged hours when the ticket has none: the job's or customer's rate. */
  readonly fallbackRate: number | null;
  /** Staff records, for a staff member's own bill rate. */
  readonly employees: readonly AdminRecord[];
  readonly timeAccount: string;
  readonly expenseAccount: string;
  readonly vatApplicable: boolean;
  readonly newId: () => string;
}

function staffBillRate(ticket: TransactionRecord, employees: readonly AdminRecord[]): number | null {
  const who = ticket.counterparty.split(/[—(]/)[0]!.trim().toLowerCase();
  const staff = (ticket.counterpartyId ? employees.find((e) => e.id === ticket.counterpartyId) : undefined) ??
    employees.find((e) => e.name.trim().toLowerCase() === who);
  return positiveAmount(staff?.details?.billRate);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The invoice lines one ticket becomes: its logged hours as a time line (at the ticket's rate,
 * the staff member's bill rate, or the job / customer rate), and each cost line as a re-billed
 * expense (plus any markup). Every line remembers the ticket it came from.
 */
export function ticketToLines(ticket: TransactionRecord, opts: TicketLineOptions): TransactionLineItem[] {
  const lines: TransactionLineItem[] = [];
  const who = ticket.counterparty.split(/[—(]/)[0]!.trim();
  const hours = ticketHours(ticket);
  if (hours > 0) {
    const rate =
      positiveAmount(ticket.details?.rate) ?? staffBillRate(ticket, opts.employees) ?? opts.fallbackRate ?? 0;
    lines.push({
      id: opts.newId(),
      description: `${who} — ${hours} hr${hours === 1 ? "" : "s"} (${ticket.reference}, ${ticket.date})`,
      accountCode: opts.timeAccount,
      quantity: hours,
      unitPriceNgn: round2(rate),
      vatApplicable: opts.vatApplicable,
      lineKind: "time",
      sourceTicketId: ticket.id,
    });
  }
  const markup = Math.max(0, opts.markupPct) / 100;
  for (const cost of ticket.lineItems) {
    const base = cost.quantity * cost.unitPriceNgn;
    if (!(base > 0)) continue;
    lines.push({
      id: opts.newId(),
      description: `${cost.description || "Expense"} (${ticket.reference}${markup > 0 ? `, +${opts.markupPct}%` : ""})`,
      accountCode: opts.expenseAccount,
      quantity: 1,
      unitPriceNgn: round2(base * (1 + markup)),
      // At cost it is a pass-through (no VAT); with a markup it is part of the service.
      vatApplicable: lineStartsWithVat("expense", opts.vatApplicable, opts.markupPct),
      lineKind: "expense",
      sourceTicketId: ticket.id,
    });
  }
  return lines;
}

/** Who logged a ticket: the staff name, without the role or note after it. */
export function ticketStaffName(ticket: Pick<TransactionRecord, "counterparty">): string {
  return ticket.counterparty.split(/[—(]/)[0]!.trim() || "Unnamed staff";
}

export interface TicketGroup {
  readonly who: string;
  /** Oldest first. */
  readonly tickets: readonly TransactionRecord[];
  readonly hours: number;
  readonly expensesNgn: number;
}

/** Tickets grouped by the staff member who logged them (A–Z), each with its hours and costs. */
export function groupTicketsByStaff(tickets: readonly TransactionRecord[]): TicketGroup[] {
  const byWho = new Map<string, TransactionRecord[]>();
  for (const t of tickets) {
    const who = ticketStaffName(t);
    byWho.set(who, [...(byWho.get(who) ?? []), t]);
  }
  return [...byWho.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([who, list]) => {
      const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));
      return {
        who,
        tickets: sorted,
        hours: round2(sorted.reduce((s, t) => s + ticketHours(t), 0)),
        expensesNgn: round2(sorted.reduce((s, t) => s + Math.max(0, t.amountNgn), 0)),
      };
    });
}

/** How many tickets are ticked, and their hours and costs, for the "Add to invoice" line. */
export function ticketSelectionTotals(
  tickets: readonly TransactionRecord[],
  picked: ReadonlySet<string>,
): { readonly count: number; readonly hours: number; readonly expensesNgn: number } {
  const chosen = tickets.filter((t) => picked.has(t.id));
  return {
    count: chosen.length,
    hours: round2(chosen.reduce((s, t) => s + ticketHours(t), 0)),
    expensesNgn: round2(chosen.reduce((s, t) => s + Math.max(0, t.amountNgn), 0)),
  };
}

/**
 * Tickets to update when an invoice is saved or removed: tickets on its lines are marked
 * billed on it, and tickets it no longer bills (or all of them, when it is voided or
 * deleted) are released so they can be billed again.
 */
export function ticketBillingUpdates(
  transactions: readonly TransactionRecord[],
  invoice: Pick<TransactionRecord, "id" | "reference" | "status" | "lineItems">,
  removed = false,
): TransactionRecord[] {
  const billing = removed || invoice.status === "Voided"
    ? new Set<string>()
    : new Set(invoice.lineItems.filter((l) => l.selected !== false && l.sourceTicketId).map((l) => l.sourceTicketId!));
  const out: TransactionRecord[] = [];
  for (const t of transactions) {
    if (t.typeId !== "time-expense") continue;
    const billedHere = t.details?.billedOnInvoiceId === invoice.id;
    if (billing.has(t.id) && (!billedHere || t.details?.billedOnInvoiceRef !== invoice.reference)) {
      out.push({ ...t, details: { ...t.details, billedOnInvoiceId: invoice.id, billedOnInvoiceRef: invoice.reference } });
    } else if (!billing.has(t.id) && billedHere) {
      const { billedOnInvoiceId: _id, billedOnInvoiceRef: _ref, ...rest } = t.details ?? {};
      out.push({ ...t, details: rest });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// The customer's account, shown when they are picked
// ---------------------------------------------------------------------------------------

export interface CustomerAccountSummary {
  readonly balance: number;
  readonly overdue: number;
  readonly overdueCount: number;
  readonly creditLimit: number | null;
  /** Credit left before this invoice; null when there is no limit. */
  readonly available: number | null;
}

export function customerAccountSummary(
  balance: number,
  openInvoices: readonly { readonly dueDate: string; readonly outstandingNgn: number }[],
  creditLimitText: string | undefined,
  today: string,
): CustomerAccountSummary {
  const overdueDocs = openInvoices.filter((d) => d.dueDate && d.dueDate < today && d.outstandingNgn > 0);
  const limit = positiveAmount(creditLimitText);
  return {
    balance: round2(balance),
    overdue: round2(overdueDocs.reduce((s, d) => s + d.outstandingNgn, 0)),
    overdueCount: overdueDocs.length,
    creditLimit: limit,
    available: limit === null ? null : round2(limit - balance),
  };
}
