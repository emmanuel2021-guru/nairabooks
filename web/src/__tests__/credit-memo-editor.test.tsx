/**
 * The Credit Memo (credit note) page: it needs a registered customer and described lines, credits
 * a picked invoice at the prices charged, gives the credit three ways (off what they owe, refunded
 * now, or a refund of credit already on account), keeps stock lines on Sales Returns with a "back in
 * stock" choice, and posts the journal the ledger expects.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { CREDIT_MEMO_METHOD_LABELS } from "@/components/transactions/credit-memo-rules";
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
    primaryMetricValue: "₦0.00 DR",
    contactOrNote: "",
    isActive: true,
    details: {},
    ...partial,
  } as AdminRecord;
}

const account = (code: string, name: string, category = "Revenue") =>
  rec({ id: `acc-${code}`, module: "accounts", code, name, category } as Partial<AdminRecord> &
    Pick<AdminRecord, "id" | "module" | "name" | "code">);

const CUSTOMER = "Adaeze Stores Ltd";
const POST = "Post Credit Note";

const posted: Record<string, unknown>[] = [];
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (String(url).startsWith("/api/transactions") && init?.method === "POST") {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    posted.push(body);
    const posts = body.status !== "Draft" && body.status !== "Voided";
    return new Response(
      JSON.stringify(
        posts
          ? { posted: true, voucherId: "v1", voucherNumber: "JV-2026-0300", reference: body.reference }
          : { posted: false, reference: body.reference },
      ),
      { status: 200 },
    );
  }
  return new Response("{}", { status: 404 });
});

/** ₦100,000 + 7.5% VAT: 2 inverters at ₦30,000 (stock) and 4 batteries at ₦10,000. */
function invoice(): TransactionRecord {
  return {
    id: "inv-1",
    typeId: "sales-invoicing",
    reference: "INV-2026-010",
    counterparty: CUSTOMER,
    counterpartyId: "cus-1",
    date: "2026-12-01",
    dueDate: "2026-12-31",
    status: "Posted",
    vatEnabled: true,
    amountNgn: 107_500,
    vatAmountNgn: 7_500,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "NIP Bank Transfer",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [
      { id: "l1", description: "Inverter 5kVA", accountCode: "4010 Retail & Online Sales Revenue", quantity: 2, unitPriceNgn: 30_000, vatApplicable: true, itemId: "itm-1" },
      { id: "l2", description: "Battery 200Ah", accountCode: "4010 Retail & Online Sales Revenue", quantity: 4, unitPriceNgn: 10_000, vatApplicable: true },
    ],
  } as TransactionRecord;
}

const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1210", name: "Trade Accounts Receivable", category: "ASSET" },
  { code: "1310", name: "Merchandise Inventory", category: "ASSET" },
  { code: "2210", name: "Output VAT Payable (7.5% NRS)", category: "LIABILITY" },
  { code: "4010", name: "Retail & Online Sales Revenue", category: "REVENUE" },
  { code: "4050", name: "Sales Returns & Allowances", category: "REVENUE" },
  { code: "5010", name: "Cost of Goods Sold (COGS)", category: "EXPENSE" },
];
const STOCK: PostingStockItem = {
  id: "itm-1",
  code: "SKU-501",
  name: "Inverter 5kVA",
  module: "inventory",
  details: { itemClass: "Stock Item", qtyOnHand: "8", lastUnitCost: "18000", glInventoryAcct: "1310", glCogsAcct: "5010" },
};

/** The journal the ledger would post for a saved body: [account, debit ₦, credit ₦], balanced. */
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
  window.history.replaceState(null, "", "/transactions/credit-memos/new");
  upsertAdminRecord(account("1110", "Zenith Bank Operating Account", "Assets — Current"));
  upsertAdminRecord(account("1210", "Trade Accounts Receivable", "Assets — Current"));
  upsertAdminRecord(account("1310", "Merchandise Inventory", "Assets — Current"));
  upsertAdminRecord(account("2210", "Output VAT Payable (7.5% NRS)", "Liabilities — Current"));
  upsertAdminRecord(account("4010", "Retail & Online Sales Revenue"));
  upsertAdminRecord(account("4050", "Sales Returns & Allowances"));
  upsertAdminRecord(account("5010", "Cost of Goods Sold (COGS)", "Expenses"));
  upsertAdminRecord(rec({ id: "cus-1", module: "customers", name: CUSTOMER, code: "CUS-100", details: { email: "accounts@adaeze.ng", phone1: "08031234567" } }));
  upsertAdminRecord(
    rec({ id: "itm-1", module: "inventory", name: "Inverter 5kVA", code: "SKU-501", details: { itemClass: "Stock Item", salesPrice: "30000", qtyOnHand: "8", lastUnitCost: "18000" } }),
  );
  upsertTransaction(invoice());
});
afterEach(() => vi.unstubAllGlobals());

