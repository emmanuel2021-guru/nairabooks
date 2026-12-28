/**
 * The Receive Inventory page, driven as a user would: it needs a supplier from Admin and priced
 * lines (every problem listed at once), starts as "the supplier will send a bill later", posts the
 * right accounts for each way it is settled, takes landed costs and the supplier's terms, fills in
 * from a purchase order, opens the saved receipt after posting, is locked once posted and voided
 * with a reason (not while a bill carries it), and its bill clears it.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { buildPostingPlan, type PostingChartAccount, type PostingTransactionInput } from "@/lib/posting-rules";

function rec(partial: Partial<AdminRecord> & Pick<AdminRecord, "id" | "module" | "name" | "code">): AdminRecord {
  return { category: "Standard", primaryMetricLabel: "Balance", primaryMetricValue: "₦0.00 DR", contactOrNote: "", isActive: true, details: {}, ...partial } as AdminRecord;
}
const account = (code: string, name: string, category: string) =>
  rec({ id: `acc-${code}`, module: "accounts", code, name, category } as Partial<AdminRecord> & Pick<AdminRecord, "id" | "module" | "name" | "code">);

const SUPPLIER = "Lekki Coffee Imports Ltd";
const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1310", name: "Merchandise & Finished Goods Inventory", category: "ASSET" },
  { code: "2110", name: "Trade Accounts Payable", category: "LIABILITY" },
  { code: "2220", name: "Withholding Tax (WHT) Payable", category: "LIABILITY" },
];
const ESPRESSO = {
  id: "itm-espresso",
  code: "SKU-214",
  name: "Commercial Espresso Blend (5kg)",
  module: "inventory",
  details: { itemClass: "Stock Item", lastUnitCost: "12500", qtyOnHand: "80", glInventoryAcct: "1310 Merchandise & Finished Goods Inventory" },
};

const posted: Record<string, unknown>[] = [];
const navigated: string[] = [];
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (String(url).startsWith("/api/transactions") && init?.method === "POST") {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    posted.push(body);
    const posts = body.status !== "Draft" && body.status !== "Voided";
    return new Response(JSON.stringify(posts ? { posted: true, voucherId: "v1", voucherNumber: "JV-1", reference: body.reference } : { posted: false, reference: body.reference }), { status: 200 });
  }
  if (String(url).startsWith("/api/attachments")) return new Response(JSON.stringify({ attachments: [] }), { status: 200 });
  return new Response("{}", { status: 404 });
});

beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  posted.length = 0;
  navigated.length = 0;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/transactions/purchases-receive-inventory/new");
  upsertAdminRecord(account("1110", "Zenith Bank Operating Account", "Assets — Current"));
  upsertAdminRecord(account("1310", "Merchandise & Finished Goods Inventory", "Assets — Current"));
  upsertAdminRecord(account("2110", "Trade Accounts Payable", "Liabilities — Current"));
  upsertAdminRecord(account("4010", "Retail Sales Revenue", "Revenue"));
  upsertAdminRecord(account("6130", "Power, Diesel & Generator Maintenance", "Expenses"));
  upsertAdminRecord(rec({ id: "ven-eko", module: "vendors", name: SUPPLIER, code: "VEN-1", details: { paymentTerms: "Net 14 Days", whtType: "Supply of goods 2%", tinNumber: "10482910-0001" } }));
  upsertAdminRecord(rec({ ...ESPRESSO, category: "Standard" } as unknown as AdminRecord));
});
afterEach(() => vi.unstubAllGlobals());

function renderNew() {
  render(<TransactionRecordEditorWorkspace mode="create" typeId="purchases-receive-inventory" onNavigateBack={(h) => navigated.push(h)} />);
}
function pickSupplier(name = SUPPLIER) {
  fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: name } });
  fireEvent.click(screen.getAllByRole("option", { name: new RegExp(name) })[0]!);
}
function receiveEspresso(qty: number) {
  fireEvent.click(screen.getByRole("button", { name: "Show stock items for line 1" }));
  fireEvent.click(screen.getAllByRole("option", { name: /Commercial Espresso Blend/ })[0]!);
  fireEvent.change(screen.getByLabelText("Line 1 Quantity"), { target: { value: String(qty) } });
}
/** The live row's input: a removed row can linger in the DOM while its exit animation runs. */
const lastByLabel = (label: string) => screen.getAllByLabelText(label).at(-1) as HTMLInputElement;
const planOf = (body: Record<string, unknown>) =>
  buildPostingPlan(body as unknown as PostingTransactionInput, { chart: CHART, stockItems: [ESPRESSO], history: [] });
