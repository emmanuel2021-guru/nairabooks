/**
 * Supplier credits (vendor credit memos): the rules behind the page and the journal they post.
 * A bill for ₦100,000 + 7.5% VAT with 5% WHT held back: 2 inverters at ₦30,000 (stock, cost
 * ₦18,000) and 4 batteries at ₦10,000. You owe the supplier ₦102,500 on it.
 */
import { describe, expect, it } from "vitest";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import {
  SUPPLIER_CREDIT_METHOD_LABELS,
  balanceAfterSupplierCredit,
  billWhtRatePct,
  creditLinesFromBill,
  creditableBills,
  creditedBillQuantities,
  describeSupplierBalance,
  stockReturnIssue,
  supplierCreditKind,
  supplierCreditSaveIssue,
  supplierCreditsOnOpenBills,
  unusedSupplierCredit,
} from "@/components/transactions/supplier-credit-rules";
import { billVoidBlocker } from "@/components/transactions/bill-rules";
import { livePartyBalance } from "@/components/admin/party-balances";
import { outstandingByDocument } from "@/components/reports/ledger-report-rows";
import {
  buildPostingPlan,
  computeRecordTotals,
  documentCreditSettlement,
  stockMovementsFor,
  supplierCreditSettlement,
  type PostingChartAccount,
  type PostingStockItem,
  type PostingTransactionInput,
} from "@/lib/posting-rules";

const SUPPLIER = "Eko Diesel & Haulage Ltd";

function bill(over: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id: "bill-1",
    typeId: "bills",
    reference: "BILL-2026-010",
    counterparty: SUPPLIER,
    counterpartyId: "ven-1",
    date: "2026-12-01",
    dueDate: "2026-12-31",
    status: "Posted",
    vatEnabled: true,
    amountNgn: 107_500,
    vatAmountNgn: 7_500,
    whtRatePct: 5,
    whtAmountNgn: 5_000,
    paymentMethod: "NIP Transfer on Due Date",
    bankOrGlAccount: "",
    memo: "",
    details: {},
    lineItems: [
      { id: "l1", description: "Inverter 5kVA", accountCode: "1310 Merchandise Inventory", quantity: 2, unitPriceNgn: 30_000, vatApplicable: true, itemId: "itm-1" },
      { id: "l2", description: "Battery 200Ah", accountCode: "6130 Power & Diesel", quantity: 4, unitPriceNgn: 10_000, vatApplicable: true },
    ],
    ...over,
  } as TransactionRecord;
}

function credit(over: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id: "vc-1",
    typeId: "vendor-credit-memos",
    reference: "VCM-2026-001",
    counterparty: SUPPLIER,
    counterpartyId: "ven-1",
    date: "2026-12-10",
    dueDate: "",
    status: "Posted",
    vatEnabled: true,
    amountNgn: 32_250,
    vatAmountNgn: 2_250,
    whtRatePct: 0,
    whtAmountNgn: 1_500,
    paymentMethod: SUPPLIER_CREDIT_METHOD_LABELS.reduce,
    bankOrGlAccount: "",
    memo: "",
    details: { originalBillId: "bill-1", billWhtRatePct: "5" },
    lineItems: [
      { id: "c1", description: "Inverter 5kVA", accountCode: "1310 Merchandise Inventory", quantity: 1, unitPriceNgn: 30_000, vatApplicable: true, itemId: "itm-1", sourceLineId: "l1" },
    ],
    ...over,
  } as TransactionRecord;
}

const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1310", name: "Merchandise Inventory", category: "ASSET" },
  { code: "2110", name: "Trade Accounts Payable", category: "LIABILITY" },
  { code: "2215", name: "Recoverable Input VAT", category: "ASSET" },
  { code: "2220", name: "Withholding Tax (WHT) Payable", category: "LIABILITY" },
  { code: "5010", name: "Cost of Goods Sold (COGS)", category: "EXPENSE" },
  { code: "6130", name: "Power & Diesel", category: "EXPENSE" },
];
const STOCK: PostingStockItem = {
  id: "itm-1",
  code: "SKU-501",
  name: "Inverter 5kVA",
  module: "inventory",
  details: { itemClass: "Stock Item", qtyOnHand: "8", lastUnitCost: "18000", glInventoryAcct: "1310", glCogsAcct: "5010" },
};

