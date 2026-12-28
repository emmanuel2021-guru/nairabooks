/**
 * Bank deposit rules: where the money goes and where it was waiting, receipts waiting to be
 * banked, what stops a deposit saving, charges, the cash count, the double entry it posts, and
 * the one line it makes on the bank reconciliation.
 */
import { describe, expect, it } from "vitest";
import {
  UNDEPOSITED_FUNDS_OPTION,
  cashCountTotal,
  cashExpected,
  depositBankOptions,
  depositLineFromReceipt,
  depositMoney,
  depositSaveIssue,
  depositSourceOptions,
  manualDepositLine,
  moneyAwaitingDeposit,
  parseCashCount,
  receiptAmountIntoAccount,
  serializeCashCount,
  withoutBlankDepositLines,
} from "@/components/transactions/deposit-rules";
import { suggestDepositAccount } from "@/components/transactions/receipt-rules";
import { bookEntriesForAccount, withBookEntries } from "@/components/reconcile/book-entries";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import {
  UNDEPOSITED_FUNDS_CODE,
  buildPostingPlan,
  cashMovement,
  isPostingTransaction,
  type PostingChartAccount,
  type PostingTransactionInput,
} from "@/lib/posting-rules";

const CHART: PostingChartAccount[] = [
  { code: "1105", name: "Cash in Hand & Till Float", category: "ASSET" },
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1112", name: "GTBank Collections Account", category: "ASSET" },
  { code: "1125", name: "Moniepoint & Paystack Clearing", category: "ASSET" },
  { code: "1210", name: "Trade Accounts Receivable", category: "ASSET" },
  { code: "4010", name: "Sales Revenue", category: "REVENUE" },
  { code: "6160", name: "Bank Charges & Payment Fees", category: "EXPENSE" },
];

function receipt(id: string, extra: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id,
    typeId: "receive-money",
    reference: `REC-2026-${id}`,
    counterparty: "Walk-in customer",
    date: "2026-12-10",
    status: "Posted",
    amountNgn: 50_000,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "Cash",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [],
    details: { depositAccountCode: "1105" },
    ...extra,
  };
}

const line = (amount: number, extra: Partial<TransactionLineItem> = {}): TransactionLineItem => ({
  id: `l-${amount}-${Math.random()}`,
  description: "Cash drawer",
  accountCode: "1105 Cash in Hand & Till Float",
  quantity: 1,
  unitPriceNgn: amount,
  vatApplicable: false,
  selected: true,
  ...extra,
});

function deposit(extra: Partial<PostingTransactionInput> = {}): PostingTransactionInput {
  return {
    id: "dep-1",
    typeId: "select-for-deposit",
    reference: "DEP-2026-001",
    counterparty: "Zenith Bank Operating Account",
    date: "2026-12-12",
    status: "Posted",
    details: { depositAccountCode: "1110" },
    lineItems: [line(50_000), line(30_000, { accountCode: "1125 Moniepoint & Paystack Clearing", description: "POS batch" })],
    ...extra,
  };
}

const sum = (lines: readonly { accountCode: string; debitKobo: number; creditKobo: number }[], code: string, side: "debitKobo" | "creditKobo") =>
  lines.filter((l) => l.accountCode === code).reduce((s, l) => s + l[side], 0) / 100;

describe("accounts", () => {
  it("offers the chart's bank accounts to deposit into, and the standard one when there is none", () => {
    expect(depositBankOptions(CHART).map((o) => o.code)).toEqual(["1110", "1112"]);
    const none = depositBankOptions(CHART.filter((a) => !/bank/i.test(a.name)));
    expect(none).toHaveLength(1);
    expect(none[0]).toMatchObject({ code: "1110", virtual: true });
  });

  it("offers tills, POS clearing and Undeposited Funds as where the money was waiting", () => {
    const sources = depositSourceOptions(CHART);
    expect(sources.map((o) => o.code)).toEqual(["1105", "1125", UNDEPOSITED_FUNDS_CODE]);
    expect(sources.at(-1)).toMatchObject({ virtual: true });
    // A chart with its own Undeposited Funds account uses that one.
    const own = depositSourceOptions([...CHART, { code: "1150", name: "Undeposited Funds", category: "ASSET" }]);
    expect(own.filter((o) => /undeposited/i.test(o.name)).map((o) => o.code)).toEqual(["1150"]);
  });

  it("never starts a receipt on Undeposited Funds by itself: it is picked by hand", () => {
    const options = [...depositSourceOptions([]), ...depositBankOptions([])];
    expect(suggestDepositAccount("POS terminal", [UNDEPOSITED_FUNDS_OPTION])).toBeUndefined();
    expect(suggestDepositAccount("POS terminal", options)).toBeUndefined();
  });
});

