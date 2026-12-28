/** Builds: what one posts, what the finished item costs, what stops it, recipes and approval. */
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
  addPart,
  buildActions,
  buildRecordName,
  buildSaveIssues,
  costLine,
  forOne,
  isOlderBuild,
  linesForApart,
  mostYouCanBuild,
  openBuild,
  partLine,
  readRecipe,
  recipeLines,
  recipeOf,
  sameRecipe,
  scaleLines,
  setCostAmount,
  setForOne,
  setTotal,
  setWaste,
  type BuildItem,
  type BuildLineItem,
} from "@/components/transactions/build-rules";
import { approveBuildViaBff, buildMemberProblem } from "@/lib/build-bff";
import { buildPostProblem, buildTotals, buildVoidBlocker, evaluateBuild, freeStock } from "@/lib/build-costing";
import { apartShares, buildIssues, buildQuantity } from "@/lib/build-posting";
import { postStandardTransactionViaBff } from "@/lib/bff-client";
import { writeDocument } from "@/lib/persistence";
import { buildPostingPlan, computeRecordTotals, computeStockOnHand, type PostingChartAccount, type PostingTransactionInput } from "@/lib/posting-rules";

const CHART: PostingChartAccount[] = [
  { code: "1310", name: "Merchandise Inventory", category: "ASSET" },
  { code: "1320", name: "Raw Materials", category: "ASSET" },
  { code: "1340", name: "Finished Goods", category: "ASSET" },
  { code: "1110", name: "Bank", category: "ASSET" },
  { code: "5010", name: "Cost of Goods Sold", category: "EXPENSE" },
  { code: "6010", name: "Salaries & Wages", category: "EXPENSE" },
];
const stock = (id: string, qty: string, cost: string, account = "1320 Raw Materials", more = {}): BuildItem =>
  ({
    id, code: id, name: id, module: "inventory", isActive: true, primaryMetricValue: "",
    details: { itemClass: "Stock Item", qtyOnHand: qty, lastUnitCost: cost, costMethod: "FIFO (First-In, First-Out)", glInventoryAcct: account, ...more },
  }) as unknown as BuildItem;
const CLOTH = stock("cloth", "20", "100");
const BUTTON = stock("button", "50", "10");
const SHIRT = stock("shirt", "0", "", "1310 Merchandise Inventory");
const ITEMS = [CLOTH, BUTTON, SHIRT];
const DATE = "2026-03-10";
const move = (typeId: string, id: string, itemId: string, date: string, quantity: number, unitPriceNgn: number): PostingTransactionInput => ({
  id, typeId, reference: id, date, vatEnabled: false, status: "Posted", lineItems: [{ itemId, quantity, unitPriceNgn }],
});
const part = (item: BuildItem, qty: number, waste = 0, lost = 0) => setWaste(setWaste(setTotal(partLine(item), qty), "wasteQty", waste), "lostQty", lost);
const wages = (amount: number, account = "6010 Salaries & Wages"): BuildLineItem => ({ ...setCostAmount(costLine([], account), amount), description: "Wages" });

/** A build worked out like the page does. */
function build(lines: readonly BuildLineItem[], details: Record<string, string> = {}, history: PostingTransactionInput[] = [], more: Partial<TransactionRecord> = {}) {
  const id = more.id ?? "asm-1000000000001";
  const now = evaluateBuild({ id, date: more.date ?? DATE, details: { itemId: "shirt", yieldQuantity: "10", ...details }, lineItems: lines }, ITEMS, history);
  return {
    id, typeId: "assemblies", reference: "ASM-1", counterparty: "shirt", date: DATE, dueDate: DATE, status: "Posted", amountNgn: 0, vatAmountNgn: 0,
    whtRatePct: 0, whtAmountNgn: 0, paymentMethod: "Build", bankOrGlAccount: "", memo: "", ...more, ...now,
  } as TransactionRecord;
}
function entry(t: PostingTransactionInput, history: PostingTransactionInput[] = []) {
  const plan = buildPostingPlan(t, { chart: CHART, stockItems: ITEMS, history });
  if (plan.kind !== "post") return plan;
  const sum = (k: "debitKobo" | "creditKobo") => plan.lines.reduce((s, l) => s + l[k], 0);
  expect(sum("debitKobo")).toBe(sum("creditKobo"));
  return plan.lines.map((l) => [l.accountCode, (l.debitKobo - l.creditKobo) / 100]);
}
const cost = (t: TransactionRecord) => buildTotals(t.details ?? {}, t.lineItems);