/** [account, debit ₦, credit ₦] lines of the journal, checked to balance. */
function journal(tx: TransactionRecord) {
  const plan = buildPostingPlan(tx as unknown as PostingTransactionInput, { chart: CHART, stockItems: [STOCK] });
  if (plan.kind !== "post") throw new Error(plan.kind === "error" ? plan.message : plan.reason);
  const dr = plan.lines.reduce((s, l) => s + l.debitKobo, 0);
  const cr = plan.lines.reduce((s, l) => s + l.creditKobo, 0);
  expect(dr).toBe(cr);
  return plan.lines.filter((l) => l.debitKobo || l.creditKobo).map((l) => [l.accountCode, l.debitKobo / 100, l.creditKobo / 100]);
}

describe("supplier credit: how it is settled", () => {
  it("reads older records' methods as taken off what you owe", () => {
    for (const old of ["Supplier Debit Note", "Apply to Open Bill", "Cash Refund", "", undefined]) {
      expect(supplierCreditKind(old)).toBe("reduce");
    }
    expect(supplierCreditKind(SUPPLIER_CREDIT_METHOD_LABELS.refund)).toBe("refund");
  });

  it("comes off what you owe net of the WHT given back, on its bill; a refund takes off nothing", () => {
    expect(supplierCreditSettlement(credit())).toEqual({ amount: 30_750, billId: "bill-1" });
    expect(supplierCreditSettlement(credit({ paymentMethod: SUPPLIER_CREDIT_METHOD_LABELS.refund }))).toEqual({ amount: 0 });
    expect(supplierCreditSettlement(credit({ details: {}, whtAmountNgn: 0 }))).toEqual({ amount: 32_250 });
    expect(documentCreditSettlement(credit())).toEqual({ amount: 30_750, documentId: "bill-1" });
    expect(documentCreditSettlement(bill())).toBeNull();
  });

  it("works out what you owe after it, in plain words", () => {
    expect(balanceAfterSupplierCredit(102_500, { paymentMethod: SUPPLIER_CREDIT_METHOD_LABELS.reduce, amountNgn: 32_250, whtAmountNgn: 1_500 })).toBe(71_750);
    expect(balanceAfterSupplierCredit(102_500, { paymentMethod: SUPPLIER_CREDIT_METHOD_LABELS.refund, amountNgn: 32_250, whtAmountNgn: 1_500 })).toBe(102_500);
    expect(describeSupplierBalance(71_750)).toBe("You owe them ₦71,750.00");
    expect(describeSupplierBalance(-500)).toBe("They owe you ₦500.00 in credit");
    expect(describeSupplierBalance(0)).toBe("Nothing owed");
    expect(unusedSupplierCredit(-500)).toBe(500);
    expect(unusedSupplierCredit(100)).toBe(0);
    expect(unusedSupplierCredit(null)).toBe(0);
  });
});

