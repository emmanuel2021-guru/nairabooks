/**
 * The Account Register screen, driven like a user: the bank or cash account comes from the chart
 * (not the supplier list), lines start on no account rather than sales, control and money accounts
 * are not offered, money in with the ₦50 levy, money out, a transfer, drafts and what is posted.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { loadTransactions, resetTransactionsStore } from "@/components/transactions/transactions-store";
import { buildPostingPlan, type PostingChartAccount, type PostingTransactionInput } from "@/lib/posting-rules";

/** The demo company's accounts these entries use (the server posts against the same chart). */
const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1125", name: "Moniepoint & Paystack Clearing", category: "ASSET" },
  { code: "3010", name: "Issued Ordinary Share Capital", category: "EQUITY" },
  { code: "6130", name: "Power, Diesel & Generator Maintenance", category: "EXPENSE" },
];

let posted: Record<string, unknown>[] = [];

beforeEach(() => {
  resetTransactionsStore();
  posted = [];
  window.history.replaceState(null, "", "/transactions/account-register/new");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/api/transactions") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        posted.push(body);
        if (body.status === "Voided" || body.status === "Draft") {
          return new Response(JSON.stringify({ ok: true, posted: false, reference: body.reference }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true, posted: true, voucherId: "v-1", voucherNumber: "JV-1", reference: body.reference }), {
          status: 201,
        });
      }
      return new Response("{}", { status: 200 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const entries = () => loadTransactions().filter((t) => t.typeId === "account-register");

function fill(id: string, value: string) {
  fireEvent.change(document.getElementById(id)!, { target: { value } });
}
function money(id: string, value: string) {
  const el = document.getElementById(id)!;
  fireEvent.focus(el);
  fireEvent.change(el, { target: { value } });
  fireEvent.blur(el);
}
function pickLineAccount(index: number, code: string) {
  const select = document.getElementById(`register-line-${index}-account`) as HTMLSelectElement;
  const option = [...select.options].find((o) => o.value.startsWith(code));
  if (!option) throw new Error(`No ${code} on line ${index + 1}`);
  fireEvent.change(select, { target: { value: option.value } });
}
function journalOf(body: Record<string, unknown>) {
  const plan = buildPostingPlan(body as unknown as PostingTransactionInput, { chart: CHART });
  if (plan.kind !== "post") throw new Error(plan.kind === "error" ? plan.message : "skipped");
  return plan.lines.map((l) => `${l.accountCode} ${l.debitKobo ? "DR" : "CR"} ${(l.debitKobo || l.creditKobo) / 100}`);
}

describe("Account Register screen", () => {
  it("picks the bank from the chart, not suppliers, and starts lines on no account", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="account-register" />);
    const bank = (await screen.findByLabelText("Bank or cash account")) as HTMLSelectElement;
    await waitFor(() => expect(bank.value).not.toBe(""));
    const banks = [...bank.options].map((o) => o.textContent ?? "");
    expect(banks.every((name) => /^\d{3,}/.test(name))).toBe(true);
    expect(banks.join(" ")).not.toMatch(/Haulage|Packaging/);
    // No supplier chips, no qty / unit price, no due date, no status picker.
    expect(screen.queryByText(/available$/)).toBeNull();
    expect(screen.queryByLabelText(/Quantity/i)).toBeNull();
    expect(screen.queryByLabelText(/Due/i)).toBeNull();
    expect(screen.queryByLabelText(/Transaction Status/i)).toBeNull();

    const account = document.getElementById("register-line-0-account") as HTMLSelectElement;
    expect(account.value).toBe("");
    const offered = [...account.options].map((o) => o.value.split(" ")[0]);
    for (const banned of ["1110", "1125", "1210", "2110", "2210", "2220", "1310"]) expect(offered).not.toContain(banned);
  });

  it("refuses an entry with no amount, then one with no description or account", async () => {
    const before = entries().length;
    render(<TransactionRecordEditorWorkspace mode="create" typeId="account-register" />);
    await screen.findByLabelText("Bank or cash account");
    fireEvent.click(screen.getByRole("button", { name: /^Post Entry$/ }));
    expect(await screen.findByText(/Enter the amount of at least one line/)).toBeTruthy();
    money("register-line-0-amount", "5000");
    fireEvent.click(screen.getByRole("button", { name: /^Post Entry$/ }));
    expect(await screen.findByText(/Line 1 needs a description of what the money was for/)).toBeTruthy();
    fill("register-line-0-desc", "Owner capital");
    fireEvent.click(screen.getByRole("button", { name: /^Post Entry$/ }));
    expect(await screen.findByText(/Line 1: pick what the money was for/)).toBeTruthy();
    expect(posted).toHaveLength(0);
    expect(entries()).toHaveLength(before);
  });

  it("posts money in with the ₦50 levy to the picked account", async () => {
    const before = entries().length;
    render(<TransactionRecordEditorWorkspace mode="create" typeId="account-register" />);
    await screen.findByLabelText("Bank or cash account");
    fill("register-line-0-desc", "Owner capital injection");
    pickLineAccount(0, "3010");
    money("register-line-0-amount", "20000");
    fireEvent.click(await screen.findByRole("button", { name: /Add the ₦50 transfer levy/ }));
    expect(within(screen.getByTestId("register-summary")).getByTestId("register-account-change").textContent).toMatch(/19,950\.00/);
    fireEvent.click(screen.getByRole("button", { name: /^Post Entry$/ }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0]!;
    expect(body).toMatchObject({ status: "Posted", counterparty: "Zenith Bank Operating Account" });
    expect(body.details).toMatchObject({ entryDirection: "Money in", registerAccountCode: "1110", bankChargesNgn: "50" });
    expect(journalOf(body)).toEqual(["3010 CR 20000", "1110 DR 19950", "6160 DR 50"]);
    await waitFor(() => expect(entries()).toHaveLength(before + 1));
  });

  it("switches a line off its account when changing to money out, and posts it", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="account-register" />);
    await screen.findByLabelText("Bank or cash account");
    fireEvent.click(screen.getByRole("radio", { name: "Money out" }));
    expect(screen.getByRole("radio", { name: "Money out" }).getAttribute("aria-checked")).toBe("true");
    fill("register-line-0-desc", "Generator service");
    pickLineAccount(0, "6130");
    money("register-line-0-amount", "1000.55");
    fireEvent.click(screen.getByRole("button", { name: /^Post Entry$/ }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(journalOf(posted[0]!)).toEqual(["6130 DR 1000.55", "1110 CR 1000.55"]);
  });

  it("moves money between two of the company's accounts", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="account-register" />);
    await screen.findByLabelText("Bank or cash account");
    fireEvent.click(screen.getByRole("radio", { name: "Transfer between accounts" }));
    fireEvent.click(screen.getByRole("button", { name: /^Post Entry$/ }));
    expect(await screen.findByText(/Enter the amount to move/)).toBeTruthy();
    money("register-transfer-amount", "15000");
    fireEvent.click(screen.getByRole("button", { name: /^Post Entry$/ }));
    expect(await screen.findByText(/Pick the account the money was moved to/)).toBeTruthy();
    const to = screen.getByLabelText("Moved to") as HTMLSelectElement;
    expect([...to.options].map((o) => o.value)).not.toContain("1110");
    fireEvent.change(to, { target: { value: "1125" } });
    fireEvent.click(screen.getByRole("button", { name: /^Post Entry$/ }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.details).toMatchObject({ entryDirection: "Transfer", transferToAccountCode: "1125" });
    expect(journalOf(posted[0]!)).toEqual(["1125 DR 15000", "1110 CR 15000"]);
  });

  it("saves a draft without posting it", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="account-register" />);
    await screen.findByLabelText("Bank or cash account");
    fill("register-line-0-desc", "Loan from director");
    money("register-line-0-amount", "300000");
    fireEvent.click(screen.getByRole("button", { name: /^Save Draft$/ }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.status).toBe("Draft");
    expect(buildPostingPlan(posted[0] as unknown as PostingTransactionInput, { chart: [] }).kind).toBe("skip");
  });
});
