/**
 * Finance charges (late-payment charges on overdue customer invoices): the company's late-fee
 * policy, which invoices can be charged and for how much, and the charge lines that go on the
 * document. Pure rules, no React, so they can be tested on their own.
 *
 * How a charge is worked out
 * - "Percent of the overdue balance": what is still owed × the monthly rate × days ÷ 30. Days
 *   run from the due date (or from the end of the last charge on that invoice) to the charge
 *   date, so an invoice is never charged twice for the same days.
 * - "Flat fee per invoice": the flat fee, once per overdue invoice.
 * - The grace period only decides when an invoice can be charged: once it is more than that many
 *   days overdue, the charge runs from the due date.
 * - A minimum charge (percent basis) lifts a small charge on one invoice up to the minimum.
 * - Finance charges themselves are never charged again (no interest on interest).
 */
import { addDays } from "@/components/admin/party-rules";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { roundNaira } from "@/lib/posting-rules";

export type ChargeBasis = "percent" | "flat";

/** The choices for "How the charge is worked out" (saved as the document's payment method). */
export const CHARGE_BASIS_LABELS: Readonly<Record<ChargeBasis, string>> = {
  percent: "Percent of the overdue balance",
  flat: "Flat fee per invoice",
};
export const CHARGE_BASIS_OPTIONS: readonly string[] = [CHARGE_BASIS_LABELS.percent, CHARGE_BASIS_LABELS.flat];

/** Monthly rate used when the company has not set one (the rate earlier versions assumed). */
export const DEFAULT_MONTHLY_RATE_PCT = 2.5;
/** A monthly rate above this is almost certainly a typing mistake (120% a year). */
export const MAX_MONTHLY_RATE_PCT = 10;
const DAYS_PER_MONTH = 30;

export interface LateFeePolicy {
  readonly basis: ChargeBasis;
  /** Per month, e.g. 2.5 for 2.5% a month. */
  readonly ratePct: number;
  /** Days past the due date before an invoice can be charged. */
  readonly graceDays: number;
  /** Smallest charge on one invoice (percent basis); 0 = none. */
  readonly minimumNgn: number;
  /** Charge per invoice on the flat basis. */
  readonly flatFeeNgn: number;
}

/** The late-fee policy fields kept with the company's Default Information (all optional). */
export interface LateFeeSettings {
  readonly lateFeeBasis?: string;
  readonly lateFeeRatePct?: string;
  readonly lateFeeGraceDays?: string;
  readonly lateFeeMinimumNgn?: string;
  readonly lateFeeFlatNgn?: string;
}

