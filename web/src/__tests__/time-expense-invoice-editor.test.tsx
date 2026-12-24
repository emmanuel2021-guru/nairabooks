import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { loadTransactions, resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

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

const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, posted: false }), { status: 200 }));

beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  upsertAdminRecord(
    rec({
      id: "cus-te",
      module: "customers",
      name: "Time Test Consulting",
      code: "CUS-970",
      details: {
        paymentTerms: "Net 30 Days",
        hourlyRate: "₦40,000",
        whtDeducted: "Pays in full — no WHT (individuals, small businesses)",
        creditLimit: "₦2,000,000",
        email: "ap@timetest.ng",
        paymentMethod: "Cheque",
      },
    }),
  );
  upsertTransaction({
    id: "tkt-1",
    typeId: "time-expense",
    reference: "TKT-2026-501",
    counterparty: "Chidi Okafor (Field Engineer)",
    date: "2026-10-17",
    status: "Open",
    amountNgn: 50000,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "Staff Reimbursement Claim",
    bankOrGlAccount: "",
    memo: "Time Test Consulting audit visit",
    lineItems: [{ id: "l1", description: "Taxi", accountCode: "6180", quantity: 1, unitPriceNgn: 50000, vatApplicable: false }],
    details: { billableToClient: "Yes — Billable to Client", hours: "3" },
  } as TransactionRecord);
});
afterEach(() => vi.unstubAllGlobals());

function pickCustomer(name: string) {
  fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: name } });
  fireEvent.click(screen.getByRole("option", { name: new RegExp(name) }));
}

describe("new time & expense invoice", () => {
  it("takes the customer's rate and WHT, shows their account, and bills a staff ticket once", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="invoice-time-expenses" />);
    await screen.findByTestId("tx-simple-pane");
    pickCustomer("Time Test Consulting");

    // Their hourly rate goes on the empty time line; they pay in full, so no WHT.
    await waitFor(() => expect((screen.getByLabelText("Line 1 Unit Price (NGN)") as HTMLInputElement).value).toBe("40,000"));
    expect((screen.getByLabelText("Withholding Tax (WHT) Rate") as HTMLSelectElement).value).toBe("0");
    expect(screen.getByTestId("customer-account-summary").textContent).toMatch(/₦2,000,000\.00/);

    // Time lines don't search stock; Item lines do.
    expect(screen.getByLabelText("Line 1 Description").getAttribute("role")).toBeNull();
    expect((screen.getByLabelText("Line 1 type") as HTMLSelectElement).value).toBe("time");

    // Bill the ticket: 3 hours at the customer's rate, and the taxi as a re-billed expense.
    fireEvent.click(screen.getByRole("button", { name: /Add billable time & expenses/i }));
    fireEvent.click(screen.getByLabelText(/TKT-2026-501/));
    fireEvent.click(screen.getByRole("button", { name: /Add 1 to invoice/i }));
    // The untouched starting line is replaced (its exit animation finishes first).
    await waitFor(() => expect(screen.getAllByLabelText("Line 1 Quantity")).toHaveLength(1));
    expect((screen.getByLabelText("Line 1 Quantity") as HTMLInputElement).value).toBe("3");
    expect((screen.getByLabelText("Line 2 type") as HTMLSelectElement).value).toBe("expense");
    expect((screen.getByLabelText("Line 2 Unit Price (NGN)") as HTMLInputElement).value).toBe("50,000");

    fireEvent.click(screen.getByRole("button", { name: /^Post Invoice$/ }));
    await waitFor(() => expect(loadTransactions().find((t) => t.id === "tkt-1")?.details?.billedOnInvoiceId).toBeTruthy());
    const invoice = loadTransactions().find((t) => t.typeId === "invoice-time-expenses" && t.counterparty === "Time Test Consulting");
    expect(invoice?.status).toBe("Posted");
    expect(invoice?.paymentMethod).toBe("Cheque");
    // The taxi is re-billed at cost: a pass-through cost, so only the hours carry VAT.
    expect((screen.queryByLabelText("Line 2 Apply 7.5% VAT") as HTMLInputElement | null)?.checked ?? false).toBe(false);
    expect(invoice?.amountNgn).toBe(3 * 40000 * 1.075 + 50000);
  });

  it("saves a draft, and Full mode is one page with the accounting preview folded away", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="invoice-time-expenses" />);
    await screen.findByTestId("tx-simple-pane");
    fireEvent.click(screen.getByRole("button", { name: /^Full Creation$/i }));
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByTestId("accounting-preview")).toBeTruthy();
    expect(screen.queryByLabelText("Expected Payment Method")).toBeNull();
    expect(screen.queryByLabelText("Status")).toBeNull();
    expect(screen.getByLabelText("Notes")).toBeTruthy();

    pickCustomer("Time Test Consulting");
    fireEvent.change(screen.getByLabelText("Line 1 Description"), { target: { value: "Advisory hours" } });
    fireEvent.click(screen.getByRole("button", { name: /Save as Draft/i }));
    await waitFor(() =>
      expect(loadTransactions().find((t) => t.typeId === "invoice-time-expenses" && t.counterparty === "Time Test Consulting")?.status).toBe("Draft"),
    );
  });

  it("refuses a work period that ends before it starts", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="invoice-time-expenses" />);
    await screen.findByTestId("tx-simple-pane");
    pickCustomer("Time Test Consulting");
    fireEvent.change(screen.getByLabelText("Line 1 Description"), { target: { value: "Advisory hours" } });
    fireEvent.change(screen.getByLabelText("Work Period From"), { target: { value: "2026-11-15" } });
    fireEvent.change(screen.getByLabelText("Work Period To"), { target: { value: "2026-11-01" } });
    fireEvent.click(screen.getByRole("button", { name: /^Post Invoice$/ }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/work period ends before it starts/);
  });
});
