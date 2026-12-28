/** Stock counts: what a sheet posts, its figures as at the count date, and what stops it. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizedActorContext } from "@/lib/auth-bff";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

const controls = vi.hoisted(() => ({ limit: null as number | null, audit: [] as unknown[] }));
vi.mock("@/lib/auth-bff", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth-bff")>()),
  memberControls: () => ({ approvalLimitNgn: controls.limit, closePermission: "ALLOWED" }),
  recordAuditTrailForMutation: (entry: unknown) => controls.audit.push(entry),
}));

import {
  addItems,
  blankSheetHref,
  countLine,
  deltaText,
  itemsAt,
  lineWarnings,
  parseCount,
  removeUncounted,
  setCounted,
  setReason,
  setUnitCost,
  sheetDetails,
  sheetLines,
  stockCountActions,
  stockCountSaveIssues,
  stockPlaces,
  withLineFigures,
  type CountItem,
  type CountLine,
} from "@/components/transactions/stock-count-rules";
import { postStandardTransactionViaBff } from "@/lib/bff-client";
import { writeDocument } from "@/lib/persistence";
import { buildPostingPlan, computeRecordTotals, computeStockCount, computeStockOnHand, isPostingTransaction, type PostingChartAccount, type PostingTransactionInput } from "@/lib/posting-rules";
import { approveStockCountViaBff, stockCountMemberProblem } from "@/lib/stock-count-bff";
import { evaluateStockCount, stockCountPostProblem, stockCountTotals, stockWrittenOffNgn } from "@/lib/stock-count-costing";
import type { StockCountReason } from "@/lib/stock-count-posting";

const CHART: PostingChartAccount[] = [
  { code: "1310", name: "Merchandise Inventory", category: "ASSET" },
  { code: "3010", name: "Owner's Capital", category: "EQUITY" },
  { code: "5010", name: "Cost of Goods Sold", category: "EXPENSE" },
  { code: "6100", name: "General Expenses", category: "EXPENSE" },
];
const stock = (id: string, qty: string, cost: string, more = {}): CountItem =>
  ({
    id, code: `SKU-${id}`, name: id, module: "inventory", isActive: true, primaryMetricValue: "",
    details: { itemClass: "Stock Item", qtyOnHand: qty, lastUnitCost: cost, costMethod: "FIFO (First-In, First-Out)", glInventoryAcct: "1310 Merchandise Inventory", ...more },
  }) as unknown as CountItem;
const RICE = stock("rice", "10", "100", { warehouseLocation: "Ikeja" });
const OIL = stock("oil", "5", "40", { warehouseLocation: "Lekki" });
const NEW = stock("new", "0", "");
const ITEMS = [RICE, OIL, NEW];
const DATE = "2026-03-10";
const move = (typeId: string, id: string, date: string, quantity: number, unitPriceNgn: number): PostingTransactionInput => ({
  id, typeId, reference: id, date, vatEnabled: false, lineItems: [{ itemId: "rice", quantity, unitPriceNgn }],
});

/** A sheet with these counts, worked out like the page does. */
function sheet(counts: [CountItem, number | null, StockCountReason?, number?][], history: PostingTransactionInput[] = [], date = DATE): CountLine[] {
  const lines = counts.map(([item, qty, reason, cost]) => {
    let l = setCounted(countLine(item), qty);
    if (reason) l = setReason(l, reason);
    return cost === undefined ? l : setUnitCost(l, cost);
  });
  return evaluateStockCount(lines, { recordId: "adj", date, items: ITEMS, history }).map(withLineFigures);
}
const tx = (lineItems: readonly CountLine[], more: Partial<TransactionRecord> = {}) =>
  ({
    id: "adj", typeId: "inventory-adjustments", reference: "ADJ-1", counterparty: "Ikeja", date: DATE, dueDate: DATE, status: "Posted", amountNgn: 0,
    vatAmountNgn: 0, whtRatePct: 0, whtAmountNgn: 0, paymentMethod: "Stock count", bankOrGlAccount: "", memo: "", lineItems, details: {}, ...more,
  }) as TransactionRecord;
