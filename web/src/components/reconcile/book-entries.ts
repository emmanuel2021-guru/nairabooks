/**
 * The books' side of a bank reconciliation: what each posted transaction put into or took out
 * of one bank account, one entry per transaction (a bank deposit of several receipts is one
 * entry, as it is one line on the bank statement). Pure: the reconcile screen reads the
 * saved transactions and the ledger movements, this turns them into entries to match.
 */
import type { CompanyLedgerEntry } from "./reconcile-data";

export interface BookMovement {
  readonly txId: string;
  readonly code: string;
  readonly date: string;
  readonly debit: number;
  readonly credit: number;
}

export interface BookTransaction {
  readonly id: string;
  readonly reference: string;
  readonly counterparty: string;
  readonly memo?: string;
}

/** Ids of entries made here from the books, so they can be refreshed without touching others. */
export const BOOK_ENTRY_PREFIX = "BOOK-";

const kobo = (n: number) => Math.round(n * 100);
const money = (k: number) => (k / 100).toFixed(2);

export function bookEntriesForAccount(
  accountCode: string,
  movements: readonly BookMovement[],
  transactions: readonly BookTransaction[],
  /** Names a transaction is shown under ("Bank Deposit"), by record id. */
  label: (txId: string) => string = () => "",
): CompanyLedgerEntry[] {
  const byTx = new Map<string, { date: string; net: number }>();
  for (const m of movements) {
    if (m.code !== accountCode) continue;
    const prev = byTx.get(m.txId);
    byTx.set(m.txId, { date: prev?.date ?? m.date, net: (prev?.net ?? 0) + kobo(m.debit) - kobo(m.credit) });
  }
  const txById = new Map(transactions.map((t) => [t.id, t]));
  const out: CompanyLedgerEntry[] = [];
  for (const [txId, { date, net }] of byTx) {
    if (net === 0) continue;
    const tx = txById.get(txId);
    const kind = label(txId);
    out.push({
      id: `${BOOK_ENTRY_PREFIX}${txId}`,
      date,
      voucherRef: tx?.reference ?? txId,
      memo: [kind, tx?.memo?.trim()].filter(Boolean).join(" · ") || "Posted transaction",
      payeeOrCustomer: tx?.counterparty ?? "",
      debitNgn: net > 0 ? money(net) : null,
      creditNgn: net < 0 ? money(-net) : null,
      glAccountCode: accountCode,
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.voucherRef.localeCompare(b.voucherRef));
}

/** Entries already on screen, with the books' entries replaced by the ones for this account. */
export function withBookEntries(
  current: readonly CompanyLedgerEntry[],
  bookEntries: readonly CompanyLedgerEntry[],
): CompanyLedgerEntry[] {
  return [...current.filter((e) => !e.id.startsWith(BOOK_ENTRY_PREFIX)), ...bookEntries];
}
