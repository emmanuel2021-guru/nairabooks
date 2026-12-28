/**
 * Rules for the build page (assemblies): parts and other costs added, scaled and removed, saved
 * recipes, how many can be built, what stops a save and the buttons. Pure. What a build posts is in
 * lib/build-posting.ts and lib/build-costing.ts.
 */
import { documentActions } from "@/components/transactions/invoice-rules";
import type { PayrollActions } from "@/components/transactions/payroll-batch-rules";
import type { CountItem } from "@/components/transactions/stock-count-rules";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { STOCK_COUNT_DEFAULTS, roundNaira } from "@/lib/posting-rules";
import { buildShortages, shortageMessage } from "@/lib/build-costing";
import {
  BUILD_TYPE,
  buildIssues,
  buildQuantity,
  isBuildAwaitingApproval,
  isBuildSheet,
  isTakingApart,
  partTotal,
  type BuildLine,
} from "@/lib/build-posting";
import { roundQty } from "@/lib/stock-count-posting";

export type BuildLineItem = TransactionLineItem;
export type BuildItem = CountItem;
type Details = Readonly<Record<string, string>>;

const EMPTY_PART: BuildLine = { kind: "part", qty: null, wasteQty: 0, lostQty: 0, amountNgn: 0, availableQty: 0, valueNgn: 0 };

/** Quantity and price are what lists read from any line: units used, and what one cost. */
function withBuild(line: BuildLineItem, build: BuildLine): BuildLineItem {
  const used = build.kind === "part" ? partTotal(build) : 1;
  const value = build.kind === "part" ? build.valueNgn : build.amountNgn;
  return { ...line, build, quantity: used, unitPriceNgn: used > 0 ? roundNaira(value / used) : 0 };
}

export function partLine(item: BuildItem): BuildLineItem {
  return {
    id: `part-${item.id}`,
    itemId: item.id,
    description: item.name,
    accountCode: item.details?.glInventoryAcct ?? "",
    quantity: 0,
    unitPriceNgn: 0,
    vatApplicable: false,
    build: EMPTY_PART,
  };
}

export function costLine(lines: readonly BuildLineItem[], accountCode: string): BuildLineItem {
  let n = 1;
  while (lines.some((l) => l.id === `cost-${n}`)) n += 1;
  return {
    id: `cost-${n}`,
    description: "",
    accountCode,
    quantity: 1,
    unitPriceNgn: 0,
    vatApplicable: false,
    build: { ...EMPTY_PART, kind: "cost" },
  };
}

export const isPart = (line: BuildLineItem) => line.build?.kind === "part";
export const isCost = (line: BuildLineItem) => line.build?.kind === "cost";

export function addPart(lines: readonly BuildLineItem[], item: BuildItem): readonly BuildLineItem[] {
  return lines.some((l) => l.itemId === item.id) ? lines : [...lines, partLine(item)];
}

/** How many for one finished item: typed, from the recipe, or worked back from the total. */
export function forOne(build: BuildLine, made: number): number | null {
  if (build.perOne !== undefined) return roundQty(build.perOne);
  return build.qty !== null && made > 0 ? roundQty(build.qty / made) : null;
}

/** Typed "for one": the total follows how many are built. */
export function setForOne(line: BuildLineItem, perOne: number | null, made: number): BuildLineItem {
  const { perOne: _old, ...build } = line.build ?? EMPTY_PART;
  if (perOne === null) return withBuild(line, { ...build, qty: null });
  return withBuild(line, { ...build, perOne: roundQty(perOne), qty: made > 0 ? roundQty(perOne * made) : null });
}

/** Typed in total: it stays as typed when how many changes. */
export function setTotal(line: BuildLineItem, qty: number | null): BuildLineItem {
  const { perOne: _old, ...build } = line.build ?? EMPTY_PART;
  return withBuild(line, { ...build, qty: qty === null ? null : roundQty(qty) });
}

export function setWaste(line: BuildLineItem, kind: "wasteQty" | "lostQty", qty: number | null): BuildLineItem {
  const { wastePerOne, ...build } = line.build ?? EMPTY_PART;
  const kept = kind === "lostQty" && wastePerOne !== undefined ? { wastePerOne } : {};
  return withBuild(line, { ...build, ...kept, [kind]: roundQty(qty ?? 0) });
}

export function setCostAmount(line: BuildLineItem, amountNgn: number): BuildLineItem {
  const { perOne: _old, ...build } = line.build ?? { ...EMPTY_PART, kind: "cost" as const };
  return withBuild(line, { ...build, amountNgn: roundNaira(amountNgn) });
}

