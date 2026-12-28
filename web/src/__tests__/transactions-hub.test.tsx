import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { TopNavCapsule } from "@/components/TopNavCapsule";
import { TransactionsHubWorkspace } from "@/components/TransactionsHubWorkspace";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { TRANSACTION_TYPES } from "@/components/transactions/transactions-data";
import { resetTransactionsStore } from "@/components/transactions/transactions-store";
import { WorkspaceModeProvider } from "@/state/workspace-mode";

// The editor waits for the ledger to accept a record before confirming it was saved.
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL) =>
      // Supplier payments ask for approval first (the signed-in member has no limit here).
      String(url).includes("/api/payments/approve")
        ? new Response(
            JSON.stringify({ approvedBy: "Test Owner", approvedById: "u-1", approvedAt: "2026-12-22T09:00:00.000Z", selfApproved: true }),
            { status: 200 },
          )
        : new Response(JSON.stringify({ ok: true, posted: true, voucherId: "v-1", voucherNumber: "JV-2026-0001" }), {
            status: 201,
          }),
    ),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Transactions Hub & Dedicated Create/Edit Pages (Phase 5 Enterprise)", () => {
  it("renders TransactionsHubWorkspace with 6 pillars, all 27 enterprise transaction types, outline list, and zero axe violations", async () => {
    resetTransactionsStore();

    const { container } = render(
      <WorkspaceModeProvider>
        <TopNavCapsule activeTab="transactions" />
        <main id="main-content">
          <TransactionsHubWorkspace />
        </main>
      </WorkspaceModeProvider>,
    );

    expect(container.querySelectorAll("aside")).toHaveLength(0);
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: /^Transactions:/i })).toBeTruthy();

    // TopNavCapsule has Transactions link with whitespace-nowrap
    const txNavLink = screen.getByRole("link", { name: /^Transactions$/i });
    expect(txNavLink.getAttribute("href")).toBe("/transactions");
    expect(txNavLink.className).toContain("whitespace-nowrap");

    // One filter bar: money direction + a type picker grouped by the 6 pillars
    const direction = screen.getByRole("group", { name: "Money direction" });
    for (const label of ["All", "Money in", "Money out", "Other"]) {
      expect(within(direction).getByRole("button", { name: label })).toBeTruthy();
    }
    const typeSelect = screen.getByLabelText("Filter by transaction type");
    const groups = Array.from(typeSelect.querySelectorAll("optgroup")).map((g) => g.label);
    expect(groups).toEqual([
      "Money In",
      "Money Out",
      "Banking & Register",
      "Time & Payroll",
      "Ledger & Stock",
      "Follow-Ups & System",
    ]);

    // The list shows every record by default, with edit links
    expect(container.querySelector('[data-testid="transactions-outline-list"]')).toBeTruthy();
    const editInvLink = screen.getByRole("link", {
      name: /Edit INV-2026-104 Eko Atlantic Suites Ltd/i,
    });
    expect(editInvLink.getAttribute("href")).toBe("/transactions/sales-invoicing/tx-inv-104");
    expect(screen.getByText(/BIL-2026-210/i)).toBeTruthy();

    // "Money out" narrows the list
    fireEvent.click(within(direction).getByRole("button", { name: "Money out" }));
    expect(screen.getByText(/BIL-2026-210/i)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Edit INV-2026-104/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Clear filters$/i }));
    expect(screen.getByRole("link", { name: /Edit INV-2026-104/i })).toBeTruthy();

    // "New transaction" (Simple mode) opens "What happened?"; every one of the 27 types
    // stays reachable through "Show all" and the specialist types.
    fireEvent.click(screen.getByTestId("new-transaction-button"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: /What happened\?/i })).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: /A customer paid me/i }).getAttribute("href")).toBe(
      "/transactions/receive-money/new",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: /Show all transaction types/i }));
    expect(dialog.querySelector('a[href="/transactions/general-journal/new"]')).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: /specialist types/i }));
    for (const txType of TRANSACTION_TYPES) {
      const links = dialog.querySelectorAll(`a[href="/transactions/${txType.id}/new"]`);
      expect(links.length).toBeGreaterThanOrEqual(1);
    }
    fireEvent.click(within(dialog).getByRole("button", { name: /^Close$/ }));
    expect(screen.queryByRole("dialog")).toBeNull();

    const results = await axe.run(container);
    expect(results.violations).toHaveLength(0);
  }, 30000);

  it("supports Simple vs Full Creation toggle on create, persists new Sales Invoice with 7.5% VAT, and locks Edit mode to Full mode with zero axe violations", async () => {
    resetTransactionsStore();

    // 1. Creation Mode for Sales Invoice
    const { container, unmount } = render(
      <TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />,
    );

    expect(screen.getByTestId("tx-creation-mode-toggle")).toBeTruthy();
    expect(screen.getByTestId("tx-simple-pane")).toBeTruthy();
    expect(screen.queryByRole("tablist")).toBeNull();

    // Fill customer, description, qty, unit price -> auto-calculates 7.5% VAT
    // A name that isn't a customer in Admin can't be invoiced (a receivable needs a customer account).
    fireEvent.change(screen.getByLabelText(/^Customer$/i), {
      target: { value: "Victoria Island Suites Ltd" },
    });
    fireEvent.change(screen.getByLabelText("Line 1 Description"), {
      target: { value: "Hospitality Solar Backup Pack" },
    });
    fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), {
      target: { value: "100000" },
    });

    // 100,000 + 7.5% VAT = 107,500.00
    // Shown as the hero Total Value and as the footer Total.
    expect(screen.getAllByText(/₦107,500\.00/i).length).toBeGreaterThan(0);

    // Switch to Full Creation -> reveals enterprise Full tabs + GL impact preview
    fireEvent.click(screen.getByRole("button", { name: /^Full Creation$/i }));
    expect(screen.getByTestId("tx-full-pane")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Tax & Accounting/i }));
    expect(screen.getByText(/Automatic Double-Entry Impact Preview/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Post Sales Invoice/i }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/isn't a customer in Admin/);

    fireEvent.change(screen.getByLabelText(/^Customer$/i), {
      target: { value: "Abuja Civic Catering" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Post Sales Invoice/i }));
    expect(await screen.findByText(/Posted .* for Abuja Civic Catering/i)).toBeTruthy();

    const createAxe = await axe.run(container);
    expect(createAxe.violations).toHaveLength(0);
    unmount();

    // Verify persisted in TransactionsHubWorkspace
    const hubRender = render(
      <WorkspaceModeProvider>
        <TransactionsHubWorkspace />
      </WorkspaceModeProvider>,
    );
    expect(screen.getByRole("heading", { name: "Abuja Civic Catering" })).toBeTruthy();
    hubRender.unmount();

    // 2. Edit Mode: ALWAYS locked to Full Mode
    const editRender = render(
      <TransactionRecordEditorWorkspace
        mode="edit"
        typeId="sales-invoicing"
        recordId="tx-inv-104"
      />,
    );
    expect(screen.queryByTestId("tx-creation-mode-toggle")).toBeNull();
    expect(screen.getByTestId("tx-edit-full-badge")).toBeTruthy();
    expect(screen.getByTestId("tx-full-pane")).toBeTruthy();
    expect((screen.getByLabelText(/^Customer$/i) as HTMLInputElement).value).toBe(
      "Eko Atlantic Suites Ltd",
    );

    const editAxe = await axe.run(editRender.container);
    expect(editAxe.violations).toHaveLength(0);
    editRender.unmount();

    // 3. Specialized layouts spot-check (Payslip, General Journal, Inventory Adjustment)
    const payrollRender = render(
      <TransactionRecordEditorWorkspace
        mode="edit"
        typeId="payroll-entry"
        recordId="tx-payslip-104"
      />,
    );
    expect(screen.getByText(/^Pension \(8%\)$/i)).toBeTruthy();
    expect(screen.getByText("Leaves the bank")).toBeTruthy();
    payrollRender.unmount();

    const journalRender = render(
      <TransactionRecordEditorWorkspace
        mode="edit"
        typeId="general-journal"
        recordId="tx-jv-081"
      />,
    );
    expect(screen.getByTestId("journal-totals").textContent).toMatch(/Total debit₦312,500\.00Total credit₦312,500\.00/);
    journalRender.unmount();

    const adjRender = render(
      <TransactionRecordEditorWorkspace
        mode="edit"
        typeId="inventory-adjustments"
        recordId="tx-adj-015"
      />,
    );
    expect(screen.getByTestId("count-difference").textContent).toBe("−6");
    adjRender.unmount();
  }, 35000);

  it("lets users manually enter direct items on Customer Receipts and Vendor Payments without creating invoices first", async () => {
    resetTransactionsStore();

    // 1. Direct manual items on Receive Money (no invoice created first)
    const rcpt = render(
      <TransactionRecordEditorWorkspace mode="create" typeId="receive-money" />,
    );
    // Receipts start empty (an invoice payment needs no item line) with plain labels.
    expect(screen.getByText(/Cash Sale Items \(Paid Now, No Invoice\)/i)).toBeTruthy();
    expect(screen.getByText(/No invoices picked/i)).toBeTruthy();
    expect(screen.queryByLabelText("Cash Sale Item 1 Description")).toBeNull();

    fireEvent.change(screen.getByLabelText(/Customer Paying/i), {
      target: { value: "Lekki Walk-In Buyer" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add Cash Sale Item/i }));
    fireEvent.change(screen.getByLabelText("Cash Sale Item 1 Description"), {
      target: { value: "Walk-in Inverter Battery" },
    });
    fireEvent.change(screen.getByLabelText("Cash Sale Item 1 Quantity"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByLabelText("Cash Sale Item 1 Unit Price (NGN)"), {
      target: { value: "45000" },
    });

    // 2 x 45,000 = ₦90,000.00
    expect(screen.getAllByText(/₦90,000\.00/i).length).toBeGreaterThanOrEqual(1);

    // Add a second item and post without linking any invoice (a cash sale needs no Admin customer)
    fireEvent.click(screen.getByRole("button", { name: /Add Cash Sale Item/i }));
    fireEvent.change(screen.getByLabelText("Cash Sale Item 2 Description"), {
      target: { value: "Installation Cable Kit" },
    });
    fireEvent.change(screen.getByLabelText("Cash Sale Item 2 Unit Price (NGN)"), {
      target: { value: "10000" },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Post Receipt$/i }));
    expect(await screen.findByText(/Posted .* for Lekki Walk-In Buyer/i)).toBeTruthy();

    const rcptAxe = await axe.run(rcpt.container);
    expect(rcptAxe.violations).toHaveLength(0);
    rcpt.unmount();

    // 2. Direct manual items on Vendor Payments (no bill/invoice created first)
    const pay = render(
      <TransactionRecordEditorWorkspace mode="create" typeId="payments" />,
    );
    // Supplier payments start empty, bills first; an item row is added only when needed.
    expect(screen.getByText(/Bills Being Paid/i)).toBeTruthy();
    expect(screen.queryByLabelText("Item Bought 1 Description")).toBeNull();
    // No VAT switch until there is an item (a bill already carried its own VAT).
    expect(screen.queryByRole("switch", { name: /Apply 7\.5% Nigeria VAT/i })).toBeNull();

    fireEvent.change(screen.getByLabelText(/^Supplier/i), {
      target: { value: "Yaba Logistics Riders" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add an item bought \(no bill\)/i }));
    fireEvent.change(screen.getByLabelText("Item Bought 1 Description"), {
      target: { value: "Same-day dispatch run (x3)" },
    });
    fireEvent.change(screen.getByLabelText("Item Bought 1 Quantity"), {
      target: { value: "3" },
    });
    fireEvent.change(screen.getByLabelText("Item Bought 1 Unit Price (NGN)"), {
      target: { value: "5000" },
    });

    // Turning on 7.5% VAT ticks the lines already entered (each can still be unticked).
    fireEvent.click(screen.getByRole("switch", { name: /Apply 7\.5% Nigeria VAT/i }));
    expect((screen.getByLabelText("Item Bought 1 Apply 7.5% VAT") as HTMLInputElement).checked).toBe(true);
    // 15,000 + 7.5% (1,125) = ₦16,125.00
    expect(screen.getAllByText(/₦16,125\.00/i).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole("button", { name: /^Post Payment$/i }));
    expect(await screen.findByText(/Posted .* for Yaba Logistics Riders/i)).toBeTruthy();

    const payAxe = await axe.run(pay.container);
    expect(payAxe.violations).toHaveLength(0);
    pay.unmount();

    // Verify both records appear in TransactionsHubWorkspace
    const hub = render(
      <WorkspaceModeProvider>
        <TransactionsHubWorkspace />
      </WorkspaceModeProvider>,
    );
    expect(screen.getByRole("heading", { name: "Lekki Walk-In Buyer" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Money out" }));
    expect(screen.getByRole("heading", { name: "Yaba Logistics Riders" })).toBeTruthy();
    hub.unmount();
  }, 35000);

  it("has one list (no Create/List/Edit tabs), opens New transaction from ?choice=create and the N key, with zero axe violations", async () => {
    resetTransactionsStore();

    const { container, unmount } = render(
      <WorkspaceModeProvider>
        <TopNavCapsule activeTab="transactions" />
        <main id="main-content">
          <TransactionsHubWorkspace />
        </main>
      </WorkspaceModeProvider>,
    );

    expect(screen.queryByTestId("hero-choice-create")).toBeNull();
    expect(screen.queryByTestId("hero-choice-edit")).toBeNull();
    expect(container.querySelector('[data-testid="transactions-outline-list"]')).toBeTruthy();
    expect(screen.getAllByText(/CAMA 2020 s\.374/i).length).toBeGreaterThanOrEqual(1);

    // Status filter lists counts and narrows the list
    fireEvent.change(screen.getByLabelText("Filter transactions by status"), { target: { value: "Voided" } });
    expect(screen.getByText(/^Showing \d+ of \d+$/)).toBeTruthy();

    // "N" opens the picker, but not while typing in a field
    fireEvent.keyDown(screen.getByLabelText("Search transactions"), { key: "n" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(window, { key: "n" });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("searchbox", { name: /Search transaction types/i })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    const results = await axe.run(container);
    expect(results.violations).toHaveLength(0);
    unmount();

    // Old links: ?choice=create opens the picker, ?choice=edit lands on the list
    const created = render(
      <WorkspaceModeProvider>
        <TransactionsHubWorkspace initialChoice="create" />
      </WorkspaceModeProvider>,
    );
    expect(screen.getByRole("dialog")).toBeTruthy();
    created.unmount();
    render(
      <WorkspaceModeProvider>
        <TransactionsHubWorkspace initialChoice="edit" />
      </WorkspaceModeProvider>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("transactions-outline-list")).toBeTruthy();
  }, 35000);
});
