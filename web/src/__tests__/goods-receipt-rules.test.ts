/**
 * Goods receipts (Purchases / Receive Inventory): the pure rules (goods-receipt-rules.ts,
 * lib/goods-receipt-posting.ts) and what each kind of receipt posts (posting-rules.ts), including
 * the bill that clears a receipt and the supplier balances.
 */
import { describe, expect, it } from "vitest";
import {
  allocateByValue,
  billForReceipt,
  billLinesFromReceipt,
  duplicateSupplierInvoice,
  isGoodsReceiptLineAccount,
  issuesMessage,
  overReceivedLines,
  parseLandedCosts,
  poLineReceipts,
  poReceiptState,
  raisesSupplierPayable,
  receiptOwedLine,
  receiptSaveIssues,
  receiptSettlementOf,
  receiptValueNgn,
  receiptVoidBlocker,
  receivedByPoLine,
  serializeLandedCosts,
  unbilledReceipts,
} from "@/components/transactions/goods-receipt-rules";
import { livePartyBalance } from "@/components/admin/party-balances";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import {
  buildPostingPlan,
  computeRecordTotals,
  runInventoryCosting,
  type PostingChartAccount,
  type PostingStockItem,
  type PostingTransactionInput,
} from "@/lib/posting-rules";

const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1210", name: "Trade Accounts Receivable", category: "ASSET" },
  { code: "1310", name: "Merchandise & Finished Goods Inventory", category: "ASSET" },
  { code: "1510", name: "Plant, Machinery & Generators", category: "ASSET" },
  { code: "2110", name: "Trade Accounts Payable", category: "LIABILITY" },
  { code: "2215", name: "Recoverable Input VAT", category: "LIABILITY" },
  { code: "2220", name: "Withholding Tax (WHT) Payable", category: "LIABILITY" },
  { code: "4010", name: "Retail Sales Revenue", category: "REVENUE" },
  { code: "6130", name: "Power, Diesel & Generator Maintenance", category: "EXPENSE" },
];

const RICE: PostingStockItem = {
  id: "inv-rice",
  code: "SKU-RICE",
  name: "50kg Rice Bag",
  module: "inventory",
  details: { itemClass: "Stock Item", lastUnitCost: "20000", qtyOnHand: "0", glInventoryAcct: "1310 Merchandise & Finished Goods Inventory" },
};

function line(qty: number, price: number, extra: Partial<TransactionLineItem> = {}): TransactionLineItem {
  return { id: `l-${qty}-${price}-${Math.random()}`, description: "Rice", accountCode: "1310 Merchandise & Finished Goods Inventory", quantity: qty, unitPriceNgn: price, vatApplicable: true, ...extra };
}

function tx(extra: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id: "grn-1",
    typeId: "purchases-receive-inventory",
    reference: "GRN-2026-001",
    counterparty: "Eko Diesel & Haulage Ltd",
    date: "2026-12-20",
    status: "Posted",
    amountNgn: 0,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [line(10, 12_500, { itemId: "inv-rice" })],
    ...extra,
  };
}

/** Net debit (kobo) on an account in a posting plan. */
function net(plan: ReturnType<typeof buildPostingPlan>, code: string): number {
  if (plan.kind !== "post") throw new Error(JSON.stringify(plan));
  return plan.lines.filter((l) => l.accountCode === code).reduce((s, l) => s + l.debitKobo - l.creditKobo, 0);
}
function balanced(plan: ReturnType<typeof buildPostingPlan>): boolean {
  if (plan.kind !== "post") throw new Error(JSON.stringify(plan));
  return plan.lines.reduce((s, l) => s + l.debitKobo - l.creditKobo, 0) === 0;
}
const post = (t: Partial<PostingTransactionInput> & Partial<TransactionRecord>, history: PostingTransactionInput[] = []) =>
  buildPostingPlan({ ...tx(), vatEnabled: true, ...t } as PostingTransactionInput, { chart: CHART, stockItems: [RICE], history });

// ---------------------------------------------------------------------------------------