function num(text: string | undefined): number | null {
  if (text === undefined) return null;
  const cleaned = String(text).replace(/[,%₦\s]/g, "");
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/**
 * The basis a document's saved payment method stands for. Older finance charges saved
 * "Overdue Balance Assessment (2.5%)" or "Custom Flat Late Fee"; anything else counts as percent.
 */
export function chargeBasisOf(method: string | undefined): ChargeBasis {
  const m = (method ?? "").toLowerCase();
  return m.includes("flat") ? "flat" : "percent";
}

/** The plain label for a saved payment method (old labels are shown with the new wording). */
export function chargeBasisLabel(method: string | undefined): string {
  return CHARGE_BASIS_LABELS[chargeBasisOf(method)];
}

/** The company's policy, with safe defaults for anything not set or not a number. */
export function lateFeePolicy(settings: LateFeeSettings | undefined): LateFeePolicy {
  const rate = num(settings?.lateFeeRatePct);
  const grace = num(settings?.lateFeeGraceDays);
  const minimum = num(settings?.lateFeeMinimumNgn);
  const flat = num(settings?.lateFeeFlatNgn);
  return {
    basis: chargeBasisOf(settings?.lateFeeBasis),
    ratePct: rate !== null && rate >= 0 && rate <= MAX_MONTHLY_RATE_PCT ? rate : DEFAULT_MONTHLY_RATE_PCT,
    graceDays: grace !== null && grace >= 0 ? Math.floor(grace) : 0,
    minimumNgn: minimum !== null && minimum > 0 ? roundNaira(minimum) : 0,
    flatFeeNgn: flat !== null && flat > 0 ? roundNaira(flat) : 0,
  };
}

/** Problems with the late-fee policy fields, keyed by field (empty when they can be saved). */
export function lateFeeSettingsErrors(s: LateFeeSettings): Partial<Record<keyof LateFeeSettings, string>> {
  const errors: Partial<Record<keyof LateFeeSettings, string>> = {};
  const rate = num(s.lateFeeRatePct);
  if (s.lateFeeRatePct?.trim() && (rate === null || rate < 0 || rate > MAX_MONTHLY_RATE_PCT)) {
    errors.lateFeeRatePct = `Enter a monthly rate from 0 to ${MAX_MONTHLY_RATE_PCT}%, e.g. 2.5.`;
  }
  const grace = num(s.lateFeeGraceDays);
  if (s.lateFeeGraceDays?.trim() && (grace === null || grace < 0 || grace > 365 || !Number.isInteger(grace))) {
    errors.lateFeeGraceDays = "Enter whole days from 0 to 365.";
  }
  const minimum = num(s.lateFeeMinimumNgn);
  if (s.lateFeeMinimumNgn?.trim() && (minimum === null || minimum < 0)) {
    errors.lateFeeMinimumNgn = "Enter an amount of ₦0 or more.";
  }
  const flat = num(s.lateFeeFlatNgn);
  if (s.lateFeeFlatNgn?.trim() && (flat === null || flat < 0)) {
    errors.lateFeeFlatNgn = "Enter an amount of ₦0 or more.";
  }
  if (chargeBasisOf(s.lateFeeBasis) === "flat" && !(flat !== null && flat > 0)) {
    errors.lateFeeFlatNgn = "Enter the flat fee charged on each overdue invoice.";
  }
  return errors;
}

/**
 * The monthly rate on a document: its own rate, else an older document's "2.5%" text, else the
 * company's rate.
 */
export function chargeRateOf(details: Readonly<Record<string, string>> | undefined, policy: LateFeePolicy): number {
  const own = num(details?.chargeRatePct) ?? num(details?.interestRate);
  return own !== null && own >= 0 ? own : policy.ratePct;
}

/** What is wrong with a document's own rate or flat fee, or null. */
export function chargeSettingsIssue(basis: ChargeBasis, details: Readonly<Record<string, string>>): string | null {
  if (basis === "percent") {
    const text = details.chargeRatePct?.trim();
    const rate = num(text);
    if (text && (rate === null || rate < 0 || rate > MAX_MONTHLY_RATE_PCT)) {
      return `The monthly rate must be from 0 to ${MAX_MONTHLY_RATE_PCT}%.`;
    }
  } else {
    const text = details.flatFeeNgn?.trim();
    const fee = num(text);
    if (text && (fee === null || fee < 0)) return "The flat fee must be ₦0 or more.";
  }
  return null;
}

/** Whole days from one ISO date to another (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

/** An unpaid customer document, as the receivables ledger reports it. */
export interface OpenInvoice {
  readonly txId: string;
  readonly reference: string;
  readonly dueDate: string;
  readonly outstandingNgn: number;
  /** Its document type; finance charges are left out (no charge on a charge). */
  readonly typeId?: string;
}

export interface ChargeableInvoice {
  readonly txId: string;
  readonly reference: string;
  readonly dueDate: string;
  readonly outstandingNgn: number;
  readonly daysOverdue: number;
  /** The date this charge starts from: the due date, or the end of the last charge on it. */
  readonly chargeFrom: string;
  /** Days charged on this document (percent basis). */
  readonly daysCharged: number;
  readonly chargeNgn: number;
  /** The date an earlier finance charge on this invoice ran to, if any. */
  readonly previouslyChargedThrough?: string;
}

/** The latest date earlier finance charges ran to, per invoice (drafts and voided ones ignored). */
export function chargedThroughByInvoice(
  charges: readonly Pick<TransactionRecord, "id" | "typeId" | "status" | "lineItems">[],
  excludeChargeId?: string,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of charges) {
    if (c.typeId !== "finance-charge" || c.id === excludeChargeId) continue;
    if (c.status === "Draft" || c.status === "Voided") continue;
    for (const l of c.lineItems) {
      if (!l.chargedOnTxId || !l.chargedThrough || l.selected === false) continue;
      const prev = out.get(l.chargedOnTxId);
      if (!prev || l.chargedThrough > prev) out.set(l.chargedOnTxId, l.chargedThrough);
    }
  }
  return out;
}

/**
 * The customer's overdue invoices that can be charged on `asOf`, oldest due first, with the
 * charge on each under the given basis, rate and policy.
 */
