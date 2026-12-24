/** Rules behind the General Journal page, its approval on the server, and per-line jobs. */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  JOURNAL_TEMPLATES,
  accountBalances,
  addJournalLines,
  balanceText,
  blankJournalLine,
  fillDifference,
  journalAccountOptions,
  journalActions,
  journalCopy,
  journalSaveIssues,
  journalTotals,
  journalWarnings,
  matchJournalAccounts,
  newJournalLines,
  parsePastedJournal,
  recurringFromJournal,
  reversalDateIssue,
  reversalOf,
  savedJournalLines,
  templateLines,
  withAmount,
} from "@/components/transactions/journal-rules";
import { readMemorizedLines } from "@/components/admin/memorized-rules";
import { jobActuals, jobTransactionCount, transactionJobIssue } from "@/components/admin/job-rules";
import { isProtectedFromJournals, journalMoneyOut, journalPostingProblem, type JournalAccount } from "@/lib/journal-posting";
import { fetchChartOfAccounts } from "@/lib/bff-client";
import { approveJournalViaBff } from "@/lib/journal-bff";
import { isPostingTransaction } from "@/lib/posting-rules";
import { resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import { getNextTransactionReference } from "@/lib/numbering-service";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import type { AuthorizedActorContext } from "@/lib/auth-bff";

const CHART: JournalAccount[] = [
  { code: "1010", name: "Zenith Bank Current", category: "ASSET" },
  { code: "1210", name: "Trade Accounts Receivable", category: "ASSET" },
  { code: "1290", name: "Allowance for Doubtful Receivables", category: "ASSET" },
  { code: "1310", name: "Merchandise Inventory", category: "ASSET" },
  { code: "1410", name: "Prepaid Rent", category: "ASSET" },
  { code: "1590", name: "Accumulated Depreciation: Vehicles", category: "ASSET" },
  { code: "2110", name: "Trade Accounts Payable", category: "LIABILITY" },
  { code: "2300", name: "Accrued Expenses", category: "LIABILITY" },
  { code: "3010", name: "Owner's Capital", category: "EQUITY" },
  { code: "6120", name: "Shop Rent", category: "EXPENSE" },
  { code: "6130", name: "Power & Diesel", category: "EXPENSE" },
  { code: "6400", name: "Depreciation Expense", category: "EXPENSE" },
];
const options = journalAccountOptions(CHART, [], new Set(CHART.map((a) => a.code)));
const line = (accountCode: string, debitNgn = 0, creditNgn = 0, more = {}) => blankJournalLine({ accountCode, debitNgn, creditNgn, ...more });
const good = () => [line("6130 Power & Diesel", 100.1), line("1010 Zenith Bank Current", 0, 100.1)];
const check = (more = {}) => journalSaveIssues({ status: "Posted", title: "Diesel", date: "2026-12-24", reverseOn: "", lines: good(), options, ...more });
const journal = (more: Partial<TransactionRecord> = {}) =>
  ({
    id: "j1", typeId: "general-journal", reference: "JV-2026-001", counterparty: "Diesel", date: "2026-12-24", status: "Posted",
    amountNgn: 100.1, vatAmountNgn: 0, whtRatePct: 0, whtAmountNgn: 0, paymentMethod: "", bankOrGlAccount: "", memo: "", lineItems: good(), details: {}, ...more,
  }) as TransactionRecord;

describe("lines and totals", () => {
  it("adds kobo exactly and keeps one side per line", () => {
    expect(journalTotals([line("a", 0.1), line("a", 0.2), line("b", 0, 0.3)])).toMatchObject({ balanced: true, differenceNgn: 0 });
    expect(journalTotals(newJournalLines()).balanced).toBe(false);
    expect(withAmount(line("a", 500), "credit", 20.005)).toMatchObject({ debitNgn: 0, creditNgn: 20.01 });
    expect(withAmount(line("a", 500), "credit", 0)).toMatchObject({ debitNgn: 500 });
  });
  it("fills the difference on the waiting line, whichever side it is, or adds one", () => {
    expect(fillDifference([line("6130", 700), line("", 0), line("1010")])[2]).toMatchObject({ creditNgn: 700, debitNgn: 0 });
    expect(fillDifference([line("1010", 0, 90)])).toMatchObject([{ creditNgn: 90 }, { debitNgn: 90, accountCode: "" }]);
    const even = good();
    expect(fillDifference(even)).toBe(even);
  });
  it("leaves empty lines out when saved, keeping two to fill in", () => {
    expect(savedJournalLines([...good(), blankJournalLine()])).toHaveLength(2);
    expect(savedJournalLines([line("6130", 5)])).toHaveLength(2);
  });
});

describe("what stops a journal posting", () => {
  it("passes a complete one and lets a draft be unfinished", () => {
    expect(check()).toEqual([]);
    expect(check({ status: "Draft", title: "", lines: [line("6130", 5)] })).toEqual([]);
  });
  it("names the line and the reason", () => {
    expect(check({ title: " " })).toEqual(["Say what this journal is for."]);
    expect(check({ title: "Untitled journal" })).toHaveLength(1);
    expect(check({ lines: [line("6130", 100), line("1010", 0, 60)] })).toEqual(["Debits are ₦100.00 and credits are ₦60.00: ₦40.00 more credit is needed."]);
    const all = check({ lines: [line("", 5), line("6130", 5, 5), line("6130"), line("1210", 0, 5)] }).join("\n");
    for (const m of [/Line 1: pick an account/, /Line 2: .*not both/, /Line 3: enter a debit or a credit/, /Line 4: 1210 can't be used/]) expect(all).toMatch(m);
    expect(check({ lines: [line("6130", 5)] })[0]).toMatch(/at least two lines/);
  });
  it("checks the reversal date", () => {
    expect(reversalDateIssue("2026-12-24", "")).toBeNull();
    expect(reversalDateIssue("2026-12-24", "2027-01-01")).toBeNull();
    expect(reversalDateIssue("2026-12-24", "2026-12-24")).toMatch(/after/);
    expect(reversalDateIssue("2026-12-24", "2028-01-01")).toMatch(/more than a year/);
  });
  it("warns when an account cancels itself out", () => {
    expect(journalWarnings(good())).toEqual([]);
    expect(journalWarnings([line("6130", 5), line("6130", 0, 5)])[0]).toMatch(/doesn't change it/);
    expect(journalWarnings([line("6130", 9), line("6130", 0, 5), line("1010", 0, 4)])[0]).toMatch(/cancels itself/);
  });
});

describe("accounts", () => {
  it("keeps receivables, payables and stock off journals unless Admin allows them", () => {
    expect(CHART.filter(isProtectedFromJournals).map((a) => a.code)).toEqual(["1210", "1310", "2110"]);
    expect(isProtectedFromJournals({ ...CHART[1]!, journalsAllowed: true })).toBe(false);
    expect(isProtectedFromJournals({ ...CHART[0]!, controlOnly: true })).toBe(true);
  });
  it("adds accounts only the ledger has, but not ones switched off in Admin", () => {
    const ledger = [{ code: "6900", name: "Bank Charges", category: "EXPENSE" as const }, { code: "6999", name: "Old Account", category: "EXPENSE" as const }];
    const codes = journalAccountOptions(CHART, ledger, new Set(["6999"])).map((o) => o.code);
    expect(codes).toContain("6900");
    expect(codes).not.toContain("6999");
  });
  it("searches by code first, then by words", () => {
    expect(matchJournalAccounts(options, "61").map((o) => o.code)).toEqual(["6120", "6130"]);
    expect(matchJournalAccounts(options, "diesel pow").map((o) => o.code)).toEqual(["6130"]);
  });
  it("shows opening plus posted balances", () => {
    const b = accountBalances(
      [
        { module: "accounts", code: "1010", primaryMetricValue: "₦1,000.50", balanceSide: "DR" },
        { module: "accounts", code: "3010", primaryMetricValue: "₦1,000.50", balanceSide: "CR" },
      ] as never,
      [{ code: "1010", debit: 0, credit: 1500.5 }],
    );
    expect([balanceText(b.get("1010")), balanceText(b.get("3010")), balanceText(undefined)]).toEqual(["₦500.00 credit", "₦1,000.50 credit", "₦0.00"]);
  });
});

describe("templates, pasted lines, copies", () => {
  it("fills templates from the company's own accounts", () => {
    const codes = (id: string) => templateLines(JOURNAL_TEMPLATES.find((t) => t.id === id)!, options).map((l) => l.accountCode.slice(0, 4));
    expect(codes("depreciation")).toEqual(["6400", "1590"]);
    expect(codes("prepaid-rent")).toEqual(["6120", "1410"]);
    expect(codes("accrual")).toEqual(["", "2300"]);
    expect(codes("owner-capital")).toEqual(["1010", "3010"]);
    expect(templateLines(JOURNAL_TEMPLATES[0]!, []).map((l) => l.accountCode)).toEqual(["", ""]);
  });
  it("reads rows copied from Excel, with or without headings", () => {
    const tabbed = parsePastedJournal("Code\tAccount name\tDebit\tCredit\tNarration\n6130\tPower\t₦1,250.50\t-\tDiesel\n1010\tBank\t\t1,250.50\t\nTotal\t\t1,250.50\t1,250.50\t", options);
    expect(tabbed.problems).toEqual([]);
    expect(tabbed.lines).toMatchObject([{ accountCode: "6130 Power & Diesel", debitNgn: 1250.5, description: "Diesel" }, { accountCode: "1010 Zenith Bank Current", creditNgn: 1250.5 }]);
    const csv = parsePastedJournal('"Power & Diesel","Generator, May","1,000.00",\n1010,,,1000', options);
    expect(csv.lines).toMatchObject([{ accountCode: "6130 Power & Diesel", description: "Generator, May", debitNgn: 1000 }, { creditNgn: 1000 }]);
  });
  it("says which rows need a look", () => {
    const r = parsePastedJournal("6130,x,(500),\n6130,x,abc,\n6130,x,5,5\n1210,Debtors,70,\n6130,x,-4,", options);
    expect(r.lines).toMatchObject([{ accountCode: "", debitNgn: 70 }]);
    expect(r.problems).toHaveLength(5);
    expect(parsePastedJournal("only one column", options)).toMatchObject({ lines: [], problems: [expect.stringMatching(/three columns/)] });
  });
  it("puts pasted lines after typed ones, dropping empty rows", () => {
    expect(addJournalLines([...newJournalLines(), line("6130", 5)], good())).toHaveLength(3);
  });
  it("copies the lines with new ids but nothing about the old posting", () => {
    const copy = journalCopy(journal({ counterparty: "Untitled journal" }));
    expect(copy.title).toBe("");
    expect(copy.lines[0]!.id).not.toBe(journal().lineItems[0]!.id);
    expect(copy.lines[0]).toMatchObject({ accountCode: "6130 Power & Diesel", debitNgn: 100.1 });
  });
  it("makes the opposite entry on the reversal date", () => {
    const r = reversalOf(journal({ voucherId: "v", isPostedToLedger: true, details: { reverseOn: "2027-01-01", approvedBy: "Ada" } }), "JV-2027-001");
    expect(r).toMatchObject({ id: "j1-reversal", date: "2027-01-01", status: "Posted", details: { reversalOfId: "j1", approvedBy: "Ada" } });
    expect(r.details?.reverseOn).toBeUndefined();
    expect(r.voucherId).toBeUndefined();
    expect(r.lineItems).toMatchObject([{ debitNgn: 0, creditNgn: 100.1 }, { debitNgn: 100.1, creditNgn: 0 }]);
  });
  it("starts a recurring entry the memorized rules can read", () => {
    const start = recurringFromJournal(journal());
    expect(start).toMatchObject({ name: "Diesel", details: { entryType: "Journal entry", memo: "Diesel" } });
    expect(readMemorizedLines(start.details)).toMatchObject([{ accountCode: "6130 Power & Diesel", debit: "100.10" }, { credit: "100.10" }]);
  });
});

describe("statuses and numbers", () => {
  it("offers the right buttons", () => {
    expect(journalActions("create", { status: "Draft" })).toMatchObject({ canSaveDraft: true, canPost: true, canSubmit: true, locked: false });
    expect(journalActions("edit", { status: "Posted" })).toMatchObject({ locked: true, canVoid: true, canRemove: false, canPost: false });
    expect(journalActions("edit", { status: "Pending", details: { approvalStage: "awaiting-approval" } })).toMatchObject({ locked: true, awaitingApproval: true, canPost: false });
  });
  it("keeps a journal waiting for approval out of the books, and an old Pending one in", () => {
    expect(isPostingTransaction(journal({ status: "Pending", details: { approvalStage: "awaiting-approval" } }))).toBe(false);
    expect(isPostingTransaction(journal({ status: "Pending" }))).toBe(true);
  });
  it("suggests 001 in a new year, and never a number the server already gave out", () => {
    resetTransactionsStore();
    upsertTransaction(journal({ id: "n1", reference: "JV-2030-007" }));
    expect(getNextTransactionReference("general-journal", undefined, 2030)).toBe("JV-2030-008");
    expect(getNextTransactionReference("general-journal", undefined, 2030, 12)).toBe("JV-2030-013");
    expect(getNextTransactionReference("general-journal", undefined, 2031)).not.toMatch(/20(30|31)-20/);
    resetTransactionsStore();
  });
});

describe("the ledger's own checks", () => {
  it("refuses both sides, protected accounts, one line and unknown accounts", () => {
    expect(journalPostingProblem(good(), CHART)).toBeNull();
    expect(journalPostingProblem([line("6130", 5, 5)], CHART)).toMatch(/not both/);
    expect(journalPostingProblem([line("1210", 5), line("1010", 0, 5)], CHART)).toMatch(/Line 1: 1210 .*control account/);
    expect(journalPostingProblem([line("6130", 5)], CHART)).toMatch(/at least two/);
    expect(journalPostingProblem([line("9999", 5), line("1010", 0, 5)], CHART)).toMatch(/not in your chart/);
  });
  it("counts only money leaving the bank toward the approval limit", () => {
    expect(journalMoneyOut(good(), CHART)).toBe(100.1);
    expect(journalMoneyOut([line("1010", 500), line("1010", 0, 500)], CHART)).toBe(0);
    expect(journalMoneyOut([line("6400", 500), line("1590", 0, 500)], CHART)).toBe(0);
  });
});

describe("approval on the server", () => {
  afterEach(() => vi.unstubAllEnvs());
  const ctx = (userId: string) => ({ userId, email: "x@y.ng", fullName: userId, workspaceId: "ws-journal", role: "OWNER" }) as unknown as AuthorizedActorContext;
  // Codes from the chart a new workspace starts with.
  let lines: ReturnType<typeof good> = [];
  beforeAll(async () => {
    const chart = await fetchChartOfAccounts("ws-journal");
    const code = (c: string) => chart.find((a) => a.category === c && !isProtectedFromJournals(a))!.code;
    lines = [line(code("EXPENSE"), 100), line(code("ASSET"), 0, 100)];
  });
  const ask = (record: unknown, who = "u-2") => approveJournalViaBff(ctx(who), JSON.stringify({ record }));
  it("is given by someone other than the member who submitted it", async () => {
    const waiting = journal({ status: "Pending", lineItems: lines, details: { approvalStage: "awaiting-approval", submittedById: "u-1" } });
    expect(await ask(waiting, "u-1")).toMatchObject({ status: 403, body: { code: "SELF_APPROVAL" } });
    expect(await ask(waiting)).toMatchObject({ status: 200, body: { approvedById: "u-2", selfApproved: false } });
  });
  it("refuses unbalanced, protected and non-journal records", async () => {
    expect((await ask(journal({ lineItems: [lines[0]!, { ...lines[1]!, creditNgn: 90 }] }))).status).toBe(422);
    expect((await ask(journal({ typeId: "bills", lineItems: lines }))).status).toBe(422);
    expect((await ask(null)).status).toBe(400);
  });
});

describe("a job on each line", () => {
  const job = { id: "job-1", module: "jobs", code: "JOB-1", name: "Fit-out", details: {} } as never;
  it("counts the line for its own job, not the document's", () => {
    const tx = journal({ lineItems: [line("6130", 100, 0, { jobId: "job-1" }), line("1010", 0, 100)] });
    const move = (code: string, debit: number, credit: number, more = {}) => ({ txId: "j1", code, category: "EXPENSE", debit, credit, ...more });
    const a = jobActuals("job-1", [tx] as never, [move("6130", 100, 0, { jobId: "job-1", jobPhaseId: "" }), move("6130", 40, 0, { jobId: "job-2" }), move("6130", 7, 0)] as never, [job]);
    expect(JSON.stringify(a)).toContain("100");
    expect(JSON.stringify(a)).not.toMatch(/140|147|107/);
    expect(jobTransactionCount("job-1", [tx] as never)).toBe(1);
  });
  it("refuses a job that no longer exists, naming the line", () => {
    const tx = (jobId: string) => ({ typeId: "general-journal", lineItems: [{}, { jobId }] });
    expect(transactionJobIssue(tx("job-1"), [job])).toBeNull();
    expect(transactionJobIssue(tx("gone"), [job])).toMatch(/^Line 2: The job line 2 is tagged to no longer exists/);
  });
});
