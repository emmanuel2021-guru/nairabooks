/**
 * The staff time / expense ticket page, driven as a user would: hours on their own, every
 * problem listed before anything is sent, company-card expenses, submit for approval and
 * approve, posted tickets locked with Void, and paying the staff member back. The accounting
 * is checked by running what the page sent through the ledger's posting rules.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { loadTransactions, resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { buildPostingPlan, type PostingChartAccount, type PostingTransactionInput } from "@/lib/posting-rules";
import { TICKET_PAID_BY_LABELS } from "@/lib/staff-ticket-posting";

function rec(partial: Partial<AdminRecord> & Pick<AdminRecord, "id" | "module" | "name" | "code">): AdminRecord {
  return {
    category: "Standard",
    primaryMetricLabel: "Balance",
    primaryMetricValue: "₦0.00 DR",
    contactOrNote: "",
    isActive: true,
    details: {},
    ...partial,
  } as AdminRecord;
}

const ACCOUNTS: [string, string, string][] = [
  ["1105", "Petty Cash Float", "Assets — Current"],
  ["1110", "Zenith Bank Operating Account", "Assets — Current"],
  ["1210", "Trade Accounts Receivable", "Assets — Current"],
  ["2230", "Staff Expense Claims Payable", "Liabilities — Current"],
  ["4020", "Consulting Revenue", "Revenue"],
  ["6130", "Power, Diesel & Generator Maintenance", "Expenses"],
  ["6180", "Travel & Field Expenses", "Expenses"],
];
const CHART: PostingChartAccount[] = [
  { code: "1105", name: "Petty Cash Float", category: "ASSET" },
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1210", name: "Trade Accounts Receivable", category: "ASSET" },
  { code: "2230", name: "Staff Expense Claims Payable", category: "LIABILITY" },
  { code: "6180", name: "Travel & Field Expenses", category: "EXPENSE" },
];

/** What the server was sent. */
const posted: Record<string, unknown>[] = [];
const approvals: Record<string, unknown>[] = [];
let sessionUser = { id: "u-maker", fullName: "Ada Maker" };
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const u = String(url);
  if (u.startsWith("/api/auth/session")) return new Response(JSON.stringify({ user: sessionUser }), { status: 200 });
  if (u.startsWith("/api/staff-tickets/approve")) {
    const body = JSON.parse(String(init?.body)) as { record: TransactionRecord };
    approvals.push(body);
    if (body.record.details?.submittedById === sessionUser.id) {
      return new Response(JSON.stringify({ code: "SELF_APPROVAL", message: "You submitted this ticket, so someone else has to approve it." }), { status: 403 });
    }
    return new Response(
      JSON.stringify({ approvedBy: sessionUser.fullName, approvedById: sessionUser.id, approvedAt: "2026-12-02T10:00:00.000Z" }),
      { status: 200 },
    );
  }
  if (u.startsWith("/api/transactions") && init?.method === "POST") {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    posted.push(body);
    const plan = buildPostingPlan(body as unknown as PostingTransactionInput, { chart: CHART });
    if (plan.kind === "error") return new Response(JSON.stringify({ message: plan.message }), { status: 422 });
    const reference = body.typeId === "write-checks" ? "CHK-2026-009" : body.reference;
    return new Response(
      JSON.stringify(plan.kind === "post" ? { posted: true, voucherId: "v1", voucherNumber: "JV-1", reference } : { posted: false, reference }),
      { status: 200 },
    );
  }
  return new Response("{}", { status: 404 });
});

function line(partial: Partial<TransactionLineItem> = {}): TransactionLineItem {
  return { id: "l1", description: "Taxi to site", accountCode: "6180 Travel & Field Expenses", quantity: 1, unitPriceNgn: 12_500, vatApplicable: false, ...partial };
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
    amountNgn: 12_500,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: TICKET_PAID_BY_LABELS.staff,
    bankOrGlAccount: "",
    memo: "",
    lineItems: [line()],
    details: { billableToClient: "No — Internal Overhead" },
    ...partial,
  };
}

