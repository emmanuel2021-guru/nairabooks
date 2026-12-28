/**
 * Rules for customer invoices raised in the shared editor (the time & expense invoice uses all
 * of them): which income account each kind of line goes to, the withholding tax choices, which
 * buttons a saved invoice offers, when it can be voided, the messages after saving, repeating
 * invoices, and what the company still has to fill in before the printed invoice is complete.
 * Pure: no React, no stores.
 */
import { addDays, paymentTermsDays } from "@/components/admin/party-rules";
import type { CompanyProfile } from "@/lib/company-profile";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import type { LineKind } from "@/components/transactions/time-billing";

// ---------------------------------------------------------------------------------------
// Line accounts and VAT by kind of line
// ---------------------------------------------------------------------------------------

export interface ChartAccountLike {
  readonly code: string;
  readonly name: string;
  readonly category: string;
}

export interface LineKindAccounts {
  /** Hours billed (and stock items): the customer's income account, else the document's usual one. */
  readonly time: string;
  /** Re-billed costs: an income account for recharged expenses when the chart has one. */
  readonly expense: string;
}

/**
 * The income account a time line and an expense line start on. Time follows the customer's
 * own income account, then the account new lines of this document start on (`usualAccount`,
 * e.g. 4020 Consulting Revenue), never simply the first income account in the chart.
 */
export function lineKindAccounts(input: {
  readonly chart: readonly ChartAccountLike[];
  readonly customerIncomeAccount?: string;
  readonly usualAccount: string;
  readonly fallbackExpenseAccount?: string;
}): LineKindAccounts {
  const time = input.customerIncomeAccount || input.usualAccount;
  const reimbursed = input.chart.find(
    (a) => a.category === "REVENUE" && /reimburs|recharg|re-?bill|disburse/i.test(a.name),
  );
  const expense = reimbursed
    ? `${reimbursed.code} ${reimbursed.name}`
    : input.chart.length > 0
      ? time
      : input.fallbackExpenseAccount || time;
  return { time, expense };
}

/**
 * Whether a line of this kind carries VAT when it is added. Costs paid for the customer and
 * re-billed at cost are a pass-through (outside VAT), so they start without it; time, stock
 * items and costs re-billed with a markup are part of the service and follow the VAT switch.
 * The tick box on the line can still be changed by hand.
 */
export function lineStartsWithVat(kind: LineKind, vatEnabled: boolean, markupPct = 0): boolean {
  if (!vatEnabled) return false;
  return kind !== "expense" || markupPct > 0;
}

/** What changes on a line when its kind is changed: its account, starting price and VAT. */
export function lineKindChange(
  line: TransactionLineItem,
  kind: LineKind,
  ctx: { readonly accounts: LineKindAccounts; readonly hourlyRate: number | null; readonly vatEnabled: boolean },
): TransactionLineItem {
  if (kind === "item") return { ...line, lineKind: kind, vatApplicable: lineStartsWithVat(kind, ctx.vatEnabled) };
  const { itemId: _itemId, ...rest } = line;
  return {
    ...rest,
    lineKind: kind,
    accountCode: kind === "expense" ? ctx.accounts.expense : ctx.accounts.time,
    unitPriceNgn:
      kind === "time" && line.unitPriceNgn === 0 && ctx.hourlyRate !== null ? ctx.hourlyRate : line.unitPriceNgn,
    vatApplicable: lineStartsWithVat(kind, ctx.vatEnabled),
  };
}

// ---------------------------------------------------------------------------------------
// Withholding tax choices (one wording everywhere on the invoice)
// ---------------------------------------------------------------------------------------

export type WhtRate = 0 | 2 | 5 | 10;

/** Same wording as the customer's "Withholding Tax Deducted" setting in Admin → Customers. */
export const WHT_RATE_OPTIONS: readonly { readonly value: WhtRate; readonly label: string }[] = [
  { value: 0, label: "0% — no WHT" },
  { value: 2, label: "2% — goods & supplies" },
  { value: 5, label: "5% — services & contracts" },
  { value: 10, label: "10% — professional fees, rent, royalties" },
];

// ---------------------------------------------------------------------------------------
// Buttons a document offers, and voiding
// ---------------------------------------------------------------------------------------

