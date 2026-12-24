/**
 * Supplier payment rules (Pay a supplier's bill): which account the money left from, what the
 * payment does to the supplier's balance, advances paid before a bill and using them later,
 * overpayments, duplicate warnings, WHT withheld (certificate and monthly schedule), the
 * remittance advice text, approval stages and what stops a payment being saved.
 * Pure functions: the editor shows them, the tests check them.
 *
 * A payment's lines are of four kinds:
 * - items bought for cash (`entryKind: "manual-item"`): no bill was needed;
 * - bill payments (`entryKind: "invoice-link"` with `linkedTxId`): clear a bill;
 * - older amounts owed (`entryKind: "invoice-link"` without `linkedTxId`): an opening balance
 *   or a bill not in NairaBooks, set against the supplier's balance;
 * - advances (`entryKind: "supplier-advance"`): paid before the bill, held as an asset
 *   (Advances to Suppliers) until a later payment uses them (`details.advanceAppliedNgn`).
 */
import type { OpenDocument } from "@/components/reports/ledger-report-rows";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { documentActions, type DocumentActions } from "@/components/transactions/invoice-rules";
import {
  allocateReceipt,
  depositAccountOptions,
  overpaidInvoices,
  whatsAppReceiptUrl,
  type DepositAccountOption,
  type Overpayment,
} from "@/components/transactions/receipt-rules";
import {
  SUPPLIER_ADVANCE_KIND,
  isPaymentAwaitingApproval,
  isPostingTransaction,
  toAmount,
  type PostingChartAccount,
} from "@/lib/posting-rules";

const round2 = (n: number) => Math.round(n * 100) / 100;
const EPSILON = 0.004;

export const ADVANCE_DESCRIPTION = "Advance to supplier (paid before the bill)";

type LineLike = Pick<
  TransactionLineItem,
  "entryKind" | "linkedTxId" | "selected" | "quantity" | "unitPriceNgn" | "description" | "itemId" | "whtBaseRatio"
>;

const lineAmount = (l: Pick<LineLike, "quantity" | "unitPriceNgn">) => round2((l.quantity || 0) * (l.unitPriceNgn || 0));
const active = <T extends Pick<LineLike, "selected" | "entryKind">>(lines: readonly T[]) =>
  lines.filter((l) => l.entryKind === "manual-item" || l.selected !== false);

export function isItemLine(l: Pick<LineLike, "entryKind">): boolean {
  return l.entryKind === "manual-item";
}
export function isAdvanceLine(l: Pick<LineLike, "entryKind">): boolean {
  return l.entryKind === SUPPLIER_ADVANCE_KIND;
}
export function isBillLine(l: Pick<LineLike, "entryKind" | "linkedTxId">): boolean {
  return !isItemLine(l) && !isAdvanceLine(l) && !!l.linkedTxId;
}
/** An amount owed outside NairaBooks' bills (an opening balance, or a bill typed by hand). */
export function isOldBalanceLine(l: Pick<LineLike, "entryKind" | "linkedTxId">): boolean {
  return !isItemLine(l) && !isAdvanceLine(l) && !l.linkedTxId;
}

export function advanceLine(amount: number, id = `advance-${Date.now().toString(36)}`): TransactionLineItem {
  return {
    id,
    description: ADVANCE_DESCRIPTION,
    accountCode: "",
    quantity: 1,
    unitPriceNgn: round2(Math.max(0, amount)),
    vatApplicable: false,
    selected: true,
    entryKind: SUPPLIER_ADVANCE_KIND,
    // No WHT on money paid ahead of a bill: it is withheld when the bill is paid.
    whtBaseRatio: 0,
  };
}

// ---------------------------------------------------------------------------------------
// Where the money left from
// ---------------------------------------------------------------------------------------

/** How the supplier was paid. Cash comes out of a till or petty cash; the rest out of a bank. */
export const PAYMENT_METHODS = [
  { value: "Bank transfer (NIP)", kind: "bank" },
  { value: "Cheque", kind: "bank" },
  { value: "Debit card / POS", kind: "bank" },
  { value: "Cash", kind: "cash" },
] as const;

