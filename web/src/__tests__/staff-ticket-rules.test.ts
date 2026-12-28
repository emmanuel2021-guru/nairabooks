/**
 * Staff time / expense tickets: what a ticket needs, its buttons and approval, billed and paid-back
 * checks, paying staff back, labour cost, and how each kind of ticket posts.
 */
import { describe, expect, it } from "vitest";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import {
  approvedTicketDetails,
  claimsToReimburse,
  customerOfJob,
  jobLabour,
  reimbursementPayout,
  selfApprovalIssue,
  sentBackDetails,
  staffCostRate,
  submittedDetails,
  suggestPaidFrom,
  ticketActions,
  ticketOutstandingNgn,
  ticketSaveIssues,
  ticketTotalLabel,
  ticketVoidBlocker,
  type TicketCheckInput,
} from "@/components/transactions/staff-ticket-rules";
import { buildPostingPlan, isPostingTransaction, type PostingChartAccount } from "@/lib/posting-rules";
import { TICKET_PAID_BY_LABELS, isTicketAwaitingApproval, ticketPaidBy } from "@/lib/staff-ticket-posting";
import { approveStaffTicketViaBff } from "@/lib/staff-ticket-bff";
import type { AuthorizedActorContext } from "@/lib/auth-bff";

const CHART: PostingChartAccount[] = [
  { code: "1105", name: "Petty Cash", category: "ASSET" },
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1210", name: "Trade Accounts Receivable", category: "ASSET" },
  { code: "2230", name: "Staff Expense Claims Payable", category: "LIABILITY" },
  { code: "6130", name: "Power, Diesel & Generator Maintenance", category: "EXPENSE" },
];

function line(partial: Partial<TransactionLineItem> = {}): TransactionLineItem {
  return { id: "l1", description: "Taxi to site", accountCode: "", quantity: 1, unitPriceNgn: 12_500.5, vatApplicable: true, ...partial };
}

function ticket(partial: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id: "tkt-1",
    typeId: "time-expense",
    reference: "TKT-2026-001",
    counterparty: "Chinedu Okafor",
    counterpartyId: "emp-1",
    date: "2026-12-01",
    status: "Posted",
    amountNgn: 12_500.5,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: TICKET_PAID_BY_LABELS.staff,
    bankOrGlAccount: "",
    memo: "",
    lineItems: [line()],
    details: { billableToClient: "Yes — Billable to Client", jobId: "job-1", hours: "6.5" },
    ...partial,
  };
}

const check = (partial: Partial<TicketCheckInput> = {}): string[] =>
  ticketSaveIssues({
    status: "Posted",
    staffName: "Chinedu Okafor",
    details: { billableToClient: "Yes — Billable to Client", jobId: "job-1", hours: "" },
    paymentMethod: TICKET_PAID_BY_LABELS.staff,
    lines: [line()],
    chart: CHART,
    paidFromOptions: [{ code: "1110" }, { code: "1105" }],
    ...partial,
  });

describe("who paid", () => {
  it("reads today's choices and older tickets' methods", () => {
    expect(ticketPaidBy(TICKET_PAID_BY_LABELS.staff)).toBe("staff");
    expect(ticketPaidBy(TICKET_PAID_BY_LABELS.card)).toBe("card");
    expect(ticketPaidBy(TICKET_PAID_BY_LABELS.cash)).toBe("cash");
    expect(ticketPaidBy("Corporate Card Receipt")).toBe("card");
    expect(ticketPaidBy("Staff Reimbursement Claim")).toBe("staff");
    expect(ticketPaidBy("Billable to Client Job")).toBe("staff");
    expect(ticketPaidBy(undefined)).toBe("staff");
    expect(ticketTotalLabel("staff")).toBe("Owed to staff");
  });

  it("suggests a bank for the card and a cash account for petty cash", () => {
    const opts = [
      { code: "1110", name: "Zenith Bank", kind: "bank" as const, label: "1110 Zenith Bank" },
      { code: "1105", name: "Petty Cash", kind: "cash" as const, label: "1105 Petty Cash" },
    ];
    expect(suggestPaidFrom("card", opts)).toBe("1110");
    expect(suggestPaidFrom("cash", opts)).toBe("1105");
    expect(suggestPaidFrom("cash", opts, "1110")).toBe("1105");
    expect(suggestPaidFrom("staff", opts)).toBeUndefined();
  });
});

