import { parseStatementDate } from "./match-candidates";
import type { CompanyLedgerEntry, ParsedStatementLine } from "./reconcile-data";

const NGN = new Intl.NumberFormat("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MINUS = "−";

/**
 * Naira with thousands separators and one correctly placed sign: "₦1,389.27", "−₦51.00".
 * `signed` adds "+" to positive amounts (money in). Null / non-numeric values render as ₦0.00.
 */
export function formatNaira(value: number | string | null | undefined, opts: { signed?: boolean } = {}): string {
  const n = Number(value ?? 0);
  const safe = Number.isFinite(n) ? n : 0;
  const rounded = Math.round(safe * 100) / 100;
  const body = `₦${NGN.format(Math.abs(rounded))}`;
  if (rounded < 0) return `${MINUS}${body}`;
  if (rounded > 0 && opts.signed) return `+${body}`;
  return body;
}

/** Money in minus money out for a bank line (a negative debit, e.g. a reversal, counts as money in). */
export function statementSignedAmount(line: ParsedStatementLine): number {
  return Number(line.credit ?? 0) - Number(line.debit ?? 0);
}

/** Cash effect of a book entry: debit to cash is money in, credit is money out. */
export function ledgerSignedAmount(entry: CompanyLedgerEntry): number {
  return Number(entry.debitNgn ?? 0) - Number(entry.creditNgn ?? 0);
}

const DATE_FMT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** "12-OCT-23" → "12 Oct 2023". Unparseable input is returned unchanged. */
export function formatStatementDate(value: string): string {
  const ms = parseStatementDate(value);
  return ms === null ? value : DATE_FMT.format(new Date(ms));
}
