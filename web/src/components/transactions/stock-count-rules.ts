/**
 * Rules for the stock count page (inventory adjustments): lines added, counted and removed, what
 * looks wrong, what stops a save, the buttons, and older one-item adjustments shown as a sheet.
 * Pure. What a sheet posts is in stock-count-posting.ts and stock-count-costing.ts.
 */
import type { PayrollActions } from "@/components/transactions/payroll-batch-rules";
import { documentActions } from "@/components/transactions/invoice-rules";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import {
  computeStockCount,
  isTrackedStockItem,
  roundNaira,
  stockCountKey,
  toAmount,
  transactionCosts,
  type PostingStockItem,
  type PostingTransactionInput,
} from "@/lib/posting-rules";
import {
  STOCK_COUNT_TYPE,
  countDelta,
  isStockCountAwaitingApproval,
  isStockCountSheet,
  roundQty,
  stockCountLineIssues,
  stockCountReason,
  type StockCountReason,
  type StockLineCount,
} from "@/lib/stock-count-posting";

export type CountLine = TransactionLineItem;

export interface CountItem extends PostingStockItem {
  readonly code: string;
  readonly isActive: boolean;
}

/** Saved when nobody says where the count was done. */
export const UNNAMED_PLACE = "Stock count";
/** A difference this big, against what the books show, is worth counting again. */
export const LARGE_CHANGE = 0.25;

/** Fields of the older one-item form; a sheet keeps them on its lines instead. */
const OLD_DETAIL_KEYS = ["itemId", "systemQty", "actualQty", "unitCost"];

const EMPTY: StockLineCount = { systemQty: 0, countedQty: null, reason: "difference", unitCostNgn: 0, valueNgn: 0, beforeNgn: 0 };

export function countLine(item: CountItem): CountLine {
  return {
    id: `count-${item.id}`,
    itemId: item.id,
    description: item.name,
    accountCode: item.details?.glInventoryAcct ?? "",
    quantity: 0,
    unitPriceNgn: 0,
    vatApplicable: false,
    count: EMPTY,
  };
}

/** The company's stock items in name order, as the page and the printed sheet list them. */
export function countableItems<T extends CountItem & { readonly module: string }>(records: readonly T[]): T[] {
  return records.filter((r) => r.module === "inventory" && isTrackedStockItem(r)).sort((a, b) => a.name.localeCompare(b.name));
}

/** Adds the items that aren't on the sheet yet. */
export function addItems(lines: readonly CountLine[], items: readonly CountItem[]): readonly CountLine[] {
  const on = new Set(lines.map((l) => l.itemId));
  const fresh = items.filter((i) => !on.has(i.id));
  return fresh.length === 0 ? lines : [...lines, ...fresh.map(countLine)];
}

export function removeUncounted(lines: readonly CountLine[]): readonly CountLine[] {
  return lines.filter((l) => l.count?.countedQty != null);
}

function withCount(line: CountLine, count: StockLineCount): CountLine {
  return { ...line, count };
}

/** A reason that only explains missing stock goes when stock turns out to be over. */
function withFittingReason(count: StockLineCount): StockLineCount {
  return countDelta(count) > 0 && stockCountReason(count.reason).shortageOnly ? { ...count, reason: "difference" } : count;
}

export function setCounted(line: CountLine, countedQty: number | null): CountLine {
  return withCount(line, withFittingReason({ ...(line.count ?? EMPTY), countedQty: countedQty === null ? null : roundQty(countedQty) }));
}

export function setReason(line: CountLine, reason: StockCountReason): CountLine {
  return withCount(line, { ...(line.count ?? EMPTY), reason });
}

export function setUnitCost(line: CountLine, costNgn: number): CountLine {
  return withCount(line, { ...(line.count ?? EMPTY), typedCostNgn: roundNaira(costNgn) });
}

/** A line whose book figures were just worked out, with what lists read from any line: units changed, at cost. */
export function withLineFigures(line: CountLine): CountLine {
  return line.count ? { ...withCount(line, withFittingReason(line.count)), quantity: Math.abs(countDelta(line.count)), unitPriceNgn: line.count.unitCostNgn } : line;
}

/** What was typed in a count box: a number, null when empty, or undefined when it isn't a count. */
export function parseCount(text: string): number | null | undefined {
  const clean = text.replace(/[\s,]/g, "");
  if (clean === "") return null;
  return /^(\d+\.?\d*|\.\d+)$/.test(clean) ? Number(clean) : undefined;
}

export function qtyText(qty: number): string {
  return qty.toLocaleString("en-NG", { maximumFractionDigits: 6 });
}

export function deltaText(delta: number): string {
  return delta === 0 ? "Matches" : `${delta > 0 ? "+" : "−"}${qtyText(Math.abs(delta))}`;
}

