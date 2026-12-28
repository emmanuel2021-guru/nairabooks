/**
 * Builds (assemblies): parts and labour become a finished item, or a finished item is taken apart
 * again. What a build line holds, how its money is shared, and what stops a build posting. Pure; the
 * ledger's posting rules, the page and the server all use it. Costs are worked out in build-costing.ts.
 *
 * The finished item and how many are in `details` (itemId, yieldQuantity), where older builds also
 * keep them. Older builds have no build lines and one typed unit cost instead of parts.
 */
import { roundQty } from "@/lib/stock-count-posting";

export const BUILD_TYPE = "assemblies";

/** One part used, or one other cost (labour, power), as saved on its line. */
export interface BuildLine {
  readonly kind: "part" | "cost";
  /** Part: how many for one finished item; cost: naira for one. Kept while the total follows "how many". */
  readonly perOne?: number;
  /** Part: normal waste for one finished item (from a recipe). */
  readonly wastePerOne?: number;
  /** Part: how many go into the finished items, or come back when taking apart. Null until typed. */
  readonly qty: number | null;
  /** Part: extra used as normal waste (offcuts, spillage). Its cost is part of the finished item (IAS 2.12). */
  readonly wasteQty: number;
  /** Part: extra lost by accident. Its cost is an expense, never stock (IAS 2.16). */
  readonly lostQty: number;
  /** Cost: the amount typed, in naira. */
  readonly amountNgn: number;
  /** Worked out, part: in stock and free to use on the build date. */
  readonly availableQty: number;
  /** Worked out, part: what everything used cost, or what the parts coming back are worth. */
  readonly valueNgn: number;
}

export interface BuildLineInput {
  readonly itemId?: string;
  readonly description?: string;
  readonly accountCode?: string;
  readonly build?: BuildLine;
}

interface BuildTransaction {
  readonly id?: string;
  readonly typeId: string;
  readonly status?: string;
  readonly details?: Readonly<Record<string, string>>;
  readonly lineItems?: readonly BuildLineInput[];
}

/** Keys the costs of a build are kept under (InventoryCosting.costs, transactionCosts). */
export const BUILD_FINISHED_KEY = "finished";
export const buildPartKey = (lineIndex: number): string => `part-${lineIndex}`;

/** A build made on today's page. */
export function isBuildSheet(tx: BuildTransaction): boolean {
  return tx.typeId === BUILD_TYPE && (tx.lineItems ?? []).some((l) => l.build !== undefined);
}

export function isTakingApart(details: Readonly<Record<string, string>> | undefined): boolean {
  return details?.buildMode === "apart";
}

/** How many finished items, or 0 when it isn't a number above zero. */
export function buildQuantity(details: Readonly<Record<string, string>> | undefined): number {
  const n = Number((details?.yieldQuantity ?? "").replace(/[\s,]/g, ""));
  return Number.isFinite(n) && n > 0 ? roundQty(n) : 0;
}

/** Units of a part that leave stock (or come back). */
export function partTotal(line: BuildLine): number {
  return line.kind === "part" ? roundQty((line.qty ?? 0) + line.wasteQty + line.lostQty) : 0;
}

/** The share of a part's cost lost by accident, in kobo. */
export function lostKobo(line: BuildLine, valueKobo: number): number {
  const total = partTotal(line);
  return total > 0 ? Math.round((valueKobo * line.lostQty) / total) : 0;
}

/**
 * What each part is worth when a finished item is taken apart: its own current cost, but never more
 * in total than the finished item cost, so taking apart can't make a profit.
 */
export function apartShares(finishedKobo: number, partKobo: readonly number[]): number[] {
  const sum = partKobo.reduce((s, k) => s + k, 0);
  if (sum <= finishedKobo) return [...partKobo];
  let left = finishedKobo;
  let weight = sum;
  return partKobo.map((k) => {
    const share = weight > 0 ? Math.round((left * k) / weight) : 0;
    left -= share;
    weight -= k;
    return share;
  });
}

/** A build sent for someone else to approve: not in the books and no stock moved yet. */
export function isBuildAwaitingApproval(tx: Pick<BuildTransaction, "typeId" | "status" | "details">): boolean {
  return tx.typeId === BUILD_TYPE && tx.status === "Pending" && tx.details?.approvalStage === "awaiting-approval";
}

/** When the build was started, from its id: two builds on one day are costed in the order they were made. */
export function buildSequence(id: string | undefined): number {
  return Number(/-(\d{13})$/.exec(id ?? "")?.[1] ?? 0);
}

const validQty = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;

/** Everything missing or wrong on a build, in plain words. Shortages are checked in build-costing.ts. */
export function buildIssues(
  tx: Pick<BuildTransaction, "details" | "lineItems">,
  /** The items that keep stock, by id. */
  stocked: ReadonlyMap<string, string>,
): string[] {
  const issues: string[] = [];
  const apart = isTakingApart(tx.details);
  const finishedId = tx.details?.itemId ?? "";
  if (!stocked.has(finishedId)) issues.push(apart ? "Pick the item you took apart." : "Pick the item you built.");
  if (buildQuantity(tx.details) === 0) {
    issues.push(apart ? "Enter how many you took apart (more than 0)." : "Enter how many you built (more than 0).");
  }
  const lines = (tx.lineItems ?? []).filter((l) => l.build);
  if (!lines.some((l) => l.build!.kind === "part")) issues.push(apart ? "Add the parts you got back." : "Add the parts you used.");
  const seen = new Set<string>();
  for (const line of lines) {
    const b = line.build!;
    if (b.kind === "cost") {
      const name = line.description?.trim() || "The extra cost";
      if (apart) issues.push(`${name}: labour and other costs can't be added when taking an item apart.`);
      else if (!validQty(b.amountNgn) || b.amountNgn === 0) issues.push(`${name}: enter an amount above ₦0, or remove the line.`);
      if (!line.accountCode?.trim()) issues.push(`${name}: pick the expense account it was recorded in.`);
      continue;
    }
    const name = (line.itemId ? stocked.get(line.itemId) : undefined) ?? line.description?.trim() ?? "A part";
    if (!line.itemId || !stocked.has(line.itemId)) {
      issues.push(`${name}: pick a stock item from the list, or remove the line.`);
      continue;
    }
    if (line.itemId === finishedId) issues.push(`${name} can't be a part of itself.`);
    if (seen.has(line.itemId)) issues.push(`${name} is listed twice. Put it all on one line.`);
    seen.add(line.itemId);
    if (!validQty(b.qty) || b.qty === 0) issues.push(`${name}: enter how many, or remove the line.`);
    else if (!validQty(b.wasteQty) || !validQty(b.lostQty)) issues.push(`${name}: waste must be a number, 0 or more.`);
    else if (apart && b.wasteQty + b.lostQty > 0) issues.push(`${name}: enter only the parts you got back.`);
  }
  return issues;
}
