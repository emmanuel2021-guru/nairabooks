/**
 * Supplier bill rules (bill-rules.ts, wht-rules.ts) and what a bill posts (posting-rules.ts):
 * WHT per line and doubled without a TIN, the accounts a bill line may use, the void check, the
 * supplier's position, a stale supplier account, and copies of a repeating bill.
 */
import { describe, expect, it } from "vitest";
import {
  amountPayableToSupplier,
  billVoidBlocker,
  payBillHref,
  shouldDoubleWht,
  staleVendorAccount,
  supplierPosition,
  whtTotalsLabel,
} from "@/components/transactions/bill-rules";
import { effectiveWhtRate, hasMixedWhtRates, isWhtDoubled, lineWhtRate, whtKobo } from "@/lib/wht-rules";
import { buildPostingPlan, computeRecordTotals, type PostingChartAccount, type PostingTransactionInput } from "@/lib/posting-rules";
import { invoiceCopy } from "@/components/transactions/invoice-rules";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1210", name: "Trade Accounts Receivable", category: "ASSET" },
  { code: "1540", name: "Office Equipment, POS & Furniture", category: "ASSET" },
  { code: "2110", name: "Trade Accounts Payable", category: "LIABILITY" },
  { code: "2220", name: "Withholding Tax (WHT) Payable", category: "LIABILITY" },
  { code: "4010", name: "Retail Sales Revenue", category: "REVENUE" },
  { code: "6130", name: "Power, Diesel & Generator Maintenance", category: "EXPENSE" },
];

function bill(partial: Partial<PostingTransactionInput> = {}): PostingTransactionInput {
  return {
    id: "b1",
    typeId: "bills",
    reference: "BIL-2026-010",
    counterparty: "Eko Diesel & Haulage Ltd",
    date: "2026-12-22",
    status: "Posted",
    vatEnabled: true,
    whtRatePct: 2,
    lineItems: [{ description: "Diesel", accountCode: "6130 Power", quantity: 1, unitPriceNgn: 100_000, vatApplicable: true }],
    details: {},
    ...partial,
  };
}
function net(tx: PostingTransactionInput, code: string): number {
  const plan = buildPostingPlan(tx, { chart: CHART, history: [] });
  if (plan.kind !== "post") throw new Error(JSON.stringify(plan));
  return plan.lines.filter((l) => l.accountCode === code).reduce((s, l) => s + l.debitKobo - l.creditKobo, 0) / 100;
}

describe("WHT sums (wht-rules.ts)", () => {
  it("doubles the rate only when asked, and uses a line's own rate when it has one", () => {
    expect(effectiveWhtRate(5, false)).toBe(5);
    expect(effectiveWhtRate(5, true)).toBe(10);
    expect(effectiveWhtRate(0, true)).toBe(0);
    expect(lineWhtRate(undefined, 5)).toBe(5);
    expect(lineWhtRate(0, 5)).toBe(0);
    expect(lineWhtRate(10, 5)).toBe(10);
    expect(isWhtDoubled({ whtDoubled: "true" })).toBe(true);
    expect(isWhtDoubled({})).toBe(false);
  });

  it("rounds once per rate, so a single-rate document gives what it always did", () => {
    // 100,000.55 at 5% = 5,000.0275 -> 5,000.03
    expect(whtKobo([{ baseKobo: 10_000_055, ratePct: 5 }], false)).toBe(500_003);
    // Two lines at the same rate are added before rounding.
    expect(whtKobo([{ baseKobo: 3_333, ratePct: 5 }, { baseKobo: 3_333, ratePct: 5 }], false)).toBe(Math.round(6_666 * 0.05));
    expect(whtKobo([{ baseKobo: 10_000_000, ratePct: 2 }, { baseKobo: 5_000_000, ratePct: 5 }], false)).toBe(200_000 + 250_000);
    expect(whtKobo([{ baseKobo: 10_000_000, ratePct: 2 }], true)).toBe(400_000);
    expect(hasMixedWhtRates([undefined, 5], 2)).toBe(true);
    expect(hasMixedWhtRates([undefined, 2], 2)).toBe(false);
  });
});

