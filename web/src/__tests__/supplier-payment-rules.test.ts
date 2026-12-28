/**
 * Supplier payments: the pure rules (what leaves the bank, balances, advances, overpayments,
 * duplicates, WHT schedule, approval, what stops a save) and what a payment posts to the books
 * (the bank it was paid from, bank charges, advances paid and used, waiting for approval).
 */
import { describe, expect, it } from "vitest";
import {
  ADVANCE_DESCRIPTION,
  addToAdvance,
  advanceHeld,
  advanceLine,
  advanceVoidBlocker,
  describeSupplierBalance,
  moveOldBalanceExtraToAdvance,
  moveOverpaymentToAdvance,
  oldBalanceExtra,
  overpaidBills,
  paymentMethodKind,
  paymentMoney,
  paymentSaveIssue,
  payFromOptions,
  possibleDuplicates,
  remittanceShareText,
  suggestPayFrom,
  supplierBalanceAfter,
  supplierPaymentActions,
  whtAlreadyDeducted,
  whtRemitDueDate,
  whtScheduleCsv,
  whtScheduleRows,
  whtScheduleTotal,
  withoutBlankPaymentLines,
  awaitingApprovalDetails,
  type PaymentCheckInput,
} from "@/components/transactions/supplier-payment-rules";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import type { OpenDocument } from "@/components/reports/ledger-report-rows";
import {
  buildPostingPlan,
  cashMovement,
  isPostingTransaction,
  type PostingChartAccount,
  type PostingTransactionInput,
} from "@/lib/posting-rules";

const CHART: PostingChartAccount[] = [
  { code: "1105", name: "Cash in Hand & Till Float", category: "ASSET" },
  { code: "1108", name: "Undeposited Funds", category: "ASSET" },
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1120", name: "Access Bank Current Account", category: "ASSET" },
  { code: "2010", name: "Trade Payables", category: "LIABILITY" },
  { code: "2150", name: "WHT Payable", category: "LIABILITY" },
  { code: "6100", name: "Office Running Expenses", category: "EXPENSE" },
];

function line(extra: Partial<TransactionLineItem>): TransactionLineItem {
  return { id: `l-${Math.random()}`, description: "", accountCode: "", quantity: 1, unitPriceNgn: 0, vatApplicable: false, selected: true, ...extra };
}
const bill = (id: string, amount: number, extra: Partial<TransactionLineItem> = {}) =>
  line({ description: `BILL-${id}`, linkedTxId: id, entryKind: "invoice-link", unitPriceNgn: amount, accountCode: "2010 Trade Payables", ...extra });
const item = (amount: number, extra: Partial<TransactionLineItem> = {}) =>
  line({ description: "Diesel", entryKind: "manual-item", unitPriceNgn: amount, accountCode: "6100 Office Running Expenses", ...extra });

function payment(id: string, lines: TransactionLineItem[], extra: Partial<TransactionRecord> = {}): TransactionRecord {
  const amount = lines.reduce((s, l) => s + l.quantity * l.unitPriceNgn, 0);
  return {
    id,
    typeId: "payments",
    reference: `PAY-2026-${id}`,
    counterparty: "Eko Supplies Ltd",
    date: "2026-12-10",
    status: "Posted",
    amountNgn: amount,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "Bank transfer (NIP)",
    bankOrGlAccount: "",
    memo: "",
    lineItems: lines,
    details: {},
    ...extra,
  };
}

const openBill = (txId: string, outstanding: number): OpenDocument => ({
  txId,
  reference: `BILL-${txId}`,
  date: "2026-11-01",
  dueDate: "2026-11-30",
  totalNgn: outstanding,
  outstandingNgn: outstanding,
  vatNgn: 0,
  whtNgn: 0,
});

const totals = (grandTotal: number, whtAmount = 0, vatAmount = 0) => ({ grandTotal, whtAmount, vatAmount });

