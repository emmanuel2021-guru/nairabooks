/**
 * Working out a build: what each part cost (FIFO or weighted average), how many are in stock, and
 * what the finished items cost. The page shows these figures and the server works them out again
 * before posting, so what was shown is what goes in the books.
 */
import {
  computeStockOnHand,
  isPostingTransaction,
  isTrackedStockItem,
  roundNaira,
  stockMovementsFor,
  toAmount,
  transactionCosts,
  type PostingLineInput,
  type PostingStockItem,
  type PostingTransactionInput,
} from "@/lib/posting-rules";
import {
  BUILD_FINISHED_KEY,
  BUILD_TYPE,
  buildIssues,
  buildPartKey,
  buildQuantity,
  isTakingApart,
  lostKobo,
  partTotal,
} from "@/lib/build-posting";
import { roundQty } from "@/lib/stock-count-posting";

type Details = Readonly<Record<string, string>>;

export interface BuildSheet<L extends PostingLineInput> {
  readonly id: string;
  readonly date: string;
  readonly details: Details;
  readonly lineItems: readonly L[];
}

/** What is free to use on a date: in stock then, and not gone since (a backdated build can't use it twice). */
export function freeStock(
  items: readonly PostingStockItem[],
  history: readonly PostingTransactionInput[],
  recordId: string,
  date: string,
): (itemId: string | undefined) => number {
  const others = history.filter((t) => t.id !== recordId);
  const now = computeStockOnHand(items, others);
  const then = computeStockOnHand(items, others.filter((t) => t.date <= date));
  return (itemId) => (itemId ? roundQty(Math.min(now.get(itemId) ?? 0, then.get(itemId) ?? 0)) : 0);
}

/** The build with each part's stock and cost, and the finished items' cost, worked out. */
export function evaluateBuild<L extends PostingLineInput>(
  sheet: BuildSheet<L>,
  items: readonly PostingStockItem[],
  history: readonly PostingTransactionInput[],
): { readonly lineItems: L[]; readonly details: Details } {
  const free = freeStock(items, history, sheet.id, sheet.date);
  const costOf = transactionCosts(
    { id: sheet.id, typeId: BUILD_TYPE, reference: "", date: sheet.date, status: "Posted", details: sheet.details, lineItems: sheet.lineItems },
    items,
    history,
  );
  const lineItems = sheet.lineItems.map((line, i) => {
    if (line.build?.kind !== "part") return line;
    return {
      ...line,
      build: { ...line.build, availableQty: free(line.itemId), valueNgn: roundNaira(costOf(buildPartKey(i)) ?? 0) },
    };
  });
  const { buildValueNgn: _old, ...rest } = sheet.details;
  const value = roundNaira(costOf(BUILD_FINISHED_KEY) ?? 0);
  return { lineItems, details: value > 0 ? { ...rest, buildValueNgn: String(value) } : rest };
}

export interface BuildTotals {
  readonly partsNgn: number;
  readonly otherCostsNgn: number;
  /** Parts lost by accident, or what a finished item cost beyond the parts got back. */
  readonly lostNgn: number;
  readonly finishedNgn: number;
  readonly eachNgn: number;
}

export function buildTotals(details: Details, lines: readonly PostingLineInput[]): BuildTotals {
  let parts = 0;
  let other = 0;
  let lost = 0;
  for (const { build } of lines) {
    if (!build) continue;
    if (build.kind === "cost") other += Math.round(build.amountNgn * 100);
    else {
      const kobo = Math.round(build.valueNgn * 100);
      parts += kobo;
      lost += lostKobo(build, kobo);
    }
  }
  const finishedNgn = toAmount(details.buildValueNgn ?? 0);
  const made = buildQuantity(details);
  if (isTakingApart(details)) lost = Math.round(finishedNgn * 100) - parts;
  return {
    partsNgn: parts / 100,
    otherCostsNgn: other / 100,
    lostNgn: lost / 100,
    finishedNgn,
    eachNgn: made > 0 ? roundNaira(finishedNgn / made) : 0,
  };
}