describe("building", () => {
  it("takes parts out of their own accounts at cost and values the finished item from them", () => {
    const t = build([part(CLOTH, 10), part(BUTTON, 40)]);
    expect(entry(t)).toEqual([["1310", 1400], ["1320", -1000], ["1320", -400]]);
    expect(cost(t)).toMatchObject({ finishedNgn: 1400, eachNgn: 140, partsNgn: 1400 });
    expect(computeRecordTotals(t).grandTotal).toBe(1400);
    const left = computeStockOnHand(ITEMS, [t]);
    expect(["cloth", "button", "shirt"].map((id) => left.get(id))).toEqual([10, 10, 10]);
    // Sold later, one shirt costs what went into it.
    const sale = { ...move("sales-invoicing", "inv", "shirt", "2026-03-11", 1, 500), counterparty: "X" };
    expect(entry(sale, [t])).toContainEqual(["5010", 140]);
  });

  it("moves labour in from its expense account, keeps normal waste and expenses what was lost", () => {
    const t = build([part(CLOTH, 10, 1, 2), wages(500)]);
    expect(entry(t)).toEqual([["1310", 1600], ["1320", -1300], ["6010", -500], ["5195", 200]]);
    expect(cost(t)).toEqual({ partsNgn: 1300, otherCostsNgn: 500, lostNgn: 200, finishedNgn: 1600, eachNgn: 160 });
    expect(entry(build([part(CLOTH, 1), wages(500, "1110 Bank")]))).toMatchObject({ kind: "error", message: expect.stringMatching(/expense account/) });
  });

  it("uses the oldest stock first, and stock bought the same day", () => {
    const bill = move("bills", "b", "cloth", DATE, 10, 200);
    expect(cost(build([part(CLOTH, 25)], {}, [bill])).partsNgn).toBe(3000);
  });

  it("lets a build use what was built earlier the same day, whatever order they were saved in", () => {
    const first = build([part(CLOTH, 10)], { itemId: "button", yieldQuantity: "10" });
    const second = build([part(BUTTON, 60)], {}, [first], { id: "asm-1000000000002" });
    // 50 at 10, then 10 at 100.
    expect(cost(second).partsNgn).toBe(1500);
    expect(entry(second, [second, first])).toEqual([["1310", 1500], ["1320", -1500]]);
  });

  it("posts nothing and moves nothing while a draft or waiting for approval", () => {
    const t = build([part(CLOTH, 10)], { approvalStage: "awaiting-approval" }, [], { status: "Pending" });
    expect(entry(t)).toMatchObject({ kind: "skip" });
    expect(computeStockOnHand(ITEMS, [t, { ...t, status: "Draft" }]).get("cloth")).toBe(20);
  });
});

describe("taking apart", () => {
  const made = build([part(CLOTH, 10), wages(500)]); // 10 shirts at 150
  it("puts parts back at their cost and expenses what isn't recovered", () => {
    const t = build([part(CLOTH, 2)], { buildMode: "apart", yieldQuantity: "2" }, [made], { id: "asm-1000000000002", date: "2026-03-12" });
    expect(entry(t, [made])).toEqual([["1310", -300], ["1320", 200], ["5195", 100]]);
    expect(computeStockOnHand(ITEMS, [made, t]).get("shirt")).toBe(8);
    expect(computeStockOnHand(ITEMS, [made, t]).get("cloth")).toBe(12);
    expect(buildRecordName(t.details!, ITEMS)).toBe("shirt (taken apart)");
  });
  it("never makes a profit", () => {
    const t = build([part(CLOTH, 5), part(BUTTON, 10)], { buildMode: "apart", yieldQuantity: "1" }, [made], { id: "asm-1000000000002", date: "2026-03-12" });
    expect(cost(t)).toMatchObject({ partsNgn: 150, lostNgn: 0, finishedNgn: 150 });
    expect(apartShares(100, [100, 100, 100]).reduce((a, b) => a + b)).toBe(100);
  });
});