describe("supplier credit: against a bill", () => {
  it("lists the supplier's unpaid bills (not other documents), oldest first", () => {
    const docs = [
      { txId: "bill-2", reference: "BILL-2026-011", date: "2026-12-05", totalNgn: 10, outstandingNgn: 10 },
      { txId: "bill-1", reference: "BILL-2026-010", date: "2026-12-01", totalNgn: 102_500, outstandingNgn: 102_500 },
      { txId: "pay-1", reference: "PAY-1", date: "2026-11-01", totalNgn: 5, outstandingNgn: 5 },
      { txId: "bill-3", reference: "BILL-2026-012", date: "2026-11-01", totalNgn: 5, outstandingNgn: 0 },
    ];
    const txs = [
      { id: "bill-1", typeId: "bills" },
      { id: "bill-2", typeId: "bills" },
      { id: "bill-3", typeId: "bills" },
      { id: "pay-1", typeId: "payments" },
    ] as Pick<TransactionRecord, "id" | "typeId">[];
    expect(creditableBills(docs, txs).map((b) => b.reference)).toEqual(["BILL-2026-010", "BILL-2026-011"]);
  });

  it("gives back the WHT rate the bill held back, on the amount before VAT", () => {
    expect(billWhtRatePct(bill())).toBe(5);
    expect(billWhtRatePct(bill({ whtAmountNgn: 0 }))).toBe(0);
    // Mixed rates across lines: the bill's overall rate, to 4 decimals.
    expect(billWhtRatePct(bill({ whtAmountNgn: 3_333 }))).toBe(3.333);
    // WHT on the amount before VAT, rounded to the kobo.
    const totals = computeRecordTotals(credit() as unknown as PostingTransactionInput);
    expect(totals).toMatchObject({ subtotal: 30_000, vatAmount: 2_250, whtAmount: 1_500, grandTotal: 32_250 });
  });

  it("copies the bill's lines at the price billed, less what earlier posted credits took back", () => {
    const earlier = credit({ id: "vc-0" });
    const draft = credit({ id: "vc-d", status: "Draft" });
    const otherBill = credit({ id: "vc-x", details: { originalBillId: "bill-9" } });
    const credited = creditedBillQuantities("bill-1", [earlier, draft, otherBill, credit()], "vc-1");
    expect([...credited]).toEqual([["l1", 1]]);
    const lines = creditLinesFromBill(bill(), credited, "6130 Power & Diesel", "t");
    expect(lines).toEqual([
      expect.objectContaining({ description: "Inverter 5kVA", quantity: 1, unitPriceNgn: 30_000, itemId: "itm-1", sourceLineId: "l1", vatApplicable: true }),
      expect.objectContaining({ description: "Battery 200Ah", quantity: 4, unitPriceNgn: 10_000, accountCode: "6130 Power & Diesel", sourceLineId: "l2" }),
    ]);
  });

  it("puts a line the bill copied from a goods receipt on the fallback account", () => {
    const fromReceipt = bill({
      vatAmountNgn: 0,
      lineItems: [{ id: "g1", description: "Diesel", accountCode: "2150 Goods Received Not Invoiced", quantity: 1, unitPriceNgn: 5_000, vatApplicable: true, linkedTxId: "grn-1" }],
    });
    const [line] = creditLinesFromBill(fromReceipt, new Map(), "6130 Power & Diesel", "t") as TransactionLineItem[];
    expect(line).toMatchObject({ accountCode: "6130 Power & Diesel", vatApplicable: false });
    expect(line).not.toHaveProperty("linkedTxId");
  });
});