describe("receipts waiting to be banked", () => {
  it("lists posted receipts into a till, clearing account or Undeposited Funds, oldest first", () => {
    const txs = [
      receipt("003", { date: "2026-12-11", details: { depositAccountCode: UNDEPOSITED_FUNDS_CODE } }),
      receipt("001"),
      receipt("002", { details: { depositAccountCode: "1110" } }), // straight into the bank
      receipt("004", { status: "Draft" }),
      receipt("005", { status: "Voided" }),
      receipt("006", { date: "2026-12-20" }), // after the deposit date
      receipt("007", { details: { depositAccountCode: "1125", bankChargesNgn: "750" }, whtAmountNgn: 2_500 }),
    ];
    const items = moneyAwaitingDeposit(txs, depositSourceOptions(CHART), { asOf: "2026-12-12" });
    expect(items.map((i) => i.reference)).toEqual(["REC-2026-001", "REC-2026-007", "REC-2026-003"]);
    // What reached the clearing account: 50,000 less 2,500 WHT less 750 charges.
    expect(items[1]!.amountNgn).toBe(46_750);
    expect(items[2]!.accountLabel).toBe(`${UNDEPOSITED_FUNDS_CODE} Undeposited Funds`);
  });

  it("leaves out receipts on another deposit (drafts too), but not on a voided one or this one", () => {
    const r1 = receipt("001");
    const r2 = receipt("002");
    const r3 = receipt("003");
    const on = (id: string, status: TransactionRecord["status"], txId: string) =>
      ({ ...receipt(id), typeId: "select-for-deposit", status, lineItems: [line(1, { linkedTxId: txId })] }) as TransactionRecord;
    const txs = [r1, r2, r3, on("d1", "Posted", "001"), on("d2", "Draft", "002"), on("d3", "Voided", "003")];
    expect(moneyAwaitingDeposit(txs, depositSourceOptions(CHART)).map((i) => i.txId)).toEqual(["003"]);
    expect(moneyAwaitingDeposit(txs, depositSourceOptions(CHART), { depositId: "d1" }).map((i) => i.txId)).toEqual(["001", "003"]);
  });

  it("turns a waiting receipt into a line carrying its amount, account and link", () => {
    const [item] = moneyAwaitingDeposit([receipt("001")], depositSourceOptions(CHART));
    expect(depositLineFromReceipt(item!, "x")).toMatchObject({
      description: "REC-2026-001 · Walk-in customer · Cash",
      accountCode: "1105 Cash in Hand & Till Float",
      unitPriceNgn: 50_000,
      linkedTxId: "001",
      selected: true,
    });
    expect(receiptAmountIntoAccount({ amountNgn: 1_000, whtAmountNgn: 0, details: { bankChargesNgn: "5000" } })).toBe(0);
  });
});

