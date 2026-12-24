/**
 * The Write Checks page, driven as a user would: Draft / Post / Void buttons (no status picker,
 * due date or demo bank list), a payee and described lines required, line accounts in Simple
 * mode limited to purchases, the bank picked from the chart (and posted to), the cheque leaf
 * (next one suggested, the same one twice refused), bank charges, what leaves the bank, the
 * payee's unpaid bills, and a posted cheque locked and voided with a reason.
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
  { code: "1120", name: "GTBank Operations Account", category: "ASSET" },
  { code: "1210", name: "Trade Accounts Receivable", category: "ASSET" },
  { code: "2110", name: "Trade Accounts Payable", category: "LIABILITY" },
  { code: "2215", name: "Recoverable Input VAT", category: "ASSET" },
  { code: "2220", name: "Withholding Tax (WHT) Payable", category: "LIABILITY" },
  { code: "4010", name: "Retail Sales Revenue", category: "REVENUE" },
  { code: "6120", name: "Occupancy & Rent Expense", category: "EXPENSE" },
];

let posted: Record<string, unknown>[] = [];
beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  saveTransactions([]);
  posted = [];
  window.history.replaceState(null, "", "/transactions/write-checks/new");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.startsWith("/api/transactions") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        posted.push(body);
        const posts = body.status !== "Draft" && body.status !== "Voided";
        return new Response(JSON.stringify({ ok: true, posted: posts, voucherId: "v-1", voucherNumber: "JV-1", reference: body.reference }), {
          status: 200,
        });
      }
      if (u.startsWith("/api/attachments")) return new Response(JSON.stringify({ attachments: [] }), { status: 200 });
      return new Response("{}", { status: 404 });
    }),
  );
  upsertAdminRecord(account("1110", "Zenith Bank Operating Account", "Assets — Current"));
  upsertAdminRecord(account("1120", "GTBank Operations Account", "Assets — Current"));
  upsertAdminRecord(account("1210", "Trade Accounts Receivable", "Assets — Current"));
  upsertAdminRecord(account("2110", "Trade Accounts Payable", "Liabilities — Current"));
  upsertAdminRecord(account("4010", "Retail Sales Revenue", "Revenue"));
  upsertAdminRecord(account("6120", "Occupancy & Rent Expense", "Expenses"));
  upsertAdminRecord(rec({ id: "ven-eko", module: "vendors", name: SUPPLIER, code: "VEN-1", details: { tinNumber: "10482910-0001" } }));
});
afterEach(() => vi.unstubAllGlobals());

const cheques = () => loadTransactions().filter((t) => t.typeId === "write-checks");
function pickPayee(name: string) {
  fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: name } });
  const option = screen.queryAllByRole("option", { name: new RegExp(name) })[0];
  if (option) fireEvent.click(option);
}
function fillLine(description: string, price: string, account = "6120 Occupancy & Rent Expense") {
  fireEvent.change(screen.getByLabelText("Line 1 Description"), { target: { value: description } });
  fireEvent.change(screen.getByLabelText("Line 1 Unit Price (NGN)"), { target: { value: price } });
  fireEvent.change(screen.getByLabelText("Line 1 Account"), { target: { value: account } });
}
const postButton = () => screen.getByRole("button", { name: /^Post Payment$/ });
const plan = (body: Record<string, unknown>) => {
  const p = buildPostingPlan(body as unknown as PostingTransactionInput, { chart: CHART, history: [] });
  if (p.kind !== "post") throw new Error(JSON.stringify(p));
  expect(p.lines.reduce((s, l) => s + l.debitKobo - l.creditKobo, 0)).toBe(0);
  return (code: string) => p.lines.filter((l) => l.accountCode === code).reduce((s, l) => s + l.debitKobo - l.creditKobo, 0) / 100;
};

describe("Write Checks page", () => {
  it("has buttons instead of a status picker, no due date or demo bank list, and won't post without a payee or price", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="write-checks" />);
    expect(screen.queryByLabelText(/Transaction Status/)).toBeNull();
    expect(screen.queryByLabelText(/Due/)).toBeNull();
    expect(screen.queryByText(/Total Value/)).toBeNull();
    expect(screen.queryByText(/Zenith Bank Current \(•••• 4821\)/)).toBeNull();
    expect(screen.queryByLabelText("Apply 7.5% Nigeria VAT")).toBeNull();
    expect(screen.getByRole("button", { name: /Save Draft/i })).toBeTruthy();
    const from = screen.getByLabelText("Paid from") as HTMLSelectElement;
    await waitFor(() => expect(Array.from(from.options).map((o) => o.value)).toEqual(expect.arrayContaining(["1110", "1120"])));

    fireEvent.click(postButton());
    expect(await screen.findByText("Pick the payee this is for.")).toBeTruthy();
    pickPayee("Lekki Landlord");
    fireEvent.click(postButton());
    expect(await screen.findByText("Add at least one line with a quantity and a price.")).toBeTruthy();
    expect(posted).toHaveLength(0);
    expect(cheques()).toHaveLength(0);
  });

  it("offers only purchase accounts on lines, in Simple mode too", () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="write-checks" />);
    const options = Array.from((screen.getByLabelText("Line 1 Account") as HTMLSelectElement).options).map((o) => o.value);
    expect(options).toContain("6120 Occupancy & Rent Expense");
    for (const banned of ["1110", "1210", "2110", "4010"]) expect(options.some((o) => o.startsWith(banned))).toBe(false);
  });

  it("posts a cheque from the bank picked, with VAT, WHT and bank charges, and needs a fresh cheque leaf", async () => {
    saveTransactions([
      {
        id: "old", typeId: "write-checks", reference: "CHK-2026-001", counterparty: "Someone", date: "2026-12-01", dueDate: "2026-12-01",
        status: "Posted", amountNgn: 1_000, vatAmountNgn: 0, whtRatePct: 0, whtAmountNgn: 0, paymentMethod: "Cheque", bankOrGlAccount: "", memo: "",
        lineItems: [{ id: "x", description: "x", accountCode: "6120", quantity: 1, unitPriceNgn: 1_000, vatApplicable: false }],
        details: { payFromAccountCode: "1120", chequeNumber: "004108" },
      } as TransactionRecord,
    ]);
    const { container } = render(<TransactionRecordEditorWorkspace mode="create" typeId="write-checks" />);
    pickPayee("Lekki Landlord");
    fillLine("December office rent", "100000.55");
    // VAT is ticked per line, and a new line starts unticked.
    const vat = screen.getByLabelText("Line 1 Apply 7.5% VAT") as HTMLInputElement;
    expect(vat.checked).toBe(false);
    fireEvent.click(vat);
    fireEvent.change(screen.getByLabelText("Withholding Tax (WHT) Rate"), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText("Paid from"), { target: { value: "1120" } });
    fireEvent.change(screen.getByLabelText("Bank charges (₦)"), { target: { value: "53.75" } });

    // The leaf: required, the used one refused, the next one offered.
    fireEvent.click(postButton());
    expect(await screen.findByText("Enter the cheque number printed on the leaf.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Cheque number"), { target: { value: "4108" } });
    expect(screen.getByText(/Already used on CHK-2026-001/)).toBeTruthy();
    fireEvent.click(postButton());
    expect(await screen.findByText(/Cheque 4108 on this account is already used on CHK-2026-001/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use cheque number 004109" }));
    expect((screen.getByLabelText("Cheque number") as HTMLInputElement).value).toBe("004109");

    expect(within(screen.getByTestId("net-payable")).getByText("₦97,500.53")).toBeTruthy();
    expect(within(screen.getByTestId("check-from-bank")).getByText("₦97,554.28")).toBeTruthy();
    expect((await axe.run(container)).violations).toHaveLength(0);

    fireEvent.click(postButton());
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0]!;
    expect(body).toMatchObject({
      status: "Posted",
      counterparty: "Lekki Landlord",
      paymentMethod: "Cheque",
      memo: "",
      details: expect.objectContaining({ payFromAccountCode: "1120", payFromAccountLabel: expect.stringContaining("1120"), chequeNumber: "004109", bankChargesNgn: "53.75" }),
    });
    expect(body.details).not.toHaveProperty("bankAccount");
    const net = plan(body);
    expect(net("6120")).toBe(100_000.55);
    expect(net("2215")).toBe(7_500.04);
    expect(net("2220")).toBe(-10_000.06);
    expect(net("1120")).toBe(-97_554.28);
    expect(net("1110")).toBe(0);
  });

  it("takes the supplier's TIN, offers a transfer reference, and points to their unpaid bills", async () => {
    saveTransactions([
      {
        id: "bill-1", typeId: "bills", reference: "BILL-2026-001", counterparty: SUPPLIER, counterpartyId: "ven-eko", date: "2026-12-01", dueDate: "2026-12-30",
        status: "Posted", amountNgn: 50_000, vatAmountNgn: 0, whtRatePct: 0, whtAmountNgn: 0, paymentMethod: "", bankOrGlAccount: "", memo: "",
        lineItems: [{ id: "b", description: "Diesel", accountCode: "6120", quantity: 1, unitPriceNgn: 50_000, vatApplicable: false }],
        details: {}, isPostedToLedger: true,
      } as TransactionRecord,
    ]);
    render(<TransactionRecordEditorWorkspace mode="create" typeId="write-checks" />);
    pickPayee(SUPPLIER);
    const note = await screen.findByTestId("check-open-bills");
    expect(note.textContent).toMatch(/1 unpaid bill \(₦50,000\.00\)/);
    expect(within(note).getByRole("link", { name: "Pay their bills" }).getAttribute("href")).toBe(
      `/transactions/payments/new?party=${encodeURIComponent(SUPPLIER)}`,
    );
    fireEvent.change(screen.getByLabelText("How did you pay?"), { target: { value: "Bank transfer (NIP)" } });
    expect(screen.queryByLabelText("Cheque number")).toBeNull();
    expect(screen.getByLabelText("Transfer reference")).toBeTruthy();
    // The supplier's TIN from Admin fills in (Full mode, Tax & accounts), so WHT isn't doubled.
    fireEvent.click(within(screen.getByRole("group", { name: "Creation complexity mode" })).getByRole("button", { name: /Full/ }));
    fireEvent.click(screen.getByRole("tab", { name: "Tax & accounts" }));
    await waitFor(() => expect((screen.getByLabelText("Payee TIN") as HTMLInputElement).value).toBe("10482910-0001"));
    expect((screen.getByLabelText("Deduct WHT at double the rate (supplier has no TIN)") as HTMLInputElement).checked).toBe(false);
  });

  it("saves a draft without posting, then locks a posted cheque and voids it only with a reason", async () => {
    const chk: TransactionRecord = {
      id: "chk-1", typeId: "write-checks", reference: "CHK-2026-001", counterparty: "Lekki Landlord", date: "2026-12-10", dueDate: "2026-12-10",
      status: "Posted", amountNgn: 100_000, vatAmountNgn: 0, whtRatePct: 0, whtAmountNgn: 0,
      // An older cheque: method with the leaf in it and a demo bank name.
      paymentMethod: "Zenith Cheque #004108", bankOrGlAccount: "", memo: "",
      lineItems: [{ id: "l1", description: "Rent", accountCode: "6120 Occupancy & Rent Expense", quantity: 1, unitPriceNgn: 100_000, vatApplicable: false }],
      details: { bankAccount: "Zenith Bank Current (•••• 4821)" },
      isPostedToLedger: true,
    };
    saveTransactions([chk]);
    window.history.replaceState(null, "", "/transactions/write-checks/chk-1");
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="write-checks" recordId="chk-1" />);
    expect(await screen.findByTestId("locked-note")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Remove$/ })).toBeNull();
    // The older record still reads: a cheque, its leaf, and its bank's name.
    expect((screen.getByLabelText("How did you pay?") as HTMLSelectElement).value).toBe("Cheque");
    expect((screen.getByLabelText("Cheque number") as HTMLInputElement).value).toBe("004108");
    expect(screen.getByText(/Zenith Bank Current \(•••• 4821\) \(choose the account\)/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Void Payment/ }));
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText(/money is back in the account/i)).toBeTruthy();
    const confirm = within(dialog).getByRole("button", { name: /Void payment/i }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Cheque spoiled" } });
    fireEvent.click(confirm);
    await screen.findByText(/Voided CHK-2026-001/);
    expect(posted.at(-1)).toMatchObject({ status: "Voided", details: expect.objectContaining({ voidReason: "Cheque spoiled" }) });
  });

  it("saves a draft that posts nothing", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="write-checks" />);
    pickPayee("Lekki Landlord");
    fillLine("Generator repair", "25000");
    fireEvent.click(screen.getByRole("button", { name: /Save Draft/i }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ status: "Draft" });
    expect(buildPostingPlan(posted[0] as unknown as PostingTransactionInput, { chart: CHART, history: [] }).kind).not.toBe("post");
  });
});
