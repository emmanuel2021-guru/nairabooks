/**
 * The Receive Money screen, driven like a user: what it refuses to save, spreading an amount
 * received over invoices with WHT on the amount before VAT, customer credit, the VAT switch,
 * overpayments, voiding, and the journal the saved receipt posts. Plus the server: a receipt
 * clears the receivable its invoice raised, and a void reverses it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { loadTransactions, resetTransactionsStore, saveTransactions } from "@/components/transactions/transactions-store";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { buildPostingPlan, type PostingChartAccount, type PostingTransactionInput } from "@/lib/posting-rules";
import { registerWorkspaceAccountViaBff } from "@/lib/auth-bff";
import { getWorkspaceLedgerForReporting, postStandardTransactionViaBff } from "@/lib/bff-client";

const INVOICE: TransactionRecord = {
  id: "inv-1",
  typeId: "sales-invoicing",
  reference: "INV-2026-001",
  counterparty: "Eko Atlantic Suites Ltd",
  date: "2026-12-01",
  dueDate: "2026-12-31",
  status: "Posted",
  amountNgn: 70_578.05,
  vatAmountNgn: 4_924.05,
  whtRatePct: 0,
  whtAmountNgn: 0,
  paymentMethod: "",
  bankOrGlAccount: "",
  memo: "",
  lineItems: [{ id: "l1", description: "Rooms", accountCode: "4010", quantity: 1, unitPriceNgn: 65_654, vatApplicable: true }],
};

const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1125", name: "Moniepoint & Paystack Clearing", category: "ASSET" },
  { code: "1210", name: "Trade Accounts Receivable", category: "ASSET" },
  { code: "1220", name: "WHT Credit Notes Receivable (NRS)", category: "ASSET" },
  { code: "2210", name: "7.5% Output VAT Payable", category: "LIABILITY" },
  { code: "4010", name: "Retail & Online Sales Revenue", category: "REVENUE" },
];

let posted: Record<string, unknown>[] = [];
let reply: () => Response;
const ok = () => new Response(JSON.stringify({ ok: true, posted: true, voucherId: "v-1", voucherNumber: "JV-1" }), { status: 201 });

beforeEach(() => {
  resetTransactionsStore();
  posted = [];
  reply = ok;
  window.history.replaceState(null, "", "/transactions/receive-money/new");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/api/transactions") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        posted.push(body);
        if (body.status === "Voided" || body.status === "Draft") {
          return new Response(JSON.stringify({ ok: true, posted: false, reference: body.reference }), { status: 200 });
        }
        return reply();
      }
      return new Response("{}", { status: 200 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const receipts = () => loadTransactions().filter((t) => t.typeId === "receive-money");

function pickCustomer(name: string) {
  fireEvent.change(screen.getByLabelText(/Customer Paying/i), { target: { value: name } });
}

describe("Receive Money screen", () => {
  it("refuses an empty receipt without saving anything or using a number", async () => {
    const before = receipts().length;
    render(<TransactionRecordEditorWorkspace mode="create" typeId="receive-money" />);
    fireEvent.click(screen.getByRole("button", { name: /^Post Receipt$/ }));
    expect(await screen.findByText(/Nothing has been received yet/i)).toBeTruthy();
    expect(posted).toHaveLength(0);
    expect(receipts()).toHaveLength(before);
  });

  it("keeps nothing when the server refuses the receipt, and clears the message once edited", async () => {
    saveTransactions([INVOICE]);
    reply = () => new Response(JSON.stringify({ message: "The period is closed." }), { status: 422 });
    const before = receipts().length;
    render(<TransactionRecordEditorWorkspace mode="create" typeId="receive-money" />);
    pickCustomer("Eko Atlantic Suites Ltd");
    fireEvent.click(await screen.findByRole("button", { name: /Pay invoice INV-2026-001/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Post Receipt$/ }));
    expect(await screen.findByText(/This customer receipt wasn't saved: The period is closed\./i)).toBeTruthy();
    expect(receipts()).toHaveLength(before);
    // Editing the form clears the old message.
    fireEvent.change(screen.getByLabelText("Bank or Transfer Reference"), { target: { value: "NIP-1" } });
    await waitFor(() => expect(screen.queryByText(/wasn't saved/i)).toBeNull());
  });

  it("spreads the amount received over the oldest invoice, keeps the rest as credit, and posts it", async () => {
    saveTransactions([INVOICE]);
    const { container } = render(<TransactionRecordEditorWorkspace mode="create" typeId="receive-money" />);
    pickCustomer("Eko Atlantic Suites Ltd");
    await screen.findByRole("button", { name: /Pay invoice INV-2026-001/i });
    fireEvent.change(screen.getByLabelText("Withholding Tax (WHT) Rate"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Amount Received (₦)"), { target: { value: "80000" } });
    expect(within(screen.getByTestId("left-to-apply")).getByText("₦80,000.00")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Apply to oldest invoices first/i }));
    // INV-2026-001 in full; WHT 5% of the ₦65,654 before VAT = ₦3,282.70, so it takes ₦67,295.35
    // of the cash and ₦12,704.65 is kept as credit.
    expect(await screen.findByDisplayValue("INV-2026-001")).toBeTruthy();
    expect(within(screen.getByTestId("left-to-apply")).getByText("₦0.00")).toBeTruthy();
    expect(screen.getAllByText("₦12,704.65").length).toBeGreaterThanOrEqual(1);
    // The invoice number of a picked invoice can't be retyped.
    expect((screen.getByDisplayValue("INV-2026-001") as HTMLInputElement).readOnly).toBe(true);
    // Balance strip: before, this receipt, after.
    const strip = screen.getByTestId("receipt-balance-summary");
    expect(within(strip).getByText("₦83,282.70")).toBeTruthy(); // 70,578.05 invoice + 12,704.65 credit
    expect(within(strip).getAllByText(/^(Owes you|In credit|Nothing owed)/)).toHaveLength(2);

    expect((await axe.run(container)).violations).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /^Post Receipt$/ }));
    await screen.findByText(/Created .* for Eko Atlantic Suites Ltd/i);

    const body = posted.at(-1)! as unknown as PostingTransactionInput & { details: Record<string, string> };
    expect(body.status).toBe("Posted");
    expect(body.details.depositAccountCode).toMatch(/^\d{4}$/);
    expect(body.details.amountReceived).toBe("80000");
    const p = buildPostingPlan({ ...body, details: { ...body.details, depositAccountCode: "1110" } }, { chart: CHART });
    if (p.kind !== "post") throw new Error("expected a posting");
    const sum = (code: string, side: "debitKobo" | "creditKobo") =>
      p.lines.filter((l) => l.accountCode === code).reduce((s, l) => s + l[side], 0) / 100;
    expect(sum("1210", "creditKobo")).toBe(83_282.7); // 70,578.05 invoice + 12,704.65 credit
    expect(sum("1220", "debitKobo")).toBe(3_282.7);
    expect(sum("1110", "debitKobo")).toBe(80_000);
    expect(p.lines.reduce((s, l) => s + l.debitKobo - l.creditKobo, 0)).toBe(0);

    const saved = receipts().filter((t) => t.counterparty === "Eko Atlantic Suites Ltd" && t.details?.amountReceived === "80000");
    expect(saved).toHaveLength(1);
    expect(saved[0]!.dueDate).toBe(saved[0]!.date); // no due date on a receipt
    expect(saved[0]!.amountNgn - saved[0]!.whtAmountNgn).toBeCloseTo(80_000, 2);
  });

  it("warns about paying more than an invoice owes and moves the extra to credit", async () => {
    saveTransactions([INVOICE]);
    render(<TransactionRecordEditorWorkspace mode="create" typeId="receive-money" />);
    pickCustomer("Eko Atlantic Suites Ltd");
    fireEvent.click(await screen.findByRole("button", { name: /Pay invoice INV-2026-001/i }));
    fireEvent.change(screen.getByLabelText("Invoice INV-2026-001 Amount (NGN)"), { target: { value: "100000" } });
    expect(await screen.findByText(/₦29,421\.95 more than the ₦70,578\.05 owed on INV-2026-001/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Post Receipt$/ }));
    expect(await screen.findByText(/Keep the extra ₦29,421\.95 as customer credit/)).toBeTruthy();
    expect(posted).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /Keep the extra as customer credit/i }));
    expect((screen.getByLabelText("Invoice INV-2026-001 Amount (NGN)") as HTMLInputElement).value).toBe("70,578.05");
    expect((screen.getByLabelText("Customer credit 1 Amount (NGN)") as HTMLInputElement).value).toBe("29,421.95");
  });

  it("the VAT switch taxes cash sale items already entered, and stock shows what is on hand", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="receive-money" />);
    fireEvent.click(screen.getByRole("button", { name: /Add Cash Sale Item/i }));
    fireEvent.change(screen.getByLabelText("Cash Sale Item 1 Description"), { target: { value: "Espresso bag" } });
    fireEvent.change(screen.getByLabelText("Cash Sale Item 1 Unit Price (NGN)"), { target: { value: "37000" } });
    fireEvent.click(screen.getByRole("switch", { name: /Apply 7\.5% Nigeria VAT/i }));
    expect(screen.getAllByText("+₦2,775.00").length).toBeGreaterThanOrEqual(1);
    // A minus sign is refused rather than silently dropped.
    fireEvent.change(screen.getByLabelText("Cash Sale Item 1 Unit Price (NGN)"), { target: { value: "-5000" } });
    expect((screen.getByLabelText("Cash Sale Item 1 Unit Price (NGN)") as HTMLInputElement).value).toBe("37,000");
    // Stock items show the live quantity on hand, not the opening count.
    fireEvent.click(screen.getByRole("button", { name: "Show stock items for cash sale item 1" }));
    const labels = within(screen.getByRole("listbox", { name: "Stock items for cash sale item 1" }))
      .getAllByRole("option")
      .map((o) => o.textContent ?? "");
    expect(labels.some((t) => /\d+(\.\d+)? on hand/.test(t))).toBe(true);
    expect(labels.some((t) => /units\)|bags\)/.test(t))).toBe(false);
  });

  it("voids a posted receipt after asking, keeping it marked Voided", async () => {
    const receipt: TransactionRecord = {
      ...INVOICE,
      id: "rec-1",
      typeId: "receive-money",
      reference: "REC-2026-003",
      dueDate: "2026-12-15",
      date: "2026-12-15",
      amountNgn: 20_000,
      vatAmountNgn: 0,
      paymentMethod: "Bank transfer",
      lineItems: [
        { id: "link-inv-1", description: "INV-2026-001", accountCode: "", quantity: 1, unitPriceNgn: 20_000, vatApplicable: false, selected: true, entryKind: "invoice-link", linkedTxId: "inv-1" },
      ],
      details: { depositAccountCode: "1110" },
      isPostedToLedger: true,
    };
    saveTransactions([INVOICE, receipt]);
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="receive-money" recordId="rec-1" />);
    expect(screen.queryByRole("button", { name: /^Remove$/ })).toBeNull();
    expect(screen.queryByLabelText(/Transaction Status/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Void Receipt/i }));
    expect(await screen.findByText(/stays in the list marked Voided/i)).toBeTruthy();
    expect(posted).toHaveLength(0); // nothing happens until confirmed
    fireEvent.click(screen.getByRole("button", { name: /^Void receipt$/ }));
    expect(await screen.findByText(/Voided REC-2026-003/)).toBeTruthy();
    expect(posted.at(-1)!.status).toBe("Voided");
    const kept = loadTransactions().find((t) => t.id === "rec-1");
    expect(kept?.status).toBe("Voided");
    expect(kept?.reference).toBe("REC-2026-003");
    expect(screen.queryByRole("button", { name: /Void Receipt/i })).toBeNull();
  });
});

describe("server: a receipt clears its invoice's receivable; voiding reverses it", () => {
  function newWorkspace(): string {
    const reg = registerWorkspaceAccountViaBff(
      JSON.stringify({
        fullName: "Receipt Owner",
        email: `rcpt-${Date.now()}-${Math.random().toString(36).slice(2)}@co.ng`,
        password: "Rcpt#2026pass",
        workspaceName: "Receipts Ltd",
        businessType: "RETAIL_ECOMMERCE",
      }),
    );
    return (reg.body as { workspace: { id: string } }).workspace.id;
  }

  it("posts to the same receivable account, refuses an empty receipt without a number, and reverses on void", async () => {
    const ws = newWorkspace();
    const post = (tx: Record<string, unknown>) => postStandardTransactionViaBff(JSON.stringify(tx), ws);
    const inv = await post({ ...INVOICE, autoReference: true, vatEnabled: true });
    expect(inv.status).toBe(201);
    const ledger = () => getWorkspaceLedgerForReporting(ws);
    const invVoucher = ledger().vouchers.find((v) => v.reference === "INV-2026-001")!;
    const arCode = invVoucher.lines.find((l) => Number(l.debit.amount) > 0 && /receivable/i.test(l.accountName) && !/wht/i.test(l.accountName))!.accountCode;

    const empty = await post({ id: "r0", typeId: "receive-money", reference: "REC-2026-001", autoReference: true, counterparty: "Eko Atlantic Suites Ltd", date: "2026-12-15", status: "Posted", lineItems: [] });
    expect(empty.status).toBe(422);

    const receipt = {
      id: "r1",
      typeId: "receive-money",
      reference: "REC-2026-001",
      autoReference: true,
      counterparty: "Eko Atlantic Suites Ltd",
      date: "2026-12-15",
      status: "Posted",
      whtRatePct: 5,
      details: { bankChargesNgn: "100" },
      lineItems: [
        { description: "INV-2026-001", quantity: 1, unitPriceNgn: 20_000, vatApplicable: false, selected: true, entryKind: "invoice-link", linkedTxId: "inv-1", whtBaseRatio: 65_654 / 70_578.05 },
      ],
    };
    const r = await post(receipt);
    expect(r.status).toBe(201);
    expect((r.body as { reference: string }).reference).toBe("REC-2026-001"); // the refused one used no number
    const v = ledger().vouchers.find((x) => x.reference === "REC-2026-001" && x.status === "POSTED")!;
    const credit = v.lines.find((l) => Number(l.credit.amount) > 0)!;
    expect(credit.accountCode).toBe(arCode);
    expect(credit.credit.amount).toBe("20000.00");
    expect(v.lines.some((l) => l.debit.amount === "930.23")).toBe(true);
    expect(v.lines.some((l) => l.debit.amount === "100.00" && /charge|fee/i.test(l.accountName))).toBe(true);

    const voided = await post({ ...receipt, reference: "REC-2026-001", autoReference: false, status: "Voided" });
    expect(voided.status).toBe(200);
    expect((voided.body as { reversedVoucherId?: string }).reversedVoucherId).toBe(v.id);
    expect(ledger().vouchers.find((x) => x.id === v.id)!.status).toBe("REVERSED");
  });
});
