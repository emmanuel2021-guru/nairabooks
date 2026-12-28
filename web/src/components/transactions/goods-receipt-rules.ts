/**
 * Goods receipts (Purchases / Receive Inventory): the rules behind the page, free of React so
 * they can be tested alone. The posting side (what each settlement posts, landed costs, which
 * line accounts are allowed) is in lib/goods-receipt-posting.ts and re-exported here.
 *
 * Links between documents:
 * - a receipt against a purchase order: `details.linkedPoId` (+ `linkedPoNumber` for display),
 *   and each line's `sourceLineId` = the order line it receives;
 * - a bill raised from a receipt: each bill line's `linkedTxId` = the receipt, `sourceLineId` =
 *   the receipt line (or `landed-<n>` for its landed costs). The receipt is "billed" while a
 *   posted bill carries it.
 */
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import {
  GOODS_RECEIPT_TYPE,
  parseLandedCosts,
  receiptSettlementOf,
  type ReceiptSettlement,
} from "@/lib/goods-receipt-posting";

export {
  GOODS_RECEIPT_TYPE,
  RECEIPT_SETTLEMENT_HINTS,
  RECEIPT_SETTLEMENT_LABELS,
  allocateByValue,
  isGoodsReceiptLineAccount,
  parseLandedCosts,
  raisesSupplierPayable,
  receiptSettlementOf,
  serializeLandedCosts,
  type LandedCost,
  type ReceiptSettlement,
} from "@/lib/goods-receipt-posting";

export const RECEIPT_SETTLEMENTS: readonly ReceiptSettlement[] = ["bill-later", "invoice-with-goods", "paid-now"];

/** Saved and in the books: not a draft, not voided. */
function isLive(t: Pick<TransactionRecord, "status">): boolean {
  return t.status !== "Draft" && t.status !== "Voided";
}