describe("what a ticket needs", () => {
  it("accepts hours on their own (no amount line)", () => {
    expect(check({ details: { billableToClient: "Yes", jobId: "job-1", hours: "6.5" }, lines: [line({ unitPriceNgn: 0, description: "" })] })).toEqual([]);
  });

  it("lists every problem at once", () => {
    const issues = check({
      staffName: " ",
      details: { billableToClient: "Yes — Billable to Client", hours: "abc", rate: "lots" },
      lines: [line({ description: "", quantity: 0, accountCode: "1210 Trade Accounts Receivable" })],
    });
    expect(issues).toEqual([
      "Pick the staff member or contractor this ticket is for.",
      "Billable Hours must be a number of hours, e.g. 6.5.",
      "Bill Rate must be an amount in naira, e.g. 15000, or left blank.",
      "Line 1 has an amount but no quantity. Enter a quantity above zero.",
      "Line 1 needs a description of what the money was spent on.",
      "Line 1 is on 1210 Trade Accounts Receivable. Staff expenses go to an expense account.",
      "Pick the customer or job to bill, or set Billable to Customer to No.",
    ]);
  });

  it("needs hours or an amount, and a customer or job when billable", () => {
    expect(check({ lines: [line({ unitPriceNgn: 0 })], details: { billableToClient: "No — Internal Overhead" } })).toEqual([
      "Enter the hours worked, or add an expense line with an amount.",
    ]);
    expect(check({ details: { billableToClient: "Yes", client: "Dangote Ltd" } })).toEqual([]);
    expect(check({ details: { billableToClient: "No — Internal Overhead" } })).toEqual([]);
  });

  it("a draft needs only the staff member", () => {
    expect(check({ status: "Draft", lines: [line({ unitPriceNgn: 0 })], details: {} })).toEqual([]);
    expect(check({ status: "Draft", staffName: "" })).toEqual(["Pick the staff member or contractor this ticket is for."]);
  });

  it("card and petty cash need the account it left", () => {
    expect(check({ paymentMethod: TICKET_PAID_BY_LABELS.card })).toEqual(["Pick the bank account the company card is paid from."]);
    expect(check({ paymentMethod: TICKET_PAID_BY_LABELS.cash, details: { billableToClient: "No", paidFromAccountCode: "1105" } })).toEqual([]);
  });
});

describe("buttons and approval", () => {
  it("new and draft can be saved, submitted or posted; posted is locked with Void", () => {
    const create = ticketActions("create", { typeId: "time-expense", status: "Posted" });
    expect(create).toMatchObject({ canSaveDraft: true, canPost: true, canSubmit: true, canVoid: false, locked: false });
    expect(ticketActions("edit", { typeId: "time-expense", status: "Draft" })).toMatchObject({ canSubmit: true, canRemove: true });
    const posted = ticketActions("edit", { typeId: "time-expense", status: "Posted" });
    expect(posted).toMatchObject({ locked: true, canVoid: true, canRemove: false, canSaveChanges: false, canSubmit: false });
  });

  it("a ticket waiting for approval is locked, can be approved or sent back, and posts nothing", () => {
    const details = submittedDetails({ hours: "2" }, { id: "u-1", name: "Ada" }, "2026-12-01T09:00:00.000Z");
    expect(details).toMatchObject({ approvalStage: "awaiting-approval", submittedBy: "Ada", submittedById: "u-1" });
    const waiting = { typeId: "time-expense", status: "Pending", details };
    expect(isTicketAwaitingApproval(waiting)).toBe(true);
    expect(isPostingTransaction(waiting)).toBe(false);
    expect(ticketActions("edit", waiting)).toMatchObject({ awaitingApproval: true, canApprove: true, locked: true, canRemove: true });
    expect(buildPostingPlan({ ...ticket(), status: "Pending", details }, { chart: CHART })).toMatchObject({ kind: "skip" });

    expect(selfApprovalIssue(details, "u-1")).toMatch(/someone else/);
    expect(selfApprovalIssue(details, "u-2")).toBeNull();
    const approved = approvedTicketDetails(details, { approvedBy: "Bola", approvedById: "u-2", approvedAt: "2026-12-02T10:00:00.000Z" });
    expect(approved.approvalStage).toBeUndefined();
    expect(approved).toMatchObject({ approvedBy: "Bola", submittedBy: "Ada" });
    expect(sentBackDetails(details).approvalStage).toBeUndefined();
  });

  it("the server stamps the approver and refuses self-approval", () => {
    const ctx = { userId: "u-1", email: "ada@x.ng", fullName: "Ada", workspaceId: "ws", role: "OWNER" } as unknown as AuthorizedActorContext;
    const waiting = { ...ticket(), status: "Pending", details: { approvalStage: "awaiting-approval", submittedById: "u-1" } };
    expect(approveStaffTicketViaBff(ctx, JSON.stringify({ record: waiting })).status).toBe(403);
    const other = { ...ctx, userId: "u-2", fullName: "Bola" } as AuthorizedActorContext;
    const ok = approveStaffTicketViaBff(other, JSON.stringify({ record: waiting }), new Date("2026-12-02T10:00:00Z"));
    expect(ok).toEqual({ status: 200, body: { approvedBy: "Bola", approvedById: "u-2", approvedAt: "2026-12-02T10:00:00.000Z" } });
    expect(approveStaffTicketViaBff(other, JSON.stringify({ record: ticket() })).status).toBe(422);
    expect(approveStaffTicketViaBff(other, "not json").status).toBe(400);
  });
});

