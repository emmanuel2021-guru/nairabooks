/**
 * Working out a stock count: what the books held at the end of the count date, the difference, and
 * its value at each item's own cost (FIFO or weighted average). The page shows these figures and
 * the server works them out again before posting, so what was shown is what goes in the books.
 */
import {
  computeStockOnHand,
  isPostingTransaction,
  isTrackedStockItem,
  roundNaira,
  runInventoryCosting,
  stockCountKey,
  toAmount,
  transactionCosts,
  type PostingStockItem,
  type PostingTransactionInput,
} from "@/lib/posting-rules";
import {
  STOCK_COUNT_TYPE,
  countDelta,
  isStockCountSheet,
  roundQty,
  stockCountLineIssues,
  type StockCountLineInput,
} from "@/lib/stock-count-posting";

interface SheetContext {
  readonly recordId: string;
  readonly date: string;
  readonly items: readonly PostingStockItem[];
  readonly history: readonly PostingTransactionInput[];
}

/** The lines with their book quantity, cost and value worked out; a line whose item isn't known is left as it is. */
export function evaluateStockCount<L extends StockCountLineInput>(lines: readonly L[], ctx: SheetContext): L[] {
  const { recordId, date, items, history } = ctx;
  if (!date || !lines.some((l) => l.count)) return [...lines];
  const known = new Map(items.filter(isTrackedStockItem).map((i) => [i.id, i]));
  // As at the count date: what was bought or sold afterwards wasn't on the shelf.
  const before = history.filter((t) => t.id !== recordId && t.date <= date);
  const onHand = computeStockOnHand(items, before);
  const { positions } = runInventoryCosting(items, before);
  const stamped = lines.map((line) => {
    if (!line.count || !line.itemId || !known.has(line.itemId)) return line;
    const position = positions.get(line.itemId);
    const { typedCostNgn } = line.count;
    return {
      ...line,
      count: {
        ...line.count,
        systemQty: roundQty(onHand.get(line.itemId) ?? 0),
        unitCostNgn: typedCostNgn ?? roundNaira(position?.unitCost ?? 0),
        beforeNgn: roundNaira(position?.value ?? 0),
      },
    };
  });
  const costOf = transactionCosts(
    { id: recordId, typeId: STOCK_COUNT_TYPE, reference: "", date, status: "Posted", lineItems: stamped },
    items,
    history,
  );
  return stamped.map((line, i) => {
    if (!line.count || !line.itemId || !known.has(line.itemId)) return line;
    const delta = countDelta(line.count);
    const valueNgn = delta === 0 ? 0 : roundNaira(costOf(stockCountKey(i)) ?? 0);
    // Stock missing leaves at its own cost, whatever was typed.
    const unitCostNgn = delta < 0 ? roundNaira(valueNgn / -delta) : line.count.unitCostNgn;
    return { ...line, count: { ...line.count, unitCostNgn, valueNgn } };
  });
}

export interface StockCountTotals {
  readonly items: number;
  readonly counted: number;
  readonly matched: number;
  readonly short: number;
  readonly over: number;
  readonly writtenOffNgn: number;
  readonly addedNgn: number;
  readonly beforeNgn: number;
  readonly afterNgn: number;
}

export function stockCountTotals(lines: readonly StockCountLineInput[]): StockCountTotals {
  const t = { items: lines.length, counted: 0, matched: 0, short: 0, over: 0, writtenOffNgn: 0, addedNgn: 0, beforeNgn: 0 };
  for (const { count } of lines) {
    if (!count) continue;
    t.beforeNgn += count.beforeNgn;
    if (count.countedQty === null) continue;
    t.counted += 1;
    const delta = countDelta(count);
    if (delta === 0) t.matched += 1;
    else if (delta < 0) {
      t.short += 1;
      t.writtenOffNgn += count.valueNgn;
    } else {
      t.over += 1;
      t.addedNgn += count.valueNgn;
    }
  }
  const writtenOffNgn = roundNaira(t.writtenOffNgn);
  const addedNgn = roundNaira(t.addedNgn);
  const beforeNgn = roundNaira(t.beforeNgn);
  return { ...t, writtenOffNgn, addedNgn, beforeNgn, afterNgn: roundNaira(beforeNgn - writtenOffNgn + addedNgn) };
}

export interface StockCountProblem {
  readonly code: "INCOMPLETE" | "STOCK_CHANGED";
  readonly message: string;
}

/**
 * Why a stock adjustment can't be posted, or null. Its book quantities and values are worked out
 * again from the saved records: if a sale or purchase was saved since the page worked them out, the
 * sheet has to be looked at again.
 */
export function stockCountPostProblem(
  tx: PostingTransactionInput,
  items: readonly PostingStockItem[],
  history: readonly PostingTransactionInput[],
): StockCountProblem | null {
  if (tx.typeId !== STOCK_COUNT_TYPE || !isPostingTransaction(tx)) return null;
  const stocked = new Map(items.filter(isTrackedStockItem).map((i) => [i.id, i.name]));
  const incomplete = (message: string): StockCountProblem => ({ code: "INCOMPLETE", message });

  if (!isStockCountSheet(tx)) {
    // The older one-item form, still accepted from the API.
    const d = tx.details ?? {};
    if (!d.itemId || !stocked.has(d.itemId)) return incomplete("Add the stock items you counted.");
    if (!d.systemQty?.trim() || !d.actualQty?.trim()) return incomplete("Enter the quantity in the books and the quantity counted.");
    if (toAmount(d.actualQty) < 0) return incomplete("The count must be a number, 0 or more.");
    if (toAmount(d.unitCost) < 0) return incomplete("The unit cost can't be below zero.");
    return null;
  }

  const lines = tx.lineItems ?? [];
  const issues = stockCountLineIssues(lines, stocked);
  if (issues.length > 0) return incomplete(issues.join(" "));
  const now = evaluateStockCount(lines, { recordId: tx.id ?? "", date: tx.date, items, history });
  const changed = now.flatMap((line, i) => {
    const was = lines[i]!.count!;
    const is = line.count!;
    const name = stocked.get(line.itemId!)!;
    if (is.systemQty !== was.systemQty) return [`${name} is now ${is.systemQty} in the books, not ${was.systemQty}`];
    return is.valueNgn !== was.valueNgn ? [`the cost of ${name} has changed`] : [];
  });
  if (changed.length === 0) return null;
  return {
    code: "STOCK_CHANGED",
    message: `Stock has changed since this sheet was worked out: ${changed.join("; ")}. Check the differences and post again. A sheet waiting for approval has to be sent back to draft first.`,
  };
}

/** Value of the stock a sheet (or an older adjustment) takes out of the books, in naira. */
export function stockWrittenOffNgn(
  tx: PostingTransactionInput,
  items: readonly PostingStockItem[],
  history: readonly PostingTransactionInput[],
): number {
  if (tx.typeId !== STOCK_COUNT_TYPE) return 0;
  if (isStockCountSheet(tx)) {
    return stockCountTotals(evaluateStockCount(tx.lineItems ?? [], { recordId: tx.id ?? "", date: tx.date, items, history })).writtenOffNgn;
  }
  const short = toAmount(tx.details?.systemQty) - toAmount(tx.details?.actualQty);
  if (!(short > 0)) return 0;
  return roundNaira(transactionCosts({ ...tx, status: "Posted" }, items, history)(stockCountKey(0)) ?? short * toAmount(tx.details?.unitCost));
}
