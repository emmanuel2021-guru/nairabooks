/**
 * Finance charge rules (finance-charge-rules.ts) and how a finance charge posts (posting-rules.ts):
 * the late-fee policy, which overdue invoices can be charged and for how much, charge lines, and
 * the journal (receivable / finance income, no stock, no VAT, a customer required).
 */
import { describe, expect, it } from "vitest";
import {
  CHARGE_BASIS_LABELS,
  DEFAULT_MONTHLY_RATE_PCT,
  chargeBasisLabel,
  chargeBasisOf,
  chargeLineFor,
  chargeRateOf,
  chargeSettingsIssue,
  chargeableInvoices,
  chargedThroughByInvoice,
  daysBetween,
  isBlankLine,
  lateFeePolicy,
  lateFeeSettingsErrors,
  overdueSummary,
  type OpenInvoice,
} from "@/components/transactions/finance-charge-rules";
import {
  buildPostingPlan,
  computeRecordTotals,
  roundNaira,
  stockMovementsFor,
  toKobo,
  type PostingChartAccount,
  type PostingTransactionInput,
} from "@/lib/posting-rules";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";

const INV_A: OpenInvoice = { txId: "inv-a", reference: "INV-001", dueDate: "2026-11-01", outstandingNgn: 100_000, typeId: "sales-invoicing" };
const INV_B: OpenInvoice = { txId: "inv-b", reference: "INV-002", dueDate: "2026-12-15", outstandingNgn: 40_000, typeId: "invoice-time-expenses" };
const NOT_DUE: OpenInvoice = { txId: "inv-c", reference: "INV-003", dueDate: "2027-01-10", outstandingNgn: 9_000, typeId: "sales-invoicing" };
const OLD_CHARGE: OpenInvoice = { txId: "fc-1", reference: "FCH-2026-001", dueDate: "2026-11-01", outstandingNgn: 2_500, typeId: "finance-charge" };

const policy = { graceDays: 0, minimumNgn: 0 };

describe("money is rounded to the kobo", () => {
  it("rounds half a kobo away from zero, even where floating point lands just below", () => {
    expect(toKobo(5000.555)).toBe(500056);
    expect(roundNaira(5000.555)).toBe(5000.56);
    expect(roundNaira(1.005)).toBe(1.01);
    expect(roundNaira(-1.005)).toBe(-1.01);
    expect(roundNaira(0.1 + 0.2)).toBe(0.3);
    expect(toKobo(1e21)).toBe(1e23);
    expect(toKobo(Number.NaN)).toBe(0);
  });
});

describe("late-fee policy", () => {
  it("defaults to 2.5% a month, no grace, no minimum when nothing is set", () => {
    expect(lateFeePolicy(undefined)).toEqual({ basis: "percent", ratePct: DEFAULT_MONTHLY_RATE_PCT, graceDays: 0, minimumNgn: 0, flatFeeNgn: 0 });
  });

  it("reads the company's settings, ignoring values that are not numbers or out of range", () => {
    expect(
      lateFeePolicy({ lateFeeBasis: "Flat fee per invoice", lateFeeRatePct: "3", lateFeeGraceDays: "7", lateFeeMinimumNgn: "1,000", lateFeeFlatNgn: "5000" }),
    ).toEqual({ basis: "flat", ratePct: 3, graceDays: 7, minimumNgn: 1000, flatFeeNgn: 5000 });
    expect(lateFeePolicy({ lateFeeRatePct: "45", lateFeeGraceDays: "x" }).ratePct).toBe(DEFAULT_MONTHLY_RATE_PCT);
    expect(lateFeePolicy({ lateFeeGraceDays: "x" }).graceDays).toBe(0);
  });

  it("reports wrong settings in plain words", () => {
    expect(lateFeeSettingsErrors({ lateFeeRatePct: "12" }).lateFeeRatePct).toMatch(/0 to 10%/);
    expect(lateFeeSettingsErrors({ lateFeeGraceDays: "2.5" }).lateFeeGraceDays).toMatch(/whole days/);
    expect(lateFeeSettingsErrors({ lateFeeMinimumNgn: "-5" }).lateFeeMinimumNgn).toMatch(/₦0 or more/);
    expect(lateFeeSettingsErrors({ lateFeeBasis: "Flat fee per invoice" }).lateFeeFlatNgn).toMatch(/flat fee/);
    expect(lateFeeSettingsErrors({ lateFeeRatePct: "2.5", lateFeeGraceDays: "14" })).toEqual({});
    expect(lateFeeSettingsErrors({})).toEqual({});
  });
});

