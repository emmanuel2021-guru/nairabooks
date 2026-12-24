/**
 * The supplier credit page (vendor credit memos): it needs a registered supplier and described
 * lines, credits a picked bill at the prices billed (giving back the WHT it held back), comes off
 * what you owe or is refunded into a bank account, won't send back more stock than is on hand,
 * is locked once posted, and posts the journal the ledger expects. The supplier payment page then
 * says which credits are already taken off the bills.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { SUPPLIER_CREDIT_METHOD_LABELS } from "@/components/transactions/supplier-credit-rules";
import {
  buildPostingPlan,
  stockMovementsFor,
  type PostingChartAccount,
  type PostingStockItem,
  type PostingTransactionInput,
} from "@/lib/posting-rules";

function rec(partial: Partial<AdminRecord> & Pick<AdminRecord, "id" | "module" | "name" | "code">): AdminRecord {
  return {
    category: "Standard",
    primaryMetricLabel: "Balance",
    primaryMetricValue: "₦0.00 CR",
    contactOrNote: "",
    isActive: true,
    details: {},
    ...partial,
  } as AdminRecord;
}

const account = (code: string, name: string, category: string) =>
  rec({ id: `acc-${code}`, module: "accounts", code, name, category } as Partial<AdminRecord> &
    Pick<AdminRecord, "id" | "module" | "name" | "code">);

const SUPPLIER = "Eko Diesel & Haulage Ltd";
const POST = "Post Supplier Credit";

const posted: Record<string, unknown>[] = [];
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (String(url).startsWith("/api/transactions") && init?.method === "POST") {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    posted.push(body);
    const posts = body.status !== "Draft" && body.status !== "Voided";
    return new Response(
      JSON.stringify(
        posts
          ? { posted: true, voucherId: "v1", voucherNumber: "JV-2026-0400", reference: body.reference }
          : { posted: false, reference: body.reference },
      ),
      { status: 200 },
    );
  }
  return new Response("{}", { status: 404 });
});

/** ₦100,000 + 7.5% VAT, 5% WHT held back: 2 inverters at ₦30,000 (stock) and 4 batteries at ₦10,000. */
function bill(): TransactionRecord {
  return {
    id: "bill-1",
    typeId: "bills",
    reference: "BILL-2026-010",
    counterparty: SUPPLIER,
    counterpartyId: "ven-1",
    date: "2026-12-01",
    dueDate: "2026-12-31",
    status: "Posted",
    vatEnabled: true,
    amountNgn: 107_500,
    vatAmountNgn: 7_500,
    whtRatePct: 5,
    whtAmountNgn: 5_000,
    paymentMethod: "NIP Transfer on Due Date",
    bankOrGlAccount: "",
    memo: "",
    details: {},
    lineItems: [
      { id: "l1", description: "Inverter 5kVA", accountCode: "1310 Merchandise Inventory", quantity: 2, unitPriceNgn: 30_000, vatApplicable: true, itemId: "itm-1" },
      { id: "l2", description: "Battery 200Ah", accountCode: "6130 Power & Diesel", quantity: 4, unitPriceNgn: 10_000, vatApplicable: true },
    ],
  } as TransactionRecord;
}

const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1310", name: "Merchandise Inventory", category: "ASSET" },
  { code: "2110", name: "Trade Accounts Payable", category: "LIABILITY" },
  { code: "2215", name: "Recoverable Input VAT", category: "ASSET" },
  { code: "2220", name: "Withholding Tax (WHT) Payable", category: "LIABILITY" },
  { code: "5010", name: "Cost of Goods Sold (COGS)", category: "EXPENSE" },
  { code: "6130", name: "Power & Diesel", category: "EXPENSE" },
];
const STOCK: PostingStockItem = {
  id: "itm-1",
  code: "SKU-501",
  name: "Inverter 5kVA",
  module: "inventory",
  details: { itemClass: "Stock Item", qtyOnHand: "3", lastUnitCost: "18000", glInventoryAcct: "1310", glCogsAcct: "5010" },
};

function journal(body: unknown) {
  const plan = buildPostingPlan(body as PostingTransactionInput, { chart: CHART, stockItems: [STOCK] });
  if (plan.kind !== "post") throw new Error(plan.kind === "error" ? plan.message : plan.reason);
  const dr = plan.lines.reduce((s, l) => s + l.debitKobo, 0);
  const cr = plan.lines.reduce((s, l) => s + l.creditKobo, 0);
  expect(dr).toBe(cr);
  return plan.lines.filter((l) => l.debitKobo || l.creditKobo).map((l) => [l.accountCode, l.debitKobo / 100, l.creditKobo / 100]);
}

beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  posted.length = 0;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/transactions/vendor-credit-memos/new");
  upsertAdminRecord(account("1110", "Zenith Bank Operating Account", "Assets — Current"));
  upsertAdminRecord(account("1310", "Merchandise Inventory", "Assets — Current"));
  upsertAdminRecord(account("2110", "Trade Accounts Payable", "Liabilities — Current"));
  upsertAdminRecord(account("2215", "Recoverable Input VAT", "Assets — Current"));
  upsertAdminRecord(account("2220", "Withholding Tax (WHT) Payable", "Liabilities — Current"));
  upsertAdminRecord(account("4010", "Retail & Online Sales Revenue", "Revenue"));
  upsertAdminRecord(account("5010", "Cost of Goods Sold (COGS)", "Expenses"));
  upsertAdminRecord(account("6130", "Power & Diesel", "Expenses"));
  upsertAdminRecord(rec({ id: "ven-1", module: "vendors", name: SUPPLIER, code: "VEN-100", details: { email: "ap@ekodiesel.ng" } }));
  upsertAdminRecord(
    rec({ id: "itm-1", module: "inventory", name: "Inverter 5kVA", code: "SKU-501", details: { itemClass: "Stock Item", qtyOnHand: "3", lastUnitCost: "18000" } }),
  );
  upsertTransaction(bill());
});
afterEach(() => vi.unstubAllGlobals());

function pickSupplier(name: string) {
  fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: name } });
  fireEvent.click(screen.getAllByRole("option", { name: new RegExp(name) })[0]!);
}

async function openEditor() {
  render(<TransactionRecordEditorWorkspace mode="create" typeId="vendor-credit-memos" />);
  await screen.findByRole("button", { name: POST });
}

async function alertText(): Promise<string> {
  return (await screen.findByRole("alert")).textContent ?? "";
}

/** Pick the bill and copy its lines; the blank starting line animates out, so wait for it to go. */
async function copyBillLines(panel: HTMLElement) {
  fireEvent.change(within(panel).getByLabelText("Bill being credited"), { target: { value: "bill-1" } });
  fireEvent.click(within(panel).getByRole("button", { name: "Copy the lines of BILL-2026-010" }));
  await waitFor(() => expect(screen.getAllByLabelText("Line 1 Description")).toHaveLength(1));
  await waitFor(() => expect((screen.getByLabelText("Line 1 Description") as HTMLInputElement).value).toBe("Inverter 5kVA"));
}

/** Credit one inverter only: quantity 1, battery line removed. */
async function creditOneInverter() {
  fireEvent.change(screen.getByLabelText("Line 1 Quantity"), { target: { value: "1" } });
  fireEvent.blur(screen.getByLabelText("Line 1 Quantity"));
  fireEvent.click(screen.getByRole("button", { name: "Remove line 2" }));
  await waitFor(() => expect(screen.queryAllByLabelText("Line 2 Description")).toHaveLength(0), { timeout: 3000 });
}