/** Parts (or the finished item being taken apart) there aren't enough of, in plain words. */
export function buildShortages(
  sheet: Pick<BuildSheet<PostingLineInput>, "details" | "lineItems">,
  names: ReadonlyMap<string, string>,
  free: (itemId: string | undefined) => number,
): string[] {
  const needs = isTakingApart(sheet.details)
    ? [{ itemId: sheet.details.itemId, need: buildQuantity(sheet.details) }]
    : sheet.lineItems.flatMap((l) => (l.build?.kind === "part" ? [{ itemId: l.itemId, need: partTotal(l.build) }] : []));
  return needs.flatMap(({ itemId, need }) => {
    const have = free(itemId);
    return need > have ? [`${names.get(itemId ?? "") ?? "An item"} (need ${need}, ${have} in stock)`] : [];
  });
}

export const shortageMessage = (short: readonly string[]) =>
  `Not enough in stock on that date: ${short.join("; ")}. Record the delivery first, or correct the stock count.`;

export interface BuildProblem {
  readonly code: "INCOMPLETE" | "NOT_ENOUGH_STOCK" | "STOCK_CHANGED";
  readonly message: string;
}

/** Why a build can't be posted, or null. Everything is worked out again from the saved records. */
export function buildPostProblem(
  tx: PostingTransactionInput,
  items: readonly PostingStockItem[],
  history: readonly PostingTransactionInput[],
): BuildProblem | null {
  if (tx.typeId !== BUILD_TYPE || !isPostingTransaction(tx)) return null;
  const names = new Map(items.filter(isTrackedStockItem).map((i) => [i.id, i.name]));
  const issues = buildIssues(tx, names);
  if (issues.length > 0) return { code: "INCOMPLETE", message: issues.join(" ") };
  const sheet = { id: tx.id ?? "", date: tx.date, details: tx.details ?? {}, lineItems: tx.lineItems ?? [] };
  const short = buildShortages(sheet, names, freeStock(items, history, sheet.id, sheet.date));
  if (short.length > 0) return { code: "NOT_ENOUGH_STOCK", message: shortageMessage(short) };
  const now = evaluateBuild(sheet, items, history);
  if (!now.details.buildValueNgn) {
    return { code: "INCOMPLETE", message: "These items have no cost in the books. Enter their unit cost in Admin, under Inventory, first." };
  }
  const changed =
    now.details.buildValueNgn !== sheet.details.buildValueNgn ||
    now.lineItems.some((l, i) => l.build?.valueNgn !== sheet.lineItems[i]!.build?.valueNgn);
  return changed
    ? {
        code: "STOCK_CHANGED",
        message:
          "The cost of these items has changed since this build was worked out. Check the figures and post again. A build waiting for approval has to be sent back to draft first.",
      }
    : null;
}

/** Everything a build moves, in naira, for approval limits: the finished items plus anything lost. */
export function buildSizeNgn(
  tx: PostingTransactionInput,
  items: readonly PostingStockItem[],
  history: readonly PostingTransactionInput[],
): number {
  if (tx.typeId !== BUILD_TYPE) return 0;
  const now = evaluateBuild({ id: tx.id ?? "", date: tx.date, details: tx.details ?? {}, lineItems: tx.lineItems ?? [] }, items, history);
  const t = buildTotals(now.details, now.lineItems);
  return isTakingApart(tx.details) ? t.finishedNgn : roundNaira(t.finishedNgn + t.lostNgn);
}

/** Why voiding would take out stock that has already gone, or null. */
export function buildVoidBlocker(
  tx: PostingTransactionInput,
  items: readonly PostingStockItem[],
  history: readonly PostingTransactionInput[],
): string | null {
  const names = new Map(items.map((i) => [i.id, i.name]));
  const onHand = computeStockOnHand(items, history);
  const gone = stockMovementsFor({ ...tx, status: "Posted" }, items).filter((m) => m.quantity > 0 && (onHand.get(m.itemId) ?? 0) < m.quantity);
  if (gone.length === 0) return null;
  const list = gone.map((m) => `${names.get(m.itemId) ?? "an item"} (${roundQty(m.quantity)} came in, ${roundQty(onHand.get(m.itemId) ?? 0)} left)`).join("; ");
  return `This can't be voided yet: some of the stock it brought in has been sold or used. ${list}. Void those documents first.`;
}