describe("what a supplier payment adds up to", () => {
  it("splits bills, older amounts, advances and items; takes off WHT, an advance used, and adds bank charges", () => {
    const lines = [bill("b1", 100_000), line({ unitPriceNgn: 20_000, entryKind: "invoice-link" }), advanceLine(5_000, "a"), item(10_000)];
    const m = paymentMoney(totals(135_750, 6_000, 750), lines, 30_000, 52.5);
    expect(m).toMatchObject({ billsNgn: 100_000, oldBalanceNgn: 20_000, advanceNgn: 5_000, itemsNgn: 10_000, vatNgn: 750, whtNgn: 6_000 });
    expect(m.advanceUsedNgn).toBe(30_000);
    expect(m.toSupplierNgn).toBe(99_750); // 135,750 − 6,000 − 30,000
    expect(m.fromBankNgn).toBe(99_802.5);
    expect(m.offSupplierBalanceNgn).toBe(120_000);
  });

  it("never uses more advance than is owed, and ignores negative charges", () => {
    const m = paymentMoney(totals(10_000), [item(10_000)], 50_000, -10);
    expect(m.advanceUsedNgn).toBe(10_000);
    expect(m.toSupplierNgn).toBe(0);
    expect(m.fromBankNgn).toBe(0);
  });

  it("describes the balance before and after in plain words", () => {
    expect(describeSupplierBalance(1_500)).toBe("You owe ₦1,500.00");
    expect(describeSupplierBalance(-20)).toBe("Overpaid by ₦20.00");
    expect(describeSupplierBalance(0)).toBe("Nothing owed");
    expect(supplierBalanceAfter(150_000, { offSupplierBalanceNgn: 100_000 })).toBe(50_000);
  });
});

describe("the account it was paid from", () => {
  it("offers bank and cash accounts only (never Undeposited Funds) and suggests one from how it was paid", () => {
    const options = payFromOptions(CHART);
    expect(options.map((o) => o.code)).toEqual(["1105", "1110", "1120"]);
    expect(paymentMethodKind("Cash")).toBe("cash");
    expect(paymentMethodKind("Bank transfer (NIP)")).toBe("bank");
    expect(suggestPayFrom("Cash", options)).toBe("1105");
    expect(suggestPayFrom("Bank transfer (NIP)", options)).toBe("1110");
    // A choice already made is kept when it fits.
    expect(suggestPayFrom("Cheque", options, "1120")).toBe("1120");
  });
});

describe("advances", () => {
  const advance = payment("001", [advanceLine(50_000, "a1")]);
  const user = payment("002", [bill("b1", 80_000)], { details: { advanceAppliedNgn: "30000" } });

  it("holds what was paid ahead and not used yet (posted payments for that supplier only)", () => {
    const voided = payment("003", [advanceLine(9_000, "a3")], { status: "Voided" });
    const other = payment("004", [advanceLine(7_000, "a4")], { counterparty: "Someone Else" });
    expect(advanceHeld([advance, user, voided, other], { name: "Eko Supplies Ltd" })).toBe(20_000);
    expect(advanceHeld([advance, user], { name: "eko supplies ltd" }, "002")).toBe(50_000);
  });

  it("won't void an advance a later payment has used", () => {
    expect(advanceVoidBlocker(advance, [advance, user])).toMatch(/used by PAY-2026-002\. Void that payment first/);
    expect(advanceVoidBlocker(advance, [advance])).toBeNull();
    expect(advanceVoidBlocker(user, [advance, user])).toBeNull();
  });

  it("turns an overpaid bill or an older amount paid beyond what is owed into an advance", () => {
    const lines = [bill("b1", 120_000)];
    const over = overpaidBills(lines, [openBill("b1", 100_000)]);
    expect(over).toHaveLength(1);
    expect(over[0]!.extra).toBe(20_000);
    const fixed = moveOverpaymentToAdvance(lines, over[0]!);
    expect(fixed[0]!.unitPriceNgn).toBe(100_000);
    expect(fixed.find((l) => l.entryKind === "supplier-advance")).toMatchObject({ unitPriceNgn: 20_000, description: ADVANCE_DESCRIPTION });
    // A second fix adds to the same advance row.
    expect(addToAdvance(fixed, 5_000).filter((l) => l.entryKind === "supplier-advance")[0]!.unitPriceNgn).toBe(25_000);

    const older = [line({ unitPriceNgn: 15_000, entryKind: "invoice-link" })];
    expect(oldBalanceExtra(older, 10_000)).toBe(5_000);
    const moved = moveOldBalanceExtraToAdvance(older, 5_000);
    expect(moved[0]!.unitPriceNgn).toBe(10_000);
    expect(moved.find((l) => l.entryKind === "supplier-advance")!.unitPriceNgn).toBe(5_000);
  });
});

