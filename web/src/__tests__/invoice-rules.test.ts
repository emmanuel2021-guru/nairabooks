import { describe, expect, it } from "vitest";
import {
  WHT_RATE_OPTIONS,
  addMonths,
  displayDate,
  documentActions,
  invoiceCopy,
  invoiceSetupGaps,
  invoiceVoidBlocker,
  lineKindAccounts,
  lineKindChange,
  lineStartsWithVat,
  nextRepeatDate,
  repeatedInvoiceOf,
  saveOutcomeMessage,
} from "@/components/transactions/invoice-rules";
import { receiptActions } from "@/components/transactions/receipt-rules";
import { groupTicketsByStaff, ticketSelectionTotals, ticketToLines } from "@/components/transactions/time-billing";
import { partyPickerNote } from "@/components/transactions/party-links";
import { invoiceWorkRows } from "@/components/transactions/print/documents";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";

const CHART = [
  { code: "4010", name: "Retail & Online Sales Revenue", category: "REVENUE" },
  { code: "4020", name: "Consulting Revenue", category: "REVENUE" },
];

function line(partial: Partial<TransactionLineItem> = {}): TransactionLineItem {
  return {
    id: "l1",
    description: "Advisory",
    accountCode: "4020 Consulting Revenue",
    quantity: 2,
    unitPriceNgn: 10000,
    vatApplicable: true,
    lineKind: "time",
    ...partial,
  };
}

function tx(partial: Partial<TransactionRecord>): TransactionRecord {
  return {
    id: "inv-1",
    typeId: "invoice-time-expenses",
    reference: "ITE-2026-001",
    counterparty: "Eko Atlantic Suites Ltd",
    date: "2026-01-31",
    dueDate: "2026-03-02",
    status: "Posted",
    amountNgn: 0,
    vatAmountNgn: 1500,
    whtRatePct: 5,
    whtAmountNgn: 0,
    paymentMethod: "",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [line()],
    details: {},
    ...partial,
  };
}

describe("line accounts by kind (A1)", () => {
  it("time lines go to the document's usual income account, not the first one in the chart", () => {
    const a = lineKindAccounts({ chart: CHART, usualAccount: "4020 Consulting Revenue" });
    expect(a.time).toBe("4020 Consulting Revenue");
    // No recharge account in the chart: re-billed costs stay with the time income.
    expect(a.expense).toBe("4020 Consulting Revenue");
  });

  it("the customer's own income account wins, and a recharge account takes expenses", () => {
    const chart = [...CHART, { code: "4025", name: "Reimbursed Expenses", category: "REVENUE" }];
    const a = lineKindAccounts({ chart, usualAccount: "4020 Consulting Revenue", customerIncomeAccount: "4010 Retail & Online Sales Revenue" });
    expect(a.time).toBe("4010 Retail & Online Sales Revenue");
    expect(a.expense).toBe("4025 Reimbursed Expenses");
  });

  it("with no chart loaded yet, expenses use the blueprint's recharge account", () => {
    expect(lineKindAccounts({ chart: [], usualAccount: "4020 Consulting Revenue", fallbackExpenseAccount: "4025 Reimbursed Expenses" }).expense).toBe(
      "4025 Reimbursed Expenses",
    );
  });

  it("changing kind moves the account, keeps a typed price and resets VAT for the kind", () => {
    const accounts = { time: "4020 Consulting Revenue", expense: "4025 Reimbursed Expenses" };
    const asExpense = lineKindChange(line({ itemId: "stk-1" }), "expense", { accounts, hourlyRate: 40000, vatEnabled: true });
    expect(asExpense).toMatchObject({ lineKind: "expense", accountCode: "4025 Reimbursed Expenses", unitPriceNgn: 10000, vatApplicable: false });
    expect(asExpense.itemId).toBeUndefined();
    const backToTime = lineKindChange(asExpense, "time", { accounts, hourlyRate: 40000, vatEnabled: true });
    expect(backToTime).toMatchObject({ accountCode: "4020 Consulting Revenue", vatApplicable: true, unitPriceNgn: 10000 });
    // An empty time line takes the hourly rate.
    expect(lineKindChange(line({ unitPriceNgn: 0, lineKind: "expense" }), "time", { accounts, hourlyRate: 40000, vatEnabled: false })).toMatchObject({
      unitPriceNgn: 40000,
      vatApplicable: false,
    });
  });
});

