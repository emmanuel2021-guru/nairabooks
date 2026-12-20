/**
 * Customer receipt rules (receipt-rules.ts) and how a receipt posts (posting-rules.ts):
 * where the money went, WHT on the amount before VAT, spreading a payment over invoices,
 * customer credit, bank charges, and what stops a receipt being saved.
 */
import { describe, expect, it } from "vitest";
import type { OpenDocument } from "@/components/reports/ledger-report-rows";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import {
  ON_ACCOUNT_DESCRIPTION,
  allocateReceipt,
  balanceAfterReceipt,
  depositAccountOptions,
  describeBalance,
  invoicePaymentLine,
  leftToApply,
  methodKind,
  moveOverpaymentToCredit,
  onAccountLine,
  overpaidInvoices,
  receiptActions,
  receiptMoney,
  receiptSaveIssue,
  receiptShareText,
  suggestDepositAccount,
  whatsAppNumber,
  whatsAppReceiptUrl,
  whtBaseRatioFor,
  whtCertificatesToCollect,
  withoutBlankLines,
  type ReceiptCheckInput,
} from "@/components/transactions/receipt-rules";
import {
  buildPostingPlan,
  cashMovement,
  computeRecordTotals,
  type PostingChartAccount,
  type PostingTransactionInput,
} from "@/lib/posting-rules";

const CHART: PostingChartAccount[] = [
  { code: "1010", name: "Zenith Bank Current (NGN)", category: "ASSET" },
  { code: "1020", name: "Access Bank Domiciliary (USD)", category: "ASSET" },
  { code: "1105", name: "Cash in Hand & Till Float", category: "ASSET" },
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1120", name: "Trade Accounts Receivable", category: "ASSET" },
  { code: "1125", name: "Moniepoint & Paystack Clearing", category: "ASSET" },
  { code: "1210", name: "Trade Accounts Receivable", category: "ASSET" },
  { code: "1220", name: "WHT Credit Notes Receivable (NRS)", category: "ASSET" },
  { code: "1540", name: "Office Equipment, POS & Furniture", category: "ASSET" },
  { code: "2210", name: "7.5% Output VAT Payable", category: "LIABILITY" },
  { code: "4010", name: "Retail & Online Sales Revenue", category: "REVENUE" },
];

/** INV-001: ₦65,654 + 7.5% VAT ₦4,924.05 = ₦70,578.05, no WHT on the invoice. */
const INV1: OpenDocument = {
  txId: "inv-1",
  reference: "INV-001",
  date: "2026-12-01",
  dueDate: "2026-12-31",
  totalNgn: 70_578.05,
  outstandingNgn: 20_000,
  vatNgn: 4_924.05,
  whtNgn: 0,
};
const INV2: OpenDocument = {
  txId: "inv-2",
  reference: "INV-002",
  date: "2026-12-05",
  dueDate: "2027-01-04",
  totalNgn: 10_750,
  outstandingNgn: 10_750,
  vatNgn: 750,
  whtNgn: 0,
};

const cashSale = (price: number, qty = 1): TransactionLineItem => ({
  id: `cs-${price}`,
  description: "Walk-in sale",
  accountCode: "4010",
  quantity: qty,
  unitPriceNgn: price,
  vatApplicable: true,
  selected: true,
  entryKind: "manual-item",
});

function receiptTx(lines: TransactionLineItem[], extra: Partial<PostingTransactionInput> = {}): PostingTransactionInput {
  return { typeId: "receive-money", reference: "REC-1", counterparty: "Eko Atlantic Suites Ltd", date: "2026-12-15", lineItems: lines, ...extra };
}

function paidFor(whtRatePct: number, vatEnabled = false) {
  return (lines: readonly TransactionLineItem[]) => {
    const t = computeRecordTotals(receiptTx([...lines], { whtRatePct, vatEnabled }));
    return Math.round((t.grandTotal - t.whtAmount) * 100) / 100;
  };
}