function pickCustomer(name: string) {
  fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: name } });
  fireEvent.click(screen.getByRole("option", { name: new RegExp(name) }));
}

async function openEditor() {
  render(<TransactionRecordEditorWorkspace mode="create" typeId="credit-memos" />);
  await screen.findByRole("button", { name: POST });
}

/** Pick the invoice and copy its lines; the blank starting line animates out, so wait for it to go. */
async function copyInvoiceLines(panel: HTMLElement) {
  fireEvent.change(within(panel).getByLabelText("Invoice being credited"), { target: { value: "inv-1" } });
  fireEvent.click(within(panel).getByRole("button", { name: "Copy its lines" }));
  await waitFor(() => expect(screen.getAllByLabelText("Line 1 Description")).toHaveLength(1));
  await waitFor(() => expect((screen.getByLabelText("Line 1 Description") as HTMLInputElement).value).toBe("Inverter 5kVA"));
}

/** Credit just one inverter: quantity 1, battery line removed. */
async function creditOneInverter() {
  fireEvent.change(screen.getByLabelText("Line 1 Quantity"), { target: { value: "1" } });
  fireEvent.blur(screen.getByLabelText("Line 1 Quantity"));
  fireEvent.click(screen.getByRole("button", { name: "Remove line 2" }));
  await waitFor(() => expect(screen.queryAllByLabelText("Line 2 Description")).toHaveLength(0));
}

async function alertText(): Promise<string> {
  return (await screen.findByRole("alert")).textContent ?? "";
}

describe("credit note: what it needs", () => {
  it("won't post without a customer or with an undescribed line, and posts nothing (A1)", async () => {
    await openEditor();
    fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: "5000" } });
    fireEvent.blur(screen.getByLabelText("Line 1 Unit Price (NGN)"));
    fireEvent.click(screen.getByRole("button", { name: POST }));
    expect(await alertText()).toMatch(/Pick the customer/);

    pickCustomer(CUSTOMER);
    fireEvent.click(screen.getByRole("button", { name: POST }));
    expect(await alertText()).toMatch(/Line 1 needs a description of what is being credited/);
    expect(posted).toHaveLength(0);
  });

  it("uses plain labels, has no due date, and titles the preview 'What this posts' (C1, C2, C4)", async () => {
    await openEditor();
    expect(screen.getByLabelText(/Credit Note #/)).toBeTruthy();
    expect(screen.queryByLabelText("Due Date")).toBeNull();
    const panel = screen.getByTestId("credit-note-panel");
    expect(within(panel).getByRole("group", { name: "How the credit is given" })).toBeTruthy();
    expect(within(panel).getByText(/Pick the customer to see their invoices and balance/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Full Creation" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Tax & Accounting" }));
    expect(within(await screen.findByTestId("journal-preview")).getByText("What this posts")).toBeTruthy();
  });
});