export function paymentMethodKind(method: string): "bank" | "cash" {
  return /cash|petty|till/i.test(method) ? "cash" : "bank";
}

/** The company's own bank and cash accounts (never Undeposited Funds: that is money coming in). */
export function payFromOptions(chart: readonly PostingChartAccount[]): DepositAccountOption[] {
  return depositAccountOptions(chart).filter((o) => !/undeposited/i.test(o.name));
}

/** The account to suggest for a way of paying: the current one when it suits, else the first that does. */
export function suggestPayFrom(
  method: string,
  options: readonly DepositAccountOption[],
  current?: string,
): string | undefined {
  const kind = paymentMethodKind(method);
  const suits = (o: DepositAccountOption) => (kind === "cash" ? o.kind === "cash" : o.kind !== "cash");
  const now = options.find((o) => o.code === current);
  if (now && suits(now)) return now.code;
  return (options.find(suits) ?? options[0])?.code;
}

// ---------------------------------------------------------------------------------------
// The money on a payment
// ---------------------------------------------------------------------------------------

export interface PaymentMoney {
  readonly billsNgn: number;
  readonly oldBalanceNgn: number;
  readonly advanceNgn: number;
  readonly itemsNgn: number;
  readonly vatNgn: number;
  readonly whtNgn: number;
  /** An advance paid earlier that pays part of this payment. */
  readonly advanceUsedNgn: number;
  readonly bankChargesNgn: number;
  /** What the supplier receives now (after WHT, less any advance used). */
  readonly toSupplierNgn: number;
  /** What leaves the bank or till: what the supplier receives plus the bank's charges. */
  readonly fromBankNgn: number;
  /** How much this takes off what you owe the supplier (bills and older amounts). */
  readonly offSupplierBalanceNgn: number;
}

export function paymentMoney(
  totals: { readonly grandTotal: number; readonly vatAmount: number; readonly whtAmount: number },
  lines: readonly LineLike[],
  advanceUsed: number,
  bankCharges: number,
): PaymentMoney {
  let bills = 0;
  let old = 0;
  let advance = 0;
  let items = 0;
  for (const l of active(lines)) {
    const amount = lineAmount(l);
    if (isItemLine(l)) items += amount;
    else if (isAdvanceLine(l)) advance += amount;
    else if (l.linkedTxId) bills += amount;
    else old += amount;
  }
  const owed = round2(totals.grandTotal - totals.whtAmount);
  const used = round2(Math.min(Math.max(0, advanceUsed || 0), Math.max(0, owed)));
  const charges = round2(Math.max(0, bankCharges || 0));
  const toSupplier = round2(owed - used);
  return {
    billsNgn: round2(bills),
    oldBalanceNgn: round2(old),
    advanceNgn: round2(advance),
    itemsNgn: round2(items),
    vatNgn: round2(totals.vatAmount),
    whtNgn: round2(totals.whtAmount),
    advanceUsedNgn: used,
    bankChargesNgn: charges,
    toSupplierNgn: toSupplier,
    fromBankNgn: round2(toSupplier + charges),
    offSupplierBalanceNgn: round2(bills + old),
  };
}

// ---------------------------------------------------------------------------------------
// The supplier's balance and advances
// ---------------------------------------------------------------------------------------

/** What you owe the supplier after this payment (negative: they owe you). */
export function supplierBalanceAfter(before: number, money: Pick<PaymentMoney, "offSupplierBalanceNgn">): number {
  return round2(before - money.offSupplierBalanceNgn);
}

export function describeSupplierBalance(balance: number): string {
  if (balance > EPSILON) return `You owe ${naira(balance)}`;
  if (balance < -EPSILON) return `Overpaid by ${naira(-balance)}`;
  return "Nothing owed";
}

interface PartyRef {
  readonly id?: string;
  readonly name: string;
}

