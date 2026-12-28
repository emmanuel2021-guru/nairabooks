/**
 * Accounting rules for goods receipts (Purchases / Receive Inventory) that the ledger's posting
 * rules (posting-rules.ts) and the editor share. No imports from posting-rules, so both sides can
 * use it without a cycle.
 *
 * How a receipt is settled decides what it posts:
 * - "bill-later": the supplier's bill comes later. DR stock / CR Goods Received Not Invoiced
 *   (no VAT or WHT: those are on the bill). The bill that picks this receipt clears that account.
 * - "invoice-with-goods": the supplier's invoice came with the goods, so the receipt is the bill.
 *   DR stock + Input VAT / CR Trade Payables (after WHT) + WHT Payable.
 * - "paid-now": paid on delivery. DR stock + Input VAT / CR the bank picked (after WHT) + WHT.
 * Receipts saved before this choice existed have no `receiptSettlement` and keep posting as
 * "invoice-with-goods", which is how they were always posted.
 */

export type ReceiptSettlement = "bill-later" | "invoice-with-goods" | "paid-now";

export const GOODS_RECEIPT_TYPE = "purchases-receive-inventory";

export const RECEIPT_SETTLEMENT_LABELS: Readonly<Record<ReceiptSettlement, string>> = {
  "bill-later": "Supplier will send a bill later",
  "invoice-with-goods": "Supplier's invoice came with the goods",
  "paid-now": "Paid now from a bank account",
};

export const RECEIPT_SETTLEMENT_HINTS: Readonly<Record<ReceiptSettlement, string>> = {
  "bill-later":
    "Stock goes up now. What you owe is held as \u201cgoods received, not yet billed\u201d until you record the supplier's bill from this receipt. VAT and WHT go on that bill.",
  "invoice-with-goods":
    "This receipt is the bill: stock, Input VAT and what you owe the supplier are recorded now. Don't enter a separate bill for these goods.",
  "paid-now": "Stock and Input VAT are recorded now and the money comes out of the bank account you pick.",
};

interface SettlementInput {
  readonly typeId: string;
  readonly details?: Readonly<Record<string, string>>;
}

/** How a goods receipt is settled; older receipts (no choice saved) post as the bill. */
export function receiptSettlementOf(tx: SettlementInput): ReceiptSettlement {
  const s = tx.details?.receiptSettlement;
  return s === "bill-later" || s === "paid-now" ? s : "invoice-with-goods";
}

/**
 * Whether a document adds to what the supplier is owed in Trade Payables. Goods receipts do only
 * when they are the bill; every other type is unaffected (true).
 */
export function raisesSupplierPayable(tx: SettlementInput): boolean {
  if (tx.typeId !== GOODS_RECEIPT_TYPE) return true;
  return receiptSettlementOf(tx) === "invoice-with-goods";
}

/** Whether VAT and WHT are worked out on this document (not on a receipt waiting for its bill). */
export function receiptCarriesTax(tx: SettlementInput): boolean {
  return tx.typeId !== GOODS_RECEIPT_TYPE || receiptSettlementOf(tx) !== "bill-later";
}

// ---------------------------------------------------------------------------------------
// Landed costs: freight, clearing and customs duty added into the stock's cost (IAS 2.11)
// ---------------------------------------------------------------------------------------

export interface LandedCost {
  readonly label: string;
  readonly amountNgn: number;
  /** Charged with 7.5% VAT (e.g. a haulier's invoice); customs duty is not. */
  readonly vat: boolean;
}

/** The landed costs saved on a receipt (details.landedCosts, JSON). Bad data reads as none. */
export function parseLandedCosts(details?: Readonly<Record<string, string>>): LandedCost[] {
  const raw = details?.landedCosts;
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((c: unknown) => {
      if (typeof c !== "object" || c === null) return [];
      const o = c as Record<string, unknown>;
      const amount = typeof o.amountNgn === "number" ? o.amountNgn : Number(o.amountNgn);
      if (!Number.isFinite(amount) || amount <= 0) return [];
      return [{ label: String(o.label ?? "").trim() || "Landed cost", amountNgn: Math.round(amount * 100) / 100, vat: o.vat === true }];
    });
  } catch {
    return [];
  }
}

export function serializeLandedCosts(costs: readonly LandedCost[]): string {
  const kept = costs.filter((c) => c.amountNgn > 0 || c.label.trim());
  return kept.length === 0 ? "" : JSON.stringify(kept.map((c) => ({ label: c.label, amountNgn: c.amountNgn, vat: c.vat })));
}

/** Landed costs in kobo: the total and the part that carries VAT. Only goods receipts have them. */
export function landedCostKobo(tx: SettlementInput): { readonly total: number; readonly taxable: number } {
  if (tx.typeId !== GOODS_RECEIPT_TYPE) return { total: 0, taxable: 0 };
  let total = 0;
  let taxable = 0;
  for (const c of parseLandedCosts(tx.details)) {
    const k = Math.round(c.amountNgn * 100);
    total += k;
    if (c.vat) taxable += k;
  }
  return { total, taxable };
}

/**
 * Spread `totalKobo` over lines in proportion to their value (kobo), to the kobo: the last line
 * with value takes the rounding difference, so the shares always add up to the total. Lines are
 * given as their values; `eligible` picks which ones share (stock lines). With no eligible value,
 * every line with value shares; with no value at all, nothing is allocated.
 */
export function allocateByValue(
  lineValues: readonly number[],
  totalKobo: number,
  eligible: (index: number) => boolean = () => true,
): number[] {
  const shares = lineValues.map(() => 0);
  if (totalKobo <= 0) return shares;
  let pick = lineValues.map((v, i) => (v > 0 && eligible(i) ? i : -1)).filter((i) => i >= 0);
  if (pick.length === 0) pick = lineValues.map((v, i) => (v > 0 ? i : -1)).filter((i) => i >= 0);
  if (pick.length === 0) return shares;
  const base = pick.reduce((s, i) => s + lineValues[i]!, 0);
  let given = 0;
  pick.forEach((i, n) => {
    const share = n === pick.length - 1 ? totalKobo - given : Math.round((totalKobo * lineValues[i]!) / base);
    shares[i] = share;
    given += share;
  });
  return shares;
}

// ---------------------------------------------------------------------------------------
// Line accounts on purchases
// ---------------------------------------------------------------------------------------

interface AccountLike {
  readonly code: string;
  readonly name: string;
  readonly category: string;
}

/**
 * Accounts a goods receipt line can be charged to: stock and other assets you buy (equipment)
 * and expenses. Bank, cash, clearing, receivables, tax and accumulated depreciation are left out,
 * as are payables, equity and income: the other side of the entry is posted automatically.
 * Same rule as purchase order lines (purchase-order-rules.ts `isPurchaseLineAccount`).
 */
export function isGoodsReceiptLineAccount(account: AccountLike): boolean {
  if (account.category === "EXPENSE") return true;
  if (account.category !== "ASSET") return false;
  return !/bank|cash|till|clearing|receivable|wht|vat|tax|depreciation/i.test(account.name);
}
