import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import {
  findTransactionById,
  resetTransactionsStore,
  upsertTransaction,
} from "@/components/transactions/transactions-store";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { stockMovementsFor } from "@/lib/posting-rules";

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
      id: "cus-q",
      module: "customers",
      name: "Quote Test Hotel",
      code: "CUS-950",
      details: { paymentTerms: "Net 30 Days", pricingLevel: "Corporate Tier A", salesGlAccount: "4100 — Product Sales" },
    }),
  );
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const today = () => (screen.getByLabelText("Quote Date") as HTMLInputElement).value;
const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const save = () => fireEvent.click(screen.getByRole("button", { name: /Save Quote \/ Order/i }));
function pickCustomer(name: string) {
  fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: name } });
  fireEvent.click(screen.getByRole("option", { name: new RegExp(name) }));
}

describe("new quote / sales order", () => {
  it("starts Open, valid for 30 days, with quote labels and status/type in Simple mode", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="quotes-sales-orders" />);
    await screen.findByTestId("tx-simple-pane");

    const status = screen.getByLabelText("Status") as HTMLSelectElement;
    expect(status.value).toBe("Open");
    expect([...status.options].map((o) => o.textContent)).toEqual([
      "Draft — not sent yet",
      "Open — sent to customer",
      "Accepted — awaiting invoice",
      "Closed — invoiced",
      "Declined / cancelled",
    ]);
    expect((screen.getByLabelText("Document Type") as HTMLSelectElement).value).toBe("Quote — Convert to Invoice");
    expect((screen.getByLabelText("Quote Valid Until") as HTMLInputElement).value).toBe(addDays(today(), 30));
    expect(screen.getByText(/Nothing counts toward the job's profit until it is invoiced/)).toBeTruthy();

    // Picking a Net 30 customer doesn't turn the expiry into a payment due date.
    pickCustomer("Quote Test Hotel");
    expect((screen.getByLabelText("Quote Valid Until") as HTMLInputElement).value).toBe(addDays(today(), 30));

    fireEvent.click(screen.getByRole("button", { name: /^Full Creation$/i }));
    fireEvent.click(screen.getByRole("tab", { name: /Settlement & Notes/i }));
    expect(screen.queryByLabelText("Due / Target Date")).toBeNull();
  });

  it("warns about a pricing level with no tier and a sales account missing from the chart", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="quotes-sales-orders" />);
    await screen.findByTestId("tx-simple-pane");
    pickCustomer("Quote Test Hotel");
    expect(screen.getByTestId("pricing-level-ignored").textContent).toMatch(/Corporate Tier A/);
    expect(screen.getByTestId("missing-income-account").textContent).toMatch(/4100 — Product Sales/);
  });

  it("offers only income accounts on its lines and shows that nothing posts", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="quotes-sales-orders" />);
    await screen.findByTestId("tx-simple-pane");
    fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: "1000" } });
    fireEvent.click(screen.getByRole("button", { name: /^Full Creation$/i }));

    const account = screen.getByLabelText("Line 1 Account") as HTMLSelectElement;
    const codes = [...account.options].map((o) => o.value).filter(Boolean);
    expect(codes.length).toBeGreaterThan(0);
    for (const code of codes) expect(code).toMatch(/^4/);

    fireEvent.click(screen.getByRole("tab", { name: /Tax & Accounting/i }));
    const preview = screen.getByTestId("non-posting-preview");
    expect(preview.textContent).toMatch(/Ledger impact: none/);
    expect(within(preview).getByText("DR Trade receivables")).toBeTruthy();
    expect(within(preview).getByText("CR Output VAT (7.5%)")).toBeTruthy();
    expect(screen.queryByText(/Automatic Double-Entry Impact Preview/)).toBeNull();
  });

  it("allows part quantities and keeps prices to the kobo", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="quotes-sales-orders" />);
    await screen.findByTestId("tx-simple-pane");
    fireEvent.change(screen.getByLabelText("Line 1 Quantity"), { target: { value: "0.5" } });
    fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: "1000.555" } });
    expect((screen.getByLabelText("Line 1 Quantity") as HTMLInputElement).value).toBe("0.5");
    // Money boxes take at most two decimal places: a third digit is not accepted.
    expect((screen.getByLabelText("Line 1 Unit Price (NGN)") as HTMLInputElement).value).toBe("1,000.55");
    expect(screen.getByText("Subtotal:").parentElement!.textContent).toMatch(/₦500\.28/);
  });

  it("won't save without a customer, a priced line, a quantity, or with an expiry before the quote date", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="quotes-sales-orders" />);
    await screen.findByTestId("tx-simple-pane");

    save();
    expect((await screen.findByRole("alert")).textContent).toMatch(/Pick the customer \/ prospect/);

    pickCustomer("Quote Test Hotel");
    save();
    expect((await screen.findByRole("alert")).textContent).toMatch(/at least one line with a quantity and a price/);

    fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: "2000" } });
    fireEvent.change(screen.getByLabelText("Line 1 Quantity"), { target: { value: "0" } });
    save();
    expect((await screen.findByRole("alert")).textContent).toMatch(/Line 1 has a price but no quantity/);

    fireEvent.change(screen.getByLabelText("Line 1 Quantity"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Quote Valid Until"), { target: { value: addDays(today(), -1) } });
    save();
    expect((await screen.findByRole("alert")).textContent).toMatch(/can't be before the quote date/);
    expect((fetchMock.mock.calls as unknown as [string, RequestInit?][]).filter(([, init]) => init?.method === "POST")).toHaveLength(0);
  });
});

