/**
 * The purchase order page: it needs a supplier from Admin and a priced line, starts as a draft,
 * takes the supplier's terms, issues through the server's approval check (or waits for approval),
 * never posts, offers purchase accounts only, and a saved order shows what is still to come and
 * its next steps. A bill opened from the order is filled in with what is still to come.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { loadTransactions, resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { buildPostingPlan, isPostingTransaction, type PostingChartAccount } from "@/lib/posting-rules";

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

const posted: Record<string, unknown>[] = [];
let approve: "ok" | "limit" = "ok";
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  const u = String(url);
  if (u === "/api/auth/session") return new Response(JSON.stringify({ user: { id: "u-ada", fullName: "Ada Obi" } }), { status: 200 });
  if (u === "/api/company-profile") return new Response(JSON.stringify({ legalName: "Lagos Trading Ltd", address: "12 Allen Avenue, Ikeja" }), { status: 200 });
  if (u === "/api/purchase-orders/approve") {
    return approve === "ok"
      ? new Response(JSON.stringify({ approvedBy: "Ada Obi", approvedById: "u-ada", approvedAt: "2026-12-22T10:00:00.000Z", selfApproved: true }), { status: 200 })
      : new Response(JSON.stringify({ code: "APPROVAL_LIMIT_EXCEEDED", message: "This order is for ₦53,750.00, above your ₦10,000.00 approval limit. It has been sent for approval by someone with a higher limit." }), { status: 403 });
  }
  if (u.startsWith("/api/transactions") && method === "POST") {
    const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
    posted.push(body);
    return new Response(JSON.stringify({ posted: false, reference: body.reference }), { status: 200 });
  }
  return new Response("{}", { status: 404 });
});

const chartAccount = (code: string, name: string, ifrsElement: string) =>
  rec({ id: `acct-${code}`, module: "accounts", name, code, details: {}, ifrsElement } as Partial<AdminRecord> & Pick<AdminRecord, "id" | "module" | "name" | "code">);

function savedOrder(p: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id: "po-saved",
    typeId: "purchase-orders",
    reference: "PO-2026-010",
    counterparty: "Eko Diesel & Haulage Ltd",
    counterpartyId: "v1",
    date: "2026-12-10",
    dueDate: "2026-12-17",
    status: "Open",
    amountNgn: 53_750,
    vatAmountNgn: 3_750,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "Net 30 Days",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [
      { id: "a", description: "Diesel (litres)", accountCode: "1310 Merchandise & Finished Goods Inventory", quantity: 40, unitPriceNgn: 1250, vatApplicable: true, selected: true },
    ],
    details: { paymentTerms: "Net 30 Days", shipToWarehouse: "Lekki Warehouse" },
    ...p,
  };
}

beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  posted.length = 0;
  approve = "ok";
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/transactions/purchase-orders/new");
  upsertAdminRecord(
    rec({
      id: "v1",
      module: "vendors",
      name: "Eko Diesel & Haulage Ltd",
      code: "VND-201",
      details: { paymentTerms: "Net 30 Days", tinNumber: "00482910-0001", email: "billing@ekodiesel.ng", phone1: "0802 991 3340" },
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

async function alertText(): Promise<string> {
  return (await screen.findByRole("alert")).textContent ?? "";
}

function fillLine(qty: string, price: string, description = "Diesel (litres)") {
  fireEvent.change(screen.getByLabelText("Line 1 Description"), { target: { value: description } });
  fireEvent.change(screen.getByLabelText("Line 1 Quantity"), { target: { value: qty } });
  fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: price } });
}

describe("new purchase order", () => {
  it("won't issue without a supplier from Admin and a priced line, and has no status or payment picker (A1, B5, A2, C5)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="purchase-orders" />);
    const issue = await screen.findByRole("button", { name: "Issue purchase order" });
    expect(screen.getByRole("button", { name: "Save as draft" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save & New" })).toBeNull();
    expect(screen.queryByLabelText(/Transaction Status/)).toBeNull();
    expect(screen.queryByLabelText(/Payment \/ Rail Method/)).toBeNull();
    expect(screen.queryByText(/\+ Eko Diesel/)).toBeNull();
    expect(screen.queryByText("Total Value")).toBeNull();
    expect(screen.queryByRole("switch", { name: "Apply 7.5% Nigeria VAT" })).toBeNull();
    expect(screen.getByLabelText("Order date")).toBeTruthy();
    expect(screen.getByLabelText("Expected delivery")).toBeTruthy();

    fireEvent.click(issue);
    expect(await alertText()).toMatch(/Pick the vendor \/ supplier this is for/);

    fireEvent.change(screen.getByLabelText("Vendor / Supplier"), { target: { value: "Someone Not In Admin" } });
    fillLine("2", "500");
    fireEvent.click(issue);
    await waitFor(async () => expect(await alertText()).toMatch(/isn't a vendor \/ supplier in Admin/));
    expect(posted).toHaveLength(0);
  });

  it("takes the supplier's terms, issues within the limit as Open with the approver, and never posts (A3, B4, B6)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="purchase-orders" />);
    await screen.findByRole("button", { name: "Issue purchase order" });
    fireEvent.change(screen.getByLabelText("Vendor / Supplier"), { target: { value: "Eko Diesel & Haulage Ltd" } });
    await waitFor(() => expect((screen.getByLabelText("Payment terms") as HTMLSelectElement).value).toBe("Net 30 Days"));
    // Delivery goes to the company address by default (A10).
    await waitFor(() => expect((screen.getByLabelText("Deliver to") as HTMLInputElement).value).toBe("12 Allen Avenue, Ikeja"));
    fillLine("40", "1250");

    fireEvent.click(screen.getByRole("button", { name: "Issue purchase order" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0]!;
    expect(body).toMatchObject({
      typeId: "purchase-orders",
      counterparty: "Eko Diesel & Haulage Ltd",
      counterpartyId: "v1",
      status: "Open",
      amountNgn: 53_750,
      vatAmountNgn: 3_750,
      paymentMethod: "Net 30 Days",
      bankOrGlAccount: "",
      details: expect.objectContaining({ paymentTerms: "Net 30 Days", vendorTin: "00482910-0001", approvedBy: "Ada Obi", raisedById: "u-ada" }),
    });
    // The expected delivery date is a week after the order date, not 30 days.
    const date = String(body.date);
    const expected = new Date(`${date}T00:00:00Z`);
    expected.setUTCDate(expected.getUTCDate() + 7);
    expect(body.dueDate).toBe(expected.toISOString().slice(0, 10));

    const saved = loadTransactions().find((t) => t.typeId === "purchase-orders")!;
    expect(isPostingTransaction(saved)).toBe(false);
    const chart: PostingChartAccount[] = [{ code: "1310", name: "Inventory", category: "ASSET" }];
    expect(buildPostingPlan(saved, { chart }).kind).toBe("skip");
  });

  it("waits for approval when the order is above the member's limit (B6)", async () => {
    approve = "limit";
    render(<TransactionRecordEditorWorkspace mode="create" typeId="purchase-orders" />);
    await screen.findByRole("button", { name: "Issue purchase order" });
    fireEvent.change(screen.getByLabelText("Vendor / Supplier"), { target: { value: "Eko Diesel & Haulage Ltd" } });
    fillLine("40", "1250");
    fireEvent.click(screen.getByRole("button", { name: "Issue purchase order" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ status: "Pending" });
    expect((posted[0]!.details as Record<string, string>).approvedBy).toBeUndefined();
    expect(await screen.findByText(/waiting for approval/)).toBeTruthy();
  });

  it("saves a draft without asking for approval", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="purchase-orders" />);
    await screen.findByRole("button", { name: "Save as draft" });
    fireEvent.change(screen.getByLabelText("Vendor / Supplier"), { target: { value: "Eko Diesel & Haulage Ltd" } });
    fillLine("2", "500");
    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ status: "Draft", amountNgn: 1075 });
    expect(fetchMock.mock.calls.some(([u]) => String(u) === "/api/purchase-orders/approve")).toBe(false);
  });

  it("offers stock, asset and expense accounts only on the lines (A5)", async () => {
    upsertAdminRecord(chartAccount("1110", "Zenith Bank Operating Account", "ASSET"));
    upsertAdminRecord(chartAccount("1310", "Merchandise & Finished Goods Inventory", "ASSET"));
    upsertAdminRecord(chartAccount("2210", "7.5% Output VAT Payable", "LIABILITY"));
    upsertAdminRecord(chartAccount("4010", "Retail & Online Sales Revenue", "REVENUE"));
    upsertAdminRecord(chartAccount("6130", "Power, Diesel & Generator Maintenance", "EXPENSE"));
    window.history.replaceState(null, "", "/transactions/purchase-orders/new");
    render(<TransactionRecordEditorWorkspace mode="create" typeId="purchase-orders" />);
    fireEvent.click(await screen.findByRole("button", { name: "Full Creation" }));
    const select = (await screen.findByLabelText("Line 1 Account")) as HTMLSelectElement;
    const codes = [...select.options].map((o) => o.value.split(" ")[0] ?? "").filter(Boolean);
    expect(codes).toEqual(expect.arrayContaining(["1310", "6130"]));
    expect(codes).not.toEqual(expect.arrayContaining(["1110"]));
    expect(codes.some((c) => ["1110", "2210", "4010"].includes(c))).toBe(false);
  });
});

describe("saved purchase order", () => {
  it("shows what is still to come, the next steps, and no Remove once issued (A4, B1, B2, B3, B7)", async () => {
    upsertTransaction(savedOrder());
    upsertTransaction({
      ...savedOrder({ id: "grn-1", typeId: "purchases-receive-inventory", reference: "GRN-1", status: "Posted" }),
      details: { linkedPoId: "po-saved", linkedPoNumber: "PO-2026-010" },
      lineItems: [{ id: "g", description: "Diesel (litres)", accountCode: "1310", quantity: 15, unitPriceNgn: 1250, vatApplicable: true, sourceLineId: "a" }],
    });
    window.history.replaceState(null, "", "/transactions/purchase-orders/po-saved");
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="purchase-orders" recordId="po-saved" />);
    const panel = await screen.findByTestId("purchase-order-panel");
    expect(within(panel).getByText("Part received")).toBeTruthy();
    const progress = within(panel).getByTestId("po-received-progress");
    expect(within(progress).getByText("25")).toBeTruthy();
    expect(within(panel).getByRole("link", { name: /Receive goods/ }).getAttribute("href")).toBe("/transactions/purchases-receive-inventory/new?fromPo=po-saved");
    expect(within(panel).getByRole("link", { name: /Record bill/ }).getAttribute("href")).toBe("/transactions/bills/new?fromPo=po-saved");
    expect(within(panel).getByRole("link", { name: /Copy to new order/ }).getAttribute("href")).toBe("/transactions/purchase-orders/new?copyFrom=po-saved");
    expect(within(panel).getByRole("button", { name: /Email to supplier/ })).toBeTruthy();
    expect(within(panel).getByRole("link", { name: /on WhatsApp/ }).getAttribute("href")).toMatch(/^https:\/\/wa\.me\/2348029913340\?text=/);
    expect(within(panel).getByRole("button", { name: /Close order/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Issue purchase order" })).toBeNull();
  });

  it("cancels an open order with a reason and keeps it (A4)", async () => {
    upsertTransaction(savedOrder());
    window.history.replaceState(null, "", "/transactions/purchase-orders/po-saved");
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="purchase-orders" recordId="po-saved" />);
    fireEvent.click(await screen.findByRole("button", { name: /Cancel order/ }));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "Supplier out of stock" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel order" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ id: "po-saved", status: "Voided", details: expect.objectContaining({ voidReason: "Supplier out of stock" }) });
  });

  it("reads an older order saved as Posted as open (old data still works)", async () => {
    upsertTransaction(savedOrder({ status: "Posted", paymentMethod: "Supplier Credit 14 Days", details: { shipToWarehouse: "Ikeja Main Warehouse, Lagos" } }));
    window.history.replaceState(null, "", "/transactions/purchase-orders/po-saved");
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="purchase-orders" recordId="po-saved" />);
    const panel = await screen.findByTestId("purchase-order-panel");
    expect(within(panel).getByText("Open")).toBeTruthy();
  });
});

describe("bill from a purchase order", () => {
  it("fills the bill with what is still to come, linked to the order (B1)", async () => {
    upsertTransaction(savedOrder());
    upsertTransaction({
      ...savedOrder({ id: "grn-1", typeId: "purchases-receive-inventory", reference: "GRN-1", status: "Posted" }),
      details: { linkedPoId: "po-saved" },
      lineItems: [{ id: "g", description: "Diesel (litres)", accountCode: "1310", quantity: 15, unitPriceNgn: 1250, vatApplicable: true, sourceLineId: "a" }],
    });
    window.history.replaceState(null, "", "/transactions/bills/new?fromPo=po-saved");
    render(<TransactionRecordEditorWorkspace mode="create" typeId="bills" />);
    await waitFor(() => expect((screen.getByLabelText("Supplier") as HTMLInputElement).value).toBe("Eko Diesel & Haulage Ltd"));
    // The blank starting row animates out; in the test DOM that exit never finishes, so read the last row.
    const quantities = screen.getAllByLabelText("Line 1 Quantity") as HTMLInputElement[];
    const descriptions = screen.getAllByLabelText("Line 1 Description") as HTMLInputElement[];
    expect(descriptions.at(-1)!.value).toBe("Diesel (litres)");
    expect(quantities.at(-1)!.value).toBe("25");
    expect(await screen.findByText(/Filled in from PO-2026-010/)).toBeTruthy();
  });
});
