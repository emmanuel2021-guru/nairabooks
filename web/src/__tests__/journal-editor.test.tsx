/** The General Journal page driven as a user would; what it sends goes through the ledger's rules. */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminRecordEditorWorkspace } from "@/components/admin/AdminRecordEditorWorkspace";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { loadTransactions, resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { buildPostingPlan, type PostingChartAccount } from "@/lib/posting-rules";

const CHART: PostingChartAccount[] = [
  { code: "9010", name: "Test Bank Account", category: "ASSET" },
  { code: "9130", name: "Test Diesel", category: "EXPENSE" },
  { code: "9140", name: "Test Ledger Charges", category: "EXPENSE" },
  { code: "9230", name: "Test Accruals", category: "LIABILITY" },
];
const posted: TransactionRecord[] = [];
let lastIssued = 0;
let refuse: ((t: TransactionRecord) => string | null) | null = null;
let approveReply: { status: number; body: unknown };
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const u = String(url);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  if (u.startsWith("/api/auth/session")) return json({ user: { id: "u-1", fullName: "Ada Maker" } });
  if (u.startsWith("/api/ledger/accounts")) return json({ items: CHART });
  if (u.startsWith("/api/transactions/next-number")) return json({ lastIssued });
  if (u.startsWith("/api/journals/approve")) return json(approveReply.body, approveReply.status);
  if (u === "/api/transactions" && init?.method === "POST") {
    const body = JSON.parse(String(init.body)) as TransactionRecord;
    const why = refuse?.(body);
    if (why) return json({ message: why }, 422);
    const plan = buildPostingPlan(body, { chart: CHART });
    if (plan.kind === "error") return json({ message: plan.message }, 422);
    posted.push(body);
    return json({ posted: plan.kind === "post", voucherId: "v", voucherNumber: "GL-1", reference: body.reference });
  }
  return json({}, 404);
});

beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  posted.length = 0;
  lastIssued = 0;
  refuse = null;
  approveReply = { status: 200, body: { approvedBy: "Ada Maker", approvedById: "u-1", approvedAt: "2026-12-24T10:00:00.000Z", selfApproved: true } };
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/transactions/general-journal/new");
  upsertAdminRecord({ id: "job-x", module: "jobs", code: "JOB-X", name: "Test fit-out", category: "", primaryMetricLabel: "", primaryMetricValue: "", contactOrNote: "", isActive: true, details: {} } as never);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const button = (name: RegExp | string) => screen.getByRole("button", { name });
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => {
  fireEvent.change(field(label), { target: { value } });
  fireEvent.blur(field(label));
};
const title = (value: string) => fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value } });
const date = (value: string) => {
  fireEvent.change(document.getElementById("tx-date")!, { target: { value } });
  fireEvent.blur(document.getElementById("tx-date")!);
};
const alerts = () => screen.queryAllByRole("alert").map((a) => a.textContent).join(" ");
const byRef = (id: string) => loadTransactions().find((t) => t.id === id)!;
async function create() {
  render(<TransactionRecordEditorWorkspace mode="create" typeId="general-journal" />);
  await screen.findByTestId("journal-panel");
  // Accounts only the ledger has arrive with its reply.
  fireEvent.click(button("Show accounts for line 1 account"));
  await screen.findByRole("option", { name: /9140/ });
  fireEvent.click(button("Show accounts for line 1 account"));
}
async function fill(amount = "1,500.25") {
  await create();
  title("Diesel for the shop");
  type("Line 1 account", "9130");
  type("Line 1 debit", amount);
  type("Line 2 account", "Test Bank Account");
  fireEvent.click(button("Fill the difference"));
}
const edit = async (id: string) => {
  render(<TransactionRecordEditorWorkspace mode="edit" typeId="general-journal" recordId={id} />);
  await screen.findByTestId("journal-panel");
};

