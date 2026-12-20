import { describe, expect, it } from "vitest";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import {
  customerAccountSummary,
  customerWhtRatePct,
  hourlyRateFor,
  lineKindOf,
  ticketBillingUpdates,
  ticketMatchesParty,
  ticketToLines,
  unbilledTickets,
} from "@/components/transactions/time-billing";

const party = (module: AdminRecord["module"], details: Record<string, string>, name = "Eko Suites"): AdminRecord =>
  ({ id: `${module}-1`, module, name, code: "X", category: "", primaryMetricLabel: "", primaryMetricValue: "", contactOrNote: "", isActive: true, details }) as AdminRecord;

function ticket(id: string, extra: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id,
    typeId: "time-expense",
    reference: `TKT-${id}`,
    counterparty: "Chidi Okafor (Field Engineer)",
    date: "2026-10-17",
    status: "Open",
    amountNgn: 115000,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "Staff Reimbursement Claim",
    bankOrGlAccount: "",
    memo: "Eko Suites site visit",
    lineItems: [{ id: "l1", description: "Flight", accountCode: "6180", quantity: 1, unitPriceNgn: 115000, vatApplicable: false }],
    details: { billableToClient: "Yes — Billable to Client", hours: "6", jobRef: "Eko Suites fit-out" },
    ...extra,
  } as TransactionRecord;
}

const opts = {
  markupPct: 10,
  fallbackRate: 20000,
  employees: [party("employees", { billRate: "30000" }, "Chidi Okafor")],
  timeAccount: "4020 Consulting",
  expenseAccount: "4025 Reimbursed",
  vatApplicable: true,
  newId: (() => {
    let n = 0;
    return () => `n${++n}`;
  })(),
};

describe("time & expense billing rules", () => {
  it("starts time on the job's rate, else the customer's", () => {
    expect(hourlyRateFor(party("customers", { hourlyRate: "₦45,000" }), party("jobs", { billingRate: "60000" }))).toBe(60000);
    expect(hourlyRateFor(party("customers", { hourlyRate: "₦45,000" }))).toBe(45000);
    expect(hourlyRateFor(party("customers", {}))).toBeNull();
  });

  it("reads the WHT a customer deducts", () => {
    expect(customerWhtRatePct(party("customers", { whtDeducted: "Pays in full — no WHT (individuals, small businesses)" }))).toBe(0);
    expect(customerWhtRatePct(party("customers", { whtDeducted: "Deducts 10% — professional fees, rent, royalties" }))).toBe(10);
    expect(customerWhtRatePct(party("customers", { whtDeducted: "Not set — use the invoice default" }))).toBeNull();
    expect(customerWhtRatePct(undefined)).toBeNull();
  });

  it("reads old lines as items (stock) or time", () => {
    expect(lineKindOf({ itemId: "inv-1" })).toBe("item");
    expect(lineKindOf({})).toBe("time");
    expect(lineKindOf({ lineKind: "expense" })).toBe("expense");
  });

  it("turns a ticket into a time line at the staff rate and a marked-up expense line", () => {
    const lines = ticketToLines(ticket("a"), opts);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ lineKind: "time", quantity: 6, unitPriceNgn: 30000, accountCode: "4020 Consulting", sourceTicketId: "a" });
    expect(lines[1]).toMatchObject({ lineKind: "expense", quantity: 1, unitPriceNgn: 126500, accountCode: "4025 Reimbursed" });
    // The ticket's own rate wins over the staff member's.
    expect(ticketToLines(ticket("b", { details: { hours: "2", rate: "50000" } }), opts)[0]!.unitPriceNgn).toBe(50000);
  });

  it("offers billable, posted tickets that aren't on another invoice", () => {
    const all = [
      ticket("open"),
      ticket("draft", { status: "Draft" }),
      ticket("internal", { details: { billableToClient: "No — Internal Overhead" } }),
      ticket("billed", { details: { billedOnInvoiceId: "inv-9" } }),
      ticket("mine", { details: { billedOnInvoiceId: "inv-1" } }),
    ];
    expect(unbilledTickets(all, "inv-1").map((t) => t.id)).toEqual(["open", "mine"]);
    expect(unbilledTickets(all).map((t) => t.id)).toEqual(["open"]);
  });

  it("matches tickets to the customer or job", () => {
    expect(ticketMatchesParty(ticket("a"), { customerName: "Eko Suites" })).toBe(true);
    expect(ticketMatchesParty(ticket("a"), { customerName: "Zaria Agro" })).toBe(false);
    expect(ticketMatchesParty(ticket("a", { details: { jobId: "job-1" } }), { jobId: "job-1" })).toBe(true);
  });

  it("marks tickets billed on save and releases them when taken off, voided or deleted", () => {
    const all = [ticket("a"), ticket("b", { details: { billedOnInvoiceId: "inv-1", billedOnInvoiceRef: "ITE-1" } })];
    const invoice = { id: "inv-1", reference: "ITE-1", status: "Posted" as const, lineItems: [{ ...ticketToLines(ticket("a"), opts)[0]! }] };
    const updates = ticketBillingUpdates(all, invoice);
    expect(updates.find((t) => t.id === "a")?.details?.billedOnInvoiceId).toBe("inv-1");
    expect(updates.find((t) => t.id === "b")?.details?.billedOnInvoiceId).toBeUndefined();
    const marked = all.map((t) => updates.find((u) => u.id === t.id) ?? t);
    expect(ticketBillingUpdates(marked, { ...invoice, status: "Voided" }).map((t) => t.details?.billedOnInvoiceId)).toEqual([undefined]);
    expect(ticketBillingUpdates(marked, invoice, true)).toHaveLength(1);
  });

  it("summarises what the customer owes, what is overdue and the credit left", () => {
    const s = customerAccountSummary(
      300000,
      [
        { dueDate: "2026-11-01", outstandingNgn: 200000 },
        { dueDate: "2027-01-30", outstandingNgn: 100000 },
      ],
      "₦1,000,000",
      "2026-12-15",
    );
    expect(s).toEqual({ balance: 300000, overdue: 200000, overdueCount: 1, creditLimit: 1000000, available: 700000 });
    expect(customerAccountSummary(0, [], "", "2026-12-15").creditLimit).toBeNull();
  });
});
