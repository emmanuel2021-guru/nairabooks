import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";

import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { loadTransactions, resetTransactionsStore } from "@/components/transactions/transactions-store";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";

/** Types the item's code in a line's description box and picks it from the stock list. */
function pickStock(lineLabel: string, code: string) {
  fireEvent.change(screen.getByLabelText(`${lineLabel} Description`), { target: { value: code } });
  fireEvent.click(screen.getByRole("option", { name: new RegExp(code) }));
}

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
    rec({ id: "cus-inv", module: "customers", name: "Invoice Test Hotel", code: "CUS-960", details: { paymentTerms: "Net 30 Days" } }),
  );
  upsertAdminRecord(
    rec({
      id: "inv-short",
      module: "inventory",
      name: "Solar Panel 400W",
      code: "SKU-960",
      primaryMetricValue: "3 units",
      details: { itemClass: "Stock Item", qtyOnHand: "3", priceLevel1: "50000" },
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

// Opening the page also asks which number is next; only a POST saves anything.
const posts = () => (fetchMock.mock.calls as unknown as [string, RequestInit?][]).filter(([, init]) => init?.method === "POST");
const post = () => fireEvent.click(screen.getByRole("button", { name: /Post Sales Invoice/i }));
const alertText = async () => (await screen.findByRole("alert")).textContent ?? "";
function pickCustomer(name: string) {
  fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: name } });
  fireEvent.click(screen.getByRole("option", { name: new RegExp(name) }));
}
function priceLine1(description: string, price: string) {
  fireEvent.change(screen.getByLabelText("Line 1 Description"), { target: { value: description } });
  fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: price } });
}

/** A press as a finger or mouse makes it: pointer down, focus (first time), then the click. */
function tap(el: HTMLElement) {
  fireEvent.pointerDown(el);
  if (el instanceof HTMLInputElement) act(() => el.focus());
  fireEvent.click(el);
}