describe("a new journal", () => {
  it("starts empty, on one page, without the old fields", async () => {
    await create();
    expect([field("Line 1 account").value, field("Line 1 debit").value, field("Line 2 credit").value]).toEqual(["", "0", "0"]);
    expect(screen.queryByTestId("journal-balance")).toBeNull();
    expect(screen.queryByTestId("tx-creation-mode-toggle")).toBeNull();
    for (const gone of ["tx-status", "tx-due-date"]) expect(document.getElementById(gone)).toBeNull();
    expect(document.body.textContent).not.toMatch(/IFRS|GL Account|Rail|Total Value/);
    fireEvent.click(button("Add line"));
    expect(field("Line 3 account").value).toBe("");
  });

  it("posts balanced lines to the picked accounts, with a job on a line and no supplier", async () => {
    await fill();
    fireEvent.change(screen.getByLabelText("Line 1 job"), { target: { value: "job-x" } });
    expect(screen.getByTestId("journal-balance").textContent).toBe("Debits and credits match");
    fireEvent.click(button("Post journal"));
    await waitFor(() => expect(posted).toHaveLength(1));
    const j = posted[0]!;
    expect(j).toMatchObject({ status: "Posted", counterparty: "Diesel for the shop", lineItems: [{ accountCode: "9130 Test Diesel", debitNgn: 1500.25, jobId: "job-x" }, { accountCode: "9010 Test Bank Account", creditNgn: 1500.25 }] });
    expect(j.counterpartyId).toBeUndefined();
    const plan = buildPostingPlan(j, { chart: CHART });
    expect(plan.kind === "post" && plan.lines.map((l) => [l.accountCode, l.debitKobo, l.creditKobo])).toEqual([["9130", 150025, 0], ["9010", 0, 150025]]);
    await waitFor(() => expect(byRef(j.id)?.isPostedToLedger).toBe(true));
  });

  it("explains what is wrong, and posts nothing", async () => {
    await create();
    type("Line 1 account", "9130");
    type("Line 1 debit", "100");
    type("Line 2 debit", "40");
    fireEvent.click(button("Post journal"));
    await waitFor(() => expect(alerts()).toMatch(/Say what this journal is for/));
    expect(alerts()).toMatch(/Line 2: pick an account/);
    expect(alerts()).toMatch(/₦140\.00 more credit is needed/);
    expect(posted).toHaveLength(0);
  });

  it("keeps an unbalanced, untitled draft out of the books and opens it again blank-titled", async () => {
    await create();
    type("Line 1 account", "9130");
    type("Line 1 debit", "100");
    fireEvent.click(button(/^Save draft$/i));
    await waitFor(() => expect(loadTransactions().some((t) => t.counterparty === "Untitled journal")).toBe(true));
    const draft = loadTransactions().find((t) => t.counterparty === "Untitled journal")!;
    expect(draft).toMatchObject({ status: "Draft" });
    expect(posted.every((p) => p.status === "Draft")).toBe(true);
    cleanup();
    await edit(draft.id);
    expect((document.getElementById("tx-counterparty") as HTMLInputElement).value).toBe("");
    expect(field("Line 1 debit").value).toBe("100");
  });

  it("empties the other side when one is typed, and puts back text that names no account", async () => {
    await create();
    type("Line 1 debit", "500");
    type("Line 1 credit", "80");
    expect([field("Line 1 debit").value, field("Line 1 credit").value]).toEqual(["0", "80"]);
    type("Line 1 account", "9130");
    type("Line 1 account", "nonsense");
    expect(field("Line 1 account").value).toBe("9130 Test Diesel");
  });

  it("picks an account with the keyboard", async () => {
    await create();
    const box = field("Line 1 account");
    fireEvent.change(box, { target: { value: "test led" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.value).toBe("9140 Test Ledger Charges");
  });

  it("numbers after the last one given out, and starts again in another year", async () => {
    lastIssued = 41;
    await create();
    const number = () => (document.getElementById("tx-reference") as HTMLInputElement).value;
    await waitFor(() => expect(number()).toMatch(/-(042|0*(4[2-9]|[5-9]\d|\d{3,}))$/));
    lastIssued = 0;
    date("2027-01-05");
    await waitFor(() => expect(number()).toMatch(/^JV-2027-0\d\d$/));
  });
});

describe("filling lines quickly", () => {
  it("uses a template, asking first when something is typed", async () => {
    await create();
    title("My own");
    fireEvent.change(screen.getByLabelText(/Start from a template/), { target: { value: "accrual" } });
    fireEvent.click(within(screen.getByTestId("replace-with-template")).getByRole("button", { name: "Use the template" }));
    expect((document.getElementById("tx-counterparty") as HTMLInputElement).value).toMatch(/Accrued cost/);
    expect(field("Line 2 account").value).toMatch(/accru/i);
    expect(document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true);
  });

  it("adds lines pasted from Excel", async () => {
    await create();
    fireEvent.click(button("Add lines from Excel"));
    fireEvent.change(screen.getByLabelText(/Copy the rows in Excel/), { target: { value: "Account\tDescription\tDebit\tCredit\n9130\tMay\t2,000.50\t\n9010\t\t\t2000.50" } });
    fireEvent.click(button("Add these lines"));
    expect(screen.getByTestId("journal-paste-result").textContent).toMatch(/Added 2 lines/);
    expect([field("Line 1 account").value, field("Line 1 debit").value, field("Line 2 credit").value]).toEqual(["9130 Test Diesel", "2,000.5", "2,000.5"]);
    expect(screen.queryByLabelText("Line 3 account")).toBeNull();
  });
});

describe("after posting", () => {
  async function postReversing(): Promise<TransactionRecord> {
    await fill("300");
    fireEvent.click(screen.getByLabelText(/Reverse this automatically/));
    fireEvent.click(button("Post journal"));
    await waitFor(() => expect(posted.length).toBeGreaterThanOrEqual(1));
    await waitFor(() => expect(byRef(posted[0]!.id)?.isPostedToLedger).toBe(true));
    return posted[0]!;
  }

  it("posts the opposite entry on the reversal date, and voids both together", async () => {
    const j = await postReversing();
    await waitFor(() => expect(byRef(j.id).details?.reversalId).toBeTruthy());
    const r = byRef(byRef(j.id).details!.reversalId!);
    expect(r).toMatchObject({ status: "Posted", date: j.details!.reverseOn, lineItems: [{ creditNgn: 300, debitNgn: 0 }, { debitNgn: 300, creditNgn: 0 }] });
    cleanup();
    await edit(j.id);
    expect(screen.getByTestId("journal-reversal").textContent).toContain(r.reference);
    expect(field("Line 1 debit").matches(":disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    fireEvent.click(button(/^Void/));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Entered twice" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /^Void journal$/i }));
    await waitFor(() => expect(byRef(r.id).status).toBe("Voided"));
    expect(byRef(j.id)).toMatchObject({ status: "Voided", details: { voidReason: "Entered twice" } });
  });

  it("says so when the reversal can't be posted", async () => {
    refuse = (t) => (t.details?.reversalOfId ? "That year is closed." : null);
    const j = await postReversing();
    await waitFor(() => expect(alerts()).toMatch(/was posted, but its reversal .* wasn't: That year is closed/));
    expect(byRef(j.id)).toMatchObject({ status: "Posted" });
  });

  it("copies a journal and starts a recurring one from it", async () => {
    await fill("300");
    fireEvent.click(button("Post journal"));
    await waitFor(() => expect(byRef(posted[0]?.id ?? "")?.isPostedToLedger).toBe(true));
    const id = posted[0]!.id;
    cleanup();
    await edit(id);
    expect(screen.getByRole("link", { name: "Copy to a new journal" }).getAttribute("href")).toBe(`/transactions/general-journal/new?copyFrom=${id}`);
    expect(screen.getByRole("link", { name: "Make it recurring" }).getAttribute("href")).toBe(`/admin/memorized/new?fromJournal=${id}`);
    cleanup();
    window.history.replaceState(null, "", `/transactions/general-journal/new?copyFrom=${id}`);
    render(<TransactionRecordEditorWorkspace mode="create" typeId="general-journal" />);
    await screen.findByTestId("journal-copied-from");
    expect([field("Line 1 account").value, field("Line 1 debit").value]).toEqual(["9130 Test Diesel", "300"]);
    cleanup();
    window.history.replaceState(null, "", `/admin/memorized/new?fromJournal=${id}`);
    render(<AdminRecordEditorWorkspace mode="create" moduleId="memorized" />);
    await screen.findByTestId("from-journal-note");
    expect(screen.getAllByDisplayValue("Diesel for the shop").length).toBeGreaterThan(0);
    expect(screen.getAllByDisplayValue(/9130/).length).toBeGreaterThan(0);
  });
});

describe("approval", () => {
  it("submits without posting, then someone approves it into the books", async () => {
    await fill("300");
    fireEvent.click(button(/Submit for approval/i));
    await waitFor(() => expect(loadTransactions().some((t) => t.details?.approvalStage === "awaiting-approval")).toBe(true));
    const waiting = loadTransactions().find((t) => t.details?.approvalStage === "awaiting-approval" && t.typeId === "general-journal")!;
    expect(waiting).toMatchObject({ status: "Pending", details: { submittedById: "u-1" } });
    expect(buildPostingPlan(waiting, { chart: CHART }).kind).not.toBe("post");
    cleanup();
    approveReply = { status: 403, body: { code: "SELF_APPROVAL", message: "You submitted this journal, so someone else has to approve it." } };
    await edit(waiting.id);
    fireEvent.click(button(/^Approve/));
    await waitFor(() => expect(alerts()).toMatch(/someone else has to approve/));
    approveReply = { status: 200, body: { approvedBy: "Bola Boss", approvedById: "u-2", approvedAt: "2026-12-24T10:00:00.000Z" } };
    fireEvent.click(button(/^Approve/));
    await waitFor(() => expect(byRef(waiting.id)).toMatchObject({ status: "Posted", details: { approvedBy: "Bola Boss" } }));
  });
});

describe("older journals", () => {
  it("shows a job saved for the whole journal on its lines", async () => {
    upsertTransaction({
      id: "old", typeId: "general-journal", reference: "JV-OLD", counterparty: "Old", date: "2026-02-01", status: "Posted", amountNgn: 5, vatAmountNgn: 0, whtRatePct: 0, whtAmountNgn: 0,
      paymentMethod: "", bankOrGlAccount: "", memo: "Kept note", details: { jobId: "job-x" },
      lineItems: [
        { id: "a", description: "", accountCode: "9130 Test Diesel", quantity: 1, unitPriceNgn: 5, vatApplicable: false, debitNgn: 5 },
        { id: "b", description: "", accountCode: "9010 Test Bank Account", quantity: 1, unitPriceNgn: 5, vatApplicable: false, creditNgn: 5 },
      ],
    } as never);
    await edit("old");
    expect((screen.getByLabelText("Line 1 job") as HTMLSelectElement).value).toBe("job-x");
    expect(field("Notes (optional)").value).toBe("Kept note");
  });
});
