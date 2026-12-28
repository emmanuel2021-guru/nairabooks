/**
 * Purchase orders: the rules behind the page, kept free of React so they can be tested alone.
 *
 * A purchase order never posts to the books. It goes
 *   Draft -> (Waiting for approval, when over the company's limit) -> Open (issued to the
 *   supplier) -> Part received -> Fully received, or Closed by hand, or Cancelled.
 * The stages are stored on the existing statuses: Draft, Pending, Open, Posted (closed by hand)
 * and Voided (cancelled). "Part received" and "Fully received" are never stored: they are worked
 * out from the goods received notes and bills raised against the order. Orders saved before this
 * were all saved as "Posted" with no `closedOn`, so they read as Open.
 */
import { addDays } from "@/components/admin/party-rules";
import { roundNaira, toKobo } from "@/lib/posting-rules";
import { receivedByPoLine } from "@/components/transactions/goods-receipt-rules";
import type {
  TransactionLineItem,
  TransactionRecord,
  TransactionStatus,
} from "@/components/transactions/transactions-data";

type Details = Readonly<Record<string, string>> | undefined;

export type PurchaseOrderStage =
  | "draft"
  | "waiting"
  | "open"
  | "part-received"
  | "received"
  | "closed"
  | "cancelled";

/** The statuses an order can be saved with, in plain words (the received stages are worked out). */
export const PO_STATUS_OPTIONS = [
  { value: "Draft", label: "Draft — not sent" },
  { value: "Pending", label: "Waiting for approval" },
  { value: "Open", label: "Open — sent to supplier" },
  { value: "Posted", label: "Closed" },
  { value: "Voided", label: "Cancelled" },
] as const satisfies readonly { readonly value: TransactionStatus; readonly label: string }[];

const STAGE_LABEL: Readonly<Record<PurchaseOrderStage, string>> = {
  draft: "Draft",
  waiting: "Waiting for approval",
  open: "Open",
  "part-received": "Part received",
  received: "Fully received",
  closed: "Closed",
  cancelled: "Cancelled",
};

export function poStageLabel(stage: PurchaseOrderStage): string {
  return STAGE_LABEL[stage];
}

/** Payment terms a supplier can be on (the supplier's own terms are added when not listed). */
export const PO_PAYMENT_TERMS = [
  "Pay on Delivery",
  "Advance Deposit 50%",
  "Net 7 Days",
  "Net 14 Days",
  "Net 30 Days",
  "Net 60 Days",
] as const;

/** Days from the order date to the expected delivery on a new order. */
export const DEFAULT_LEAD_DAYS = 7;

// ---------------------------------------------------------------------------------------
// Received quantities
// ---------------------------------------------------------------------------------------

/** How much of each order line (by line id) has been received so far. */
export type ReceivedByLine = ReadonlyMap<string, number>;

export interface LineProgress {
  readonly lineId: string;
  readonly description: string;
  readonly ordered: number;
  readonly received: number;
  readonly outstanding: number;
  readonly outstandingNgn: number;
}

/** Lines that order something (a description or a price), blank lines left out. */
export function orderedLines(lines: readonly TransactionLineItem[]): TransactionLineItem[] {
  return lines.filter((l) => l.selected !== false && (l.description.trim() !== "" || l.unitPriceNgn > 0));
}

/** Ordered, received and still to come, per line (never below zero, over-deliveries capped). */
export function lineProgress(
  lines: readonly TransactionLineItem[],
  received: ReceivedByLine,
): LineProgress[] {
  return orderedLines(lines).map((l) => {
    const ordered = Math.max(0, l.quantity);
    const got = Math.max(0, received.get(l.id) ?? 0);
    const outstanding = Math.max(0, roundQty(ordered - got));
    return {
      lineId: l.id,
      description: l.description.trim() || "Unnamed line",
      ordered,
      received: got,
      outstanding,
      outstandingNgn: roundNaira(outstanding * l.unitPriceNgn),
    };
  });
}