describe("landed costs and allocation", () => {
  it("splits to the kobo, the last share taking the rounding difference", () => {
    expect(allocateByValue([100, 200, 0], 1000)).toEqual([333, 667, 0]);
    expect(allocateByValue([100, 100, 100], 100).reduce((a, b) => a + b, 0)).toBe(100);
  });
  it("shares over stock lines only, or every priced line when there are none", () => {
    expect(allocateByValue([100, 100], 50, (i) => i === 1)).toEqual([0, 50]);
    expect(allocateByValue([100, 100], 50, () => false)).toEqual([25, 25]);
    expect(allocateByValue([0, 0], 50)).toEqual([0, 0]);
  });
  it("reads and writes the saved list, ignoring bad data and empty rows", () => {
    const text = serializeLandedCosts([
      { label: "Freight / haulage", amountNgn: 5000.555, vat: true },
      { label: "", amountNgn: 0, vat: false },
    ]);
    expect(parseLandedCosts({ landedCosts: text })).toEqual([{ label: "Freight / haulage", amountNgn: 5000.56, vat: true }]);
    expect(parseLandedCosts({ landedCosts: "not json" })).toEqual([]);
    expect(parseLandedCosts({ landedCosts: '[{"label":"x","amountNgn":-4}]' })).toEqual([]);
  });
});

describe("settlement", () => {
  it("older receipts (no choice saved) post as the bill, and only those raise the payable", () => {
    expect(receiptSettlementOf(tx())).toBe("invoice-with-goods");
    expect(raisesSupplierPayable(tx())).toBe(true);
    expect(raisesSupplierPayable(tx({ details: { receiptSettlement: "bill-later" } }))).toBe(false);
    expect(raisesSupplierPayable(tx({ details: { receiptSettlement: "paid-now" } }))).toBe(false);
    expect(raisesSupplierPayable({ typeId: "bills" })).toBe(true);
  });
  it("purchase lines may use stock, equipment and expense accounts, never bank, receivables or tax", () => {
    const ok = (code: string) => isGoodsReceiptLineAccount(CHART.find((a) => a.code === code)!);
    expect(["1310", "1510", "6130"].map(ok)).toEqual([true, true, true]);
    expect(["1110", "1210", "2110", "2215", "4010"].map(ok)).toEqual([false, false, false, false, false]);
  });
});

