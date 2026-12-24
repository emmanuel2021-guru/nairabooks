/**
 * The Finance Charge page: it needs a customer and described lines, works the charge out from the
 * customer's overdue invoices, posts to receivables and finance income with no stock and no VAT,
 * is locked once posted, is voided with a reason, and still opens older charges.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { findTransactionById, resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { addDays } from "@/components/admin/party-rules";
import { buildPostingPlan, type PostingChartAccount, type PostingTransactionInput } from "@/lib/posting-rules";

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

/** Today in local time, as the editor dates a new document. */
const TODAY = (() => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
})();
const CUSTOMER = "Late Payer Ltd";

const posted: Record<string, unknown>[] = [];
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (String(url).startsWith("/api/transactions") && init?.method === "POST") {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    posted.push(body);
    const posts = body.status !== "Draft" && body.status !== "Voided";
    return new Response(
      JSON.stringify(
        posts
          ? { posted: true, voucherId: "v1", voucherNumber: "JV-2026-0200", reference: body.reference }
          : { posted: false, reference: body.reference },
      ),
      { status: 200 },
    );
  }
  return new Response("{}", { status: 404 });
});

/** A posted sales invoice for the customer, 40 days overdue, ₦120,000 still owed. */
function overdueInvoice(): TransactionRecord {
  return {
    id: "inv-late",
    typeId: "sales-invoicing",
    reference: "INV-2026-050",
    counterparty: CUSTOMER,
    counterpartyId: "cus-late",
    date: addDays(TODAY, -70),
    dueDate: addDays(TODAY, -40),
    status: "Posted",
    amountNgn: 120_000,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "NIP Bank Transfer",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [
      { id: "l1", description: "Supplies", accountCode: "4010 Retail & Online Sales Revenue", quantity: 1, unitPriceNgn: 120_000, vatApplicable: false },
    ],
  };
}

beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  posted.length = 0;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/transactions/finance-charge/new");
  upsertAdminRecord(account("1210", "Trade Accounts Receivable", "Assets — Current"));
  upsertAdminRecord(account("1110", "Zenith Bank Operating Account", "Assets — Current"));
  upsertAdminRecord(account("4010", "Retail & Online Sales Revenue"));
  upsertAdminRecord(account("5010", "Cost of Goods Sold (COGS)", "Expenses"));
  upsertAdminRecord(
    rec({ id: "cus-late", module: "customers", name: CUSTOMER, code: "CUS-500", details: { paymentTerms: "Net 7 Days", email: "ap@latepayer.ng" } }),
  );
  upsertAdminRecord(
    rec({ id: "itm-1", module: "inventory", name: "Inverter 5kVA", code: "SKU-501", details: { itemClass: "Stock Item", salesPrice: "465000" } }),
  );
  upsertTransaction(overdueInvoice());
});
afterEach(() => vi.unstubAllGlobals());

function pickCustomer(name: string) {
  fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: name } });
  fireEvent.click(screen.getByRole("option", { name: new RegExp(name) }));
}

async function alertText(): Promise<string> {
  return (await screen.findByRole("alert")).textContent ?? "";
}

describe("finance charge: what it needs", () => {
  it("won't post without a customer, or with a line that has no description (A1)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="finance-charge" />);
    await screen.findByRole("button", { name: "Post Finance Charge" });

    fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: "5000" } });
    fireEvent.blur(screen.getByLabelText("Line 1 Unit Price (NGN)"));
    fireEvent.click(screen.getByRole("button", { name: "Post Finance Charge" }));
    expect(await alertText()).toMatch(/Pick the customer this is for/);

    pickCustomer(CUSTOMER);
    fireEvent.click(screen.getByRole("button", { name: "Post Finance Charge" }));
    expect(await alertText()).toMatch(/Line 1 needs a description of what is being charged/);
    expect(posted).toHaveLength(0);
  });

  it("offers no stock search on the lines and only income accounts (A3, A4)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="finance-charge" />);
    await screen.findByRole("button", { name: "Post Finance Charge" });
    expect(screen.queryByRole("button", { name: /Show stock items/ })).toBeNull();
    expect(screen.getByLabelText("Line 1 Description").getAttribute("placeholder")).toMatch(/Late-payment charge/);

    fireEvent.click(screen.getByRole("button", { name: "Full Creation" }));
    const options = within(screen.getByLabelText("Line 1 Account")).getAllByRole("option").map((o) => o.textContent);
    expect(options).toContain("4090 Finance Income");
    expect(options).toContain("4010 Retail & Online Sales Revenue");
    expect(options.some((o) => /Receivable|Zenith|Cost of Goods/.test(o ?? ""))).toBe(false);
  });

  it("shows the job picker in Full mode only, and the due date from the payment terms (A7, C5)", async () => {
    upsertAdminRecord(rec({ id: "job-1", module: "jobs", name: "Hotel fit-out", code: "JOB-1", details: {} }));
    render(<TransactionRecordEditorWorkspace mode="create" typeId="finance-charge" />);
    await screen.findByRole("button", { name: "Post Finance Charge" });
    expect(screen.queryByLabelText("Job / Project")).toBeNull();
    expect(screen.getByLabelText("Payment Terms")).toHaveProperty("value", "Due on Receipt (COD)");

    // The customer's own terms (Net 7) replace "Due on Receipt" and move the due date.
    pickCustomer(CUSTOMER);
    await waitFor(() => expect(screen.getByLabelText("Payment Terms")).toHaveProperty("value", "Net 7 Days"));
    fireEvent.click(screen.getByRole("button", { name: "Full Creation" }));
    await waitFor(() => expect(screen.getByLabelText("Due Date")).toHaveProperty("value", addDays(TODAY, 7)));
  });
});