describe("billed, paid back and voiding", () => {
  const payout = (partial: Partial<TransactionRecord> = {}): TransactionRecord => ({
    ...reimbursementPayout({
      id: "chk-1",
      reference: "CHK-2026-004",
      date: "2026-12-05",
      staffName: "Chinedu Okafor",
      staffId: "emp-1",
      claims: [{ ticket: ticket(), outstandingNgn: 12_500.5 }],
      payFrom: { code: "1110", label: "1110 Zenith Bank Operating Account" },
      staffPayableLabel: "2230 Staff Expense Claims Payable",
    }),
    ...partial,
  });

  it("a staff-paid ticket is owed until a payout pays it back", () => {
    const t = ticket();
    const second = ticket({ id: "tkt-2", reference: "TKT-2026-002", date: "2026-12-03", amountNgn: 4_000, lineItems: [line({ unitPriceNgn: 4_000 })] });
    const card = ticket({ id: "tkt-3", paymentMethod: TICKET_PAID_BY_LABELS.card });
    const other = ticket({ id: "tkt-4", counterparty: "Amina Bello", counterpartyId: "emp-2" });
    const all = [t, second, card, other];
    expect(claimsToReimburse({ name: "Chinedu Okafor", id: "emp-1" }, all).map((c) => [c.ticket.id, c.outstandingNgn])).toEqual([
      ["tkt-1", 12_500.5],
      ["tkt-2", 4_000],
    ]);
    const withPayout = [...all, payout()];
    expect(ticketOutstandingNgn(t, withPayout)).toBe(0);
    expect(claimsToReimburse({ name: "Chinedu Okafor", id: "emp-1" }, withPayout).map((c) => c.ticket.id)).toEqual(["tkt-2"]);
    // A voided payout no longer counts.
    expect(ticketOutstandingNgn(t, [t, payout({ status: "Voided" })])).toBe(12_500.5);
    // Time only: nothing owed.
    expect(ticketOutstandingNgn(ticket({ lineItems: [line({ unitPriceNgn: 0 })], amountNgn: 0 }), [])).toBe(0);
  });

  it("the payout clears Staff Expense Claims Payable from the bank picked, balanced to the kobo", () => {
    const plan = buildPostingPlan(payout(), { chart: CHART });
    expect(plan.kind).toBe("post");
    if (plan.kind !== "post") return;
    const dr = plan.lines.filter((l) => l.debitKobo > 0);
    const cr = plan.lines.filter((l) => l.creditKobo > 0);
    expect(dr.map((l) => [l.accountCode, l.debitKobo])).toEqual([["2230", 1_250_050]]);
    expect(cr.map((l) => [l.accountCode, l.creditKobo])).toEqual([["1110", 1_250_050]]);
  });

  it("can't be voided while billed on a live invoice or paid back", () => {
    const billed = ticket({ details: { billedOnInvoiceId: "inv-1", billedOnInvoiceRef: "ITE-2026-003" } });
    const invoice = { ...ticket(), id: "inv-1", typeId: "invoice-time-expenses", status: "Posted" } as TransactionRecord;
    expect(ticketVoidBlocker(billed, [billed, invoice])).toMatch(/billed on ITE-2026-003/);
    expect(ticketVoidBlocker(billed, [billed, { ...invoice, status: "Voided" }])).toBeNull();
    expect(ticketVoidBlocker(ticket(), [ticket(), payout()])).toMatch(/CHK-2026-004 paid the staff member back/);
    expect(ticketVoidBlocker(ticket(), [ticket()])).toBeNull();
  });
});

