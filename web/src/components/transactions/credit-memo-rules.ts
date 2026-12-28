/**
 * Customer credit memos (credit notes): the pure rules behind the credit memo page.
 *
 * - which invoices can be credited, and the lines a credit copies from one (at the price the
 *   customer was charged, less what earlier credit notes already gave back);
 * - how the credit is given (taken off what they owe, refunded now, or a refund of credit they
 *   already have: posting-rules.ts `creditMemoKind`), and the checks before saving;
 * - what the customer's balance becomes.
 * The page only shows these; the ledger entry itself is built in posting-rules.ts.
 */
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import {
  CREDIT_MEMO_METHOD_LABELS,
  creditMemoKind,
  creditMemoSettlement,
  isPostingTransaction,
  type CreditMemoKind,
} from "@/lib/posting-rules";

export { CREDIT_MEMO_METHOD_LABELS, creditMemoKind, type CreditMemoKind };

/** Invoices a credit note can be raised against. */
export const CREDITABLE_INVOICE_TYPES: ReadonlySet<string> = new Set(["sales-invoicing", "invoice-time-expenses"]);

/** Description of the single line on a refund of credit already on account. */
export const REFUND_OF_CREDIT_DESCRIPTION = "Refund of credit on account";

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const EPSILON = 0.005;

const lineQty = (l: Pick<TransactionLineItem, "quantity">) => (Number.isFinite(l.quantity) ? Math.max(0, l.quantity) : 0);
const lineAmount = (l: Pick<TransactionLineItem, "quantity" | "unitPriceNgn">) =>
  round2(lineQty(l) * (Number.isFinite(l.unitPriceNgn) ? l.unitPriceNgn : 0));

/** An unpaid invoice of the customer, with what is still owed on it. */
export interface CreditableInvoice {
  readonly txId: string;
  readonly reference: string;
  readonly date: string;
  readonly totalNgn: number;
  readonly outstandingNgn: number;
}

/**
 * The customer's invoices that still have money owed (oldest first), from the open documents of
 * their account. Late-fee charges and other documents are left out.
 */
export function creditableInvoices(
  openDocuments: readonly { txId: string; reference: string; date: string; totalNgn: number; outstandingNgn: number }[],
  transactions: readonly Pick<TransactionRecord, "id" | "typeId">[],
): CreditableInvoice[] {
  const typeById = new Map(transactions.map((t) => [t.id, t.typeId]));
  return openDocuments
    .filter((d) => CREDITABLE_INVOICE_TYPES.has(typeById.get(d.txId) ?? "") && d.outstandingNgn > EPSILON)
    .map((d) => ({ txId: d.txId, reference: d.reference, date: d.date, totalNgn: d.totalNgn, outstandingNgn: d.outstandingNgn }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));
}

/**
 * Quantities already credited per invoice line, from the other posted credit notes against
 * this invoice (drafts and voided ones don't count).
 */
export function creditedQuantities(
  invoiceId: string,
  transactions: readonly TransactionRecord[],
  excludeTxId?: string,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of transactions) {
    if (t.id === excludeTxId || t.typeId !== "credit-memos" || !isPostingTransaction(t)) continue;
    if (t.details?.originalInvoiceId !== invoiceId) continue;
    for (const l of t.lineItems) {
      if (!l.sourceLineId) continue;
      out.set(l.sourceLineId, round2((out.get(l.sourceLineId) ?? 0) + lineQty(l)));
    }
  }
  return out;
}

/** How many of an invoice line can still be credited. */
export function quantityLeftToCredit(invoiceLine: Pick<TransactionLineItem, "id" | "quantity">, credited: ReadonlyMap<string, number>): number {
  return Math.max(0, round2(lineQty(invoiceLine) - (credited.get(invoiceLine.id) ?? 0)));
}

/**
 * Credit lines copied from an invoice: same description, stock item, price and VAT as charged,
 * for the quantity not yet credited, on the sales returns account. Stock lines start as coming
 * back into stock.
 */
export function creditLinesFromInvoice(
  invoice: Pick<TransactionRecord, "id" | "lineItems" | "vatAmountNgn">,
  credited: ReadonlyMap<string, number>,
  returnsAccount: string,
  stamp = Date.now().toString(36),
): TransactionLineItem[] {
  const invoiceHadVat = (invoice.vatAmountNgn ?? 0) > 0;
  const out: TransactionLineItem[] = [];
  invoice.lineItems.forEach((l, i) => {
    if (l.selected === false || !(l.unitPriceNgn > 0)) return;
    const left = quantityLeftToCredit(l, credited);
    if (left <= 0) return;
    out.push({
      id: `cn-${stamp}-${i + 1}`,
      description: l.description,
      accountCode: returnsAccount,
      quantity: left,
      unitPriceNgn: l.unitPriceNgn,
      vatApplicable: invoiceHadVat && l.vatApplicable !== false,
      selected: true,
      sourceLineId: l.id,
      ...(l.itemId ? { itemId: l.itemId, returnToStock: true } : {}),
    });
  });
  return out;
}

/** The single line of a refund of credit already on the customer's account (no VAT, no stock). */
export function refundOfCreditLine(amount: number, id = `rfc-${Date.now().toString(36)}`): TransactionLineItem {
  return {
    id,
    description: REFUND_OF_CREDIT_DESCRIPTION,
    accountCode: "",
    quantity: 1,
    unitPriceNgn: round2(Math.max(0, amount)),
    vatApplicable: false,
    selected: true,
  };
}