const lastPosted = () => posted[posted.length - 1] as unknown as TransactionRecord & PostingTransactionInput;
const planOf = (body: PostingTransactionInput) => buildPostingPlan(body, { chart: CHART });

beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  posted.length = 0;
  approvals.length = 0;
  sessionUser = { id: "u-maker", fullName: "Ada Maker" };
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/transactions/time-expense/new");
  for (const [code, name, ifrs] of ACCOUNTS) {
    upsertAdminRecord(rec({ id: `acc-${code}`, module: "accounts", code, name, category: ifrs, ifrsElement: ifrs } as never));
  }
  upsertAdminRecord(rec({ id: "emp-1", module: "employees", name: "Chinedu Okafor", code: "EMP-001", details: { costRate: "4000" } }));
  upsertAdminRecord(rec({ id: "cus-1", module: "customers", name: "Ikoyi Boutique Hotel", code: "CUS-001" }));
  upsertAdminRecord(
    rec({ id: "job-1", module: "jobs", name: "Ikoyi Boutique Hotel Fitout", code: "JOB-088", details: { forCustomerId: "cus-1", forCustomer: "Ikoyi Boutique Hotel" } }),
  );
});
afterEach(() => vi.unstubAllGlobals());

function pickStaff(name: string) {
  fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: name } });
  fireEvent.click(screen.getByRole("option", { name: new RegExp(name) }));
}

const button = (name: RegExp | string) => screen.getByRole("button", { name });

