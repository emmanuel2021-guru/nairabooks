/**
 * Customer receipt rules (Receive Money): where the money went, how a payment is spread over
 * the customer's unpaid invoices, what is held as customer credit, and what stops a receipt
 * being saved. Pure functions: the editor shows them, the tests check them.
 *
 * A receipt's lines are of three kinds:
 * - cash sale items (`entryKind: "manual-item"`): sold and paid for on the spot;
 * - invoice payments (`entryKind: "invoice-link"` with `linkedTxId`): clear an invoice;
 * - on-account payments (`entryKind: "invoice-link"` without `linkedTxId`): customer credit
 *   (an advance), which the customer ledger applies to their invoices oldest first.
 */
import type { OpenDocument } from "@/components/reports/ledger-report-rows";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { isPostingTransaction, type PostingChartAccount } from "@/lib/posting-rules";

const round2 = (n: number) => Math.round(n * 100) / 100;
const EPSILON = 0.004;

export const ON_ACCOUNT_DESCRIPTION = "On-account payment (customer credit)";

type LineLike = Pick<
  TransactionLineItem,
  "entryKind" | "linkedTxId" | "selected" | "quantity" | "unitPriceNgn" | "description" | "itemId"
>;

export function isCashSaleLine(line: Pick<LineLike, "entryKind">): boolean {
  return line.entryKind === "manual-item";
}

export function isInvoicePaymentLine(line: Pick<LineLike, "entryKind" | "linkedTxId">): boolean {
  return line.entryKind !== "manual-item" && !!line.linkedTxId;
}

export function isOnAccountLine(line: Pick<LineLike, "entryKind" | "linkedTxId">): boolean {
  return line.entryKind !== "manual-item" && !line.linkedTxId;
}

const lineAmount = (l: Pick<LineLike, "quantity" | "unitPriceNgn">) => round2((l.quantity || 0) * (l.unitPriceNgn || 0));

// ---------------------------------------------------------------------------------------
// Withholding tax on an invoice payment
// ---------------------------------------------------------------------------------------

/**
 * The share of a payment against this invoice that WHT is worked out on: the part before
 * VAT. None when the invoice already deducted WHT (the customer can't withhold twice).
 */
export function whtBaseRatioFor(doc: Pick<OpenDocument, "totalNgn" | "vatNgn" | "whtNgn">): number {
  if (doc.whtNgn > 0) return 0;
  if (!(doc.totalNgn > 0)) return 1;
  const ratio = (doc.totalNgn - Math.max(0, doc.vatNgn)) / doc.totalNgn;
  return Math.round(Math.min(1, Math.max(0, ratio)) * 1e6) / 1e6;
}

// ---------------------------------------------------------------------------------------
// Where the money went: bank, till or a clearing account
// ---------------------------------------------------------------------------------------

export type DepositKind = "bank" | "cash" | "clearing";

export interface DepositAccountOption {
  readonly code: string;
  readonly name: string;
  readonly kind: DepositKind;
  readonly label: string;
}

const NOT_MONEY = /receivable|wht|withholding|tax|inventor|stock|prepa|domiciliary|usd|foreign|accumulated|equipment|vehicle|machinery|furniture|software|licen|land|building|loan/i;
const MONEY = /bank|cash|till|petty|clearing|paystack|moniepoint|flutterwave|undeposited|wallet|opay|palmpay|\bpos\b/i;

function kindOfAccount(name: string): DepositKind {
  if (/cash|till|petty/i.test(name)) return "cash";
  if (/clearing|paystack|moniepoint|flutterwave|undeposited|wallet|opay|palmpay|\bpos\b/i.test(name)) return "clearing";
  return "bank";
}

/** The company's naira bank, till and payment-clearing accounts, from its own chart. */
export function depositAccountOptions(chart: readonly PostingChartAccount[]): DepositAccountOption[] {
  return chart
    .filter((a) => a.category === "ASSET" && MONEY.test(a.name) && !NOT_MONEY.test(a.name))
    .map((a) => ({ code: a.code, name: a.name, kind: kindOfAccount(a.name), label: `${a.code} ${a.name}` }));
}