function isForParty(tx: Pick<TransactionRecord, "counterparty" | "counterpartyId">, party: PartyRef): boolean {
  if (party.id && tx.counterpartyId) return tx.counterpartyId === party.id;
  return tx.counterparty.trim().toLowerCase() === party.name.trim().toLowerCase();
}

/** Advances paid to the supplier and not used yet (posted payments only). */
export function advanceHeld(records: readonly TransactionRecord[], party: PartyRef, excludeId?: string): number {
  let held = 0;
  for (const t of records) {
    if (t.typeId !== "payments" || t.id === excludeId || !isPostingTransaction(t) || !isForParty(t, party)) continue;
    for (const l of active(t.lineItems)) if (isAdvanceLine(l)) held += lineAmount(l);
    held -= Math.max(0, toAmount(t.details?.advanceAppliedNgn ?? 0));
  }
  return round2(held);
}

/**
 * Why this payment can't be voided yet, or null: its advance has been used by a later payment,
 * so voiding it would leave that payment using money that was never paid.
 */
export function advanceVoidBlocker(payment: TransactionRecord, records: readonly TransactionRecord[]): string | null {
  const paid = active(payment.lineItems).filter(isAdvanceLine).reduce((s, l) => s + lineAmount(l), 0);
  if (!(paid > 0)) return null;
  const party = { id: payment.counterpartyId, name: payment.counterparty };
  const afterVoid = advanceHeld(records, party, payment.id);
  if (afterVoid >= -EPSILON) return null;
  const users = records
    .filter(
      (t) =>
        t.typeId === "payments" &&
        t.id !== payment.id &&
        isPostingTransaction(t) &&
        isForParty(t, party) &&
        toAmount(t.details?.advanceAppliedNgn ?? 0) > 0,
    )
    .map((t) => t.reference);
  return `The advance on this payment has been used by ${users.join(", ") || "a later payment"}. Void ${users.length === 1 ? "that payment" : "those payments"} first, then void this one.`;
}

// ---------------------------------------------------------------------------------------
// Overpayments and older amounts owed
// ---------------------------------------------------------------------------------------

/** Bills this payment pays more than is owed on (only bills still listed as unpaid). */
export function overpaidBills(lines: readonly LineLike[], openBills: readonly OpenDocument[]): Overpayment[] {
  return overpaidInvoices(lines.filter((l) => !isAdvanceLine(l)), openBills);
}

/** Pay the bill exactly what it owes and record the extra as an advance to the supplier. */
export function moveOverpaymentToAdvance(
  lines: readonly TransactionLineItem[],
  over: Pick<Overpayment, "linkedTxId" | "owed" | "extra">,
): TransactionLineItem[] {
  let left = over.owed;
  const capped = lines.map((l) => {
    if (l.selected === false || l.linkedTxId !== over.linkedTxId || isItemLine(l) || isAdvanceLine(l)) return l;
    const amount = Math.min(lineAmount(l), left);
    left = round2(left - amount);
    return { ...l, quantity: 1, unitPriceNgn: round2(amount) };
  });
  return addToAdvance(capped, over.extra);
}

/** Add to the payment's advance line (one per payment), or start one. */
export function addToAdvance(lines: readonly TransactionLineItem[], amount: number): TransactionLineItem[] {
  const i = lines.findIndex((l) => isAdvanceLine(l) && l.selected !== false);
  if (i >= 0) {
    return lines.map((l, k) => (k === i ? { ...l, quantity: 1, unitPriceNgn: round2(lineAmount(l) + amount) } : l));
  }
  return [...lines, advanceLine(amount)];
}

/** Older amounts on this payment beyond what is owed outside the supplier's open bills. */
export function oldBalanceExtra(lines: readonly LineLike[], owedOutsideBills: number): number {
  const typed = active(lines).filter(isOldBalanceLine).reduce((s, l) => s + lineAmount(l), 0);
  return round2(Math.max(0, typed - Math.max(0, owedOutsideBills)));
}