/** The lines when "how many" changes: whatever is kept for one finished item is multiplied out again. */
export function scaleLines(lines: readonly BuildLineItem[], made: number): readonly BuildLineItem[] {
  return lines.map((line) => {
    const { build } = line;
    if (!build) return line;
    if (build.kind === "cost") {
      return build.perOne === undefined ? line : withBuild(line, { ...build, amountNgn: roundNaira(build.perOne * made) });
    }
    return withBuild(line, {
      ...build,
      ...(build.perOne !== undefined ? { qty: made > 0 ? roundQty(build.perOne * made) : null } : {}),
      ...(build.wastePerOne !== undefined ? { wasteQty: roundQty(build.wastePerOne * made) } : {}),
    });
  });
}

/** Taking apart has no labour to add and no waste to record: only what came back. */
export function linesForApart(lines: readonly BuildLineItem[]): readonly BuildLineItem[] {
  return lines.filter(isPart).map((line) => {
    const { wastePerOne: _waste, ...build } = line.build!;
    return withBuild(line, { ...build, wasteQty: 0, lostQty: 0 });
  });
}

// ---------------------------------------------------------------------------------------
// Recipes: the parts of one finished item, kept on its Admin record (details.buildRecipe)
// ---------------------------------------------------------------------------------------

export interface BuildRecipe {
  readonly parts: readonly { readonly itemId: string; readonly qty: number; readonly waste: number }[];
  readonly costs: readonly { readonly description: string; readonly account: string; readonly amountNgn: number }[];
}

export const RECIPE_KEY = "buildRecipe";
const positive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

export function readRecipe(details: Details | undefined): BuildRecipe | null {
  try {
    const raw = JSON.parse(details?.[RECIPE_KEY] ?? "") as Partial<BuildRecipe> | null;
    const parts = (Array.isArray(raw?.parts) ? raw.parts : [])
      .filter((p) => typeof p?.itemId === "string" && positive(p.qty))
      .map((p) => ({ itemId: p.itemId, qty: p.qty, waste: positive(p.waste) ? p.waste : 0 }));
    const costs = (Array.isArray(raw?.costs) ? raw.costs : [])
      .filter((c) => positive(c?.amountNgn))
      .map((c) => ({ description: String(c.description ?? ""), account: String(c.account ?? ""), amountNgn: c.amountNgn }));
    return parts.length > 0 ? { parts, costs } : null;
  } catch {
    return null;
  }
}

/** These lines as a recipe for one finished item, or null while they can't be one. */
export function recipeOf(lines: readonly BuildLineItem[], made: number): BuildRecipe | null {
  const parts = lines.flatMap((l) => {
    // Not rounded, so 100 used for 3 comes back as 100.
    const each = l.build && isPart(l) ? (l.build.perOne ?? (l.build.qty !== null && made > 0 ? l.build.qty / made : null)) : null;
    if (!l.itemId || !positive(each)) return [];
    const waste = l.build!.wastePerOne ?? (made > 0 ? roundQty(l.build!.wasteQty / made) : 0);
    return [{ itemId: l.itemId, qty: each, waste }];
  });
  if (parts.length === 0 || parts.length !== lines.filter(isPart).length) return null;
  // Per-unit money keeps its fractions, so a total of ₦1,000 for 3 comes back as ₦1,000.
  const costs = lines.flatMap((l) => {
    if (!l.build || !isCost(l)) return [];
    const amountNgn = l.build.perOne ?? (made > 0 ? l.build.amountNgn / made : 0);
    return positive(amountNgn) ? [{ description: l.description.trim(), account: l.accountCode, amountNgn }] : [];
  });
  return { parts, costs };
}

export function recipeLines(
  recipe: BuildRecipe,
  items: readonly BuildItem[],
  made: number,
  apart: boolean,
): { readonly lines: readonly BuildLineItem[]; readonly missing: number } {
  const byId = new Map(items.map((i) => [i.id, i]));
  const parts = recipe.parts.flatMap((p) => {
    const item = byId.get(p.itemId);
    if (!item) return [];
    const line = partLine(item);
    return [{ ...line, build: { ...line.build!, perOne: p.qty, ...(p.waste > 0 ? { wastePerOne: p.waste } : {}) } }];
  });
  const all = recipe.costs.reduce<BuildLineItem[]>((lines, c) => {
    const line = costLine(lines, c.account);
    return [...lines, { ...line, description: c.description, build: { ...line.build!, perOne: c.amountNgn } }];
  }, parts);
  const scaled = scaleLines(all, made);
  return { lines: apart ? linesForApart(scaled) : scaled, missing: recipe.parts.length - parts.length };
}