describe("VAT on re-billed costs (B3)", () => {
  it("costs at cost are a pass-through; with a markup, or for time and items, VAT follows the switch", () => {
    expect(lineStartsWithVat("expense", true)).toBe(false);
    expect(lineStartsWithVat("expense", true, 10)).toBe(true);
    expect(lineStartsWithVat("time", true)).toBe(true);
    expect(lineStartsWithVat("item", true)).toBe(true);
    expect(lineStartsWithVat("time", false)).toBe(false);
  });

  it("a ticket's costs come across without VAT at cost, with VAT when marked up", () => {
    const ticket = tx({
      id: "tkt-1",
      typeId: "time-expense",
      reference: "TKT-1",
      counterparty: "Chidi Okafor (Field Engineer)",
      lineItems: [line({ description: "Taxi", quantity: 1, unitPriceNgn: 5000 })],
      details: { hours: "2", rate: "₦30,000" },
    });
    let n = 0;
    const opts = { fallbackRate: null, employees: [], timeAccount: "4020", expenseAccount: "4025", vatApplicable: true, newId: () => `x${++n}` };
    const atCost = ticketToLines(ticket, { ...opts, markupPct: 0 });
    expect(atCost.map((l) => [l.lineKind, l.vatApplicable])).toEqual([
      ["time", true],
      ["expense", false],
    ]);
    expect(ticketToLines(ticket, { ...opts, markupPct: 10 })[1]).toMatchObject({ vatApplicable: true, unitPriceNgn: 5500 });
  });
});

describe("WHT wording (A6)", () => {
  it("one list, rates 0/2/5/10, worded like the customer's WHT setting", () => {
    expect(WHT_RATE_OPTIONS.map((o) => o.value)).toEqual([0, 2, 5, 10]);
    expect(WHT_RATE_OPTIONS.find((o) => o.value === 10)?.label).toMatch(/professional fees, rent, royalties/);
    expect(WHT_RATE_OPTIONS.find((o) => o.value === 5)?.label).toMatch(/services & contracts/);
  });
});

describe("document buttons, locking and voiding (A2, A3, B5, C1)", () => {
  it("a draft can be saved again, posted or removed; a new one saved or posted", () => {
    expect(documentActions("create", "Posted")).toMatchObject({ canSaveDraft: true, canPost: true, canRemove: false, canVoid: false });
    expect(documentActions("edit", "Draft", { lockPosted: true })).toMatchObject({ canSaveDraft: true, canPost: true, canRemove: true, locked: false });
  });

  it("a posted invoice is locked: no saving changes, only Void", () => {
    expect(documentActions("edit", "Posted", { lockPosted: true })).toEqual({
      canSaveDraft: false,
      canPost: false,
      canSaveChanges: false,
      canVoid: true,
      canRemove: false,
      locked: true,
    });
    // Receipts keep saving changes to a posted receipt.
    expect(receiptActions("edit", "Posted")).toEqual({ canSaveDraft: false, canPost: false, canSaveChanges: true, canVoid: true, canRemove: false });
    expect(documentActions("edit", "Voided", { lockPosted: true })).toMatchObject({ canVoid: false, canSaveChanges: false, locked: true });
  });

  it("an invoice a receipt has paid can't be voided until the receipt is", () => {
    const receipt = tx({ id: "rec-1", typeId: "receive-money", reference: "REC-2026-004", lineItems: [line({ linkedTxId: "inv-1" })] });
    expect(invoiceVoidBlocker("inv-1", [receipt])).toMatch(/REC-2026-004.*Void that receipt first/);
    expect(invoiceVoidBlocker("inv-1", [{ ...receipt, status: "Voided" }])).toBeNull();
    expect(invoiceVoidBlocker("inv-1", [{ ...receipt, status: "Draft" }])).toBeNull();
    expect(invoiceVoidBlocker("inv-2", [receipt])).toBeNull();
  });
});

