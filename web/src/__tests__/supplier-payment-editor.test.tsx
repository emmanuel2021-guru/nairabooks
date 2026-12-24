/**
 * The supplier payment page, driven as a user would: Draft / Post / Void buttons (no status
 * picker), a supplier required, the bank or cash account it was paid from (posted to that
 * account), bills first with items added only when needed, bank charges, the supplier's balance
 * before and after, overpaying a bill turned into an advance, a payment above the member's limit
 * saved waiting for approval (posting nothing), and a posted payment locked and voided with a reason.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { loadTransactions, resetTransactionsStore, saveTransactions } from "@/components/transactions/transactions-store";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { buildPostingPlan, type PostingChartAccount, type PostingTransactionInput } from "@/lib/posting-rules";

function rec(partial: Partial<AdminRecord> & Pick<AdminRecord, "id" | "module" | "name" | "code">): AdminRecord {
  return { category: "Standard", primaryMetricLabel: "Balance", primaryMetricValue: "₦0.00 CR", contactOrNote: "", isActive: true, details: {}, ...partial } as AdminRecord;
}
const account = (code: string, name: string, category: string) =>
  rec({ id: `acc-${code}`, module: "accounts", code, name, category } as Partial<AdminRecord> & Pick<AdminRecord, "id" | "module" | "name" | "code">);

const SUPPLIER = "Eko Diesel & Haulage Ltd";
const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1120", name: "Access Bank Current Account", category: "ASSET" },
  { code: "2110", name: "Trade Accounts Payable", category: "LIABILITY" },
  { code: "6130", name: "Power, Diesel & Generator Maintenance", category: "EXPENSE" },
];

const BILL: TransactionRecord = {
  id: "bill-1",
  typeId: "bills",
  reference: "BILL-2026-001",
  counterparty: SUPPLIER,
  counterpartyId: "ven-eko",
  date: "2026-12-01",
  dueDate: "2026-12-15",
  status: "Posted",
  amountNgn: 100_000,
  vatAmountNgn: 0,
  whtRatePct: 0,
  whtAmountNgn: 0,
  paymentMethod: "",
  bankOrGlAccount: "",
  memo: "",
  lineItems: [
    { id: "b1", description: "Diesel 500L", accountCode: "6130 Power, Diesel & Generator Maintenance", quantity: 1, unitPriceNgn: 100_000, vatApplicable: false, selected: true },
  ],
  details: {},
  isPostedToLedger: true,
};

let posted: Record<string, unknown>[] = [];
let approvalLimitHit = false;
beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  posted = [];
  approvalLimitHit = false;
  window.history.replaceState(null, "", "/transactions/payments/new");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("/api/payments/approve")) {
        return approvalLimitHit
          ? new Response(
              JSON.stringify({ code: "APPROVAL_LIMIT_EXCEEDED", message: "This payment is above your ₦50,000.00 limit, so it waits for approval." }),
              { status: 403 },
            )
          : new Response(
              JSON.stringify({ approvedBy: "Ada Owner", approvedById: "u-1", approvedAt: "2026-12-22T09:00:00.000Z", selfApproved: true }),
              { status: 200 },
            );
      }
      if (u.startsWith("/api/transactions") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        posted.push(body);
        const posts = body.status !== "Draft" && body.status !== "Voided" && body.status !== "Pending";
        return new Response(JSON.stringify({ ok: true, posted: posts, voucherId: "v-1", voucherNumber: "JV-1", reference: body.reference }), {
          status: 200,
        });
      }
      if (u.startsWith("/api/attachments")) return new Response(JSON.stringify({ attachments: [] }), { status: 200 });
      return new Response("{}", { status: 404 });
    }),
  );
  upsertAdminRecord(account("1110", "Zenith Bank Operating Account", "Assets — Current"));
  upsertAdminRecord(account("1120", "Access Bank Current Account", "Assets — Current"));
  upsertAdminRecord(account("2110", "Trade Accounts Payable", "Liabilities — Current"));
  upsertAdminRecord(account("6130", "Power, Diesel & Generator Maintenance", "Expenses"));
  upsertAdminRecord(rec({ id: "ven-eko", module: "vendors", name: SUPPLIER, code: "VEN-1", details: { email: "accounts@ekodiesel.ng", phone1: "08031234567" } }));
});
afterEach(() => vi.unstubAllGlobals());

const payments = () => loadTransactions().filter((t) => t.typeId === "payments");
function pickSupplier(name: string) {
  fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: name } });
  fireEvent.click(screen.getAllByRole("option", { name: new RegExp(name) })[0]!);
}
const planOf = (body: Record<string, unknown>) => {
  const p = buildPostingPlan(body as unknown as PostingTransactionInput, { chart: CHART, history: [] });
  if (p.kind !== "post") throw new Error(JSON.stringify(p));
  const sum = (code: string, side: "debitKobo" | "creditKobo") =>
    p.lines.filter((l) => l.accountCode === code).reduce((s, l) => s + l[side], 0) / 100;
  expect(p.lines.reduce((s, l) => s + l.debitKobo - l.creditKobo, 0)).toBe(0);
  return { p, sum };
};

describe("Supplier payment page", () => {
  it("has buttons in place of a status picker, no due date, starts empty, and won't post without a supplier", async () => {
    const before = payments().length;
    render(<TransactionRecordEditorWorkspace mode="create" typeId="payments" />);
    expect(screen.queryByLabelText(/Status/)).toBeNull();
    expect(screen.queryByLabelText(/Due/)).toBeNull();
    expect(screen.getByRole("button", { name: /Save Draft/i })).toBeTruthy();
    expect(screen.queryByLabelText("Item Bought 1 Description")).toBeNull();
    // Pay-from lists the chart's bank accounts.
    const from = screen.getByLabelText("Paid from") as HTMLSelectElement;
    await waitFor(() => expect(Array.from(from.options).map((o) => o.value)).toEqual(expect.arrayContaining(["1110", "1120"])));
    fireEvent.click(screen.getByRole("button", { name: /^Post Payment$/ }));
    expect(await screen.findByText("Pick the supplier you paid.")).toBeTruthy();
    expect(posted).toHaveLength(0);
    expect(payments()).toHaveLength(before);
  });

  it("pays a bill from the chosen bank with bank charges, shows the balance before and after, and posts to that account", async () => {
    saveTransactions([BILL]);
    const before = payments().length;
    const { container } = render(<TransactionRecordEditorWorkspace mode="create" typeId="payments" />);
    pickSupplier(SUPPLIER);
    fireEvent.click(await screen.findByRole("button", { name: /Pay bill BILL-2026-001, ₦100,000\.00 owed/ }));
    fireEvent.change(screen.getByLabelText("Paid from"), { target: { value: "1120" } });
    fireEvent.change(screen.getByLabelText("Bank charges (₦)"), { target: { value: "53.75" } });
    fireEvent.change(screen.getByLabelText("Bank transfer reference"), { target: { value: "NIP-000123" } });

    expect(within(screen.getByTestId("from-bank")).getByText("₦100,053.75")).toBeTruthy();
    const balance = screen.getByTestId("supplier-balance-summary");
    expect(within(balance).getByText("You owe ₦100,000.00")).toBeTruthy();
    expect(within(balance).getByText("Nothing owed")).toBeTruthy();

    expect((await axe.run(container)).violations).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /^Post Payment$/ }));
    await waitFor(() => expect(payments()).toHaveLength(before + 1));
    const body = posted.at(-1)! as Record<string, unknown> & { details: Record<string, string>; lineItems: unknown[] };
    expect(body.status).toBe("Posted");
    expect(body.counterparty).toBe(SUPPLIER);
    expect(body.memo).toBe("");
    expect(body.details).toMatchObject({ payFromAccountCode: "1120", bankChargesNgn: "53.75", bankReference: "NIP-000123", approvedBy: "Ada Owner" });
    expect(body.lineItems).toHaveLength(1); // no blank item row
    const { sum } = planOf(body);
    expect(sum("2110", "debitKobo")).toBe(100_000);
    expect(sum("1120", "creditKobo")).toBe(100_053.75);
    expect(sum("1110", "creditKobo")).toBe(0);
  });

  it("warns about paying more than a bill owes and records the extra as an advance", async () => {
    saveTransactions([BILL]);
    const before = payments().length;
    render(<TransactionRecordEditorWorkspace mode="create" typeId="payments" />);
    pickSupplier(SUPPLIER);
    fireEvent.click(await screen.findByRole("button", { name: /Pay bill BILL-2026-001/ }));
    fireEvent.change(screen.getByLabelText("Bill BILL-2026-001 Amount (NGN)"), { target: { value: "120000" } });
    fireEvent.click(await screen.findByRole("button", { name: "Record the extra as an advance" }));
    expect((screen.getByLabelText("Bill BILL-2026-001 Amount (NGN)") as HTMLInputElement).value).toMatch(/100,?000/);
    expect((screen.getByLabelText("Advance to supplier Amount (NGN)") as HTMLInputElement).value).toMatch(/20,?000/);

    fireEvent.click(screen.getByRole("button", { name: /^Post Payment$/ }));
    await waitFor(() => expect(payments()).toHaveLength(before + 1));
    const { p, sum } = planOf(posted.at(-1)!);
    expect(sum("2110", "debitKobo")).toBe(100_000);
    expect(sum("1420", "debitKobo")).toBe(20_000);
    expect(p.newAccounts.map((a) => a.name)).toContain("Advances to Suppliers");
  });

  it("adds an item bought only when asked; the VAT switch appears with it", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="payments" />);
    expect(screen.queryByRole("switch", { name: /VAT/i })).toBeNull();
    pickSupplier(SUPPLIER);
    fireEvent.click(screen.getByRole("button", { name: /Add an item bought \(no bill\)/ }));
    expect(screen.getByRole("switch", { name: /Apply 7\.5% Nigeria VAT/i })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("group", { name: "Creation complexity mode" })).getByRole("button", { name: /Full/ }));
    // Items bought are purchases: no bank, payables or income accounts on the line.
    const accounts = Array.from((screen.getByLabelText(/Item Bought 1 Account/i) as HTMLSelectElement).options).map((o) => o.textContent ?? "");
    expect(accounts.some((a) => /Trade Accounts Payable|Zenith Bank/.test(a))).toBe(false);
  });

  it("saves a payment above the member's limit waiting for approval, and posts nothing", async () => {
    approvalLimitHit = true;
    saveTransactions([BILL]);
    const before = payments().length;
    render(<TransactionRecordEditorWorkspace mode="create" typeId="payments" />);
    pickSupplier(SUPPLIER);
    fireEvent.click(await screen.findByRole("button", { name: /Pay bill BILL-2026-001/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Post Payment$/ }));
    await waitFor(() => expect(payments()).toHaveLength(before + 1));
    const saved = payments().find((t) => t.counterparty === SUPPLIER)!;
    expect(saved.status).toBe("Pending");
    expect(saved.details?.approvalStage).toBe("awaiting-approval");
    expect(buildPostingPlan(saved as unknown as PostingTransactionInput, { chart: CHART, history: [] }).kind).toBe("skip");
  });

  it("locks a posted payment and voids it only with a reason", async () => {
    const pay: TransactionRecord = {
      ...BILL,
      id: "pay-1",
      typeId: "payments",
      reference: "PAY-2026-001",
      date: "2026-12-10",
      dueDate: "2026-12-10",
      paymentMethod: "Bank transfer (NIP)",
      lineItems: [
        { id: "l1", description: "BILL-2026-001", accountCode: "2110 Trade Accounts Payable", quantity: 1, unitPriceNgn: 100_000, vatApplicable: false, selected: true, entryKind: "invoice-link", linkedTxId: "bill-1" },
      ],
      details: { payFromAccountCode: "1110" },
    };
    saveTransactions([BILL, pay]);
    window.history.replaceState(null, "", "/transactions/payments/pay-1");
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="payments" recordId="pay-1" />);
    expect(await screen.findByTestId("locked-note")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Remove$/ })).toBeNull();
    // Remittance advice to the supplier.
    expect(screen.getByRole("link", { name: /Send the remittance advice for PAY-2026-001 on WhatsApp/ }).getAttribute("href")).toMatch(/wa\.me/);
    expect(screen.getByRole("button", { name: /Email the remittance advice for PAY-2026-001/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Void Payment/ }));
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText(/bills it paid are owed again/i)).toBeTruthy();
    const confirm = within(dialog).getByRole("button", { name: /Void payment/i }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Transfer failed" } });
    fireEvent.click(confirm);
    await screen.findByText(/Voided PAY-2026-001/);
    expect(posted.at(-1)).toMatchObject({ status: "Voided", details: expect.objectContaining({ voidReason: "Transfer failed" }) });
  });
});