function entry(t: PostingTransactionInput, history: PostingTransactionInput[] = []) {
  const plan = buildPostingPlan(t, { chart: CHART, stockItems: ITEMS, history });
  if (plan.kind !== "post") throw new Error(JSON.stringify(plan));
  expect(plan.lines.reduce((s, l) => s + l.debitKobo - l.creditKobo, 0)).toBe(0);
  return { ...plan, nets: plan.lines.map((l) => [l.accountCode, (l.debitKobo - l.creditKobo) / 100]) };
}

describe("the figures on a sheet", () => {
  it("takes the book quantity as at the count date, leaving this sheet out", () => {
    const history = [move("bills", "later", "2026-03-11", 50, 100), move("sales-invoicing", "s", DATE, 3, 200), tx(sheet([[RICE, 1]]))];
    expect(sheet([[RICE, 6]], history)[0]!.count).toMatchObject({ systemQty: 7, beforeNgn: 700, valueNgn: 100, unitCostNgn: 100 });
    expect(sheet([[RICE, 6]], history, "2026-03-12")[0]!.count!.systemQty).toBe(57);
  });
  it("values missing stock at its own cost whatever was typed, and found stock at the cost typed", () => {
    // FIFO: the ₦100 stock goes before the ₦130 stock.
    const history = [move("bills", "b", "2026-02-01", 5, 130)];
    expect(sheet([[RICE, 3, "damaged", 999]], history)[0]!.count).toMatchObject({ valueNgn: 1260, unitCostNgn: 105 });
    expect(sheet([[RICE, 17, "difference", 33.335]], history)[0]!.count).toMatchObject({ valueNgn: 66.68, unitCostNgn: 33.34 });
  });
  it("adds up before and after, and keeps decimals clean", () => {
    const lines = sheet([[RICE, 8], [OIL, 6], [NEW, null]]);
    expect(stockCountTotals(lines)).toEqual({ items: 3, counted: 2, matched: 0, short: 1, over: 1, writtenOffNgn: 200, addedNgn: 40, beforeNgn: 1200, afterNgn: 1040 });
    expect(sheet([[stock("rice", "0.3", "100"), 0.1]])[0]!.count!.countedQty).toBe(0.1);
    expect(deltaText(-2)).toBe("−2");
  });
});

describe("what a sheet posts", () => {
  it.each<[StockCountReason, string, string]>([
    ["difference", "5190", "Shrinkage"],
    ["damaged", "5195", "Written Off"],
    ["expired", "5195", "Written Off"],
    ["theft", "5196", "Theft"],
    ["owner-use", "3200", "Drawings"],
    ["opening", "3900", "Opening"],
  ])("puts a shortage from %s to %s", (reason, code, name) => {
    const plan = entry(tx(sheet([[RICE, 8, reason]])));
    expect(plan.nets).toEqual([[code, 200], ["1310", -200]]);
    expect(plan.newAccounts.find((a) => a.code === code)!.name).toContain(name);
  });
  it("uses the company's own drawings account, and never the write-off accounts for ordinary costs", () => {
    const chart = [...CHART, { code: "3300", name: "Owner's Drawings", category: "EQUITY" as const }];
    const plan = buildPostingPlan(tx(sheet([[RICE, 9, "owner-use"]])), { chart, stockItems: ITEMS });
    expect(plan.kind === "post" && plan.lines[0]!.accountCode).toBe("3300");
    const bill = buildPostingPlan({ typeId: "bills", reference: "B", date: DATE, lineItems: [{ quantity: 1, unitPriceNgn: 5 }] }, {
      chart: [{ code: "5195", name: "Stock Written Off (Damaged & Expired)", category: "EXPENSE" }, { code: "5196", name: "Stock Lost to Theft", category: "EXPENSE" }, ...CHART],
    });
    expect(bill.kind === "post" && bill.lines[0]!.accountCode).toBe("6100");
  });
  it("posts several items at once, matching the page's figures", () => {
    const t = tx(sheet([[RICE, 8, "damaged"], [OIL, 6], [NEW, 4, "difference", 25]]));
    expect(entry(t).nets).toEqual([["5195", 200], ["1310", -200], ["1310", 40], ["5190", -40], ["1310", 100], ["5190", -100]]);
    expect(computeRecordTotals(t).grandTotal).toBe(340);
    expect(Object.fromEntries(computeStockOnHand(ITEMS, [t]))).toMatchObject({ rice: 8, oil: 6, new: 4 });
  });
  it("keeps a matching count without posting, and nothing moves while it waits for approval", () => {
    expect(buildPostingPlan(tx(sheet([[RICE, 10]])), { chart: CHART, stockItems: ITEMS })).toMatchObject({ kind: "skip" });
    const waiting = tx(sheet([[RICE, 0]]), { status: "Pending", details: { approvalStage: "awaiting-approval" } });
    expect(isPostingTransaction(waiting)).toBe(false);
    expect(buildPostingPlan(waiting, { chart: CHART, stockItems: ITEMS }).kind).toBe("skip");
    expect(computeStockOnHand(ITEMS, [waiting]).get("rice")).toBe(10);
  });
});

