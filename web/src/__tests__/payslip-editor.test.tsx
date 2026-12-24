/**
 * The single payslip page ("Pay a staff member"), driven as a user would: pick someone, change
 * their pay, post, save a draft, submit and approve, void, copy the last one, pay a bonus. What
 * the page sends is run through the ledger's posting rules.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { loadTransactions, resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { PrintDocument } from "@/components/transactions/print/documents";
import { payslipYearToDate } from "@/components/transactions/payslip-rules";
import { payrollRegisterRows } from "@/components/reports/ledger-report-rows";
import type { CompanyProfile } from "@/lib/company-profile";
import { buildPostingPlan, type PostingChartAccount } from "@/lib/posting-rules";

const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1115", name: "GTBank Salary Account", category: "ASSET" },
  { code: "6110", name: "Staff Salaries", category: "EXPENSE" },
];
const rec = (r: Partial<AdminRecord> & Record<string, unknown>) =>
  upsertAdminRecord({ category: "Standard", primaryMetricLabel: "", primaryMetricValue: "", contactOrNote: "", isActive: true, details: {}, ...r } as unknown as AdminRecord);
const PAY = { basicSalary: "300000", housingAllowance: "100000", transportAllowance: "50000", otherAllowances: "50000", hireDate: "2024-01-01", lirsTaxState: "LIRS (Lagos State)", pfaName: "Leadway Pensure PFA", email: "zainab@example.ng" };

const posted: TransactionRecord[] = [];
let approveReply: { status: number; body: unknown };
let emailReply: { status: number; body: unknown };
let lastPlan: ReturnType<typeof buildPostingPlan> | null = null;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const u = String(url);
  if (u.startsWith("/api/auth/session")) return new Response(JSON.stringify({ user: { id: "u-1", fullName: "Ada Maker" } }), { status: 200 });
  if (u.startsWith("/api/payroll/approve")) return new Response(JSON.stringify(approveReply.body), { status: approveReply.status });
  if (u.startsWith("/api/payroll/email")) return new Response(JSON.stringify(emailReply.body), { status: emailReply.status });
  if (u.startsWith("/api/transactions") && init?.method === "POST") {
    const body = JSON.parse(String(init.body)) as TransactionRecord;
    posted.push(body);
    const plan = buildPostingPlan(body, { chart: CHART });
    lastPlan = plan;
    if (plan.kind === "error") return new Response(JSON.stringify({ message: plan.message }), { status: 422 });
    return new Response(JSON.stringify(plan.kind === "post" ? { posted: true, voucherId: "v", voucherNumber: "JV-1", reference: body.reference } : { posted: false, reference: body.reference }), { status: 200 });
  }
  return new Response("{}", { status: 404 });
});

beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  posted.length = 0;
  lastPlan = null;
  approveReply = { status: 200, body: { approvedBy: "Ada Maker", approvedById: "u-1", approvedAt: "2026-12-23T10:00:00.000Z", selfApproved: true } };
  emailReply = { status: 200, body: { sentTo: "zainab@example.ng" } };
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  window.history.replaceState(null, "", "/transactions/payroll-entry/new");
  for (const a of CHART.filter((c) => c.code !== "1110")) rec({ id: `acc-${a.code}`, module: "accounts", code: a.code, name: a.name, category: a.category === "ASSET" ? "Assets — Current" : "Expenses" });
  rec({ id: "emp-a", module: "employees", name: "Zainab Bello", code: "EMP-901", details: PAY });
  rec({ id: "emp-b", module: "employees", name: "Yusuf Eze", code: "EMP-902", details: { ...PAY, basicSalary: "200000", email: "" } });
  rec({ id: "emp-c", module: "employees", name: "Xola Nopay", code: "EMP-903" });
});
afterEach(() => vi.unstubAllGlobals());

const button = (name: RegExp | string) => screen.getByRole("button", { name });
const box = (id: string) => document.getElementById(id) as HTMLInputElement;
const type = (id: string, value: string) => fireEvent.change(box(id), { target: { value } });
const pick = (name: string) => type("tx-counterparty", name);
const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const create = () => render(<TransactionRecordEditorWorkspace mode="create" typeId="payroll-entry" />);
const edit = (id: string) => render(<TransactionRecordEditorWorkspace mode="edit" typeId="payroll-entry" recordId={id} />);
const saved = () => loadTransactions().find((t) => t.id === posted[posted.length - 1]?.id)!;
const totals = () => within(screen.getByTestId("payslip-totals"));
const alerts = () => screen.getAllByRole("alert").map((a) => a.textContent).join(" ");
const net = (code: string) =>
  lastPlan?.kind === "post" ? lastPlan.lines.filter((l) => l.accountCode === code).reduce((t, l) => t + l.debitKobo - l.creditKobo, 0) / 100 : null;

async function pickZainab() {
  create();
  pick("Zainab Bello");
  await waitFor(() => expect(box("pay-paye").value).toBe("64,670"));
}
async function postZainab(): Promise<TransactionRecord> {
  await pickZainab();
  fireEvent.click(button("Post payslip"));
  await waitFor(() => expect(saved()?.status).toBe("Posted"));
  const record = saved();
  cleanup();
  return record;
}

describe("filling in a payslip", () => {
  it("is one page without the old status, due date, tabs, name buttons or gross total", () => {
    create();
    expect(box("pay-basic").value).toBe("0");
    for (const gone of ["tx-status", "tx-due-date"]) expect(document.getElementById(gone)).toBeNull();
    expect(screen.queryByTestId("tx-creation-mode-toggle")).toBeNull();
    expect(screen.queryByRole("button", { name: /^\+ / })).toBeNull();
    expect(screen.queryByText("Total Value")).toBeNull();
    expect(document.body.textContent).not.toMatch(/PenCom|Payroll Slip|Bi-Weekly/);
  });

  it("loads the picked person's pay, and keeps PAYE typed by hand", async () => {
    await pickZainab();
    expect([box("pay-basic").value, box("pay-other").value]).toEqual(["300,000", "50,000"]);
    type("pay-paye", "60000");
    type("pay-basic", "310000");
    expect(box("pay-paye").value).toBe("60,000");
    fireEvent.click(button("Work the PAYE out for me"));
    await waitFor(() => expect(Number(box("pay-paye").value.replace(/,/g, ""))).toBeGreaterThan(64_670));
  });

  it("takes overtime, a bonus, loan, union and other deductions to the right accounts", async () => {
    await pickZainab();
    choose("Pay from", "1115");
    type("pay-overtime", "20000");
    type("pay-bonus", "30000");
    type("pay-loan", "15000");
    type("pay-union", "2000");
    type("pay-deduction", "5000");
    fireEvent.click(button("Post payslip"));
    await waitFor(() => expect(alerts()).toMatch(/Say what the other deduction is for/));
    type("pay-deduction-for", "Staff cooperative");
    // ₦50,000 on top is taxed once, at 18%: 64,670 + 9,000.
    expect(box("pay-paye").value).toBe("73,670");
    expect(within(screen.getByTestId("payslip-due")).getByText("Staff cooperative")).toBeTruthy();
    fireEvent.click(button("Post payslip"));
    await waitFor(() => expect(saved()?.status).toBe("Posted"));
    // 550,000 − 36,000 pension − 7,500 NHF − 73,670 − 15,000 − 2,000 − 5,000
    expect(net("1115")).toBe(-410_830);
    expect(net("1110")).toBe(0);
    expect(net("1430")).toBe(-15_000);
    expect(net("2248")).toBe(-7_000);
    expect(net("6110")).toBe(595_000);
    expect(saved()).toMatchObject({ counterpartyId: "emp-a", amountNgn: 550_000, paymentMethod: "Bank transfer", details: { payFromAccountCode: "1115", otherDeductionFor: "Staff cooperative" } });
  });

  it("takes unpaid days off each part of the pay", async () => {
    await pickZainab();
    type("pay-unpaid-days", "2");
    type("pay-working-days", "20");
    expect(totals().getByText("₦450,000.00")).toBeTruthy();
    type("pay-unpaid-days", "21");
    expect(screen.getByTestId("payslip-problem").textContent).toMatch(/more unpaid days than working days/);
  });

  it("refuses a minus sign and says when deductions are more than the pay", async () => {
    await pickZainab();
    type("pay-basic", "-5");
    expect(box("pay-basic").value).toBe("300,000");
    type("pay-loan", "900000");
    expect(screen.getByTestId("payslip-problem").textContent).toMatch(/more than the pay of ₦500,000.00/);
    expect(totals().queryByText("₦0.00")).toBeNull();
    expect(screen.getByTestId("journal-preview").textContent).toMatch(/more than the pay/);
    fireEvent.click(button("Post payslip"));
    expect(posted).toHaveLength(0);
  });

  it("asks before replacing typed pay when the person or the cycle changes", async () => {
    await pickZainab();
    type("pay-basic", "310000");
    choose("How often they are paid", "Every two weeks");
    fireEvent.click(button("Keep “Monthly”"));
    expect(box("pay-basic").value).toBe("310,000");
    pick("Yusuf Eze");
    await screen.findByTestId("whose-pay");
    expect(box("pay-basic").value).toBe("310,000");
    fireEvent.click(button("Post payslip"));
    await waitFor(() => expect(alerts()).toMatch(/Choose whether to use Yusuf Eze's pay/));
    fireEvent.click(button("Use Yusuf Eze's pay"));
    await waitFor(() => expect(box("pay-basic").value).toBe("200,000"));
    type("pay-basic", "210000");
    choose("How often they are paid", "Every two weeks");
    fireEvent.click(button("Change and clear them"));
    await waitFor(() => expect(box("pay-basic").value).toBe("92,307.69"));
  });

  it("clears the last person's pay when the name isn't on the staff list, and won't post it", async () => {
    await pickZainab();
    pick("Somebody Else");
    await waitFor(() => expect(box("pay-basic").value).toBe("0"));
    type("pay-basic", "100000");
    fireEvent.click(button("Post payslip"));
    await waitFor(() => expect(alerts()).toMatch(/Somebody Else isn't on your staff list/));
    expect(posted).toHaveLength(0);
  });

  it("explains blank boxes for someone with no pay in Admin", async () => {
    create();
    pick("Xola Nopay");
    const note = await screen.findByTestId("no-pay-note");
    expect(within(note).getByRole("link").getAttribute("href")).toBe("/admin/employees/emp-c");
  });
});

describe("bonuses and older months", () => {
  it("shows one bonus box, taxed on top of the usual year", async () => {
    await pickZainab();
    choose("How often they are paid", "Bonus / 13th Month");
    await waitFor(() => expect(box("pay-basic")).toBeNull());
    type("pay-bonus", "100000");
    await waitFor(() => expect(box("pay-paye").value).toBe("18,000"));
    expect(totals().getByText("₦82,000.00")).toBeTruthy();
  });

  it("won't post a bonus at ₦0 PAYE when the usual pay isn't known", async () => {
    create();
    pick("Xola Nopay");
    await screen.findByTestId("no-pay-note");
    choose("How often they are paid", "Bonus / 13th Month");
    await waitFor(() => expect(box("pay-basic")).toBeNull());
    type("pay-bonus", "500000");
    fireEvent.click(button("Post payslip"));
    await waitFor(() => expect(alerts()).toMatch(/usual monthly pay so the PAYE can be worked out/));
    expect(posted).toHaveLength(0);
    type("pay-usual", "400000");
    await waitFor(() => expect(box("pay-paye").value).not.toBe("0"));
    fireEvent.click(button("Post payslip"));
    await waitFor(() => expect(saved()?.status).toBe("Posted"));
  });

  it("wants the PAYE typed for months before 2026", async () => {
    await pickZainab();
    choose("Month paid for", "2025-12");
    await waitFor(() => expect(box("pay-paye").value).toBe("0"));
    fireEvent.click(button("Post payslip"));
    await waitFor(() => expect(alerts()).toMatch(/Type the PAYE/));
    fireEvent.click(button("There is no PAYE to take off"));
    fireEvent.click(button("Post payslip"));
    await waitFor(() => expect(saved()?.details?.payeTax).toBe("0"));
  });
});

describe("drafts, approval, voiding and copying", () => {
  it("saves a draft that posts nothing, then posts it; only a draft can be removed", async () => {
    await pickZainab();
    fireEvent.click(button("Save Draft"));
    await waitFor(() => expect(saved()?.status).toBe("Draft"));
    expect(lastPlan?.kind).toBe("skip");
    const { id } = saved();
    cleanup();
    edit(id);
    expect(button("Remove Draft")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Post payslip" }));
    await waitFor(() => expect(saved().status).toBe("Posted"));
  });

  it("locks a posted payslip and voids it with a reason", async () => {
    const { id } = await postZainab();
    edit(id);
    expect(screen.getByTestId("locked-note").textContent).toMatch(/This payslip is posted/);
    expect((screen.getByTestId("editor-fields") as HTMLFieldSetElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: /Remove|Save Draft|Post payslip/ })).toBeNull();
    fireEvent.click(button("Void Payslip"));
    const dialog = screen.getByRole("alertdialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Wrong month" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Void payslip" }));
    await waitFor(() => expect(saved().status).toBe("Voided"));
    expect(saved().details?.voidReason).toBe("Wrong month");
    expect((await screen.findByTestId("voided-note")).textContent).toMatch(/payslip was voided.*Wrong month/);
  });

  it("waits for a second person when submitted, and posts once approved", async () => {
    await pickZainab();
    fireEvent.click(button("Submit for approval"));
    await waitFor(() => expect(saved()?.status).toBe("Pending"));
    expect(saved().details).toMatchObject({ approvalStage: "awaiting-approval", submittedBy: "Ada Maker" });
    expect(lastPlan?.kind).toBe("skip");
    const { id } = saved();
    cleanup();
    edit(id);
    approveReply = { status: 403, body: { code: "SELF_APPROVAL", message: "You submitted this payslip, so someone else has to approve it." } };
    fireEvent.click(button("Approve & Post"));
    await waitFor(() => expect(alerts()).toMatch(/This payslip wasn't approved: You submitted this payslip/));
    approveReply = { status: 200, body: { approvedBy: "Bola Checker", approvedById: "u-2", approvedAt: "2026-12-23T10:00:00.000Z", selfApproved: false } };
    fireEvent.click(button("Approve & Post"));
    await waitFor(() => expect(saved().status).toBe("Posted"));
    expect(lastPlan?.kind).toBe("post");
    expect(saved().details?.approvedBy).toBe("Bola Checker");
  });

  it("won't pay the same month twice", async () => {
    const first = await postZainab();
    create();
    pick("Zainab Bello");
    await waitFor(() => expect(box("pay-basic").value).toBe("300,000"));
    fireEvent.click(button("Post payslip"));
    await waitFor(() => expect(alerts()).toContain(`on ${first.reference}`));
    expect(posted).toHaveLength(1);
  });

  it("copies the last payslip's deductions at today's pay", async () => {
    upsertTransaction({
      id: "last", typeId: "payroll-entry", reference: "PAYSLIP-LAST", counterparty: "Zainab Bello", counterpartyId: "emp-a", date: "2026-11-28", dueDate: "2026-11-28", status: "Posted", amountNgn: 1, vatAmountNgn: 0, whtRatePct: 0, whtAmountNgn: 0,
      paymentMethod: "Bank transfer", bankOrGlAccount: "", memo: "", lineItems: [], details: { payPeriod: "2026-11", payFrequency: "Monthly", payRounding: "kobo", basicSalary: "250000", housingAllowance: "", transportAllowance: "", payeTax: "1", loanRepaymentNgn: "10000", bonusNgn: "99" },
    });
    await pickZainab();
    fireEvent.click(await screen.findByRole("button", { name: "Copy last payslip (PAYSLIP-LAST)" }));
    expect([box("pay-loan").value, box("pay-basic").value, box("pay-bonus").value]).toEqual(["10,000", "300,000", "0"]);
  });

  it("emails a posted payslip, and says why when it can't", async () => {
    const { id } = await postZainab();
    edit(id);
    fireEvent.click(button(/Email payslip/));
    await screen.findByText(/Emailed payslip .* to zainab@example.ng/);
    emailReply = { status: 503, body: { message: "Email is not set up on this server yet, so payslips can't be emailed." } };
    fireEvent.click(button(/Email payslip/));
    await waitFor(() => expect(alerts()).toMatch(/Email is not set up/));
  });
});

describe("after posting", () => {
  it("prints the extras, the deductions and the year so far", async () => {
    await pickZainab();
    type("pay-overtime", "20000");
    type("pay-union", "2000");
    fireEvent.click(button("Post payslip"));
    await waitFor(() => expect(saved()?.status).toBe("Posted"));
    const tx = saved();
    cleanup();
    render(<PrintDocument tx={tx} company={{ legalName: "Test Ltd" } as unknown as CompanyProfile} yearToDate={payslipYearToDate(tx, [tx])} />);
    expect(screen.getByText("Overtime")).toBeTruthy();
    expect(screen.getByText("Union dues")).toBeTruthy();
    const year = screen.getByRole("region", { name: `So far in ${tx.date.slice(0, 4)}` });
    expect(within(year).getByText("₦520,000.00")).toBeTruthy();
  });

  it("keeps two people with one name apart on the Payroll Register", async () => {
    const mine = await postZainab();
    rec({ id: "emp-z", module: "employees", name: "Zainab Bello", code: "EMP-999", details: PAY });
    upsertTransaction({ ...mine, id: "other", reference: "PAYSLIP-OTHER", counterpartyId: "emp-z" });
    const rows = payrollRegisterRows().rows;
    for (const id of ["emp-a", "emp-z"]) expect(rows.find((r) => r.id === id)?.values).toMatchObject({ gross: 500_000 });
  });
});

describe("payslips saved before this", () => {
  const old = (partial: Partial<TransactionRecord>): TransactionRecord => ({
    id: "old", typeId: "payroll-entry", reference: "PAY-OLD", counterparty: "Zainab Bello", date: "2026-03-28", dueDate: "2026-03-28", status: "Paid", amountNgn: 350_000, vatAmountNgn: 0, whtRatePct: 0, whtAmountNgn: 0,
    paymentMethod: "GTBank Salary Schedule", bankOrGlAccount: "", memo: "", lineItems: [], details: { basicSalary: "200000", housingAllowance: "100000", transportAllowance: "50000", payeTax: "30000", payFrequency: "Bi-Weekly" }, ...partial,
  });
  it("opens a posted one with the figures it was saved with", () => {
    upsertTransaction(old({}));
    edit("old");
    expect(totals().getByText("₦287,000.00")).toBeTruthy();
    expect((screen.getByLabelText("How often they are paid") as HTMLSelectElement).value).toBe("Every two weeks");
    expect((screen.getByLabelText("How it is paid") as HTMLSelectElement).value).toBe("GTBank Salary Schedule");
    expect(button("Void Payslip")).toBeTruthy();
  });
  it("keeps an older draft's pay and PAYE when it is opened and posted", async () => {
    upsertTransaction(old({ status: "Draft" }));
    edit("old");
    await waitFor(() => expect((screen.getByLabelText("Month paid for") as HTMLSelectElement).value).toBe("2026-03"));
    expect([box("pay-basic").value, box("pay-paye").value]).toEqual(["200,000", "30,000"]);
    expect(screen.queryByTestId("whose-pay")).toBeNull();
    fireEvent.click(button("Post payslip"));
    await waitFor(() => expect(saved()?.status).toBe("Posted"));
    expect(net("1110")).toBe(-287_000);
  });
});