/** How the customer paid. Each way has the kind of account it usually lands in. */
export const RECEIPT_METHODS = [
  { value: "Bank transfer", label: "Bank transfer (NIP)", kind: "bank" },
  { value: "Paystack / card", label: "Paystack, card or online", kind: "clearing" },
  { value: "POS terminal", label: "POS terminal", kind: "clearing" },
  { value: "Cash", label: "Cash", kind: "cash" },
  { value: "Cheque", label: "Cheque", kind: "bank" },
] as const satisfies readonly { readonly value: string; readonly label: string; readonly kind: DepositKind }[];

/** The kind of account a payment method lands in (older free-text methods included). */
export function methodKind(method: string): DepositKind {
  const known = RECEIPT_METHODS.find((m) => m.value === method);
  if (known) return known.kind;
  if (/cash|till/i.test(method)) return "cash";
  if (/paystack|pos|moniepoint|card|flutterwave/i.test(method)) return "clearing";
  return "bank";
}

/**
 * The account to suggest for a payment method: the current choice when it already suits
 * the method, else the first account of that kind, else the first bank account.
 */
export function suggestDepositAccount(
  method: string,
  options: readonly DepositAccountOption[],
  current?: string,
): string | undefined {
  const kind = methodKind(method);
  const now = options.find((o) => o.code === current);
  if (now && now.kind === kind) return now.code;
  return (options.find((o) => o.kind === kind) ?? options.find((o) => o.kind === "bank") ?? options[0])?.code;
}

// ---------------------------------------------------------------------------------------
// The money on a receipt
// ---------------------------------------------------------------------------------------

export interface ReceiptMoney {
  /** What the customer handed over: the total less the WHT they kept. */
  readonly customerPaid: number;
  /** Charges the bank or Paystack took out before the money arrived. */
  readonly bankCharges: number;
  /** What reached the bank / till. */
  readonly intoAccount: number;
  /** How much this receipt takes off what the customer owes (invoices plus credit). */
  readonly offCustomerBalance: number;
  /** The part kept as customer credit. */
  readonly creditNgn: number;
}

export function receiptMoney(
  totals: { readonly grandTotal: number; readonly whtAmount: number },
  lines: readonly LineLike[],
  bankCharges: number,
): ReceiptMoney {
  const customerPaid = round2(totals.grandTotal - totals.whtAmount);
  const charges = round2(Math.min(Math.max(0, bankCharges || 0), Math.max(0, customerPaid)));
  let off = 0;
  let credit = 0;
  for (const l of lines) {
    if (l.selected === false || isCashSaleLine(l)) continue;
    off += lineAmount(l);
    if (isOnAccountLine(l)) credit += lineAmount(l);
  }
  return {
    customerPaid,
    bankCharges: charges,
    intoAccount: round2(customerPaid - charges),
    offCustomerBalance: round2(off),
    creditNgn: round2(credit),
  };
}

/** Amount received not yet put against an invoice, an item or credit (negative: over-applied). */
export function leftToApply(amountReceived: number, customerPaid: number): number {
  return round2(amountReceived - customerPaid);
}

// ---------------------------------------------------------------------------------------
// Spreading a payment over the unpaid invoices
// ---------------------------------------------------------------------------------------

/** A payment line for one unpaid invoice. */
export function invoicePaymentLine(doc: OpenDocument, amount: number): TransactionLineItem {
  return {
    id: `link-${doc.txId}`,
    description: doc.reference,
    accountCode: "",
    quantity: 1,
    unitPriceNgn: round2(amount),
    vatApplicable: false,
    selected: true,
    entryKind: "invoice-link",
    linkedTxId: doc.txId,
    // Kept even at 0% WHT, so changing the rate later still works on the right base.
    whtBaseRatio: whtBaseRatioFor(doc),
  };
}

export function onAccountLine(amount: number, id = `credit-${Date.now().toString(36)}`): TransactionLineItem {
  return {
    id,
    description: ON_ACCOUNT_DESCRIPTION,
    accountCode: "",
    quantity: 1,
    unitPriceNgn: round2(amount),
    vatApplicable: false,
    selected: true,
    entryKind: "invoice-link",
    // No WHT on money paid ahead of an invoice: tax is withheld when the invoice is paid.
    whtBaseRatio: 0,
  };
}

const byAge = (a: OpenDocument, b: OpenDocument) =>
  a.date.localeCompare(b.date) || a.dueDate.localeCompare(b.dueDate) || a.reference.localeCompare(b.reference);

