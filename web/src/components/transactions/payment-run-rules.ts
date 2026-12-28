/**
 * Supplier payment runs (Select for Payment): pure rules, no React and no storage.
 *
 * A run picks unpaid supplier bills (any supplier), pays all or part of each from one bank
 * account, can hold back WHT on bills that didn't deduct it, and moves through
 * draft → awaiting approval → scheduled → paid (posted), or is cancelled / voided.
 * Only a paid run reaches the books (posting-rules.ts `isPostingTransaction`).
 */
import { toKobo } from "@/lib/posting-rules";
import { whtKobo } from "@/lib/wht-rules";
import { splitRemitBank } from "@/components/admin/party-rules";
import type { TransactionLineItem, TransactionStatus } from "@/components/transactions/transactions-data";

// ---------------------------------------------------------------------------------------
// Bills that can be paid
// ---------------------------------------------------------------------------------------

/** An unpaid supplier bill, as the run's picker lists it. */
export interface RunBill {
  readonly txId: string;
  readonly reference: string;
  readonly supplier: string;
  readonly date: string;
  readonly dueDate: string;
  /** What the bill came to (after any WHT it deducted itself). */
  readonly totalNgn: number;
  /** What is still owed on it, before this run. */
  readonly outstandingNgn: number;
  readonly vatNgn: number;
  /** WHT the bill already deducted (then none is held back again on payment). */
  readonly whtNgn: number;
}

export interface RunBillFilter {
  /** Only bills due on or before this date ("" = any). */
  readonly dueBy?: string;
  /** Only this supplier ("" = all). */
  readonly supplier?: string;
  readonly overdueOnly?: boolean;
  /** Today, "YYYY-MM-DD", for "overdue". */
  readonly today: string;
}

export function isOverdue(bill: Pick<RunBill, "dueDate">, today: string): boolean {
  return Boolean(bill.dueDate) && bill.dueDate < today;
}

/** The bills shown in the picker: filtered, oldest due date first, already-picked ones left out. */
export function filterRunBills(
  bills: readonly RunBill[],
  filter: RunBillFilter,
  pickedIds: ReadonlySet<string> = new Set(),
): RunBill[] {
  const supplier = filter.supplier?.trim().toLowerCase() ?? "";
  return bills
    .filter((b) => b.outstandingNgn > 0 && !pickedIds.has(b.txId))
    .filter((b) => !filter.dueBy || (b.dueDate || b.date) <= filter.dueBy)
    .filter((b) => !supplier || b.supplier.trim().toLowerCase() === supplier)
    .filter((b) => !filter.overdueOnly || isOverdue(b, filter.today))
    .sort((a, b) => (a.dueDate || a.date).localeCompare(b.dueDate || b.date) || a.reference.localeCompare(b.reference));
}

/** Suppliers with something unpaid, A–Z, for the supplier filter. */
export function runSuppliers(bills: readonly RunBill[]): string[] {
  const names = new Map<string, string>();
  for (const b of bills) if (b.outstandingNgn > 0) names.set(b.supplier.trim().toLowerCase(), b.supplier.trim());
  return [...names.values()].sort((a, b) => a.localeCompare(b));
}

/** Share of a payment WHT is worked out on: the bill before VAT, and none if the bill deducted WHT. */
export function runWhtBaseRatio(bill: Pick<RunBill, "totalNgn" | "vatNgn" | "whtNgn">): number {
  if (bill.whtNgn > 0) return 0;
  if (!(bill.totalNgn > 0)) return 1;
  const ratio = (bill.totalNgn - Math.max(0, bill.vatNgn)) / bill.totalNgn;
  return Math.round(Math.min(1, Math.max(0, ratio)) * 1e6) / 1e6;
}