describe("supplier credit: what it needs", () => {
  it("won't post without a supplier or a described line, and posts nothing (A1)", async () => {
    await openEditor();
    fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: "5000" } });
    fireEvent.blur(screen.getByLabelText("Line 1 Unit Price (NGN)"));
    fireEvent.click(screen.getByRole("button", { name: POST }));
    expect(await alertText()).toMatch(/Pick the supplier this is for/);

    pickSupplier(SUPPLIER);
    fireEvent.click(screen.getByRole("button", { name: POST }));
    expect(await alertText()).toMatch(/Line 1 needs a description of what is being credited/);
    expect(posted).toHaveLength(0);
  });

  it("refuses a name that isn't a supplier in Admin (A1)", async () => {
    await openEditor();
    fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: "Somebody Else Ltd" } });
    fireEvent.change(screen.getByLabelText("Line 1 Description"), { target: { value: "Rebate" } });
    fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: "5000" } });
    fireEvent.blur(screen.getByLabelText("Line 1 Unit Price (NGN)"));
    fireEvent.click(screen.getByRole("button", { name: POST }));
    expect(await alertText()).toMatch(/isn't a supplier in Admin/);
    expect(posted).toHaveLength(0);
  });

  it("uses plain labels, no due date, no free-text bill box, buttons instead of a status list (A4, A8, C1-C5)", async () => {
    await openEditor();
    expect(screen.getByLabelText(/Credit number/)).toBeTruthy();
    expect(screen.getByLabelText("Reason for the credit")).toBeTruthy();
    expect(screen.queryByLabelText(/Applies to Bill/)).toBeNull();
    expect(screen.queryByText(/\+ /)).toBeNull();
    expect(screen.getByRole("button", { name: /Save (as )?Draft/ })).toBeTruthy();
    const panel = screen.getByTestId("supplier-credit-panel");
    expect(within(panel).getByRole("group", { name: "How the credit is settled" })).toBeTruthy();
    expect(within(panel).getByText(/Pick the supplier to see their bills/)).toBeTruthy();
    expect(screen.getByText("It lowers this job's costs.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Full" }));
    expect(screen.queryByLabelText(/Due/)).toBeNull();
    expect(screen.queryByLabelText(/Status/)).toBeNull();
    // Line accounts: stock, assets bought and expenses only (no bank, revenue, tax or payables).
    const options = Array.from((screen.getByLabelText("Line 1 Account") as HTMLSelectElement).options).map((o) => o.value);
    expect(options).toEqual(expect.arrayContaining(["1310 Merchandise Inventory", "6130 Power & Diesel"]));
    for (const banned of ["1110", "2110", "2215", "2220", "4010"]) {
      expect(options.some((o) => o.startsWith(banned))).toBe(false);
    }
    fireEvent.click(await screen.findByRole("tab", { name: "Notes" }));
    expect(screen.getByLabelText("Notes")).toBeTruthy();
    expect(screen.queryByLabelText(/Payment \/ Rail Method/)).toBeNull();
  });
});

describe("supplier credit: against a bill", () => {
  it("copies the bill's lines, gives back its WHT, comes off that bill and posts the return at cost (A2, A6, A7, B1, B3, B4)", async () => {
    await openEditor();
    pickSupplier(SUPPLIER);
    const panel = await screen.findByTestId("supplier-credit-panel");
    const balance = await within(panel).findByTestId("supplier-credit-balance");
    expect(balance.textContent).toMatch(/Before this credit.*You owe them ₦102,500\.00/);

    fireEvent.change(within(panel).getByLabelText("Bill being credited"), { target: { value: "bill-1" } });
    expect(within(panel).getByText(/You still owe ₦102,500\.00 on BILL-2026-010/)).toBeTruthy();
    await copyBillLines(panel);
    expect((screen.getByLabelText("Line 2 Description") as HTMLInputElement).value).toBe("Battery 200Ah");
    await creditOneInverter();

    // ₦30,000 + VAT 2,250 − WHT 1,500 (5% on ₦30,000) = ₦30,750 off what you owe.
    expect(await within(panel).findByTestId("supplier-credit-wht")).toHaveProperty("textContent", expect.stringMatching(/₦1,500\.00 of WHT is given back/));
    await waitFor(() => expect(balance.textContent).toMatch(/After this credit.*You owe them ₦71,750\.00/));

    fireEvent.change(screen.getByLabelText("Reason for the credit"), { target: { value: "Damaged or faulty goods" } });
    fireEvent.click(screen.getByRole("button", { name: POST }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0] as unknown as TransactionRecord;
    expect(body).toMatchObject({
      typeId: "vendor-credit-memos",
      status: "Posted",
      counterparty: SUPPLIER,
      counterpartyId: "ven-1",
      amountNgn: 32_250,
      vatAmountNgn: 2_250,
      whtAmountNgn: 1_500,
      paymentMethod: SUPPLIER_CREDIT_METHOD_LABELS.reduce,
    });
    expect(body.details).toMatchObject({
      originalBillId: "bill-1",
      originalBill: "BILL-2026-010",
      billWhtRatePct: "5",
      creditReason: "Damaged or faulty goods",
    });
    expect(body.lineItems).toEqual([expect.objectContaining({ quantity: 1, unitPriceNgn: 30_000, itemId: "itm-1", sourceLineId: "l1" })]);

    // Stock leaves at cost (₦18,000), the ₦12,000 price gap goes to cost of sales.
    expect(journal(body)).toEqual([
      ["1310", 0, 18_000],
      ["5010", 0, 12_000],
      ["2215", 0, 2_250],
      ["2220", 1_500, 0],
      ["2110", 30_750, 0],
    ]);
    expect(stockMovementsFor(body as unknown as PostingTransactionInput, [STOCK])).toEqual([{ itemId: "itm-1", quantity: -1 }]);
  });

  it("refuses more than is left on the bill, or more than is still owed on it (B1)", async () => {
    // A payment already settled ₦100,000 of the bill: ₦2,500 is left.
    upsertTransaction({
      ...bill(),
      id: "pay-1",
      typeId: "payments",
      reference: "PAY-2026-001",
      whtAmountNgn: 0,
      vatAmountNgn: 0,
      amountNgn: 100_000,
      lineItems: [{ id: "p1", description: "BILL-2026-010", accountCode: "", quantity: 1, unitPriceNgn: 100_000, vatApplicable: false, linkedTxId: "bill-1", entryKind: "invoice-link" }],
    } as TransactionRecord);
    await openEditor();
    pickSupplier(SUPPLIER);
    const panel = await screen.findByTestId("supplier-credit-panel");
    await copyBillLines(panel);
    fireEvent.change(screen.getByLabelText("Line 1 Quantity"), { target: { value: "3" } });
    fireEvent.blur(screen.getByLabelText("Line 1 Quantity"));
    fireEvent.click(screen.getByRole("button", { name: POST }));
    expect(await alertText()).toMatch(/Line 1 credits 3, but only 2 of "Inverter 5kVA" on BILL-2026-010 is left to credit/);

    await creditOneInverter();
    expect(await within(panel).findByTestId("supplier-credit-over-bill")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: POST }));
    expect(await alertText()).toMatch(/more than you still owe on BILL-2026-010 \(₦2,500\.00\)/);
    expect(posted).toHaveLength(0);
  });
});

