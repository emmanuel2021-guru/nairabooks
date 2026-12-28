/**
 * Plain-English names and starting points for the Transactions Hub, for people who are
 * not accountants. Simple mode leads with these; Pro mode keeps the accounting names.
 * Only what people see changes here: every choice opens an existing transaction type,
 * which posts to the ledger exactly as before.
 */
import type { TransactionTypeId } from "@/components/transactions/transactions-data";

/** Everyday name for each transaction type (the accounting name stays as a subtitle). */
export const PLAIN_TYPE_NAMES: Readonly<Record<TransactionTypeId, string>> = {
  "quotes-sales-orders": "Send a price quote",
  "sales-invoicing": "Send an invoice",
  "invoice-time-expenses": "Bill a customer for time or expenses",
  "receive-money": "Record a payment received",
  "finance-charge": "Charge a customer a late fee",
  "select-for-deposit": "Bank a batch of receipts",
  "credit-memos": "Give a customer a credit or refund",
  "select-for-purchase-orders": "Batch purchase requests",
  "purchase-orders": "Order from a supplier",
  "purchases-receive-inventory": "Record goods received from a supplier",
  bills: "Record a bill to pay later",
  "select-for-payment": "Pay several bills at once",
  payments: "Pay a supplier's bill",
  "write-checks": "Pay for something now",
  "vendor-credit-memos": "Record a supplier refund or credit",
  "account-register": "Money in, money out or a transfer",
  "account-reconciliation": "Match your bank statement",
  "void-checks": "Void a cheque",
  "time-expense": "Log staff time or expenses",
  "select-for-payroll": "Pay staff in a batch",
  "payroll-entry": "Pay a staff member",
  "general-journal": "Manual journal entry",
  "inventory-adjustments": "Correct a stock count",
  assemblies: "Build items from parts",
  "write-letters": "Write to a customer or supplier",
  "action-items": "Set a reminder",
  "system-tasks": "Month- and year-end tasks",
};

/**
 * Types most people never need: batch screens, journals, reconciliation workflows and
 * system housekeeping. Simple mode tucks them away (they stay one click away, and
 * Pro mode shows them all).
 */
export const SPECIALIST_TYPES: ReadonlySet<TransactionTypeId> = new Set<TransactionTypeId>([
  "select-for-deposit",
  "select-for-purchase-orders",
  "account-reconciliation",
  "void-checks",
  "assemblies",
  "general-journal",
  "write-letters",
  "system-tasks",
]);

export interface WhatHappenedChoice {
  readonly typeId: TransactionTypeId;
  /** What happened, in the user's words. */
  readonly title: string;
  /** Examples, so people recognise their situation. */
  readonly hint: string;
  readonly direction: "IN" | "OUT" | "NEUTRAL";
}

/** "What happened?": the everyday events, each opening the right transaction type. */
export const WHAT_HAPPENED_CHOICES: readonly WhatHappenedChoice[] = [
  {
    typeId: "receive-money",
    title: "A customer paid me",
    hint: "School fees, a sale, or an invoice being paid. The money is in your bank or till.",
    direction: "IN",
  },
  {
    typeId: "sales-invoicing",
    title: "I need to bill a customer",
    hint: "Send an invoice they will pay later. Nothing has been paid yet.",
    direction: "IN",
  },
  {
    typeId: "write-checks",
    title: "I paid for something",
    hint: "Rent, fuel, data, supplies, repairs: paid today from your bank or cash.",
    direction: "OUT",
  },
  {
    typeId: "bills",
    title: "I got a bill to pay later",
    hint: "A supplier's invoice you have not paid yet.",
    direction: "OUT",
  },
  {
    typeId: "payments",
    title: "I paid a supplier's bill",
    hint: "Settle a bill you recorded earlier.",
    direction: "OUT",
  },
  {
    typeId: "payroll-entry",
    title: "I paid my staff",
    hint: "Salary with PAYE, pension and NHF worked out for you.",
    direction: "OUT",
  },
  {
    typeId: "credit-memos",
    title: "A customer returned something",
    hint: "Give a credit or refund against what they owe.",
    direction: "IN",
  },
  {
    typeId: "account-register",
    title: "Money moved in or out of my bank",
    hint: "Bank charges, interest, or money the owner put in or took out.",
    direction: "NEUTRAL",
  },
  {
    typeId: "inventory-adjustments",
    title: "My stock count is different",
    hint: "Items damaged, lost or found when you counted.",
    direction: "NEUTRAL",
  },
];

/** Receipts and supplier payments that settle a given document type. */
export function paymentTypeFor(typeId: TransactionTypeId): "receive-money" | "payments" | null {
  if (typeId === "sales-invoicing" || typeId === "invoice-time-expenses" || typeId === "finance-charge") {
    return "receive-money";
  }
  if (typeId === "bills" || typeId === "purchases-receive-inventory") return "payments";
  return null;
}

/** Link that opens a receipt / payment with the party filled in and the document ticked. */
export function recordPaymentHref(typeId: TransactionTypeId, counterparty: string, txId: string): string | null {
  const payType = paymentTypeFor(typeId);
  if (!payType) return null;
  const q = new URLSearchParams({ party: counterparty, link: txId });
  return `/transactions/${payType}/new?${q.toString()}`;
}