describe("what stops a sheet posting", () => {
  const issues = (lines: readonly CountLine[], more = {}) => stockCountSaveIssues({ status: "Posted", date: DATE, today: DATE, lines, items: ITEMS, ...more });
  it("needs items, counts and sensible reasons", () => {
    expect(issues(sheet([[RICE, 0]]))).toEqual([]);
    expect(issues([])).toEqual(["Add the items you counted."]);
    expect(issues(sheet([[RICE, null], [OIL, null]]))[0]).toMatch(/^2 items have no count yet: rice, oil\./);
    expect(issues([...sheet([[RICE, 1]]), ...sheet([[RICE, 2]])])[0]).toMatch(/Line 2 \(rice\): this item is already/);
    expect(issues([{ ...sheet([[RICE, 1]])[0]!, itemId: undefined }])[0]).toMatch(/pick a stock item/);
    expect(issues(sheet([[NEW, 3]]))[0]).toMatch(/enter what one unit cost/);
    const over = sheet([[RICE, 12]])[0]!;
    expect(issues([{ ...over, count: { ...over.count!, reason: "theft" } }])[0]).toMatch(/"Stolen" can't be the reason/);
    expect(issues(sheet([[RICE, -1]]))[0]).toMatch(/0 or more/);
    expect(issues(sheet([[RICE, 1]]), { today: "2026-03-09" })[0]).toMatch(/future/);
    expect(issues([], { status: "Draft" })).toEqual([]);
  });
  it("drops a shortage-only reason when stock turns out to be over", () => {
    const short = setReason(sheet([[RICE, 8]])[0]!, "theft");
    expect(setCounted(short, 7).count!.reason).toBe("theft");
    expect(setCounted(short, 12).count!.reason).toBe("difference");
    // The same when the books change under a typed count, not the count itself.
    expect(withLineFigures({ ...short, count: { ...short.count!, systemQty: 5 } })).toMatchObject({ quantity: 3, count: { reason: "difference" } });
  });
  it("notices stock that moved since, and old one-item posts that are incomplete", () => {
    const t = tx(sheet([[RICE, 8]]));
    expect(stockCountPostProblem(t, ITEMS, [])).toBeNull();
    expect(stockCountPostProblem(t, ITEMS, [move("sales-invoicing", "s", DATE, 1, 200)])).toMatchObject({ code: "STOCK_CHANGED", message: expect.stringContaining("rice is now 9 in the books, not 10") });
    const old = (details: Record<string, string>) => stockCountPostProblem({ typeId: "inventory-adjustments", reference: "A", date: DATE, details }, ITEMS, []);
    expect(old({})).toMatchObject({ code: "INCOMPLETE" });
    expect(old({ itemId: "rice", systemQty: "10", actualQty: "" })).not.toBeNull();
    expect(old({ itemId: "rice", systemQty: "10", actualQty: "-5" })).not.toBeNull();
    expect(old({ itemId: "rice", systemQty: "10", actualQty: "8", unitCost: "100" })).toBeNull();
  });
});

describe("the page's own rules", () => {
  it("reads what is typed: empty isn't zero, and minus isn't a count", () => {
    expect(["", " ", "0", "1,250.5", ".5", "-5", "abc", "1.2.3"].map(parseCount)).toEqual([null, null, 0, 1250.5, 0.5, undefined, undefined, undefined]);
  });
  it("adds each item once, by place too, and drops the ones not counted", () => {
    const lines = addItems(sheet([[RICE, 3]]), [RICE, OIL]);
    expect(lines.map((l) => l.itemId)).toEqual(["rice", "oil"]);
    expect(removeUncounted(lines).map((l) => l.itemId)).toEqual(["rice"]);
    expect(stockPlaces(ITEMS)).toEqual(["Ikeja", "Lekki"]);
    expect(itemsAt([RICE, { ...RICE, id: "off", isActive: false }], "Ikeja")).toHaveLength(1);
  });
  it("warns about stock below zero and large changes", () => {
    expect(lineWarnings(sheet([[RICE, 9]])[0]!.count!)).toEqual([]);
    expect(lineWarnings(sheet([[RICE, 7]])[0]!.count!)[0]).toMatch(/30% less/);
    expect(lineWarnings(sheet([[RICE, 0]], [move("sales-invoicing", "s", DATE, 16, 200)])[0]!.count!)[0]).toMatch(/less than zero/);
  });
  it("offers the right buttons for each stage", () => {
    expect(stockCountActions("create", { status: "Posted" })).toMatchObject({ canPost: true, canSubmit: true, locked: false });
    expect(stockCountActions("edit", { status: "Posted" })).toMatchObject({ canVoid: true, canRemove: false, locked: true });
    expect(stockCountActions("edit", { status: "Pending", details: { approvalStage: "awaiting-approval" } })).toMatchObject({ awaitingApproval: true, locked: true });
  });
  it("puts no quantities on the blank sheet's address", () => {
    expect(blankSheetHref(sheet([[RICE, 3]]), DATE, " Ikeja ")).toBe("/transactions/inventory-adjustments/count-sheet?items=rice&date=2026-03-10&place=Ikeja");
    expect(blankSheetHref([], "", "")).toBe("/transactions/inventory-adjustments/count-sheet");
  });
});

describe("older adjustments", () => {
  const old = (details: Record<string, string>, more: Partial<TransactionRecord> = {}) =>
    tx([{ id: "l1", description: "Cement", accountCode: "", quantity: 1, unitPriceNgn: 0, vatApplicable: false }], { details, ...more });
  it("open as one line, at the value that was really posted", () => {
    const t = old({ itemId: "rice", systemQty: "10", actualQty: "7", unitCost: "999" }, { amountNgn: 2997, isPostedToLedger: true });
    const lines = sheetLines(t, ITEMS, [t]);
    expect(lines).toMatchObject([{ itemId: "rice", count: { systemQty: 10, countedQty: 7, valueNgn: 300, unitCostNgn: 100 } }]);
    expect(entry(t, [t]).nets).toEqual([["5190", 300], ["1310", -300]]);
    expect(sheetDetails({ itemId: "rice", systemQty: "1", adjustmentReason: "Rain" })).toEqual({ adjustmentReason: "Rain" });
  });
  it("only a record already in the books still counts the old sample figures", () => {
    expect(computeStockCount("inventory-adjustments", {}).value).toBe(0);
    expect(computeStockCount("assemblies", {}).value).toBe(0);
    expect(computeStockCount("inventory-adjustments", {}, true).value).toBe(45_600);
    expect(entry(old({}, { isPostedToLedger: true })).nets).toEqual([["5190", 45_600], ["1310", -45_600]]);
    expect(sheetLines(old({}, { status: "Draft" }), ITEMS, [])[0]!.count!.countedQty).toBeNull();
  });
});

describe("on the server", () => {
  const WS = "ws-stock-count";
  const ctx = (userId: string) => ({ userId, email: "x@y.ng", fullName: userId, workspaceId: WS, role: "OWNER" }) as unknown as AuthorizedActorContext;
  const save = (history: unknown[]) => {
    writeDocument(`records:admin-records:${WS}`, ITEMS);
    writeDocument(`records:transactions:${WS}`, history);
  };
  const ask = (record: unknown, who = "u-2") => approveStockCountViaBff(ctx(who), JSON.stringify({ record }));
  beforeEach(() => {
    controls.limit = null;
    controls.audit = [];
    save([]);
  });
  const waiting = () => tx(sheet([[RICE, 0, "theft"]]), { status: "Pending", details: { approvalStage: "awaiting-approval", submittedById: "u-1" } });

  it("is approved by someone else, within their limit, and audited", async () => {
    save([waiting()]);
    // The saved record says who submitted it, whatever is sent.
    expect(await ask({ ...waiting(), details: {} }, "u-1")).toMatchObject({ status: 403, body: { code: "SELF_APPROVAL" } });
    controls.limit = 999;
    expect(await ask(waiting())).toMatchObject({ status: 403, body: { code: "APPROVAL_LIMIT_EXCEEDED", message: expect.stringContaining("₦1,000.00") } });
    expect(controls.audit).toEqual([]);
    controls.limit = 1000;
    expect(await ask(waiting())).toMatchObject({ status: 200, body: { approvedById: "u-2", selfApproved: false } });
    expect(controls.audit).toMatchObject([{ action: "APPROVE_STOCK_COUNT", payload: { writtenOffNgn: 1000 } }]);
  });
  it("works the value out itself, so a changed figure can't slip under the limit", async () => {
    const t = tx(sheet([[RICE, 0]]));
    const faked = { ...t, lineItems: t.lineItems.map((l) => ({ ...l, count: { ...l.count!, valueNgn: 1 } })) };
    expect(stockWrittenOffNgn(faked, ITEMS, [])).toBe(1000);
    controls.limit = 500;
    expect(stockCountMemberProblem(WS, "u-1", faked)).toMatchObject({ status: 403 });
    expect(stockCountMemberProblem(WS, "u-1", { ...faked, status: "Draft" })).toBeNull();
    expect(await ask(faked)).toMatchObject({ status: 409, body: { code: "STOCK_CHANGED" } });
  });
  it("refuses other records and stale or empty sheets", async () => {
    expect((await ask(null)).status).toBe(400);
    expect((await ask(tx([], { typeId: "bills" }))).status).toBe(422);
    expect((await ask(tx([]))).status).toBe(422);
    save([move("sales-invoicing", "s", DATE, 1, 200)]);
    expect((await ask(tx(sheet([[RICE, 8]])))).status).toBe(409);
  });
  it("checks again when the ledger posts", async () => {
    const post = (t: TransactionRecord) => postStandardTransactionViaBff(JSON.stringify(t), WS);
    expect(await post(tx([], { id: "blank" }))).toMatchObject({ status: 422, body: { message: "Add the stock items you counted." } });
    expect((await post(tx(sheet([[RICE, 9]]), { date: DATE }))).status).toBe(201);
    save([move("sales-invoicing", "s", DATE, 1, 200)]);
    expect((await post(tx(sheet([[RICE, 9]]), { id: "stale", reference: "ADJ-2" }))).status).toBe(409);
  });
});