describe("old records keep working", () => {
  it("reads the old basis labels and the old '2.5%' rate text", () => {
    expect(chargeBasisOf("Overdue Balance Assessment (2.5%)")).toBe("percent");
    expect(chargeBasisOf("Custom Flat Late Fee")).toBe("flat");
    expect(chargeBasisLabel("Custom Flat Late Fee")).toBe(CHARGE_BASIS_LABELS.flat);
    const p = lateFeePolicy(undefined);
    expect(chargeRateOf({ interestRate: "2.5%" }, p)).toBe(2.5);
    expect(chargeRateOf({ chargeRatePct: "3", interestRate: "2.5%" }, p)).toBe(3);
    expect(chargeRateOf({}, { ...p, ratePct: 1.5 })).toBe(1.5);
  });

  it("checks a document's own rate and flat fee", () => {
    expect(chargeSettingsIssue("percent", { chargeRatePct: "11" })).toMatch(/0 to 10%/);
    expect(chargeSettingsIssue("percent", { chargeRatePct: "2.5" })).toBeNull();
    expect(chargeSettingsIssue("flat", { flatFeeNgn: "-1" })).toMatch(/₦0 or more/);
  });
});

describe("which overdue invoices can be charged", () => {
  const asOf = "2026-12-22";

  it("charges percent of what is owed, pro rata by day, and leaves out invoices not due and earlier charges", () => {
    const out = chargeableInvoices({
      openInvoices: [INV_B, NOT_DUE, OLD_CHARGE, INV_A],
      chargedThrough: new Map(),
      asOf,
      basis: "percent",
      ratePct: 2.5,
      policy,
      flatFeeNgn: 0,
    });
    // Oldest due first; no charge on the old finance charge (no interest on interest).
    expect(out.map((c) => c.reference)).toEqual(["INV-001", "INV-002"]);
    // ₦100,000 × 2.5% × 51/30 = ₦4,250.00
    expect(out[0]).toMatchObject({ daysOverdue: 51, daysCharged: 51, chargeFrom: "2026-11-01", chargeNgn: 4250 });
    // ₦40,000 × 2.5% × 7/30 = ₦233.333… → ₦233.33
    expect(out[1]).toMatchObject({ daysOverdue: 7, chargeNgn: 233.33 });
  });

  it("starts from where the last charge on the invoice ended, so no day is charged twice", () => {
    const out = chargeableInvoices({
      openInvoices: [INV_A],
      chargedThrough: new Map([["inv-a", "2026-12-01"]]),
      asOf,
      basis: "percent",
      ratePct: 2.5,
      policy,
      flatFeeNgn: 0,
    });
    expect(out[0]).toMatchObject({ chargeFrom: "2026-12-01", daysCharged: 21, chargeNgn: 1750, previouslyChargedThrough: "2026-12-01" });
    expect(
      chargeableInvoices({ openInvoices: [INV_A], chargedThrough: new Map([["inv-a", asOf]]), asOf, basis: "percent", ratePct: 2.5, policy, flatFeeNgn: 0 }),
    ).toEqual([]);
  });

  it("waits out the grace period and lifts small charges to the minimum", () => {
    const out = chargeableInvoices({
      openInvoices: [INV_A, INV_B],
      chargedThrough: new Map(),
      asOf,
      basis: "percent",
      ratePct: 2.5,
      policy: { graceDays: 7, minimumNgn: 500 },
      flatFeeNgn: 0,
    });
    expect(out.map((c) => c.reference)).toEqual(["INV-001"]); // INV-002 is exactly 7 days overdue
    const small = chargeableInvoices({
      openInvoices: [INV_B],
      chargedThrough: new Map(),
      asOf,
      basis: "percent",
      ratePct: 2.5,
      policy: { graceDays: 0, minimumNgn: 500 },
      flatFeeNgn: 0,
    });
    expect(small[0]?.chargeNgn).toBe(500);
  });

  it("charges a flat fee once per invoice", () => {
    const base = { openInvoices: [INV_A, INV_B], asOf, basis: "flat" as const, ratePct: 0, policy, flatFeeNgn: 5000 };
    expect(chargeableInvoices({ ...base, chargedThrough: new Map() }).map((c) => c.chargeNgn)).toEqual([5000, 5000]);
    expect(chargeableInvoices({ ...base, chargedThrough: new Map([["inv-a", "2026-12-01"]]) }).map((c) => c.reference)).toEqual(["INV-002"]);
    expect(chargeableInvoices({ ...base, flatFeeNgn: 0, chargedThrough: new Map() })).toEqual([]);
  });

  it("learns what was charged from posted charges only", () => {
    const charge = (id: string, status: TransactionRecord["status"], through: string): Pick<TransactionRecord, "id" | "typeId" | "status" | "lineItems"> => ({
      id,
      typeId: "finance-charge",
      status,
      lineItems: [{ id: "l", description: "", accountCode: "", quantity: 1, unitPriceNgn: 10, vatApplicable: false, chargedOnTxId: "inv-a", chargedThrough: through }],
    });
    const map = chargedThroughByInvoice([
      charge("c1", "Posted", "2026-11-20"),
      charge("c2", "Posted", "2026-12-01"),
      charge("c3", "Voided", "2026-12-20"),
      charge("c4", "Draft", "2026-12-21"),
      charge("self", "Posted", "2026-12-22"),
    ], "self");
    expect(map.get("inv-a")).toBe("2026-12-01");
  });
});