describe("warnings", () => {
  it("flags another payment for the same bill, or the same amount within a week", () => {
    const earlier = payment("001", [bill("b1", 50_000)], { date: "2026-12-01" });
    const sameAmount = payment("002", [item(70_000)], { date: "2026-12-08" });
    const longAgo = payment("003", [item(70_000)], { date: "2026-10-01" });
    const voided = payment("004", [bill("b1", 50_000)], { status: "Voided" });
    const dupes = possibleDuplicates(
      { id: "new", counterparty: "Eko Supplies Ltd", date: "2026-12-10", lineItems: [bill("b1", 20_000), item(50_000)], amountNgn: 70_000 },
      [earlier, sameAmount, longAgo, voided],
    );
    expect(dupes.map((d) => d.reference)).toEqual(["PAY-2026-002", "PAY-2026-001"]);
    expect(dupes[1]!.sameBills).toEqual(["BILL-b1"]);
  });

  it("names the ticked bills that already had WHT deducted", () => {
    expect(whtAlreadyDeducted([bill("b1", 1, { whtBaseRatio: 0 }), bill("b2", 1)], 5)).toEqual(["BILL-b1"]);
    expect(whtAlreadyDeducted([bill("b1", 1, { whtBaseRatio: 0 })], 0)).toEqual([]);
  });
});

describe("the WHT schedule", () => {
  it("is due by the 21st of the next month", () => {
    expect(whtRemitDueDate("2026-12-10")).toBe("2027-01-21");
    expect(whtRemitDueDate("2026-03-31")).toBe("2026-04-21");
  });

  it("lists the month's posted supplier documents that withheld WHT, with the amount taxed and a CSV", () => {
    const withWht = payment("001", [item(100_000)], { whtRatePct: 5, whtAmountNgn: 5_000 });
    const draft = payment("002", [item(100_000)], { whtRatePct: 5, whtAmountNgn: 5_000, status: "Draft" });
    const lastMonth = payment("003", [item(100_000)], { whtRatePct: 5, whtAmountNgn: 5_000, date: "2026-11-30" });
    const rows = whtScheduleRows([withWht, draft, lastMonth], "2026-12", () => "12345678-0001");
    expect(rows).toEqual([
      expect.objectContaining({ reference: "PAY-2026-001", supplierTin: "12345678-0001", ratePct: 5, baseNgn: 100_000, whtNgn: 5_000 }),
    ]);
    expect(whtScheduleTotal(rows)).toBe(5_000);
    const csv = whtScheduleCsv(rows);
    expect(csv.split(/\r?\n/)[0]).toBe("Date,Reference,Document,Supplier,Supplier TIN,WHT rate %,Amount taxed (NGN),WHT (NGN)");
    expect(csv).toContain("100000.00");
  });
});

describe("remittance advice", () => {
  it("says what was paid, for which bills, and any advance", () => {
    const text = remittanceShareText({
      companyName: "Acme Ltd",
      reference: "PAY-2026-001",
      date: "2026-12-10",
      supplier: "Eko Supplies Ltd",
      toSupplierNgn: 95_000,
      bills: ["BILL-b1"],
      advanceNgn: 0,
      whtNgn: 5_000,
      bankReference: "NIP-123",
    } as Parameters<typeof remittanceShareText>[0]);
    expect(text).toMatch(/Acme Ltd: payment PAY-2026-001/);
    expect(text).toMatch(/₦95,000\.00/);
    expect(text).toMatch(/BILL-b1/);
  });
});