/** A run line paying what is still owed on a bill. */
export function runLineFromBill(bill: RunBill, idSeed: string): TransactionLineItem {
  return {
    id: `run-${bill.txId}-${idSeed}`,
    description: `${bill.reference} · ${bill.supplier}`,
    accountCode: "",
    quantity: 1,
    unitPriceNgn: bill.outstandingNgn,
    vatApplicable: false,
    selected: true,
    entryKind: "invoice-link",
    linkedTxId: bill.txId,
    supplier: bill.supplier,
    whtBaseRatio: runWhtBaseRatio(bill),
  };
}

// ---------------------------------------------------------------------------------------
// The money: per line, per supplier, for the run
// ---------------------------------------------------------------------------------------

export type RunWhtRate = 0 | 2 | 5 | 10;
export const RUN_WHT_RATES: readonly RunWhtRate[] = [0, 2, 5, 10];

/** The run's lines without the untouched blank row a new form starts with. */
export function withoutBlankRunLines(lines: readonly TransactionLineItem[]): TransactionLineItem[] {
  return lines.filter((l) => l.linkedTxId || l.description.trim() || l.unitPriceNgn > 0);
}

/** Lines that are paid: ticked, linked to a bill (older runs: any ticked line). */
export function paidRunLines(lines: readonly TransactionLineItem[]): TransactionLineItem[] {
  return lines.filter((l) => l.selected !== false);
}

const lineKobo = (l: TransactionLineItem) => toKobo((l.quantity || 1) * (l.unitPriceNgn || 0));

/** WHT held back on one line (kobo), on the amount before VAT. */
export function lineWhtKobo(line: TransactionLineItem): number {
  const rate = line.whtRatePct ?? 0;
  if (!rate) return 0;
  const ratio = typeof line.whtBaseRatio === "number" && Number.isFinite(line.whtBaseRatio)
    ? Math.min(1, Math.max(0, line.whtBaseRatio))
    : 1;
  return whtKobo([{ baseKobo: lineKobo(line) * ratio, ratePct: rate }], false);
}

export interface RunSupplierGroup {
  readonly supplier: string;
  readonly lines: readonly TransactionLineItem[];
  /** Cleared off what we owe them. */
  readonly grossNgn: number;
  readonly whtNgn: number;
  /** What goes to their bank account. */
  readonly netNgn: number;
}

/** Supplier of a run line (older runs: the run's own name). */
export function lineSupplier(line: TransactionLineItem, fallback = ""): string {
  return line.supplier?.trim() || fallback.trim();
}

/** The run grouped by supplier, in the order suppliers first appear. One bank payment each. */
export function runSupplierGroups(lines: readonly TransactionLineItem[], fallbackSupplier = ""): RunSupplierGroup[] {
  const groups = new Map<string, { supplier: string; lines: TransactionLineItem[] }>();
  for (const line of paidRunLines(lines)) {
    const supplier = lineSupplier(line, fallbackSupplier);
    const key = supplier.toLowerCase();
    const g = groups.get(key) ?? { supplier, lines: [] };
    g.lines.push(line);
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => {
    // WHT per supplier, by rate, as the ledger works it out (posting-rules.ts).
    const gross = g.lines.reduce((s, l) => s + lineKobo(l), 0);
    const wht = supplierWhtKobo(g.lines);
    return { supplier: g.supplier, lines: g.lines, grossNgn: gross / 100, whtNgn: wht / 100, netNgn: (gross - wht) / 100 };
  });
}

/** WHT on one supplier's lines (kobo): each bill's WHT rounded, so the remittance rows add up. */
export function supplierWhtKobo(lines: readonly TransactionLineItem[]): number {
  return lines.reduce((s, l) => s + lineWhtKobo(l), 0);
}

export interface RunTotals {
  readonly bills: number;
  readonly suppliers: number;
  readonly grossNgn: number;
  readonly whtNgn: number;
  /** Leaves the bank. */
  readonly netNgn: number;
}

export function runTotals(lines: readonly TransactionLineItem[], fallbackSupplier = ""): RunTotals {
  const groups = runSupplierGroups(lines, fallbackSupplier);
  const k = (n: number) => toKobo(n);
  const gross = groups.reduce((s, g) => s + k(g.grossNgn), 0);
  const wht = groups.reduce((s, g) => s + k(g.whtNgn), 0);
  return {
    bills: paidRunLines(lines).length,
    suppliers: groups.length,
    grossNgn: gross / 100,
    whtNgn: wht / 100,
    netNgn: (gross - wht) / 100,
  };
}