/** Move the extra on older-amount lines (latest first) to an advance. */
export function moveOldBalanceExtraToAdvance(lines: readonly TransactionLineItem[], extra: number): TransactionLineItem[] {
  let left = round2(extra);
  const out = [...lines];
  for (let i = out.length - 1; i >= 0 && left > EPSILON; i -= 1) {
    const l = out[i]!;
    if (l.selected === false || !isOldBalanceLine(l)) continue;
    const take = Math.min(lineAmount(l), left);
    out[i] = { ...l, quantity: 1, unitPriceNgn: round2(lineAmount(l) - take) };
    left = round2(left - take);
  }
  const kept = out.filter((l) => !(isOldBalanceLine(l) && lineAmount(l) === 0 && !l.description.trim()));
  return addToAdvance(kept, extra);
}

// ---------------------------------------------------------------------------------------
// Paying the oldest bills first
// ---------------------------------------------------------------------------------------

export interface AllocateInput {
  /** What the supplier is to receive (after WHT), for bills and items together. */
  readonly amountToPay: number;
  readonly whtRatePct: number;
  readonly openBills: readonly OpenDocument[];
  readonly lines: readonly TransactionLineItem[];
  /** What the supplier receives for these lines, by the ledger's own rules (VAT, WHT rounding). */
  readonly paidFor: (lines: readonly TransactionLineItem[]) => number;
}

/**
 * Put the amount against the oldest unpaid bills first (each grossed up for the WHT withheld
 * on it); anything over is recorded as an advance. Items bought for cash stay and are paid first.
 */
export function allocatePayment(input: AllocateInput): TransactionLineItem[] {
  const items = input.lines.filter(isItemLine);
  const spread = allocateReceipt({
    amountReceived: input.amountToPay,
    whtRatePct: input.whtRatePct,
    openDocuments: input.openBills,
    lines: items,
    customerPaidFor: input.paidFor,
  });
  return spread.map((l) => (!isItemLine(l) && !l.linkedTxId ? advanceLine(l.unitPriceNgn, l.id) : l));
}

// ---------------------------------------------------------------------------------------
// Possible duplicates
// ---------------------------------------------------------------------------------------

export interface PossibleDuplicate {
  readonly id: string;
  readonly reference: string;
  readonly date: string;
  readonly amountNgn: number;
  /** The bills both payments pay. */
  readonly sameBills: readonly string[];
}

function daysApart(a: string, b: string): number {
  const x = Date.parse(`${a}T00:00:00Z`);
  const y = Date.parse(`${b}T00:00:00Z`);
  return Number.isNaN(x) || Number.isNaN(y) ? Infinity : Math.abs(Math.round((x - y) / 86_400_000));
}

/**
 * Other payments (not voided) to the same supplier that pay one of the same bills, or the same
 * amount within `windowDays` days: the usual signs of paying twice.
 */