describe("finance charge: worked out from the overdue invoices", () => {
  it("shows the customer's overdue position, charges the ticked invoice and posts it (A5, B1, B2, B4)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="finance-charge" />);
    await screen.findByRole("button", { name: "Post Finance Charge" });
    pickCustomer(CUSTOMER);

    const panel = await screen.findByTestId("overdue-invoices-panel");
    const summary = within(panel).getByTestId("customer-overdue-summary");
    expect(summary.textContent).toMatch(/Owes you now₦120,000\.00/);
    expect(summary.textContent).toMatch(/Overdue₦120,000\.00\s*\(1 invoice\)/);
    expect(summary.textContent).toMatch(/Oldest overdue40 days/);

    // 2.5% a month for 40 days on ₦120,000 = ₦4,000.00
    expect(within(panel).getByLabelText("Monthly rate (%)")).toHaveProperty("value", "2.5");
    fireEvent.click(within(panel).getByLabelText("Charge INV-2026-050"));
    fireEvent.click(within(panel).getByRole("button", { name: "Add charges to the lines" }));

    // The untouched blank line the charge started with makes way for the charge line (it
    // animates out, so wait for it to go).
    await waitFor(() => expect(screen.getAllByLabelText("Line 1 Description")).toHaveLength(1));
    const description = screen.getByLabelText("Line 1 Description") as HTMLInputElement;
    expect(description.value).toBe("Late-payment charge on INV-2026-050: ₦120,000.00 overdue, 40 days at 2.5% a month");
    // The invoice is now on the charge, so it isn't offered again.
    expect(within(panel).queryByLabelText("Charge INV-2026-050")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Post Finance Charge" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0] as unknown as TransactionRecord & { vatEnabled: boolean };
    expect(body).toMatchObject({
      typeId: "finance-charge",
      status: "Posted",
      counterparty: CUSTOMER,
      counterpartyId: "cus-late",
      amountNgn: 4000,
      vatAmountNgn: 0,
      paymentMethod: "Percent of the overdue balance",
      dueDate: addDays(TODAY, 7),
    });
    expect(body.details).toMatchObject({ chargeRatePct: "2.5", paymentTerms: "Net 7 Days" });
    expect(body.details?.overdueDays).toBeUndefined();
    expect(body.lineItems).toEqual([
      expect.objectContaining({ unitPriceNgn: 4000, quantity: 1, vatApplicable: false, chargedOnTxId: "inv-late", chargedThrough: TODAY }),
    ]);
    expect(body.lineItems[0]?.itemId).toBeUndefined();

    // The accounting, by the ledger's own rules: Dr receivables / Cr finance income ₦4,000, balanced.
    const chart: PostingChartAccount[] = [
      { code: "1210", name: "Trade Accounts Receivable", category: "ASSET" },
      { code: "4010", name: "Retail & Online Sales Revenue", category: "REVENUE" },
    ];
    const plan = buildPostingPlan(body as unknown as PostingTransactionInput, { chart });
    if (plan.kind !== "post") throw new Error(plan.kind);
    expect(plan.lines.map((l) => [l.accountCode, l.debitKobo, l.creditKobo])).toEqual(
      expect.arrayContaining([
        ["1210", 400000, 0],
        ["4090", 0, 400000],
      ]),
    );
    expect(plan.stockMovements).toEqual([]);
  });

  it("works out a flat fee per invoice (C1, C2)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="finance-charge" />);
    await screen.findByRole("button", { name: "Post Finance Charge" });
    pickCustomer(CUSTOMER);
    const panel = await screen.findByTestId("overdue-invoices-panel");
    fireEvent.change(within(panel).getByLabelText("How the charge is worked out"), { target: { value: "flat" } });
    fireEvent.change(within(panel).getByLabelText("Flat fee per invoice (₦)"), { target: { value: "7500" } });
    fireEvent.click(within(panel).getByLabelText("Charge INV-2026-050"));
    fireEvent.click(within(panel).getByRole("button", { name: "Add charges to the lines" }));
    fireEvent.click(screen.getByRole("button", { name: "Post Finance Charge" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ amountNgn: 7500, paymentMethod: "Flat fee per invoice" });
  });

  it("doesn't offer an invoice already charged up to today by an earlier charge", async () => {
    upsertTransaction({
      ...overdueInvoice(),
      id: "fc-earlier",
      typeId: "finance-charge",
      reference: "FCH-2026-009",
      amountNgn: 4000,
      dueDate: TODAY,
      lineItems: [
        { id: "x", description: "Earlier charge", accountCode: "", quantity: 1, unitPriceNgn: 4000, vatApplicable: false, chargedOnTxId: "inv-late", chargedThrough: TODAY },
      ],
    });
    render(<TransactionRecordEditorWorkspace mode="create" typeId="finance-charge" />);
    await screen.findByRole("button", { name: "Post Finance Charge" });
    pickCustomer(CUSTOMER);
    expect(await screen.findByTestId("no-chargeable-invoices")).toBeTruthy();
  });
});