describe("charge lines and the overdue summary", () => {
  it("makes a no-VAT line linked to the invoice, charged up to the charge date", () => {
    const [c] = chargeableInvoices({ openInvoices: [INV_A], chargedThrough: new Map(), asOf: "2026-12-22", basis: "percent", ratePct: 2.5, policy, flatFeeNgn: 0 });
    const l = chargeLineFor(c!, { basis: "percent", ratePct: 2.5, asOf: "2026-12-22", accountCode: "4090 Finance Income", id: "x" });
    expect(l).toMatchObject({ quantity: 1, unitPriceNgn: 4250, vatApplicable: false, chargedOnTxId: "inv-a", chargedThrough: "2026-12-22", accountCode: "4090 Finance Income" });
    expect(l.description).toBe("Late-payment charge on INV-001: ₦100,000.00 overdue, 51 days at 2.5% a month");
    expect(isBlankLine(l)).toBe(false);
    expect(isBlankLine({ ...l, description: "", unitPriceNgn: 0, chargedOnTxId: undefined })).toBe(true);
  });

  it("sums what is overdue, how many invoices and the oldest", () => {
    expect(overdueSummary([INV_A, INV_B, NOT_DUE], "2026-12-22")).toEqual({ overdueNgn: 140_000, count: 2, oldestDays: 51 });
    expect(daysBetween("2026-12-22", "2026-12-01")).toBe(-21);
  });
});

// ---------------------------------------------------------------------------------------
// Posting
// ---------------------------------------------------------------------------------------

