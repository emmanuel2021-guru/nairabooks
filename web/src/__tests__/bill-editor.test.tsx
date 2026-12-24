/**
 * The supplier bill page, driven as a user would: it needs a supplier from Admin, offers only
 * purchase accounts, saves drafts that don't post, posts with WHT doubled when the supplier has no
 * TIN and lines with their own WHT rate, shows what is owed to the supplier and what they are paid
 * after WHT, opens the saved bill (locked, with Pay and the supplier's invoice), and is voided with
 * a reason, not while a payment settles it.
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
  return { category: "Standard", primaryMetricLabel: "Balance", primaryMetricValue: "₦0.00 CR", contactOrNote: "", isActive: true, details: {}, ...partial } as AdminRecord;
}
const account = (code: string, name: string, category: string) =>
  rec({ id: `acc-${code}`, module: "accounts", code, name, category } as Partial<AdminRecord> & Pick<AdminRecord, "id" | "module" | "name" | "code">);

const NO_TIN = "Eko Diesel & Haulage Ltd";
const WITH_TIN = "MainOne Fiber & Cloud Services";
const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "2110", name: "Trade Accounts Payable", category: "LIABILITY" },
  { code: "2220", name: "Withholding Tax (WHT) Payable", category: "LIABILITY" },
  { code: "6110", name: "Employee Benefits & Salaries", category: "EXPENSE" },
  { code: "6130", name: "Power, Diesel & Generator Maintenance", category: "EXPENSE" },
];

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
  window.history.replaceState(null, "", "/transactions/bills/new");
  upsertAdminRecord(account("1110", "Zenith Bank Operating Account", "Assets — Current"));
  upsertAdminRecord(account("2110", "Trade Accounts Payable", "Liabilities — Current"));
  upsertAdminRecord(account("4010", "Retail Sales Revenue", "Revenue"));
  upsertAdminRecord(account("6110", "Employee Benefits & Salaries", "Expenses"));
  upsertAdminRecord(account("6130", "Power, Diesel & Generator Maintenance", "Expenses"));
  upsertAdminRecord(
    rec({
      id: "ven-eko",
      module: "vendors",
      name: NO_TIN,
      code: "VEN-1",
      details: { paymentTerms: "Net 14 Days", whtType: "5% General Supplies", expenseAccount: "6110 — Diesel, Power & Utilities" },
    }),
  );
  upsertAdminRecord(
    rec({ id: "ven-mo", module: "vendors", name: WITH_TIN, code: "VEN-2", details: { paymentTerms: "Net 30 Days", whtType: "5% services", tinNumber: "10482910-0001" } }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const POST = "Post Bill";
function renderNew() {
  render(<TransactionRecordEditorWorkspace mode="create" typeId="bills" onNavigateBack={(h) => navigated.push(h)} />);
}
function pickSupplier(name: string) {
  fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: name } });
  fireEvent.click(screen.getAllByRole("option", { name: new RegExp(name) })[0]!);
}
function fillLine(n: number, description: string, price: string) {
  fireEvent.change(screen.getAllByLabelText(`Line ${n} Description`).at(-1)!, { target: { value: description } });
  fireEvent.change(screen.getAllByLabelText(`Line ${n} Unit Price (NGN)`).at(-1)!, { target: { value: price } });
}
const planOf = (body: Record<string, unknown>) => buildPostingPlan(body as unknown as PostingTransactionInput, { chart: CHART, history: [] });
function net(plan: ReturnType<typeof buildPostingPlan>, code: string): number {
  if (plan.kind !== "post") throw new Error(JSON.stringify(plan));
  return plan.lines.filter((l) => l.accountCode === code).reduce((s, l) => s + l.debitKobo - l.creditKobo, 0) / 100;
}
function savedBill(partial: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id: "tx-bills-1",
    typeId: "bills",
    reference: "BIL-2026-001",
    counterparty: WITH_TIN,
    date: "2026-12-01",
    dueDate: "2026-12-15",
    status: "Posted",
    amountNgn: 107_500,
    vatAmountNgn: 7_500,
    whtRatePct: 5,
    whtAmountNgn: 5_000,
    paymentMethod: "NIP Transfer on Due Date",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [{ id: "l1", description: "Fibre", accountCode: "6130 Power, Diesel & Generator Maintenance", quantity: 1, unitPriceNgn: 100_000, vatApplicable: true }],
    details: { paymentTerms: "Net 14 Days", vendorTin: "10482910-0001" },
    ...partial,
  };
}

describe("bill: what it needs (A1, A7)", () => {
  it("won't post without a supplier, and says so", async () => {
    renderNew();
    fillLine(1, "Fibre internet December", "100000");
    fireEvent.click(await screen.findByRole("button", { name: POST }));
    expect(await screen.findByText(/Pick the supplier this is for\./)).toBeTruthy();
    expect(posted).toHaveLength(0);
  });

  it("refuses a supplier who isn't in Admin and a line with no description", async () => {
    renderNew();
    await screen.findByRole("button", { name: POST });
    fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: "Random Trader" } });
    fillLine(1, "Fibre", "1000");
    fireEvent.click(screen.getByRole("button", { name: POST }));
    expect(await screen.findByText(/"Random Trader" isn't a supplier in Admin/)).toBeTruthy();
    pickSupplier(WITH_TIN);
    fillLine(1, "", "1000");
    fireEvent.click(screen.getByRole("button", { name: POST }));
    expect(await screen.findByText(/Line 1 needs a description of what was bought/)).toBeTruthy();
    expect(posted).toHaveLength(0);
  });

  it("says why a negative quantity is refused", async () => {
    renderNew();
    const qty = (await screen.findAllByLabelText("Line 1 Quantity")).at(-1)!;
    fireEvent.change(qty, { target: { value: "-2" } });
    expect(screen.getByTestId("line-refused").textContent).toMatch(/Line 1: a quantity can't be negative\. For goods returned or a refund, record a supplier credit\./);
    expect((qty as HTMLInputElement).value).toBe("1");
  });
});

describe("bill: the page (C1-C5, A5, A6, A9)", () => {
  it("has no status, payment method, VAT switch or header total, and the chips go once a supplier is picked", async () => {
    renderNew();
    await screen.findByRole("button", { name: POST });
    expect(document.getElementById("tx-status")).toBeNull();
    expect(document.getElementById("tx-payment-method")).toBeNull();
    expect(screen.queryByRole("button", { name: "Apply 7.5% Nigeria VAT" })).toBeNull();
    expect(screen.queryByText("Total Value")).toBeNull();
    expect(screen.getByRole("button", { name: "Save Draft" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: `+ ${NO_TIN}` }).length).toBeGreaterThan(0);
    pickSupplier(WITH_TIN);
    expect(screen.queryAllByRole("button", { name: `+ ${NO_TIN}` })).toHaveLength(0);
  });

  it("shows the payment terms, and the due date follows them", async () => {
    renderNew();
    await screen.findByRole("button", { name: POST });
    const terms = document.getElementById("tx-extra-paymentTerms") as HTMLSelectElement;
    expect(terms.value).toBe("Net 30 Days");
    pickSupplier(NO_TIN);
    expect(terms.value).toBe("Net 14 Days");
    const date = (document.getElementById("tx-date") as HTMLInputElement).value;
    fireEvent.change(terms, { target: { value: "Net 7 Days" } });
    fireEvent.click(screen.getByRole("button", { name: "Full" }));
    const due = (document.getElementById("tx-due-date") as HTMLInputElement).value;
    expect(Date.parse(due) - Date.parse(date)).toBe(7 * 86_400_000);
  });

  it("doesn't use a supplier account whose code now names another account, and says so", async () => {
    renderNew();
    await screen.findByRole("button", { name: POST });
    pickSupplier(NO_TIN);
    expect(screen.getByTestId("stale-supplier-account").textContent).toMatch(/6110 is now .Employee Benefits & Salaries./);
    fireEvent.click(screen.getByRole("button", { name: "Full" }));
    expect((screen.getAllByLabelText("Line 1 Account").at(-1) as HTMLSelectElement).value).not.toMatch(/^6110/);
  });

  it("offers only purchase accounts on a line (A2)", async () => {
    renderNew();
    await screen.findByRole("button", { name: POST });
    fireEvent.click(screen.getByRole("button", { name: "Full" }));
    const options = Array.from((screen.getAllByLabelText("Line 1 Account").at(-1) as HTMLSelectElement).options).map((o) => o.value);
    expect(options.some((o) => o.startsWith("6130"))).toBe(true);
    expect(options.some((o) => o.startsWith("1110") || o.startsWith("2110") || o.startsWith("4010"))).toBe(false);
  });
});

describe("bill: saving and posting", () => {
  it("saves a draft that doesn't post (A4)", async () => {
    renderNew();
    await screen.findByRole("button", { name: POST });
    pickSupplier(WITH_TIN);
    fillLine(1, "Fibre", "50000");
    fireEvent.click(screen.getByRole("button", { name: "Save Draft" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ status: "Draft", counterparty: WITH_TIN });
    expect(buildPostingPlan(posted[0] as unknown as PostingTransactionInput, { chart: CHART, history: [] }).kind).toBe("skip");
  });

  it("doubles WHT for a supplier with no TIN, shows what they are paid, posts and opens the saved bill (B1, A10)", async () => {
    renderNew();
    await screen.findByRole("button", { name: POST });
    pickSupplier(NO_TIN);
    fillLine(1, "Diesel 500 litres", "100000");
    expect(screen.getByTestId("wht-doubled-note").textContent).toMatch(/Doubled to 10%/);
    // 100,000 + 7,500 VAT - 10,000 WHT
    expect(screen.getByTestId("net-payable").textContent).toMatch(/You pay the supplier \(after WHT\):₦97,500\.00/);
    fireEvent.click(screen.getByRole("button", { name: POST }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0]!;
    expect(body).toMatchObject({ status: "Posted", counterparty: NO_TIN, whtRatePct: 5, whtAmountNgn: 10_000, amountNgn: 107_500 });
    expect(body.details).toMatchObject({ whtDoubled: "true", paymentTerms: "Net 14 Days" });
    const plan = planOf(body);
    expect(net(plan, "2220")).toBe(-10_000);
    expect(net(plan, "2110")).toBe(-97_500);
    await waitFor(() => expect(navigated.at(-1)).toMatch(/^\/transactions\/bills\/tx-bills-/));
  });

  it("doesn't double WHT when the supplier has a TIN, and takes a line's own rate (B4)", async () => {
    renderNew();
    await screen.findByRole("button", { name: POST });
    pickSupplier(WITH_TIN);
    fireEvent.click(screen.getByRole("button", { name: "Full" }));
    fillLine(1, "Fibre", "100000");
    fireEvent.change(screen.getAllByLabelText("Line 1 WHT rate").at(-1)!, { target: { value: "10" } });
    // The totals name the rate the lines actually carry, not the bill's starting rate.
    expect(screen.getByTestId("totals-summary").textContent).toMatch(/WHT \(10%\):-₦10,000\.00/);
    fireEvent.click(screen.getByRole("button", { name: "Add Line Item" }));
    fillLine(2, "Router", "20000");
    expect(screen.getByTestId("totals-summary").textContent).toMatch(/WHT \(mixed rates\):-₦11,000\.00/);
    fireEvent.click(screen.getByRole("button", { name: POST }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0]!;
    // 10% of 100,000 + 5% of 20,000
    expect(body.whtAmountNgn).toBe(11_000);
    expect((body.details as Record<string, string>).whtDoubled ?? "").toBe("");
    expect(net(planOf(body), "2220")).toBe(-11_000);
  });
});

describe("bill: once posted (A3, B2, B3, B6)", () => {
  it("is locked, offers Pay and the supplier's invoice, and shows what is owed", async () => {
    upsertTransaction(savedBill());
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="bills" recordId="tx-bills-1" onNavigateBack={(h) => navigated.push(h)} />);
    expect(await screen.findByTestId("locked-note")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Remove$/ })).toBeNull();
    expect(screen.getByTestId("pay-bill").getAttribute("href")).toBe(
      "/transactions/payments/new?party=MainOne+Fiber+%26+Cloud+Services&link=tx-bills-1",
    );
    expect(screen.getByTestId("pay-bill").textContent).toMatch(/Pay this bill \(₦102,500\.00 due\)/);
    expect(within(screen.getByTestId("document-attachments")).getByRole("button", { name: "Attach photo or PDF" })).toBeTruthy();
    // The demo data's own MainOne bill is owed and overdue; this bill isn't counted in it.
    const card = screen.getByTestId("supplier-position").textContent ?? "";
    expect(card).toMatch(/Already owed to MainOne Fiber & Cloud Services₦461,250\.00 on 1 unpaid bill/);
    expect(card).toMatch(/Overdue₦461,250\.00/);
  });

  it("is voided with a reason, but not while a payment settles it", async () => {
    upsertTransaction(savedBill());
    upsertTransaction(
      savedBill({
        id: "pay-1",
        typeId: "payments",
        reference: "PAY-2026-001",
        lineItems: [{ id: "p1", description: "BIL-2026-001", accountCode: "", quantity: 1, unitPriceNgn: 102_500, vatApplicable: false, linkedTxId: "tx-bills-1" }],
      }),
    );
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="bills" recordId="tx-bills-1" onNavigateBack={(h) => navigated.push(h)} />);
    fireEvent.click(await screen.findByRole("button", { name: "Void Bill" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.change(within(dialog).getByLabelText("Reason (kept with the record)"), { target: { value: "Entered twice" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Void bill" }));
    expect(await screen.findByText(/paid \(in part or full\) by PAY-2026-001/)).toBeTruthy();
    expect(posted).toHaveLength(0);
  });

  it("voids an unpaid bill and keeps the reason", async () => {
    upsertTransaction(savedBill());
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="bills" recordId="tx-bills-1" onNavigateBack={(h) => navigated.push(h)} />);
    fireEvent.click(await screen.findByRole("button", { name: "Void Bill" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.change(within(dialog).getByLabelText("Reason (kept with the record)"), { target: { value: "Entered twice" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Void bill" }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ status: "Voided", reference: "BIL-2026-001" });
    expect(posted[0]!.details).toMatchObject({ voidReason: "Entered twice" });
  });
});
