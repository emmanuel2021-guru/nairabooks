/**
 * Transactions for non-accountants: "What happened?" choices, plain-English names,
 * specialist types tucked away in Simple mode, and "Record payment" on unpaid invoices.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { TOAST_MS, TransactionsHubWorkspace } from "@/components/TransactionsHubWorkspace";
import { DashboardPageHeader } from "@/components/workspace/DashboardKit";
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
    render(
      <WorkspaceModeProvider initialMode="pro">
        <TransactionsHubWorkspace initialChoice="create" />
      </WorkspaceModeProvider>,
    );
    expect(screen.getByRole("heading", { name: /Record a New Transaction/i })).toBeTruthy();
    for (const t of TRANSACTION_TYPES) {
      expect(document.querySelector(`a[href="/transactions/${t.id}/new"]`), t.id).toBeTruthy();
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
    const typeSelect = screen.getByLabelText("Filter by transaction type");
    expect(within(typeSelect).getByRole("option", { name: /Send an invoice \(1\)/i })).toBeTruthy();
    expect(within(typeSelect).queryByRole("option", { name: /Bank a batch of receipts/i })).toBeNull();

    const pay = screen.getByRole("link", { name: /Record payment for INV-2026-001 Eko Atlantic Suites Ltd/i });
    expect(pay.getAttribute("href")).toBe(
      "/transactions/receive-money/new?party=Eko+Atlantic+Suites+Ltd&link=inv-honey-1",
    );
    expect(screen.getByText(/₦70,578\.05 still owed to you/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Clear$/ })).toBeNull();

    // Clean rows: short date, no auto-generated note, the rest behind the ⋯ menu.
    expect(screen.getAllByText(/^1 Dec( 2026)?$/).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("Sales Invoice recorded in NairaBooks")).toBeNull();
    const more = screen.getByRole("button", { name: /More actions for INV-2026-001/i });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    const menu = screen.getByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Mark cleared" })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: /Open and edit/i }).getAttribute("href")).toBe(
      "/transactions/sales-invoicing/inv-honey-1",
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();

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

describe("Refresh", () => {
  it("re-reads the records and says so", () => {
    render(
      <WorkspaceModeProvider>
        <TransactionsHubWorkspace initialChoice="list" />
      </WorkspaceModeProvider>,
    );
    expect(screen.queryByText("INV-2026-001 · Send an invoice")).toBeNull();
    // Another tab saved a record: the storage changed without this page hearing about it.
    saveTransactions([invoice]);
    fireEvent.click(screen.getByRole("button", { name: "Refresh figures" }));
    expect(screen.getByRole("heading", { name: "Eko Atlantic Suites Ltd" })).toBeTruthy();
    expect(screen.getByText("Figures refreshed.")).toBeTruthy();
  });

  it("the confirmation goes away on its own", async () => {
    // Fake only the message timer; the fade-out animation runs on real frames.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      render(
        <WorkspaceModeProvider>
          <TransactionsHubWorkspace initialChoice="list" />
        </WorkspaceModeProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Refresh figures" }));
      expect(screen.getByText("Figures refreshed.")).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(TOAST_MS - 500);
      });
      expect(screen.getByText("Figures refreshed.")).toBeTruthy();
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      vi.useRealTimers();
      await waitFor(() => expect(screen.queryByText("Figures refreshed.")).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });

  it("the page header shows no refresh icon when the page cannot refresh", () => {
    const { container } = render(<DashboardPageHeader pageTitle="X" summary="Y" />);
    expect(screen.queryByRole("button", { name: "Refresh figures" })).toBeNull();
    expect(container.querySelector("svg.lucide-refresh-cw")).toBeNull();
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