describe("posting a goods receipt", () => {
  it("bill later: stock in against Goods Received Not Invoiced, no VAT or WHT", () => {
    const p = post({ details: { receiptSettlement: "bill-later" }, whtRatePct: 2 });
    expect(net(p, "1310")).toBe(12_500_000);
    expect(net(p, "2125")).toBe(-12_500_000);
    expect(net(p, "2215")).toBe(0);
    expect(net(p, "2220")).toBe(0);
    expect(balanced(p)).toBe(true);
    if (p.kind === "post") expect(p.newAccounts).toEqual([expect.objectContaining({ code: "2125", name: "Goods Received Not Invoiced", category: "LIABILITY" })]);
    const totals = computeRecordTotals({ ...tx(), vatEnabled: true, whtRatePct: 2, details: { receiptSettlement: "bill-later" } });
    expect(totals).toMatchObject({ subtotal: 125_000, vatAmount: 0, whtAmount: 0, grandTotal: 125_000 });
  });

  it("invoice with the goods: Input VAT 7.5% and WHT on the amount before VAT, payable after WHT", () => {
    const p = post({ details: { receiptSettlement: "invoice-with-goods" }, whtRatePct: 2 });
    expect(net(p, "1310")).toBe(12_500_000);
    expect(net(p, "2215")).toBe(937_500);
    expect(net(p, "2110")).toBe(-(13_437_500 - 250_000));
    expect(net(p, "2220")).toBe(-250_000);
    expect(balanced(p)).toBe(true);
  });

  it("paid now: the bank picked is credited, not Trade Payables", () => {
    const p = post({ details: { receiptSettlement: "paid-now", depositAccountCode: "1110" }, whtRatePct: 0 });
    expect(net(p, "1110")).toBe(-13_437_500);
    expect(net(p, "2110")).toBe(0);
    expect(balanced(p)).toBe(true);
  });

  it("adds landed costs into the stock (VAT only on those charged with it) and into the item's unit cost", () => {
    const details = {
      receiptSettlement: "invoice-with-goods",
      landedCosts: serializeLandedCosts([
        { label: "Freight / haulage", amountNgn: 10_000, vat: true },
        { label: "Customs duty", amountNgn: 5_000, vat: false },
      ]),
    };
    const p = post({ details });
    expect(net(p, "1310")).toBe(14_000_000);
    expect(net(p, "2215")).toBe(Math.round((12_500_000 + 1_000_000) * 0.075));
    expect(balanced(p)).toBe(true);
    const { positions } = runInventoryCosting([RICE], [{ ...tx(), details }]);
    expect(positions.get("inv-rice")).toMatchObject({ qty: 10, value: 140_000, unitCost: 14_000 });
  });

  it("is refused without a supplier", () => {
    const p = post({ counterparty: "  " });
    expect(p).toEqual({ kind: "error", message: "Pick the supplier these goods came from." });
  });

  it("never debits a bank or receivables account picked on a line (posts to stock instead)", () => {
    const p = post({ lineItems: [line(1, 1000, { accountCode: "1110 Zenith Bank Operating Account" })], details: { receiptSettlement: "bill-later" } });
    expect(net(p, "1110")).toBe(0);
    expect(net(p, "1310")).toBe(100_000);
    const exp = post({ lineItems: [line(1, 1000, { accountCode: "6130 Power, Diesel & Generator Maintenance" })], details: { receiptSettlement: "bill-later" } });
    expect(net(exp, "6130")).toBe(100_000);
  });

  it("rounds to the kobo", () => {
    const p = post({ lineItems: [line(3, 333.33, { itemId: "inv-rice" })], details: { receiptSettlement: "invoice-with-goods" } });
    expect(net(p, "1310")).toBe(99_999);
    expect(net(p, "2215")).toBe(7_500); // 999.99 x 7.5% = 74.99925 -> 75.00
  });
});

describe("the bill for a receipt", () => {
  const receipt = tx({ details: { receiptSettlement: "bill-later", landedCosts: serializeLandedCosts([{ label: "Freight / haulage", amountNgn: 5_000, vat: true }]) } });
  const lines = billLinesFromReceipt(receipt, "2125 Goods Received Not Invoiced", (i) => `b${i}`);
  const bill = (extra: Partial<TransactionRecord> = {}): TransactionRecord =>
    tx({ id: "bill-1", typeId: "bills", reference: "BIL-2026-001", lineItems: lines, whtRatePct: 2, details: {}, ...extra });

  it("copies goods and landed costs at the receipt's value, linked back, with no stock item", () => {
    expect(lines.map((l) => [l.description, l.quantity, l.unitPriceNgn, l.linkedTxId, l.itemId])).toEqual([
      ["GRN-2026-001: Rice", 10, 12_500, "grn-1", undefined],
      ["GRN-2026-001: Freight / haulage", 1, 5_000, "grn-1", undefined],
    ]);
    expect(receiptValueNgn(receipt)).toBe(130_000);
  });

  it("clears Goods Received Not Invoiced exactly and raises the payable with VAT and WHT", () => {
    const p = buildPostingPlan({ ...bill(), vatEnabled: true }, { chart: CHART, stockItems: [RICE], history: [receipt] });
    expect(net(p, "2125")).toBe(13_000_000);
    expect(net(p, "2215")).toBe(975_000);
    expect(net(p, "2220")).toBe(-260_000);
    expect(net(p, "2110")).toBe(-(13_975_000 - 260_000));
    expect(net(p, "1310")).toBe(0); // the stock came in on the receipt
    expect(balanced(p)).toBe(true);
    if (p.kind === "post") expect(p.stockMovements).toEqual([]);
  });

  it("refuses a receipt already on another bill, voided, or not waiting for a bill", () => {
    const first = bill({ id: "bill-0", reference: "BIL-2026-000" });
    const again = buildPostingPlan(bill(), { chart: CHART, history: [receipt, first] });
    expect(again).toEqual({ kind: "error", message: "GRN-2026-001 is already billed on BIL-2026-000." });
    const voided = buildPostingPlan(bill(), { chart: CHART, history: [{ ...receipt, status: "Voided" }] });
    expect(voided.kind).toBe("error");
    const wasBill = buildPostingPlan(bill(), { chart: CHART, history: [tx({ details: { receiptSettlement: "invoice-with-goods" } })] });
    expect(wasBill.kind).toBe("error");
  });

  it("lists unbilled receipts, knows which bill carries one, and blocks voiding it until the bill is voided", () => {
    const all = [receipt, tx({ id: "grn-2", reference: "GRN-2026-002", counterparty: "Other Ltd", details: { receiptSettlement: "bill-later" } })];
    expect(unbilledReceipts("eko diesel & haulage ltd", all).map((r) => r.id)).toEqual(["grn-1"]);
    const withBill = [...all, bill()];
    expect(unbilledReceipts("Eko Diesel & Haulage Ltd", withBill)).toEqual([]);
    expect(unbilledReceipts("Eko Diesel & Haulage Ltd", withBill, "bill-1").map((r) => r.id)).toEqual(["grn-1"]);
    expect(billForReceipt("grn-1", withBill)?.reference).toBe("BIL-2026-001");
    expect(receiptVoidBlocker("grn-1", withBill)).toMatch(/Void that bill first/);
    expect(receiptVoidBlocker("grn-1", [...all, bill({ status: "Voided" })])).toBeNull();
  });
});