export function chargeableInvoices(input: {
  readonly openInvoices: readonly OpenInvoice[];
  readonly chargedThrough: ReadonlyMap<string, string>;
  readonly asOf: string;
  readonly basis: ChargeBasis;
  readonly ratePct: number;
  readonly policy: Pick<LateFeePolicy, "graceDays" | "minimumNgn">;
  readonly flatFeeNgn: number;
}): ChargeableInvoice[] {
  const out: ChargeableInvoice[] = [];
  for (const inv of input.openInvoices) {
    if (inv.typeId === "finance-charge" || !(inv.outstandingNgn > 0) || !inv.dueDate) continue;
    const daysOverdue = daysBetween(inv.dueDate, input.asOf);
    if (daysOverdue <= input.policy.graceDays || daysOverdue <= 0) continue;
    const previous = input.chargedThrough.get(inv.txId);
    const chargeFrom = previous && previous > inv.dueDate ? previous : inv.dueDate;
    const daysCharged = daysBetween(chargeFrom, input.asOf);
    let chargeNgn: number;
    if (input.basis === "flat") {
      if (previous) continue; // the flat fee is charged once per invoice
      chargeNgn = roundNaira(Math.max(0, input.flatFeeNgn));
    } else {
      if (daysCharged <= 0) continue; // already charged up to this date
      const rate = Math.max(0, input.ratePct);
      chargeNgn = roundNaira((inv.outstandingNgn * rate * daysCharged) / (100 * DAYS_PER_MONTH));
      if (chargeNgn > 0 && input.policy.minimumNgn > chargeNgn) chargeNgn = input.policy.minimumNgn;
    }
    if (!(chargeNgn > 0)) continue;
    out.push({
      txId: inv.txId,
      reference: inv.reference,
      dueDate: inv.dueDate,
      outstandingNgn: roundNaira(inv.outstandingNgn),
      daysOverdue,
      chargeFrom,
      daysCharged: input.basis === "flat" ? daysOverdue : daysCharged,
      chargeNgn,
      ...(previous ? { previouslyChargedThrough: previous } : {}),
    });
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.reference.localeCompare(b.reference));
}

function naira(n: number): string {
  return `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** The charge line for one invoice: no VAT, linked to the invoice, charged up to `asOf`. */
export function chargeLineFor(
  inv: ChargeableInvoice,
  opts: {
    readonly basis: ChargeBasis;
    readonly ratePct: number;
    readonly asOf: string;
    readonly accountCode: string;
    readonly id: string;
  },
): TransactionLineItem {
  const description =
    opts.basis === "flat"
      ? `Late-payment fee on ${inv.reference} (${inv.daysOverdue} days overdue)`
      : `Late-payment charge on ${inv.reference}: ${naira(inv.outstandingNgn)} overdue, ${inv.daysCharged} days at ${opts.ratePct}% a month`;
  return {
    id: opts.id,
    description,
    accountCode: opts.accountCode,
    quantity: 1,
    unitPriceNgn: inv.chargeNgn,
    vatApplicable: false,
    debitNgn: 0,
    creditNgn: 0,
    selected: true,
    chargedOnTxId: inv.txId,
    chargedThrough: opts.asOf,
  };
}

/** Lines that are still the untouched blank line a new document starts with. */
export function isBlankLine(l: TransactionLineItem): boolean {
  return !l.description.trim() && !(l.unitPriceNgn > 0) && !l.itemId && !l.chargedOnTxId;
}

/** The customer's overdue position on a date: how much, on how many invoices, and the oldest. */
export function overdueSummary(
  openInvoices: readonly OpenInvoice[],
  asOf: string,
): { readonly overdueNgn: number; readonly count: number; readonly oldestDays: number } {
  let total = 0;
  let count = 0;
  let oldest = 0;
  for (const inv of openInvoices) {
    if (!(inv.outstandingNgn > 0) || !inv.dueDate) continue;
    const days = daysBetween(inv.dueDate, asOf);
    if (days <= 0) continue;
    total += inv.outstandingNgn;
    count += 1;
    oldest = Math.max(oldest, days);
  }
  return { overdueNgn: roundNaira(total), count, oldestDays: oldest };
}

/** Due date of a charge under payment terms of `days` days (0 = due on receipt). */
export function chargeDueDate(date: string, days: number | null): string {
  return days === null ? date : addDays(date, days);
}