/** What a run pays one supplier (their balance goes down by this), from the run's lines. */
export function runAmountForSupplier(
  tx: { readonly counterparty: string; readonly lineItems: readonly TransactionLineItem[] },
  supplierName: string,
): number {
  const name = supplierName.trim().toLowerCase();
  const kobo = paidRunLines(tx.lineItems)
    .filter((l) => lineSupplier(l, tx.counterparty).toLowerCase() === name)
    .reduce((s, l) => s + lineKobo(l), 0);
  return kobo / 100;
}

/** Whether any line of the run names its supplier (runs saved before this didn't). */
export function runHasLineSuppliers(lineItems: readonly TransactionLineItem[]): boolean {
  return lineItems.some((l) => Boolean(l.supplier?.trim()));
}

// ---------------------------------------------------------------------------------------
// The bank account it is paid from
// ---------------------------------------------------------------------------------------

export type BankCover =
  | { readonly kind: "unknown" }
  | { readonly kind: "covered"; readonly balanceNgn: number; readonly leftNgn: number }
  | { readonly kind: "short"; readonly balanceNgn: number; readonly shortNgn: number };

/** Does the book balance of the bank cover what leaves it? */
export function bankCover(balanceNgn: number | null, netNgn: number): BankCover {
  if (balanceNgn === null || !Number.isFinite(balanceNgn)) return { kind: "unknown" };
  const left = (toKobo(balanceNgn) - toKobo(netNgn)) / 100;
  return left >= 0
    ? { kind: "covered", balanceNgn, leftNgn: left }
    : { kind: "short", balanceNgn, shortNgn: -left };
}

/** Book balance of an account (debits less credits) from posted movements. */
export function bookBalance(
  movements: readonly { readonly code: string; readonly debit: number; readonly credit: number; readonly date?: string }[],
  code: string,
  upTo?: string,
): number {
  let kobo = 0;
  for (const m of movements) {
    if (m.code !== code) continue;
    if (upTo && m.date && m.date > upTo) continue;
    kobo += toKobo(m.debit) - toKobo(m.credit);
  }
  return kobo / 100;
}

// ---------------------------------------------------------------------------------------
// Where the run is
// ---------------------------------------------------------------------------------------

export type RunStage = "draft" | "awaiting-approval" | "scheduled" | "paid" | "voided";

/** Saved in `details.runStage` while a run waits; a paid run is simply Posted. */
export const UNPAID_RUN_STAGES: ReadonlySet<string> = new Set(["awaiting-approval", "scheduled"]);

export function runStageOf(tx: { readonly status: string; readonly details?: Readonly<Record<string, string>> }): RunStage {
  if (tx.status === "Draft") return "draft";
  if (tx.status === "Voided") return "voided";
  const stage = tx.details?.runStage;
  if (tx.status === "Pending" && (stage === "awaiting-approval" || stage === "scheduled")) return stage;
  return "paid";
}

export const RUN_STAGE_LABELS: Readonly<Record<RunStage, string>> = {
  draft: "Draft",
  "awaiting-approval": "Waiting for approval",
  scheduled: "Approved, scheduled",
  paid: "Paid",
  voided: "Voided",
};

/** What a button asks for. */
export type RunAction = "save-draft" | "schedule" | "pay-now" | "approve" | "mark-paid" | "back-to-draft" | "cancel";

export interface RunButton {
  readonly action: RunAction;
  readonly label: string;
  readonly primary?: boolean;
  readonly danger?: boolean;
}

