/**
 * Supplier credits (vendor credit memos): the pure rules behind the supplier credit page.
 *
 * - which bills can be credited, and the lines a credit copies from one (at the price the bill
 *   charged, less what earlier supplier credits already took back);
 * - the WHT rate the credit gives back (the one its bill held back);
 * - how the credit is given (taken off what you owe, or refunded into a bank account:
 *   posting-rules.ts `supplierCreditKind`), and the checks before posting, including stock;
 * - what you owe the supplier after it, and the credits already taken off open bills.
 * The page only shows these; the ledger entry itself is built in posting-rules.ts.
 */
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import {
  SUPPLIER_CREDIT_METHOD_LABELS,
  isPostingTransaction,
  supplierCreditKind,
  supplierCreditSettlement,
  type SupplierCreditKind,
} from "@/lib/posting-rules";

export { SUPPLIER_CREDIT_METHOD_LABELS, supplierCreditKind, type SupplierCreditKind };

/** Documents that raised what you owe a supplier and can be credited. */
export const CREDITABLE_BILL_TYPES: ReadonlySet<string> = new Set(["bills", "purchases-receive-inventory"]);

/** Statuses a supplier credit can have, in plain words. */
export const SUPPLIER_CREDIT_STATUS_OPTIONS = [
  { value: "Posted", label: "Posted — credit recorded" },
  { value: "Draft", label: "Draft — not posted yet" },
  { value: "Voided", label: "Voided — cancelled, not posted" },
] as const;

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const EPSILON = 0.005;
const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const lineQty = (l: Pick<TransactionLineItem, "quantity">) => (Number.isFinite(l.quantity) ? Math.max(0, l.quantity) : 0);

/** An unpaid bill of the supplier, with what is still owed on it (after WHT). */
export interface CreditableBill {
  readonly txId: string;
  readonly reference: string;
  readonly date: string;
  readonly totalNgn: number;
  readonly outstandingNgn: number;
}

/** The supplier's bills that still have money owed, oldest first. */
export function creditableBills(
  openDocuments: readonly { txId: string; reference: string; date: string; totalNgn: number; outstandingNgn: number }[],
  transactions: readonly Pick<TransactionRecord, "id" | "typeId">[],
): CreditableBill[] {
  const typeById = new Map(transactions.map((t) => [t.id, t.typeId]));
  return openDocuments
    .filter((d) => CREDITABLE_BILL_TYPES.has(typeById.get(d.txId) ?? "") && d.outstandingNgn > EPSILON)
    .map((d) => ({ txId: d.txId, reference: d.reference, date: d.date, totalNgn: d.totalNgn, outstandingNgn: d.outstandingNgn }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));
}

/**
 * The WHT rate (%) a bill held back, on its amount before VAT: what a credit against it gives
 * back. 0 for a bill without WHT. Kept to 4 decimals (bills can mix rates across lines).
 */
export function billWhtRatePct(bill: Pick<TransactionRecord, "amountNgn" | "vatAmountNgn" | "whtAmountNgn">): number {
  const base = (bill.amountNgn ?? 0) - (bill.vatAmountNgn ?? 0);
  const wht = bill.whtAmountNgn ?? 0;
  if (!(base > EPSILON) || !(wht > 0)) return 0;
  return Math.round((wht / base) * 100 * 10_000) / 10_000;
}

/**
 * Quantities already credited per bill line, from the other posted supplier credits against
 * this bill (drafts and voided ones don't count).
 */
export function creditedBillQuantities(
  billId: string,
  transactions: readonly TransactionRecord[],
  excludeTxId?: string,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of transactions) {
    if (t.id === excludeTxId || t.typeId !== "vendor-credit-memos" || !isPostingTransaction(t)) continue;
    if (t.details?.originalBillId !== billId) continue;
    for (const l of t.lineItems) {
      if (!l.sourceLineId) continue;
      out.set(l.sourceLineId, round2((out.get(l.sourceLineId) ?? 0) + lineQty(l)));
    }
  }
  return out;
}

/** How many of a bill line can still be credited. */
export function quantityLeftOnBill(billLine: Pick<TransactionLineItem, "id" | "quantity">, credited: ReadonlyMap<string, number>): number {
  return Math.max(0, round2(lineQty(billLine) - (credited.get(billLine.id) ?? 0)));
}

/**
 * Credit lines copied from a bill: same description, stock item, account, price and VAT as
 * billed, for the quantity not yet credited. Lines the bill copied from a goods receipt keep
 * their stock item; their account falls back to `fallbackAccount` (the bill posted them to the
 * goods-received clearing account, which a credit doesn't use).
 */
export function creditLinesFromBill(
  bill: Pick<TransactionRecord, "id" | "lineItems" | "vatAmountNgn">,
  credited: ReadonlyMap<string, number>,
  fallbackAccount: string,
  stamp = Date.now().toString(36),
): TransactionLineItem[] {
  const billHadVat = (bill.vatAmountNgn ?? 0) > 0;
  const out: TransactionLineItem[] = [];
  bill.lineItems.forEach((l, i) => {
    if (l.selected === false || !(l.unitPriceNgn > 0)) return;
    const left = quantityLeftOnBill(l, credited);
    if (left <= 0) return;
    out.push({
      id: `vc-${stamp}-${i + 1}`,
      description: l.description,
      accountCode: l.linkedTxId ? fallbackAccount : l.accountCode || fallbackAccount,
      quantity: left,
      unitPriceNgn: l.unitPriceNgn,
      vatApplicable: billHadVat && l.vatApplicable !== false,
      selected: true,
      sourceLineId: l.id,
      ...(l.itemId ? { itemId: l.itemId } : {}),
    });
  });
  return out;
}