describe("supplier balances", () => {
  const vendor = {
    id: "v-eko",
    module: "vendors",
    name: "Eko Diesel & Haulage Ltd",
    code: "V-1",
    category: "Supplier",
    primaryMetricLabel: "Balance",
    primaryMetricValue: "₦0.00 CR",
    contactOrNote: "",
    isActive: true,
  } as AdminRecord;
  it("counts only receipts that are the bill (and older receipts) as owed", () => {
    const withTotals = (t: TransactionRecord) => ({ ...t, amountNgn: 134_375, vatAmountNgn: 9_375, whtAmountNgn: 2_500 });
    expect(livePartyBalance(vendor, [withTotals(tx())])).toBe(131_875);
    expect(livePartyBalance(vendor, [withTotals(tx({ details: { receiptSettlement: "bill-later" } }))])).toBe(0);
    expect(livePartyBalance(vendor, [withTotals(tx({ details: { receiptSettlement: "paid-now" } }))])).toBe(0);
  });
});

describe("receiving against a purchase order", () => {
  const po = tx({
    id: "po-1",
    typeId: "purchase-orders",
    reference: "PO-2026-044",
    lineItems: [
      { ...line(10, 12_500, { itemId: "inv-rice" }), id: "po-l1", description: "Rice" },
      { ...line(4, 1_000), id: "po-l2", description: "Sacks" },
    ],
  });
  const grn = (qty: number, extra: Partial<TransactionRecord> = {}) =>
    tx({ id: `grn-${qty}`, details: { linkedPoId: "po-1" }, lineItems: [{ ...line(qty, 12_500), sourceLineId: "po-l1" }], ...extra });

  it("tracks ordered, received and still to come; drafts and voided receipts don't count", () => {
    const all = [po, grn(6), grn(9, { id: "draft", status: "Draft" }), grn(9, { id: "void", status: "Voided" })];
    expect(poLineReceipts(po, all).map((p) => [p.lineId, p.ordered, p.received, p.outstanding])).toEqual([
      ["po-l1", 10, 6, 4],
      ["po-l2", 4, 0, 4],
    ]);
    expect(poReceiptState(po, all)).toBe("part");
    expect(poReceiptState(po, [po])).toBe("none");
  });

  it("matches older receipts by the typed PO number, then stock item or description", () => {
    const old = tx({ id: "old", details: { linkedPoNumber: " po-2026-044 " }, lineItems: [line(10, 12_500, { itemId: "inv-rice" }), line(4, 1_000, { description: "sacks" })] });
    expect(receivedByPoLine(po, [old])).toEqual(new Map([["po-l1", 10], ["po-l2", 4]]));
    expect(poReceiptState(po, [old])).toBe("full");
  });

  it("takes the larger of received and billed-from-order per line, never both", () => {
    const billFromPo = tx({ id: "b", typeId: "bills", details: { linkedPoId: "po-1" }, lineItems: [{ ...line(5, 12_500), sourceLineId: "po-l1" }] });
    expect(receivedByPoLine(po, [grn(6), billFromPo]).get("po-l1")).toBe(6);
    const billFromReceipt = tx({ id: "b2", typeId: "bills", details: { linkedPoId: "po-1" }, lineItems: [{ ...line(9, 12_500), sourceLineId: "po-l1", linkedTxId: "grn-6" }] });
    expect(receivedByPoLine(po, [grn(6), billFromReceipt]).get("po-l1")).toBe(6);
  });

  it("warns when more arrives than is still to come", () => {
    const now = grn(5, { id: "now" });
    expect(overReceivedLines(now, po, [po, grn(6), now])).toEqual([{ description: "Rice", receiving: 5, outstanding: 4 }]);
  });
});