describe("supplier credit: checks before posting", () => {
  const lines = credit().lineItems;
  const onBill = { reference: "BILL-2026-010", outstandingNgn: 102_500, lineItems: bill().lineItems };

  it("needs the bank account a refund came into", () => {
    expect(supplierCreditSaveIssue({ paymentMethod: SUPPLIER_CREDIT_METHOD_LABELS.refund, netNgn: 100, lines })).toMatch(/bank or till account the supplier's refund came into/);
    expect(supplierCreditSaveIssue({ paymentMethod: SUPPLIER_CREDIT_METHOD_LABELS.refund, netNgn: 100, lines, refundAccountCode: "1110" })).toBeNull();
  });

  it("refuses more than is left on the bill line, or more than is still owed on the bill", () => {
    const three = [{ ...lines[0]!, quantity: 3 }];
    expect(supplierCreditSaveIssue({ paymentMethod: "", netNgn: 90_000, lines: three, bill: onBill })).toMatch(/Line 1 credits 3, but only 2 of "Inverter 5kVA" on BILL-2026-010/);
    expect(
      supplierCreditSaveIssue({ paymentMethod: "", netNgn: 30_750, lines, bill: { ...onBill, outstandingNgn: 10_000 } }),
    ).toMatch(/more than you still owe on BILL-2026-010 \(₦10,000\.00\)/);
    // A refund of a paid bill is fine.
    expect(
      supplierCreditSaveIssue({ paymentMethod: SUPPLIER_CREDIT_METHOD_LABELS.refund, refundAccountCode: "1110", netNgn: 30_750, lines, bill: { ...onBill, outstandingNgn: 0 } }),
    ).toBeNull();
  });

  it("won't send back more stock than is on hand (same item on two lines adds up)", () => {
    const onHand = new Map([["itm-1", 3]]);
    const names = new Map([["itm-1", "Inverter 5kVA"]]);
    const two = [
      { description: "a", quantity: 2, itemId: "itm-1" },
      { description: "b", quantity: 2, itemId: "itm-1" },
      { description: "c", quantity: 9, itemId: "untracked" },
    ];
    expect(stockReturnIssue(two, onHand, names)).toMatch(/You only have 3 of Inverter 5kVA in stock, so you can't send back 4/);
    expect(stockReturnIssue(two.slice(0, 1), onHand, names)).toBeNull();
    expect(supplierCreditSaveIssue({ paymentMethod: "", netNgn: 1, lines, stockIssue: "short" })).toBe("short");
  });
});

describe("supplier credit: the journal", () => {
  it("takes returned stock out at cost, posts the price gap to cost of sales, reverses VAT and the bill's WHT", () => {
    expect(journal(credit())).toEqual([
      ["1310", 0, 18_000],
      ["5010", 0, 12_000],
      ["2215", 0, 2_250],
      ["2220", 1_500, 0],
      ["2110", 30_750, 0],
    ]);
    expect(stockMovementsFor(credit() as unknown as PostingTransactionInput, [STOCK])).toEqual([{ itemId: "itm-1", quantity: -1 }]);
  });

  it("a refund debits the bank account picked instead of payables", () => {
    const refund = credit({ paymentMethod: SUPPLIER_CREDIT_METHOD_LABELS.refund, details: { refundAccountCode: "1110" }, whtAmountNgn: 0 });
    const lines = journal(refund);
    expect(lines.at(-1)).toEqual(["1110", 32_250, 0]);
    expect(lines.some(([code]) => code === "2110")).toBe(false);
  });

  it("an older non-stock credit posts as it always did", () => {
    const old = credit({
      paymentMethod: "Cash Refund",
      details: { originalBill: "GRN-2026-032" },
      whtAmountNgn: 0,
      lineItems: [{ id: "x", description: "Overcharge", accountCode: "6130 Power & Diesel", quantity: 1, unitPriceNgn: 30_000, vatApplicable: true }],
    });
    expect(journal(old)).toEqual([
      ["6130", 0, 30_000],
      ["2215", 0, 2_250],
      ["2110", 32_250, 0],
    ]);
  });
});

describe("supplier credit: balances, open bills and voiding", () => {
  const vendor = {
    id: "ven-1",
    module: "vendors",
    name: SUPPLIER,
    code: "VEN-1",
    category: "Standard",
    primaryMetricLabel: "Balance",
    primaryMetricValue: "₦0.00 CR",
    contactOrNote: "",
    isActive: true,
    details: {},
  } as AdminRecord;

  it("comes off the supplier's balance and its bill net of WHT; a refund doesn't", () => {
    expect(livePartyBalance(vendor, [bill(), credit()])).toBe(71_750);
    expect(livePartyBalance(vendor, [bill(), credit({ paymentMethod: SUPPLIER_CREDIT_METHOD_LABELS.refund })])).toBe(102_500);
    expect(outstandingByDocument([bill(), credit()]).get("bill-1")).toBe(71_750);
  });

  it("lists credits already taken off open bills, for the payment page", () => {
    const notes = supplierCreditsOnOpenBills([{ txId: "bill-1", reference: "BILL-2026-010" }], [bill(), credit(), credit({ id: "vc-d", status: "Draft" })]);
    expect(notes).toEqual([{ reference: "VCM-2026-001", billReference: "BILL-2026-010", amountNgn: 30_750 }]);
  });

  it("stops the bill being voided while a posted credit is on it", () => {
    expect(billVoidBlocker("bill-1", [credit()])).toMatch(/paid or credited \(in part or full\) by VCM-2026-001\. Void that document first/);
    expect(billVoidBlocker("bill-1", [credit({ status: "Voided" })])).toBeNull();
  });
});
