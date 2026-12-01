/**
 * Transactions for non-accountants: "What happened?" choices, plain-English names,
 * specialist types tucked away in Simple mode, and "Record payment" on unpaid invoices.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { TransactionsHubWorkspace } from "@/components/TransactionsHubWorkspace";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { resetTransactionsStore, saveTransactions } from "@/components/transactions/transactions-store";
import { TRANSACTION_TYPES, type TransactionRecord } from "@/components/transactions/transactions-data";
import { PLAIN_TYPE_NAMES, SPECIALIST_TYPES, WHAT_HAPPENED_CHOICES } from "@/components/transactions/plain-language";
import { WorkspaceModeProvider } from "@/state/workspace-mode";

const invoice: TransactionRecord = {
  id: "inv-honey-1",
  typeId: "sales-invoicing",
  reference: "INV-2026-001",
  counterparty: "Eko Atlantic Suites Ltd",
  date: "2026-12-01",
  dueDate: "2026-12-01",
  status: "Posted",
  amountNgn: 70_578.05,
  vatAmountNgn: 4_924.05,
  whtRatePct: 0,
  whtAmountNgn: 0,
  paymentMethod: "NIP Bank Transfer",
  bankOrGlAccount: "",
  memo: "Sales Invoice recorded in NairaBooks",
  lineItems: [{ id: "l1", description: "Fees", accountCode: "4010", quantity: 1, unitPriceNgn: 65_654, vatApplicable: true }],
  details: {},
};

beforeEach(() => {
  resetTransactionsStore();
  window.localStorage.removeItem("nairabooks.workspaceMode");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ ok: true, posted: true, voucherId: "v-1", voucherNumber: "JV-1" }), { status: 201 })),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("plain-language data", () => {
  it("every type has a plain name, and every choice and specialist type is a real type", () => {
    const ids = new Set(TRANSACTION_TYPES.map((t) => t.id));
    for (const t of TRANSACTION_TYPES) expect(PLAIN_TYPE_NAMES[t.id], t.id).toBeTruthy();
    for (const c of WHAT_HAPPENED_CHOICES) expect(ids.has(c.typeId), c.typeId).toBe(true);
    for (const id of SPECIALIST_TYPES) expect(ids.has(id), id).toBe(true);
    // Nothing a beginner is pointed to is hidden away.
    for (const c of WHAT_HAPPENED_CHOICES) expect(SPECIALIST_TYPES.has(c.typeId), c.typeId).toBe(false);
  });
});

describe("Create New", () => {
  it("Simple mode starts with \"What happened?\" and searches by everyday words", async () => {
    const { container } = render(
      <WorkspaceModeProvider>
        <main id="main-content">
          <TransactionsHubWorkspace initialChoice="create" />
        </main>
      </WorkspaceModeProvider>,
    );
    const choices = screen.getByRole("list", { name: /What happened\?/i });
    expect(within(choices).getAllByRole("link")).toHaveLength(WHAT_HAPPENED_CHOICES.length);
    expect(screen.getByRole("link", { name: /I paid my staff/i }).getAttribute("href")).toBe("/transactions/payroll-entry/new");

    fireEvent.change(screen.getByRole("searchbox", { name: /Search transaction types/i }), { target: { value: "late fee" } });
    expect(screen.getByRole("heading", { name: "Charge a customer a late fee" })).toBeTruthy();

    expect((await axe.run(container)).violations).toHaveLength(0);
  });

  it("Pro mode keeps the full accounting catalogue", () => {
    const { container } = render(
      <WorkspaceModeProvider initialMode="pro">
        <TransactionsHubWorkspace initialChoice="create" />
      </WorkspaceModeProvider>,
    );
    expect(screen.getByRole("heading", { name: /Record a New Transaction/i })).toBeTruthy();
    for (const t of TRANSACTION_TYPES) {
      expect(container.querySelector(`a[href="/transactions/${t.id}/new"]`), t.id).toBeTruthy();
    }
    expect(screen.getByRole("heading", { name: "Write Checks" })).toBeTruthy();
  });
});

describe("Transaction List", () => {
  it("uses plain names, hides empty specialist types, and offers Record payment on unpaid invoices", async () => {
    saveTransactions([invoice]);
    const { container } = render(
      <WorkspaceModeProvider>
        <main id="main-content">
          <TransactionsHubWorkspace initialChoice="list" />
        </main>
      </WorkspaceModeProvider>,
    );
    const chips = screen.getByRole("group", { name: /Filter by transaction type/i });
    expect(within(chips).getByRole("button", { name: /Send an invoice/i })).toBeTruthy();
    expect(within(chips).queryByRole("button", { name: /Bank a batch of receipts/i })).toBeNull();

    const pay = screen.getByRole("link", { name: /Record payment for INV-2026-001 Eko Atlantic Suites Ltd/i });
    expect(pay.getAttribute("href")).toBe(
      "/transactions/receive-money/new?party=Eko+Atlantic+Suites+Ltd&link=inv-honey-1",
    );
    expect(screen.getByText(/₦70,578\.05 still owed to you/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Clear$/ })).toBeNull();

    expect((await axe.run(container)).violations).toHaveLength(0);
  });

  it("a paid invoice no longer offers Record payment", () => {
    saveTransactions([
      invoice,
      {
        ...invoice,
        id: "rct-1",
        typeId: "receive-money",
        reference: "REC-2026-001",
        amountNgn: 70_578.05,
        vatAmountNgn: 0,
        lineItems: [
          { id: "s1", description: "INV-2026-001", accountCode: "", quantity: 1, unitPriceNgn: 70_578.05, vatApplicable: false, selected: true, entryKind: "invoice-link", linkedTxId: "inv-honey-1" },
        ],
      },
    ]);
    render(
      <WorkspaceModeProvider>
        <TransactionsHubWorkspace initialChoice="list" />
      </WorkspaceModeProvider>,
    );
    expect(screen.queryByRole("link", { name: /Record payment for INV-2026-001/i })).toBeNull();
  });
});

describe("Record payment opens a ready-to-post receipt", () => {
  it("fills in the customer and ticks the invoice", async () => {
    saveTransactions([invoice]);
    window.history.replaceState(null, "", "/transactions/receive-money/new?party=Eko+Atlantic+Suites+Ltd&link=inv-honey-1");
    render(<TransactionRecordEditorWorkspace mode="create" typeId="receive-money" />);

    expect((screen.getByLabelText(/Customer Paying/i) as HTMLInputElement).value).toBe("Eko Atlantic Suites Ltd");
    expect(await screen.findByDisplayValue("INV-2026-001")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Pay invoice INV-2026-001/i })).toBeNull();
    expect(screen.getAllByText(/₦70,578\.05/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Record a payment received")).toBeTruthy();
  });
});