describe("saving", () => {
  const base = {
    status: "Posted",
    supplier: "Eko Diesel & Haulage Ltd",
    supplierIsRegistered: true,
    date: "2026-12-20",
    settlement: "invoice-with-goods" as const,
    lines: [{ description: "Rice", quantity: 1, unitPriceNgn: 100 }],
  };
  it("lists every problem at once", () => {
    const issues = receiptSaveIssues({ ...base, supplier: "", settlement: "paid-now", lines: [{ description: "", quantity: 0, unitPriceNgn: 50 }], duplicateOf: "BIL-9" });
    expect(issues).toEqual([
      "Pick the supplier these goods came from.",
      "Line 1 has a price but no quantity. Enter a quantity above zero.",
      "Line 1 needs a description of the goods received.",
      "Add at least one line with a quantity and a price.",
      "Pick the bank account the supplier was paid from.",
      "This supplier invoice number is already on BIL-9. Check it isn't the same invoice entered twice.",
    ]);
    expect(issuesMessage(issues)).toMatch(/^Fix these before saving: \(1\) Pick the supplier/);
    expect(issuesMessage(["One"])).toBe("One");
    expect(issuesMessage([])).toBeNull();
  });
  it("needs a supplier from Admin, and a draft needs only the supplier and date", () => {
    expect(receiptSaveIssues({ ...base, supplierIsRegistered: false })[0]).toMatch(/isn't a supplier in Admin/);
    expect(receiptSaveIssues({ ...base, status: "Draft", lines: [] })).toEqual([]);
    expect(receiptSaveIssues({ ...base, dueDate: "2026-12-01" })).toEqual(["The due date can't be before the date the goods arrived."]);
    expect(receiptSaveIssues(base)).toEqual([]);
  });
  it("finds the same supplier invoice on another live bill or receipt", () => {
    const all = [
      tx({ id: "b", typeId: "bills", reference: "BIL-1", details: { vendorInvoiceNo: "INV-88" } }),
      tx({ id: "v", typeId: "bills", reference: "BIL-2", status: "Voided", details: { vendorInvoiceNo: "INV-99" } }),
    ];
    const check = (no: string, supplier = "Eko Diesel & Haulage Ltd") => duplicateSupplierInvoice({ id: "me", supplier, invoiceNo: no }, all)?.reference;
    expect(check(" inv-88 ")).toBe("BIL-1");
    expect(check("INV-99")).toBeUndefined();
    expect(check("INV-88", "Someone Else")).toBeUndefined();
    expect(check("")).toBeUndefined();
  });
  it("shows what is owed, held or paid beside the totals", () => {
    const t = { subtotal: 125_000, grandTotal: 134_375, whtAmount: 2_500 };
    expect(receiptOwedLine("invoice-with-goods", t)).toEqual({ label: "You owe the supplier (after WHT):", amountNgn: 131_875 });
    expect(receiptOwedLine("bill-later", t)).toEqual({ label: "Held until the supplier's bill:", amountNgn: 125_000 });
    expect(receiptOwedLine("paid-now", t).label).toMatch(/Paid from the bank/);
  });
});