export interface AllocateInput {
  /** What the customer paid (after any WHT they kept, before bank charges). */
  readonly amountReceived: number;
  readonly whtRatePct: number;
  readonly openDocuments: readonly OpenDocument[];
  readonly lines: readonly TransactionLineItem[];
  /** What the customer pays for these lines, by the ledger's own rules (VAT, WHT rounding). */
  readonly customerPaidFor: (lines: readonly TransactionLineItem[]) => number;
}

/**
 * Put the amount received against the oldest unpaid invoices first; anything over is kept as
 * customer credit. Cash sale items stay as they are and are paid first. A part-paid invoice
 * takes what is left, grossed up for the WHT the customer keeps on it.
 */
export function allocateReceipt(input: AllocateInput): TransactionLineItem[] {
  const rate = Math.max(0, input.whtRatePct) / 100;
  const cashSales = input.lines.filter(isCashSaleLine);
  let remaining = round2(input.amountReceived - input.customerPaidFor(cashSales));
  const out: TransactionLineItem[] = [...cashSales];
  for (const doc of [...input.openDocuments].sort(byAge)) {
    if (remaining <= EPSILON) break;
    if (!(doc.outstandingNgn > 0)) continue;
    const keep = whtBaseRatioFor(doc) * rate; // share of each naira the customer withholds
    const cashToClear = round2(doc.outstandingNgn * (1 - keep));
    if (remaining + EPSILON >= cashToClear) {
      out.push(invoicePaymentLine(doc, doc.outstandingNgn));
      remaining = round2(remaining - cashToClear);
    } else {
      out.push(invoicePaymentLine(doc, remaining / (1 - keep)));
      remaining = 0;
    }
  }
  if (remaining > EPSILON) out.push(onAccountLine(remaining));
  return absorbRounding(out, input);
}

/**
 * WHT is rounded on the whole receipt, so a split can be a kobo out. Put the difference on the
 * last payment line, so what is applied matches what was received exactly.
 */
function absorbRounding(lines: TransactionLineItem[], input: AllocateInput): TransactionLineItem[] {
  const left = round2(input.amountReceived - input.customerPaidFor(lines));
  if (left === 0 || Math.abs(left) >= 1) return lines;
  const lastIndex = lines.map((l) => !isCashSaleLine(l)).lastIndexOf(true);
  if (lastIndex < 0) return lines;
  const last = lines[lastIndex]!;
  const keep = (last.whtBaseRatio ?? 1) * (Math.max(0, input.whtRatePct) / 100);
  const fixed = { ...last, unitPriceNgn: round2(last.unitPriceNgn + left / (1 - keep)) };
  return lines.map((l, i) => (i === lastIndex ? fixed : l));
}

// ---------------------------------------------------------------------------------------
// Overpayments
// ---------------------------------------------------------------------------------------

export interface Overpayment {
  readonly linkedTxId: string;
  readonly reference: string;
  readonly owed: number;
  readonly paying: number;
  readonly extra: number;
}

/** Invoices this receipt pays more than is owed on (only invoices still listed as unpaid). */
export function overpaidInvoices(
  lines: readonly LineLike[],
  openDocuments: readonly OpenDocument[],
): Overpayment[] {
  const paying = new Map<string, number>();
  for (const l of lines) {
    if (l.selected === false || !isInvoicePaymentLine(l)) continue;
    paying.set(l.linkedTxId!, round2((paying.get(l.linkedTxId!) ?? 0) + lineAmount(l)));
  }
  const out: Overpayment[] = [];
  for (const [txId, pay] of paying) {
    const doc = openDocuments.find((d) => d.txId === txId);
    if (!doc) continue; // not listed (paid elsewhere, or voided): nothing to compare with
    const extra = round2(pay - doc.outstandingNgn);
    if (extra > EPSILON) out.push({ linkedTxId: txId, reference: doc.reference, owed: doc.outstandingNgn, paying: pay, extra });
  }
  return out;
}

/** Pay the invoice exactly what it owes and keep the extra as customer credit. */
export function moveOverpaymentToCredit(
  lines: readonly TransactionLineItem[],
  over: Pick<Overpayment, "linkedTxId" | "owed" | "extra">,
): TransactionLineItem[] {
  let left = over.owed;
  const capped = lines.map((l) => {
    if (l.selected === false || l.linkedTxId !== over.linkedTxId || isCashSaleLine(l)) return l;
    const amount = Math.min(lineAmount(l), left);
    left = round2(left - amount);
    return { ...l, quantity: 1, unitPriceNgn: round2(amount) };
  });
  const creditIndex = capped.findIndex((l) => l.selected !== false && isOnAccountLine(l));
  if (creditIndex >= 0) {
    return capped.map((l, i) => (i === creditIndex ? { ...l, unitPriceNgn: round2(lineAmount(l) + over.extra), quantity: 1 } : l));
  }
  return [...capped, onAccountLine(over.extra)];
}

