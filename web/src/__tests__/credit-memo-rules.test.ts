/**
 * Credit memo rules (credit-memo-rules.ts) and how a credit memo posts (posting-rules.ts): the
 * three ways a credit is given, copying lines from the invoice being credited, the checks before
 * posting, the customer's balance, which invoice the credit comes off, and the journal.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  CREDIT_MEMO_METHOD_LABELS,
  REFUND_OF_CREDIT_DESCRIPTION,
  balanceAfterCredit,
  creditLinesFromInvoice,
  creditMemoKind,
  creditMemoSaveIssue,
  creditNoteShareText,
  creditNotesOnOpenInvoices,
  creditOnAccount,
  creditableInvoices,
  creditedQuantities,
  lineReturnsToStock,
  quantityLeftToCredit,
  refundOfCreditLine,
} from "@/components/transactions/credit-memo-rules";
import {
  buildPostingPlan,
  creditMemoSettlement,
  stockMovementsFor,
  type PostingChartAccount,
  type PostingStockItem,
  type PostingTransactionInput,
} from "@/lib/posting-rules";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { openDocumentsForParty } from "@/components/reports/ledger-report-rows";
import { resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import { livePartyBalance } from "@/components/admin/party-balances";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";

const REDUCE = CREDIT_MEMO_METHOD_LABELS.reduce;
const REFUND = CREDIT_MEMO_METHOD_LABELS.refund;
const REFUND_CREDIT = CREDIT_MEMO_METHOD_LABELS["refund-credit"];
const CUSTOMER = "Adaeze Stores";

const line = (id: string, qty: number, price: number, extra: Partial<TransactionLineItem> = {}): TransactionLineItem => ({
  id,
  description: `Item ${id}`,
  accountCode: "4010 Retail & Online Sales Revenue",
  quantity: qty,
  unitPriceNgn: price,
  vatApplicable: true,
  selected: true,
  ...extra,
});

function tx(partial: Partial<TransactionRecord> & Pick<TransactionRecord, "id" | "typeId">): TransactionRecord {
  return {
    reference: partial.id.toUpperCase(),
    counterparty: CUSTOMER,
    date: "2026-12-01",
    status: "Posted",
    amountNgn: 0,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [],
    ...partial,
  } as TransactionRecord;
}

/** ₦100,000 + 7.5% VAT: 2 × ₦30,000 inverters and 4 × ₦10,000 batteries. */
const INVOICE = tx({
  id: "inv-1",
  typeId: "sales-invoicing",
  reference: "INV-2026-010",
  amountNgn: 107_500,
  vatAmountNgn: 7_500,
  lineItems: [line("l1", 2, 30_000, { itemId: "itm-inv", description: "Inverter" }), line("l2", 4, 10_000, { description: "Battery" })],
});

const creditNote = (partial: Partial<TransactionRecord> = {}) =>
  tx({ id: "cn-1", typeId: "credit-memos", reference: "CN-2026-001", paymentMethod: REDUCE, ...partial });

describe("how the credit is given", () => {
  it("reads the three kinds, and older records as taken off what they owe", () => {
    expect(creditMemoKind(REDUCE)).toBe("reduce");
    expect(creditMemoKind(REFUND)).toBe("refund");
    expect(creditMemoKind(REFUND_CREDIT)).toBe("refund-credit");
    // Old labels: both always posted against receivables.
    expect(creditMemoKind("AR Credit Adjustment")).toBe("reduce");
    expect(creditMemoKind("Cash / Transfer Refund")).toBe("reduce");
    expect(creditMemoKind(undefined)).toBe("reduce");
  });

  it("says what it does to the customer's account", () => {
    expect(creditMemoSettlement({ paymentMethod: REDUCE, amountNgn: 5_000, details: { originalInvoiceId: "inv-1" } })).toEqual({
      amount: 5_000,
      invoiceId: "inv-1",
    });
    expect(creditMemoSettlement({ paymentMethod: REDUCE, amountNgn: 5_000 })).toEqual({ amount: 5_000 });
    expect(creditMemoSettlement({ paymentMethod: REFUND, amountNgn: 5_000, details: { originalInvoiceId: "inv-1" } })).toEqual({ amount: 0 });
    expect(creditMemoSettlement({ paymentMethod: REFUND_CREDIT, amountNgn: 5_000 })).toEqual({ amount: -5_000 });
  });

  it("works out the balance before and after", () => {
    expect(balanceAfterCredit(107_500, { paymentMethod: REDUCE, amountNgn: 32_250 })).toBe(75_250);
    expect(balanceAfterCredit(107_500, { paymentMethod: REFUND, amountNgn: 32_250 })).toBe(107_500);
    expect(balanceAfterCredit(-20_000, { paymentMethod: REFUND_CREDIT, amountNgn: 15_000 })).toBe(-5_000);
    expect(creditOnAccount(-20_000)).toBe(20_000);
    expect(creditOnAccount(500)).toBe(0);
    expect(creditOnAccount(null)).toBe(0);
  });
});

