/**
 * The time & expense invoice page: line types keep the right income account, drafts can be
 * saved again, posted invoices are locked and voided (not deleted), and invoices can repeat.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import {
  findTransactionById,
  loadTransactions,
  resetTransactionsStore,
  upsertTransaction,
} from "@/components/transactions/transactions-store";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";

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

const account = (code: string, name: string) =>
  rec({ id: `acc-${code}`, module: "accounts", code, name, category: "Revenue" } as Partial<AdminRecord> &
    Pick<AdminRecord, "id" | "module" | "name" | "code">);

/** What the server was sent, by method. */
const posted: Record<string, unknown>[] = [];
const deleted: string[] = [];
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (String(url).startsWith("/api/transactions") && init?.method === "POST") {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    posted.push(body);
    const posts = body.status !== "Draft" && body.status !== "Voided";
    return new Response(
      JSON.stringify(posts ? { posted: true, voucherId: "v1", voucherNumber: "JV-2026-0100", reference: body.reference } : { posted: false, reference: body.reference }),
      { status: 200 },
    );
  }
  if (String(url).startsWith("/api/transactions") && init?.method === "DELETE") {
    deleted.push(String(url));
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }
  return new Response("{}", { status: 404 });
});

function line(partial: Partial<TransactionLineItem> = {}): TransactionLineItem {
  return {
    id: "l1",
    description: "Advisory hours",
    accountCode: "4020 Consulting Revenue",
    quantity: 3,
    unitPriceNgn: 40000,
    vatApplicable: true,
    lineKind: "time",
    ...partial,
  };
}

function invoice(partial: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id: "inv-te-1",
    typeId: "invoice-time-expenses",
    reference: "ITE-2026-010",
    counterparty: "Time Test Consulting",
    date: "2026-12-01",
    dueDate: "2026-12-31",
    status: "Posted",
    amountNgn: 129000,
    vatAmountNgn: 9000,
    whtRatePct: 5,
    whtAmountNgn: 6000,
    paymentMethod: "NIP Bank Transfer",
    bankOrGlAccount: "1200 Trade Receivables",
    memo: "",
    lineItems: [line()],
    details: { paymentTerms: "Net 30 Days" },
    ...partial,
  };
}

beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  posted.length = 0;
  deleted.length = 0;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/transactions/invoice-time-expenses/new");
  upsertAdminRecord(account("4010", "Retail & Online Sales Revenue"));
  upsertAdminRecord(account("4020", "Consulting Revenue"));
  upsertAdminRecord(account("4025", "Reimbursed Expenses"));
  upsertAdminRecord(
    rec({
      id: "cus-te",
      module: "customers",
      name: "Time Test Consulting",
      code: "CUS-970",
      details: { paymentTerms: "Net 30 Days", email: "ap@timetest.ng" },
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

function pickCustomer(name: string) {
  fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: name } });
  fireEvent.click(screen.getByRole("option", { name: new RegExp(name) }));
}

describe("time & expense invoice: lines", () => {
  it("keeps time on the consulting account and sends re-billed costs to recharges, without VAT (A1, B3, C2)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="invoice-time-expenses" />);
    fireEvent.click(await screen.findByRole("button", { name: /^Full Creation$/ }));
    const kind = () => screen.getByLabelText("Line 1 type") as HTMLSelectElement;
    const acct = () => screen.getByLabelText("Line 1 Account") as HTMLSelectElement;
    const vat = () => screen.getByLabelText("Line 1 Apply 7.5% VAT") as HTMLInputElement;
    await waitFor(() => expect(acct().value).toBe("4020 Consulting Revenue"));
    // The account list has no "automatic" blank choice once an account is picked.
    expect([...acct().options].map((o) => o.value)).not.toContain("");

    fireEvent.change(kind(), { target: { value: "expense" } });
    expect(acct().value).toBe("4025 Reimbursed Expenses");
    expect(vat().checked).toBe(false);

    fireEvent.change(kind(), { target: { value: "time" } });
    expect(acct().value).toBe("4020 Consulting Revenue");
    expect(vat().checked).toBe(true);
  });
});

describe("time & expense invoice: saving and posting", () => {
  it("posts with a plain message, and the saved record carries the right totals (A5)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="invoice-time-expenses" />);
    await screen.findByTestId("tx-simple-pane");
    pickCustomer("Time Test Consulting");
    fireEvent.change(screen.getByLabelText("Line 1 Description"), { target: { value: "Advisory" } });
    fireEvent.change(screen.getByLabelText("Line 1 Quantity"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: "40000" } });
    fireEvent.blur(screen.getByLabelText("Line 1 Unit Price (NGN)"));
    fireEvent.click(screen.getByRole("button", { name: /^Post Invoice$/ }));

    await screen.findByText(/^Posted ITE-2026-\d{3} for Time Test Consulting \(₦129,000\.00\)\./);
    const saved = loadTransactions().find((t) => t.typeId === "invoice-time-expenses")!;
    expect(saved).toMatchObject({ status: "Posted", amountNgn: 129000, vatAmountNgn: 9000, whtAmountNgn: 6000, isPostedToLedger: true });
    expect(posted.at(-1)).toMatchObject({ status: "Posted" });
  });

  it("shows the error where it can be seen, and focuses it (A4)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="invoice-time-expenses" />);
    await screen.findByTestId("tx-simple-pane");
    fireEvent.click(screen.getByRole("button", { name: /^Post Invoice$/ }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Pick the client \/ customer/);
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect(posted).toHaveLength(0);
  });

  it("a saved draft can be saved again as a draft, or removed after confirming (A2, A3, C1)", async () => {
    upsertTransaction(invoice({ status: "Draft", isPostedToLedger: false }));
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="invoice-time-expenses" recordId="inv-te-1" />);
    await screen.findByTestId("tx-full-pane");
    // No status picker: the buttons decide.
    expect(document.getElementById("tx-status")).toBeNull();

    fireEvent.change(screen.getByLabelText("Line 1 Quantity"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: /^Save as Draft$/ }));
    await screen.findByText(/Saved ITE-2026-010 as a draft/);
    expect(findTransactionById("inv-te-1")).toMatchObject({ status: "Draft" });
    expect(findTransactionById("inv-te-1")!.lineItems[0]!.quantity).toBe(4);

    fireEvent.click(screen.getByRole("button", { name: /^Remove Draft$/ }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /^Remove draft$/ }));
    await waitFor(() => expect(findTransactionById("inv-te-1")).toBeUndefined());
    expect(deleted).toEqual(["/api/transactions?id=inv-te-1"]);
  });

  it("keeps a document when the server refuses to remove it (A2)", async () => {
    fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify({ message: "The period is closed." }), { status: 409 }));
    upsertTransaction(invoice({ status: "Draft" }));
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="invoice-time-expenses" recordId="inv-te-1" />);
    fireEvent.click(await screen.findByRole("button", { name: /^Remove Draft$/ }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: /^Remove draft$/ }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/ITE-2026-010 wasn't removed: The period is closed\./);
    expect(findTransactionById("inv-te-1")).toBeDefined();
  });
});