describe("buttons and approval", () => {
  it("locks a posted payment (Void only) and offers Approve on one waiting for approval", () => {
    expect(supplierPaymentActions("edit", { typeId: "payments", status: "Posted" })).toMatchObject({ locked: true, canVoid: true, canPost: false });
    const waiting = { typeId: "payments", status: "Pending", details: awaitingApprovalDetails({ approvedBy: "x" }) };
    expect(waiting.details.approvedBy).toBeUndefined();
    expect(supplierPaymentActions("edit", waiting)).toMatchObject({ awaitingApproval: true, canPost: true, canVoid: false, locked: false });
    // Waiting for approval posts nothing.
    expect(isPostingTransaction(waiting)).toBe(false);
  });
});

describe("what stops a save", () => {
  const base = (extra: Partial<PaymentCheckInput> = {}): PaymentCheckInput => {
    const lines = extra.lines ?? [bill("b1", 50_000)];
    return {
      status: "Posted",
      date: "2026-12-10",
      counterparty: "Eko Supplies Ltd",
      isRegisteredSupplier: true,
      lines,
      money: paymentMoney(totals(50_000), lines, 0, 0),
      owedNgn: 50_000,
      openBills: [openBill("b1", 50_000)],
      owedOutsideBills: 0,
      advanceAvailable: 0,
      advanceUsed: 0,
      bankCharges: 0,
      amountToPay: null,
      payFromRequired: true,
      payFromCode: "1110",
      ...extra,
    };
  };

  it("accepts a good payment", () => expect(paymentSaveIssue(base())).toBeNull());

  it("refuses, in plain words, each way a payment can be wrong", () => {
    expect(paymentSaveIssue(base({ counterparty: " " }))).toBe("Pick the supplier you paid.");
    expect(paymentSaveIssue(base({ lines: [item(0, { description: "Diesel" })], owedNgn: 0 }))).toMatch(/Item 1 needs a price/);
    expect(paymentSaveIssue(base({ isRegisteredSupplier: false }))).toMatch(/isn't a supplier in Admin/);
    // A cash purchase from someone not in Admin is fine.
    expect(paymentSaveIssue(base({ isRegisteredSupplier: false, lines: [item(5_000)], owedNgn: 5_000 }))).toBeNull();
    expect(paymentSaveIssue(base({ lines: [], owedNgn: 0 }))).toMatch(/Nothing is being paid yet/);
    expect(paymentSaveIssue(base({ lines: [bill("b1", 60_000)], owedNgn: 60_000 }))).toMatch(/Record the extra ₦10,000\.00 as an advance/);
    expect(paymentSaveIssue(base({ lines: [line({ unitPriceNgn: 9_000, entryKind: "invoice-link" })], owedOutsideBills: 4_000 }))).toMatch(
      /₦5,000\.00 more than that/,
    );
    expect(paymentSaveIssue(base({ advanceUsed: 10_000, advanceAvailable: 5_000 }))).toMatch(/Only ₦5,000\.00 of advances/);
    expect(paymentSaveIssue(base({ lines: [bill("b1", 50_000), advanceLine(1_000, "a")], advanceUsed: 100, advanceAvailable: 500 }))).toMatch(
      /can't both pay a new advance and use an old one/,
    );
    expect(paymentSaveIssue(base({ amountToPay: 60_000 }))).toMatch(/₦10,000\.00 of the amount to pay isn't applied yet/);
    expect(paymentSaveIssue(base({ payFromCode: "" }))).toBe("Choose the bank or cash account the money was paid from.");
  });

  it("lets a draft be saved before anything is paid", () => {
    expect(paymentSaveIssue(base({ status: "Draft", lines: [], owedNgn: 0 }))).toBeNull();
  });

  it("drops untouched rows on save", () => {
    const kept = withoutBlankPaymentLines([item(0, { description: "" }), line({ entryKind: "invoice-link" }), advanceLine(0, "a"), bill("b1", 1), item(5)]);
    expect(kept).toHaveLength(2);
  });
});

describe("what a supplier payment posts", () => {
  const plan = (tx: TransactionRecord) => {
    const p = buildPostingPlan(tx as unknown as PostingTransactionInput, { chart: CHART, history: [] });
    if (p.kind !== "post") throw new Error(JSON.stringify(p));
    const sum = (code: string, side: "debitKobo" | "creditKobo") =>
      p.lines.filter((l) => l.accountCode === code).reduce((s, l) => s + l[side], 0) / 100;
    expect(p.lines.reduce((s, l) => s + l.debitKobo - l.creditKobo, 0)).toBe(0);
    return { p, sum };
  };

  it("credits the account it was paid from, and posts bank charges to their own expense", () => {
    const { p, sum } = plan(payment("001", [item(10_000)], { details: { payFromAccountCode: "1120", bankChargesNgn: "52.50" } }));
    expect(sum("1120", "creditKobo")).toBe(10_052.5);
    expect(sum("1110", "creditKobo")).toBe(0);
    expect(sum("6100", "debitKobo")).toBe(10_000);
    const chargesLine = p.lines.find((l) => l.debitKobo === 5_250)!;
    expect(p.newAccounts.find((a) => a.code === chargesLine.accountCode)?.name ?? chargesLine.accountCode).toMatch(/charge|6160/i);
  });

  it("falls back to the main bank for a payment saved before the account could be chosen", () => {
    const { sum } = plan(payment("001", [item(10_000)], { details: { payingBank: "Access" } }));
    expect(sum("1110", "creditKobo")).toBe(10_000);
  });

  it("doesn't create accounts it doesn't need", () => {
    const { p } = plan(payment("001", [item(10_000)], { details: { payFromAccountCode: "1110" } }));
    expect(p.newAccounts.map((a) => a.code)).not.toContain("1420");
  });

  it("holds an advance as an asset (Advances to Suppliers), with no WHT", () => {
    const { p, sum } = plan(payment("001", [advanceLine(50_000, "a")], { whtRatePct: 5, details: { payFromAccountCode: "1110" } }));
    expect(p.newAccounts).toEqual(expect.arrayContaining([expect.objectContaining({ code: "1420", name: "Advances to Suppliers" })]));
    expect(sum("1420", "debitKobo")).toBe(50_000);
    expect(sum("1110", "creditKobo")).toBe(50_000);
    expect(sum("2010", "debitKobo")).toBe(0);
  });

  it("uses an advance against a bill: the bank pays only the rest", () => {
    const { sum } = plan(payment("002", [bill("b1", 80_000)], { details: { payFromAccountCode: "1110", advanceAppliedNgn: "30000" } }));
    expect(sum("2010", "debitKobo")).toBe(80_000);
    expect(sum("1420", "creditKobo")).toBe(30_000);
    expect(sum("1110", "creditKobo")).toBe(50_000);
  });

  it("posts nothing while waiting for approval, and counts only what left the bank as money out", () => {
    const waiting = payment("001", [item(10_000)], { status: "Pending", details: { approvalStage: "awaiting-approval" } });
    expect(buildPostingPlan(waiting as unknown as PostingTransactionInput, { chart: CHART, history: [] }).kind).toBe("skip");
    expect(cashMovement(waiting)).toEqual({ inNgn: 0, outNgn: 0 });
    const posted = payment("002", [bill("b1", 80_000)], { details: { advanceAppliedNgn: "30000", bankChargesNgn: "50" } });
    expect(cashMovement(posted).outNgn).toBe(50_050);
  });
});