describe("message after saving (A5)", () => {
  const base = { reference: "ITE-2026-001", counterparty: "Eko", amountText: "₦10.00" };
  it("says posted, draft, voided or changed", () => {
    expect(saveOutcomeMessage({ ...base, mode: "create", previousStatus: "Posted", status: "Posted" })).toBe("Posted ITE-2026-001 for Eko (₦10.00).");
    expect(saveOutcomeMessage({ ...base, mode: "edit", previousStatus: "Draft", status: "Posted" })).toMatch(/^Posted ITE-2026-001/);
    expect(saveOutcomeMessage({ ...base, mode: "edit", previousStatus: "Draft", status: "Draft" })).toMatch(/as a draft/);
    expect(saveOutcomeMessage({ ...base, mode: "edit", previousStatus: "Posted", status: "Voided" })).toMatch(/^Voided ITE-2026-001\. Its ledger entry was reversed/);
    expect(saveOutcomeMessage({ ...base, mode: "edit", previousStatus: "Posted", status: "Posted" })).toBe("Saved changes to ITE-2026-001 for Eko.");
    // A quote never reaches the books: created, not posted.
    expect(saveOutcomeMessage({ ...base, mode: "create", previousStatus: "Open", status: "Open", posts: false })).toBe("Created ITE-2026-001 for Eko (₦10.00).");
  });
});

describe("repeating invoices (B6)", () => {
  it("moves a month or a quarter on, keeping month ends valid", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
    expect(nextRepeatDate("2026-12-21", "Monthly")).toBe("2027-01-21");
    expect(nextRepeatDate("2026-12-21", "Quarterly")).toBe("2027-03-21");
    expect(nextRepeatDate("2026-12-21", "Doesn't repeat")).toBeNull();
    expect(nextRepeatDate("2026-12-21", undefined)).toBeNull();
  });

  it("the next invoice is dated on, its period and due date move, ticket lines are left out", () => {
    const source = tx({
      lineItems: [line(), line({ id: "l2", sourceTicketId: "tkt-9", lineKind: "expense" })],
      details: { repeatEvery: "Monthly", paymentTerms: "Net 30 Days", periodFrom: "2026-01-01", periodTo: "2026-01-31", sourceQuoteId: "q1", projectJobCode: "LPO-1" },
    });
    const next = invoiceCopy(source, { repeat: true, today: "2026-02-10", newLineId: (i) => `n${i}` });
    expect(next.date).toBe("2026-02-28");
    expect(next.dueDate).toBe("2026-03-30");
    expect(next.details).toMatchObject({ periodFrom: "2026-02-01", periodTo: "2026-02-28", repeatEvery: "Monthly", repeatedFromId: "inv-1", projectJobCode: "LPO-1" });
    expect(next.details.sourceQuoteId).toBeUndefined();
    expect(next.lineItems).toHaveLength(1);
    expect(next.lineItems[0]).toMatchObject({ id: "n0", accountCode: "4020 Consulting Revenue", unitPriceNgn: 10000 });
    expect(next.vatEnabled).toBe(true);
    expect(next.whtRatePct).toBe(5);
  });

  it("a plain copy is dated today and doesn't join the series", () => {
    const copy = invoiceCopy(tx({ details: { repeatEvery: "Monthly", paymentTerms: "Due on Receipt (COD)" } }), {
      repeat: false,
      today: "2026-12-22",
      newLineId: () => "c",
    });
    expect(copy.date).toBe("2026-12-22");
    expect(copy.dueDate).toBe("2026-12-22");
    expect(copy.details.repeatEvery).toBeUndefined();
    expect(copy.details.repeatedFromId).toBeUndefined();
  });

  it("finds the next invoice already raised, ignoring voided ones", () => {
    const next = tx({ id: "inv-2", reference: "ITE-2026-002", details: { repeatedFromId: "inv-1" } });
    expect(repeatedInvoiceOf("inv-1", [next])?.reference).toBe("ITE-2026-002");
    expect(repeatedInvoiceOf("inv-1", [{ ...next, status: "Voided" }])).toBeUndefined();
  });
});