describe("crediting an invoice", () => {
  it("lists the customer's unpaid sales and time invoices, oldest first, not late-fee charges", () => {
    const docs = [
      { txId: "inv-2", reference: "INV-2026-020", date: "2026-12-05", totalNgn: 10, outstandingNgn: 10 },
      { txId: "inv-1", reference: "INV-2026-010", date: "2026-12-01", totalNgn: 10, outstandingNgn: 10 },
      { txId: "fc-1", reference: "FCH-2026-001", date: "2026-11-01", totalNgn: 10, outstandingNgn: 10 },
      { txId: "tei-1", reference: "TEI-2026-001", date: "2026-12-03", totalNgn: 10, outstandingNgn: 0 },
    ];
    const txs = [
      { id: "inv-1", typeId: "sales-invoicing" },
      { id: "inv-2", typeId: "sales-invoicing" },
      { id: "fc-1", typeId: "finance-charge" },
      { id: "tei-1", typeId: "invoice-time-expenses" },
    ] as Pick<TransactionRecord, "id" | "typeId">[];
    expect(creditableInvoices(docs, txs).map((d) => d.reference)).toEqual(["INV-2026-010", "INV-2026-020"]);
  });

  it("copies the invoice's lines at the prices charged, less what earlier credit notes gave back", () => {
    const earlier = creditNote({
      id: "cn-0",
      details: { originalInvoiceId: "inv-1" },
      lineItems: [line("c1", 1, 30_000, { sourceLineId: "l1" })],
    });
    const draft = creditNote({ id: "cn-d", status: "Draft", details: { originalInvoiceId: "inv-1" }, lineItems: [line("c2", 4, 10_000, { sourceLineId: "l2" })] });
    const credited = creditedQuantities("inv-1", [INVOICE, earlier, draft]);
    // The draft doesn't count; the posted one gave back one inverter.
    expect(credited).toEqual(new Map([["l1", 1]]));
    expect(quantityLeftToCredit(INVOICE.lineItems[0]!, credited)).toBe(1);

    const lines = creditLinesFromInvoice(INVOICE, credited, "4050 Sales Returns & Allowances", "t");
    expect(lines).toEqual([
      {
        id: "cn-t-1",
        description: "Inverter",
        accountCode: "4050 Sales Returns & Allowances",
        quantity: 1,
        unitPriceNgn: 30_000,
        vatApplicable: true,
        selected: true,
        sourceLineId: "l1",
        itemId: "itm-inv",
        returnToStock: true,
      },
      {
        id: "cn-t-2",
        description: "Battery",
        accountCode: "4050 Sales Returns & Allowances",
        quantity: 4,
        unitPriceNgn: 10_000,
        vatApplicable: true,
        selected: true,
        sourceLineId: "l2",
      },
    ]);
    // Editing that credit note itself leaves its own lines out of "already credited".
    expect(creditedQuantities("inv-1", [INVOICE, earlier], "cn-0").size).toBe(0);
  });

  it("charges no VAT on the credit when the invoice had none, and skips fully credited lines", () => {
    const noVat = { ...INVOICE, vatAmountNgn: 0 };
    const lines = creditLinesFromInvoice(noVat, new Map([["l1", 2]]), "4050", "t");
    expect(lines.map((l) => [l.sourceLineId, l.vatApplicable])).toEqual([["l2", false]]);
  });

  it("a refund of credit is one line with no VAT and no stock", () => {
    expect(refundOfCreditLine(15_000.004, "r1")).toEqual({
      id: "r1",
      description: REFUND_OF_CREDIT_DESCRIPTION,
      accountCode: "",
      quantity: 1,
      unitPriceNgn: 15_000,
      vatApplicable: false,
      selected: true,
    });
  });
});

