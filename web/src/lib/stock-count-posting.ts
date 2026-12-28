/**
 * Stock count sheets (inventory adjustments): what a counted line holds, why stock was over or
 * short, and what stops a sheet posting. Pure; the ledger's posting rules, the page and the server
 * all use it. Quantities and costs are worked out in stock-count-costing.ts.
 */

export const STOCK_COUNT_TYPE = "inventory-adjustments";

export type StockCountReason = "difference" | "damaged" | "expired" | "theft" | "owner-use" | "opening";

/** Which account the other side of the stock entry goes to (posting-rules.ts finds the real one). */
export type StockCountAccount = "inventoryVariance" | "stockWriteOff" | "stockTheft" | "ownerDrawings" | "openingEquity";

export interface StockCountReasonMeta {
  readonly id: StockCountReason;
  readonly label: string;
  readonly account: StockCountAccount;
  /** Only explains missing stock: stock can't be "found" by theft or damage. */
  readonly shortageOnly: boolean;
}

export const STOCK_COUNT_REASONS: readonly StockCountReasonMeta[] = [
  { id: "difference", label: "Count difference (not explained)", account: "inventoryVariance", shortageOnly: false },
  { id: "damaged", label: "Damaged or spoiled", account: "stockWriteOff", shortageOnly: true },
  { id: "expired", label: "Expired", account: "stockWriteOff", shortageOnly: true },
  { id: "theft", label: "Stolen", account: "stockTheft", shortageOnly: true },
  { id: "owner-use", label: "Taken for owner's use", account: "ownerDrawings", shortageOnly: true },
  { id: "opening", label: "Opening stock was entered wrong", account: "openingEquity", shortageOnly: false },
];

export function stockCountReason(id: string | undefined): StockCountReasonMeta {
  return STOCK_COUNT_REASONS.find((r) => r.id === id) ?? STOCK_COUNT_REASONS[0]!;
}

/** One counted item, as saved on its line. The figures are worked out, never typed, except where said. */
export interface StockLineCount {
  /** In the books at the end of the count date, without this sheet. */
  readonly systemQty: number;
  /** Typed: null until it is counted. */
  readonly countedQty: number | null;
  readonly reason: StockCountReason;
  /** Typed, for stock found: what one unit cost, when it isn't the item's current cost. */
  readonly typedCostNgn?: number;
  /** What one unit is worth in this entry. */
  readonly unitCostNgn: number;
  /** Size of the entry this line posts (never negative; the difference says which way). */
  readonly valueNgn: number;
  /** What the books valued the item at before this sheet. */
  readonly beforeNgn: number;
}

export interface StockCountLineInput {
  readonly itemId?: string;
  readonly description?: string;
  readonly count?: StockLineCount;
}

interface CountedTransaction {
  readonly typeId: string;
  readonly status?: string;
  readonly details?: Readonly<Record<string, string>>;
  readonly lineItems?: readonly StockCountLineInput[];
}

/** Quantities to a millionth, so 0.3 - 0.1 is 0.2. */
export function roundQty(qty: number): number {
  return Math.round(qty * 1e6) / 1e6 || 0;
}

/** Counted less what the books say; 0 while it isn't counted. */
export function countDelta(count: StockLineCount): number {
  return count.countedQty === null ? 0 : roundQty(count.countedQty - count.systemQty);
}

/** A sheet made on today's page. Older adjustments keep one item in `details` instead. */
export function isStockCountSheet(tx: CountedTransaction): boolean {
  return tx.typeId === STOCK_COUNT_TYPE && (tx.lineItems ?? []).some((l) => l.count !== undefined);
}

/** A sheet submitted for someone else to approve: not in the books and no stock moved yet. */
export function isStockCountAwaitingApproval(tx: Pick<CountedTransaction, "typeId" | "status" | "details">): boolean {
  return tx.typeId === STOCK_COUNT_TYPE && tx.status === "Pending" && tx.details?.approvalStage === "awaiting-approval";
}

const list = (names: readonly string[]) =>
  names.length > 4 ? `${names.slice(0, 4).join(", ")} and ${names.length - 4} more` : names.join(", ");

/** Everything that stops these counted lines posting, in plain words. */
export function stockCountLineIssues(
  lines: readonly StockCountLineInput[],
  /** The items that keep stock, by id. */
  stocked: ReadonlyMap<string, string>,
): string[] {
  if (lines.length === 0) return ["Add the items you counted."];
  const issues: string[] = [];
  const seen = new Set<string>();
  const uncounted: string[] = [];
  lines.forEach((line, i) => {
    const name = (line.itemId ? stocked.get(line.itemId) : undefined) ?? line.description?.trim() ?? "";
    const at = name ? `Line ${i + 1} (${name})` : `Line ${i + 1}`;
    if (!line.itemId || !stocked.has(line.itemId)) {
      issues.push(`${at}: pick a stock item from the list, or remove the line.`);
      return;
    }
    if (seen.has(line.itemId)) {
      issues.push(`${at}: this item is already on the sheet. Put its whole count on one line.`);
      return;
    }
    seen.add(line.itemId);
    const { count } = line;
    if (!count || count.countedQty === null || count.countedQty === undefined) {
      uncounted.push(name);
      return;
    }
    if (typeof count.countedQty !== "number" || !Number.isFinite(count.countedQty) || count.countedQty < 0) {
      issues.push(`${at}: the count must be a number, 0 or more.`);
      return;
    }
    const delta = countDelta(count);
    if (delta > 0 && stockCountReason(count.reason).shortageOnly) {
      issues.push(`${at}: you counted more than the books show, so "${stockCountReason(count.reason).label}" can't be the reason.`);
    }
    if (delta > 0 && !(count.unitCostNgn > 0)) {
      issues.push(`${at}: enter what one unit cost, so the extra stock can be valued.`);
    }
  });
  if (uncounted.length > 0) {
    issues.push(
      `${uncounted.length === 1 ? "1 item has" : `${uncounted.length} items have`} no count yet: ${list(uncounted)}. Type how many there are (0 if none), or remove ${uncounted.length === 1 ? "it" : "them"}.`,
    );
  }
  return issues;
}