export function possibleDuplicates(
  candidate: Pick<TransactionRecord, "id" | "counterparty" | "counterpartyId" | "date" | "lineItems"> & { readonly amountNgn: number },
  records: readonly TransactionRecord[],
  windowDays = 7,
): PossibleDuplicate[] {
  if (!candidate.counterparty.trim() || !(candidate.amountNgn > 0)) return [];
  const party = { id: candidate.counterpartyId, name: candidate.counterparty };
  const bills = new Map(
    active(candidate.lineItems).filter(isBillLine).map((l) => [l.linkedTxId!, l.description]),
  );
  const out: PossibleDuplicate[] = [];
  for (const t of records) {
    if (t.typeId !== "payments" || t.id === candidate.id || t.status === "Voided" || !isForParty(t, party)) continue;
    const sameBills = active(t.lineItems)
      .filter((l) => isBillLine(l) && bills.has(l.linkedTxId!))
      .map((l) => bills.get(l.linkedTxId!) || l.description);
    const sameAmount = Math.abs(t.amountNgn - candidate.amountNgn) < 0.005 && daysApart(t.date, candidate.date) <= windowDays;
    if (sameBills.length > 0 || sameAmount) {
      out.push({ id: t.id, reference: t.reference, date: t.date, amountNgn: t.amountNgn, sameBills });
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

// ---------------------------------------------------------------------------------------
// Withholding tax
// ---------------------------------------------------------------------------------------

/** Ticked bills that carry no WHT here because the bill already deducted it. */
export function whtAlreadyDeducted(lines: readonly LineLike[], whtRatePct: number): string[] {
  if (!(whtRatePct > 0)) return [];
  return active(lines)
    .filter((l) => isBillLine(l) && l.whtBaseRatio === 0 && lineAmount(l) > 0)
    .map((l) => l.description);
}

/** WHT withheld in a month is paid to the tax office by the 21st of the next month. */
export function whtRemitDueDate(dateIso: string): string {
  const [y, m] = dateIso.split("-").map(Number);
  if (!y || !m) return "";
  const next = m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 };
  return `${next.y}-${String(next.m).padStart(2, "0")}-21`;
}

/** Documents where WHT is withheld from a supplier (at the bill or at payment). */
const SUPPLIER_WHT_TYPES: Readonly<Record<string, string>> = {
  payments: "Supplier payment",
  bills: "Bill",
  "purchases-receive-inventory": "Goods received (billed)",
  "write-checks": "Cheque / direct payment",
  "select-for-payment": "Payment run",
};

export interface WhtScheduleRow {
  readonly date: string;
  readonly reference: string;
  readonly document: string;
  readonly supplier: string;
  readonly supplierTin: string;
  readonly ratePct: number;
  /** The amount the tax was worked out on (blank when the rate isn't known). */
  readonly baseNgn: number | null;
  readonly whtNgn: number;
}

/**
 * Every WHT deduction from suppliers in a month ("2026-12"), oldest first: the schedule that goes
 * with the remittance to the tax office.
 */
export function whtScheduleRows(
  records: readonly TransactionRecord[],
  month: string,
  tinFor: (supplier: string, tx: TransactionRecord) => string,
): WhtScheduleRow[] {
  return records
    .filter(
      (t) =>
        SUPPLIER_WHT_TYPES[t.typeId] !== undefined &&
        t.date.startsWith(month) &&
        isPostingTransaction(t) &&
        (t.whtAmountNgn || 0) > 0,
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference))
    .map((t) => {
      const rate = toAmount(t.whtRatePct ?? 0);
      return {
        date: t.date,
        reference: t.reference,
        document: SUPPLIER_WHT_TYPES[t.typeId]!,
        supplier: t.counterparty,
        supplierTin: tinFor(t.counterparty, t),
        ratePct: rate,
        baseNgn: rate > 0 ? round2((t.whtAmountNgn * 100) / rate) : null,
        whtNgn: round2(t.whtAmountNgn),
      };
    });
}

export function whtScheduleTotal(rows: readonly WhtScheduleRow[]): number {
  return round2(rows.reduce((s, r) => s + r.whtNgn, 0));
}

const csvCell = (v: string | number | null) => {
  const text = v === null ? "" : String(v);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export function whtScheduleCsv(rows: readonly WhtScheduleRow[]): string {
  const head = ["Date", "Reference", "Document", "Supplier", "Supplier TIN", "WHT rate %", "Amount taxed (NGN)", "WHT (NGN)"];
  const body = rows.map((r) =>
    [r.date, r.reference, r.document, r.supplier, r.supplierTin, r.ratePct, r.baseNgn === null ? null : r.baseNgn.toFixed(2), r.whtNgn.toFixed(2)]
      .map(csvCell)
      .join(","),
  );
  const total = ["", "", "", "", "", "", "Total", whtScheduleTotal(rows).toFixed(2)].map(csvCell).join(",");
  return [head.join(","), ...body, total].join("\n");
}

// ---------------------------------------------------------------------------------------
// Remittance advice
// ---------------------------------------------------------------------------------------

export interface RemittanceInput {
  readonly companyName: string;
  readonly reference: string;
  readonly date: string;
  readonly supplier: string;
  readonly toSupplierNgn: number;
  readonly bills: readonly string[];
  readonly whtNgn: number;
  readonly advanceNgn: number;
  readonly bankReference?: string;
}

/** A short plain-text remittance advice, for WhatsApp or SMS. */
export function remittanceShareText(r: RemittanceInput): string {
  const parts = [`${r.companyName}: payment ${r.reference} dated ${r.date}.`, `We have paid ${r.supplier} ${naira(r.toSupplierNgn)}.`];
  if (r.bills.length > 0) parts.push(`For bill${r.bills.length === 1 ? "" : "s"} ${r.bills.join(", ")}.`);
  if (r.advanceNgn > 0) parts.push(`${naira(r.advanceNgn)} of it is an advance towards your next bill.`);
  if (r.whtNgn > 0) parts.push(`WHT of ${naira(r.whtNgn)} was withheld and will be paid to the tax office; your WHT credit note will follow.`);
  if (r.bankReference?.trim()) parts.push(`Bank reference: ${r.bankReference.trim()}.`);
  return parts.join(" ");
}

export function whatsAppRemittanceUrl(phone: string | undefined, text: string): string | null {
  return whatsAppReceiptUrl(phone, text);
}

// ---------------------------------------------------------------------------------------
// Approval and buttons
// ---------------------------------------------------------------------------------------

export function isAwaitingApproval(tx: { readonly typeId: string; readonly status?: string; readonly details?: Readonly<Record<string, string>> }): boolean {
  return isPaymentAwaitingApproval(tx);
}

/** Details saved with a payment waiting for approval. */
export function awaitingApprovalDetails(details: Readonly<Record<string, string>>): Record<string, string> {
  const { approvedBy: _a, approvedById: _b, approvedAt: _c, ...rest } = details;
  return { ...rest, approvalStage: "awaiting-approval" };
}

/** Details saved with an approved, posted payment (the approver's stamp). */
export function approvedDetails(
  details: Readonly<Record<string, string>>,
  approval: { readonly approvedBy: string; readonly approvedById: string; readonly approvedAt: string },
): Record<string, string> {
  const { approvalStage: _stage, ...rest } = details;
  return { ...rest, approvedBy: approval.approvedBy, approvedById: approval.approvedById, approvedAt: approval.approvedAt };
}

/**
 * New: Save draft or Post. Draft: Save draft, Post or Remove. Waiting for approval: Approve &
 * post, back to draft, or Remove (it never reached the books). Posted: read only, Void.
 */
export function supplierPaymentActions(
  mode: "create" | "edit",
  record: { readonly typeId: string; readonly status: string; readonly details?: Readonly<Record<string, string>> },
): DocumentActions & { readonly awaitingApproval: boolean } {
  if (mode === "edit" && isAwaitingApproval(record)) {
    return { canSaveDraft: true, canPost: true, canSaveChanges: false, canVoid: false, canRemove: true, locked: false, awaitingApproval: true };
  }
  return { ...documentActions(mode, record.status, { lockPosted: true }), awaitingApproval: false };
}

// ---------------------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------------------

/** Drop untouched rows: an empty item, an empty older-amount row, an empty advance. */
export function withoutBlankPaymentLines(lines: readonly TransactionLineItem[]): TransactionLineItem[] {
  return lines.filter((l) => {
    if (l.linkedTxId || l.itemId) return true;
    return l.unitPriceNgn > 0 || (isItemLine(l) && l.description.trim() !== "");
  });
}

export interface PaymentCheckInput {
  readonly status: string;
  readonly date: string;
  readonly counterparty: string;
  /** The supplier is a record in Admin. */
  readonly isRegisteredSupplier: boolean;
  readonly lines: readonly LineLike[];
  readonly money: PaymentMoney;
  /** The total before any advance used (bills, items and VAT, less WHT). */
  readonly owedNgn: number;
  readonly openBills: readonly OpenDocument[];
  /** What is owed to the supplier outside their open bills (null when not known). */
  readonly owedOutsideBills: number | null;
  readonly advanceAvailable: number;
  readonly advanceUsed: number;
  readonly bankCharges: number;
  /** The amount-to-pay box; null when left empty. */
  readonly amountToPay: number | null;
  readonly payFromRequired: boolean;
  readonly payFromCode: string;
}

const naira = (n: number) =>
  `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** What stops this payment being saved, in plain words (null when it can be saved). */
export function paymentSaveIssue(input: PaymentCheckInput): string | null {
  const draft = input.status === "Draft";
  if (!input.date) return "Enter the date the supplier was paid.";
  const supplier = input.counterparty.trim();
  if (!supplier) return "Pick the supplier you paid.";
  const lines = active(input.lines);
  const items = lines.filter((l) => isItemLine(l) && (l.unitPriceNgn > 0 || !!l.itemId || l.description.trim() !== ""));
  const noQty = items.findIndex((l) => !(l.quantity > 0));
  if (noQty >= 0) return `Item ${noQty + 1} needs a quantity above zero.`;
  const noPrice = items.findIndex((l) => !(l.unitPriceNgn > 0));
  if (noPrice >= 0) return `Item ${noPrice + 1} needs a price.`;
  const noDescription = items.findIndex((l) => !l.description.trim());
  if (noDescription >= 0) return `Item ${noDescription + 1} needs a description of what was bought.`;
  const onAccount = lines.filter((l) => !isItemLine(l) && lineAmount(l) > 0);
  if (onAccount.length > 0 && !input.isRegisteredSupplier) {
    return `"${supplier}" isn't a supplier in Admin. Paying a bill, an older amount or an advance needs a supplier account: pick one from the list, or add them in Admin first.`;
  }
  if (!draft && !(input.owedNgn > EPSILON)) {
    return "Nothing is being paid yet: tick a bill, add an item bought, or pay an advance.";
  }
  const over = overpaidBills(input.lines, input.openBills)[0];
  if (over) {
    return `${over.reference} has ${naira(over.owed)} owed, but this payment pays ${naira(over.paying)}. Record the extra ${naira(over.extra)} as an advance, or lower the amount.`;
  }
  if (input.owedOutsideBills !== null) {
    const extra = oldBalanceExtra(input.lines, input.owedOutsideBills);
    if (extra > EPSILON) {
      return `You owe ${supplier} ${naira(Math.max(0, input.owedOutsideBills))} outside their open bills, but this payment pays ${naira(extra)} more than that. Tick the bill it is for, or record the extra as an advance.`;
    }
  }
  if (input.advanceUsed < 0) return "The advance used can't be below zero.";
  if (input.advanceUsed > input.advanceAvailable + EPSILON) {
    return `Only ${naira(Math.max(0, input.advanceAvailable))} of advances to ${supplier} is left to use.`;
  }
  if (input.advanceUsed > Math.max(0, input.owedNgn) + EPSILON) {
    return `The advance used (${naira(input.advanceUsed)}) is more than this payment (${naira(Math.max(0, input.owedNgn))}).`;
  }
  if (input.advanceUsed > EPSILON && lines.some(isAdvanceLine)) {
    return "A payment can't both pay a new advance and use an old one. Take the advance off, or use less of the old one.";
  }
  if (input.bankCharges < 0) return "Bank charges can't be below zero.";
  if (!draft && input.amountToPay !== null) {
    const left = round2(input.amountToPay - input.money.toSupplierNgn);
    if (left > EPSILON) {
      return `${naira(left)} of the amount to pay isn't applied yet. Use "Pay oldest bills first", tick a bill, or record it as an advance.`;
    }
    if (left < -EPSILON) {
      return `The bills and items add up to ${naira(-left)} more than the amount to pay. Lower them, or correct the amount.`;
    }
  }
  if (input.payFromRequired && !input.payFromCode) return "Choose the bank or cash account the money was paid from.";
  return null;
}