describe("what stops a build", () => {
  const names = new Map(ITEMS.map((i) => [i.id, i.name]));
  const issues = (lines: BuildLineItem[], details: Record<string, string>) => buildIssues({ lineItems: lines, details }, names).join(" ");
  it("needs an item, a number above zero and real parts", () => {
    expect(issues([], {})).toMatch(/Pick the item you built.*more than 0.*Add the parts/);
    expect(["-3", "0", "abc", ""].map((yieldQuantity) => buildQuantity({ yieldQuantity }))).toEqual([0, 0, 0, 0]);
    expect(issues([part(SHIRT, 1), part(CLOTH, 1), part(CLOTH, 1), partLine(BUTTON)], { itemId: "shirt", yieldQuantity: "1" })).toMatch(
      /can't be a part of itself.*cloth is listed twice.*button: enter how many/,
    );
    expect(issues([part(CLOTH, 1), wages(0, "")], { itemId: "shirt", yieldQuantity: "1" })).toMatch(/above ₦0.*pick the expense account/);
  });
  it("needs enough in stock then and now, but lets a draft be saved", () => {
    const save = (status: string, date = DATE) =>
      buildSaveIssues({ status, date, today: DATE, details: { itemId: "shirt", yieldQuantity: "10" }, lines: [part(CLOTH, 21)], items: ITEMS, free: freeStock(ITEMS, [], "x", date) });
    expect(save("Posted").join()).toMatch(/cloth \(need 21, 20 in stock\)/);
    expect(save("Posted", "2026-03-11").join()).toMatch(/future/);
    expect(save("Draft")).toEqual([]);
    // Sold after the build date: a backdated build can't use it too.
    expect(freeStock(ITEMS, [move("sales-invoicing", "s", "cloth", "2026-04-01", 15, 1)], "x", DATE)("cloth")).toBe(5);
  });
  it("notices costs that changed, missing costs and old builds without parts", () => {
    const t = build([part(CLOTH, 10)]);
    expect(buildPostProblem(t, ITEMS, [])).toBeNull();
    expect(buildPostProblem(t, ITEMS, [move("sales-invoicing", "s", "cloth", "2026-03-01", 5, 1), move("bills", "b", "cloth", "2026-03-01", 9, 700)])).toBeNull();
    expect(buildPostProblem(t, ITEMS, [move("sales-invoicing", "s", "cloth", "2026-03-01", 15, 1), move("bills", "b", "cloth", "2026-03-02", 9, 700)])?.code).toBe("STOCK_CHANGED");
    expect(buildPostProblem(t, ITEMS, [move("sales-invoicing", "s", "cloth", "2026-03-01", 15, 1)])?.code).toBe("NOT_ENOUGH_STOCK");
    expect(buildPostProblem({ ...t, lineItems: [], details: { yieldQuantity: "-3", unitCost: "100" } }, ITEMS, [])?.code).toBe("INCOMPLETE");
    const free = [stock("cloth", "20", ""), SHIRT];
    expect(buildPostProblem(t, free, [])?.message).toMatch(/no cost in the books/);
  });
  it("can't be voided once what it made is sold", () => {
    const t = build([part(CLOTH, 10)]);
    expect(buildVoidBlocker(t, ITEMS, [t])).toBeNull();
    expect(buildVoidBlocker(t, ITEMS, [t, move("sales-invoicing", "s", "shirt", "2026-03-11", 1, 1)])).toMatch(/shirt \(10 came in, 9 left\)/);
  });
});