export interface DocumentActions {
  readonly canSaveDraft: boolean;
  readonly canPost: boolean;
  readonly canSaveChanges: boolean;
  readonly canVoid: boolean;
  readonly canRemove: boolean;
  /** Posted and locked: the fields can't be changed; void it (or copy it) instead. */
  readonly locked: boolean;
}

/**
 * Save draft / Post / Void buttons. A draft can be saved again, posted or removed; a posted
 * document can be voided (kept, entry reversed) and, unless `lockPosted`, its changes saved.
 * A voided document is read only.
 */
export function documentActions(
  mode: "create" | "edit",
  status: string,
  options: { readonly lockPosted?: boolean } = {},
): DocumentActions {
  if (mode === "create") {
    return { canSaveDraft: true, canPost: true, canSaveChanges: false, canVoid: false, canRemove: false, locked: false };
  }
  if (status === "Draft") {
    return { canSaveDraft: true, canPost: true, canSaveChanges: false, canVoid: false, canRemove: true, locked: false };
  }
  if (status === "Voided") {
    return { canSaveDraft: false, canPost: false, canSaveChanges: false, canVoid: false, canRemove: false, locked: options.lockPosted === true };
  }
  const locked = options.lockPosted === true;
  return { canSaveDraft: false, canPost: false, canSaveChanges: !locked, canVoid: true, canRemove: false, locked };
}

/**
 * Why a posted invoice can't be voided yet, or null when it can: a receipt that paid it has
 * to be voided first, or the money would sit against an invoice that no longer exists.
 */
export function invoiceVoidBlocker(
  invoiceId: string,
  transactions: readonly Pick<TransactionRecord, "typeId" | "status" | "reference" | "lineItems">[],
): string | null {
  const receipts = transactions.filter(
    (t) =>
      t.typeId === "receive-money" &&
      t.status !== "Draft" &&
      t.status !== "Voided" &&
      t.lineItems.some((l) => l.linkedTxId === invoiceId && l.selected !== false),
  );
  if (receipts.length === 0) return null;
  const refs = receipts.map((r) => r.reference).join(", ");
  return `This invoice has been paid (in part or full) by ${refs}. Void ${receipts.length === 1 ? "that receipt" : "those receipts"} first, then void the invoice.`;
}

// ---------------------------------------------------------------------------------------
// The message after saving
// ---------------------------------------------------------------------------------------

/** What happened, in words: posted, saved as a draft, voided, or changes saved. */
export function saveOutcomeMessage(input: {
  readonly mode: "create" | "edit";
  readonly previousStatus: string;
  readonly status: string;
  readonly reference: string;
  readonly counterparty: string;
  readonly amountText: string;
  /** False for documents that never reach the books (quotes, orders): they are created, not posted. */
  readonly posts?: boolean;
}): string {
  const { reference, counterparty, amountText } = input;
  if (input.status === "Draft") return `Saved ${reference} as a draft: it isn't posted or owed yet.`;
  if (input.posts === false && input.status !== "Voided") {
    return input.mode === "create"
      ? `Created ${reference} for ${counterparty} (${amountText}).`
      : `Saved changes to ${reference} for ${counterparty}.`;
  }
  if (input.status === "Voided") {
    return input.previousStatus === "Voided" || input.previousStatus === "Draft"
      ? `Saved ${reference} as voided: it isn't in the books.`
      : `Voided ${reference}. Its ledger entry was reversed; it stays in the list marked Voided.`;
  }
  if (input.mode === "create" || input.previousStatus === "Draft") {
    return `Posted ${reference} for ${counterparty} (${amountText}).`;
  }
  return `Saved changes to ${reference} for ${counterparty}.`;
}

// ---------------------------------------------------------------------------------------
// Repeating invoices (retainers)
// ---------------------------------------------------------------------------------------

export const REPEAT_OPTIONS = ["Doesn't repeat", "Monthly", "Quarterly"] as const;
export type RepeatEvery = (typeof REPEAT_OPTIONS)[number];

function monthsFor(every: string | undefined): number {
  if (every === "Monthly") return 1;
  if (every === "Quarterly") return 3;
  return 0;
}