describe("what stops a deposit being saved", () => {
  const base = { status: "Posted", bankCode: "1110", chargesNgn: 0 };
  it("needs a bank account and something being banked", () => {
    expect(depositSaveIssue({ ...base, bankCode: "", lines: [line(5)] })).toMatch(/Pick the bank account/);
    expect(depositSaveIssue({ ...base, lines: [] })).toMatch(/Nothing is being banked/);
    expect(depositSaveIssue({ ...base, lines: [line(5_000, { selected: false })] })).toMatch(/Nothing is being banked/);
    // A draft can be saved before the items are added, but still needs the bank.
    expect(depositSaveIssue({ ...base, status: "Draft", lines: [] })).toBeNull();
    expect(depositSaveIssue({ ...base, status: "Draft", bankCode: "", lines: [] })).toMatch(/bank account/);
  });

  it("needs a description and a source, refuses the bank itself, duplicates and charges above the total", () => {
    expect(depositSaveIssue({ ...base, lines: [line(5, { description: " " })] })).toMatch(/Line 1 needs a description/);
    expect(depositSaveIssue({ ...base, lines: [line(5, { accountCode: "" })] })).toMatch(/Line 1 needs the account/);
    expect(depositSaveIssue({ ...base, lines: [line(5), line(5, { accountCode: "1110 Zenith" })] })).toMatch(/Line 2 is already in the bank/);
    const dup = line(5, { linkedTxId: "r1", description: "REC-2026-001 · A" });
    expect(depositSaveIssue({ ...base, lines: [dup, { ...dup, id: "b" }] })).toMatch(/REC-2026-001 is on this deposit twice/);
    expect(depositSaveIssue({ ...base, chargesNgn: 10, lines: [line(5)] })).toMatch(/charges \(₦10\.00\) are more than the deposit \(₦5\.00\)/);
    expect(depositSaveIssue({ ...base, lines: [line(5, { accountCode: "1040 Undeposited Funds" })] })).toBeNull();
    expect(depositSaveIssue({ ...base, status: "Voided", bankCode: "", lines: [] })).toBeNull();
  });

  it("adds up ticked items, less charges, to the kobo", () => {
    expect(depositMoney([line(1_000.555), line(500, { selected: false }), line(250.1)], 100.005)).toEqual({
      itemsNgn: 1_250.66,
      chargesNgn: 100.01,
      intoBankNgn: 1_150.65,
    });
    expect(depositMoney([line(100)], 500).intoBankNgn).toBe(0);
    expect(withoutBlankDepositLines([manualDepositLine("a"), line(5)])).toHaveLength(1);
  });
});

describe("cash count", () => {
  it("totals notes, saves only what was counted and ignores junk", () => {
    const count = { 1000: 12, 500: 3, 5: 4 } as const;
    expect(cashCountTotal(count)).toBe(13_520);
    const saved = serializeCashCount(count);
    expect(parseCashCount(saved)).toEqual(count);
    expect(serializeCashCount({ 1000: 0 })).toBe("");
    expect(parseCashCount("not json")).toEqual({});
    expect(parseCashCount('{"1000":-2,"200":1.5,"7":3,"100":"2"}')).toEqual({ 100: 2 });
  });

  it("compares the count with the items from a till, or the whole slip when there are none", () => {
    const sources = depositSourceOptions(CHART);
    const pos = line(30_000, { accountCode: "1125 Moniepoint & Paystack Clearing" });
    expect(cashExpected([line(20_000), pos], sources)).toBe(20_000);
    expect(cashExpected([pos], sources)).toBe(30_000);
  });
});