describe("checks before posting", () => {
  const base = { totalNgn: 0, lines: [] as TransactionLineItem[], creditOnAccountNgn: 0 };
  const invoice = { reference: "INV-2026-010", outstandingNgn: 50_000, lineItems: INVOICE.lineItems };

  it("needs the bank or till account for either kind of refund", () => {
    expect(creditMemoSaveIssue({ ...base, paymentMethod: REFUND, totalNgn: 100 })).toBe("Pick the bank or till account the refund is paid from.");
    expect(creditMemoSaveIssue({ ...base, paymentMethod: REFUND_CREDIT, totalNgn: 100 })).toMatch(/bank or till/);
    expect(creditMemoSaveIssue({ ...base, paymentMethod: REFUND, totalNgn: 100, refundAccountCode: "1110" })).toBeNull();
  });

  it("refunds no more credit than the customer has", () => {
    const refundCredit = { ...base, paymentMethod: REFUND_CREDIT, refundAccountCode: "1110" };
    expect(creditMemoSaveIssue({ ...refundCredit, totalNgn: 100 })).toBe("This customer has no credit on their account to refund.");
    expect(creditMemoSaveIssue({ ...refundCredit, totalNgn: 25_000, creditOnAccountNgn: 20_000 })).toBe(
      "They only have ₦20,000.00 of credit to refund. Lower the refund to that or less.",
    );
    expect(creditMemoSaveIssue({ ...refundCredit, totalNgn: 20_000, creditOnAccountNgn: 20_000 })).toBeNull();
  });

  it("credits no more of a line than was invoiced and not yet credited", () => {
    const issue = creditMemoSaveIssue({
      ...base,
      paymentMethod: REDUCE,
      totalNgn: 64_500,
      lines: [line("c1", 3, 30_000, { sourceLineId: "l1" })],
      invoice,
      credited: new Map([["l1", 1]]),
    });
    expect(issue).toBe('Line 1 credits 3, but only 1 of "Inverter" on INV-2026-010 is left to credit.');
  });

  it("takes no more off an invoice than it still owes, but a refund can be for money already paid", () => {
    const over = { ...base, totalNgn: 64_500, lines: [line("c1", 2, 30_000, { sourceLineId: "l1" })], invoice };
    expect(creditMemoSaveIssue({ ...over, paymentMethod: REDUCE })).toBe(
      'This credit (₦64,500.00) is more than INV-2026-010 still owes (₦50,000.00). Lower it, or choose "Refund the money now" for the part already paid.',
    );
    expect(creditMemoSaveIssue({ ...over, paymentMethod: REFUND, refundAccountCode: "1110" })).toBeNull();
    expect(creditMemoSaveIssue({ ...over, paymentMethod: REDUCE, totalNgn: 50_000 })).toBeNull();
  });
});