function plan(tx: PostingTransactionInput, extra: Parameters<typeof buildPostingPlan>[1] extends infer O ? Partial<O> : never = {}) {
  const p = buildPostingPlan(tx, { chart: CHART, ...extra });
  if (p.kind !== "post") throw new Error(`expected a posting, got ${p.kind}: ${"message" in p ? p.message : p.kind === "skip" ? p.reason : ""}`);
  const by = new Map<string, { dr: number; cr: number }>();
  for (const l of p.lines) {
    const prev = by.get(l.accountCode) ?? { dr: 0, cr: 0 };
    by.set(l.accountCode, { dr: prev.dr + l.debitKobo / 100, cr: prev.cr + l.creditKobo / 100 });
  }
  const dr = p.lines.reduce((s, l) => s + l.debitKobo, 0);
  const cr = p.lines.reduce((s, l) => s + l.creditKobo, 0);
  return { by, balanced: dr === cr, lines: p.lines };
}

describe("WHT on an invoice payment is on the amount before VAT", () => {
  it("works out the pre-VAT share of the invoice", () => {
    expect(whtBaseRatioFor(INV1)).toBeCloseTo(65_654 / 70_578.05, 6);
    expect(whtBaseRatioFor(INV2)).toBeCloseTo(10_000 / 10_750, 6);
  });

  it("is zero when the invoice already deducted WHT, and the full amount with no VAT", () => {
    expect(whtBaseRatioFor({ ...INV1, whtNgn: 3_282.7 })).toBe(0);
    expect(whtBaseRatioFor({ ...INV1, vatNgn: 0 })).toBe(1);
  });

  it("5% WHT on paying ₦20,000 of a VAT invoice is ₦930.23, not ₦1,000", () => {
    const t = computeRecordTotals(receiptTx([invoicePaymentLine(INV1, 20_000)], { whtRatePct: 5 }));
    expect(t.whtAmount).toBe(930.23); // 5% of 20,000 × 65,654 / 70,578.05
  });

  it("older receipt lines without a ratio keep posting as before (full amount)", () => {
    const old = { ...invoicePaymentLine(INV1, 20_000), whtBaseRatio: undefined };
    expect(computeRecordTotals(receiptTx([old], { whtRatePct: 5 })).whtAmount).toBe(1_000);
  });

  it("there is no WHT on customer credit (an advance)", () => {
    expect(computeRecordTotals(receiptTx([onAccountLine(50_000)], { whtRatePct: 5 })).whtAmount).toBe(0);
  });
});

describe("where the money went", () => {
  it("offers naira bank, till and clearing accounts from the chart only", () => {
    const opts = depositAccountOptions(CHART);
    expect(opts.map((o) => [o.code, o.kind])).toEqual([
      ["1010", "bank"],
      ["1105", "cash"],
      ["1110", "bank"],
      ["1125", "clearing"],
    ]);
  });

  it("suggests an account that suits how it was paid, keeping a suitable choice", () => {
    const opts = depositAccountOptions(CHART);
    expect(suggestDepositAccount("Cash", opts)).toBe("1105");
    expect(suggestDepositAccount("Paystack / card", opts)).toBe("1125");
    expect(suggestDepositAccount("Bank transfer", opts)).toBe("1010");
    expect(suggestDepositAccount("Bank transfer", opts, "1110")).toBe("1110");
    expect(suggestDepositAccount("Cash", opts, "1110")).toBe("1105");
    expect(methodKind("Paystack Instant Settlement")).toBe("clearing");
    expect(methodKind("Cash / Till")).toBe("cash");
  });

  it("posts to the chosen account, and to the main bank when none was chosen (older receipts)", () => {
    const lines = [invoicePaymentLine(INV1, 20_000)];
    expect(plan(receiptTx(lines, { details: { depositAccountCode: "1105" } })).by.get("1105")?.dr).toBe(20_000);
    expect(plan(receiptTx(lines, { details: { depositBank: "GTBank Operations (•••• 9012)" } })).by.get("1110")?.dr).toBe(20_000);
    // An account that isn't an asset is ignored.
    expect(plan(receiptTx(lines, { details: { depositAccountCode: "4010" } })).by.get("1110")?.dr).toBe(20_000);
  });
});