// ---------------------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------------------

/** Drop untouched rows: an empty cash sale item, an empty manual payment row. */
export function withoutBlankLines(lines: readonly TransactionLineItem[]): TransactionLineItem[] {
  return lines.filter((l) => {
    if (l.linkedTxId || l.itemId) return true;
    return l.unitPriceNgn > 0 || (isCashSaleLine(l) && l.description.trim() !== "");
  });
}

export interface ReceiptCheckInput {
  readonly status: string;
  readonly date: string;
  readonly counterparty: string;
  /** The customer is a record in Admin. */
  readonly isRegisteredCustomer: boolean;
  readonly lines: readonly LineLike[];
  readonly customerPaid: number;
  /** The amount received box; null when left empty. */
  readonly amountReceived: number | null;
  readonly bankCharges: number;
  readonly openDocuments: readonly OpenDocument[];
  /** The chart has bank / till accounts to choose from. */
  readonly depositAccountRequired: boolean;
  readonly depositAccountCode: string;
}

const naira = (n: number) =>
  `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** What stops this receipt being saved, in plain words (null when it can be saved). */
export function receiptSaveIssue(input: ReceiptCheckInput): string | null {
  const draft = input.status === "Draft";
  if (!input.date) return "Enter the date the money was received.";
  const active = input.lines.filter((l) => l.selected !== false);
  const cashSales = active.filter(
    (l) => isCashSaleLine(l) && (l.unitPriceNgn > 0 || !!l.itemId || l.description.trim() !== ""),
  );
  const noQty = cashSales.findIndex((l) => !(l.quantity > 0));
  if (noQty >= 0) return `Cash sale item ${noQty + 1} needs a quantity above zero.`;
  const noPrice = cashSales.findIndex((l) => !(l.unitPriceNgn > 0));
  if (noPrice >= 0) return `Cash sale item ${noPrice + 1} needs a price.`;
  const settling = active.filter((l) => !isCashSaleLine(l) && lineAmount(l) > 0);
  const customer = input.counterparty.trim();
  if (settling.length > 0 && !customer) {
    return "Pick the customer who paid: paying an invoice or keeping customer credit needs a customer.";
  }
  if (settling.some(isOnAccountLine) && !input.isRegisteredCustomer) {
    return `"${customer}" isn't a customer in Admin. Customer credit is kept on a customer's account: pick one from the list, or add them in Admin first.`;
  }
  if (!draft && input.customerPaid <= 0) {
    return "Nothing has been received yet: pick an invoice being paid, add a cash sale item, or enter the amount received.";
  }
  const over = overpaidInvoices(input.lines, input.openDocuments)[0];
  if (over) {
    return `${over.reference} has ${naira(over.owed)} owed, but this receipt pays ${naira(over.paying)}. Keep the extra ${naira(over.extra)} as customer credit, or lower the amount.`;
  }
  if (!draft && input.amountReceived !== null) {
    const left = leftToApply(input.amountReceived, input.customerPaid);
    if (left > EPSILON) {
      return `${naira(left)} of the amount received isn't applied yet. Put it against an invoice, or keep it as customer credit.`;
    }
    if (left < -EPSILON) {
      return `The invoices and items add up to ${naira(-left)} more than the amount received. Lower them, or correct the amount received.`;
    }
  }
  if (input.bankCharges < 0) return "Bank charges can't be below zero.";
  if (input.bankCharges > Math.max(0, input.customerPaid) + EPSILON) {
    return "Bank charges can't be more than the money received.";
  }
  if (input.depositAccountRequired && !input.depositAccountCode) {
    return "Choose the bank, till or account the money went into.";
  }
  return null;
}

// ---------------------------------------------------------------------------------------
// The customer's balance
// ---------------------------------------------------------------------------------------

/** What the customer owes after this receipt (negative: they are in credit). */
export function balanceAfterReceipt(before: number, offCustomerBalance: number): number {
  return round2(before - offCustomerBalance);
}

export function describeBalance(balance: number): string {
  if (balance > EPSILON) return `Owes you ${naira(balance)}`;
  if (balance < -EPSILON) return `In credit ${naira(-balance)}`;
  return "Nothing owed";
}