/** What you owe the supplier once this credit is posted (positive: you owe them). */
export function balanceAfterSupplierCredit(
  balanceBefore: number,
  credit: { readonly paymentMethod: string; readonly amountNgn: number; readonly whtAmountNgn: number },
): number {
  return round2(balanceBefore - supplierCreditSettlement(credit).amount);
}

/** "You owe them ₦…", "They owe you ₦… in credit" or "Nothing owed" (balance: positive = you owe). */
export function describeSupplierBalance(balance: number): string {
  if (balance > EPSILON) return `You owe them ${naira(balance)}`;
  if (balance < -EPSILON) return `They owe you ${naira(-balance)} in credit`;
  return "Nothing owed";
}

/** Credit the supplier owes you now (your balance with them is in credit), else 0. */
export function unusedSupplierCredit(balanceNgn: number | null): number {
  return balanceNgn !== null && balanceNgn < -EPSILON ? round2(-balanceNgn) : 0;
}

export interface StockLineLike {
  readonly description: string;
  readonly quantity: number;
  readonly itemId?: string;
  readonly selected?: boolean;
}

/**
 * The first line that sends back more of a stock item than is on hand, in plain words, or null.
 * Lines of the same item are added up. `onHand` is before this credit; `names` gives item names.
 */
export function stockReturnIssue(
  lines: readonly StockLineLike[],
  onHand: ReadonlyMap<string, number>,
  names: ReadonlyMap<string, string>,
): string | null {
  const wanted = new Map<string, number>();
  for (const l of lines) {
    if (l.selected === false || !l.itemId || !onHand.has(l.itemId)) continue;
    wanted.set(l.itemId, round2((wanted.get(l.itemId) ?? 0) + lineQty(l)));
  }
  for (const [itemId, qty] of wanted) {
    const have = Math.max(0, onHand.get(itemId) ?? 0);
    if (qty > have + EPSILON) {
      const name = names.get(itemId) ?? "this item";
      return `You only have ${have} of ${name} in stock, so you can't send back ${qty}. Lower the quantity, or record the stock you received first.`;
    }
  }
  return null;
}

export interface SupplierCreditCheckInput {
  readonly paymentMethod: string;
  /** What comes off what you owe: the total less the WHT given back. */
  readonly netNgn: number;
  readonly lines: readonly TransactionLineItem[];
  /** The bill it is applied to, when one is picked. */
  readonly bill?: {
    readonly reference: string;
    readonly outstandingNgn: number;
    readonly lineItems: readonly TransactionLineItem[];
  };
  /** Quantities other supplier credits already took back on that bill. */
  readonly credited?: ReadonlyMap<string, number>;
  /** The bank or till account a refund came into. */
  readonly refundAccountCode?: string;
  /** From stockReturnIssue, when stock is short. */
  readonly stockIssue?: string | null;
}

/** The first thing that stops this supplier credit being posted, in plain words, or null. */
export function supplierCreditSaveIssue(input: SupplierCreditCheckInput): string | null {
  const kind = supplierCreditKind(input.paymentMethod);
  if (kind === "refund" && !input.refundAccountCode?.trim()) {
    return "Pick the bank or till account the supplier's refund came into.";
  }
  if (input.bill) {
    const credited = input.credited ?? new Map<string, number>();
    for (const [i, l] of input.lines.entries()) {
      if (l.selected === false || !l.sourceLineId) continue;
      const source = input.bill.lineItems.find((s) => s.id === l.sourceLineId);
      if (!source) continue;
      const left = quantityLeftOnBill(source, credited);
      if (lineQty(l) > left + EPSILON) {
        return `Line ${i + 1} credits ${lineQty(l)}, but only ${left} of "${source.description}" on ${input.bill.reference} is left to credit.`;
      }
    }
    if (kind === "reduce" && input.netNgn > input.bill.outstandingNgn + EPSILON) {
      return `This credit (${naira(input.netNgn)}) is more than you still owe on ${input.bill.reference} (${naira(input.bill.outstandingNgn)}). Lower it, or choose "${SUPPLIER_CREDIT_METHOD_LABELS.refund}" for the part you already paid.`;
    }
  }
  return input.stockIssue ?? null;
}

/** A posted supplier credit already taken off one of the bills still open. */
export interface SupplierCreditOnBill {
  readonly reference: string;
  readonly billReference: string;
  readonly amountNgn: number;
}

/**
 * Posted supplier credits applied to bills that are still open, so a payment can say the amounts
 * owed already have them taken off.
 */
export function supplierCreditsOnOpenBills(
  openBills: readonly { readonly txId: string; readonly reference: string }[],
  transactions: readonly TransactionRecord[],
): SupplierCreditOnBill[] {
  const byId = new Map(openBills.map((d) => [d.txId, d.reference]));
  const out: SupplierCreditOnBill[] = [];
  for (const t of transactions) {
    if (t.typeId !== "vendor-credit-memos" || !isPostingTransaction(t)) continue;
    const settled = supplierCreditSettlement(t);
    const billReference = settled.billId ? byId.get(settled.billId) : undefined;
    if (!billReference || settled.amount <= 0) continue;
    out.push({ reference: t.reference, billReference, amountNgn: round2(settled.amount) });
  }
  return out;
}