describe("the page's own rules", () => {
  it("follows how many when typed for one, and keeps a typed total", () => {
    const lines = [setForOne(partLine(CLOTH), 1.5, 10), setTotal(partLine(BUTTON), 40)];
    const more = scaleLines(lines, 20);
    expect(more.map((l) => l.build!.qty)).toEqual([30, 40]);
    expect(forOne(more[1]!.build!, 20)).toBe(2);
    expect(addPart(lines, CLOTH)).toBe(lines);
  });
  it("saves a recipe and fills it back in for any number, without rounding drift", () => {
    const lines = [setTotal(partLine(CLOTH), 10), wages(1000)];
    const recipe = recipeOf(lines, 3)!;
    const back = readRecipe({ buildRecipe: JSON.stringify(recipe) })!;
    expect(sameRecipe(recipe, back)).toBe(true);
    const again = recipeLines(back, ITEMS, 3, false);
    expect(again.lines.map((l) => [l.build!.qty, l.build!.amountNgn])).toEqual([[10, 0], [null, 1000]]);
    expect(sameRecipe(recipe, recipeOf(again.lines, 3))).toBe(true);
    expect(recipeLines(back, [BUTTON], 3, false).missing).toBe(1);
    expect(recipeLines(back, ITEMS, 3, true).lines).toHaveLength(1);
    expect([readRecipe({ buildRecipe: "{bad" }), readRecipe({ buildRecipe: "null" }), readRecipe(undefined), recipeOf([partLine(CLOTH)], 1)]).toEqual([null, null, null, null]);
  });
  it("says how many can be built and drops waste and labour when taking apart", () => {
    const t = build([part(CLOTH, 30, 3), part(BUTTON, 10), wages(5)], { yieldQuantity: "10" });
    expect(mostYouCanBuild(t.lineItems, 10)).toEqual({ count: 6, limitedBy: "cloth" });
    expect(linesForApart(t.lineItems).map((l) => [l.itemId, l.quantity])).toEqual([["cloth", 30], ["button", 10]]);
  });
  it("offers the right buttons for each stage", () => {
    expect(buildActions("edit", { status: "Posted" })).toMatchObject({ locked: true, canVoid: true, canRemove: false });
    expect(buildActions("edit", { status: "Pending", details: { approvalStage: "awaiting-approval" } })).toMatchObject({ awaitingApproval: true, canVoid: false });
    expect(buildActions("create", { status: "Draft" })).toMatchObject({ canPost: true, canSubmit: true });
  });
  it("shows an older posted build as posted, and asks an older draft for its parts", () => {
    const old = { ...build([]), lineItems: [{ id: "l", description: "x", accountCode: "", quantity: 1, unitPriceNgn: 0, vatApplicable: false }], details: { itemId: "shirt", yieldQuantity: "2", unitCost: "50" } };
    expect(isOlderBuild(old)).toBe(true);
    expect(entry(old)).toEqual([["1340", 100], ["1320", -100]]);
    expect(openBuild({ ...old, status: "Draft" })).toEqual({ lineItems: [], details: { itemId: "shirt", yieldQuantity: "2" } });
  });
});

describe("on the server", () => {
  const WS = "ws-build";
  const ctx = (userId: string) => ({ userId, email: "x@y.ng", fullName: userId, workspaceId: WS, role: "OWNER" }) as unknown as AuthorizedActorContext;
  const save = (history: unknown[]) => {
    writeDocument(`records:admin-records:${WS}`, ITEMS);
    writeDocument(`records:transactions:${WS}`, history);
  };
  const ask = (record: unknown, who = "u-2") => approveBuildViaBff(ctx(who), JSON.stringify({ record }));
  const waiting = () => build([part(CLOTH, 10, 0, 2)], { approvalStage: "awaiting-approval", submittedById: "u-1" }, [], { status: "Pending" });
  beforeEach(() => {
    controls.limit = null;
    controls.audit = [];
    save([]);
  });

  it("is approved by someone else, within their limit, and audited", async () => {
    save([waiting()]);
    expect(await ask({ ...waiting(), details: { ...waiting().details, submittedById: "u-2" } }, "u-1")).toMatchObject({ status: 403, body: { code: "SELF_APPROVAL" } });
    controls.limit = 1199;
    // The saved cost isn't trusted: 1,000 built and 200 lost.
    expect(await ask(waiting())).toMatchObject({ status: 403, body: { code: "APPROVAL_LIMIT_EXCEEDED", message: expect.stringContaining("₦1,200.00") } });
    expect(buildMemberProblem(WS, "u-2", { ...waiting(), status: "Posted" })?.body.code).toBe("APPROVAL_LIMIT_EXCEEDED");
    expect(controls.audit).toEqual([]);
    controls.limit = 1200;
    expect(await ask(waiting())).toMatchObject({ status: 200, body: { approvedById: "u-2", selfApproved: false } });
    expect(controls.audit).toMatchObject([{ action: "APPROVE_BUILD", payload: { valueNgn: 1200 } }]);
  });
  it("refuses other records and bad builds", async () => {
    expect((await approveBuildViaBff(ctx("u"), "{")).status).toBe(400);
    expect((await ask({ ...waiting(), typeId: "bills" })).status).toBe(422);
    expect((await ask({ ...waiting(), status: "Voided" })).status).toBe(422);
    expect((await ask({ ...waiting(), details: { ...waiting().details, buildValueNgn: "1" } })).status).toBe(409);
  });
  it("checks again when the ledger posts", async () => {
    const bad = { ...build([part(CLOTH, 10)]), lineItems: [], details: { itemId: "shirt", yieldQuantity: "-3", unitCost: "100" } };
    const res = await postStandardTransactionViaBff(JSON.stringify(bad), WS);
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toMatch(/more than 0/);
  });
});