/** `partsOnly`: when taking apart, where a recipe's waste and other costs aren't on the page. */
export function sameRecipe(a: BuildRecipe | null, b: BuildRecipe | null, partsOnly = false): boolean {
  const text = (r: BuildRecipe | null) => JSON.stringify(r && partsOnly ? r.parts.map((p) => [p.itemId, p.qty]) : r);
  return text(a) === text(b);
}

// ---------------------------------------------------------------------------------------
// Availability, checks and buttons
// ---------------------------------------------------------------------------------------

/** The most that can be built from the parts in stock, and the part that runs out first. */
export function mostYouCanBuild(lines: readonly BuildLineItem[], made: number): { readonly count: number; readonly limitedBy: string } | null {
  let best: { count: number; limitedBy: string } | null = null;
  for (const l of lines) {
    if (!l.build || !isPart(l)) continue;
    const each = made > 0 ? partTotal(l.build) / made : (l.build.perOne ?? 0) + (l.build.wastePerOne ?? 0);
    if (!(each > 0)) return null;
    const count = Math.max(0, Math.floor(l.build.availableQty / each + 1e-9));
    if (!best || count < best.count) best = { count, limitedBy: l.description };
  }
  return best;
}

export function buildSaveIssues(input: {
  readonly status: string;
  readonly date: string;
  readonly today: string;
  readonly details: Details;
  readonly lines: readonly BuildLineItem[];
  readonly items: readonly BuildItem[];
  readonly free: (itemId: string | undefined) => number;
}): string[] {
  if (input.status === "Draft" || input.status === "Voided") return [];
  const names = new Map(input.items.map((i) => [i.id, i.name]));
  const sheet = { details: input.details, lineItems: input.lines };
  const issues = input.date > input.today ? ["The date is in the future. Use the day the work was done."] : [];
  issues.push(...buildIssues(sheet, names));
  if (issues.length > 0) return issues;
  const short = buildShortages(sheet, names, input.free);
  return short.length > 0 ? [shortageMessage(short)] : [];
}

/** Draft: save, submit or post. Waiting: approve, send back or remove. Posted: void only. */
export function buildActions(mode: "create" | "edit", record: { readonly status: string; readonly details?: Details }): PayrollActions {
  if (mode === "edit" && isBuildAwaitingApproval({ ...record, typeId: BUILD_TYPE })) {
    return { canSaveDraft: false, canPost: false, canSaveChanges: false, canVoid: false, canRemove: true, locked: true, awaitingApproval: true, canSubmit: false };
  }
  const base = documentActions(mode, record.status, { lockPosted: true });
  return { ...base, awaitingApproval: false, canSubmit: base.canPost };
}

/** What lists show for a build: the item, never a supplier. */
export function buildRecordName(details: Details, items: readonly Pick<BuildItem, "id" | "name">[]): string {
  const name = items.find((i) => i.id === details.itemId)?.name;
  if (!name) return "Build";
  return isTakingApart(details) ? `${name} (taken apart)` : name;
}

type SavedBuild = Pick<TransactionRecord, "typeId" | "status" | "lineItems" | "details" | "isPostedToLedger">;

/** Posted before builds listed their parts: shown with the figures it was posted with. */
export function isOlderBuild(record: SavedBuild): boolean {
  return !isBuildSheet(record) && (record.isPostedToLedger === true || record.status !== "Draft");
}

/** A saved build as the page opens it. An older draft keeps its item and quantity and asks for parts. */
export function openBuild(record: SavedBuild): { readonly lineItems: readonly BuildLineItem[]; readonly details: Record<string, string> } {
  const details = { ...(record.details ?? {}) };
  if (isBuildSheet(record)) return { lineItems: record.lineItems, details };
  if (isOlderBuild(record)) {
    details.yieldQuantity ??= STOCK_COUNT_DEFAULTS.yieldQuantity;
    details.unitCost ??= STOCK_COUNT_DEFAULTS.unitCost;
    return { lineItems: record.lineItems, details };
  }
  delete details.unitCost;
  delete details.buildValueNgn;
  if (buildQuantity(details) === 0) delete details.yieldQuantity;
  return { lineItems: [], details };
}
