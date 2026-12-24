/**
 * How a General Journal reaches the books (posting-rules.ts and the API routes use these): which
 * accounts a journal may not touch, what makes its lines acceptable to the ledger, the money it
 * takes out of the bank (for approval limits) and whether it is still waiting for approval.
 * Pure: no React, no stores.
 */
import { parseAccountCode, toAmount, toKobo } from "@/lib/posting-rules";
import type { AccountCategory } from "@/types/ledger";

export interface JournalAccount {
  readonly code: string;
  readonly name: string;
  readonly category: AccountCategory;
  /** Admin's policy: "Subledger Control Only". */
  readonly controlOnly?: boolean;
  /** Admin's policy: journals are allowed on this receivables, payables or stock account. */
  readonly journalsAllowed?: boolean;
}

export interface JournalPostingLine {
  readonly accountCode?: string;
  readonly description?: string;
  readonly debitNgn?: number;
  readonly creditNgn?: number;
}

/** A journal submitted for someone else to approve: not in the books yet. */
export function isJournalAwaitingApproval(tx: {
  readonly typeId: string;
  readonly status?: string;
  readonly details?: Readonly<Record<string, string>>;
}): boolean {
  return tx.typeId === "general-journal" && tx.status === "Pending" && tx.details?.approvalStage === "awaiting-approval";
}

/** Contra accounts beside a control account (impairment, obsolescence) are adjusted by journal. */
const CONTRA = /allowance|provision|impairment|doubtful|expected credit|\becl\b|write-?down|obsole/i;
const NOT_TRADE = /wht|withholding|\btax\b|\bvat\b|staff|employee|loan|interest|grant|pledge|retention|clearing|\bpos\b|\bpsp\b/i;

/**
 * Receivables, payables and stock: each has a list behind it (customers, suppliers, items) that
 * only invoices, bills, payments and stock documents keep in step.
 */
export function isSubledgerAccount(account: Pick<JournalAccount, "name" | "category">): boolean {
  const { name, category } = account;
  if (CONTRA.test(name)) return false;
  if (category === "ASSET") {
    if (/inventor|\bstock\b|raw material|finished goods|work in progress/i.test(name)) return true;
    return !NOT_TRADE.test(name) && /(trade|customers?|accounts?)\b.*receivable|\bdebtors?\b|^receivables?$/i.test(name);
  }
  if (category === "LIABILITY") {
    return !NOT_TRADE.test(name) && /(trade|suppliers?|vendors?|accounts?)\b.*payable|\bcreditors?\b/i.test(name);
  }
  return false;
}

/** Kept off journals: by Admin's policy, or by default for receivables, payables and stock. */
export function isProtectedFromJournals(account: JournalAccount): boolean {
  if (account.controlOnly) return true;
  return !account.journalsAllowed && isSubledgerAccount(account);
}

export function protectedAccountMessage(line: number, account: Pick<JournalAccount, "code" | "name">): string {
  return `Line ${line}: ${account.code} ${account.name} is a control account. Post to it through invoices, bills, payments or stock documents, not a General Journal.`;
}

const kobo = (n: number | undefined) => toKobo(toAmount(n ?? 0));

/** Why the ledger refuses these lines, or null. Lines with no amount are ignored. */
export function journalPostingProblem(lines: readonly JournalPostingLine[], chart: readonly JournalAccount[]): string | null {
  const accounts = new Map(chart.map((a) => [a.code, a]));
  let used = 0;
  for (const [i, line] of lines.entries()) {
    const dr = kobo(line.debitNgn);
    const cr = kobo(line.creditNgn);
    if (dr === 0 && cr === 0) continue;
    const n = i + 1;
    if (dr < 0 || cr < 0) return `Line ${n}: amounts can't be negative. Put the amount in the other column instead.`;
    if (dr > 0 && cr > 0) return `Line ${n}: a line is either a debit or a credit, not both.`;
    if (!line.accountCode?.trim()) return `Line ${n}: pick an account.`;
    const account = accounts.get(parseAccountCode(line.accountCode) ?? "");
    if (!account) return `Line ${n}: account '${line.accountCode}' is not in your chart of accounts.`;
    if (isProtectedFromJournals(account)) return protectedAccountMessage(n, account);
    used += 1;
  }
  if (used === 1) return "A journal needs at least two lines: one debit and one credit.";
  return null;
}

const MONEY = /bank|cash|till|petty|clearing|paystack|moniepoint|flutterwave|undeposited|wallet|opay|palmpay|domiciliary/i;
const NOT_MONEY = /receivable|wht|withholding|\btax\b|inventor|\bstock\b|prepa|accumulated|equipment|vehicle|machinery|furniture|software|licen|\bland\b|building|loan|charge/i;

export function isMoneyAccount(account: Pick<JournalAccount, "name" | "category">): boolean {
  return account.category === "ASSET" && MONEY.test(account.name) && !NOT_MONEY.test(account.name);
}

/**
 * Money a journal takes out of the company's bank and cash accounts (₦): credits to them less
 * debits to them, so moving money between two of its own accounts takes nothing out.
 */
export function journalMoneyOut(lines: readonly JournalPostingLine[], chart: readonly JournalAccount[]): number {
  const money = new Set(chart.filter(isMoneyAccount).map((a) => a.code));
  let out = 0;
  for (const l of lines) {
    if (!money.has(parseAccountCode(l.accountCode) ?? "")) continue;
    out += kobo(l.creditNgn) - kobo(l.debitNgn);
  }
  return Math.max(0, out) / 100;
}