describe("a receipt's journal", () => {
  it("clears the receivable the invoice raised, even after the chart was renumbered", () => {
    const lines = [invoicePaymentLine(INV1, 20_000)];
    const p = plan(receiptTx(lines), { documentControlAccount: (id, side) => (id === "inv-1" && side === "receivable" ? "1120" : undefined) });
    expect(p.by.get("1120")?.cr).toBe(20_000);
    expect(p.by.has("1210")).toBe(false);
    // No posted invoice to read from: the receivable account by role.
    expect(plan(receiptTx(lines)).by.get("1210")?.cr).toBe(20_000);
  });

  it("splits bank charges out as an expense and balances", () => {
    const lines = [invoicePaymentLine(INV1, 20_000)];
    const p = plan(receiptTx(lines, { whtRatePct: 5, details: { depositAccountCode: "1125", bankChargesNgn: "300" } }));
    expect(p.balanced).toBe(true);
    expect(p.by.get("1210")?.cr).toBe(20_000);
    expect(p.by.get("1220")?.dr).toBe(930.23);
    expect(p.by.get("1125")?.dr).toBeCloseTo(20_000 - 930.23 - 300, 2);
    const charges = [...p.by.entries()].find(([code]) => code.startsWith("6"));
    expect(charges?.[1].dr).toBe(300);
  });

  it("customer credit goes to the receivable with its own memo", () => {
    const p = plan(receiptTx([onAccountLine(15_000)]));
    expect(p.by.get("1210")?.cr).toBe(15_000);
    expect(p.lines.some((l) => /Customer credit \(on account\)/.test(l.memo))).toBe(true);
  });

  it("cash sale with VAT: revenue, output VAT, and VAT on every line once switched on", () => {
    const p = plan(receiptTx([cashSale(37_000)], { vatEnabled: true, details: { depositAccountCode: "1105" } }));
    expect(p.by.get("4010")?.cr).toBe(37_000);
    expect(p.by.get("2210")?.cr).toBe(2_775);
    expect(p.by.get("1105")?.dr).toBe(39_775);
  });

  it("drafts and voided receipts don't post", () => {
    expect(buildPostingPlan(receiptTx([onAccountLine(1_000)], { status: "Draft" }), { chart: CHART }).kind).toBe("skip");
    expect(buildPostingPlan(receiptTx([onAccountLine(1_000)], { status: "Voided" }), { chart: CHART }).kind).toBe("skip");
  });

  it("cash in excludes WHT and bank charges", () => {
    expect(
      cashMovement({ typeId: "receive-money", status: "Posted", amountNgn: 20_000, whtAmountNgn: 930.24, details: { bankChargesNgn: "300" } }).inNgn,
    ).toBeCloseTo(18_769.76, 2);
  });
});

describe("spreading the amount received", () => {
  it("pays the oldest invoice first, part-pays the next, grossing up for WHT", () => {
    // Clearing INV-001 (₦20,000) at 5% WHT takes ₦19,069.77 of cash; the ₦5,930.23 left
    // part-pays INV-002, grossed up for the WHT kept on it (5,930.23 / (1 - 5% × 10,000/10,750)).
    const lines = allocateReceipt({
      amountReceived: 25_000,
      whtRatePct: 5,
      openDocuments: [INV2, INV1],
      lines: [],
      customerPaidFor: paidFor(5),
    });
    expect(lines.map((l) => [l.linkedTxId, l.unitPriceNgn])).toEqual([
      ["inv-1", 20_000],
      ["inv-2", expect.closeTo(6_219.51, 1)],
    ]);
    expect(paidFor(5)(lines)).toBe(25_000);
  });

  it("keeps what is over as customer credit", () => {
    const lines = allocateReceipt({ amountReceived: 40_000, whtRatePct: 0, openDocuments: [INV1, INV2], lines: [], customerPaidFor: paidFor(0) });
    expect(lines.map((l) => [l.linkedTxId ?? l.description, l.unitPriceNgn])).toEqual([
      ["inv-1", 20_000],
      ["inv-2", 10_750],
      [ON_ACCOUNT_DESCRIPTION, 9_250],
    ]);
    expect(leftToApply(40_000, paidFor(0)(lines))).toBe(0);
  });

  it("pays cash sale items first and leaves them as they are", () => {
    const lines = allocateReceipt({
      amountReceived: 30_000,
      whtRatePct: 0,
      openDocuments: [INV1],
      lines: [cashSale(10_000)],
      customerPaidFor: paidFor(0),
    });
    expect(lines[0]!.entryKind).toBe("manual-item");
    expect(lines[1]).toMatchObject({ linkedTxId: "inv-1", unitPriceNgn: 20_000 });
    expect(lines).toHaveLength(2);
  });
});