describe("how a ticket posts", () => {
  const plan = (t: TransactionRecord) => buildPostingPlan(t, { chart: CHART });
  const entries = (t: TransactionRecord) => {
    const p = plan(t);
    if (p.kind !== "post") throw new Error(`expected a posting, got ${JSON.stringify(p)}`);
    return {
      dr: p.lines.filter((l) => l.debitKobo > 0).map((l) => [l.accountCode, l.debitKobo]),
      cr: p.lines.filter((l) => l.creditKobo > 0).map((l) => [l.accountCode, l.creditKobo]),
      created: p.newAccounts.map((a) => `${a.code} ${a.name}`),
    };
  };

  it("hours on their own post nothing", () => {
    expect(plan(ticket({ lineItems: [line({ unitPriceNgn: 0 })], amountNgn: 0 }))).toMatchObject({ kind: "skip", reason: expect.stringMatching(/Time only/) });
  });

  it("staff paid: Travel & Field Expenses (created) against Staff Expense Claims Payable", () => {
    expect(entries(ticket())).toEqual({
      dr: [["6180", 1_250_050]],
      cr: [["2230", 1_250_050]],
      created: ["6180 Travel & Field Expenses"],
    });
  });

  it("a non-expense line account falls back to the usual expense account", () => {
    expect(entries(ticket({ lineItems: [line({ accountCode: "1210 Trade Accounts Receivable" })] })).dr).toEqual([["6180", 1_250_050]]);
    expect(entries(ticket({ lineItems: [line({ accountCode: "6130 Power, Diesel & Generator Maintenance" })] })).dr).toEqual([["6130", 1_250_050]]);
  });

  it("company card leaves the bank picked; petty cash leaves the cash account", () => {
    expect(entries(ticket({ paymentMethod: TICKET_PAID_BY_LABELS.card, details: { paidFromAccountCode: "1110" } })).cr).toEqual([["1110", 1_250_050]]);
    expect(entries(ticket({ paymentMethod: "Corporate Card Receipt" })).cr).toEqual([["1110", 1_250_050]]);
    expect(entries(ticket({ paymentMethod: TICKET_PAID_BY_LABELS.cash })).cr).toEqual([["1105", 1_250_050]]);
  });

  it("input VAT 7.5% on the amount before VAT, when switched on", () => {
    const t = ticket({ vatEnabled: true, lineItems: [line({ unitPriceNgn: 10_000 })], amountNgn: 10_750 } as Partial<TransactionRecord>);
    const e = entries(t);
    expect(e.dr).toEqual([["6180", 1_000_000], [expect.any(String), 75_000]]);
    expect(e.cr).toEqual([["2230", 1_075_000]]);
    // Off (the default): no VAT.
    expect(entries(ticket({ lineItems: [line({ unitPriceNgn: 10_000 })] })).cr).toEqual([["2230", 1_000_000]]);
  });

  it("drafts and voided tickets post nothing", () => {
    expect(plan(ticket({ status: "Draft" })).kind).toBe("skip");
    expect(plan(ticket({ status: "Voided" })).kind).toBe("skip");
  });
});

describe("labour cost on a job", () => {
  const emp = (id: string, name: string, details: Record<string, string>) =>
    ({ id, module: "employees", name, code: id, category: "", primaryMetricLabel: "", primaryMetricValue: "", contactOrNote: "", isActive: true, details }) as AdminRecord;

  it("uses Cost per Hour, else monthly pay ÷ 173.33 hours", () => {
    expect(staffCostRate(emp("e", "E", { costRate: "5000" }))).toBe(5000);
    expect(staffCostRate(emp("e", "E", { basicSalary: "300000", housingAllowance: "100000", transportAllowance: "50000" }))).toBe(2596.2);
    expect(staffCostRate(emp("e", "E", {}))).toBeNull();
  });

  it("adds posted hours on the job at each person's rate", () => {
    const employees = [emp("emp-1", "Chinedu Okafor", { costRate: "4000" }), emp("emp-2", "Amina Bello", {})];
    const all = [
      ticket(),
      ticket({ id: "t2", counterparty: "Amina Bello", counterpartyId: "emp-2", details: { jobId: "job-1", hours: "2" } }),
      ticket({ id: "t3", status: "Draft", details: { jobId: "job-1", hours: "10" } }),
      ticket({ id: "t4", details: { jobId: "job-2", hours: "10" } }),
    ];
    expect(jobLabour("job-1", all, employees)).toEqual({ hours: 8.5, costNgn: 26_000, uncostedHours: 2 });
  });

  it("a job for a customer fills that customer in", () => {
    const customers = [{ id: "cus-1", name: "Ikoyi Hotel" } as AdminRecord];
    expect(customerOfJob({ details: { forCustomerId: "cus-1" } } as unknown as AdminRecord, customers)?.name).toBe("Ikoyi Hotel");
    expect(customerOfJob({ details: { forCustomer: "ikoyi hotel" } } as unknown as AdminRecord, customers)?.id).toBe("cus-1");
  });
});
