/**
 * Supplier payment runs (Select for Payment): the pure rules (picking bills, WHT per bill, one
 * bank payment per supplier, stages and buttons, save checks, bank file, remittance), what a run
 * posts, and the server's approval check.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import {
  bankCover,
  bankUploadCsv,
  bookBalance,
  filterRunBills,
  lineWhtKobo,
  remittanceRows,
  runActionNeedsApproval,
  runAmountForSupplier,
  runButtons,
  runDetailsFor,
  runLineFromBill,
  runLinesLocked,
  runSaveIssues,
  runSaveTarget,
  runStageOf,
  runSupplierGroups,
  runSuppliers,
  runTotals,
  runWhtBaseRatio,
  supplierBankFromDetails,
  withoutBlankRunLines,
  type RunBill,
} from "@/components/transactions/payment-run-rules";
import {
  buildPostingPlan,
  cashMovement,
  computeRecordTotals,
  isPostingTransaction,
  type PostingChartAccount,
} from "@/lib/posting-rules";
import { livePartyBalance } from "@/components/admin/party-balances";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";

const controls = vi.hoisted(() => ({ limit: null as number | null, audit: [] as unknown[] }));
vi.mock("@/lib/auth-bff", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth-bff")>()),
  memberControls: () => ({ approvalLimitNgn: controls.limit, closePermission: "ALLOWED" }),
  recordAuditTrailForMutation: (entry: unknown) => controls.audit.push(entry),
}));
import { approvePaymentRunViaBff } from "@/lib/payment-run-approval-bff";
import type { AuthorizedActorContext } from "@/lib/auth-bff";

const bill = (p: Partial<RunBill> & Pick<RunBill, "txId" | "reference" | "supplier">): RunBill => ({
  date: "2026-11-20",
  dueDate: "2026-12-20",
  totalNgn: 107_500,
  outstandingNgn: 107_500,
  vatNgn: 7_500,
  whtNgn: 0,
  ...p,
});

const DIESEL = bill({ txId: "b1", reference: "BIL-001", supplier: "Eko Diesel & Haulage Ltd", dueDate: "2026-12-10" });
const PACK = bill({ txId: "b2", reference: "BIL-002", supplier: "Ikeja Packaging Hub", dueDate: "2027-01-15", totalNgn: 53_750, outstandingNgn: 20_000, vatNgn: 3_750 });
const FIBER = bill({ txId: "b3", reference: "BIL-003", supplier: "Eko Diesel & Haulage Ltd", dueDate: "2026-12-30", whtNgn: 5_000, totalNgn: 102_500, outstandingNgn: 102_500 });

const run = (lines: TransactionLineItem[], p: Partial<TransactionRecord> = {}): TransactionRecord => ({
  id: "run-1",
  typeId: "select-for-payment",
  reference: "RUN-2026-004",
  counterparty: "Friday supplier payments",
  date: "2026-12-22",
  dueDate: "2026-12-22",
  status: "Posted",
  amountNgn: 0,
  vatAmountNgn: 0,
  whtRatePct: 0,
  whtAmountNgn: 0,
  paymentMethod: "Bank bulk upload",
  bankOrGlAccount: "",
  memo: "",
  lineItems: lines,
  details: { payFromAccountCode: "1120" },
  ...p,
});

describe("picking bills", () => {
  const all = [PACK, FIBER, DIESEL];

  it("lists unpaid bills oldest due first, leaving out ones already in the run", () => {
    expect(filterRunBills(all, { today: "2026-12-22" }).map((b) => b.reference)).toEqual(["BIL-001", "BIL-003", "BIL-002"]);
    expect(filterRunBills(all, { today: "2026-12-22" }, new Set(["b1"])).map((b) => b.reference)).toEqual(["BIL-003", "BIL-002"]);
    expect(filterRunBills([{ ...DIESEL, outstandingNgn: 0 }], { today: "2026-12-22" })).toEqual([]);
  });

  it("filters by due date, supplier (case ignored) and overdue", () => {
    expect(filterRunBills(all, { today: "2026-12-22", dueBy: "2026-12-31" }).map((b) => b.reference)).toEqual(["BIL-001", "BIL-003"]);
    expect(filterRunBills(all, { today: "2026-12-22", supplier: "ikeja packaging hub" }).map((b) => b.reference)).toEqual(["BIL-002"]);
    expect(filterRunBills(all, { today: "2026-12-22", overdueOnly: true }).map((b) => b.reference)).toEqual(["BIL-001"]);
    expect(runSuppliers(all)).toEqual(["Eko Diesel & Haulage Ltd", "Ikeja Packaging Hub"]);
  });

  it("pays what is still owed, linked to the bill and its supplier, with WHT on the amount before VAT", () => {
    const line = runLineFromBill(PACK, "x");
    expect(line).toMatchObject({ linkedTxId: "b2", supplier: "Ikeja Packaging Hub", unitPriceNgn: 20_000, selected: true, entryKind: "invoice-link" });
    expect(runWhtBaseRatio(DIESEL)).toBeCloseTo(100_000 / 107_500, 6);
    // A bill that deducted WHT itself has none held back again.
    expect(runWhtBaseRatio(FIBER)).toBe(0);
    expect(withoutBlankRunLines([{ ...line }, { id: "blank", description: "", accountCode: "", quantity: 1, unitPriceNgn: 0, vatApplicable: false }])).toHaveLength(1);
  });
});

describe("the money", () => {
  const diesel = { ...runLineFromBill(DIESEL, "a"), whtRatePct: 5 as const };
  const fiber = runLineFromBill(FIBER, "b");
  const pack = { ...runLineFromBill(PACK, "c"), whtRatePct: 10 as const };

  it("holds WHT back on the amount before VAT, rounded to the kobo, and none on a bill that deducted it", () => {
    // 107,500 × (100,000 / 107,500) × 5% = 5,000.00
    expect(lineWhtKobo(diesel)).toBe(500_000);
    expect(lineWhtKobo({ ...fiber, whtRatePct: 10 })).toBe(0);
    // 20,000 × (50,000 / 53,750) × 10% = 1,860.465… → ₦1,860.47
    expect(lineWhtKobo(pack)).toBe(186_047);
  });

  it("groups the run by supplier: what is cleared, WHT held back and what is sent", () => {
    const groups = runSupplierGroups([diesel, fiber, pack]);
    expect(groups.map((g) => [g.supplier, g.grossNgn, g.whtNgn, g.netNgn])).toEqual([
      ["Eko Diesel & Haulage Ltd", 210_000, 5_000, 205_000],
      ["Ikeja Packaging Hub", 20_000, 1_860.47, 18_139.53],
    ]);
    expect(runTotals([diesel, fiber, pack])).toEqual({ bills: 3, suppliers: 2, grossNgn: 230_000, whtNgn: 6_860.47, netNgn: 223_139.53 });
    // Unticked lines are not paid.
    expect(runTotals([diesel, { ...pack, selected: false }]).bills).toBe(1);
    // The remittance rows add up to the supplier's figures.
    const rows = remittanceRows(groups[0]!);
    expect(rows.reduce((s, r) => s + r.netNgn, 0)).toBe(205_000);
  });

  it("says what each supplier was paid (their balance goes down by the amount cleared)", () => {
    const tx = run([diesel, fiber, pack]);
    expect(runAmountForSupplier(tx, "eko diesel & haulage ltd")).toBe(210_000);
    expect(runAmountForSupplier(tx, "Ikeja Packaging Hub")).toBe(20_000);
    expect(runAmountForSupplier(tx, "Someone Else")).toBe(0);
  });

  it("checks the bank's book balance covers what leaves it", () => {
    const moves = [
      { code: "1120", debit: 300_000, credit: 0, date: "2026-12-01" },
      { code: "1120", debit: 0, credit: 50_000, date: "2026-12-20" },
      { code: "1120", debit: 999_999, credit: 0, date: "2027-01-05" },
      { code: "1110", debit: 1_000, credit: 0, date: "2026-12-01" },
    ];
    expect(bookBalance(moves, "1120", "2026-12-22")).toBe(250_000);
    expect(bankCover(250_000, 223_139.53)).toEqual({ kind: "covered", balanceNgn: 250_000, leftNgn: 26_860.47 });
    expect(bankCover(200_000, 223_139.53)).toEqual({ kind: "short", balanceNgn: 200_000, shortNgn: 23_139.53 });
    expect(bankCover(null, 1)).toEqual({ kind: "unknown" });
  });
});

describe("stages, buttons and save checks", () => {
  it("reads the stage from the status and details (older Pending runs count as paid)", () => {
    expect(runStageOf({ status: "Draft" })).toBe("draft");
    expect(runStageOf({ status: "Pending", details: { runStage: "awaiting-approval" } })).toBe("awaiting-approval");
    expect(runStageOf({ status: "Pending", details: { runStage: "scheduled" } })).toBe("scheduled");
    expect(runStageOf({ status: "Pending" })).toBe("paid");
    expect(runStageOf({ status: "Posted" })).toBe("paid");
    expect(runStageOf({ status: "Voided" })).toBe("voided");
  });

  it("offers the right buttons at each stage and locks the lines once it leaves draft", () => {
    expect(runButtons("create", "draft").map((b) => b.action)).toEqual(["save-draft", "schedule", "pay-now"]);
    expect(runButtons("edit", "awaiting-approval").map((b) => b.action)).toEqual(["cancel", "back-to-draft", "approve"]);
    expect(runButtons("edit", "scheduled").map((b) => b.action)).toEqual(["cancel", "back-to-draft", "mark-paid"]);
    expect(runButtons("edit", "paid")).toEqual([]);
    expect(runLinesLocked("create", "draft")).toBe(false);
    expect(runLinesLocked("edit", "scheduled")).toBe(true);
    expect(runSaveTarget("schedule")).toEqual({ status: "Pending", stage: "scheduled" });
    expect(runSaveTarget("mark-paid")).toEqual({ status: "Posted", stage: "paid" });
    expect(runActionNeedsApproval("pay-now", "draft")).toBe(true);
    expect(runActionNeedsApproval("mark-paid", "scheduled")).toBe(false);
    expect(runActionNeedsApproval("save-draft", "draft")).toBe(false);
  });

  it("keeps the approval stamp only while it applies", () => {
    const stamp = { approvedBy: "Ada", approvedById: "u1", approvedAt: "2026-12-22T09:00:00Z" };
    const scheduled = runDetailsFor({ payFromAccountCode: "1120" }, "scheduled", stamp);
    expect(scheduled).toMatchObject({ runStage: "scheduled", approvedBy: "Ada" });
    expect(runDetailsFor(scheduled, "draft")).toEqual({ payFromAccountCode: "1120", runStage: "draft" });
    expect(runDetailsFor(scheduled, "paid")).toEqual({ payFromAccountCode: "1120", ...stamp });
  });

  const base = {
    date: "2026-12-22",
    today: "2026-12-22",
    payFromCode: "1120",
    outstanding: new Map([["b1", 107_500], ["b2", 20_000]]),
    references: new Map([["b1", "BIL-001"], ["b2", "BIL-002"]]),
  };

  it("needs a bank, a ticked bill, and no more than is owed; a draft needs only the date", () => {
    expect(runSaveIssues({ ...base, action: "pay-now", payFromCode: "", lines: [] })).toEqual([
      "Pick the bank account the money is paid from.",
      "Tick at least one unpaid bill to pay.",
    ]);
    expect(runSaveIssues({ ...base, action: "save-draft", lines: [] })).toEqual([]);
    expect(runSaveIssues({ ...base, action: "save-draft", date: "", lines: [] })).toEqual(["Enter the payment date."]);
    const over = { ...runLineFromBill(PACK, "z"), unitPriceNgn: 25_000 };
    expect(runSaveIssues({ ...base, action: "pay-now", lines: [over] })).toEqual([
      "BIL-002: ₦25,000.00 is more than the ₦20,000.00 still owed.",
    ]);
    const paid = runLineFromBill(FIBER, "z");
    expect(runSaveIssues({ ...base, action: "pay-now", lines: [paid] })[0]).toMatch(/already paid/);
    const unlinked: TransactionLineItem = { id: "u", description: "Diesel", accountCode: "", quantity: 1, unitPriceNgn: 10, vatApplicable: false };
    expect(runSaveIssues({ ...base, action: "pay-now", lines: [unlinked] })[0]).toMatch(/isn't linked to a bill/);
    const twice = [runLineFromBill(DIESEL, "1"), runLineFromBill(DIESEL, "2")];
    expect(runSaveIssues({ ...base, action: "pay-now", lines: twice })).toContain("A bill is in the run twice. Remove the extra line.");
    expect(runSaveIssues({ ...base, action: "schedule", date: "2026-12-01", lines: [runLineFromBill(DIESEL, "1")] })[0]).toMatch(/today or later/);
    expect(runSaveIssues({ ...base, action: "cancel", payFromCode: "", lines: [] })).toEqual([]);
  });
});

describe("supplier bank details, bank file and remittance", () => {
  it("reads the bank from Admin, older single-box records included, and needs a 10-digit NUBAN", () => {
    expect(supplierBankFromDetails("Eko Diesel", { remitBankName: "Zenith Bank PLC", remitAccountNumber: "1018 492 011" })).toEqual({
      bankName: "Zenith Bank PLC",
      accountNumber: "1018492011",
      accountName: "Eko Diesel",
    });
    expect(supplierBankFromDetails("Pack Hub", { remitBank: "GTBank PLC · 0149284712" })).toMatchObject({ bankName: "GTBank PLC", accountNumber: "0149284712" });
    expect(supplierBankFromDetails("X", { remitBankName: "Zenith", remitAccountNumber: "123" })).toBeNull();
    expect(supplierBankFromDetails("X", undefined)).toBeNull();
  });

  it("makes one transfer row per supplier with the net amount, leaving out those without bank details", () => {
    const lines = [{ ...runLineFromBill(DIESEL, "a"), whtRatePct: 5 as const }, runLineFromBill(FIBER, "b"), runLineFromBill(PACK, "c")];
    const banks = new Map([["eko diesel & haulage ltd", { bankName: "Zenith Bank PLC", accountNumber: "1018492011", accountName: "Eko Diesel, Haulage" }]]);
    const file = bankUploadCsv({ reference: "RUN-2026-004", date: "2026-12-22", counterparty: "", lineItems: lines }, banks);
    expect(file.rows).toBe(1);
    expect(file.missing).toEqual(["Ikeja Packaging Hub"]);
    expect(file.csv.split("\r\n")).toEqual([
      "Beneficiary name,Bank,Account number,Amount (NGN),Narration,Payment date",
      '"Eko Diesel, Haulage",Zenith Bank PLC,1018492011,205000.00,RUN-2026-004 BIL-001 BIL-003,2026-12-22',
    ]);
  });
});

describe("what a run posts", () => {
  const CHART: PostingChartAccount[] = [
    { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
    { code: "1120", name: "GTBank Operations Account", category: "ASSET" },
    { code: "2110", name: "Trade Accounts Payable", category: "LIABILITY" },
    { code: "2220", name: "WHT Payable", category: "LIABILITY" },
  ];
  const lines = [{ ...runLineFromBill(DIESEL, "a"), whtRatePct: 5 as const }, runLineFromBill(FIBER, "b"), { ...runLineFromBill(PACK, "c"), whtRatePct: 10 as const }];

  it("clears each bill's payable and pays each supplier once from the chosen bank, WHT to WHT payable", () => {
    const plan = buildPostingPlan(run(lines), { chart: CHART });
    expect(plan.kind).toBe("post");
    if (plan.kind !== "post") return;
    const rows = plan.lines.map((l) => [l.accountCode, l.debitKobo / 100, l.creditKobo / 100, l.memo]);
    expect(rows).toEqual([
      ["2110", 210_000, 0, "Supplier payment - RUN-2026-004 to Eko Diesel & Haulage Ltd"],
      ["2110", 20_000, 0, "Supplier payment - RUN-2026-004 to Ikeja Packaging Hub"],
      ["1120", 0, 205_000, "Bank payment - RUN-2026-004 to Eko Diesel & Haulage Ltd"],
      ["2220", 0, 5_000, "WHT withheld - RUN-2026-004 (Eko Diesel & Haulage Ltd)"],
      ["1120", 0, 18_139.53, "Bank payment - RUN-2026-004 to Ikeja Packaging Hub"],
      ["2220", 0, 1_860.47, "WHT withheld - RUN-2026-004 (Ikeja Packaging Hub)"],
    ]);
    const dr = plan.lines.reduce((s, l) => s + l.debitKobo, 0);
    const cr = plan.lines.reduce((s, l) => s + l.creditKobo, 0);
    expect(dr).toBe(cr);
    // The record's totals and the cash that left the bank agree with the journal.
    const totals = computeRecordTotals(run(lines));
    expect([totals.grandTotal, totals.whtAmount]).toEqual([230_000, 6_860.47]);
    expect(cashMovement({ ...run(lines), amountNgn: totals.grandTotal, whtAmountNgn: totals.whtAmount }).outNgn).toBeCloseTo(223_139.53, 2);
  });

  it("uses the main bank account when the chosen one isn't in the chart", () => {
    const plan = buildPostingPlan(run(lines, { details: { payFromAccountCode: "9999" } }), { chart: CHART });
    expect(plan.kind === "post" && plan.lines.filter((l) => l.creditKobo > 0 && l.accountCode !== "2220").every((l) => l.accountCode === "1110")).toBe(true);
  });

  it("doesn't post a run waiting for approval or scheduled; older Pending runs and drafts behave as before", () => {
    const waiting = run(lines, { status: "Pending", details: { runStage: "awaiting-approval" } });
    const scheduled = run(lines, { status: "Pending", details: { runStage: "scheduled" } });
    expect(isPostingTransaction(waiting)).toBe(false);
    expect(isPostingTransaction(scheduled)).toBe(false);
    expect(buildPostingPlan(scheduled, { chart: CHART }).kind).toBe("skip");
    expect(cashMovement(scheduled)).toEqual({ inNgn: 0, outNgn: 0 });
    expect(isPostingTransaction(run(lines, { status: "Pending" }))).toBe(true);
    expect(isPostingTransaction(run(lines, { status: "Draft" }))).toBe(false);
  });

  it("still posts an older run (no supplier on its lines, no chosen bank) as before: DR payables, CR bank", () => {
    const old = run(
      [{ id: "l1", description: "BIL-2026-205 · Eko Cold Chain", accountCode: "2010 Trade Payables", quantity: 1, unitPriceNgn: 940_000, vatApplicable: false, selected: true }],
      { counterparty: "Weekly Supplier NIP Settlement Run", details: { payingBank: "GTBank Operations (•••• 9012)" } },
    );
    const plan = buildPostingPlan(old, { chart: CHART });
    expect(plan.kind === "post" && plan.lines.map((l) => [l.accountCode, l.debitKobo / 100, l.creditKobo / 100])).toEqual([
      ["2110", 940_000, 0],
      ["1110", 0, 940_000],
    ]);
  });

  it("takes each supplier's share off their balance (not a supplier named after the run)", () => {
    const vendor = (name: string): AdminRecord =>
      ({ id: name, module: "vendors", name, code: "V", category: "", primaryMetricLabel: "", primaryMetricValue: "₦0.00 CR", contactOrNote: "", isActive: true, details: {} }) as AdminRecord;
    const billTx = (id: string, supplier: string, amount: number): TransactionRecord => ({
      ...run([]),
      id,
      typeId: "bills",
      reference: id,
      counterparty: supplier,
      amountNgn: amount,
      lineItems: [{ id: "x", description: "Supplies", accountCode: "", quantity: 1, unitPriceNgn: amount, vatApplicable: false }],
      details: {},
    });
    const txs = [billTx("b1", "Eko Diesel & Haulage Ltd", 300_000), billTx("b2", "Ikeja Packaging Hub", 50_000), run(lines)];
    expect(livePartyBalance(vendor("Eko Diesel & Haulage Ltd"), txs)).toBe(90_000);
    expect(livePartyBalance(vendor("Ikeja Packaging Hub"), txs)).toBe(30_000);
    expect(livePartyBalance(vendor("Friday supplier payments"), txs)).toBe(0);
  });
});

describe("approving a run on the server", () => {
  const ctx = (userId: string): AuthorizedActorContext =>
    ({ userId, email: "a@b.ng", fullName: "Ngozi Eze", workspaceId: "ws-run-test", role: "OWNER" }) as unknown as AuthorizedActorContext;
  const lines = [{ ...runLineFromBill(DIESEL, "a"), whtRatePct: 5 as const }];
  const post = (rec: TransactionRecord, user = "u1") =>
    approvePaymentRunViaBff(ctx(user), JSON.stringify({ record: rec }), new Date("2026-12-22T09:00:00Z"));

  beforeEach(() => {
    controls.limit = null;
    controls.audit = [];
  });

  it("approves within the member's limit (what leaves the bank) and audits it", () => {
    controls.limit = 102_500;
    const res = post(run(lines, { status: "Draft", details: { preparedById: "u1" } }));
    expect(res).toEqual({
      status: 200,
      body: { approvedBy: "Ngozi Eze", approvedById: "u1", approvedAt: "2026-12-22T09:00:00.000Z", selfApproved: true },
    });
    expect(controls.audit[0]).toMatchObject({ action: "APPROVE_PAYMENT_RUN", entityId: "run-1", payload: { netNgn: 102_500, whtNgn: 5_000 } });
  });

  it("sends a run above the limit for approval, and lets someone with a higher limit approve it", () => {
    controls.limit = 100_000;
    const res = post(run(lines, { status: "Draft" }));
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: "APPROVAL_LIMIT_EXCEEDED" });
    expect((res.body as { message: string }).message).toContain("₦102,500.00");
    expect(controls.audit).toHaveLength(0);
    controls.limit = 500_000;
    expect(post(run(lines, { status: "Pending", details: { runStage: "awaiting-approval", preparedById: "u1" } }), "u2")).toMatchObject({
      status: 200,
      body: { approvedById: "u2", selfApproved: false },
    });
  });

  it("refuses empty, cancelled and non-run records with plain messages", () => {
    expect(post(run([])).body).toMatchObject({ message: "Tick at least one unpaid bill to pay." });
    expect(post(run(lines, { status: "Voided" })).status).toBe(422);
    expect(post(run(lines, { typeId: "payments" })).status).toBe(422);
    expect(approvePaymentRunViaBff(ctx("u1"), "{").status).toBe(400);
  });
});
