/**
 * Supplier bills: the rules behind the bill page, kept free of React so they can be tested alone.
 * The sums a bill posts with (VAT, WHT per line, double WHT without a TIN) are in
 * lib/posting-rules.ts and lib/wht-rules.ts; this module holds what the page decides around them.
 */
import { parseAccountCode } from "@/lib/posting-rules";
import { effectiveWhtRate } from "@/lib/wht-rules";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

/** Documents that pay off (or credit) a supplier bill through a line linked to it. */
const BILL_SETTLEMENT_TYPES: ReadonlySet<string> = new Set(["payments", "select-for-payment", "vendor-credit-memos"]);

/**
 * Why a posted bill can't be voided yet, or null when it can: a payment (or supplier credit) that
 * settled it has to be voided first, or the money would sit against a bill that no longer exists.
 */
export function billVoidBlocker(
  billId: string,
  transactions: readonly (Pick<TransactionRecord, "typeId" | "status" | "reference" | "lineItems"> & {
    readonly details?: Readonly<Record<string, string>>;
  })[],
): string | null {
  const settled = transactions.filter(
    (t) =>
      BILL_SETTLEMENT_TYPES.has(t.typeId) &&
      t.status !== "Draft" &&
      t.status !== "Voided" &&
      // A supplier credit names its bill on the record; payments link it on a line.
      ((t.typeId === "vendor-credit-memos" && t.details?.originalBillId === billId) ||
        t.lineItems.some((l) => l.linkedTxId === billId && l.selected !== false)),
  );
  if (settled.length === 0) return null;
  const refs = settled.map((t) => t.reference).join(", ");
  const credited = settled.some((t) => t.typeId === "vendor-credit-memos");
  const what = credited ? "paid or credited" : "paid";
  const them = settled.length === 1 ? (credited ? "that document" : "that payment") : credited ? "those documents" : "those payments";
  return `This bill has been ${what} (in part or full) by ${refs}. Void ${them} first, then void the bill.`;
}

// ---------------------------------------------------------------------------------------
// The supplier's position (what you already owe them)
// ---------------------------------------------------------------------------------------

export interface OpenBillLike {
  readonly dueDate: string;
  readonly outstandingNgn: number;
}

export interface SupplierPosition {
  /** Unpaid bills (and goods received on account) and what is still owed on them. */
  readonly openCount: number;
  readonly owedNgn: number;
  /** Of those, the ones past their due date. */
  readonly overdueCount: number;
  readonly overdueNgn: number;
  /** Days the oldest overdue bill is past due (0 when none is). */
  readonly oldestOverdueDays: number;
}

function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  return Number.isNaN(a) || Number.isNaN(b) ? 0 : Math.round((b - a) / 86_400_000);
}

/** What is owed to a supplier as of a date, from their open documents. */
export function supplierPosition(openDocs: readonly OpenBillLike[], asOf: string): SupplierPosition {
  let owed = 0;
  let overdue = 0;
  let overdueCount = 0;
  let oldest = 0;
  let openCount = 0;
  for (const d of openDocs) {
    if (!(d.outstandingNgn > 0)) continue;
    openCount += 1;
    owed += d.outstandingNgn;
    const late = daysBetween(d.dueDate, asOf);
    if (late > 0) {
      overdueCount += 1;
      overdue += d.outstandingNgn;
      oldest = Math.max(oldest, late);
    }
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  return { openCount, owedNgn: round(owed), overdueCount, overdueNgn: round(overdue), oldestOverdueDays: oldest };
}

// ---------------------------------------------------------------------------------------
// The supplier's usual expense account
// ---------------------------------------------------------------------------------------

/** "6110 — Diesel, Power & Utilities" -> "diesel, power & utilities" (the name part, compared loosely). */
function accountNamePart(text: string): string {
  return text
    .replace(/^\s*\d{3,}\s*[—–-]?\s*/, "")
    .trim()
    .toLowerCase();
}

export interface StaleVendorAccount {
  readonly code: string;
  /** The name saved on the supplier ("Diesel, Power & Utilities"). */
  readonly savedName: string;
  /** What that code is called in the chart now ("Employee Benefits & Salaries"). */
  readonly chartName: string;
}

/**
 * The supplier's saved expense account when its code now names a different account in the chart
 * (the chart was renumbered after the supplier was set up), or null when it still matches, has no
 * name to compare, or isn't in the chart. Using it would post the bill to the wrong account.
 */
export function staleVendorAccount(
  saved: string | undefined,
  chart: readonly { readonly code: string; readonly name: string }[],
): StaleVendorAccount | null {
  const code = parseAccountCode(saved ?? "");
  if (!code || !saved) return null;
  const account = chart.find((a) => a.code === code);
  if (!account) return null;
  const savedName = accountNamePart(saved);
  if (!savedName) return null;
  const chartName = account.name.trim().toLowerCase();
  if (savedName === chartName || chartName.includes(savedName) || savedName.includes(chartName)) return null;
  return { code, savedName: saved.replace(/^\s*\d{3,}\s*[—–-]?\s*/, "").trim(), chartName: account.name };
}

// ---------------------------------------------------------------------------------------
// WHT without a TIN, and what is paid to the supplier
// ---------------------------------------------------------------------------------------

/**
 * Whether a bill should deduct WHT at double the rate: the supplier has no TIN and WHT applies.
 * Nigerian WHT rules charge suppliers without a TIN at twice the rate.
 */
export function shouldDoubleWht(tin: string | undefined, ratePct: number): boolean {
  return !(tin ?? "").trim() && ratePct > 0;
}

/** "WHT (5%)", "WHT (10%: double, no TIN)" or "WHT (mixed rates)" for the totals. */
export function whtTotalsLabel(ratePct: number, doubled: boolean, mixed: boolean): string {
  if (mixed) return doubled ? "WHT (mixed rates, doubled: no TIN):" : "WHT (mixed rates):";
  const rate = effectiveWhtRate(ratePct, doubled);
  return doubled ? `WHT (${rate}%: double, no TIN):` : `WHT (${rate}%):`;
}

/** What the supplier is paid once WHT is held back (the bill total less WHT), to the kobo. */
export function amountPayableToSupplier(totalNgn: number, whtNgn: number): number {
  return Math.round((totalNgn - whtNgn) * 100) / 100;
}

/** The new supplier payment for this bill, filled in with the supplier and the bill ticked. */
export function payBillHref(bill: Pick<TransactionRecord, "id" | "counterparty">): string {
  const params = new URLSearchParams({ party: bill.counterparty, link: bill.id });
  return `/transactions/payments/new?${params.toString()}`;
}
