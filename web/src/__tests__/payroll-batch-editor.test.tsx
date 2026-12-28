/**
 * "Pay staff in a batch", driven as a user would: tick staff, change someone's pay, post, submit
 * for approval and approve, void with a reason; then the register and the payslips. What the page sends is run through the ledger's posting rules.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { loadTransactions, resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { PrintDocument } from "@/components/transactions/print/documents";
import { payrollRegisterRows } from "@/components/reports/ledger-report-rows";
import { buildPostingPlan, type PostingChartAccount } from "@/lib/posting-rules";
import type { CompanyProfile } from "@/lib/company-profile";

const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1115", name: "GTBank Salary Account", category: "ASSET" },
  { code: "6110", name: "Staff Salaries", category: "EXPENSE" },
];
const rec = (r: Partial<AdminRecord> & Record<string, unknown>) =>
  upsertAdminRecord({ category: "Standard", primaryMetricLabel: "", primaryMetricValue: "", contactOrNote: "", isActive: true, details: {}, ...r } as unknown as AdminRecord);
const PAY = { basicSalary: "300000", housingAllowance: "100000", transportAllowance: "50000", otherAllowances: "50000", salaryBankName: "Access Bank", salaryAccountNumber: "0123456789", hireDate: "2024-01-01", lirsTaxState: "LIRS (Lagos State)" };

const posted: TransactionRecord[] = [];
let approveReply: { status: number; body: unknown };
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const u = String(url);
  if (u.startsWith("/api/auth/session")) return new Response(JSON.stringify({ user: { id: "u-1", fullName: "Ada Maker" } }), { status: 200 });
  if (u.startsWith("/api/payroll/approve")) return new Response(JSON.stringify(approveReply.body), { status: approveReply.status });
  if (u.startsWith("/api/transactions") && init?.method === "POST") {
    const body = JSON.parse(String(init.body)) as TransactionRecord;
    posted.push(body);
    const plan = buildPostingPlan(body, { chart: CHART });
    if (plan.kind === "error") return new Response(JSON.stringify({ message: plan.message }), { status: 422 });
    return new Response(JSON.stringify(plan.kind === "post" ? { posted: true, voucherId: "v", voucherNumber: "JV-1", reference: body.reference } : { posted: false, reference: body.reference }), { status: 200 });
  }
  return new Response("{}", { status: 404 });
});

let errors: MockInstance;

beforeEach(() => {
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  resetTransactionsStore();
  resetAdminStore();
  posted.length = 0;
  approveReply = { status: 200, body: { approvedBy: "Ada Maker", approvedById: "u-1", approvedAt: "2026-12-23T10:00:00.000Z", selfApproved: true } };
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/transactions/select-for-payroll/new");
  // 1110 is in the demo chart already.
  for (const a of CHART.filter((c) => c.code !== "1110")) rec({ id: `acc-${a.code}`, module: "accounts", code: a.code, name: a.name, category: a.category === "ASSET" ? "Assets — Current" : "Expenses" });
  rec({ id: "emp-a", module: "employees", name: "Zainab Bello", code: "EMP-901", details: PAY });
  rec({ id: "emp-b", module: "employees", name: "Yusuf Eze", code: "EMP-902", details: { ...PAY, salaryAccountNumber: "" } });
  rec({ id: "emp-c", module: "employees", name: "Xola Nopay", code: "EMP-903" });
});
afterEach(() => {
  // The page used to log "two children with the same key" as its messages came and went.
  const repeatedKeys = errors.mock.calls.filter((c) => String(c[0]).includes("same key")).map((c) => c[1]);
  errors.mockRestore();
  vi.unstubAllGlobals();
  expect(repeatedKeys).toEqual([]);
});

const button = (name: RegExp | string) => screen.getByRole("button", { name });
const tick = (name: string) => screen.findByRole("checkbox", { name: `Pay ${name}` });
const create = () => render(<TransactionRecordEditorWorkspace mode="create" typeId="select-for-payroll" />);
const saved = () => loadTransactions().find((t) => t.id === posted[posted.length - 1]?.id)!;
const thisMonth = () => (screen.getByLabelText("Month paid for") as HTMLSelectElement).value;

async function postOne(): Promise<TransactionRecord> {
  const view = create();
  fireEvent.click(await tick("Zainab Bello"));
  fireEvent.click(button("Post payroll"));
  await waitFor(() => expect(posted.length).toBeGreaterThan(0));
  await waitFor(() => expect(saved()).toBeTruthy());
  const record = saved();
  view.unmount();
  return record;
}

describe("a new batch", () => {
  it("ticks staff, applies a change, and posts one entry from the chosen bank", async () => {
    create();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Pay staff in a batch");
    expect((await tick("Xola Nopay") as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(await tick("Zainab Bello"));
    fireEvent.click(await tick("Yusuf Eze"));
    expect(within(screen.getByTestId("payroll-totals")).getByText("₦783,660.00")).toBeTruthy();
    fireEvent.click(button(/Change this month's pay for Zainab Bello/));
    fireEvent.change(screen.getByLabelText("Loan repayment (₦) for Zainab Bello"), { target: { value: "15000" } });
    fireEvent.change(screen.getByLabelText("Pay from"), { target: { value: "1115" } });
    fireEvent.click(button("Post payroll"));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0]!;
    expect(body).toMatchObject({ status: "Posted", amountNgn: 768_660, paymentMethod: "Salary" });
    expect(body.counterparty).toMatch(/^\w+ \d{4} salaries$/);
    expect(body.details).toMatchObject({ payPeriod: thisMonth(), payFromAccountCode: "1115", approvedBy: "Ada Maker", pensionEmployeePct: "8" });
    const plan = buildPostingPlan(body, { chart: CHART });
    expect(plan.kind === "post" && plan.lines.find((l) => l.accountCode === "1115")?.creditKobo).toBe(76_866_000);
  });

  it("has no supplier wording, status list, due date, mode switch or repeated total", async () => {
    create();
    await tick("Zainab Bello");
    for (const gone of [/Tick Invoices/, /Vendor bill/, /Settlement 1/, /Rail Method/, /Transaction Status/, /Due \/ Target/, /Simple Creation/, /Subtotal/, /Confirm Payroll/, /Post & New/]) {
      expect(screen.queryByText(gone)).toBeNull();
    }
    expect(screen.getAllByText("Leaves the bank")).toHaveLength(1);
  });

  it("lists what is missing and sends nothing", async () => {
    create();
    await tick("Zainab Bello");
    fireEvent.change(screen.getByLabelText("Batch name"), { target: { value: "" } });
    fireEvent.click(button("Post payroll"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Give the batch a name.*Tick at least one staff member/);
    expect(posted).toHaveLength(0);
  });

  it("won't pay the same person twice in a month, and copies last month's batch", async () => {
    const first = await postOne();
    const view = create();
    expect((await tick("Zainab Bello") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(new RegExp(`Already paid on ${first.reference}`))).toBeTruthy();
    view.unmount();

    upsertTransaction({ ...first, details: { ...first.details, payPeriod: "2020-01" } });
    create();
    fireEvent.click(await screen.findByRole("button", { name: /Copy last batch/ }));
    expect((await tick("Zainab Bello") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/Copied 1 staff/)).toBeTruthy();
  });

  it("follows the month in the batch's name until someone types their own", async () => {
    create();
    const month = screen.getByLabelText("Month paid for") as HTMLSelectElement;
    const name = () => (screen.getByLabelText("Batch name") as HTMLInputElement).value;
    fireEvent.change(month, { target: { value: month.options[0]!.value } });
    expect(name()).toBe(`${month.options[0]!.textContent} salaries`);
    fireEvent.change(screen.getByLabelText("Batch name"), { target: { value: "Lagos staff" } });
    fireEvent.change(screen.getByLabelText("Pay type"), { target: { value: "Bonus" } });
    expect(name()).toBe("Lagos staff");
  });
});

describe("approval and voiding", () => {
  it("submits, posts nothing, then posts when approved", async () => {
    const view = create();
    fireEvent.click(await tick("Zainab Bello"));
    fireEvent.click(button("Submit for approval"));
    await waitFor(() => expect(saved()?.status).toBe("Pending"));
    expect(saved().isPostedToLedger).toBe(false);
    expect(saved().details).toMatchObject({ approvalStage: "awaiting-approval", submittedBy: "Ada Maker" });
    const id = saved().id;
    view.unmount();

    approveReply = { status: 403, body: { code: "SELF_APPROVAL", message: "You submitted this batch, so someone else has to approve it." } };
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="select-for-payroll" recordId={id} />);
    fireEvent.click(button("Approve & Post"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/someone else has to approve/);
    approveReply = { status: 200, body: { approvedBy: "Bola Checker", approvedById: "u-2", approvedAt: "2026-12-23T11:00:00.000Z" } };
    fireEvent.click(button("Approve & Post"));
    await waitFor(() => expect(saved().status).toBe("Posted"));
    expect(saved().details).toMatchObject({ approvedBy: "Bola Checker" });
    expect(saved().details?.approvalStage).toBeUndefined();
  });

  it("is saved for someone else when it is above the preparer's limit", async () => {
    approveReply = { status: 403, body: { code: "APPROVAL_LIMIT_EXCEEDED", message: "above your limit" } };
    create();
    fireEvent.click(await tick("Zainab Bello"));
    fireEvent.click(button("Post payroll"));
    await waitFor(() => expect(saved()?.status).toBe("Pending"));
    expect(await screen.findByText(/waiting for approval\. above your limit/)).toBeTruthy();
  });

  it("locks a posted batch and voids it only with a reason", async () => {
    const { id } = await postOne();
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="select-for-payroll" recordId={id} />);
    expect((screen.getByTestId("editor-fields") as HTMLFieldSetElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    expect((button("Download bank file") as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole("link", { name: "Print payslips" })).toBeTruthy();
    fireEvent.click(button("Void Batch"));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Wrong month" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Void batch" }));
    await waitFor(() => expect(saved().status).toBe("Voided"));
    expect(saved().details?.voidReason).toBe("Wrong month");
  });

  it("still opens a batch saved before staff were picked", () => {
    upsertTransaction({
      id: "old", typeId: "select-for-payroll", reference: "PRB-OLD", counterparty: "October staff", date: "2026-10-20", status: "Pending", amountNgn: 500_000, vatAmountNgn: 0, whtRatePct: 0, whtAmountNgn: 0,
      paymentMethod: "Monthly Salary Prep", bankOrGlAccount: "", memo: "", lineItems: [{ id: "l1", description: "Operations team", accountCode: "6110", quantity: 1, unitPriceNgn: 500_000, vatApplicable: false, selected: true }],
    });
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="select-for-payroll" recordId="old" />);
    expect(within(screen.getByTestId("older-batch-lines")).getByText("Operations team")).toBeTruthy();
    expect(button("Void Batch")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Print payslips" })).toBeNull();
  });

  it("doesn't claim a second approval when a batch is sent back and posted by its preparer", async () => {
    const view = create();
    fireEvent.click(await tick("Zainab Bello"));
    fireEvent.click(button("Submit for approval"));
    await waitFor(() => expect(saved()?.status).toBe("Pending"));
    const id = saved().id;
    view.unmount();
    const again = render(<TransactionRecordEditorWorkspace mode="edit" typeId="select-for-payroll" recordId={id} />);
    fireEvent.click(button("Send back to draft"));
    await waitFor(() => expect(saved().status).toBe("Draft"));
    fireEvent.click(await screen.findByRole("button", { name: "Post payroll" }));
    await waitFor(() => expect(saved().status).toBe("Posted"));
    expect(saved().details?.submittedBy).toBeUndefined();
    again.unmount();
    render(<TransactionRecordEditorWorkspace mode="edit" typeId="select-for-payroll" recordId={id} />);
    expect(screen.getByTestId("payroll-approved-note").textContent).toMatch(/Posted by Ada Maker.*without a second person's approval/);
  });

  it("drops a loan repayment when a batch becomes a bonus run", async () => {
    create();
    fireEvent.click(await tick("Zainab Bello"));
    fireEvent.click(button(/Change this month's pay for Zainab Bello/));
    fireEvent.change(screen.getByLabelText("Loan repayment (₦) for Zainab Bello"), { target: { value: "15000" } });
    fireEvent.change(screen.getByLabelText("Pay type"), { target: { value: "Bonus" } });
    expect(within(screen.getByTestId("payroll-totals")).getByText("₦0.00")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Bonus (₦) for Zainab Bello"), { target: { value: "100000" } });
    expect(within(screen.getByTestId("payroll-totals")).getByText("₦82,000.00")).toBeTruthy();
  });
});

describe("after posting", () => {
  it("shows batch staff on the Payroll Register and prints a payslip each", async () => {
    const batch = await postOne();
    const row = payrollRegisterRows().rows.find((r) => r.id === "emp-a");
    expect(row?.values).toMatchObject({ gross: 500_000, payeTax: 64_670, netPay: 391_830, pencomEmployer: 45_000 });
    render(<PrintDocument tx={batch} company={{ legalName: "Test Ltd" } as unknown as CompanyProfile} />);
    const page = screen.getByRole("article", { name: "Payslip for Zainab Bello" });
    expect(within(page).getByText("Access Bank · 0123456789")).toBeTruthy();
    expect(within(page).getByText("₦391,830.00")).toBeTruthy();
  });
});