describe("supplier credit: stock and refunds", () => {
  it("won't send back more stock than is on hand (A2)", async () => {
    // 3 opening + 2 on the bill = 5 on hand.
    await openEditor();
    pickSupplier(SUPPLIER);
    fireEvent.click(screen.getByRole("button", { name: "Show stock items for line 1" }));
    fireEvent.click((await screen.findAllByRole("option", { name: /Inverter 5kVA/ }))[0]!);
    fireEvent.change(screen.getByLabelText("Line 1 Quantity"), { target: { value: "6" } });
    fireEvent.blur(screen.getByLabelText("Line 1 Quantity"));
    expect(await screen.findByTestId("stock-shortfall-warning")).toHaveProperty("textContent", expect.stringMatching(/sending back 6, 5 on hand/));
    fireEvent.click(screen.getByRole("button", { name: POST }));
    expect(await alertText()).toMatch(/You only have 5 of Inverter 5kVA in stock, so you can't send back 6/);
    expect(posted).toHaveLength(0);
  });

  it("a refund needs the bank account and debits it instead of payables (A5, B2)", async () => {
    await openEditor();
    pickSupplier(SUPPLIER);
    const panel = await screen.findByTestId("supplier-credit-panel");
    fireEvent.click(within(panel).getByLabelText(SUPPLIER_CREDIT_METHOD_LABELS.refund));
    fireEvent.change(screen.getByLabelText("Line 1 Description"), { target: { value: "Rebate on diesel" } });
    fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: "10000" } });
    fireEvent.blur(screen.getByLabelText("Line 1 Unit Price (NGN)"));
    fireEvent.click(screen.getByRole("button", { name: POST }));
    expect(await alertText()).toMatch(/Pick the bank or till account the supplier's refund came into/);

    fireEvent.change(within(panel).getByLabelText("Refund paid into"), { target: { value: "1110" } });
    // The preview follows the choice: the bank, not payables.
    fireEvent.click(screen.getByRole("button", { name: "Full" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Tax & accounts" }));
    const preview = await screen.findByTestId("journal-preview");
    expect(preview.textContent).toMatch(/1110/);
    expect(preview.textContent).not.toMatch(/2110/);
    fireEvent.click(screen.getByRole("tab", { name: "Credit" }));
    // A refund leaves what you owe as it was.
    expect(within(panel).getByTestId("supplier-credit-balance").textContent).toMatch(/After this credit.*You owe them ₦102,500\.00/);
    fireEvent.click(screen.getByRole("button", { name: POST }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0] as unknown as TransactionRecord;
    expect(body).toMatchObject({ paymentMethod: SUPPLIER_CREDIT_METHOD_LABELS.refund, amountNgn: 10_750 });
    expect(body.details).toMatchObject({ refundAccountCode: "1110" });
    const lines = journal(body);
    expect(lines.at(-1)).toEqual(["1110", 10_750, 0]);
    expect(lines.some(([code]) => code === "2110")).toBe(false);
  });

  it("can be saved as a draft, which skips the checks and doesn't post", async () => {
    await openEditor();
    pickSupplier(SUPPLIER);
    const panel = await screen.findByTestId("supplier-credit-panel");
    fireEvent.click(within(panel).getByLabelText(SUPPLIER_CREDIT_METHOD_LABELS.refund));
    fireEvent.change(screen.getByLabelText("Line 1 Description"), { target: { value: "Rebate" } });
    fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: "5000" } });
    fireEvent.blur(screen.getByLabelText("Line 1 Unit Price (NGN)"));
    fireEvent.click(screen.getByRole("button", { name: /Save (as )?Draft/ }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ status: "Draft" });
  });
});

