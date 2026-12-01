/**
 * Receipts and payments list the party's unpaid invoices / bills to tick off, and a
 * payment linked to a document settles that document (not just the oldest one).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import axe from "axe-core";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { resetTransactionsStore, saveTransactions } from "@/components/transactions/transactions-store";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { openDocumentsForParty } from "@/components/reports/ledger-report-rows";
import { getReportDefinition } from "@/components/reports/reports-data";

const base = {
  status: "Posted",
  vatAmountNgn: 0,
  whtRatePct: 0,
  whtAmountNgn: 0,
  paymentMethod: "",
  bankOrGlAccount: "",
  memo: "",
  details: {},
} as const;

function invoice(id: string, reference: string, date: string, amountNgn: number, counterparty = "Eko Atlantic Suites Ltd"): TransactionRecord {
  return {
    ...base,
    id,
    typeId: "sales-invoicing",
    reference,
    counterparty,
    date,
    dueDate: date,
    amountNgn,
    lineItems: [{ id: `${id}-l`, description: "Fees", accountCode: "4010", quantity: 1, unitPriceNgn: amountNgn, vatApplicable: false }],
  } as TransactionRecord;
}

function receipt(id: string, lines: TransactionRecord["lineItems"], counterparty = "Eko Atlantic Suites Ltd"): TransactionRecord {
  const amountNgn = lines.reduce((s, l) => s + l.quantity * l.unitPriceNgn, 0);
  return { ...base, id, typeId: "receive-money", reference: id.toUpperCase(), counterparty, date: "2026-12-05", amountNgn, lineItems: lines } as TransactionRecord;
}

beforeEach(() => {
  resetTransactionsStore();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ ok: true, posted: true, voucherId: "v-1", voucherNumber: "JV-1" }), { status: 201 })),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("open invoices for a customer", () => {
  it("lists unpaid invoices with what is still owed, oldest first", () => {
    saveTransactions([
      invoice("i1", "INV-001", "2026-12-01", 70_578.05),
      invoice("i2", "INV-002", "2026-12-03", 10_000),
      invoice("x1", "INV-900", "2026-12-01", 5_000, "Someone Else"),
    ]);
    const docs = openDocumentsForParty("eko atlantic suites ltd ", "receivable");
    expect(docs.map((d) => [d.reference, d.outstandingNgn])).toEqual([
      ["INV-001", 70_578.05],
      ["INV-002", 10_000],
    ]);
  });

  it("a linked part-payment settles that invoice, not the oldest", () => {
    saveTransactions([
      invoice("i1", "INV-001", "2026-12-01", 70_578.05),
      invoice("i2", "INV-002", "2026-12-03", 10_000),
      receipt("r1", [
        { id: "a", description: "INV-002", accountCode: "", quantity: 1, unitPriceNgn: 4_000, vatApplicable: false, selected: true, entryKind: "invoice-link", linkedTxId: "i2" },
      ]),
    ]);
    const docs = openDocumentsForParty("Eko Atlantic Suites Ltd", "receivable");
    expect(docs.map((d) => [d.reference, d.outstandingNgn])).toEqual([
      ["INV-001", 70_578.05],
      ["INV-002", 6_000],
    ]);
    // The receipt being edited is left out, so its own invoice shows in full again.
    expect(openDocumentsForParty("Eko Atlantic Suites Ltd", "receivable", "r1")[1]!.outstandingNgn).toBe(10_000);
    // Invoice register agrees.
    const reg = getReportDefinition("invoice-register").generateRows(undefined, {});
    const status = Object.fromEntries(reg.rows.map((r) => [r.values.ref, r.values.status]));
    expect(status).toMatchObject({ "INV-001": "Open", "INV-002": "Part-paid" });
  });

  it("direct cash-sale items on a receipt do not pay off invoices", () => {
    saveTransactions([
      invoice("i1", "INV-001", "2026-12-01", 70_578.05),
      receipt("r1", [
        { id: "m", description: "Walk-in", accountCode: "4010", quantity: 1, unitPriceNgn: 20_000, vatApplicable: false, entryKind: "manual-item" },
      ]),
    ]);
    expect(openDocumentsForParty("Eko Atlantic Suites Ltd", "receivable")[0]!.outstandingNgn).toBe(70_578.05);
  });
});

describe("receipt screen", () => {
  it("shows the customer's unpaid invoice and ticking it fills in the amount owed", async () => {
    saveTransactions([invoice("i1", "INV-2026-001", "2026-12-01", 70_578.05)]);
    const { container } = render(<TransactionRecordEditorWorkspace mode="create" typeId="receive-money" />);

    expect(screen.getByText(/Choose the customer above to see their unpaid invoices/i)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Customer Paying/i), { target: { value: "Eko Atlantic Suites Ltd" } });

    const pick = await screen.findByRole("button", { name: /Pay invoice INV-2026-001, ₦70,578\.05 owed/i });
    fireEvent.click(pick);
    expect(screen.queryByRole("button", { name: /Pay invoice INV-2026-001/i })).toBeNull();
    expect(screen.getAllByText(/₦70,578\.05/).length).toBeGreaterThanOrEqual(1);

    const results = await axe.run(container);
    expect(results.violations).toHaveLength(0);
  });

  it("says when the customer has nothing unpaid", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="receive-money" />);
    fireEvent.change(screen.getByLabelText(/Customer Paying/i), { target: { value: "Lekki Phase 1 Bistro Group" } });
    expect(await screen.findByText(/Lekki Phase 1 Bistro Group has no unpaid invoices/i)).toBeTruthy();
  });
});