function net(plan: ReturnType<typeof buildPostingPlan>, code: string): number {
  if (plan.kind !== "post") throw new Error(JSON.stringify(plan));
  return plan.lines.filter((l) => l.accountCode === code).reduce((s, l) => s + l.debitKobo - l.creditKobo, 0) / 100;
}

describe("goods receipt: what it needs", () => {
  it("lists every problem at once and marks the supplier box (A1, A10)", async () => {
    renderNew();
    fireEvent.change(await screen.findByLabelText("Line 1 Unit Price (NGN)"), { target: { value: "5000" } });
    fireEvent.blur(screen.getByLabelText("Line 1 Unit Price (NGN)"));
    fireEvent.change(screen.getByLabelText("Line 1 Quantity"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Post Goods Receipt" }));
    const alert = await screen.findByText(/Fix these before saving/);
    expect(alert.textContent).toMatch(/\(1\) Pick the supplier these goods came from\./);
    expect(alert.textContent).toMatch(/Line 1 has a price but no quantity/);
    expect(alert.textContent).toMatch(/Line 1 needs a description of the goods received/);
    expect(document.getElementById("tx-counterparty")!.getAttribute("aria-invalid")).toBe("true");
    expect(posted).toHaveLength(0);
  });

  it("refuses a supplier who isn't in Admin", async () => {
    renderNew();
    await screen.findByRole("button", { name: "Post Goods Receipt" });
    fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: "Random Trader" } });
    receiveEspresso(2);
    fireEvent.click(screen.getByRole("button", { name: "Post Goods Receipt" }));
    expect(await screen.findByText(/"Random Trader" isn't a supplier in Admin/)).toBeTruthy();
    expect(posted).toHaveLength(0);
  });
});

describe("goods receipt: posting", () => {
  it("starts as 'bill later', has no WHT picker, shows what is held, posts to Goods Received Not Invoiced and opens the saved receipt (B1, A8, A9)", async () => {
    renderNew();
    await screen.findByRole("button", { name: "Post Goods Receipt" });
    expect((screen.getByRole("radio", { name: "Supplier will send a bill later" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByLabelText("Withholding Tax (WHT) Rate")).toBeNull();
    pickSupplier();
    receiveEspresso(10);
    expect(screen.getByTestId("receipt-owed").textContent).toMatch(/Held until the supplier's bill:₦125,000\.00/);
    // B7: what it posts, folded under the Simple totals.
    const preview = within(screen.getByTestId("simple-accounting-preview")).getByTestId("journal-preview");
    expect(preview.textContent).toMatch(/Goods Received Not Invoiced/);
    expect(preview.textContent).toMatch(/Total₦125,000\.00₦125,000\.00/);

    fireEvent.click(screen.getByRole("button", { name: "Post Goods Receipt" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0]!;
    expect(body).toMatchObject({ status: "Posted", counterparty: SUPPLIER, vatAmountNgn: 0, whtAmountNgn: 0, paymentMethod: "Supplier will send a bill later" });
    expect(body.details).toMatchObject({ receiptSettlement: "bill-later", vendorTin: "10482910-0001" });
    const plan = planOf(body);
    expect(net(plan, "1310")).toBe(125_000);
    expect(net(plan, "2125")).toBe(-125_000);
    // The buttons stay off until the saved receipt opens, so it can't be posted twice.
    expect((screen.getByRole("button", { name: "Post Goods Receipt" }) as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect(navigated).toEqual([`/transactions/purchases-receive-inventory/${String(body.id)}`]));
  });

  it("invoice with the goods: the supplier's WHT rate and terms fill in, and the payable is after WHT (A5, C2)", async () => {
    renderNew();
    await screen.findByRole("button", { name: "Post Goods Receipt" });
    pickSupplier();
    receiveEspresso(10);
    fireEvent.click(screen.getByRole("radio", { name: "Supplier's invoice came with the goods" }));
    expect((screen.getByLabelText("Withholding Tax (WHT) Rate") as HTMLSelectElement).value).toBe("2");
    expect(screen.getByTestId("receipt-owed").textContent).toMatch(/You owe the supplier \(after WHT\):₦131,875\.00/);
    fireEvent.click(screen.getByRole("button", { name: "Post Goods Receipt" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0]!;
    expect(body).toMatchObject({ vatAmountNgn: 9_375, whtAmountNgn: 2_500, whtRatePct: 2 });
    const plan = planOf(body);
    expect(net(plan, "2110")).toBe(-131_875);
    expect(net(plan, "2220")).toBe(-2_500);
    expect(net(plan, "2215")).toBe(9_375);
  });

  it("paid now needs the bank, then credits it (A4)", async () => {
    renderNew();
    await screen.findByRole("button", { name: "Post Goods Receipt" });
    pickSupplier();
    receiveEspresso(2);
    fireEvent.click(screen.getByRole("radio", { name: "Paid now from a bank account" }));
    fireEvent.click(screen.getByRole("button", { name: "Post Goods Receipt" }));
    expect(await screen.findByText(/Pick the bank account the supplier was paid from/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Bank account the supplier was paid from"), { target: { value: "1110" } });
    fireEvent.click(screen.getByRole("button", { name: "Post Goods Receipt" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const plan = planOf(posted[0]!);
    expect(net(plan, "1110")).toBe(-(25_000 + 1_875 - 500));
    expect(net(plan, "2110")).toBe(0);
  });

  it("adds freight into the stock's cost (B4)", async () => {
    renderNew();
    await screen.findByRole("button", { name: "Post Goods Receipt" });
    pickSupplier();
    receiveEspresso(10);
    fireEvent.click(screen.getByRole("button", { name: "Freight / haulage" }));
    fireEvent.change(screen.getByLabelText("Landed cost 1 amount (NGN)"), { target: { value: "5000" } });
    fireEvent.blur(screen.getByLabelText("Landed cost 1 amount (NGN)"));
    expect(screen.getByTestId("receipt-owed").textContent).toMatch(/₦130,000\.00/);
    fireEvent.click(screen.getByRole("button", { name: "Post Goods Receipt" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(net(planOf(posted[0]!), "1310")).toBe(130_000);
  });

  it("saves a draft without posting it (A3)", async () => {
    renderNew();
    await screen.findByRole("button", { name: "Post Goods Receipt" });
    pickSupplier();
    fireEvent.click(screen.getByRole("button", { name: "Save Draft" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ status: "Draft" });
    expect(planOf(posted[0]!).kind).toBe("skip");
  });
});

describe("goods receipt: purchase orders", () => {
  const order: TransactionRecord = {
    id: "po-1",
    typeId: "purchase-orders",
    reference: "PO-2026-044",
    counterparty: SUPPLIER,
    date: "2026-12-01",
    status: "Open",
    amountNgn: 0,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [{ id: "po-l1", description: "Commercial Espresso Blend (5kg)", accountCode: "", quantity: 20, unitPriceNgn: 12_500, vatApplicable: true, itemId: "itm-espresso" }],
  };

  it("picks an open order, fills its lines with what is still to come, and links them (B2)", async () => {
    upsertTransaction(order);
    renderNew();
    await screen.findByRole("button", { name: "Post Goods Receipt" });
    pickSupplier();
    fireEvent.change(await screen.findByLabelText("Receive against a purchase order"), { target: { value: "po-1" } });
    expect(await screen.findByRole("table", { name: "What is still to come on PO-2026-044" })).toBeTruthy();
    expect(lastByLabel("Line 1 Quantity").value).toBe("20");
    fireEvent.change(lastByLabel("Line 1 Quantity"), { target: { value: "25" } });
    expect(await screen.findByText(/receiving 25, but only 20 still to come/)).toBeTruthy();
    fireEvent.change(lastByLabel("Line 1 Quantity"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Post Goods Receipt" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0] as unknown as TransactionRecord;
    expect(body.details).toMatchObject({ linkedPoId: "po-1", linkedPoNumber: "PO-2026-044" });
    expect(body.lineItems[0]).toMatchObject({ sourceLineId: "po-l1", quantity: 12, itemId: "itm-espresso" });
  });

  it("fills in from ?fromPo= on the order's Receive goods button", async () => {
    upsertTransaction(order);
    window.history.replaceState(null, "", "/transactions/purchases-receive-inventory/new?fromPo=po-1");
    renderNew();
    expect(await screen.findByText(/Filled in from PO-2026-044/)).toBeTruthy();
    expect((document.getElementById("tx-counterparty") as HTMLInputElement).value).toBe(SUPPLIER);
  });
});

describe("goods receipt: once posted", () => {
  const saved = (extra: Partial<TransactionRecord> = {}): TransactionRecord => ({
    id: "grn-saved",
    typeId: "purchases-receive-inventory",
    reference: "GRN-2026-001",
    counterparty: SUPPLIER,
    counterpartyId: "ven-eko",
    date: "2026-12-20",
    status: "Posted",
    amountNgn: 125_000,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "Supplier will send a bill later",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [{ id: "g1", description: "Commercial Espresso Blend (5kg)", accountCode: "1310 Merchandise & Finished Goods Inventory", quantity: 10, unitPriceNgn: 12_500, vatApplicable: true, itemId: "itm-espresso" }],
    details: { receiptSettlement: "bill-later" },
    ...extra,
  });
  const bill: TransactionRecord = {
    ...saved(),
    id: "bill-1",
    typeId: "bills",
    reference: "BIL-2026-001",
    lineItems: [{ id: "b1", description: "GRN-2026-001: Espresso", accountCode: "2125 Goods Received Not Invoiced", quantity: 10, unitPriceNgn: 12_500, vatApplicable: true, linkedTxId: "grn-saved" }],
    details: {},
  };

  it("is read only, offers the bill, and voids with a reason (A2, C1)", async () => {
    upsertTransaction(saved());
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="purchases-receive-inventory" recordId="grn-saved" />);
    await screen.findByTestId("locked-note");
    expect(screen.queryByLabelText(/Transaction Status/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.getByTestId("receipt-billing").textContent).toMatch(/Waiting for the bill/);
    expect(screen.getByRole("link", { name: /Record the supplier's bill/ }).getAttribute("href")).toBe("/transactions/bills/new?fromReceipt=grn-saved");

    fireEvent.click(screen.getByRole("button", { name: "Void Goods Receipt" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.change(within(dialog).getByLabelText("Reason (kept with the record)"), { target: { value: "Wrong supplier" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Void goods receipt" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ status: "Voided" });
  });

  it("can't be voided while a bill carries it", async () => {
    upsertTransaction(saved());
    upsertTransaction(bill);
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="purchases-receive-inventory" recordId="grn-saved" />);
    await screen.findByTestId("locked-note");
    expect(screen.getByTestId("receipt-billing").textContent).toMatch(/Billed.*BIL-2026-001/);
    fireEvent.click(screen.getByRole("button", { name: "Void Goods Receipt" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.change(within(dialog).getByLabelText("Reason (kept with the record)"), { target: { value: "Wrong supplier" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Void goods receipt" }));
    expect(await screen.findByText(/This receipt is on bill BIL-2026-001\. Void that bill first/)).toBeTruthy();
    expect(posted).toHaveLength(0);
  });

  it("a bill opened from the receipt copies its lines at fixed quantity and price (B1)", async () => {
    upsertTransaction(saved());
    window.history.replaceState(null, "", "/transactions/bills/new?fromReceipt=grn-saved");
    render(<TransactionRecordEditorWorkspace mode="create" typeId="bills" />);
    expect(await screen.findByText(/Added GRN-2026-001/)).toBeTruthy();
    const qty = lastByLabel("Line 1 Quantity");
    expect(qty.value).toBe("10");
    expect(qty.readOnly).toBe(true);
    expect(lastByLabel("Line 1 Unit Price (NGN)").readOnly).toBe(true);
    expect((document.getElementById("tx-counterparty") as HTMLInputElement).value).toBe(SUPPLIER);
  });
});