// ---------------------------------------------------------------------------------------
// WHT credit notes still to collect
// ---------------------------------------------------------------------------------------

export interface WhtCertificateDue {
  readonly id: string;
  readonly reference: string;
  readonly date: string;
  readonly counterparty: string;
  readonly whtNgn: number;
}

/**
 * Posted receipts where the customer withheld tax but no WHT credit note (certificate) has
 * been recorded yet, oldest first. Without the note the tax can't be claimed back.
 */
export function whtCertificatesToCollect(
  records: readonly TransactionRecord[],
  party?: string,
): WhtCertificateDue[] {
  const name = party?.trim().toLowerCase();
  return records
    .filter(
      (t) =>
        t.typeId === "receive-money" &&
        isPostingTransaction(t) &&
        (t.whtAmountNgn || 0) > 0 &&
        !t.details?.whtCertificateNo?.trim() &&
        (!name || t.counterparty.trim().toLowerCase() === name),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference))
    .map((t) => ({ id: t.id, reference: t.reference, date: t.date, counterparty: t.counterparty, whtNgn: t.whtAmountNgn }));
}

// ---------------------------------------------------------------------------------------
// Buttons: draft, post, void
// ---------------------------------------------------------------------------------------

export interface ReceiptActions {
  readonly canSaveDraft: boolean;
  readonly canPost: boolean;
  readonly canSaveChanges: boolean;
  readonly canVoid: boolean;
  readonly canRemove: boolean;
}

/**
 * New: Save draft or Post. A draft: Save draft, Post, or Remove (it never reached the books).
 * Posted: Save changes or Void (kept, with a reversing entry). Voided: nothing more.
 */
export function receiptActions(mode: "create" | "edit", status: string): ReceiptActions {
  if (mode === "create") {
    return { canSaveDraft: true, canPost: true, canSaveChanges: false, canVoid: false, canRemove: false };
  }
  if (status === "Draft") {
    return { canSaveDraft: true, canPost: true, canSaveChanges: false, canVoid: false, canRemove: true };
  }
  if (status === "Voided") {
    return { canSaveDraft: false, canPost: false, canSaveChanges: false, canVoid: false, canRemove: false };
  }
  return { canSaveDraft: false, canPost: false, canSaveChanges: true, canVoid: true, canRemove: false };
}

// ---------------------------------------------------------------------------------------
// Sharing the receipt
// ---------------------------------------------------------------------------------------

/** A Nigerian phone number in the international form WhatsApp links need (2348012345678). */
export function whatsAppNumber(phone: string | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (/^0[789]\d{9}$/.test(digits)) return `234${digits.slice(1)}`;
  if (/^234[789]\d{9}$/.test(digits)) return digits;
  if (/^[789]\d{9}$/.test(digits)) return `234${digits}`;
  return digits.length >= 10 && digits.length <= 15 && !digits.startsWith("0") ? digits : null;
}

export interface ReceiptShareInput {
  readonly companyName: string;
  readonly reference: string;
  readonly date: string;
  readonly customer: string;
  readonly customerPaid: number;
  readonly invoices: readonly string[];
  readonly whtNgn: number;
  readonly creditNgn: number;
}

/** A short plain-text receipt, for WhatsApp or SMS. */
export function receiptShareText(r: ReceiptShareInput): string {
  const parts = [
    `${r.companyName}: receipt ${r.reference} dated ${r.date}.`,
    `Received with thanks from ${r.customer}: ${naira(r.customerPaid)}.`,
  ];
  if (r.invoices.length > 0) parts.push(`For invoice${r.invoices.length === 1 ? "" : "s"} ${r.invoices.join(", ")}.`);
  if (r.whtNgn > 0) parts.push(`WHT of ${naira(r.whtNgn)} was deducted: please send the WHT credit note.`);
  if (r.creditNgn > 0) parts.push(`${naira(r.creditNgn)} is held as credit on your account.`);
  return parts.join(" ");
}

export function whatsAppReceiptUrl(phone: string | undefined, text: string): string | null {
  const number = whatsAppNumber(phone);
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : null;
}

/** "(12 on hand)" for the stock picker. */
export function onHandLabel(quantity: number | undefined): string {
  if (quantity === undefined) return "";
  const q = Math.round(quantity * 1000) / 1000;
  return ` (${q} on hand)`;
}