describe("what a bill posts", () => {
  it("balances, puts Input VAT 7.5% on the taxable amount and WHT before VAT", () => {
    const tx = bill();
    expect(net(tx, "6130")).toBe(100_000);
    expect(net(tx, "2220")).toBe(-2_000);
    // Payable = 100,000 + 7,500 VAT - 2,000 WHT
    expect(net(tx, "2110")).toBe(-105_500);
    expect(computeRecordTotals(tx)).toMatchObject({ subtotal: 100_000, vatAmount: 7_500, whtAmount: 2_000, grandTotal: 107_500 });
  });

  it("takes each line's own WHT rate (B4)", () => {
    const tx = bill({
      lineItems: [
        { description: "Diesel", accountCode: "6130", quantity: 1, unitPriceNgn: 100_000, vatApplicable: true },
        { description: "Haulage service", accountCode: "6130", quantity: 1, unitPriceNgn: 40_000, vatApplicable: true, whtRatePct: 5 },
      ],
    });
    expect(computeRecordTotals(tx).whtAmount).toBe(2_000 + 2_000);
    expect(net(tx, "2220")).toBe(-4_000);
  });

  it("deducts WHT at double the rate when the bill says the supplier has no TIN (B1)", () => {
    expect(computeRecordTotals(bill({ details: { whtDoubled: "true" } })).whtAmount).toBe(4_000);
    // Cheques double it too (a payee without a TIN); a supplier payment uses the one rate.
    expect(computeRecordTotals(bill({ typeId: "write-checks", details: { whtDoubled: "true" } })).whtAmount).toBe(4_000);
    expect(computeRecordTotals(bill({ typeId: "payments", details: { whtDoubled: "true" } })).whtAmount).toBe(2_000);
  });

  it("refuses a line on a bank, receivable or income account instead of moving it (A2)", () => {
    for (const code of ["1110 Zenith Bank Operating Account", "1210 Trade Accounts Receivable", "4010 Retail Sales Revenue"]) {
      const plan = buildPostingPlan(bill({ lineItems: [{ description: "x", accountCode: code, quantity: 1, unitPriceNgn: 1_000 }] }), { chart: CHART, history: [] });
      expect(plan.kind).toBe("error");
      if (plan.kind === "error") expect(plan.message).toMatch(/Line 1 is on .* which can't take a purchase/);
    }
    // Equipment is fine; a cheque keeps its own rules.
    expect(net(bill({ lineItems: [{ description: "POS", accountCode: "1540", quantity: 1, unitPriceNgn: 1_000 }] }), "1540")).toBe(1_000);
    expect(buildPostingPlan(bill({ typeId: "write-checks", lineItems: [{ description: "x", accountCode: "1210", quantity: 1, unitPriceNgn: 1_000 }] }), { chart: CHART, history: [] }).kind).toBe("post");
  });

  it("rounds to the kobo", () => {
    const t = computeRecordTotals(bill({ whtRatePct: 5, lineItems: [{ description: "Fibre", quantity: 1, unitPriceNgn: 100_000.55, vatApplicable: true }] }));
    expect(t).toMatchObject({ vatAmount: 7_500.04, whtAmount: 5_000.03, grandTotal: 107_500.59 });
    expect(amountPayableToSupplier(t.grandTotal, t.whtAmount)).toBe(102_500.56);
  });
});

describe("bill page rules (bill-rules.ts)", () => {
  const tx = (p: Partial<TransactionRecord>) => ({ typeId: "payments", status: "Posted", reference: "PAY-1", lineItems: [], ...p }) as TransactionRecord;

  it("blocks voiding a bill a live payment or supplier credit settles", () => {
    expect(billVoidBlocker("b1", [])).toBeNull();
    const paid = tx({ lineItems: [{ id: "l", description: "", accountCode: "", quantity: 1, unitPriceNgn: 1, vatApplicable: false, linkedTxId: "b1" }] });
    expect(billVoidBlocker("b1", [paid])).toMatch(/paid \(in part or full\) by PAY-1\. Void that payment first/);
    expect(billVoidBlocker("b1", [{ ...paid, status: "Voided" }])).toBeNull();
    expect(billVoidBlocker("b1", [{ ...paid, status: "Draft" }])).toBeNull();
  });

  it("works out what is owed and overdue as of a date", () => {
    const pos = supplierPosition(
      [
        { dueDate: "2026-12-01", outstandingNgn: 10_000 },
        { dueDate: "2026-12-20", outstandingNgn: 5_000.5 },
        { dueDate: "2027-01-05", outstandingNgn: 2_000 },
        { dueDate: "2026-11-01", outstandingNgn: 0 },
      ],
      "2026-12-22",
    );
    expect(pos).toEqual({ openCount: 3, owedNgn: 17_000.5, overdueCount: 2, overdueNgn: 15_000.5, oldestOverdueDays: 21 });
    expect(supplierPosition([], "2026-12-22").openCount).toBe(0);
  });

  it("spots a supplier account whose code now names another account", () => {
    const chart = [
      { code: "6110", name: "Employee Benefits & Salaries" },
      { code: "6130", name: "Power, Diesel & Generator Maintenance" },
    ];
    expect(staleVendorAccount("6110 — Diesel, Power & Utilities", chart)).toEqual({
      code: "6110",
      savedName: "Diesel, Power & Utilities",
      chartName: "Employee Benefits & Salaries",
    });
    expect(staleVendorAccount("6130 Power, Diesel & Generator Maintenance", chart)).toBeNull();
    expect(staleVendorAccount("6130", chart)).toBeNull();
    expect(staleVendorAccount("5100 — Cost of Goods Sold", chart)).toBeNull();
    expect(staleVendorAccount(undefined, chart)).toBeNull();
  });

  it("doubles WHT only without a TIN, and labels the totals", () => {
    expect(shouldDoubleWht("", 5)).toBe(true);
    expect(shouldDoubleWht("  ", 5)).toBe(true);
    expect(shouldDoubleWht("10482910-0001", 5)).toBe(false);
    expect(shouldDoubleWht("", 0)).toBe(false);
    expect(whtTotalsLabel(5, false, false)).toBe("WHT (5%):");
    expect(whtTotalsLabel(5, true, false)).toBe("WHT (10%: double, no TIN):");
    expect(whtTotalsLabel(5, false, true)).toBe("WHT (mixed rates):");
  });

  it("links to a new payment with the bill ticked", () => {
    expect(payBillHref({ id: "tx-bills-1", counterparty: "Eko Diesel & Haulage Ltd" })).toBe(
      "/transactions/payments/new?party=Eko+Diesel+%26+Haulage+Ltd&link=tx-bills-1",
    );
  });

  it("copies a repeating bill without the supplier's invoice number or goods-receipt lines (B5)", () => {
    const source = {
      id: "b1",
      date: "2026-12-22",
      counterparty: "MainOne",
      vatAmountNgn: 7_500,
      whtRatePct: 5,
      memo: "Fibre",
      details: { repeatEvery: "Monthly", paymentTerms: "Net 14 Days", vendorInvoiceNo: "MO-1", voidReason: "x", vendorTin: "123" },
      lineItems: [
        { id: "l1", description: "Fibre", accountCode: "6130", quantity: 1, unitPriceNgn: 100_000, vatApplicable: true, whtRatePct: 5 as const },
        { id: "l2", description: "From GRN", accountCode: "", quantity: 1, unitPriceNgn: 5_000, vatApplicable: true, linkedTxId: "grn-1" },
      ],
    } as unknown as TransactionRecord;
    const copy = invoiceCopy(source, { repeat: true, today: "2026-12-30", newLineId: (i) => `n${i}` });
    expect(copy.date).toBe("2027-01-22");
    expect(copy.dueDate).toBe("2027-02-05");
    expect(copy.details).toMatchObject({ repeatedFromId: "b1", paymentTerms: "Net 14 Days", vendorTin: "123" });
    expect(copy.details.vendorInvoiceNo).toBeUndefined();
    expect(copy.details.voidReason).toBeUndefined();
    expect(copy.lineItems).toHaveLength(1);
    expect(copy.lineItems[0]).toMatchObject({ id: "n0", whtRatePct: 5 });
  });
});