describe("credit note: against an invoice", () => {
  it("copies the invoice's lines, takes the credit off that invoice and posts the return (A3, A4, B1, B2, B4)", async () => {
    await openEditor();
    pickCustomer(CUSTOMER);
    const panel = await screen.findByTestId("credit-note-panel");
    const balance = await within(panel).findByTestId("credit-note-balance");
    expect(balance.textContent).toMatch(/Before this credit note.*107,500\.00/);

    fireEvent.change(within(panel).getByLabelText("Invoice being credited"), { target: { value: "inv-1" } });
    expect(within(panel).getByText(/INV-2026-010 still owes ₦107,500\.00/)).toBeTruthy();

    // Both lines come over at the invoice prices, on Sales Returns; the inverter is a stock line.
    await copyInvoiceLines(panel);
    expect((screen.getByLabelText("Line 2 Description") as HTMLInputElement).value).toBe("Battery 200Ah");
    const backInStock = screen.getByLabelText("Line 1 Back in stock") as HTMLInputElement;
    expect(backInStock.checked).toBe(true);
    expect(screen.queryByLabelText("Line 2 Back in stock")).toBeNull();

    // Credit one inverter only.
    await creditOneInverter();
    await waitFor(() => expect(balance.textContent).toMatch(/After this credit note.*75,250\.00/));

    fireEvent.click(screen.getByRole("button", { name: POST }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0] as unknown as TransactionRecord;
    expect(body).toMatchObject({
      typeId: "credit-memos",
      status: "Posted",
      counterparty: CUSTOMER,
      counterpartyId: "cus-1",
      amountNgn: 32_250,
      vatAmountNgn: 2_250,
      paymentMethod: CREDIT_MEMO_METHOD_LABELS.reduce,
    });
    expect(body.details).toMatchObject({ originalInvoiceId: "inv-1" });
    expect(body.lineItems).toEqual([
      expect.objectContaining({ quantity: 1, unitPriceNgn: 30_000, itemId: "itm-1", returnToStock: true, sourceLineId: "l1", accountCode: expect.stringMatching(/^4050/) }),
    ]);

    // Dr Sales Returns 30,000 + Output VAT 2,250; stock back at cost; Cr Receivables 32,250.
    expect(journal(body)).toEqual([
      ["4050", 30_000, 0],
      ["1310", 18_000, 0],
      ["5010", 0, 18_000],
      ["2210", 2_250, 0],
      ["1210", 0, 32_250],
    ]);
    expect(stockMovementsFor(body as unknown as PostingTransactionInput, [STOCK])).toEqual([{ itemId: "itm-1", quantity: 1 }]);
  });

  it("refuses to credit more than the invoice still owes, or more than was invoiced", async () => {
    upsertTransaction({
      ...invoice(),
      id: "rcpt-1",
      typeId: "receive-money",
      reference: "RCT-2026-001",
      amountNgn: 100_000,
      vatAmountNgn: 0,
      lineItems: [{ id: "p1", description: "Part payment", accountCode: "", quantity: 1, unitPriceNgn: 100_000, vatApplicable: false, linkedTxId: "inv-1" }],
    } as TransactionRecord);
    await openEditor();
    pickCustomer(CUSTOMER);
    const panel = await screen.findByTestId("credit-note-panel");
    await copyInvoiceLines(panel);

    expect(await within(panel).findByTestId("credit-over-invoice")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: POST }));
    expect(await alertText()).toMatch(/is more than INV-2026-010 still owes \(₦7,500\.00\)/);

    fireEvent.change(screen.getByLabelText("Line 1 Quantity"), { target: { value: "3" } });
    fireEvent.blur(screen.getByLabelText("Line 1 Quantity"));
    fireEvent.click(screen.getByRole("button", { name: POST }));
    await waitFor(async () => expect(await alertText()).toMatch(/Line 1 credits 3, but only 2 of "Inverter 5kVA"/));
    expect(posted).toHaveLength(0);
  });

  it("a stock line not back in stock moves no stock or cost (B3), and a stock pick stays on Sales Returns (A5)", async () => {
    await openEditor();
    pickCustomer(CUSTOMER);
    const panel = await screen.findByTestId("credit-note-panel");
    await copyInvoiceLines(panel);
    fireEvent.click(screen.getByLabelText("Line 1 Back in stock"));
    await creditOneInverter();

    fireEvent.click(screen.getByRole("button", { name: POST }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0] as unknown as TransactionRecord;
    expect(body.lineItems[0]).toMatchObject({ itemId: "itm-1", returnToStock: false, accountCode: expect.stringMatching(/^4050/) });
    expect(journal(body)).toEqual([
      ["4050", 30_000, 0],
      ["2210", 2_250, 0],
      ["1210", 0, 32_250],
    ]);
    expect(stockMovementsFor(body as unknown as PostingTransactionInput, [STOCK])).toEqual([]);
  });
});

