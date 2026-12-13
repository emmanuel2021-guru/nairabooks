import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { AdminRecordEditorWorkspace } from "@/components/admin/AdminRecordEditorWorkspace";
import { loadAdminRecords, resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import { loadTransactions, resetTransactionsStore } from "@/components/transactions/transactions-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import {
  buildMemorizedDocument,
  buildMemorizedJournal,
  documentAccountChoices,
  dueRunDates,
  memorizedAmountLabel,
  partyDocumentDefaults,
  serializeDocLines,
  memorizedAccountChoices,
  memorizedSummary,
  nextRunAfter,
  readMemorizedLines,
  serializeMemorizedLines,
  validateMemorizedTemplate,
} from "@/components/admin/memorized-rules";
import { dueMemorizedTemplates, postDueMemorizedRuns } from "@/components/admin/memorized-posting";
import { buildPostingPlan, categoryFromIfrsElement, type PostingChartAccount } from "@/lib/posting-rules";

beforeEach(() => {
  resetAdminStore();
  resetTransactionsStore();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());

const line = (accountCode: string, debit: string, credit: string, memo = "") => ({
  id: `${accountCode}-${debit}-${credit}`,
  accountCode,
  debit,
  credit,
  memo,
});
const DEP = "6190 Depreciation & Amortisation Expense";
const ACC_DEP = "1590 Accumulated Depreciation — PPE";
const BANK = "1110 Zenith Bank Operating Account";
const POWER = "6130 Power, Diesel & Generator Maintenance";

const details = (lines: ReturnType<typeof line>[], extra: Record<string, string> = {}) => ({
  frequency: "Monthly",
  nextRunDate: "2026-11-30",
  runDay: "30",
  journalLines: serializeMemorizedLines(lines),
  ...extra,
});

function template(d: Record<string, string>, over: Partial<AdminRecord> = {}): AdminRecord {
  return {
    id: "mem-test",
    module: "memorized",
    name: "Generator depreciation",
    code: "MEM-900",
    category: "Monthly",
    primaryMetricLabel: "Amount per Run",
    primaryMetricValue: "",
    contactOrNote: "",
    isActive: true,
    details: d,
    ...over,
  };
}

describe("recurring journal rules", () => {
  it("accepts a balanced multi-line journal, e.g. an expense with its VAT line", () => {
    const d = details([line(POWER, "100000", ""), line("2210 7.5% Output VAT Payable", "7500", ""), line(BANK, "", "107500")]);
    expect(validateMemorizedTemplate(d, loadAdminRecords())).toEqual([]);
  });

  it("rejects unbalanced, empty, two-sided, negative and 3-decimal lines with clear messages", () => {
    const records = loadAdminRecords();
    const msg = (lines: ReturnType<typeof line>[]) => validateMemorizedTemplate(details(lines), records).join(" | ");
    expect(msg([line(DEP, "100", ""), line(ACC_DEP, "", "90")])).toMatch(/must equal credits.*out by ₦10\.00/);
    expect(msg([line(DEP, "", ""), line(ACC_DEP, "", "")])).toMatch(/Line 1: enter a debit or a credit amount/);
    expect(msg([line(DEP, "100", "")])).toMatch(/at least one debit line and one credit line/);
    expect(msg([line(DEP, "100", "100"), line(ACC_DEP, "", "100")])).toMatch(/either a debit or a credit/);
    expect(msg([line(DEP, "-100", ""), line(ACC_DEP, "", "-100")])).toMatch(/can't be negative/);
    expect(msg([line(DEP, "100.555", ""), line(ACC_DEP, "", "100.555")])).toMatch(/at most 2 decimals/);
    expect(msg([line(DEP, "100", ""), line(DEP, "", "100")])).toMatch(/both debited and credited/);
    expect(msg([line("6120 Rent", "100", ""), line(BANK, "", "100")])).toMatch(/isn't an account in your chart/);
  });

  it("keeps sub-ledger control accounts, stock and Retained Earnings out of recurring journals", () => {
    const codes = memorizedAccountChoices(loadAdminRecords()).map((a) => a.code);
    expect(codes).not.toContain("1210"); // Trade receivables
    expect(codes).not.toContain("2110"); // Trade payables
    expect(codes).not.toContain("1310"); // Inventory
    expect(codes).not.toContain("3100"); // Retained earnings
    expect(codes).toEqual(expect.arrayContaining(["1110", "1590", "6190", "2210"]));
    expect([...codes]).toEqual([...codes].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
    const d = details([line(BANK, "500", ""), line("3100 Retained Earnings", "", "500")]);
    expect(validateMemorizedTemplate(d, loadAdminRecords()).join()).toMatch(/year-end close/);
  });

  it("checks the schedule: frequency, next run date and an end date that isn't earlier", () => {
    const lines = [line(DEP, "1", ""), line(ACC_DEP, "", "1")];
    expect(validateMemorizedTemplate(details(lines, { nextRunDate: "" }), loadAdminRecords()).join()).toMatch(/next run date/);
    expect(validateMemorizedTemplate(details(lines, { endDate: "2026-01-01" }), loadAdminRecords()).join()).toMatch(/End date can't be before/);
  });

  it("schedules runs on the same day of the month without drifting", () => {
    expect(nextRunAfter("2026-01-31", "Monthly", 31)).toBe("2026-02-28");
    expect(nextRunAfter("2026-02-28", "Monthly", 31)).toBe("2026-03-31");
    expect(nextRunAfter("2026-11-15", "Quarterly")).toBe("2027-02-15");
    expect(nextRunAfter("2024-02-29", "Annually", 29)).toBe("2025-02-28");
    expect(nextRunAfter("2026-12-28", "Weekly")).toBe("2027-01-04");
    const d = details([], { nextRunDate: "2026-10-31", runDay: "31", endDate: "2026-11-30" });
    expect(dueRunDates(d, "2026-12-09")).toEqual(["2026-10-31", "2026-11-30"]); // stops at the end date
    expect(dueRunDates(d, "2026-10-30")).toEqual([]);
  });

  it("reads older templates (one debit / credit pair and an amount) as journal lines", () => {
    const lines = readMemorizedLines({ debitAccount: POWER, creditAccount: BANK }, "₦250,000");
    expect(lines.map((l) => [l.accountCode, l.debit, l.credit])).toEqual([
      [POWER, "₦250,000", ""],
      [BANK, "", "₦250,000"],
    ]);
  });

  it("summarises the next run and the accounts for the list", () => {
    const d = details([line(DEP, "350000", ""), line(ACC_DEP, "", "350000")]);
    expect(memorizedSummary(d)).toBe("Next 2026-11-30 · Dr 6190 / Cr 1590");
    expect(memorizedSummary(d, false)).toMatch(/^Paused/);
  });

  it("builds a balanced General Journal the ledger's posting rules accept", () => {
    const journal = buildMemorizedJournal(
      template(details([line(DEP, "350000", ""), line(ACC_DEP, "", "350000")], { memo: "IAS 16 depreciation" })),
      "2026-11-30",
      "JV-2026-100",
    );
    expect(journal.typeId).toBe("general-journal");
    expect(journal.amountNgn).toBe(350000);
    const chart: PostingChartAccount[] = loadAdminRecords()
      .filter((r) => r.module === "accounts" && r.accountLevel !== "GROUP")
      .map((r) => ({ code: r.code, name: r.name, category: categoryFromIfrsElement(r.ifrsElement ?? r.category)! }))
      .filter((a) => a.category);
    const plan = buildPostingPlan(journal, { chart });
    expect(plan.kind).toBe("post");
    if (plan.kind === "post") {
      const dr = plan.lines.reduce((n, l) => n + l.debitKobo, 0);
      const cr = plan.lines.reduce((n, l) => n + l.creditKobo, 0);
      expect(dr).toBe(35_000_000);
      expect(cr).toBe(dr);
    }
  });
});

describe("posting due runs", () => {
  const okPoster = () => vi.fn(async () => ({ ok: true as const, voucherId: "v1", voucherNumber: "JV-1" }));

  it("posts each due run once as a General Journal and moves the next run date on", async () => {
    const ok = okPoster();
    const t = template(details([line(DEP, "350000", ""), line(ACC_DEP, "", "350000")], { nextRunDate: "2026-10-31", runDay: "31" }));
    upsertAdminRecord(t);
    expect(dueMemorizedTemplates(loadAdminRecords(), "2026-12-09").map((d) => d.runs)).toContain(2);

    const result = await postDueMemorizedRuns(t, "2026-12-09", ok);
    expect(result.error).toBeUndefined();
    expect(result.posted.map((p) => p.date)).toEqual(["2026-10-31", "2026-11-30"]);
    expect(new Set(result.posted.map((p) => p.reference)).size).toBe(2);
    const journals = loadTransactions().filter((tx) => tx.details?.memorizedTemplateId === "mem-test");
    expect(journals).toHaveLength(2);
    expect(journals.every((j) => j.isPostedToLedger)).toBe(true);
    const saved = loadAdminRecords().find((r) => r.id === "mem-test")!;
    expect(saved.details?.nextRunDate).toBe("2026-12-31");
    expect(saved.details?.lastPostedDate).toBe("2026-11-30");

    // Nothing is due any more: pressing again posts nothing.
    const again = await postDueMemorizedRuns(saved, "2026-12-09", ok);
    expect(again.posted).toEqual([]);
  });

  it("leaves a run due (and nothing half-posted) when the ledger refuses it", async () => {
    const t = template(details([line(DEP, "1000", ""), line(ACC_DEP, "", "1000")], { nextRunDate: "2026-11-30" }));
    upsertAdminRecord(t);
    const refuse = vi.fn(async () => ({ ok: false as const, message: "the period is closed" }));
    const result = await postDueMemorizedRuns(t, "2026-12-09", refuse);
    expect(result.error).toMatch(/2026-11-30 was not posted: the period is closed/);
    expect(loadTransactions().some((tx) => tx.details?.memorizedTemplateId === "mem-test")).toBe(false);
    expect(loadAdminRecords().find((r) => r.id === "mem-test")!.details?.nextRunDate).toBe("2026-11-30");
  });

  it("won't post an Inactive or invalid template", async () => {
    const ok = okPoster();
    const lines = [line(DEP, "1000", ""), line(ACC_DEP, "", "1000")];
    expect((await postDueMemorizedRuns(template(details(lines), { isActive: false }), "2026-12-09", ok)).error).toMatch(/Inactive/);
    const bad = template(details([line(DEP, "1000", ""), line(ACC_DEP, "", "900")]));
    expect((await postDueMemorizedRuns(bad, "2026-12-09", ok)).error).toMatch(/can't post yet/);
    expect(ok).not.toHaveBeenCalled();
  });
});

describe("recurring entry editor", () => {
  it("builds a multi-line journal, totals it live and saves the account pair for the list", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="memorized" />);
    expect((screen.getByLabelText(/Next Run Date/) as HTMLInputElement).value).toMatch(/^\d{4}-\d{2}-01$/);
    fireEvent.change(screen.getByLabelText(/Recurring Entry Name/), { target: { value: "Generator depreciation" } });

    fireEvent.click(screen.getByRole("button", { name: /Create Recurring Entry/ }));
    expect(screen.getByRole("alert").textContent).toMatch(/at least one debit line and one credit line/);

    fireEvent.change(screen.getByLabelText("Line 1 account"), { target: { value: DEP } });
    fireEvent.change(screen.getByLabelText("Line 1 debit"), { target: { value: "350000" } });
    fireEvent.change(screen.getByLabelText("Line 2 account"), { target: { value: ACC_DEP } });
    fireEvent.change(screen.getByLabelText("Line 2 credit"), { target: { value: "300000" } });
    expect(screen.getByTestId("memorized-totals").textContent).toMatch(/Out by ₦50,000\.00/);
    fireEvent.click(screen.getByRole("button", { name: /Add line/ }));
    expect(screen.getAllByTestId("memorized-line")).toHaveLength(3);
    fireEvent.change(screen.getByLabelText("Line 3 account"), { target: { value: BANK } });
    fireEvent.change(screen.getByLabelText("Line 3 credit"), { target: { value: "50000" } });
    expect(screen.getByTestId("memorized-totals").textContent).toMatch(/Balanced/);
    // The problem list follows the form: fixed problems disappear without saving again.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText(/^Amount per Run$/).textContent).toBe("₦350,000.00");

    const accountOptions = Array.from((screen.getByLabelText("Line 1 account") as HTMLSelectElement).options).map((o) => o.text);
    expect(accountOptions.some((t) => /^(1210|2110|3100) /.test(t))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /Create Recurring Entry/ }));
    const saved = loadAdminRecords().find((r) => r.module === "memorized" && r.name === "Generator depreciation")!;
    expect(saved.primaryMetricValue).toBe("₦350,000.00");
    expect(saved.contactOrNote).toMatch(/^Next \d{4}-\d{2}-01 · Dr 6190 \/ Cr 1590, 1110$/);
    expect(saved.details?.isProspect).toBeUndefined();
    expect(saved.details?.debitAccount).toBeUndefined();
  });

  it("opens an older template with its accounts and day of the month, and posts due runs from the edit page", async () => {
    upsertAdminRecord({
      id: "old-mem",
      module: "memorized",
      name: "Old lease",
      code: "REC-77",
      category: "Monthly · 15th",
      primaryMetricLabel: "Scheduled Amt",
      primaryMetricValue: "₦1,250,000",
      contactOrNote: "Dr 6130 Power / Cr 1110 Zenith",
      isActive: true,
    });
    render(<AdminRecordEditorWorkspace mode="edit" moduleId="memorized" recordId="old-mem" />);
    expect((screen.getByLabelText(/Next Run Date/) as HTMLInputElement).value).toMatch(/-15$/);
    fireEvent.click(screen.getByRole("tab", { name: /^Lines$/ }));
    expect((screen.getByLabelText("Line 1 account") as HTMLSelectElement).value).toBe(POWER);
    expect((screen.getByLabelText("Line 1 debit") as HTMLInputElement).value).toBe("₦1,250,000");
    expect((screen.getByLabelText("Line 2 account") as HTMLSelectElement).value).toBe(BANK);
    // Converted but not saved yet: posting waits for a save.
    expect(screen.getByTestId("memorized-posting").textContent).toMatch(/Nothing due|Save your changes/);
  });
});

describe("recurring sales invoices and vendor bills", () => {
  const RETAINER = "4020 Corporate Retainer & Supply Revenue";
  const party = (id: string) => loadAdminRecords().find((r) => r.id === id)!;
  const invoiceDetails = (extra: Record<string, string> = {}) => ({
    entryType: "Sales invoice",
    frequency: "Monthly",
    nextRunDate: "2026-11-15",
    runDay: "15",
    partyId: "cust-1",
    partyName: "Eko Atlantic Suites Ltd",
    paymentTerms: "Net 30 Days",
    vatEnabled: "true",
    whtRatePct: "5",
    docLines: serializeDocLines([
      { id: "d1", description: "Monthly supply retainer", accountCode: RETAINER, quantity: "1", unitPrice: "800000", vatApplicable: true },
    ]),
    ...extra,
  });

  it("takes terms, VAT rule and WHT from the customer or vendor picked", () => {
    const records = loadAdminRecords();
    expect(partyDocumentDefaults("invoice", party("cust-1"), records)).toMatchObject({
      partyId: "cust-1",
      paymentTerms: "Net 30 Days",
      vatEnabled: "true",
    });
    expect(partyDocumentDefaults("invoice", party("cust-2"), records).vatEnabled).toBe("false"); // VAT 0% agro
    const codes = documentAccountChoices("invoice", records).map((a) => a.code);
    expect(codes).toEqual(["4010", "4020"]);
    expect(documentAccountChoices("bill", records).map((a) => a.code)).not.toContain("2110");
  });

  it("checks the customer, the lines and the income account", () => {
    const records = loadAdminRecords();
    expect(validateMemorizedTemplate(invoiceDetails(), records)).toEqual([]);
    expect(validateMemorizedTemplate(invoiceDetails({ partyId: "" }), records).join()).toMatch(/Pick the customer/);
    const badLine = serializeDocLines([
      { id: "d1", description: "", accountCode: "1110 Zenith Bank Operating Account", quantity: "0", unitPrice: "1.555", vatApplicable: true },
    ]);
    const msg = validateMemorizedTemplate(invoiceDetails({ docLines: badLine }), records).join(" | ");
    expect(msg).toMatch(/enter a description/);
    expect(msg).toMatch(/quantity must be above 0/);
    expect(msg).toMatch(/at most 2 decimals/);
    expect(msg).toMatch(/isn't an active income account/);
    upsertAdminRecord({ ...party("cust-2"), details: { ...party("cust-2").details, isProspect: "true" } });
    expect(validateMemorizedTemplate(invoiceDetails({ partyId: "cust-2" }), loadAdminRecords()).join()).toMatch(/prospect/);
    upsertAdminRecord({ ...party("cust-3"), isActive: false });
    expect(validateMemorizedTemplate(invoiceDetails({ partyId: "cust-3" }), loadAdminRecords()).join()).toMatch(/Inactive/);
  });

  it("builds an invoice that posts Dr receivables / Cr income + output VAT, with WHT and the due date", () => {
    const doc = buildMemorizedDocument(template(invoiceDetails()), "2026-11-15", "INV-2026-500", party("cust-1"));
    expect(doc.typeId).toBe("sales-invoicing");
    expect(doc.status).toBe("Open");
    expect(doc.counterpartyId).toBe("cust-1");
    expect(doc.dueDate).toBe("2026-12-15");
    expect(doc.amountNgn).toBe(860000); // 800,000 + 7.5% VAT
    expect(doc.vatAmountNgn).toBe(60000);
    expect(doc.whtAmountNgn).toBe(40000); // 5% of 800,000
    expect(memorizedAmountLabel(invoiceDetails())).toBe("₦860,000.00");
    expect(memorizedSummary(invoiceDetails())).toBe("Next 2026-11-15 · Invoice to Eko Atlantic Suites Ltd");

    const chart: PostingChartAccount[] = loadAdminRecords()
      .filter((r) => r.module === "accounts" && r.accountLevel !== "GROUP")
      .map((r) => ({ code: r.code, name: r.name, category: categoryFromIfrsElement(r.ifrsElement ?? r.category)! }))
      .filter((a) => a.category);
    const plan = buildPostingPlan(doc, { chart });
    expect(plan.kind).toBe("post");
    if (plan.kind !== "post") return;
    const net = (code: string) => plan.lines.filter((l) => l.accountCode === code).reduce((n, l) => n + l.debitKobo - l.creditKobo, 0);
    expect(net("4020")).toBe(-80_000_000);
    expect(net("2210")).toBe(-6_000_000);
    expect(net("1210")).toBe(82_000_000); // 860,000 less 40,000 WHT
    expect(net("1220")).toBe(4_000_000); // WHT credit note receivable
  });

  it("builds a bill that posts Dr expense + input VAT / Cr payables and WHT payable", () => {
    const details = {
      entryType: "Vendor bill",
      frequency: "Monthly",
      nextRunDate: "2026-11-30",
      partyId: "vend-1",
      partyName: "Eko Diesel & Haulage Ltd",
      vatEnabled: "true",
      whtRatePct: "5",
      docLines: serializeDocLines([
        { id: "b1", description: "Diesel supply contract", accountCode: POWER, quantity: "2", unitPrice: "150000", vatApplicable: true },
      ]),
    };
    expect(validateMemorizedTemplate(details, loadAdminRecords())).toEqual([]);
    const doc = buildMemorizedDocument(template(details), "2026-11-30", "BILL-1", party("vend-1"));
    expect(doc.typeId).toBe("bills");
    expect(doc.amountNgn).toBe(322500);
    expect(doc.whtAmountNgn).toBe(15000);
    const chart: PostingChartAccount[] = loadAdminRecords()
      .filter((r) => r.module === "accounts" && r.accountLevel !== "GROUP")
      .map((r) => ({ code: r.code, name: r.name, category: categoryFromIfrsElement(r.ifrsElement ?? r.category)! }))
      .filter((a) => a.category);
    const plan = buildPostingPlan(doc, { chart });
    expect(plan.kind).toBe("post");
    if (plan.kind !== "post") return;
    const dr = plan.lines.reduce((n, l) => n + l.debitKobo, 0);
    expect(dr).toBe(plan.lines.reduce((n, l) => n + l.creditKobo, 0));
    const net = (code: string) => plan.lines.filter((l) => l.accountCode === code).reduce((n, l) => n + l.debitKobo - l.creditKobo, 0);
    expect(net("6130")).toBe(30_000_000);
    expect(net("2110")).toBe(-30_750_000); // 322,500 less 15,000 WHT
    expect(net("2220")).toBe(-1_500_000);
  });

  it("posts due runs as open invoices and stops at a customer on credit hold", async () => {
    const poster = vi.fn(async () => ({ ok: true as const, voucherId: "v", voucherNumber: "JV" }));
    const t = template(invoiceDetails({ nextRunDate: "2026-10-15" }));
    upsertAdminRecord(t);
    const result = await postDueMemorizedRuns(t, "2026-12-09", poster);
    expect(result.error).toBeUndefined();
    expect(result.posted.map((p) => p.date)).toEqual(["2026-10-15", "2026-11-15"]);
    const invoices = loadTransactions().filter((tx) => tx.details?.memorizedTemplateId === "mem-test");
    expect(invoices.map((i) => [i.typeId, i.status, i.counterpartyId])).toEqual([
      ["sales-invoicing", "Open", "cust-1"],
      ["sales-invoicing", "Open", "cust-1"],
    ]);
    expect(new Set(invoices.map((i) => i.reference)).size).toBe(2);
    expect(loadAdminRecords().find((r) => r.id === "mem-test")!.details?.nextRunDate).toBe("2026-12-15");

    resetTransactionsStore();
    upsertAdminRecord({ ...party("cust-1"), details: { ...party("cust-1").details, creditStatus: "Hold — Cash Only" } });
    const held = await postDueMemorizedRuns(template(invoiceDetails()), "2026-12-09", poster);
    expect(held.posted).toEqual([]);
    expect(held.error).toMatch(/credit hold/);
  });

  it("warns, but still posts, when an invoice takes the customer over their credit limit", async () => {
    const poster = vi.fn(async () => ({ ok: true as const, voucherId: "v", voucherNumber: "JV" }));
    upsertAdminRecord({ ...party("cust-1"), details: { ...party("cust-1").details, creditLimit: "₦100,000" } });
    const result = await postDueMemorizedRuns(template(invoiceDetails()), "2026-12-09", poster);
    expect(result.posted).toHaveLength(1);
    expect(result.warnings.join()).toMatch(/over their credit limit/);
  });

  it("lets the editor set up a recurring invoice from a customer", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="memorized" />);
    fireEvent.change(screen.getByLabelText(/Recurring Entry Name/), { target: { value: "Eko retainer" } });
    fireEvent.change(screen.getByLabelText(/^Entry Type$/), { target: { value: "Sales invoice" } });
    fireEvent.change(screen.getByLabelText("Customer"), { target: { value: "cust-1" } });
    expect((screen.getByLabelText("Payment Terms") as HTMLSelectElement).value).toBe("Net 30 Days");
    fireEvent.change(screen.getByLabelText("Line 1 description"), { target: { value: "Monthly retainer" } });
    fireEvent.change(screen.getByLabelText("Line 1 account"), { target: { value: RETAINER } });
    fireEvent.change(screen.getByLabelText("Line 1 unit price"), { target: { value: "800000" } });
    fireEvent.change(screen.getByLabelText("WHT rate"), { target: { value: "5" } });
    const totals = screen.getByTestId("memorized-doc-totals").textContent ?? "";
    expect(totals).toMatch(/Invoice total₦860,000\.00/);
    expect(totals).toMatch(/Customer pays₦820,000\.00/);
    expect(screen.getByLabelText(/^Amount per Run$/).textContent).toBe("₦860,000.00");

    fireEvent.click(screen.getByRole("button", { name: /Create Recurring Entry/ }));
    expect(screen.queryByRole("alert")).toBeNull();
    const saved = loadAdminRecords().find((r) => r.module === "memorized" && r.name === "Eko retainer")!;
    expect(saved.contactOrNote).toMatch(/Invoice to Eko Atlantic Suites Ltd$/);
    expect(saved.details?.journalLines).toBeUndefined();
    expect(saved.details?.partyId).toBe("cust-1");
  });
});