describe("new sales invoice", () => {
  it("the customer list opens with one tap and closes with the next, or a tap elsewhere", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    const box = document.getElementById("tx-counterparty") as HTMLInputElement;
    const arrow = screen.getByRole("button", { name: "Show the list of names" });
    const isOpen = () => screen.queryByRole("listbox") !== null;

    tap(box);
    expect(isOpen()).toBe(true);
    tap(box);
    expect(isOpen()).toBe(false);
    tap(box);
    expect(isOpen()).toBe(true);
    tap(arrow);
    expect(isOpen()).toBe(false);
    tap(arrow);
    expect(isOpen()).toBe(true);
    tap(box);
    expect(isOpen()).toBe(false);
    tap(arrow);
    fireEvent.pointerDown(document.body);
    expect(isOpen()).toBe(false);
  });

  it("won't save (even on this device) without a customer, a priced line or a line description", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");

    post();
    expect(await alertText()).toMatch(/Pick the customer/);
    pickCustomer("Invoice Test Hotel");
    post();
    expect(await alertText()).toMatch(/at least one line with a quantity and a price/);
    fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: "1000" } });
    post();
    expect(await alertText()).toMatch(/Line 1 needs a description/);

    expect(loadTransactions().some((t) => t.typeId === "sales-invoicing" && t.amountNgn === 0)).toBe(false);
    expect(posts()).toHaveLength(0);
  });

  it("refuses a customer name that isn't in Admin", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: "Walk-in Stranger" } });
    priceLine1("Room hire", "1000");
    post();
    expect(await alertText()).toMatch(/isn't a customer in Admin/);
  });

  it("shows the due date in Simple mode and refuses one before the invoice date", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    pickCustomer("Invoice Test Hotel");
    priceLine1("Room hire", "1000");
    fireEvent.change(screen.getByLabelText("Payment Terms"), { target: { value: "Net 7 Days" } });
    const invoiceDate = (screen.getByLabelText("Invoice Date") as HTMLInputElement).value;
    // Shown as dd/mm/yyyy, like the date boxes.
    const [dd, mm, yyyy] = screen.getByTestId("simple-due-date").textContent!.split("/");
    expect(Date.parse(`${yyyy}-${mm}-${dd}`) - Date.parse(invoiceDate)).toBe(7 * 86_400_000);

    fireEvent.click(screen.getByRole("button", { name: /^Full Creation$/i }));
    // Full mode shows the due date beside the payment terms on Details & Lines.
    fireEvent.change(screen.getByLabelText("Due Date"), { target: { value: "2000-01-01" } });
    post();
    expect(await alertText()).toMatch(/due date can't be before the invoice date/);
  });

  it("offers invoice statuses only, and no unused revenue-account picker", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    fireEvent.click(screen.getByRole("button", { name: /^Full Creation$/i }));
    fireEvent.click(screen.getByRole("tab", { name: /Settlement & Notes/i }));
    const status = screen.getByLabelText("Status") as HTMLSelectElement;
    expect([...status.options].map((o) => o.value)).toEqual(["Posted", "Draft", "Voided"]);
    expect(screen.getByLabelText("Expected Payment Method")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Tax & Accounting/i }));
    expect(screen.queryByLabelText("Revenue GL Account")).toBeNull();
  });

  it("previews the real journal: WHT reduces the receivable and debits WHT receivable", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    pickCustomer("Invoice Test Hotel");
    priceLine1("Consulting", "100000");
    fireEvent.click(screen.getByRole("button", { name: /^Full Creation$/i }));
    fireEvent.click(screen.getByRole("tab", { name: /Tax & Accounting/i }));
    fireEvent.change(screen.getByLabelText("Withholding Tax (WHT) Rate"), { target: { value: "5" } });

    const preview = within(screen.getByTestId("journal-preview"));
    const rows = preview.getAllByRole("row").map((r) => r.textContent ?? "");
    expect(rows.some((r) => /Receivable/i.test(r) && r.includes("₦102,500.00"))).toBe(true);
    expect(rows.some((r) => /WHT/i.test(r) && r.includes("₦5,000.00"))).toBe(true);
    expect(rows.some((r) => /VAT/i.test(r) && r.includes("₦7,500.00"))).toBe(true);
    const total = rows.at(-1)!;
    expect(total).toMatch(/Total₦107,500\.00₦107,500\.00/);
    expect(screen.getByTestId("net-receivable").textContent).toMatch(/₦102,500\.00/);
  });

  it("warns when selling more stock than is on hand", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    pickStock("Line 1", "SKU-960");
    expect(screen.queryByTestId("stock-shortfall-warning")).toBeNull();
    fireEvent.change(screen.getByLabelText("Line 1 Quantity"), { target: { value: "5" } });
    expect(screen.getByTestId("stock-shortfall-warning").textContent).toMatch(/selling 5, 3 on hand/);
  });

  it("asks the server for the number and keeps the one it issues", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    fetchMock.mockImplementationOnce(async () =>
      new Response(JSON.stringify({ ok: true, posted: true, voucherId: "v1", voucherNumber: "JV-1", reference: "INV-2026-077" }), { status: 201 }),
    );
    expect(screen.getByText(/confirmed when you post/)).toBeTruthy();
    pickCustomer("Invoice Test Hotel");
    priceLine1("Room hire", "1000");
    post();
    expect(await screen.findByText(/Posted INV-2026-077 for Invoice Test Hotel/)).toBeTruthy();
    const body = JSON.parse(posts()[0]![1]!.body as string);
    expect(body.autoReference).toBe(true);
    expect(loadTransactions().find((t) => t.id === body.id)?.reference).toBe("INV-2026-077");
  });

  it("sends a typed number as typed", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    fireEvent.change(screen.getByLabelText("Invoice Number"), { target: { value: "INV-SPECIAL-1" } });
    expect(screen.queryByText(/confirmed when you post/)).toBeNull();
    pickCustomer("Invoice Test Hotel");
    priceLine1("Room hire", "1000");
    post();
    await screen.findByText(/Posted INV-SPECIAL-1/);
    const body = JSON.parse(posts()[0]![1]!.body as string);
    expect(body.autoReference).toBeUndefined();
  });

  it("starts an added line on an account from this company's chart", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    fireEvent.click(screen.getByRole("button", { name: /^Full Creation$/i }));
    fireEvent.click(screen.getByRole("button", { name: /Add Line Item/i }));
    const first = (screen.getByLabelText("Line 1 Account") as HTMLSelectElement).value;
    const second = (screen.getByLabelText("Line 2 Account") as HTMLSelectElement).value;
    expect(second).toBe(first);
  });
});