describe("overpayments", () => {
  it("finds an invoice paid more than it owes and moves the extra to credit", () => {
    const lines = [{ ...invoicePaymentLine(INV1, 50_000) }];
    const over = overpaidInvoices(lines, [INV1]);
    expect(over).toEqual([{ linkedTxId: "inv-1", reference: "INV-001", owed: 20_000, paying: 50_000, extra: 30_000 }]);
    const fixed = moveOverpaymentToCredit(lines, over[0]!);
    expect(fixed.map((l) => [l.linkedTxId ?? "credit", l.unitPriceNgn])).toEqual([
      ["inv-1", 20_000],
      ["credit", 30_000],
    ]);
    expect(overpaidInvoices(fixed, [INV1])).toEqual([]);
  });
});

describe("what stops a receipt being saved", () => {
  const ok: ReceiptCheckInput = {
    status: "Posted",
    date: "2026-12-15",
    counterparty: "Eko Atlantic Suites Ltd",
    isRegisteredCustomer: true,
    lines: [invoicePaymentLine(INV1, 20_000)],
    customerPaid: 20_000,
    amountReceived: null,
    bankCharges: 0,
    openDocuments: [INV1],
    depositAccountRequired: true,
    depositAccountCode: "1110",
  };

  it("passes a good receipt", () => {
    expect(receiptSaveIssue(ok)).toBeNull();
  });

  it("an empty receipt", () => {
    expect(receiptSaveIssue({ ...ok, lines: [], customerPaid: 0 })).toMatch(/Nothing has been received yet/);
  });

  it("an invoice payment or credit with no customer", () => {
    expect(receiptSaveIssue({ ...ok, counterparty: " " })).toMatch(/Pick the customer who paid/);
  });

  it("customer credit for someone who isn't a customer in Admin", () => {
    expect(
      receiptSaveIssue({ ...ok, counterparty: "Mr Somebody", isRegisteredCustomer: false, lines: [onAccountLine(5_000)], customerPaid: 5_000 }),
    ).toMatch(/isn't a customer in Admin/);
  });

  it("a walk-in cash sale needs no customer", () => {
    expect(receiptSaveIssue({ ...ok, counterparty: "", isRegisteredCustomer: false, lines: [cashSale(5_000)], customerPaid: 5_375 })).toBeNull();
  });

  it("a cash sale item without a quantity or price", () => {
    expect(receiptSaveIssue({ ...ok, lines: [cashSale(5_000, 0)] })).toMatch(/item 1 needs a quantity/);
    expect(receiptSaveIssue({ ...ok, lines: [{ ...cashSale(0), description: "Delivery" }] })).toMatch(/item 1 needs a price/);
  });

  it("paying more than an invoice owes", () => {
    expect(receiptSaveIssue({ ...ok, lines: [invoicePaymentLine(INV1, 50_000)], customerPaid: 50_000 })).toMatch(
      /INV-001 has ₦20,000\.00 owed.*Keep the extra ₦30,000\.00 as customer credit/,
    );
  });

  it("money received but not all applied, or over-applied", () => {
    expect(receiptSaveIssue({ ...ok, amountReceived: 25_000 })).toMatch(/₦5,000\.00 of the amount received isn't applied/);
    expect(receiptSaveIssue({ ...ok, amountReceived: 15_000 })).toMatch(/₦5,000\.00 more than the amount received/);
    // A draft can be saved part-done.
    expect(receiptSaveIssue({ ...ok, status: "Draft", amountReceived: 25_000 })).toBeNull();
  });

  it("no date, no account, or charges larger than the money", () => {
    expect(receiptSaveIssue({ ...ok, date: "" })).toMatch(/Enter the date/);
    expect(receiptSaveIssue({ ...ok, depositAccountCode: "" })).toMatch(/Choose the bank, till or account/);
    expect(receiptSaveIssue({ ...ok, bankCharges: 25_000 })).toMatch(/can't be more than the money received/);
  });

  it("untouched blank rows are dropped before saving", () => {
    const blank = { ...cashSale(0), description: "" };
    expect(withoutBlankLines([blank, cashSale(100), onAccountLine(0), invoicePaymentLine(INV1, 0)]).map((l) => l.id)).toEqual([
      "cs-100",
      "link-inv-1",
    ]);
  });
});

describe("money, balance and buttons", () => {
  it("what the customer paid, what reached the account and what came off their balance", () => {
    const lines = [invoicePaymentLine(INV1, 20_000), onAccountLine(5_000), cashSale(1_000)];
    const m = receiptMoney({ grandTotal: 26_000, whtAmount: 930.24 }, lines, 300);
    expect(m).toEqual({ customerPaid: 25_069.76, bankCharges: 300, intoAccount: 24_769.76, offCustomerBalance: 25_000, creditNgn: 5_000 });
  });

  it("describes the balance before and after", () => {
    expect(describeBalance(balanceAfterReceipt(20_000, 25_000))).toBe("In credit ₦5,000.00");
    expect(describeBalance(balanceAfterReceipt(20_000, 5_000))).toBe("Owes you ₦15,000.00");
    expect(describeBalance(0)).toBe("Nothing owed");
  });

  it("new: draft or post; draft: post or remove; posted: save or void; voided: nothing", () => {
    expect(receiptActions("create", "Posted")).toMatchObject({ canSaveDraft: true, canPost: true, canVoid: false, canRemove: false });
    expect(receiptActions("edit", "Draft")).toMatchObject({ canPost: true, canRemove: true, canVoid: false });
    expect(receiptActions("edit", "Posted")).toMatchObject({ canSaveChanges: true, canVoid: true, canRemove: false });
    expect(Object.values(receiptActions("edit", "Voided")).every((v) => v === false)).toBe(true);
  });
});

describe("WHT credit notes still to collect", () => {
  const rec = (id: string, wht: number, extra: Partial<TransactionRecord> = {}): TransactionRecord =>
    ({
      id,
      typeId: "receive-money",
      reference: id.toUpperCase(),
      counterparty: "Eko Atlantic Suites Ltd",
      date: "2026-12-10",
      status: "Posted",
      amountNgn: 20_000,
      vatAmountNgn: 0,
      whtRatePct: 5,
      whtAmountNgn: wht,
      paymentMethod: "",
      bankOrGlAccount: "",
      memo: "",
      lineItems: [],
      ...extra,
    }) as TransactionRecord;

  it("lists posted receipts with WHT and no credit note number, oldest first", () => {
    const due = whtCertificatesToCollect([
      rec("r2", 500, { date: "2026-12-12" }),
      rec("r1", 930.24),
      rec("r3", 400, { details: { whtCertificateNo: "WHT/2026/118" } }),
      rec("r4", 400, { status: "Voided" }),
      rec("r5", 0),
      rec("r6", 250, { counterparty: "Zaria Agro Distributors" }),
    ], "eko atlantic suites ltd");
    expect(due.map((d) => [d.reference, d.whtNgn])).toEqual([
      ["R1", 930.24],
      ["R2", 500],
    ]);
  });
});

describe("sharing on WhatsApp", () => {
  it("turns Nigerian numbers into the international form", () => {
    expect(whatsAppNumber("0803 000 0000")).toBe("2348030000000");
    expect(whatsAppNumber("+234 803 000 0000")).toBe("2348030000000");
    expect(whatsAppNumber("")).toBeNull();
    expect(whatsAppNumber("12345")).toBeNull();
  });

  it("writes a short receipt and a wa.me link", () => {
    const text = receiptShareText({
      companyName: "Lagos Trading",
      reference: "REC-2026-004",
      date: "2026-12-15",
      customer: "Eko Atlantic Suites Ltd",
      customerPaid: 19_069.76,
      invoices: ["INV-001"],
      whtNgn: 930.24,
      creditNgn: 0,
    });
    expect(text).toContain("receipt REC-2026-004");
    expect(text).toContain("₦19,069.76");
    expect(text).toContain("For invoice INV-001.");
    expect(text).toContain("please send the WHT credit note");
    expect(whatsAppReceiptUrl("08030000000", text)).toBe(`https://wa.me/2348030000000?text=${encodeURIComponent(text)}`);
    expect(whatsAppReceiptUrl(undefined, text)).toBeNull();
  });
});