describe("convert a quote to an invoice", () => {
  const quote: TransactionRecord = {
    id: "tx-quote-1",
    typeId: "quotes-sales-orders",
    reference: "QUO-2026-900",
    counterparty: "Quote Test Hotel",
    counterpartyId: "cus-q",
    date: "2026-12-01",
    dueDate: "2026-12-31",
    status: "Pending",
    amountNgn: 10750,
    vatAmountNgn: 750,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "Confirmed Sales Order",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [
      { id: "l1", description: "Fit-out labour", accountCode: "", quantity: 2, unitPriceNgn: 5000, vatApplicable: true, selected: true },
    ],
    details: { validUntil: "2026-12-31" },
  } as TransactionRecord;

  it("links from a saved quote, fills a new invoice from it, and closes the quote when the invoice is saved", async () => {
    upsertTransaction(quote);
    const { unmount } = render(
      <TransactionRecordEditorWorkspace mode="edit" typeId="quotes-sales-orders" recordId="tx-quote-1" />,
    );
    const link = await screen.findByRole("link", { name: /Convert to Invoice/i });
    expect(link.getAttribute("href")).toBe("/transactions/sales-invoicing/new?fromQuote=tx-quote-1");
    unmount();

    window.history.replaceState(null, "", "/transactions/sales-invoicing/new?fromQuote=tx-quote-1");
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    expect((await screen.findByTestId("from-quote-note")).textContent).toMatch(/QUO-2026-900/);
    expect((document.getElementById("tx-counterparty") as HTMLInputElement).value).toBe("Quote Test Hotel");
    // The blank starting row may still be leaving (exit animation), so read the newest one.
    expect((screen.getAllByLabelText("Line 1 Description").at(-1) as HTMLInputElement).value).toBe("Fit-out labour");
    expect(screen.getByText("Subtotal:").parentElement!.textContent).toMatch(/₦10,000\.00/);

    fireEvent.click(screen.getByRole("button", { name: /Post Sales Invoice/i }));
    await screen.findByText(/Posted .* for Quote Test Hotel/i);
    const closed = findTransactionById("tx-quote-1")!;
    expect(closed.status).toBe("Posted");
    expect(closed.details?.convertedToInvoice).toMatch(/^INV-/);
  });
});

describe("stock on a zero-quantity line", () => {
  it("moves nothing", () => {
    const item = { id: "it-1", code: "SKU-1", name: "Thing", details: { itemType: "Stock Item" } };
    const moves = stockMovementsFor(
      {
        typeId: "sales-invoicing",
        reference: "INV-1",
        date: "2026-12-01",
        status: "Posted",
        lineItems: [{ itemId: "it-1", quantity: 0, unitPriceNgn: 0 }],
      } as never,
      [item] as never,
    );
    expect(moves).toEqual([]);
  });
});