function roundQty(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Where an order stands, from its saved status and what has been received against it. */
export function purchaseOrderStage(
  record: Pick<TransactionRecord, "status" | "details" | "lineItems">,
  received: ReceivedByLine = new Map(),
): PurchaseOrderStage {
  switch (record.status) {
    case "Voided":
      return "cancelled";
    case "Draft":
      return "draft";
    case "Pending":
      return "waiting";
    default:
      break;
  }
  // Closed by hand: only when someone pressed Close (older orders were all saved "Posted").
  if (record.status === "Posted" && record.details?.closedOn) return "closed";
  const progress = lineProgress(record.lineItems, received);
  if (progress.length > 0 && progress.every((p) => p.outstanding === 0)) return "received";
  if (progress.some((p) => p.received > 0)) return "part-received";
  return "open";
}

/** Goods can be received (or billed) against an issued order that still has something to come. */
export function canReceiveAgainst(stage: PurchaseOrderStage): boolean {
  return stage === "open" || stage === "part-received";
}

/** Only an order nobody has received anything against can be deleted outright. */
export function canRemoveOrder(stage: PurchaseOrderStage): boolean {
  return stage === "draft" || stage === "waiting";
}

export function canCancelOrder(stage: PurchaseOrderStage): boolean {
  return stage === "open" || stage === "waiting";
}

export function canCloseOrder(stage: PurchaseOrderStage): boolean {
  return stage === "part-received";
}

/** An issued order is read only: to change it, cancel it and raise a new one (or copy it). */
export function isOrderLocked(stage: PurchaseOrderStage): boolean {
  return stage !== "draft" && stage !== "waiting";
}

// ---------------------------------------------------------------------------------------
// Saving and approval
// ---------------------------------------------------------------------------------------

/** What stops the order being issued, or null. Line rules (quantity, price) come first. */
export function purchaseOrderSaveIssue(input: {
  readonly date: string;
  readonly expectedDelivery: string;
  readonly lines: readonly TransactionLineItem[];
}): string | null {
  for (const [i, l] of input.lines.entries()) {
    if (l.unitPriceNgn < 0) return `Line ${i + 1} has a negative price. Enter the supplier's price per unit.`;
    if (l.quantity < 0) return `Line ${i + 1} has a negative quantity. Enter how many you are ordering.`;
    if (l.unitPriceNgn > 0 && !l.description.trim()) return `Line ${i + 1} needs a description of what is being ordered.`;
  }
  if (input.expectedDelivery && input.date && input.expectedDelivery < input.date) {
    return "The expected delivery date can't be before the order date.";
  }
  return null;
}

/** Whether an order of this total needs approval before it is issued (limit 0 or less = never). */
export function needsApproval(totalNgn: number, limitNgn: number | null | undefined): boolean {
  return typeof limitNgn === "number" && limitNgn > 0 && totalNgn > limitNgn;
}

/** The limit from the company setting text ("₦500,000" or "500000"); null when not set. */
export function parseApprovalLimit(raw: string | undefined): number | null {
  const cleaned = (raw ?? "").replace(/[^0-9.]/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? roundNaira(n) : null;
}

/** Status an order is saved with when "Issue" is pressed. */
export function issueStatus(totalNgn: number, limitNgn: number | null | undefined, approved: boolean): TransactionStatus {
  return needsApproval(totalNgn, limitNgn) && !approved ? "Pending" : "Open";
}

// ---------------------------------------------------------------------------------------
// Dates, terms and accounts
// ---------------------------------------------------------------------------------------

/** The terms list with a supplier's own terms added when they are not in it. */
export function termsOptions(current: string | undefined): string[] {
  const list: string[] = [...PO_PAYMENT_TERMS];
  const cur = current?.trim();
  if (cur && !list.some((t) => t.toLowerCase() === cur.toLowerCase())) list.push(cur);
  return list;
}

/** The order's expected delivery date, keeping its gap from the order date when that moves. */
export function movedExpectedDelivery(oldDate: string, newDate: string, expected: string): string {
  if (!oldDate || !newDate || !expected) return expected || (newDate ? addDays(newDate, DEFAULT_LEAD_DAYS) : "");
  const gap = Math.round((Date.parse(`${expected}T00:00:00Z`) - Date.parse(`${oldDate}T00:00:00Z`)) / 86_400_000);
  return addDays(newDate, Math.max(0, gap));
}

export interface ChartAccountLike {
  readonly code: string;
  readonly name: string;
  readonly category: string;
}

/**
 * Accounts a purchase line can be bought onto: stock and other assets you buy (not bank,
 * receivables, tax or accumulated depreciation) and expenses / cost of sales.
 */
export function isPurchaseLineAccount(account: ChartAccountLike): boolean {
  if (account.category === "EXPENSE") return true;
  if (account.category !== "ASSET") return false;
  const name = account.name.toLowerCase();
  if (/bank|cash|till|clearing|receivable|wht|vat|tax|depreciation|prepaid tax/.test(name)) return false;
  return true;
}

// ---------------------------------------------------------------------------------------
// Copies and follow-on documents
// ---------------------------------------------------------------------------------------

/** Details that belong to the saved order only and are never copied to a new one. */
const NOT_COPIED = new Set([
  "approvedBy",
  "approvedById",
  "approvedAt",
  "closedOn",
  "closeReason",
  "voidedOn",
  "voidReason",
  "sentTo",
  "sentOn",
  "fromRequisitionId",
  "fromRequisition",
  "copiedFromId",
]);

/** A new draft order filled in from a saved one, dated today, with the same lead time. */
export function purchaseOrderCopy(
  source: Pick<TransactionRecord, "id" | "date" | "dueDate" | "counterparty" | "vatAmountNgn" | "memo" | "lineItems" | "details">,
  today: string,
  newLineId: (i: number) => string,
): {
  readonly date: string;
  readonly dueDate: string;
  readonly counterparty: string;
  readonly vatEnabled: boolean;
  readonly memo: string;
  readonly lineItems: TransactionLineItem[];
  readonly details: Record<string, string>;
} {
  const details: Record<string, string> = {};
  for (const [k, v] of Object.entries(source.details ?? {})) if (!NOT_COPIED.has(k)) details[k] = v;
  details.copiedFromId = source.id;
  return {
    date: today,
    dueDate: movedExpectedDelivery(source.date, today, source.dueDate ?? ""),
    counterparty: source.counterparty,
    vatEnabled: source.vatAmountNgn > 0,
    memo: source.memo,
    lineItems: orderedLines(source.lineItems).map((l, i) => ({ ...l, id: newLineId(i) })),
    details,
  };
}

/**
 * The lines a goods received note or bill raised from an order starts with: what is still to
 * come on each line, linked back to the order line (`sourceLineId`).
 */
export function linesFromOrder(
  order: Pick<TransactionRecord, "lineItems">,
  received: ReceivedByLine,
  newLineId: (i: number) => string,
): TransactionLineItem[] {
  const progress = new Map(lineProgress(order.lineItems, received).map((p) => [p.lineId, p]));
  return orderedLines(order.lineItems)
    .filter((l) => (progress.get(l.id)?.outstanding ?? 0) > 0)
    .map((l, i) => ({
      ...l,
      id: newLineId(i),
      quantity: progress.get(l.id)!.outstanding,
      sourceLineId: l.id,
    }));
}

// ---------------------------------------------------------------------------------------
// Open orders (to chase suppliers)
// ---------------------------------------------------------------------------------------

export interface OpenOrderRow {
  readonly id: string;
  readonly reference: string;
  readonly supplier: string;
  readonly expected: string;
  readonly stage: PurchaseOrderStage;
  readonly outstandingNgn: number;
  readonly late: boolean;
}

/**
 * Issued orders still waiting for goods, oldest expected date first; `late` when the expected
 * delivery date has passed. Pass `supplier` to list one supplier's orders only.
 */
export function openOrders(
  transactions: readonly TransactionRecord[],
  receivedFor: (order: TransactionRecord) => ReceivedByLine,
  today: string,
  supplier?: string,
): OpenOrderRow[] {
  const who = supplier?.trim().toLowerCase();
  const rows: OpenOrderRow[] = [];
  for (const t of transactions) {
    if (t.typeId !== "purchase-orders") continue;
    if (who && t.counterparty.trim().toLowerCase() !== who) continue;
    const received = receivedFor(t);
    const stage = purchaseOrderStage(t, received);
    if (!canReceiveAgainst(stage)) continue;
    // Summed in kobo so the total is exact.
    const outstandingNgn = lineProgress(t.lineItems, received).reduce((s, p) => s + toKobo(p.outstandingNgn), 0) / 100;
    const expected = t.dueDate ?? "";
    rows.push({
      id: t.id,
      reference: t.reference,
      supplier: t.counterparty,
      expected,
      stage,
      outstandingNgn,
      late: expected !== "" && expected < today,
    });
  }
  return rows.sort((a, b) => (a.expected || "9999").localeCompare(b.expected || "9999") || a.reference.localeCompare(b.reference));
}

// ---------------------------------------------------------------------------------------
// Sharing
// ---------------------------------------------------------------------------------------

const nairaText = (n: number) =>
  `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A short plain-text order for WhatsApp: the lines, total, delivery and terms. */
export function purchaseOrderShareText(o: {
  readonly companyName: string;
  readonly reference: string;
  readonly date: string;
  readonly expected: string;
  readonly shipTo: string;
  readonly terms: string;
  readonly totalNgn: number;
  readonly lines: readonly TransactionLineItem[];
}): string {
  const parts = [`${o.companyName}: purchase order ${o.reference} dated ${o.date}.`];
  for (const l of orderedLines(o.lines)) {
    parts.push(`- ${l.description.trim() || "Item"}: ${l.quantity} × ${nairaText(l.unitPriceNgn)}`);
  }
  parts.push(`Total ${nairaText(o.totalNgn)}${o.lines.some((l) => l.vatApplicable) ? " incl. 7.5% VAT" : ""}.`);
  if (o.shipTo.trim()) parts.push(`Deliver to ${o.shipTo.trim()}${o.expected ? ` by ${o.expected}` : ""}.`);
  else if (o.expected) parts.push(`Needed by ${o.expected}.`);
  if (o.terms.trim()) parts.push(`Payment terms: ${o.terms.trim()}.`);
  parts.push(`Please quote ${o.reference} on your delivery note and invoice.`);
  return parts.join("\n");
}

/** Where goods can be delivered: the company address and the warehouses on stock items. */
export function shipToChoices(companyAddress: string, warehouses: readonly string[], current?: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [current ?? "", companyAddress, ...warehouses]) {
    const v = raw.trim();
    if (!v || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// What has been received against an order
// ---------------------------------------------------------------------------------------

/**
 * Quantity received per order line, as goods-receipt-rules.ts works it out: receipts and bills
 * linked to the order (or older ones with its number typed in "Linked PO #"), drafts and voided
 * ones left out, and per line the larger of goods received and billed.
 */
export function receivedAgainstOrder(
  order: Pick<TransactionRecord, "id" | "reference" | "lineItems">,
  transactions: readonly TransactionRecord[],
): Map<string, number> {
  return receivedByPoLine(order, transactions);
}