describe("finance charge: after posting", () => {
  function savedCharge(partial: Partial<TransactionRecord> = {}): TransactionRecord {
    return {
      ...overdueInvoice(),
      id: "fc-saved",
      typeId: "finance-charge",
      reference: "FCH-2026-020",
      amountNgn: 4000,
      dueDate: TODAY,
      date: TODAY,
      paymentMethod: "Percent of the overdue balance",
      lineItems: [
        { id: "x", description: "Late-payment charge on INV-2026-050", accountCode: "", quantity: 1, unitPriceNgn: 4000, vatApplicable: false, chargedOnTxId: "inv-late", chargedThrough: TODAY },
      ],
      details: { chargeRatePct: "2.5", paymentTerms: "Due on Receipt (COD)" },
      ...partial,
    };
  }

  it("is read only once posted, with no status picker, and voiding asks why (A2)", async () => {
    upsertTransaction(savedCharge());
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="finance-charge" recordId="fc-saved" />);
    await screen.findByTestId("locked-note");
    expect(screen.queryByLabelText(/Transaction Status|^Status$/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Save Finance Charge|Save Changes/ })).toBeNull();
    expect((screen.getByTestId("editor-fields") as HTMLFieldSetElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Void Finance Charge" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toMatch(/The finance charge stays in the list marked Voided/);
    const confirm = within(dialog).getByRole("button", { name: "Void finance charge" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Reason (kept with the record)"), { target: { value: "Customer had paid on time" } });
    fireEvent.click(confirm);

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ status: "Voided" });
    expect((posted[0] as unknown as TransactionRecord).details).toMatchObject({ voidReason: "Customer had paid on time" });
    expect(await screen.findByTestId("voided-note")).toHaveProperty("textContent", expect.stringMatching(/Reason: Customer had paid on time/));
    expect(findTransactionById("fc-saved")?.status).toBe("Voided");
  });

  it("opens an older charge saved with the old labels and rate text", async () => {
    upsertTransaction(
      savedCharge({
        status: "Draft",
        paymentMethod: "Overdue Balance Assessment (2.5%)",
        details: { overdueDays: "30", interestRate: "3%" },
      }),
    );
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="finance-charge" recordId="fc-saved" />);
    const panel = await screen.findByTestId("overdue-invoices-panel");
    expect(within(panel).getByLabelText("How the charge is worked out")).toHaveProperty("value", "percent");
    expect(within(panel).getByLabelText("Monthly rate (%)")).toHaveProperty("value", "3");
  });

  it("can be saved as a draft, which doesn't post (B5 actions)", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="finance-charge" />);
    await screen.findByRole("button", { name: "Post Finance Charge" });
    expect(screen.getByRole("button", { name: "Post & Email" })).toBeTruthy();
    pickCustomer(CUSTOMER);
    const panel = await screen.findByTestId("overdue-invoices-panel");
    fireEvent.click(within(panel).getByLabelText("Charge INV-2026-050"));
    fireEvent.click(within(panel).getByRole("button", { name: "Add charges to the lines" }));
    fireEvent.click(screen.getByRole("button", { name: "Save as Draft" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ status: "Draft" });
  });
});