describe("time & expense invoice: posted invoices", () => {
  it("are read only, with Void in place of Remove, and voiding keeps the record (A2, B5)", async () => {
    upsertTransaction(invoice({ isPostedToLedger: true }));
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="invoice-time-expenses" recordId="inv-te-1" />);
    await screen.findByTestId("tx-full-pane");

    expect(screen.getByTestId("locked-note").textContent).toMatch(/This invoice is posted, so it can't be changed/);
    expect((screen.getByTestId("editor-fields") as HTMLFieldSetElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: /^Remove$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Save Changes|Save Time/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Copy to a new invoice/ }).getAttribute("href")).toBe(
      "/transactions/invoice-time-expenses/new?copyFrom=inv-te-1",
    );

    fireEvent.click(screen.getByRole("button", { name: /^Void Invoice$/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toMatch(/Time Test Consulting no longer owes it/);
    fireEvent.click(within(dialog).getByRole("button", { name: /^Void invoice$/ }));

    await screen.findByText(/Voided ITE-2026-010\. Its ledger entry was reversed; the invoice stays in the list/);
    expect(findTransactionById("inv-te-1")).toMatchObject({ status: "Voided" });
    expect(posted.at(-1)).toMatchObject({ id: "inv-te-1", status: "Voided" });
    expect(deleted).toHaveLength(0);
  });

  it("can't be voided while a receipt has paid them", async () => {
    upsertTransaction(invoice({ isPostedToLedger: true }));
    upsertTransaction(
      invoice({
        id: "rec-1",
        typeId: "receive-money",
        reference: "REC-2026-009",
        lineItems: [line({ linkedTxId: "inv-te-1", entryKind: "invoice-link" })],
      }),
    );
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="invoice-time-expenses" recordId="inv-te-1" />);
    fireEvent.click(await screen.findByRole("button", { name: /^Void Invoice$/ }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: /^Void invoice$/ }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/paid .* by REC-2026-009\. Void that receipt first/);
    expect(findTransactionById("inv-te-1")).toMatchObject({ status: "Posted" });
    expect(posted).toHaveLength(0);
  });
});

describe("time & expense invoice: repeating (B6)", () => {
  it("a monthly invoice offers the next one, which opens dated a month on", async () => {
    upsertTransaction(
      invoice({
        isPostedToLedger: true,
        details: { paymentTerms: "Net 30 Days", repeatEvery: "Monthly", periodFrom: "2026-12-01", periodTo: "2026-12-31" },
      }),
    );
    const { unmount } = render(<TransactionRecordEditorWorkspace mode="edit" typeId="invoice-time-expenses" recordId="inv-te-1" />);
    const next = await screen.findByTestId("repeat-next-invoice");
    expect(next.textContent).toBe("Create next invoice (01/01/2027)");
    expect(next.getAttribute("href")).toBe("/transactions/invoice-time-expenses/new?repeatFrom=inv-te-1");
    unmount();

    window.history.replaceState(null, "", "/transactions/invoice-time-expenses/new?repeatFrom=inv-te-1");
    render(<TransactionRecordEditorWorkspace mode="create" typeId="invoice-time-expenses" />);
    expect((await screen.findByTestId("copied-from-note")).textContent).toMatch(/next invoice after ITE-2026-010/);
    expect((document.getElementById("tx-date") as HTMLInputElement).value).toBe("2027-01-01");
    expect((document.getElementById("tx-counterparty") as HTMLInputElement).value).toBe("Time Test Consulting");
    expect(screen.getByTestId("simple-due-date").textContent).toBe("31/01/2027");
    // The copied line replaces the blank one (its exit animation finishes first).
    await waitFor(() => expect(screen.getAllByLabelText("Line 1 Unit Price (NGN)")).toHaveLength(1));
    expect((screen.getByLabelText("Line 1 Unit Price (NGN)") as HTMLInputElement).value).toBe("40,000");

    fireEvent.click(screen.getByRole("button", { name: /^Post Invoice$/ }));
    await screen.findByText(/^Posted ITE-2027-/); // numbered in the year it is dated
    const raised = loadTransactions().find((t) => t.id !== "inv-te-1" && t.typeId === "invoice-time-expenses")!;
    expect(raised.details).toMatchObject({ repeatedFromId: "inv-te-1", periodFrom: "2027-01-01", periodTo: "2027-01-31" });
  });
});