describe("new ticket", () => {
  it("logs hours on their own: saved, numbered, and nothing posts (A1)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="time-expense" />);
    pickStaff("Chinedu Okafor");
    fireEvent.change(screen.getByLabelText("Job / Project"), { target: { value: "job-1" } });
    // Picking the job fills its customer in (B2).
    await waitFor(() => expect((screen.getByLabelText("Customer to bill") as HTMLSelectElement).value).toBe("cus-1"));
    fireEvent.change(screen.getByLabelText("Billable Hours"), { target: { value: "6.5" } });
    fireEvent.click(button("Post Ticket"));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = lastPosted();
    expect(body).toMatchObject({ typeId: "time-expense", status: "Posted", counterparty: "Chinedu Okafor" });
    expect(body.details).toMatchObject({ hours: "6.5", jobId: "job-1", customerId: "cus-1", client: "Ikoyi Boutique Hotel" });
    expect(planOf(body)).toMatchObject({ kind: "skip" });
    expect(await screen.findByText(/Time only, so nothing posts to the books/)).toBeTruthy();
    expect(loadTransactions().find((t) => t.typeId === "time-expense")?.details?.hours).toBe("6.5");
  });

  it("lists every problem at once and sends nothing (A8)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="time-expense" />);
    fireEvent.click(button("Post Ticket"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Fix these 3 things first/);
    expect(alert.textContent).toMatch(/Pick the staff member/);
    expect(alert.textContent).toMatch(/Enter the hours worked, or add an expense line/);
    expect(alert.textContent).toMatch(/Pick the customer or job to bill/);
    expect(posted).toHaveLength(0);
  });

  it("offers expense accounts only, no stock search, one Total row, and plain labels (A4, A9, A10, C3, C4, C5)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="time-expense" />);
    fireEvent.click(await screen.findByRole("button", { name: /^Full Creation$/ }));
    const acct = screen.getByLabelText("Line 1 Account") as HTMLSelectElement;
    const codes = [...acct.options].map((o) => o.value.split(" ")[0]).filter((c): c is string => Boolean(c));
    // Expense accounts only (5xxx / 6xxx): never bank, receivables, payables or income.
    expect(codes).toEqual(expect.arrayContaining(["6130", "6180"]));
    expect(codes.every((c) => /^[56]/.test(c))).toBe(true);
    await waitFor(() => expect(acct.value).toBe("6180 Travel & Field Expenses"));
    expect(screen.queryByRole("button", { name: /Show stock items/ })).toBeNull();
    expect(screen.queryByLabelText("Transaction Status")).toBeNull();
    expect(screen.queryByText("Due / Target Date")).toBeNull();
    expect(screen.queryByText("Project / Job Name")).toBeNull();
    expect(screen.getByText("Expenses on this ticket")).toBeTruthy();
    expect(screen.getByLabelText("Ticket number")).toBeTruthy();
    expect(screen.queryByText("Subtotal:")).toBeNull();
    expect(screen.getByText("Total:")).toBeTruthy();
    expect([...(screen.getByLabelText("How was it paid?") as HTMLSelectElement).options].map((o) => o.value)).toEqual([
      TICKET_PAID_BY_LABELS.staff,
      TICKET_PAID_BY_LABELS.card,
      TICKET_PAID_BY_LABELS.cash,
    ]);
  });

  it("posts a company-card expense out of the bank, not as owed to staff (A3, A5)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="time-expense" />);
    pickStaff("Chinedu Okafor");
    fireEvent.change(screen.getByLabelText("Billable to Customer?"), { target: { value: "No — Internal Overhead" } });
    fireEvent.change(screen.getByLabelText("How was it paid?"), { target: { value: TICKET_PAID_BY_LABELS.card } });
    await waitFor(() => expect((screen.getByLabelText("Card paid from (bank account)") as HTMLSelectElement).value).toBe("1110"));
    fireEvent.change(screen.getByLabelText("Line 1 Description"), { target: { value: "Fuel for site van" } });
    fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: "8,250.75" } });
    expect(screen.getByText("Paid on company card")).toBeTruthy();
    fireEvent.click(button("Post Ticket"));
    await waitFor(() => expect(posted).toHaveLength(1));
    const plan = planOf(lastPosted());
    expect(plan.kind).toBe("post");
    if (plan.kind !== "post") return;
    expect(plan.lines.map((l) => [l.accountCode, l.debitKobo, l.creditKobo])).toEqual([
      ["6180", 825_075, 0],
      ["1110", 0, 825_075],
    ]);
  });

  it("submits for approval: saved as waiting, posts nothing; the maker can't approve it (B7)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="time-expense" />);
    pickStaff("Chinedu Okafor");
    fireEvent.change(screen.getByLabelText("Billable to Customer?"), { target: { value: "No — Internal Overhead" } });
    fireEvent.change(screen.getByLabelText("Line 1 Description"), { target: { value: "Hotel, Abuja" } });
    fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: "45000" } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/auth/session", expect.anything()));
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(button("Submit for approval"));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = lastPosted();
    expect(body.status).toBe("Pending");
    expect(body.details).toMatchObject({ approvalStage: "awaiting-approval", submittedById: "u-maker", submittedBy: "Ada Maker" });
    expect(planOf(body)).toMatchObject({ kind: "skip" });
  });
});

