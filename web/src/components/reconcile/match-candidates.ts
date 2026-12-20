import type { CompanyLedgerEntry, ParsedStatementLine, TransactionCategory } from "./reconcile-data";

const MONTHS: Readonly<Record<string, number>> = {
  JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5,
  JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11,
};

/** Parses bank-style dates such as "17-JUN-24" (falls back to Date.parse). Returns ms or null. */
export function parseStatementDate(value: string): number | null {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{2}|\d{4})$/.exec(value.trim());
  if (m) {
    const month = MONTHS[m[2]!.toUpperCase()];
    if (month === undefined) return null;
    const year = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return Date.UTC(year, month, Number(m[1]));
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

export function isStatementDeposit(line: ParsedStatementLine): boolean {
  return line.credit !== null && Number(line.credit) > 0;
}

export function statementAmount(line: ParsedStatementLine): number {
  return Math.abs(Number(isStatementDeposit(line) ? line.credit : line.debit) || 0);
}

export interface MatchCandidate {
  readonly entry: CompanyLedgerEntry;
  /** "exact" = same amount; "close" = within 10% of the amount. */
  readonly fit: "exact" | "close";
  readonly daysApart: number | null;
}

const DAY_MS = 86_400_000;

/**
 * Book entries that could be the partner of a bank line: same direction, not already used,
 * with the same amount (exact) or within 10% (close). Exact first, then nearest date.
 */
export function findMatchCandidates(
  line: ParsedStatementLine,
  ledgerEntries: readonly CompanyLedgerEntry[],
  usedLedgerIds: ReadonlySet<string>,
): MatchCandidate[] {
  const isDeposit = isStatementDeposit(line);
  const amount = statementAmount(line);
  const lineDate = parseStatementDate(line.postedDate);

  const out: MatchCandidate[] = [];
  for (const entry of ledgerEntries) {
    if (usedLedgerIds.has(entry.id)) continue;
    const raw = isDeposit ? entry.debitNgn : entry.creditNgn;
    if (raw === null) continue;
    const entryAmount = Math.abs(Number(raw));
    const diff = Math.abs(entryAmount - amount);
    const fit = diff < 0.005 ? "exact" : amount > 0 && diff / amount <= 0.1 ? "close" : null;
    if (!fit) continue;
    const entryDate = parseStatementDate(entry.date);
    const daysApart =
      lineDate !== null && entryDate !== null ? Math.round(Math.abs(entryDate - lineDate) / DAY_MS) : null;
    out.push({ entry, fit, daysApart });
  }

  return out.sort((a, b) => {
    if (a.fit !== b.fit) return a.fit === "exact" ? -1 : 1;
    return (a.daysApart ?? Number.MAX_SAFE_INTEGER) - (b.daysApart ?? Number.MAX_SAFE_INTEGER);
  });
}

export type ResolveGroupKey = "charges" | "interest" | "wht" | "money-out" | "money-in" | "opening";

export const RESOLVE_GROUP_LABELS: Readonly<Record<ResolveGroupKey, string>> = {
  charges: "Bank & card charges",
  interest: "Interest earned",
  wht: "Withholding tax",
  "money-out": "Transfers & payments out",
  "money-in": "Money received",
  opening: "Opening balance",
};

const GROUP_ORDER: readonly ResolveGroupKey[] = ["charges", "interest", "wht", "money-out", "money-in", "opening"];

const CATEGORY_GROUP: Readonly<Record<TransactionCategory, ResolveGroupKey>> = {
  BANK_FEE: "charges",
  CARD_FEE: "charges",
  INTEREST: "interest",
  TAX_WHT: "wht",
  TRANSFER_OUT: "money-out",
  POS_PAYMENT: "money-out",
  TRANSFER_IN: "money-in",
};

export function resolveGroupOf(line: ParsedStatementLine): ResolveGroupKey {
  if (/^opening balance$/i.test(line.description.trim())) return "opening";
  return CATEGORY_GROUP[line.category];
}

/** Groups unmatched bank lines by kind, in a fixed order, dropping empty groups. */
export function groupUnmatchedLines(
  lines: readonly ParsedStatementLine[],
): { key: ResolveGroupKey; label: string; lines: ParsedStatementLine[] }[] {
  const buckets = new Map<ResolveGroupKey, ParsedStatementLine[]>();
  for (const line of lines) {
    const key = resolveGroupOf(line);
    const bucket = buckets.get(key) ?? [];
    bucket.push(line);
    buckets.set(key, bucket);
  }
  return GROUP_ORDER.filter((k) => buckets.has(k)).map((key) => ({
    key,
    label: RESOLVE_GROUP_LABELS[key],
    lines: buckets.get(key)!,
  }));
}