/** Credit the customer has on their account now (their balance is in credit), else 0. */
export function creditOnAccount(balanceNgn: number | null): number {
  return balanceNgn !== null && balanceNgn < -EPSILON ? round2(-balanceNgn) : 0;
}

/** Their balance once this credit memo is posted (positive: they owe you). */
export function balanceAfterCredit(
  balanceBefore: number,
  memo: { readonly paymentMethod: string; readonly amountNgn: number },
): number {
  return round2(balanceBefore - creditMemoSettlement(memo).amount);
}

export interface CreditMemoCheckInput {
  readonly paymentMethod: string;
  /** Total of the credit memo, VAT included. */
  readonly totalNgn: number;
  readonly lines: readonly TransactionLineItem[];
  /** The invoice it is applied to, when one is picked. */
  readonly invoice?: {
    readonly reference: string;
    readonly outstandingNgn: number;
    readonly lineItems: readonly TransactionLineItem[];
  };
  /** Quantities other credit notes already gave back on that invoice. */
  readonly credited?: ReadonlyMap<string, number>;
  /** The bank or till account a refund is paid from. */
  readonly refundAccountCode?: string;
  /** Credit already on the customer's account (for a refund of credit). */
  readonly creditOnAccountNgn: number;
}

/** The first thing that stops this credit memo being posted, in plain words, or null. */
export function creditMemoSaveIssue(input: CreditMemoCheckInput): string | null {
  const kind = creditMemoKind(input.paymentMethod);
  const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (kind !== "reduce" && !input.refundAccountCode?.trim()) {
    return "Pick the bank or till account the refund is paid from.";
  }
  if (kind === "refund-credit") {
    if (input.creditOnAccountNgn <= EPSILON) return "This customer has no credit on their account to refund.";
    if (input.totalNgn > input.creditOnAccountNgn + EPSILON) {
      return `They only have ${naira(input.creditOnAccountNgn)} of credit to refund. Lower the refund to that or less.`;
    }
    return null;
  }
  if (input.invoice) {
    const credited = input.credited ?? new Map<string, number>();
    for (const [i, l] of input.lines.entries()) {
      if (l.selected === false || !l.sourceLineId) continue;
      const source = input.invoice.lineItems.find((s) => s.id === l.sourceLineId);
      if (!source) continue;
      const left = quantityLeftToCredit(source, credited);
      if (lineQty(l) > left + EPSILON) {
        return `Line ${i + 1} credits ${lineQty(l)}, but only ${left} of "${source.description}" on ${input.invoice.reference} is left to credit.`;
      }
    }
    if (kind === "reduce" && input.totalNgn > input.invoice.outstandingNgn + EPSILON) {
      return `This credit (${naira(input.totalNgn)}) is more than ${input.invoice.reference} still owes (${naira(input.invoice.outstandingNgn)}). Lower it, or choose "${CREDIT_MEMO_METHOD_LABELS.refund}" for the part already paid.`;
    }
  }
  return null;
}

/** A credit note's line never moves stock unless ticked "back in stock" (old lines count as ticked). */
export function lineReturnsToStock(line: Pick<TransactionLineItem, "itemId" | "returnToStock">): boolean {
  return Boolean(line.itemId) && line.returnToStock !== false;
}

/** The WhatsApp message for a posted credit note. */
export function creditNoteShareText(n: {
  readonly companyName: string;
  readonly reference: string;
  readonly date: string;
  readonly customer: string;
  readonly totalNgn: number;
  readonly paymentMethod: string;
  readonly invoiceRef?: string;
}): string {
  const naira = (v: number) => `₦${v.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const kind = creditMemoKind(n.paymentMethod);
  const how =
    kind === "refund"
      ? `We have refunded ${naira(n.totalNgn)} to you.`
      : kind === "refund-credit"
        ? `We have refunded ${naira(n.totalNgn)} of the credit on your account.`
        : n.invoiceRef
          ? `${naira(n.totalNgn)} has been taken off invoice ${n.invoiceRef}.`
          : `${naira(n.totalNgn)} has been taken off what you owe us.`;
  return `Hello ${n.customer}, this is credit note ${n.reference} from ${n.companyName}, dated ${n.date}. ${how} Thank you.`;
}

/** A posted credit note already taken off one of the invoices still open. */
export interface CreditNoteOnInvoice {
  readonly reference: string;
  readonly invoiceReference: string;
  readonly amountNgn: number;
}

/**
 * Posted credit notes applied to invoices that are still open, so a receipt can say the amounts
 * owed already have them taken off (the customer's credit is used before their money).
 */
export function creditNotesOnOpenInvoices(
  openInvoices: readonly { readonly txId: string; readonly reference: string }[],
  transactions: readonly TransactionRecord[],
): CreditNoteOnInvoice[] {
  const byId = new Map(openInvoices.map((d) => [d.txId, d.reference]));
  const out: CreditNoteOnInvoice[] = [];
  for (const t of transactions) {
    if (t.typeId !== "credit-memos" || !isPostingTransaction(t)) continue;
    const settled = creditMemoSettlement(t);
    const invoiceReference = settled.invoiceId ? byId.get(settled.invoiceId) : undefined;
    if (!invoiceReference || settled.amount <= 0) continue;
    out.push({ reference: t.reference, invoiceReference, amountNgn: round2(settled.amount) });
  }
  return out;
}