/** The buttons a run offers at each stage (a paid run is voided with the usual Void button). */
export function runButtons(mode: "create" | "edit", stage: RunStage): RunButton[] {
  if (mode === "create" || stage === "draft") {
    return [
      { action: "save-draft", label: mode === "create" ? "Save as draft" : "Save draft" },
      { action: "schedule", label: "Schedule for payment date" },
      { action: "pay-now", label: "Pay now", primary: true },
    ];
  }
  if (stage === "awaiting-approval") {
    return [
      { action: "cancel", label: "Cancel run", danger: true },
      { action: "back-to-draft", label: "Back to draft" },
      { action: "approve", label: "Approve", primary: true },
    ];
  }
  if (stage === "scheduled") {
    return [
      { action: "cancel", label: "Cancel run", danger: true },
      { action: "back-to-draft", label: "Back to draft" },
      { action: "mark-paid", label: "Mark as paid", primary: true },
    ];
  }
  return [];
}

/** Lines can be changed only on a new run or a draft. */
export function runLinesLocked(mode: "create" | "edit", stage: RunStage): boolean {
  return mode === "edit" && stage !== "draft";
}

/** The status and stage an action saves (before any approval check). */
export function runSaveTarget(action: RunAction): { readonly status: TransactionStatus; readonly stage: RunStage } {
  switch (action) {
    case "save-draft":
    case "back-to-draft":
      return { status: "Draft", stage: "draft" };
    case "schedule":
    case "approve":
      return { status: "Pending", stage: "scheduled" };
    case "pay-now":
    case "mark-paid":
      return { status: "Posted", stage: "paid" };
    case "cancel":
      return { status: "Voided", stage: "voided" };
  }
}

/** Actions that need the run approved (within the member's limit) first. */
export function runActionNeedsApproval(action: RunAction, stage: RunStage): boolean {
  if (action === "schedule" || action === "approve") return true;
  // Paying a run that was approved when it was scheduled needs no second approval.
  return action === "pay-now" || (action === "mark-paid" && stage !== "scheduled");
}