const CHART: PostingChartAccount[] = [
  { code: "1210", name: "Trade Accounts Receivable", category: "ASSET" },
  { code: "1310", name: "Merchandise Inventory", category: "ASSET" },
  { code: "2210", name: "7.5% Output VAT Payable", category: "LIABILITY" },
  { code: "4010", name: "Retail & Online Sales Revenue", category: "REVENUE" },
  { code: "5010", name: "Cost of Goods Sold (COGS)", category: "EXPENSE" },
];
const STOCK = [{ id: "itm-1", code: "SKU-1", name: "Inverter", details: { itemClass: "Stock Item", qtyOnHand: "10", unitCost: "1000", salesPrice: "2000" } }];

function chargeTx(lines: TransactionLineItem[], extra: Partial<PostingTransactionInput> = {}): PostingTransactionInput {
  return { typeId: "finance-charge", reference: "FCH-2026-005", counterparty: "Eko Atlantic Suites Ltd", date: "2026-12-22", lineItems: lines, ...extra };
}
const feeLine = (price: number, extra: Partial<TransactionLineItem> = {}): TransactionLineItem => ({
  id: "f1",
  description: "Late-payment charge on INV-001",
  accountCode: "",
  quantity: 1,
  unitPriceNgn: price,
  vatApplicable: false,
  ...extra,
});

describe("posting a finance charge", () => {
  it("debits the receivable and credits finance income, balanced, with plain memos", () => {
    const p = buildPostingPlan(chargeTx([feeLine(4250)]), { chart: CHART });
    if (p.kind !== "post") throw new Error(p.kind);
    const dr = p.lines.filter((l) => l.debitKobo > 0);
    const cr = p.lines.filter((l) => l.creditKobo > 0);
    expect(dr).toEqual([expect.objectContaining({ accountCode: "1210", debitKobo: 425000 })]);
    expect(cr).toEqual([expect.objectContaining({ accountCode: "4090", creditKobo: 425000 })]);
    expect(cr[0]!.memo).toBe("Finance charge - FCH-2026-005 (Eko Atlantic Suites Ltd)");
    // 4090 is created when the chart doesn't have it yet.
    expect(p.newAccounts.map((a) => a.code)).toContain("4090");
  });

  it("never moves stock or posts cost of sales, even for an old line with a stock item", () => {
    const tx = chargeTx([feeLine(2000, { itemId: "itm-1", quantity: 2 })]);
    const p = buildPostingPlan(tx, { chart: CHART, stockItems: STOCK });
    if (p.kind !== "post") throw new Error(p.kind);
    expect(p.lines.map((l) => l.accountCode).sort()).toEqual(["1210", "4090"]);
    expect(p.stockMovements).toEqual([]);
    expect(stockMovementsFor(tx, STOCK)).toEqual([]);
  });

  it("charges no VAT even if asked to", () => {
    const tx = chargeTx([feeLine(1000, { vatApplicable: true })], { vatEnabled: true });
    expect(computeRecordTotals(tx).vatAmount).toBe(0);
  });

  it("needs a customer, and drafts and voided charges don't post", () => {
    const noParty = buildPostingPlan(chargeTx([feeLine(1000)], { counterparty: "  " }), { chart: CHART });
    expect(noParty).toEqual({ kind: "error", message: "Pick the customer this finance charge is for." });
    expect(buildPostingPlan(chargeTx([feeLine(1000)], { status: "Draft" }), { chart: CHART }).kind).toBe("skip");
    expect(buildPostingPlan(chargeTx([feeLine(1000)], { status: "Voided" }), { chart: CHART }).kind).toBe("skip");
  });

  it("rounds a charge to the kobo", () => {
    const p = buildPostingPlan(chargeTx([feeLine(5000.555)]), { chart: CHART });
    if (p.kind !== "post") throw new Error(p.kind);
    expect(p.lines.find((l) => l.debitKobo > 0)?.debitKobo).toBe(500056);
  });
});