describe("posting a deposit", () => {
  it("debits the bank and credits where each item was waiting: debits equal credits", () => {
    const p = buildPostingPlan(deposit(), { chart: CHART });
    if (p.kind !== "post") throw new Error(JSON.stringify(p));
    expect(sum(p.lines, "1110", "debitKobo")).toBe(80_000);
    expect(sum(p.lines, "1105", "creditKobo")).toBe(50_000);
    expect(sum(p.lines, "1125", "creditKobo")).toBe(30_000);
    expect(p.lines.reduce((s, l) => s + l.debitKobo - l.creditKobo, 0)).toBe(0);
    expect(p.newAccounts).toEqual([]);
  });

  it("books POS / bank charges to Bank Charges, so the bank gets the net amount", () => {
    const p = buildPostingPlan(deposit({ details: { depositAccountCode: "1110", bankChargesNgn: "450.25" } }), { chart: CHART });
    if (p.kind !== "post") throw new Error(JSON.stringify(p));
    expect(sum(p.lines, "1110", "debitKobo")).toBe(79_549.75);
    expect(sum(p.lines, "6160", "debitKobo")).toBe(450.25);
    expect(p.lines.reduce((s, l) => s + l.debitKobo - l.creditKobo, 0)).toBe(0);
  });

  it("adds Undeposited Funds the first time it is used, also for older '1040' lines", () => {
    const p = buildPostingPlan(
      deposit({ lineItems: [line(10_000, { accountCode: "1040 Undeposited Funds" }), line(5_000, { accountCode: `${UNDEPOSITED_FUNDS_CODE} Undeposited Funds` })] }),
      { chart: CHART },
    );
    if (p.kind !== "post") throw new Error(JSON.stringify(p));
    expect(p.newAccounts).toEqual([expect.objectContaining({ code: UNDEPOSITED_FUNDS_CODE, name: "Undeposited Funds", category: "ASSET" })]);
    expect(sum(p.lines, UNDEPOSITED_FUNDS_CODE, "creditKobo")).toBe(15_000);
  });

  it("only counts ticked items, refuses money already in the bank, and drafts / voids don't post", () => {
    const p = buildPostingPlan(deposit({ lineItems: [line(10_000), line(99_999, { selected: false })] }), { chart: CHART });
    if (p.kind !== "post") throw new Error(JSON.stringify(p));
    expect(sum(p.lines, "1110", "debitKobo")).toBe(10_000);
    const same = buildPostingPlan(deposit({ lineItems: [line(10_000, { accountCode: "1110 Zenith" })] }), { chart: CHART });
    expect(same).toMatchObject({ kind: "error", message: expect.stringMatching(/Line 1 is already in 1110/) });
    expect(buildPostingPlan(deposit({ status: "Draft" }), { chart: CHART }).kind).toBe("skip");
    expect(buildPostingPlan(deposit({ status: "Voided" }), { chart: CHART }).kind).toBe("skip");
    expect(buildPostingPlan(deposit({ lineItems: [] }), { chart: CHART }).kind).toBe("error");
  });

  it("keeps deposits saved before deposits posted (no bank account recorded) out of the books", () => {
    const legacy = deposit({ details: {}, status: "Cleared" as never });
    expect(isPostingTransaction(legacy)).toBe(false);
    expect(buildPostingPlan(legacy, { chart: CHART }).kind).toBe("skip");
    expect(isPostingTransaction(deposit())).toBe(true);
  });

  it("isn't money in or out: it moves money the receipts already counted", () => {
    expect(cashMovement({ ...deposit(), amountNgn: 80_000 })).toEqual({ inNgn: 0, outNgn: 0 });
  });
});

describe("bank reconciliation: the books' side", () => {
  const movements = [
    { txId: "dep-1", code: "1110", date: "2026-12-12", debit: 79_549.75, credit: 0 },
    { txId: "dep-1", code: "1105", date: "2026-12-12", debit: 0, credit: 50_000 },
    { txId: "pay-1", code: "1110", date: "2026-12-13", debit: 0, credit: 12_000 },
    { txId: "dep-1", code: "6160", date: "2026-12-12", debit: 450.25, credit: 0 },
  ];
  const txs = [
    { id: "dep-1", reference: "DEP-2026-001", counterparty: "Zenith Bank Operating Account", memo: "Weekend takings" },
    { id: "pay-1", reference: "PAY-2026-001", counterparty: "MainOne" },
  ];

  it("makes one entry per transaction for the bank account being reconciled", () => {
    const entries = bookEntriesForAccount("1110", movements, txs, (id) => (id === "dep-1" ? "Bank Deposit" : "Payment"));
    expect(entries).toEqual([
      expect.objectContaining({ id: "BOOK-dep-1", voucherRef: "DEP-2026-001", debitNgn: "79549.75", creditNgn: null, memo: "Bank Deposit · Weekend takings", date: "2026-12-12" }),
      expect.objectContaining({ id: "BOOK-pay-1", debitNgn: null, creditNgn: "12000.00" }),
    ]);
  });

  it("replaces earlier book entries without touching entries posted from the statement", () => {
    const statementPosted = { id: "LEDGER-9", date: "2026-12-01", voucherRef: "JV-9", memo: "", payeeOrCustomer: "", debitNgn: "5.00", creditNgn: null, glAccountCode: "1110" };
    const first = withBookEntries([statementPosted], bookEntriesForAccount("1110", movements, txs));
    const again = withBookEntries(first, bookEntriesForAccount("1112", movements, txs));
    expect(first.map((e) => e.id)).toEqual(["LEDGER-9", "BOOK-dep-1", "BOOK-pay-1"]);
    expect(again.map((e) => e.id)).toEqual(["LEDGER-9"]);
  });
});