describe("saved tickets", () => {
  it("a waiting ticket is locked; another member approves and it posts (B7)", async () => {
    upsertTransaction(
      ticket({
        status: "Pending",
        details: { billableToClient: "No — Internal Overhead", approvalStage: "awaiting-approval", submittedById: "u-maker", submittedBy: "Ada Maker" },
      }),
    );
    sessionUser = { id: "u-checker", fullName: "Bola Checker" };
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="time-expense" recordId="tkt-1" />);
    expect(await screen.findByText(/Waiting for approval: submitted by Ada Maker/)).toBeTruthy();
    expect((screen.getByTestId("editor-fields") as HTMLFieldSetElement).disabled).toBe(true);
    expect(button("Send back to draft")).toBeTruthy();
    fireEvent.click(button("Approve & Post"));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(approvals).toHaveLength(1);
    const body = lastPosted();
    expect(body.status).toBe("Posted");
    expect(body.details?.approvalStage).toBeUndefined();
    expect(body.details).toMatchObject({ approvedBy: "Bola Checker", approvedById: "u-checker" });
    const plan = planOf(body);
    expect(plan.kind === "post" && plan.lines.map((l) => [l.accountCode, l.debitKobo, l.creditKobo])).toEqual([
      ["6180", 1_250_000, 0],
      ["2230", 0, 1_250_000],
    ]);
  });

  it("the member who submitted it is refused (B7)", async () => {
    upsertTransaction(
      ticket({ status: "Pending", details: { approvalStage: "awaiting-approval", submittedById: "u-maker", billableToClient: "No" } }),
    );
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="time-expense" recordId="tkt-1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Approve & Post" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/someone else has to approve it/);
    expect(posted).toHaveLength(0);
  });

  it("a posted ticket is read only with Void (no Remove), and can't be voided while billed (A2, B3)", async () => {
    upsertTransaction(ticket({ details: { billableToClient: "Yes", billedOnInvoiceId: "inv-9", billedOnInvoiceRef: "ITE-2026-009" } }));
    upsertTransaction({ ...ticket(), id: "inv-9", typeId: "invoice-time-expenses", reference: "ITE-2026-009" });
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="time-expense" recordId="tkt-1" />);
    expect(await screen.findByTestId("ticket-billed-on")).toBeTruthy();
    expect(screen.getByRole("link", { name: "ITE-2026-009" }).getAttribute("href")).toBe("/transactions/invoice-time-expenses/inv-9");
    expect((screen.getByTestId("editor-fields") as HTMLFieldSetElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    fireEvent.click(button("Void Ticket"));
    const reason = await screen.findByPlaceholderText("e.g. Claimed twice");
    fireEvent.change(reason, { target: { value: "Claimed twice" } });
    const confirm = screen.getAllByRole("button", { name: /Void/ }).pop()!;
    fireEvent.click(confirm);
    expect((await screen.findByRole("alert")).textContent).toMatch(/billed on ITE-2026-009/);
    expect(posted).toHaveLength(0);
  });

  it("voiding a posted ticket keeps it, marked Voided with the reason (A2)", async () => {
    upsertTransaction(ticket());
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="time-expense" recordId="tkt-1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Void Ticket" }));
    fireEvent.change(await screen.findByPlaceholderText("e.g. Claimed twice"), { target: { value: "Claimed twice" } });
    fireEvent.click(screen.getAllByRole("button", { name: /Void/ }).pop()!);
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(lastPosted()).toMatchObject({ status: "Voided", details: expect.objectContaining({ voidReason: "Claimed twice" }) });
    await waitFor(() => expect(loadTransactions().find((t) => t.id === "tkt-1")?.status).toBe("Voided"));
  });

  it("pays the staff member back for one or more claims from the bank (B6)", async () => {
    upsertTransaction(ticket());
    upsertTransaction(ticket({ id: "tkt-2", reference: "TKT-2026-002", date: "2026-12-03", amountNgn: 4_000, lineItems: [line({ unitPriceNgn: 4_000 })] }));
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="time-expense" recordId="tkt-1" />);
    expect(await screen.findByText(/₦12,500.00 on this ticket is still to pay back/)).toBeTruthy();
    fireEvent.click(button("Pay staff back"));
    fireEvent.click(screen.getByLabelText(/Pay back TKT-2026-002/));
    await waitFor(() => expect((document.getElementById("reimburse-from") as HTMLSelectElement).value).toBe("1110"));
    fireEvent.click(button(/Post payout of ₦16,500.00/));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = lastPosted();
    expect(body).toMatchObject({ typeId: "write-checks", counterparty: "Chinedu Okafor", amountNgn: 16_500, autoReference: true });
    const plan = planOf(body);
    expect(plan.kind === "post" && plan.lines.map((l) => [l.accountCode, l.debitKobo, l.creditKobo])).toEqual([
      ["2230", 1_250_000, 0],
      ["2230", 400_000, 0],
      ["1110", 0, 1_650_000],
    ]);
    expect(await screen.findByText(/Posted CHK-2026-009: Chinedu Okafor paid back for TKT-2026-001, TKT-2026-002/)).toBeTruthy();
    expect(await screen.findByText(/This ticket has been paid back in full/)).toBeTruthy();
  });
});