/** What looks wrong with a line, in plain words; none of it stops the sheet posting. */
export function lineWarnings(count: StockLineCount): string[] {
  const out: string[] = [];
  if (count.systemQty < 0) {
    out.push(
      "The books show less than zero, so more was sold than was ever received. Check for a delivery or purchase that wasn't entered before you correct it here.",
    );
  }
  const delta = countDelta(count);
  if (count.systemQty > 0 && Math.abs(delta) >= count.systemQty * LARGE_CHANGE) {
    out.push(`That is ${Math.round((Math.abs(delta) / count.systemQty) * 100)}% ${delta < 0 ? "less" : "more"} than the books show. Count it again to be sure.`);
  }
  return out;
}

/** Places items are kept (Admin → Inventory), for adding a whole store room at once. */
export function stockPlaces(items: readonly CountItem[]): string[] {
  return [...new Set(items.map((i) => i.details?.warehouseLocation?.trim() ?? "").filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

export function itemsAt(items: readonly CountItem[], place: string): CountItem[] {
  return items.filter((i) => i.isActive && (place === "" || i.details?.warehouseLocation?.trim() === place));
}

export function stockCountSaveIssues(input: {
  readonly status: string;
  readonly date: string;
  readonly today: string;
  readonly lines: readonly CountLine[];
  readonly items: readonly CountItem[];
}): string[] {
  if (input.status === "Draft" || input.status === "Voided") return [];
  const issues = input.date > input.today ? ["The count date is in the future. Use the day the stock was counted."] : [];
  return [...issues, ...stockCountLineIssues(input.lines, new Map(input.items.map((i) => [i.id, i.name])))];
}

/** Draft: save, submit or post. Waiting: approve, send back or remove. Posted: void only. */
export function stockCountActions(
  mode: "create" | "edit",
  record: { readonly status: string; readonly details?: Readonly<Record<string, string>> },
): PayrollActions {
  if (mode === "edit" && isStockCountAwaitingApproval({ ...record, typeId: STOCK_COUNT_TYPE })) {
    return {
      canSaveDraft: false,
      canPost: false,
      canSaveChanges: false,
      canVoid: false,
      canRemove: true,
      locked: true,
      awaitingApproval: true,
      canSubmit: false,
    };
  }
  const base = documentActions(mode, record.status, { lockPosted: true });
  return { ...base, awaitingApproval: false, canSubmit: base.canPost };
}

/** An older adjustment (one item, kept in its details) as a sheet with one line, at the value in the books. */
export function sheetLines(
  record: Pick<TransactionRecord, "id" | "typeId" | "reference" | "date" | "status" | "amountNgn" | "lineItems" | "details" | "isPostedToLedger" | "paymentMethod">,
  items: readonly PostingStockItem[],
  history: readonly PostingTransactionInput[],
): readonly CountLine[] {
  if (record.lineItems.length === 0 || isStockCountSheet(record)) return record.lineItems;
  const details = record.details ?? {};
  // A voided record was in the books too, so it reads the same way.
  const wasPosted = record.isPostedToLedger === true || record.status === "Voided";
  const { deltaQty, unitCost } = computeStockCount(STOCK_COUNT_TYPE, details, wasPosted);
  const item = items.find((i) => i.id === details.itemId);
  const known = details.actualQty !== undefined || wasPosted;
  const systemQty = toAmount(details.systemQty ?? (wasPosted ? "206" : 0));
  const countedQty = known ? roundQty(systemQty + deltaQty) : null;
  const booked = item ? transactionCosts({ ...record, status: "Posted" }, items, history)(stockCountKey(0)) : undefined;
  const valueNgn = roundNaira(booked ?? (wasPosted ? record.amountNgn : Math.abs(deltaQty) * unitCost));
  // Only a draft can still change account: posted ones went to the count difference account.
  const reason: StockCountReason =
    record.status !== "Draft" ? "difference" : /^damaged/i.test(record.paymentMethod) && deltaQty < 0 ? "damaged" : /^opening/i.test(record.paymentMethod) ? "opening" : "difference";
  const first = record.lineItems[0]!;
  return [
    withLineFigures({
      ...first,
      id: item ? `count-${item.id}` : first.id,
      itemId: item?.id,
      description: item?.name ?? first.description,
      count: {
        systemQty,
        countedQty,
        reason,
        unitCostNgn: deltaQty === 0 ? unitCost : roundNaira(valueNgn / Math.abs(deltaQty)),
        valueNgn,
        beforeNgn: roundNaira(Math.max(0, systemQty) * unitCost),
      },
    }),
  ];
}

export function sheetDetails(details: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(details).filter(([k]) => !OLD_DETAIL_KEYS.includes(k)));
}

/** The blank sheet to print and count with: item names only, so nobody copies the book figure. */
export function blankSheetHref(lines: readonly CountLine[], date: string, place: string): string {
  const query = new URLSearchParams();
  const ids = lines.map((l) => l.itemId).filter((id): id is string => Boolean(id));
  if (ids.length > 0) query.set("items", ids.join(","));
  if (date) query.set("date", date);
  if (place.trim()) query.set("place", place.trim());
  return `/transactions/${STOCK_COUNT_TYPE}/count-sheet${query.size > 0 ? `?${query}` : ""}`;
}
