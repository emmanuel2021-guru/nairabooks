/**
 * The Select for Payment page, driven like a user: one layout with no status picker, picking
 * unpaid bills from several suppliers, part-paying, holding back WHT, choosing the bank, paying
 * through the server's approval check (or waiting for approval), marking a scheduled run paid,
 * and the journal the saved run posts.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { loadTransactions, resetTransactionsStore, saveTransactions } from "@/components/transactions/transactions-store";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { buildPostingPlan, isPostingTransaction, type PostingChartAccount } from "@/lib/posting-rules";
import { openPayablesAllSuppliers } from "@/components/reports/ledger-report-rows";

function rec(partial: Partial<AdminRecord> & Pick<AdminRecord, "id" | "module" | "name" | "code">): AdminRecord {
  return {
    category: "Standard",
    primaryMetricLabel: "Balance",
    primaryMetricValue: "₦0.00",
    contactOrNote: "",
    isActive: true,
    details: {},
    ...partial,
  } as AdminRecord;
}
const chartAccount = (code: string, name: string, ifrsElement: string) =>
  rec({ id: `acct-${code}`, module: "accounts", name, code, details: {}, ifrsElement } as Partial<AdminRecord> & Pick<AdminRecord, "id" | "module" | "name" | "code">);

const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1130", name: "GTBank Operations Account", category: "ASSET" },
  { code: "2110", name: "Trade Accounts Payable", category: "LIABILITY" },
  { code: "2220", name: "WHT Payable", category: "LIABILITY" },
];

const billTx = (p: Partial<TransactionRecord> & Pick<TransactionRecord, "id" | "reference" | "counterparty">): TransactionRecord => ({
  typeId: "bills",
  date: "2026-11-20",
  dueDate: "2026-12-10",
  status: "Posted",
  amountNgn: 107_500,
  vatAmountNgn: 7_500,
  whtRatePct: 0,
  whtAmountNgn: 0,
  paymentMethod: "",
  bankOrGlAccount: "",
  memo: "",
  lineItems: [{ id: "l1", description: "Diesel", accountCode: "6130", quantity: 1, unitPriceNgn: 100_000, vatApplicable: true }],
  ...p,
});

const DIESEL_BILL = billTx({ id: "bill-diesel", reference: "BIL-2026-011", counterparty: "Eko Diesel & Haulage Ltd" });
const PACK_BILL = billTx({
  id: "bill-pack",
  reference: "BIL-2026-012",
  counterparty: "Surulere Print Works",
  dueDate: "2027-01-15",
  amountNgn: 53_750,
  vatAmountNgn: 3_750,
  lineItems: [{ id: "l1", description: "Cartons", accountCode: "6130", quantity: 1, unitPriceNgn: 50_000, vatApplicable: true }],
});

const posted: Record<string, unknown>[] = [];
let approve: "ok" | "limit" = "ok";
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  const u = String(url);
  if (u === "/api/auth/session") return new Response(JSON.stringify({ user: { id: "u-ada", fullName: "Ada Obi" } }), { status: 200 });
  if (u === "/api/payment-runs/approve") {
    return approve === "ok"
      ? new Response(JSON.stringify({ approvedBy: "Ada Obi", approvedById: "u-ada", approvedAt: "2026-12-22T10:00:00.000Z", selfApproved: true }), { status: 200 })
      : new Response(JSON.stringify({ code: "APPROVAL_LIMIT_EXCEEDED", message: "This run pays out ₦112,500.00, above your ₦50,000.00 approval limit. It is waiting for someone with a higher limit to approve it." }), { status: 403 });
  }
  if (u.startsWith("/api/transactions") && method === "POST") {
    const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
    posted.push(body);
    const posts = body.status === "Posted";
    return new Response(JSON.stringify({ ok: true, posted: posts, reference: body.reference, ...(posts ? { voucherId: "v-1", voucherNumber: "JV-9" } : {}) }), { status: posts ? 201 : 200 });
  }
  return new Response("{}", { status: 404 });
});

beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  posted.length = 0;
  approve = "ok";
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/transactions/select-for-payment/new");
  upsertAdminRecord(chartAccount("1110", "Zenith Bank Operating Account", "Assets"));
  upsertAdminRecord(chartAccount("1130", "GTBank Operations Account", "Assets"));
  upsertAdminRecord(chartAccount("2110", "Trade Accounts Payable", "Liabilities"));
  upsertAdminRecord(chartAccount("2220", "WHT Payable", "Liabilities"));
  upsertAdminRecord(
    rec({ id: "v1", module: "vendors", name: "Eko Diesel & Haulage Ltd", code: "VND-201", details: { remitBankName: "Zenith Bank PLC", remitAccountNumber: "1018492011" } }),
  );
  upsertAdminRecord(rec({ id: "v2", module: "vendors", name: "Surulere Print Works", code: "VND-209", details: {} }));
  saveTransactions([DIESEL_BILL, PACK_BILL]);
});
afterEach(() => vi.unstubAllGlobals());

const runs = () => loadTransactions().filter((t) => t.typeId === "select-for-payment");
const lastPosted = () => posted[posted.length - 1] as unknown as TransactionRecord;

async function addBothBills() {
  fireEvent.click(await screen.findByRole("button", { name: /Add bill BIL-2026-011 from Eko Diesel/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Add bill BIL-2026-012 from Surulere Print Works/ }));
}

describe("new payment run", () => {
  it("is one page with its own buttons: no status picker, Simple/Full switch, due date or name chips (A4, C1, C2, C4)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="select-for-payment" />);
    expect(await screen.findByRole("button", { name: "Pay now" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save as draft" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Schedule for payment date" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Schedule Payment Run/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save & New" })).toBeNull();
    expect(screen.queryByLabelText(/Transaction Status/)).toBeNull();
    expect(screen.queryByTestId("tx-creation-mode-toggle")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByLabelText(/Due \/ Target Date/)).toBeNull();
    expect(screen.queryByText(/\+ Eko Diesel/)).toBeNull();
    expect(screen.getByLabelText("Run name (optional)")).toBeTruthy();
    expect(screen.getByLabelText("Payment date")).toBeTruthy();
  });

  it("refuses to pay nothing, and refuses more than a bill still owes (A3)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="select-for-payment" />);
    fireEvent.click(await screen.findByRole("button", { name: "Pay now" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Tick at least one unpaid bill to pay/);
    await addBothBills();
    fireEvent.change(screen.getByLabelText("Amount to pay on BIL-2026-012"), { target: { value: "60000" } });
    fireEvent.click(screen.getByRole("button", { name: "Pay now" }));
    await waitFor(() =>
      expect(screen.getAllByRole("alert").some((a) => /₦60,000.00 is more than the ₦53,750.00 still owed/.test(a.textContent ?? ""))).toBe(true),
    );
    expect(posted).toHaveLength(0);
  });

  it("filters bills by supplier and shows each supplier's bank details, or that they are missing (B1, B6)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="select-for-payment" />);
    await screen.findByRole("button", { name: /Add bill BIL-2026-011/ });
    fireEvent.change(screen.getByLabelText("Supplier"), { target: { value: "Surulere Print Works" } });
    expect(screen.queryByRole("button", { name: /Add bill BIL-2026-011/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Add all 1 shown/ }));
    fireEvent.change(screen.getByLabelText("Supplier"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Add bill BIL-2026-011/ }));
    const groups = screen.getAllByTestId("run-supplier");
    expect(within(groups[0]!).getByText("Surulere Print Works")).toBeTruthy();
    expect(within(groups[0]!).getByText(/No bank details/)).toBeTruthy();
    expect(within(groups[1]!).getByText("Zenith Bank PLC · 1018492011")).toBeTruthy();
  });

  it("pays two suppliers from the chosen bank, part-pays one, holds back WHT, and posts one bank line per supplier (A1, A2, B2)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="select-for-payment" />);
    await addBothBills();
    fireEvent.change(screen.getByLabelText("Bank account the run is paid from"), { target: { value: "1130" } });
    fireEvent.change(screen.getByLabelText("Amount to pay on BIL-2026-012"), { target: { value: "10000" } });
    fireEvent.change(screen.getByLabelText("WHT to hold back on BIL-2026-011"), { target: { value: "5" } });
    const totals = screen.getByTestId("run-totals");
    expect(within(totals).getByText("₦117,500.00")).toBeTruthy(); // cleared off bills
    expect(within(totals).getByText("₦5,000.00")).toBeTruthy(); // 5% of ₦100,000 before VAT
    expect(within(totals).getByText("₦112,500.00")).toBeTruthy(); // leaves the bank

    fireEvent.click(screen.getByRole("button", { name: "Pay now" }));
    await waitFor(() => expect(posted.length).toBe(1));
    const saved = lastPosted();
    expect(saved).toMatchObject({ status: "Posted", amountNgn: 117_500, whtAmountNgn: 5_000, counterparty: "Supplier payment run" });
    expect(saved.details).toMatchObject({ payFromAccountCode: "1130", approvedBy: "Ada Obi", preparedById: "u-ada" });
    expect(saved.details?.runStage).toBeUndefined();
    expect(saved.lineItems.map((l) => [l.linkedTxId, l.supplier, l.unitPriceNgn, l.whtRatePct ?? 0])).toEqual([
      ["bill-diesel", "Eko Diesel & Haulage Ltd", 107_500, 5],
      ["bill-pack", "Surulere Print Works", 10_000, 0],
    ]);

    const plan = buildPostingPlan(saved, { chart: CHART });
    expect(plan.kind === "post" && plan.lines.map((l) => [l.accountCode, l.debitKobo / 100, l.creditKobo / 100])).toEqual([
      ["2110", 107_500, 0],
      ["2110", 10_000, 0],
      ["1130", 0, 102_500],
      ["2220", 0, 5_000],
      ["1130", 0, 10_000],
    ]);
    // The bills are settled: Eko's in full, Ikeja's part-paid.
    await waitFor(() => expect(runs()).toHaveLength(1));
    const open = openPayablesAllSuppliers();
    expect(open.map((b) => [b.reference, b.outstandingNgn])).toEqual([["BIL-2026-012", 43_750]]);
  });

  it("waits for approval when the run is above the member's limit, and doesn't post (B5)", async () => {
    approve = "limit";
    render(<TransactionRecordEditorWorkspace mode="create" typeId="select-for-payment" />);
    await addBothBills();
    fireEvent.click(screen.getByRole("button", { name: "Pay now" }));
    await waitFor(() => expect(posted.length).toBe(1));
    const saved = lastPosted();
    expect(saved.status).toBe("Pending");
    expect(saved.details?.runStage).toBe("awaiting-approval");
    expect(saved.details?.approvedBy).toBeUndefined();
    expect(isPostingTransaction(saved)).toBe(false);
    expect(await screen.findByText(/waiting for someone with a higher limit/)).toBeTruthy();
  });

  it("saves a draft without asking for approval or posting", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="select-for-payment" />);
    await addBothBills();
    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    await waitFor(() => expect(posted.length).toBe(1));
    expect(lastPosted().status).toBe("Draft");
    expect(fetchMock.mock.calls.some(([u]) => String(u) === "/api/payment-runs/approve")).toBe(false);
  });
});

describe("saved payment run", () => {
  const scheduled = (): TransactionRecord => ({
    id: "run-sched",
    typeId: "select-for-payment",
    reference: "RUN-2026-007",
    counterparty: "Friday supplier payments",
    date: "2026-12-22",
    dueDate: "2026-12-22",
    status: "Pending",
    amountNgn: 107_500,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "Batch NIP Payout",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [
      {
        id: "r1",
        description: "BIL-2026-011 · Eko Diesel & Haulage Ltd",
        accountCode: "",
        quantity: 1,
        unitPriceNgn: 107_500,
        vatApplicable: false,
        selected: true,
        entryKind: "invoice-link",
        linkedTxId: "bill-diesel",
        supplier: "Eko Diesel & Haulage Ltd",
      },
    ],
    details: { runStage: "scheduled", payFromAccountCode: "1110", approvedBy: "Ada Obi", approvedById: "u-ada", approvedAt: "2026-12-21T10:00:00.000Z" },
  });

  it("keeps the lines locked once scheduled, keeps an older payment method, and marks it paid without a second approval (A5, A6)", async () => {
    saveTransactions([DIESEL_BILL, PACK_BILL, scheduled()]);
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="select-for-payment" recordId="run-sched" />);
    const markPaid = await screen.findByRole("button", { name: "Mark as paid" });
    expect(screen.getByRole("button", { name: "Back to draft" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel run" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Unpaid supplier bills" })).toBeNull();
    expect((screen.getByLabelText("Amount to pay on BIL-2026-011") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText("How it is paid") as HTMLSelectElement).value).toBe("Batch NIP Payout");
    expect(screen.getByTestId("run-approval").textContent).toMatch(/Approved by Ada Obi/);

    fireEvent.click(markPaid);
    await waitFor(() => expect(posted.length).toBe(1));
    expect(lastPosted()).toMatchObject({ status: "Posted", paymentMethod: "Batch NIP Payout" });
    expect(lastPosted().details).toMatchObject({ approvedBy: "Ada Obi" });
    expect(lastPosted().details?.runStage).toBeUndefined();
    expect(fetchMock.mock.calls.some(([u]) => String(u) === "/api/payment-runs/approve")).toBe(false);
  });

  it("is read only once paid, with Void in place of the save buttons", async () => {
    saveTransactions([DIESEL_BILL, PACK_BILL, { ...scheduled(), status: "Posted", details: { payFromAccountCode: "1110" } }]);
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="select-for-payment" recordId="run-sched" />);
    expect(await screen.findByRole("button", { name: "Void Payment Run" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Mark as paid" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    expect(screen.getByTestId("locked-note")).toBeTruthy();
  });
});