function sameParty(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase() && a.trim() !== "";
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

// ---------------------------------------------------------------------------------------
// Receiving against a purchase order
// ---------------------------------------------------------------------------------------

export interface PoLineReceipt {
  readonly lineId: string;
  readonly itemId?: string;
  readonly description: string;
  readonly ordered: number;
  readonly received: number;
  readonly outstanding: number;
}

/**
 * How much of each order line (by line id) has been received. Goods receipts against the order
 * count, and so do bills raised straight from the order (not from a receipt): per line, the larger
 * of the two, so goods received and then billed from the order are not counted twice.
 */
export function receivedByPoLine(
  po: Pick<TransactionRecord, "id" | "reference" | "lineItems">,
  transactions: readonly Pick<TransactionRecord, "id" | "typeId" | "status" | "details" | "lineItems">[],
): Map<string, number> {
  const onReceipts = new Map<string, number>();
  const onBills = new Map<string, number>();
  const poLines = po.lineItems.filter((l) => l.selected !== false);
  const ref = po.reference.trim().toLowerCase();
  for (const t of transactions) {
    if (t.id === po.id || !isLive(t)) continue;
    // Older receipts only have the PO number typed in "Linked PO #".
    const linked =
      t.details?.linkedPoId === po.id ||
      (!t.details?.linkedPoId && !!ref && (t.details?.linkedPoNumber ?? "").trim().toLowerCase() === ref);
    if (!linked) continue;
    const into = t.typeId === GOODS_RECEIPT_TYPE ? onReceipts : t.typeId === "bills" ? onBills : null;
    if (!into) continue;
    for (const l of t.lineItems) {
      if (l.selected === false || !(l.quantity > 0)) continue;
      if (t.typeId === "bills" && l.linkedTxId) continue; // billed from a receipt: counted there
      // Lines without a link (older receipts) match the order line by stock item, then description.
      const desc = l.description.trim().toLowerCase();
      const match =
        (l.sourceLineId && poLines.find((o) => o.id === l.sourceLineId)) ||
        (l.itemId && poLines.find((o) => o.itemId === l.itemId)) ||
        (desc && poLines.find((o) => o.description.trim().toLowerCase() === desc));
      if (!match) continue;
      into.set(match.id, round3((into.get(match.id) ?? 0) + l.quantity));
    }
  }
  const out = new Map<string, number>();
  for (const id of new Set([...onReceipts.keys(), ...onBills.keys()])) {
    out.set(id, Math.max(onReceipts.get(id) ?? 0, onBills.get(id) ?? 0));
  }
  return out;
}

/** Ordered, received and still to come on each order line. */
export function poLineReceipts(po: TransactionRecord, transactions: readonly TransactionRecord[]): PoLineReceipt[] {
  const received = receivedByPoLine(po, transactions);
  return po.lineItems
    .filter((l) => l.selected !== false && (l.description.trim() !== "" || l.unitPriceNgn > 0))
    .map((l) => {
      const ordered = Math.max(0, l.quantity);
      const got = received.get(l.id) ?? 0;
      return {
        lineId: l.id,
        ...(l.itemId ? { itemId: l.itemId } : {}),
        description: l.description.trim() || "Unnamed line",
        ordered,
        received: got,
        outstanding: Math.max(0, round3(ordered - got)),
      };
    });
}

export function poReceiptState(po: TransactionRecord, transactions: readonly TransactionRecord[]): "none" | "part" | "full" {
  const lines = poLineReceipts(po, transactions);
  if (lines.length > 0 && lines.every((l) => l.outstanding === 0)) return "full";
  return lines.some((l) => l.received > 0) ? "part" : "none";
}

/**
 * Order lines this receipt takes more of than is still to come (an over-delivery), for a warning:
 * received elsewhere is worked out without this receipt.
 */
export function overReceivedLines(
  receipt: Pick<TransactionRecord, "id" | "lineItems">,
  po: TransactionRecord,
  transactions: readonly TransactionRecord[],
): { readonly description: string; readonly receiving: number; readonly outstanding: number }[] {
  const others = transactions.filter((t) => t.id !== receipt.id);
  const progress = new Map(poLineReceipts(po, others).map((p) => [p.lineId, p]));
  const receiving = new Map<string, number>();
  for (const l of receipt.lineItems) {
    if (!l.sourceLineId || l.selected === false) continue;
    receiving.set(l.sourceLineId, (receiving.get(l.sourceLineId) ?? 0) + Math.max(0, l.quantity));
  }
  const out: { description: string; receiving: number; outstanding: number }[] = [];
  for (const [lineId, qty] of receiving) {
    const p = progress.get(lineId);
    if (p && qty > p.outstanding + 1e-9) out.push({ description: p.description, receiving: qty, outstanding: p.outstanding });
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// Billing receipts (goods received, not yet billed)
// ---------------------------------------------------------------------------------------

/** The live bill that carries this receipt, if any (other than `excludeBillId`). */
export function billForReceipt(
  receiptId: string,
  transactions: readonly TransactionRecord[],
  excludeBillId?: string,
): TransactionRecord | undefined {
  return transactions.find(
    (t) => t.typeId === "bills" && t.id !== excludeBillId && isLive(t) && t.lineItems.some((l) => l.linkedTxId === receiptId),
  );
}

/** Receipts from this supplier still waiting for their bill, oldest first. */
export function unbilledReceipts(
  supplier: string,
  transactions: readonly TransactionRecord[],
  excludeBillId?: string,
): TransactionRecord[] {
  return transactions
    .filter(
      (t) =>
        t.typeId === GOODS_RECEIPT_TYPE &&
        isLive(t) &&
        receiptSettlementOf(t) === "bill-later" &&
        sameParty(t.counterparty, supplier) &&
        !billForReceipt(t.id, transactions, excludeBillId),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));
}

/** Value of a receipt held as "goods received, not yet billed": its lines plus landed costs. */
export function receiptValueNgn(receipt: Pick<TransactionRecord, "lineItems" | "details">): number {
  let kobo = 0;
  for (const l of receipt.lineItems) {
    if (l.selected === false) continue;
    kobo += Math.round(Math.max(0, l.quantity) * l.unitPriceNgn * 100);
  }
  for (const c of parseLandedCosts(receipt.details)) kobo += Math.round(c.amountNgn * 100);
  return kobo / 100;
}

/**
 * The bill lines for a receipt: one per goods line and one per landed cost, at the receipt's
 * value, each linked back to it. They carry no stock item (the stock came in on the receipt) and
 * post to Goods Received Not Invoiced; VAT follows each line's own tick.
 */
export function billLinesFromReceipt(
  receipt: Pick<TransactionRecord, "id" | "reference" | "lineItems" | "details">,
  account: string,
  newLineId: (i: number) => string,
): TransactionLineItem[] {
  const lines: TransactionLineItem[] = [];
  for (const l of receipt.lineItems) {
    if (l.selected === false || !(l.quantity > 0) || !(l.unitPriceNgn > 0)) continue;
    lines.push({
      id: newLineId(lines.length),
      description: `${receipt.reference}: ${l.description.trim() || "Goods received"}`,
      accountCode: account,
      quantity: l.quantity,
      unitPriceNgn: l.unitPriceNgn,
      vatApplicable: l.vatApplicable,
      linkedTxId: receipt.id,
      sourceLineId: l.id,
    });
  }
  parseLandedCosts(receipt.details).forEach((c, i) => {
    lines.push({
      id: newLineId(lines.length),
      description: `${receipt.reference}: ${c.label}`,
      accountCode: account,
      quantity: 1,
      unitPriceNgn: c.amountNgn,
      vatApplicable: c.vat,
      linkedTxId: receipt.id,
      sourceLineId: `landed-${i}`,
    });
  });
  return lines;
}

/** A bill line copied from a receipt: its quantity and price are fixed (they clear the receipt). */
export function isLineFromReceipt(line: Pick<TransactionLineItem, "linkedTxId">): boolean {
  return Boolean(line.linkedTxId);
}

/** Why a receipt can't be voided yet: a bill that carries it must be voided first. */
export function receiptVoidBlocker(receiptId: string, transactions: readonly TransactionRecord[]): string | null {
  const bill = billForReceipt(receiptId, transactions);
  return bill ? `This receipt is on bill ${bill.reference}. Void that bill first, then void the receipt.` : null;
}

// ---------------------------------------------------------------------------------------
// Supplier invoice numbers
// ---------------------------------------------------------------------------------------

/**
 * Another live bill or goods receipt from the same supplier with the same supplier invoice
 * number (the same invoice entered twice), or undefined.
 */
export function duplicateSupplierInvoice(
  doc: { readonly id: string; readonly supplier: string; readonly invoiceNo: string | undefined },
  transactions: readonly TransactionRecord[],
): TransactionRecord | undefined {
  const no = doc.invoiceNo?.trim().toLowerCase();
  if (!no) return undefined;
  return transactions.find(
    (t) =>
      t.id !== doc.id &&
      (t.typeId === "bills" || t.typeId === GOODS_RECEIPT_TYPE) &&
      isLive(t) &&
      sameParty(t.counterparty, doc.supplier) &&
      t.details?.vendorInvoiceNo?.trim().toLowerCase() === no,
  );
}

// ---------------------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------------------

export interface ReceiptSaveInput {
  readonly status: string;
  readonly supplier: string;
  readonly supplierIsRegistered: boolean;
  readonly date: string;
  readonly dueDate?: string;
  readonly settlement: ReceiptSettlement;
  readonly bankAccountCode?: string;
  readonly lines: readonly Pick<TransactionLineItem, "description" | "quantity" | "unitPriceNgn" | "selected">[];
  readonly duplicateOf?: string;
}

/**
 * Everything that stops a receipt being posted, all at once (a draft only needs the supplier).
 * Empty when it can be saved.
 */
export function receiptSaveIssues(input: ReceiptSaveInput): string[] {
  const issues: string[] = [];
  const draft = input.status === "Draft";
  if (!input.supplier.trim()) issues.push("Pick the supplier these goods came from.");
  else if (!input.supplierIsRegistered)
    issues.push(`"${input.supplier.trim()}" isn't a supplier in Admin. Pick one from the list, or add them in Admin first.`);
  if (!input.date) issues.push("Enter the date the goods arrived.");
  if (draft) return issues;
  const lines = input.lines.filter((l) => l.selected !== false);
  lines.forEach((l, i) => {
    if (l.unitPriceNgn > 0 && !(l.quantity > 0)) issues.push(`Line ${i + 1} has a price but no quantity. Enter a quantity above zero.`);
    if (l.unitPriceNgn > 0 && !l.description.trim()) issues.push(`Line ${i + 1} needs a description of the goods received.`);
  });
  if (!lines.some((l) => l.quantity > 0 && l.unitPriceNgn > 0)) issues.push("Add at least one line with a quantity and a price.");
  if (input.settlement === "paid-now" && !input.bankAccountCode) issues.push("Pick the bank account the supplier was paid from.");
  if (input.dueDate && input.date && input.dueDate < input.date) issues.push("The due date can't be before the date the goods arrived.");
  if (input.duplicateOf) issues.push(`This supplier invoice number is already on ${input.duplicateOf}. Check it isn't the same invoice entered twice.`);
  return issues;
}

/** One message for the error banner: a single problem as is, several as a numbered list. */
export function issuesMessage(issues: readonly string[]): string | null {
  if (issues.length === 0) return null;
  if (issues.length === 1) return issues[0]!;
  return `Fix these before saving: ${issues.map((m, i) => `(${i + 1}) ${m}`).join(" ")}`;
}

/** The figure beside the totals: what is owed to the supplier now, held until the bill, or paid. */
export function receiptOwedLine(
  settlement: ReceiptSettlement,
  totals: { readonly grandTotal: number; readonly whtAmount: number; readonly subtotal: number },
): { readonly label: string; readonly amountNgn: number } {
  const net = Math.round((totals.grandTotal - totals.whtAmount) * 100) / 100;
  if (settlement === "bill-later") return { label: "Held until the supplier's bill:", amountNgn: totals.subtotal };
  if (settlement === "paid-now") return { label: "Paid from the bank (after WHT):", amountNgn: net };
  return { label: "You owe the supplier (after WHT):", amountNgn: net };
}