describe("what the printed invoice needs (B1, B2)", () => {
  it("lists a missing TIN and bank account", () => {
    const bank = { bankName: "", accountName: "", accountNumber: "" };
    expect(invoiceSetupGaps({ tinNumber: "", bank })).toEqual(["your company's TIN", "the bank account customers pay into"]);
    expect(invoiceSetupGaps({ tinNumber: "12345678-0001", bank: { ...bank, bankName: "GTBank", accountNumber: "0123456789" } })).toEqual([]);
  });

  it("prints the work period, the customer's PO and the job, leaving out blanks", () => {
    expect(invoiceWorkRows({ details: { periodFrom: "2026-12-01", periodTo: "2026-12-31", projectJobCode: "LPO-9914" } }, "JOB-088 — Fitout")).toEqual([
      { label: "Work period", value: "1 December 2026 – 31 December 2026" },
      { label: "Your PO / ref", value: "LPO-9914" },
      { label: "Job", value: "JOB-088 — Fitout" },
    ]);
    expect(invoiceWorkRows({ details: {} })).toEqual([]);
  });

  it("shows dates the way the form does", () => {
    expect(displayDate("2027-01-20")).toBe("20/01/2027");
    expect(displayDate("")).toBe("—");
  });
});

describe("billable tickets by staff member (B4)", () => {
  const t = (id: string, who: string, date: string, hours: string, amountNgn = 0) =>
    tx({ id, typeId: "time-expense", reference: id.toUpperCase(), counterparty: who, date, amountNgn, details: { hours } });

  it("groups by person A–Z, oldest first, with hours and costs", () => {
    const groups = groupTicketsByStaff([
      t("t3", "Zainab Bello (Analyst)", "2026-12-02", "4"),
      t("t2", "Chidi Okafor — Engineer", "2026-12-05", "2.5", 3000),
      t("t1", "Chidi Okafor (Field Engineer)", "2026-12-01", "3"),
    ]);
    expect(groups.map((g) => g.who)).toEqual(["Chidi Okafor", "Zainab Bello"]);
    expect(groups[0]!.tickets.map((x) => x.id)).toEqual(["t1", "t2"]);
    expect(groups[0]).toMatchObject({ hours: 5.5, expensesNgn: 3000 });
  });

  it("totals what is ticked", () => {
    const list = [t("t1", "A", "2026-12-01", "3", 1000), t("t2", "A", "2026-12-02", "1.25")];
    expect(ticketSelectionTotals(list, new Set(["t1", "t2"]))).toEqual({ count: 2, hours: 4.25, expensesNgn: 1000 });
    expect(ticketSelectionTotals(list, new Set())).toEqual({ count: 0, hours: 0, expensesNgn: 0 });
  });
});

describe("customer list text (C3)", () => {
  it("shows the email and the terms that will be applied, not the free-text note", () => {
    expect(
      partyPickerNote({ category: "Corporate", contactOrNote: "finance@abujacivic.ng · Retainer Advance", details: { email: "finance@abujacivic.ng", paymentTerms: "Advance Retainer" } }),
    ).toBe("finance@abujacivic.ng · Terms: Advance Retainer");
    expect(partyPickerNote({ category: "Corporate", contactOrNote: "", details: { phone1: "+234 803" } })).toBe("+234 803");
    expect(partyPickerNote({ category: "Corporate", contactOrNote: "Walk-in", details: {} })).toBe("Walk-in");
    expect(partyPickerNote({ category: "Corporate", contactOrNote: "", details: {} })).toBe("Corporate");
  });
});
