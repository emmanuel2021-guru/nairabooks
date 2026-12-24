/**
 * The Void Cheques page, driven as a user would: one page (no Simple / Full switch, tabs,
 * status picker, due date or method list), the uncleared cheques to pick from with stale ones
 * first, nothing saved without a cheque and a reason, the void date (cheque's date offered,
 * closed years refused), posting (the cheque marked Voided and linked back, the reversal voucher
 * kept), a posted void locked with no Void button, void and reissue, the print link, and an older
 * void saved without its cheque.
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
import { buildPostingPlan, isPostingTransaction, type PostingTransactionInput } from "@/lib/posting-rules";

function iso(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const TODAY = iso(new Date());
const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return iso(d);
};
const YEAR = Number(TODAY.slice(0, 4));

function rec(partial: Partial<AdminRecord> & Pick<AdminRecord, "id" | "module" | "name" | "code">): AdminRecord {
  return { category: "Standard", primaryMetricLabel: "Balance", primaryMetricValue: "₦0.00 CR", contactOrNote: "", isActive: true, details: {}, ...partial } as AdminRecord;
}
const account = (code: string, name: string, category: string) =>
  rec({ id: `acc-${code}`, module: "accounts", code, name, category } as Partial<AdminRecord> & Pick<AdminRecord, "id" | "module" | "name" | "code">);

function cheque(over: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id: "chk-1",
    typeId: "write-checks",
    reference: "CHK-2026-001",
    counterparty: "Eko Diesel & Haulage Ltd",
    date: daysAgo(3),
    dueDate: daysAgo(3),
    status: "Posted",
    amountNgn: 107_500,
    vatAmountNgn: 7_500,
    whtRatePct: 5,
    whtAmountNgn: 5_000,
    paymentMethod: "Cheque",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [{ id: "l1", description: "Diesel", accountCode: "6120 Occupancy & Rent Expense", quantity: 1, unitPriceNgn: 100_000, vatApplicable: true }],
    details: { chequeNumber: "004101", payFromAccountCode: "1110", payFromAccountLabel: "1110 Zenith Bank Operating Account", bankChargesNgn: "50" },
    voucherNumber: "JV-2026-0026",
    isPostedToLedger: true,
    ...over,
  };
}

let posted: Record<string, unknown>[] = [];
let periods: { startDate: string; endDate: string; status: string }[] = [];
beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  saveTransactions([]);
  posted = [];
  periods = [{ startDate: `${YEAR}-01-01`, endDate: `${YEAR}-12-31`, status: "OPEN" }];
  window.history.replaceState(null, "", "/transactions/void-checks/new");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.startsWith("/api/transactions") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        posted.push(body);
        const details = (body.details ?? {}) as Record<string, string>;
        if (body.typeId === "void-checks" && details.originalTxId) {
          const reverses = body.status !== "Draft";
          return new Response(
            JSON.stringify({ ok: true, posted: false, reference: body.reference, ...(reverses ? { reversedVoucherId: "v-9", reversalVoucherNumber: "JV-2026-0099" } : {}) }),
            { status: 200 },
          );
        }
        const posts = body.status !== "Draft" && body.status !== "Voided";
        return new Response(JSON.stringify({ ok: true, posted: posts, voucherId: "v-1", voucherNumber: "JV-1", reference: body.reference }), { status: 200 });
      }
      if (u.startsWith("/api/ledger/periods")) return new Response(JSON.stringify({ items: periods }), { status: 200 });
      if (u.startsWith("/api/attachments")) return new Response(JSON.stringify({ attachments: [] }), { status: 200 });
      return new Response("{}", { status: 404 });
    }),
  );
  upsertAdminRecord(account("1110", "Zenith Bank Operating Account", "Assets — Current"));
  upsertAdminRecord(account("2110", "Trade Accounts Payable", "Liabilities — Current"));
  upsertAdminRecord(account("2215", "Recoverable Input VAT", "Assets — Current"));
  upsertAdminRecord(account("2220", "Withholding Tax (WHT) Payable", "Liabilities — Current"));
  upsertAdminRecord(account("6120", "Occupancy & Rent Expense", "Expenses"));
  upsertAdminRecord(rec({ id: "ven-eko", module: "vendors", name: "Eko Diesel & Haulage Ltd", code: "VEN-1" }));
});
afterEach(() => vi.unstubAllGlobals());

const voidButton = () => screen.getByRole("button", { name: /^Void cheque$/ });
const byId = (id: string) => loadTransactions().find((t) => t.id === id);

describe("Void Cheques page", () => {
  it("is one page with only what a void needs, and lists uncleared cheques with stale ones first", async () => {
    saveTransactions([
      cheque(),
      cheque({ id: "chk-old", reference: "CHK-2026-000", date: daysAgo(200), counterparty: "Ikeja Packaging Hub", details: { chequeNumber: "003900", payFromAccountCode: "1110" } }),
      cheque({ id: "chk-cleared", reference: "CHK-2026-002", details: { chequeNumber: "004102", clearedOn: daysAgo(1) } }),
      cheque({ id: "chk-nip", reference: "CHK-2026-003", paymentMethod: "Bank transfer (NIP)", details: {} }),
      cheque({ id: "chk-voided", reference: "CHK-2026-004", status: "Voided" }),
    ]);
    const { container } = render(<TransactionRecordEditorWorkspace mode="create" typeId="void-checks" />);
    expect(screen.getByRole("heading", { name: "New Cheque Void" })).toBeTruthy();
    expect(screen.queryByTestId("tx-creation-mode-toggle")).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByLabelText(/Transaction Status/)).toBeNull();
    expect(screen.queryByLabelText(/Due/)).toBeNull();
    expect(screen.queryByLabelText(/Payment \/ Rail Method/)).toBeNull();
    expect(screen.queryByText(/Reconciliation \/ Cheque Summary|Detailed Notes \/ Letter Content|Audit Memo/)).toBeNull();
    expect(screen.getByLabelText("Void date")).toBeTruthy();
    expect(screen.getByText("Back into the Bank")).toBeTruthy();

    const stale = await screen.findByTestId("void-stale-cheques");
    expect(within(stale).getByText(/1 stale cheque \(6 months or older\)/)).toBeTruthy();
    expect(within(stale).getByText(/Cheque 003900/)).toBeTruthy();
    // The rest below (the stale one isn't listed twice); cleared, transfer and voided cheques are left out.
    const list = screen.getByTestId("void-cheque-list");
    expect(within(list).getAllByRole("button", { name: /^Void / }).map((b) => b.getAttribute("aria-label"))).toEqual([
      expect.stringMatching(/^Void Cheque 004101 to Eko Diesel & Haulage Ltd, ₦102,550\.00/),
    ]);
    expect(screen.getByText(/2 uncleared cheques, oldest first \(stale ones are listed above\)/)).toBeTruthy();
    // A search looks through them all, stale ones too.
    fireEvent.change(screen.getByLabelText("Cheque to void"), { target: { value: "ikeja" } });
    expect(within(screen.getByTestId("void-cheque-list")).getAllByRole("button", { name: /^Void Cheque 003900/ })).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Cheque to void"), { target: { value: "nothing like it" } });
    expect(screen.getByText(/No cheque matches/)).toBeTruthy();

    const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });

  it("won't save without a cheque or a reason, then voids the cheque and links the two", async () => {
    saveTransactions([cheque()]);
    render(<TransactionRecordEditorWorkspace mode="create" typeId="void-checks" />);
    fireEvent.click(voidButton());
    expect(await screen.findByText("Pick the cheque to void.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Save Draft/i }));
    expect(await screen.findByText("Pick the cheque to void.")).toBeTruthy();
    expect(posted).toHaveLength(0);

    fireEvent.click(await screen.findByRole("button", { name: /^Void Cheque 004101/ }));
    const picked = await screen.findByTestId("void-picked-cheque");
    expect(within(picked).getByText("1110 Zenith Bank Operating Account")).toBeTruthy();
    expect(within(picked).getByText("₦102,550.00")).toBeTruthy();
    expect(screen.getByTestId("void-payee").textContent).toBe("Eko Diesel & Haulage Ltd");
    // The cheque's entry, turned round: the bank and the expense, VAT and WHT back.
    const preview = screen.getByTestId("void-reversal-preview");
    expect(within(preview).getAllByText("₦107,550.00")).toHaveLength(2);

    fireEvent.click(voidButton());
    expect(await screen.findByText(/Say why the cheque is being voided/)).toBeTruthy();
    expect(posted).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Wrong payee name" }));
    fireEvent.change(screen.getByLabelText(/^Note/), { target: { value: "Payee asked for transfer" } });
    fireEvent.click(voidButton());

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({
      typeId: "void-checks",
      status: "Posted",
      counterparty: "Eko Diesel & Haulage Ltd",
      date: TODAY,
      amountNgn: 102_550,
      memo: "Payee asked for transfer",
      details: expect.objectContaining({
        originalTxId: "chk-1",
        originalRef: "CHK-2026-001",
        originalChequeNumber: "004101",
        originalBank: "1110 Zenith Bank Operating Account",
        originalVoucherNumber: "JV-2026-0026",
        voidReason: "Wrong payee name",
      }),
    });
    // The void itself posts nothing (the cheque's own entry is reversed).
    expect(buildPostingPlan(posted[0] as unknown as PostingTransactionInput, { chart: [], history: [] }).kind).toBe("skip");

    await waitFor(() => expect(byId("chk-1")?.status).toBe("Voided"));
    const voidRecord = loadTransactions().find((t) => t.typeId === "void-checks")!;
    expect(byId("chk-1")?.details).toMatchObject({ voidedByTxId: voidRecord.id, voidedByRef: voidRecord.reference, voidReason: "Wrong payee name", voidedOn: TODAY });
    expect(voidRecord.details?.reversalVoucherNumber).toBe("JV-2026-0099");
    expect(isPostingTransaction(voidRecord)).toBe(false);
    const journal = JSON.parse(voidRecord.details!.reversalJournal!) as { account: string; debit: number; credit: number }[];
    expect(journal.reduce((s, l) => s + l.debit - l.credit, 0)).toBeCloseTo(0, 2);
    expect(journal.find((l) => l.account.startsWith("1110"))).toMatchObject({ debit: 102_550, credit: 0 });
    expect(journal.find((l) => l.account.startsWith("6120"))).toMatchObject({ debit: 0, credit: 100_000 });
  });

  it("offers the cheque's date while its year is open, and refuses a date in a closed year", async () => {
    saveTransactions([cheque({ date: `${YEAR - 1}-12-20` })]);
    periods = [
      { startDate: `${YEAR - 1}-01-01`, endDate: `${YEAR - 1}-12-31`, status: "CLOSED" },
      { startDate: `${YEAR}-01-01`, endDate: `${YEAR}-12-31`, status: "OPEN" },
    ];
    render(<TransactionRecordEditorWorkspace mode="create" typeId="void-checks" />);
    // Last December's cheque is stale by now, so it is in the stale box.
    fireEvent.click(within(await screen.findByTestId("void-stale-cheques")).getByRole("button", { name: /^Void Cheque 004101/ }));
    await waitFor(() => expect(screen.getByTestId("void-date-note").textContent).toMatch(/financial year is closed/));
    fireEvent.change(screen.getByLabelText(/Why is it being voided/), { target: { value: "Spoiled leaf" } });
    fireEvent.change(screen.getByLabelText("Void date"), { target: { value: `${YEAR - 1}-12-31` } });
    fireEvent.click(voidButton());
    expect(await screen.findByText(/is in a closed financial year/)).toBeTruthy();
    expect(posted).toHaveLength(0);
  });

  it("lets the cheque's own date be used when its year is open", async () => {
    saveTransactions([cheque()]);
    render(<TransactionRecordEditorWorkspace mode="create" typeId="void-checks" />);
    fireEvent.click(await screen.findByRole("button", { name: /^Void Cheque 004101/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Use the cheque's date/ }));
    expect((screen.getByLabelText("Void date") as HTMLInputElement).value).toBe(daysAgo(3));
    expect(screen.getByRole("button", { name: "Use today" })).toBeTruthy();
  });

  it("saves a draft that touches nothing and leaves the cheque as it was", async () => {
    saveTransactions([cheque()]);
    render(<TransactionRecordEditorWorkspace mode="create" typeId="void-checks" />);
    fireEvent.click(await screen.findByRole("button", { name: /^Void Cheque 004101/ }));
    fireEvent.click(screen.getByRole("button", { name: /Save Draft/i }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ status: "Draft", details: expect.objectContaining({ originalTxId: "chk-1" }) });
    expect(byId("chk-1")?.status).toBe("Posted");
  });

  it("shows a posted void locked, with no Void button, a replacement and the void voucher", async () => {
    const voided = cheque({ status: "Voided", details: { ...cheque().details, voidedByTxId: "void-1", voidedByRef: "VOID-2026-001" } });
    const theVoid: TransactionRecord = {
      ...cheque(),
      id: "void-1",
      typeId: "void-checks",
      reference: "VOID-2026-001",
      date: TODAY,
      amountNgn: 102_550,
      lineItems: [{ id: "line-1", description: "Void of cheque 004101", accountCode: "", quantity: 1, unitPriceNgn: 102_550, vatApplicable: false }],
      details: { originalTxId: "chk-1", originalTypeId: "write-checks", originalRef: "CHK-2026-001", voidReason: "Spoiled leaf", reversalVoucherNumber: "JV-2026-0099" },
      isPostedToLedger: false,
    };
    saveTransactions([voided, theVoid]);
    window.history.replaceState(null, "", "/transactions/void-checks/void-1");
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="void-checks" recordId="void-1" />);
    const card = await screen.findByTestId("void-posted-card");
    expect(within(card).getByText(/voucher JV-2026-0099/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Void Entry$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Void cheque$/ })).toBeNull();
    expect((screen.getByLabelText(/Why is it being voided/) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByTestId("void-reissue").getAttribute("href")).toBe("/transactions/write-checks/new?reissueOf=chk-1");
    expect(screen.getByTestId("void-print").getAttribute("href")).toBe("/transactions/void-checks/void-1/print");
  });

  it("keeps an older void without its cheque: it can be voided itself, with a reason", async () => {
    const legacy: TransactionRecord = {
      ...cheque(),
      id: "tx-void-002",
      typeId: "void-checks",
      reference: "VOID-004099",
      counterparty: "Alpha Courier Services",
      amountNgn: 145_000,
      lineItems: [{ id: "l1", description: "Reversal of Cheque #004099", accountCode: "", quantity: 1, unitPriceNgn: 145_000, vatApplicable: false }],
      details: { originalCheckNo: "004099" },
    };
    saveTransactions([legacy]);
    window.history.replaceState(null, "", "/transactions/void-checks/tx-void-002");
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="void-checks" recordId="tx-void-002" />);
    expect(await screen.findByTestId("void-legacy-note")).toBeTruthy();
    expect(screen.getByTestId("void-payee").textContent).toBe("Alpha Courier Services");
    fireEvent.click(screen.getByRole("button", { name: /^Void Entry$/ }));
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText(/older void put the money back in the bank/)).toBeTruthy();
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Cheque was never paying a bill" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /Void/i }));
    await waitFor(() => expect(posted.at(-1)).toMatchObject({ id: "tx-void-002", status: "Voided" }));
  });
});

describe("void and reissue on Write Checks", () => {
  it("opens a new cheque copied from the voided one, dated today, with no leaf number", async () => {
    saveTransactions([cheque({ status: "Voided", details: { ...cheque().details, voidedByTxId: "void-1", voidedByRef: "VOID-2026-001" } })]);
    window.history.replaceState(null, "", "/transactions/write-checks/new?reissueOf=chk-1");
    render(<TransactionRecordEditorWorkspace mode="create" typeId="write-checks" />);
    expect(await screen.findByTestId("copied-from-note")).toBeTruthy();
    expect((document.getElementById("tx-counterparty") as HTMLInputElement).value).toBe("Eko Diesel & Haulage Ltd");
    // The blank starting line fades out as the copied one comes in.
    await waitFor(() => expect(screen.getAllByLabelText("Line 1 Description")).toHaveLength(1));
    expect((screen.getByLabelText("Line 1 Description") as HTMLInputElement).value).toBe("Diesel");
    expect((screen.getByLabelText("Cheque number") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Paid from") as HTMLSelectElement).value).toBe("1110");
    expect((document.getElementById("tx-date") as HTMLInputElement).value).toBe(TODAY);
  });

  it("links a voided cheque to its void", async () => {
    saveTransactions([cheque({ status: "Voided", details: { ...cheque().details, voidedOn: TODAY, voidReason: "Spoiled", voidedByTxId: "void-1", voidedByRef: "VOID-2026-001" } })]);
    window.history.replaceState(null, "", "/transactions/write-checks/chk-1");
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="write-checks" recordId="chk-1" />);
    const link = await screen.findByTestId("voided-by-link");
    expect(link.textContent).toBe("See VOID-2026-001");
    expect(link.getAttribute("href")).toBe("/transactions/void-checks/void-1");
  });
});
