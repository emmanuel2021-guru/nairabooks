/**
 * The purchase request page (Select for Purchase Orders): it needs a name and complete lines,
 * fills from stock at or below its reorder point, is sent for approval, approved through the
 * server, turned into one draft purchase order per supplier, locked once converted, removed only
 * after a confirmation, never posts to the books, and still opens older batches.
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
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { convertedOrders } from "@/components/transactions/requisition-rules";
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
const calls: { url: string; method: string }[] = [];
let poNumber = 0;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  calls.push({ url: String(url), method });
  if (String(url) === "/api/auth/session") {
    return new Response(JSON.stringify({ user: { id: "u-ada", fullName: "Ada Obi" } }), { status: 200 });
  }
  if (String(url) === "/api/requisitions/approve") {
    return new Response(
      JSON.stringify({ approvedBy: "Tunde Bakare", approvedById: "u-tunde", approvedAt: "2026-12-22T10:00:00.000Z", selfApproved: false }),
      { status: 200 },
    );
  }
  if (String(url).startsWith("/api/transactions") && method === "POST") {
    const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
    posted.push(body);
    const reference =
      body.typeId === "purchase-orders" && body.autoReference ? `PO-2026-${String(++poNumber).padStart(3, "0")}` : body.reference;
    return new Response(JSON.stringify({ posted: false, reference }), { status: 200 });
  }
  if (String(url).startsWith("/api/transactions") && method === "DELETE") {
    return new Response(JSON.stringify({ ok: true, posted: false }), { status: 200 });
  }
  return new Response("{}", { status: 404 });
});

function stockItem(id: string, name: string, details: Record<string, string>) {
  return rec({ id, module: "inventory", name, code: id.toUpperCase(), details: { itemClass: "Stock Item", ...details } });
}

function savedBatch(p: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id: "req-saved",
    typeId: "select-for-purchase-orders",
    reference: "REQ-2026-007",
    counterparty: "December restock",
    date: "2026-12-22",
    dueDate: "2027-01-05",
    status: "Pending",
    amountNgn: 830_000,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "Purchase request",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [
      { id: "a", description: "Cement 42.5N", accountCode: "1310 Merchandise & Finished Goods Inventory", quantity: 100, unitPriceNgn: 7600, vatApplicable: false, selected: true, supplier: "Eko Diesel & Haulage Ltd", itemId: "itm-cement" },
      { id: "b", description: "Cartons", accountCode: "1310 Merchandise & Finished Goods Inventory", quantity: 200, unitPriceNgn: 350, vatApplicable: false, selected: true, supplier: "Ikeja Packaging Hub" },
    ],
    details: { warehouse: "Ikeja Main Warehouse", requestedBy: "Ada Obi", requestedById: "u-ada" },
    ...p,
  };
}

beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  posted.length = 0;
  calls.length = 0;
  poNumber = 0;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/transactions/select-for-purchase-orders/new");
  upsertAdminRecord(rec({ id: "v1", module: "vendors", name: "Eko Diesel & Haulage Ltd", code: "VND-201", details: { paymentTerms: "Net 30 Days" } }));
  upsertAdminRecord(rec({ id: "v2", module: "vendors", name: "Ikeja Packaging Hub", code: "VND-209", details: { paymentTerms: "Cash on Delivery" } }));
  upsertAdminRecord(
    stockItem("itm-cement", "Cement 42.5N", {
      qtyOnHand: "40",
      minStock: "100",
      lastUnitCost: "7600",
      preferredVendor: "VND-201 · Eko Diesel & Haulage Ltd",
      warehouseLocation: "Ikeja Main Warehouse",
    }),
  );
  upsertAdminRecord(stockItem("itm-paint", "Paint 20L", { qtyOnHand: "80", minStock: "10", lastUnitCost: "25000", warehouseLocation: "Lekki Depot" }));
});
afterEach(() => vi.unstubAllGlobals());

async function alertText(): Promise<string> {
  return (await screen.findByRole("alert")).textContent ?? "";
}

describe("new purchase request", () => {
  it("won't save without a name or a complete item, and shows no supplier list for the name (A1, A5, C2)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="select-for-purchase-orders" />);
    const send = await screen.findByRole("button", { name: "Send for approval" });
    expect(screen.getByLabelText("Batch name")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show the list of names" })).toBeNull();
    expect(screen.queryByText(/\+ Eko Diesel/)).toBeNull();
    expect(screen.queryByLabelText(/Payment \/ Rail Method/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Save & New" })).toBeNull();

    fireEvent.click(send);
    expect(await alertText()).toMatch(/Give the batch a name/);

    fireEvent.change(screen.getByLabelText("Batch name"), { target: { value: "December restock" } });
    fireEvent.click(send);
    await waitFor(async () => expect(await alertText()).toBe("Add at least one item to buy."));
    expect(posted).toHaveLength(0);
  });

  it("fills from low stock, sends for approval as Pending, and never posts (A2, B1, B2)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="select-for-purchase-orders" />);
    await screen.findByRole("button", { name: "Send for approval" });
    fireEvent.change(screen.getByLabelText("Batch name"), { target: { value: "December restock" } });

    // Warehouses come from the stock items (A7).
    const warehouse = screen.getByLabelText("Deliver to warehouse") as HTMLSelectElement;
    const choices = [...warehouse.options].map((o) => o.value);
    expect(choices[0]).toBe("");
    expect(choices).toEqual(expect.arrayContaining(["Ikeja Main Warehouse", "Lekki Depot"]));
    expect(choices).not.toContain("Abuja Hub"); // the old fixed list is gone
    fireEvent.change(warehouse, { target: { value: "Ikeja Main Warehouse" } });

    fireEvent.click(screen.getByRole("button", { name: /Fill from low stock \(1\)/ }));
    const picker = screen.getByRole("region", { name: "Stock at or below its reorder point" });
    // Paint (80 on hand, reorder at 10) isn't low; cement (40, reorder at 100) is: order 160.
    expect(within(picker).getByRole("checkbox", { name: /Cement 42.5N: 40 available, reorder at 100, order 160/ })).toBeTruthy();
    fireEvent.click(within(picker).getByRole("button", { name: "Add 1 item" }));

    expect((screen.getByLabelText("Line 1 item") as HTMLInputElement).value).toBe("Cement 42.5N");
    expect((screen.getByLabelText("Line 1 quantity") as HTMLInputElement).value).toBe("160");
    expect((screen.getByLabelText("Line 1 supplier") as HTMLInputElement).value).toBe("Eko Diesel & Haulage Ltd");
    expect(screen.getByLabelText("Line 1 total").textContent).toContain("1,216,000.00");

    // A negative quantity is refused with a message.
    fireEvent.change(screen.getByLabelText("Line 1 quantity"), { target: { value: "-5" } });
    expect(await alertText()).toBe("A quantity can't be below zero.");
    expect((screen.getByLabelText("Line 1 quantity") as HTMLInputElement).value).toBe("160");

    fireEvent.click(screen.getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0]!;
    expect(body).toMatchObject({
      typeId: "select-for-purchase-orders",
      counterparty: "December restock",
      status: "Pending",
      amountNgn: 1_216_000,
      vatAmountNgn: 0,
      details: expect.objectContaining({ warehouse: "Ikeja Main Warehouse", requestedBy: "Ada Obi", requestedById: "u-ada" }),
    });
    expect((body.lineItems as { supplier?: string; itemId?: string }[])[0]).toMatchObject({ supplier: "Eko Diesel & Haulage Ltd", itemId: "itm-cement" });
    // No counterparty link to a supplier: the name is the batch's own.
    expect(body.counterpartyId).toBeUndefined();

    const saved = loadTransactions().find((t) => t.typeId === "select-for-purchase-orders")!;
    expect(isPostingTransaction(saved)).toBe(false);
    const chart: PostingChartAccount[] = [{ code: "1310", name: "Inventory", category: "ASSET" }];
    expect(buildPostingPlan(saved, { chart }).kind).toBe("skip");
  });

  it("saves a draft without sending it for approval", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="select-for-purchase-orders" />);
    await screen.findByRole("button", { name: "Save as draft" });
    fireEvent.change(screen.getByLabelText("Batch name"), { target: { value: "Tape order" } });
    fireEvent.change(screen.getByLabelText("Line 1 item"), { target: { value: "Packing tape" } });
    fireEvent.change(screen.getByLabelText("Line 1 quantity"), { target: { value: "12" } });
    fireEvent.change(screen.getByLabelText("Line 1 unit cost (NGN)"), { target: { value: "900" } });
    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ status: "Draft", amountNgn: 10_800 });
  });
});

describe("approval and purchase orders", () => {
  it("approves a waiting batch through the server (B4)", async () => {
    upsertTransaction(savedBatch());
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="select-for-purchase-orders" recordId="req-saved" />);
    expect(await screen.findByText("Waiting for approval")).toBeTruthy();
    expect(screen.getByText("Requested by Ada Obi.")).toBeTruthy();
    expect(screen.queryByLabelText("Status")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(findTransactionById("req-saved")?.status).toBe("Open"));
    const approveCall = calls.find((c) => c.url === "/api/requisitions/approve");
    expect(approveCall?.method).toBe("POST");
    expect(findTransactionById("req-saved")?.details).toMatchObject({ approvedBy: "Tunde Bakare", approvedById: "u-tunde" });
    expect(await screen.findByText(/Approved by Tunde Bakare/)).toBeTruthy();
  });

  it("makes one draft purchase order per supplier and locks the batch (B3, B5)", async () => {
    upsertTransaction(savedBatch({ status: "Open", details: { warehouse: "Ikeja Main Warehouse", approvedBy: "Tunde Bakare" } }));
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="select-for-purchase-orders" recordId="req-saved" />);
    expect((await screen.findByLabelText("Needed by")) as HTMLInputElement).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: "Create 2 purchase orders" }));
    await waitFor(() => expect(findTransactionById("req-saved")?.status).toBe("Posted"));

    const orders = loadTransactions().filter((t) => t.typeId === "purchase-orders" && t.details?.fromRequisitionId === "req-saved");
    expect(orders.map((o) => [o.reference, o.counterparty, o.status]).sort()).toEqual([
      ["PO-2026-001", "Eko Diesel & Haulage Ltd", "Draft"],
      ["PO-2026-002", "Ikeja Packaging Hub", "Draft"],
    ]);
    const eko = orders.find((o) => o.counterparty === "Eko Diesel & Haulage Ltd")!;
    expect(eko.vatAmountNgn).toBe(57_000); // 7.5% of 760,000
    expect(eko.dueDate).toBe("2027-01-05");
    expect(eko.details).toMatchObject({ fromRequisition: "REQ-2026-007" });
    expect(orders.every((o) => !isPostingTransaction(o))).toBe(true);

    const batch = findTransactionById("req-saved")!;
    expect(convertedOrders(batch.details).map((o) => o.reference).sort()).toEqual(["PO-2026-001", "PO-2026-002"]);
    expect(await screen.findByRole("link", { name: "PO-2026-001" })).toBeTruthy();
    // Converted: read only, no Remove, no Save.
    expect((screen.getByLabelText("Line 1 item") as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });

  it("won't make orders while an item has no supplier", async () => {
    const b = savedBatch({ status: "Open" });
    upsertTransaction({ ...b, lineItems: [{ ...b.lineItems[0]!, supplier: "" }, b.lineItems[1]!] });
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="select-for-purchase-orders" recordId="req-saved" />);
    const create = await screen.findByRole("button", { name: /Create 1 purchase order/ });
    expect((create as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("1 item has no supplier yet.")).toBeTruthy();
  });

  it("saving changes to an approved batch sends it back for approval", async () => {
    upsertTransaction(savedBatch({ status: "Open", details: { approvedBy: "Tunde Bakare", approvedById: "u-tunde", approvedAt: "x" } }));
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="select-for-purchase-orders" recordId="req-saved" />);
    fireEvent.change(await screen.findByLabelText("Line 2 quantity"), { target: { value: "250" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.status).toBe("Pending");
    expect(posted[0]!.details).not.toHaveProperty("approvedBy");
  });

  it("cancels after asking, keeping the batch (B4)", async () => {
    upsertTransaction(savedBatch());
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="select-for-purchase-orders" recordId="req-saved" />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel request" }));
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel request" }));
    await waitFor(() => expect(findTransactionById("req-saved")?.status).toBe("Voided"));
  });

  it("removes only after a confirmation (A8)", async () => {
    upsertTransaction(savedBatch({ status: "Draft" }));
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="select-for-purchase-orders" recordId="req-saved" />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(await screen.findByRole("button", { name: "Remove request" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
    await waitFor(() => expect(findTransactionById("req-saved")).toBeUndefined());
  });
});

describe("older batches", () => {
  it("opens a batch saved on the old payments-style screen as approved, ready for suppliers", async () => {
    upsertTransaction({
      ...savedBatch(),
      status: "Posted",
      lineItems: [{ id: "line-1", description: "Cement 50 bags", accountCode: "1310 Merchandise & Finished Goods Inventory", quantity: 1, unitPriceNgn: 760_000.55, vatApplicable: false, selected: true }],
      details: { warehouse: "Abuja Hub" },
    });
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="select-for-purchase-orders" recordId="req-saved" />);
    expect(await screen.findByText("Approved")).toBeTruthy();
    expect((screen.getByLabelText("Line 1 item") as HTMLInputElement).value).toBe("Cement 50 bags");
    expect(screen.getByLabelText("Line 1 total").textContent).toContain("760,000.55");
    // Its warehouse is kept even though no stock item lists it.
    expect((screen.getByLabelText("Deliver to warehouse") as HTMLSelectElement).value).toBe("Abuja Hub");
    expect((screen.getByRole("button", { name: /Create 0 purchase order|Create purchase orders/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