describe("stock lines and sharing", () => {
  it("moves stock only for stock lines ticked back in stock (old lines count as ticked)", () => {
    expect(lineReturnsToStock({ itemId: "a" })).toBe(true);
    expect(lineReturnsToStock({ itemId: "a", returnToStock: false })).toBe(false);
    expect(lineReturnsToStock({ returnToStock: true })).toBe(false);
  });

  it("writes the WhatsApp message for each kind", () => {
    const n = { companyName: "Kano Solar", reference: "CN-2026-001", date: "2026-12-20", customer: CUSTOMER, totalNgn: 32_250 };
    expect(creditNoteShareText({ ...n, paymentMethod: REDUCE, invoiceRef: "INV-2026-010" })).toBe(
      "Hello Adaeze Stores, this is credit note CN-2026-001 from Kano Solar, dated 2026-12-20. ₦32,250.00 has been taken off invoice INV-2026-010. Thank you.",
    );
    expect(creditNoteShareText({ ...n, paymentMethod: REDUCE })).toMatch(/taken off what you owe us/);
    expect(creditNoteShareText({ ...n, paymentMethod: REFUND })).toMatch(/We have refunded ₦32,250\.00 to you\./);
    expect(creditNoteShareText({ ...n, paymentMethod: REFUND_CREDIT })).toMatch(/of the credit on your account/);
  });
});

describe("which invoice the credit comes off", () => {
  beforeEach(() => resetTransactionsStore());

  it("takes the credit off the picked invoice, not the oldest one", () => {
    const older = tx({ id: "inv-0", typeId: "sales-invoicing", reference: "INV-2026-001", date: "2026-11-01", amountNgn: 20_000, lineItems: [line("o1", 1, 20_000, { vatApplicable: false })] });
    upsertTransaction(older);
    upsertTransaction(INVOICE);
    upsertTransaction(creditNote({ amountNgn: 32_250, details: { originalInvoiceId: "inv-1" } }));
    const open = openDocumentsForParty(CUSTOMER, "receivable");
    expect(open.map((d) => [d.reference, d.outstandingNgn])).toEqual([
      ["INV-2026-001", 20_000],
      ["INV-2026-010", 75_250],
    ]);
    expect(creditNotesOnOpenInvoices(open, [older, INVOICE, creditNote({ amountNgn: 32_250, details: { originalInvoiceId: "inv-1" } })])).toEqual([
      { reference: "CN-2026-001", invoiceReference: "INV-2026-010", amountNgn: 32_250 },
    ]);
  });

  it("leaves the invoices as they were after a refund, and a refund of credit adds to what they owe", () => {
    upsertTransaction(INVOICE);
    upsertTransaction(creditNote({ amountNgn: 32_250, paymentMethod: REFUND, details: { originalInvoiceId: "inv-1", refundAccountCode: "1110" } }));
    expect(openDocumentsForParty(CUSTOMER, "receivable").map((d) => d.outstandingNgn)).toEqual([107_500]);

    const customer = {
      id: "cus-1",
      module: "customers",
      name: CUSTOMER,
      code: "CUS-1",
      category: "Standard",
      primaryMetricLabel: "Balance",
      primaryMetricValue: "₦0.00 DR",
      contactOrNote: "",
      isActive: true,
      details: {},
    } as unknown as AdminRecord;
    const overpaid = tx({ id: "rcpt-1", typeId: "receive-money", amountNgn: 127_500 });
    const refundCredit = creditNote({ id: "cn-2", amountNgn: 15_000, paymentMethod: REFUND_CREDIT });
    expect(livePartyBalance(customer, [INVOICE, overpaid])).toBe(-20_000);
    expect(livePartyBalance(customer, [INVOICE, overpaid, refundCredit])).toBe(-5_000);
  });
});