/** The same day `months` later; the 31st becomes the month's last day (31 Jan → 28/29 Feb). */
export function addMonths(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

/** When the next invoice in the series is dated, or null when the invoice doesn't repeat. */
export function nextRepeatDate(invoiceDate: string, every: string | undefined): string | null {
  const months = monthsFor(every);
  return months > 0 && /^\d{4}-\d{2}-\d{2}$/.test(invoiceDate) ? addMonths(invoiceDate, months) : null;
}

/** The next invoice already raised from this one, if any. */
export function repeatedInvoiceOf(
  invoiceId: string,
  transactions: readonly Pick<TransactionRecord, "id" | "reference" | "status" | "details">[],
): Pick<TransactionRecord, "id" | "reference"> | undefined {
  return transactions.find((t) => t.details?.repeatedFromId === invoiceId && t.status !== "Voided");
}

/** Details that belong to the saved invoice only and are never copied to a new one. */
const NOT_COPIED = new Set([
  "repeatedFromId",
  "sourceQuoteId",
  "voidedOn",
  "voidReason",
  "emailedTo",
  "emailedOn",
  // A bill: the supplier's next invoice has its own number (the same one twice is refused).
  "vendorInvoiceNo",
  // A cheque: each one has its own leaf and bank reference.
  "chequeNumber",
  "bankReference",
]);

/**
 * A new invoice filled in from a saved one: the next in a repeating series (`repeat`), or a
 * plain copy dated today. Lines keep their accounts, prices and VAT; staff tickets are not
 * billed twice, so lines that came from tickets are left out.
 */
export function invoiceCopy(
  source: Pick<TransactionRecord, "id" | "date" | "counterparty" | "vatAmountNgn" | "whtRatePct" | "memo" | "lineItems" | "details">,
  options: { readonly repeat: boolean; readonly today: string; readonly newLineId: (i: number) => string },
): {
  readonly date: string;
  readonly dueDate: string;
  readonly counterparty: string;
  readonly vatEnabled: boolean;
  readonly whtRatePct: number;
  readonly memo: string;
  readonly lineItems: TransactionLineItem[];
  readonly details: Record<string, string>;
} {
  const every = source.details?.repeatEvery;
  const months = options.repeat ? monthsFor(every) : 0;
  const date = months > 0 ? addMonths(source.date, months) : options.today;
  const days = paymentTermsDays(source.details?.paymentTerms);
  const details: Record<string, string> = {};
  for (const [k, v] of Object.entries(source.details ?? {})) if (!NOT_COPIED.has(k)) details[k] = v;
  if (months > 0) {
    // The work period moves on with the invoice.
    if (details.periodFrom) details.periodFrom = addMonths(details.periodFrom, months);
    if (details.periodTo) details.periodTo = addMonths(details.periodTo, months);
    details.repeatedFromId = source.id;
  } else {
    delete details.repeatEvery;
  }
  return {
    date,
    dueDate: days !== null ? addDays(date, days) : date,
    counterparty: source.counterparty,
    vatEnabled: source.vatAmountNgn > 0 || source.lineItems.some((l) => l.vatApplicable),
    whtRatePct: source.whtRatePct,
    memo: source.memo ?? "",
    lineItems: source.lineItems
      // Staff tickets and goods receipts are billed once, so their lines are not copied.
      .filter((l) => !l.sourceTicketId && !l.linkedTxId)
      .map((l, i) => {
        const { sourceTicketId: _t, ...rest } = l;
        return { ...rest, id: options.newLineId(i) };
      }),
    details,
  };
}

// ---------------------------------------------------------------------------------------
// What the printed invoice still needs
// ---------------------------------------------------------------------------------------

/** Company details a Nigerian tax invoice should carry but that are not filled in yet. */
export function invoiceSetupGaps(company: Pick<CompanyProfile, "tinNumber" | "bank">): string[] {
  const gaps: string[] = [];
  if (!company.tinNumber.trim()) gaps.push("your company's TIN");
  if (!company.bank.bankName.trim() || !company.bank.accountNumber.trim()) gaps.push("the bank account customers pay into");
  return gaps;
}

/** "12/01/2027" from "2027-01-12" (the way dates are shown on the form). */
export function displayDate(iso: string | undefined): string {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso || "—";
}