describe("credit note: refunds", () => {
  it("a refund now needs the bank account and credits it instead of receivables", async () => {
    await openEditor();
    pickCustomer(CUSTOMER);
    const panel = await screen.findByTestId("credit-note-panel");
    fireEvent.click(within(panel).getByLabelText(CREDIT_MEMO_METHOD_LABELS.refund));
    await copyInvoiceLines(panel);
    await creditOneInverter();

    fireEvent.click(screen.getByRole("button", { name: POST }));
    expect(await alertText()).toMatch(/Pick the bank or till account the refund is paid from/);

    fireEvent.change(within(panel).getByLabelText("Refund paid from"), { target: { value: "1110" } });
    // A refund leaves what they owe as it was.
    expect(within(panel).getByTestId("credit-note-balance").textContent).toMatch(/After this credit note.*107,500\.00/);
    fireEvent.click(screen.getByRole("button", { name: POST }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0] as unknown as TransactionRecord;
    expect(body).toMatchObject({ paymentMethod: CREDIT_MEMO_METHOD_LABELS.refund, amountNgn: 32_250 });
    expect(body.details).toMatchObject({ refundAccountCode: "1110", originalInvoiceId: "inv-1" });
    expect(journal(body).at(-1)).toEqual(["1110", 0, 32_250]);
    expect(journal(body).some(([code]) => code === "1210")).toBe(false);
  });

  it("refunds credit already on the account, no more than they have, with no goods or VAT", async () => {
    // They overpaid the invoice by ₦20,000.
    upsertTransaction({
      ...invoice(),
      id: "rcpt-1",
      typeId: "receive-money",
      reference: "RCT-2026-001",
      amountNgn: 127_500,
      vatAmountNgn: 0,
      lineItems: [{ id: "p1", description: "Payment", accountCode: "", quantity: 1, unitPriceNgn: 127_500, vatApplicable: false }],
    } as TransactionRecord);
    await openEditor();
    pickCustomer(CUSTOMER);
    const panel = await screen.findByTestId("credit-note-panel");
    fireEvent.click(within(panel).getByLabelText(CREDIT_MEMO_METHOD_LABELS["refund-credit"]));
    expect(await within(panel).findByText(/has ₦20,000\.00 of credit with you/)).toBeTruthy();
    expect(within(panel).queryByLabelText("Invoice being credited")).toBeNull();

    fireEvent.change(within(panel).getByLabelText("Refund paid from"), { target: { value: "1110" } });
    fireEvent.change(within(panel).getByLabelText("Amount to refund (₦)"), { target: { value: "25000" } });
    fireEvent.click(screen.getByRole("button", { name: POST }));
    expect(await alertText()).toMatch(/They only have ₦20,000\.00 of credit to refund/);

    fireEvent.change(within(panel).getByLabelText("Amount to refund (₦)"), { target: { value: "15000" } });
    await waitFor(() => expect(within(panel).getByTestId("credit-note-balance").textContent).toMatch(/After this credit note.*5,000\.00/));
    fireEvent.click(screen.getByRole("button", { name: POST }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0] as unknown as TransactionRecord;
    expect(body).toMatchObject({ paymentMethod: CREDIT_MEMO_METHOD_LABELS["refund-credit"], amountNgn: 15_000, vatAmountNgn: 0 });
    expect(journal(body)).toEqual([
      ["1210", 15_000, 0],
      ["1110", 0, 15_000],
    ]);
  });
});

describe("credit note: after posting", () => {
  it("is read only once posted and opens an old 'Cash / Transfer Refund' memo as taken off what they owe", async () => {
    upsertTransaction({
      ...invoice(),
      id: "cm-old",
      typeId: "credit-memos",
      reference: "CRM-2026-005",
      amountNgn: 10_750,
      vatAmountNgn: 750,
      paymentMethod: "Cash / Transfer Refund",
      details: { originalInvoice: "INV-2026-010" },
      lineItems: [{ id: "x", description: "Returned goods", accountCode: "4050 Sales Returns & Allowances", quantity: 1, unitPriceNgn: 10_000, vatApplicable: true }],
    } as TransactionRecord);
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="credit-memos" recordId="cm-old" />);
    await screen.findByTestId("locked-note");
    const panel = await screen.findByTestId("credit-note-panel");
    expect((within(panel).getByLabelText(CREDIT_MEMO_METHOD_LABELS.reduce) as HTMLInputElement).checked).toBe(true);
    expect(within(panel).getByText(/Typed on this record: INV-2026-010/)).toBeTruthy();
    expect((screen.getByTestId("editor-fields") as HTMLFieldSetElement).disabled).toBe(true);
    expect(screen.getByRole("link", { name: "Send CRM-2026-005 to Adaeze Stores Ltd on WhatsApp" })).toBeTruthy();
  });

  it("can be saved as a draft, which skips the checks and doesn't post", async () => {
    await openEditor();
    pickCustomer(CUSTOMER);
    const panel = await screen.findByTestId("credit-note-panel");
    fireEvent.click(within(panel).getByLabelText(CREDIT_MEMO_METHOD_LABELS.refund));
    fireEvent.change(screen.getByLabelText("Line 1 Description"), { target: { value: "Goodwill credit" } });
    fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: "5000" } });
    fireEvent.blur(screen.getByLabelText("Line 1 Unit Price (NGN)"));
    fireEvent.click(screen.getByRole("button", { name: "Save as Draft" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ status: "Draft" });
  });
});
