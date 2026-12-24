/**
 * The Bank Deposit screen, driven like a user: what it refuses to post, picking receipts that
 * are waiting to be banked, items added by hand, POS charges, the cash count, the journal the
 * saved deposit posts, the lock and Void once posted, older deposits kept as history, and the
 * app's Simple / Pro switch. Plus the server: the deposit moves money from the till into the
 * bank, adds Undeposited Funds when first used, and a void reverses it.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { loadTransactions, resetTransactionsStore, saveTransactions } from "@/components/transactions/transactions-store";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { UNDEPOSITED_FUNDS_CODE, buildPostingPlan, type PostingChartAccount, type PostingTransactionInput } from "@/lib/posting-rules";
import { WorkspaceModeProvider } from "@/state/workspace-mode";
import { registerWorkspaceAccountViaBff } from "@/lib/auth-bff";
import { getWorkspaceLedgerForReporting, postStandardTransactionViaBff } from "@/lib/bff-client";

const CHART: PostingChartAccount[] = [
  { code: "1105", name: "Cash in Hand & Till Float", category: "ASSET" },
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "6160", name: "Bank Charges & Payment Fees", category: "EXPENSE" },
];

function receipt(id: string, amount: number, extra: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id,
    typeId: "receive-money",
    reference: `REC-2026-${id}`,
    counterparty: "Walk-in customer",
    date: "2026-12-01",
    status: "Posted",
    amountNgn: amount,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "Cash",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [],
    details: { depositAccountCode: UNDEPOSITED_FUNDS_CODE },
    ...extra,
  };
}

let posted: Record<string, unknown>[] = [];
beforeEach(() => {
  resetTransactionsStore();
  posted = [];
  window.history.replaceState(null, "", "/transactions/select-for-deposit/new");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/api/transactions") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        posted.push(body);
        if (body.status === "Voided" || body.status === "Draft") {
          return new Response(JSON.stringify({ ok: true, posted: false, reference: body.reference }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true, posted: true, voucherId: "v-1", voucherNumber: "JV-1", reference: body.reference }), { status: 201 });
      }
      return new Response("{}", { status: 200 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const deposits = () => loadTransactions().filter((t) => t.typeId === "select-for-deposit");
const postButton = () => screen.getByRole("button", { name: /^Post Deposit$/ });

describe("Bank Deposit screen", () => {
  it("offers bank accounts (not customers) and refuses an empty deposit without saving anything", async () => {
    const before = deposits().length;
    render(<TransactionRecordEditorWorkspace mode="create" typeId="select-for-deposit" />);
    const bank = screen.getByLabelText("Bank Account It Went Into") as HTMLSelectElement;
    expect(bank.value).toMatch(/^\d{4}$/);
    for (const option of Array.from(bank.options)) expect(option.textContent).not.toMatch(/Eko Atlantic|Zaria|Abuja/);
    expect(screen.queryByLabelText(/Status/)).toBeNull(); // the buttons set the status
    expect(screen.queryByLabelText(/Due/)).toBeNull();
    fireEvent.click(postButton());
    expect(await screen.findByText(/Nothing is being banked yet/i)).toBeTruthy();
    expect(posted).toHaveLength(0);
    expect(deposits()).toHaveLength(before);
  });

  it("banks a waiting receipt and an item added by hand, less POS charges, and posts a balanced entry", async () => {
    saveTransactions([receipt("001", 50_000), receipt("002", 20_000, { date: "2026-12-02", paymentMethod: "POS terminal" })]);
    const before = deposits().length;
    const { container } = render(<TransactionRecordEditorWorkspace mode="create" typeId="select-for-deposit" />);
    const waiting = screen.getByRole("list", { name: "Receipts waiting to be banked" });
    expect(within(waiting).getAllByRole("button")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: /Add REC-2026-001, ₦50,000\.00 in 1108 Undeposited Funds/ }));
    // Picked: it leaves the waiting list, and its description and amount can't be retyped.
    expect(within(screen.getByRole("list", { name: "Receipts waiting to be banked" })).getAllByRole("button")).toHaveLength(1);
    const picked = screen.getByDisplayValue("REC-2026-001 · Walk-in customer · Cash") as HTMLInputElement;
    expect(picked.readOnly).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Add Item by Hand" }));
    fireEvent.change(screen.getByLabelText("Line 2 description"), { target: { value: "Cheque from Lekki Bistro" } });
    fireEvent.change(screen.getByLabelText("Line 2 amount (NGN)"), { target: { value: "15000.50" } });
    fireEvent.change(screen.getByLabelText("Bank / POS Charges Taken Out (₦)"), { target: { value: "500" } });
    const summary = screen.getByTestId("deposit-summary");
    expect(within(summary).getByText("₦65,000.50")).toBeTruthy();
    expect(within(summary).getByText("₦64,500.50")).toBeTruthy();

    // The cash count is checked against the slip.
    fireEvent.click(screen.getByText(/Count the cash/));
    fireEvent.change(screen.getByLabelText("₦1,000 notes"), { target: { value: "65" } });
    expect(screen.getByTestId("cash-count-difference").textContent).toBe("−₦0.50");

    expect((await axe.run(container)).violations).toHaveLength(0);

    fireEvent.click(postButton());
    await waitFor(() => expect(deposits()).toHaveLength(before + 1));
    const body = posted.at(-1)! as unknown as PostingTransactionInput & { details: Record<string, string> };
    expect(body.status).toBe("Posted");
    expect(body.details.bankChargesNgn).toBe("500");
    expect(body.details.cashCount).toBe('{"1000":65}');
    expect(body.lineItems).toHaveLength(2);
    expect(body.lineItems![0]).toMatchObject({ linkedTxId: "001", unitPriceNgn: 50_000 });
    expect(body.lineItems![1]).toMatchObject({ description: "Cheque from Lekki Bistro", unitPriceNgn: 15_000.5 });

    const p = buildPostingPlan({ ...body, details: { ...body.details, depositAccountCode: "1110" } }, { chart: CHART });
    if (p.kind !== "post") throw new Error(JSON.stringify(p));
    const sum = (code: string, side: "debitKobo" | "creditKobo") =>
      p.lines.filter((l) => l.accountCode === code).reduce((s, l) => s + l[side], 0) / 100;
    expect(sum("1110", "debitKobo")).toBe(64_500.5);
    expect(sum("6160", "debitKobo")).toBe(500);
    expect(sum(UNDEPOSITED_FUNDS_CODE, "creditKobo")).toBe(65_000.5);
    expect(p.lines.reduce((s, l) => s + l.debitKobo - l.creditKobo, 0)).toBe(0);
  });

  it("locks a posted deposit and voids it with a reason", async () => {
    const dep: TransactionRecord = {
      ...receipt("d1", 50_000),
      id: "dep-1",
      typeId: "select-for-deposit",
      reference: "DEP-2026-001",
      counterparty: "Zenith Bank Operating Account",
      details: { depositAccountCode: "1110" },
      lineItems: [
        { id: "l1", description: "REC-2026-001 · Walk-in customer · Cash", accountCode: "1108 Undeposited Funds", quantity: 1, unitPriceNgn: 50_000, vatApplicable: false, selected: true, linkedTxId: "001" },
      ],
    };
    saveTransactions([receipt("001", 50_000), dep]);
    window.history.replaceState(null, "", "/transactions/select-for-deposit/dep-1");
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="select-for-deposit" recordId="dep-1" />);
    expect(await screen.findByTestId("locked-note")).toBeTruthy();
    expect((screen.getByTestId("editor-fields") as HTMLFieldSetElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: /^Remove$/ })).toBeNull();
    expect(screen.queryByTestId("deposit-waiting")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Void Deposit/ }));
    expect(screen.getByText(/receipts on it are waiting to be banked again/i)).toBeTruthy();
    const dialog = screen.getByRole("alertdialog");
    // The confirm button waits for a reason.
    expect((within(dialog).getByRole("button", { name: /Void deposit/i }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Teller rejected the slip" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /Void deposit/i }));
    await screen.findByText(/Voided DEP-2026-001/);
    expect(posted.at(-1)).toMatchObject({ status: "Voided", details: expect.objectContaining({ voidReason: "Teller rejected the slip" }) });
    expect(deposits().find((d) => d.id === "dep-1")!.status).toBe("Voided");
  });

  it("keeps a deposit saved before deposits posted as history, with its old bank name", async () => {
    const legacy: TransactionRecord = {
      ...receipt("x", 1_245_000),
      id: "tx-dep-019",
      typeId: "select-for-deposit",
      reference: "DEP-2026-019",
      counterparty: "POS & Cash Till Sweep -> Zenith Bank",
      status: "Cleared",
      details: {},
      lineItems: [
        { id: "l1", description: "Moniepoint Terminal #02", accountCode: "1040 Undeposited Funds", quantity: 1, unitPriceNgn: 895_000, vatApplicable: false, selected: true },
      ],
    };
    saveTransactions([legacy]);
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="select-for-deposit" recordId="tx-dep-019" />);
    const bank = (await screen.findByLabelText("Bank Account It Went Into")) as HTMLSelectElement;
    expect(bank.value).toBe("");
    expect(bank.options[0]!.textContent).toBe("POS & Cash Till Sweep -> Zenith Bank (choose the account)");
    expect(screen.getByDisplayValue("Moniepoint Terminal #02")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Accounting Entry" }));
    expect(screen.getByText(/saved before deposits posted to the books/i)).toBeTruthy();
  });

  it("follows the app's Simple / Pro switch, with plain tab names and the entry it will post", async () => {
    saveTransactions([receipt("001", 50_000)]);
    render(
      <WorkspaceModeProvider initialMode="pro">
        <TransactionRecordEditorWorkspace mode="create" typeId="select-for-deposit" />
      </WorkspaceModeProvider>,
    );
    expect(screen.queryByTestId("tx-creation-mode-toggle")).toBeNull();
    expect(screen.getByTestId("tx-follows-app-mode").textContent).toMatch(/Pro view/);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Deposit Slip", "Accounting Entry", "Notes"]);
    // The teller ID sits with the slip; the Notes tab has the notes box only.
    expect(screen.getByLabelText("Bank Teller / Settlement ID")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Add REC-2026-001/ }));
    fireEvent.click(screen.getByRole("tab", { name: "Accounting Entry" }));
    const preview = await screen.findByTestId("journal-preview");
    expect(within(preview).getAllByText("₦50,000.00").length).toBeGreaterThanOrEqual(2);
    fireEvent.click(screen.getByRole("tab", { name: "Notes" }));
    expect(screen.getByLabelText("Notes")).toBeTruthy();
    expect(screen.queryByLabelText(/How It Was Banked/)).toBeTruthy();
  });
});

describe("server: a deposit moves money into the bank, and a void reverses it", () => {
  it("credits the till, adds Undeposited Funds when first used, debits the bank net of charges", async () => {
    const reg = registerWorkspaceAccountViaBff(
      JSON.stringify({
        fullName: "Deposit Owner",
        email: `dep-${Date.now()}-${Math.random().toString(36).slice(2)}@co.ng`,
        password: "Depo#2026pass",
        workspaceName: "Deposits Ltd",
        businessType: "RETAIL_ECOMMERCE",
      }),
    );
    const ws = (reg.body as { workspace: { id: string } }).workspace.id;
    const post = (tx: Record<string, unknown>) => postStandardTransactionViaBff(JSON.stringify(tx), ws);
    const ledger = () => getWorkspaceLedgerForReporting(ws);

    // A cash sale into the till, then the till is banked with an undeposited cheque.
    const sale = await post({
      id: "r1", typeId: "receive-money", reference: "REC-2026-001", counterparty: "Walk-in customer", date: "2026-12-10", status: "Posted",
      details: { depositAccountCode: "1105" },
      lineItems: [{ description: "Rice", quantity: 1, unitPriceNgn: 40_000, vatApplicable: false, entryKind: "manual-item" }],
    });
    expect(sale.status).toBe(201);

    const dep = {
      id: "d1", typeId: "select-for-deposit", reference: "DEP-2026-001", autoReference: true, counterparty: "Operating Bank Accounts (NGN)",
      date: "2026-12-11", status: "Posted",
      details: { depositAccountCode: "1110", bankChargesNgn: "50" },
      lineItems: [
        { description: "REC-2026-001", accountCode: "1105 Cash in Hand & Till Float", quantity: 1, unitPriceNgn: 40_000, vatApplicable: false, selected: true, linkedTxId: "r1" },
        { description: "Cheque", accountCode: "1108 Undeposited Funds", quantity: 1, unitPriceNgn: 10_000, vatApplicable: false, selected: true },
      ],
    };
    const r = await post(dep);
    expect(r.status).toBe(201);
    const v = ledger().vouchers.find((x) => x.reference === "DEP-2026-001" && x.status === "POSTED")!;
    const amount = (code: string, side: "debit" | "credit") =>
      v.lines.filter((l) => l.accountCode === code).reduce((s, l) => s + Number(l[side].amount), 0);
    expect(amount("1110", "debit")).toBe(49_950);
    expect(amount("1105", "credit")).toBe(40_000);
    expect(amount(UNDEPOSITED_FUNDS_CODE, "credit")).toBe(10_000);
    expect(v.lines.some((l) => Number(l.debit.amount) === 50 && /charge|fee/i.test(l.accountName))).toBe(true);
    expect(v.lines.find((l) => l.accountCode === UNDEPOSITED_FUNDS_CODE)!.accountName).toBe("Undeposited Funds");

    const voided = await post({ ...dep, autoReference: false, status: "Voided" });
    expect(voided.status).toBe(200);
    expect(ledger().vouchers.find((x) => x.id === v.id)!.status).toBe("REVERSED");
  });

  it("does not post an older deposit with no bank account recorded", async () => {
    const reg = registerWorkspaceAccountViaBff(
      JSON.stringify({
        fullName: "Legacy Owner",
        email: `leg-${Date.now()}-${Math.random().toString(36).slice(2)}@co.ng`,
        password: "Legacy#2026pass",
        workspaceName: "Legacy Ltd",
        businessType: "RETAIL_ECOMMERCE",
      }),
    );
    const ws = (reg.body as { workspace: { id: string } }).workspace.id;
    const r = await postStandardTransactionViaBff(
      JSON.stringify({
        id: "old", typeId: "select-for-deposit", reference: "DEP-2026-019", counterparty: "Zenith", date: "2026-12-01", status: "Posted",
        lineItems: [{ description: "x", accountCode: "1040 Undeposited Funds", quantity: 1, unitPriceNgn: 5, vatApplicable: false }],
      }),
      ws,
    );
    expect(r.status).toBe(200);
    expect((r.body as { posted: boolean }).posted).toBe(false);
  });
});