/** Run details for a stage: the stage, approval stamp kept only while it still applies. */
export function runDetailsFor(
  details: Readonly<Record<string, string>>,
  stage: RunStage,
  approval?: { readonly approvedBy: string; readonly approvedById: string; readonly approvedAt: string },
): Record<string, string> {
  const out: Record<string, string> = { ...details };
  if (stage === "paid" || stage === "voided") delete out.runStage;
  else out.runStage = stage;
  if (stage === "draft" || stage === "awaiting-approval") {
    delete out.approvedBy;
    delete out.approvedById;
    delete out.approvedAt;
  }
  if (approval) {
    out.approvedBy = approval.approvedBy;
    out.approvedById = approval.approvedById;
    out.approvedAt = approval.approvedAt;
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// Save checks
// ---------------------------------------------------------------------------------------

export interface RunSaveInput {
  readonly action: RunAction;
  readonly date: string;
  readonly today: string;
  readonly payFromCode: string;
  readonly lines: readonly TransactionLineItem[];
  /** What is still owed on each bill, without this run (record id → naira). */
  readonly outstanding: ReadonlyMap<string, number>;
  /** Bill references by record id, for messages. */
  readonly references?: ReadonlyMap<string, string>;
}

/** Every problem stopping the action, in plain words (empty when it can go ahead). */
export function runSaveIssues(input: RunSaveInput): string[] {
  const { action } = input;
  if (action === "cancel" || action === "back-to-draft") return [];
  const issues: string[] = [];
  if (!input.date) issues.push("Enter the payment date.");
  const lines = paidRunLines(input.lines);
  if (action === "save-draft") return issues;
  if (!input.payFromCode) issues.push("Pick the bank account the money is paid from.");
  if (lines.length === 0) issues.push("Tick at least one unpaid bill to pay.");
  if (action === "schedule" && input.date && input.date < input.today) {
    issues.push("A scheduled run needs a payment date of today or later. To record a payment already made, use Pay now.");
  }
  lines.forEach((l, i) => {
    const name = l.linkedTxId ? (input.references?.get(l.linkedTxId) ?? l.description) : `Line ${i + 1}`;
    if (!l.linkedTxId) {
      issues.push(`${l.description.trim() || `Line ${i + 1}`} isn't linked to a bill. Remove it and pick the bill from the list.`);
      return;
    }
    if (!(l.unitPriceNgn > 0)) issues.push(`Enter the amount to pay on ${name}.`);
    const owed = input.outstanding.get(l.linkedTxId);
    if (owed === undefined || owed <= 0) {
      issues.push(`${name} is already paid. Remove it from the run.`);
    } else if (toKobo(l.unitPriceNgn) > toKobo(owed)) {
      issues.push(`${name}: ₦${fmt(l.unitPriceNgn)} is more than the ₦${fmt(owed)} still owed.`);
    }
  });
  const ids = lines.map((l) => l.linkedTxId).filter(Boolean);
  if (new Set(ids).size !== ids.length) issues.push("A bill is in the run twice. Remove the extra line.");
  return issues;
}

const fmt = (n: number) => n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function runIssuesMessage(issues: readonly string[]): string | null {
  if (issues.length === 0) return null;
  return issues.length === 1 ? issues[0]! : `Fix these first: ${issues.join(" ")}`;
}

// ---------------------------------------------------------------------------------------
// Supplier bank details, the bank upload file and remittance advice
// ---------------------------------------------------------------------------------------

export interface SupplierBank {
  readonly bankName: string;
  readonly accountNumber: string;
  readonly accountName: string;
}

/** A supplier's bank from their Admin record (older records keep "Bank · 0123456789" in one box). */
export function supplierBankFromDetails(name: string, details: Readonly<Record<string, string>> | undefined): SupplierBank | null {
  const d = details ?? {};
  const legacy = splitRemitBank(d.remitBank);
  const bankName = (d.remitBankName ?? "").trim() || legacy.bank;
  const accountNumber = ((d.remitAccountNumber ?? "").replace(/\s/g, "") || legacy.account).trim();
  if (!bankName || !/^\d{10}$/.test(accountNumber)) return null;
  return { bankName, accountNumber, accountName: (d.remitAccountName ?? "").trim() || name };
}

export const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * The transfers as a CSV for a bank's bulk-payment upload: one row per supplier, the net
 * amount, and a narration naming the bills. Suppliers without bank details are listed in
 * `missing` and left out of the file.
 */
export function bankUploadCsv(
  run: { readonly reference: string; readonly date: string; readonly counterparty: string; readonly lineItems: readonly TransactionLineItem[] },
  banks: ReadonlyMap<string, SupplierBank>,
): { readonly csv: string; readonly rows: number; readonly missing: readonly string[] } {
  const header = ["Beneficiary name", "Bank", "Account number", "Amount (NGN)", "Narration", "Payment date"];
  const rows: string[][] = [];
  const missing: string[] = [];
  for (const g of runSupplierGroups(run.lineItems, run.counterparty)) {
    const bank = banks.get(g.supplier.toLowerCase());
    if (!bank) {
      missing.push(g.supplier);
      continue;
    }
    const bills = g.lines.map((l) => l.description.split(" · ")[0]!.trim()).filter(Boolean).join(" ");
    const narration = `${run.reference} ${bills}`.slice(0, 100);
    rows.push([bank.accountName, bank.bankName, bank.accountNumber, (toKobo(g.netNgn) / 100).toFixed(2), narration, run.date]);
  }
  const csv = [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
  return { csv, rows: rows.length, missing };
}

/** One remittance advice row: the bill, what was cleared, WHT held back, what was sent. */
export interface RemittanceRow {
  readonly bill: string;
  readonly grossNgn: number;
  readonly whtNgn: number;
  readonly netNgn: number;
}

export function remittanceRows(group: RunSupplierGroup): RemittanceRow[] {
  return group.lines.map((l) => {
    const gross = lineKobo(l);
    const wht = lineWhtKobo(l);
    return { bill: l.description.split(" · ")[0]!.trim() || l.description, grossNgn: gross / 100, whtNgn: wht / 100, netNgn: (gross - wht) / 100 };
  });
}