describe("supplier credit: after posting", () => {
  it("is read only once posted, with Void and no Remove, and opens an old 'Cash Refund' credit as taken off what you owe (A3)", async () => {
    upsertTransaction({
      ...bill(),
      id: "vc-old",
      typeId: "vendor-credit-memos",
      reference: "VCM-2026-004",
      amountNgn: 10_750,
      vatAmountNgn: 750,
      whtAmountNgn: 0,
      paymentMethod: "Cash Refund",
      details: { originalBill: "GRN-2026-032" },
      lineItems: [{ id: "x", description: "Returned drums", accountCode: "6130 Power & Diesel", quantity: 1, unitPriceNgn: 10_000, vatApplicable: true }],
    } as TransactionRecord);
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="vendor-credit-memos" recordId="vc-old" />);
    await screen.findByTestId("locked-note");
    const panel = await screen.findByTestId("supplier-credit-panel");
    expect((within(panel).getByLabelText(SUPPLIER_CREDIT_METHOD_LABELS.reduce) as HTMLInputElement).checked).toBe(true);
    expect(within(panel).getByText(/Typed on this record: GRN-2026-032/)).toBeTruthy();
    expect((screen.getByTestId("editor-fields") as HTMLFieldSetElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: /Void/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Remove$/ })).toBeNull();
  });
});

describe("supplier payment page: supplier credits (B5)", () => {
  it("says which credits are already taken off the supplier's bills", async () => {
    upsertTransaction({
      ...bill(),
      id: "vc-1",
      typeId: "vendor-credit-memos",
      reference: "VCM-2026-001",
      amountNgn: 32_250,
      vatAmountNgn: 2_250,
      whtAmountNgn: 1_500,
      paymentMethod: SUPPLIER_CREDIT_METHOD_LABELS.reduce,
      details: { originalBillId: "bill-1", billWhtRatePct: "5" },
      lineItems: [{ id: "c1", description: "Inverter 5kVA", accountCode: "1310 Merchandise Inventory", quantity: 1, unitPriceNgn: 30_000, vatApplicable: true, sourceLineId: "l1" }],
    } as TransactionRecord);
    window.history.replaceState(null, "", "/transactions/payments/new");
    render(<TransactionRecordEditorWorkspace mode="create" typeId="payments" />);
    pickSupplier(SUPPLIER);
    const note = await screen.findByTestId("payment-supplier-credits");
    expect(note.textContent).toMatch(/Supplier credits already taken off these bills: VCM-2026-001 \(₦30,750\.00 on BILL-2026-010\)/);
  });

  it("says when the supplier owes you unused credit", async () => {
    upsertTransaction({
      ...bill(),
      id: "vc-2",
      typeId: "vendor-credit-memos",
      reference: "VCM-2026-002",
      amountNgn: 150_000,
      vatAmountNgn: 0,
      whtAmountNgn: 0,
      paymentMethod: SUPPLIER_CREDIT_METHOD_LABELS.reduce,
      details: {},
      lineItems: [{ id: "c1", description: "Rebate", accountCode: "6130 Power & Diesel", quantity: 1, unitPriceNgn: 150_000, vatApplicable: false }],
    } as TransactionRecord);
    window.history.replaceState(null, "", "/transactions/payments/new");
    render(<TransactionRecordEditorWorkspace mode="create" typeId="payments" />);
    pickSupplier(SUPPLIER);
    const note = await screen.findByTestId("payment-supplier-credits");
    expect(note.textContent).toMatch(/owes you ₦47,500\.00 in unused credit/);
  });
});