describe("the journal", () => {
  const CHART: PostingChartAccount[] = [
    { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
    { code: "1105", name: "Cash in Hand & Till Float", category: "ASSET" },
    { code: "1210", name: "Trade Accounts Receivable", category: "ASSET" },
    { code: "1310", name: "Merchandise Inventory", category: "ASSET" },
    { code: "2210", name: "Output VAT Payable (7.5% NRS)", category: "LIABILITY" },
    { code: "4010", name: "Retail & Online Sales Revenue", category: "REVENUE" },
    { code: "4050", name: "Sales Returns & Allowances", category: "REVENUE" },
    { code: "5010", name: "Cost of Goods Sold (COGS)", category: "EXPENSE" },
  ];
  const STOCK: PostingStockItem = {
    id: "itm-inv",
    code: "SKU-1",
    name: "Inverter",
    module: "inventory",
    details: { itemClass: "Stock Item", qtyOnHand: "5", lastUnitCost: "18000", glInventoryAcct: "1310", glCogsAcct: "5010" },
  };
  const memo = (partial: Partial<PostingTransactionInput>): PostingTransactionInput => ({
    id: "cn-1",
    typeId: "credit-memos",
    reference: "CN-2026-001",
    counterparty: CUSTOMER,
    date: "2026-12-20",
    status: "Posted",
    vatEnabled: true,
    paymentMethod: REDUCE,
    lineItems: [{ description: "Inverter", accountCode: "4050", quantity: 1, unitPriceNgn: 30_000, vatApplicable: true, itemId: "itm-inv" }],
    ...partial,
  });
  const rows = (tx: PostingTransactionInput, extra: { controlOf?: string } = {}) => {
    const plan = buildPostingPlan(tx, {
      chart: CHART,
      stockItems: [STOCK],
      documentControlAccount: extra.controlOf ? () => extra.controlOf : undefined,
    });
    if (plan.kind !== "post") throw new Error(plan.kind === "error" ? plan.message : plan.reason);
    const debits = plan.lines.reduce((s, l) => s + l.debitKobo, 0);
    const credits = plan.lines.reduce((s, l) => s + l.creditKobo, 0);
    expect(debits).toBe(credits);
    return plan.lines.filter((l) => l.debitKobo || l.creditKobo).map((l) => [l.accountCode, l.debitKobo / 100, l.creditKobo / 100]);
  };

  it("taken off what they owe: Dr sales returns and output VAT, stock back at cost, Cr receivables", () => {
    expect(rows(memo({}))).toEqual([
      ["4050", 30_000, 0],
      ["1310", 18_000, 0],
      ["5010", 0, 18_000],
      ["2210", 2_250, 0],
      ["1210", 0, 32_250],
    ]);
  });

  it("credits the receivable account the picked invoice was posted to", () => {
    const linked = rows(memo({ details: { originalInvoiceId: "inv-1" } }), { controlOf: "1105" });
    // 1105 isn't a receivable here but it's on the chart, so the invoice's own account is used.
    expect(linked.at(-1)).toEqual(["1105", 0, 32_250]);
  });

  it("refund now: the same, but the bank account picked is credited instead of receivables", () => {
    const out = rows(memo({ paymentMethod: REFUND, details: { refundAccountCode: "1105" } }));
    expect(out.at(-1)).toEqual(["1105", 0, 32_250]);
    expect(out.some(([code]) => code === "1210")).toBe(false);
    // A refund account that isn't a bank/cash asset falls back to the bank.
    expect(rows(memo({ paymentMethod: REFUND, details: { refundAccountCode: "4010" } })).at(-1)).toEqual(["1110", 0, 32_250]);
  });

  it("not back in stock: no stock or cost of sales moves", () => {
    const tx = memo({
      lineItems: [{ description: "Inverter (damaged)", accountCode: "4050", quantity: 1, unitPriceNgn: 30_000, vatApplicable: true, itemId: "itm-inv", returnToStock: false }],
    });
    expect(rows(tx)).toEqual([
      ["4050", 30_000, 0],
      ["2210", 2_250, 0],
      ["1210", 0, 32_250],
    ]);
    expect(stockMovementsFor(tx, [STOCK])).toEqual([]);
    expect(stockMovementsFor(memo({}), [STOCK])).toEqual([{ itemId: "itm-inv", quantity: 1 }]);
  });

  it("refund of credit on account: Dr receivables, Cr bank, no goods and no VAT", () => {
    const tx = memo({
      paymentMethod: REFUND_CREDIT,
      details: { refundAccountCode: "1110" },
      lineItems: [refundOfCreditLine(15_000, "r1")],
    });
    expect(rows(tx)).toEqual([
      ["1210", 15_000, 0],
      ["1110", 0, 15_000],
    ]);
    expect(stockMovementsFor(tx, [STOCK])).toEqual([]);
  });
});
