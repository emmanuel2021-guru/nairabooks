/**
 * Rules for the General Journal page (blueprint flag `journalEntry`): blank lines, totals and
 * "fill the difference", every problem in plain words with its line number, the accounts and
 * balances the picker offers, ready-made templates, lines pasted from Excel, copying, the
 * automatic reversal, and turning a journal into a recurring entry. Pure functions only: state is
 * in useJournalEditor.ts, the screen in JournalPanel.tsx, what the ledger accepts in
 * lib/journal-posting.ts.
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { serializeMemorizedLines } from "@/components/admin/memorized-rules";
import { addMonths, documentActions } from "@/components/transactions/invoice-rules";
import type { PayrollActions } from "@/components/transactions/payroll-batch-rules";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { isJournalAwaitingApproval, isMoneyAccount, isProtectedFromJournals, type JournalAccount } from "@/lib/journal-posting";
import { parseAccountCode, roundNaira, toAmount, toKobo } from "@/lib/posting-rules";

export type JournalLine = TransactionLineItem;

/** What a draft without a title is listed as; it counts as no title when the journal is posted. */
export const UNTITLED_JOURNAL = "Untitled journal";

const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dr = (l: Pick<JournalLine, "debitNgn">) => toKobo(l.debitNgn ?? 0);
const cr = (l: Pick<JournalLine, "creditNgn">) => toKobo(l.creditNgn ?? 0);

// ---------------------------------------------------------------------------------------
// Lines and totals
// ---------------------------------------------------------------------------------------

let lineSeq = 0;
export function blankJournalLine(patch: Partial<JournalLine> = {}): JournalLine {
  lineSeq += 1;
  return {
    id: `jl-${Date.now().toString(36)}-${lineSeq}`,
    description: "",
    accountCode: "",
    quantity: 1,
    unitPriceNgn: 0,
    vatApplicable: false,
    debitNgn: 0,
    creditNgn: 0,
    ...patch,
  };
}

/** A new journal: two empty lines, no accounts and no amounts. */
export function newJournalLines(): JournalLine[] {
  return [blankJournalLine(), blankJournalLine()];
}

export function isBlankJournalLine(l: JournalLine): boolean {
  return !l.accountCode.trim() && !l.description.trim() && dr(l) === 0 && cr(l) === 0 && !l.jobId;
}

export interface JournalTotals {
  readonly debitNgn: number;
  readonly creditNgn: number;
  /** Debits less credits: positive when a credit is missing. */
  readonly differenceNgn: number;
  readonly balanced: boolean;
}

export function journalTotals(lines: readonly JournalLine[]): JournalTotals {
  const d = lines.reduce((s, l) => s + dr(l), 0);
  const c = lines.reduce((s, l) => s + cr(l), 0);
  return { debitNgn: d / 100, creditNgn: c / 100, differenceNgn: (d - c) / 100, balanced: d === c && d > 0 };
}

/** A typed amount: a line is a debit or a credit, so filling one side empties the other. */
export function withAmount(line: JournalLine, side: "debit" | "credit", amount: number): JournalLine {
  const value = Math.max(0, roundNaira(amount));
  if (side === "debit") return { ...line, debitNgn: value, creditNgn: value > 0 ? 0 : (line.creditNgn ?? 0) };
  return { ...line, creditNgn: value, debitNgn: value > 0 ? 0 : (line.debitNgn ?? 0) };
}

/** Put the missing amount on the first line without one (or a new line), so the journal balances. */
export function fillDifference(lines: readonly JournalLine[]): readonly JournalLine[] {
  const { differenceNgn } = journalTotals(lines);
  if (differenceNgn === 0) return lines;
  const side = differenceNgn > 0 ? "credit" : "debit";
  const empty = (l: JournalLine) => dr(l) === 0 && cr(l) === 0;
  let at = lines.findIndex((l) => empty(l) && l.accountCode.trim() !== "");
  if (at < 0) at = lines.findIndex(empty);
  const amount = Math.abs(differenceNgn);
  if (at < 0) return [...lines, withAmount(blankJournalLine(), side, amount)];
  return lines.map((l, i) => (i === at ? withAmount(l, side, amount) : l));
}

// ---------------------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------------------

export interface JournalAccountOption extends JournalAccount {
  /** "6130 Power & Diesel": what a line saves. */
  readonly label: string;
}

/**
 * Every account a line may use: the company's active chart plus the accounts the ledger added
 * itself (bank charges, finance income…), in code order, less the protected ones. An account made
 * inactive in Admin is not offered through the ledger's copy of it.
 */
export function journalAccountOptions(
  chart: readonly JournalAccount[],
  ledger: readonly JournalAccount[],
  adminCodes: ReadonlySet<string>,
): JournalAccountOption[] {
  const byCode = new Map<string, JournalAccount>();
  for (const a of ledger) if (!adminCodes.has(a.code)) byCode.set(a.code, a);
  for (const a of chart) byCode.set(a.code, a);
  return [...byCode.values()]
    .filter((a) => !isProtectedFromJournals(a))
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((a) => ({ ...a, label: `${a.code} ${a.name}` }));
}

/** Accounts matching what was typed: a code first, then every word anywhere in the name. */
export function matchJournalAccounts(options: readonly JournalAccountOption[], text: string): readonly JournalAccountOption[] {
  const q = text.trim().toLowerCase();
  if (!q) return options;
  const words = q.split(/\s+/);
  const byCode = options.filter((o) => o.code.startsWith(q));
  return [...byCode, ...options.filter((o) => !byCode.includes(o) && words.every((w) => o.label.toLowerCase().includes(w)))];
}

/** The one account a typed or pasted text names: its code, "code name", or its exact name. */
export function findJournalAccount(options: readonly JournalAccountOption[], text: string): JournalAccountOption | undefined {
  const q = text.trim().toLowerCase();
  if (!q) return undefined;
  const code = parseAccountCode(text);
  return (code ? options.find((o) => o.code === code) : undefined) ?? options.find((o) => o.name.toLowerCase() === q);
}

/** Balance of each account (debits less credits): the opening balance in Admin plus what is posted. */
export function accountBalances(
  records: readonly Pick<AdminRecord, "module" | "code" | "accountLevel" | "primaryMetricValue" | "balanceSide">[],
  movements: readonly { readonly code: string; readonly debit: number; readonly credit: number }[],
): ReadonlyMap<string, number> {
  const kobo = new Map<string, number>();
  for (const r of records) {
    if (r.module !== "accounts" || r.accountLevel === "GROUP") continue;
    const opening = toKobo(toAmount(r.primaryMetricValue ?? ""));
    const credit = r.balanceSide === "CR" || /\bCR\s*$/i.test(r.primaryMetricValue ?? "");
    kobo.set(r.code, credit ? -opening : opening);
  }
  for (const m of movements) kobo.set(m.code, (kobo.get(m.code) ?? 0) + toKobo(m.debit) - toKobo(m.credit));
  return new Map([...kobo].map(([code, k]) => [code, k / 100]));
}

export function balanceText(balance: number | undefined): string {
  if (!balance) return "₦0.00";
  return `${naira(Math.abs(balance))} ${balance > 0 ? "debit" : "credit"}`;
}

// ---------------------------------------------------------------------------------------
// What stops a journal being saved or posted
// ---------------------------------------------------------------------------------------

export interface JournalCheck {
  readonly status: string;
  readonly title: string;
  readonly date: string;
  readonly reverseOn: string;
  readonly lines: readonly JournalLine[];
  readonly options: readonly JournalAccountOption[];
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** A draft may be unfinished: only a reversal date that can't work is refused. */
export function reversalDateIssue(date: string, reverseOn: string): string | null {
  if (!reverseOn) return null;
  if (!ISO.test(reverseOn)) return "Enter the date to reverse this on, or untick the reversal.";
  if (date && reverseOn <= date) return "The reversal date must be after the journal's own date.";
  if (date && reverseOn > addMonths(date, 12)) return "The reversal date can't be more than a year after the journal.";
  return null;
}

/** Every problem at once, in plain words. A draft can be unbalanced and half filled in. */
export function journalSaveIssues(input: JournalCheck): string[] {
  if (input.status === "Draft" || input.status === "Voided") return [];
  const issues: string[] = [];
  const title = input.title.trim();
  if (!title || title === UNTITLED_JOURNAL) issues.push("Say what this journal is for.");
  let used = 0;
  input.lines.forEach((l, i) => {
    if (isBlankJournalLine(l)) return;
    const n = i + 1;
    const d = dr(l);
    const c = cr(l);
    if (!l.accountCode.trim()) issues.push(`Line ${n}: pick an account.`);
    else if (!findJournalAccount(input.options, l.accountCode)) {
      issues.push(`Line ${n}: ${l.accountCode} can't be used on a journal. Receivables, payables and stock move through invoices, bills, payments and stock documents; an inactive account has to be made active in Admin first.`);
    }
    if (d < 0 || c < 0) issues.push(`Line ${n}: amounts can't be negative. Put the amount in the other column instead.`);
    else if (d > 0 && c > 0) issues.push(`Line ${n}: a line is either a debit or a credit, not both. Split it into two lines.`);
    else if (d === 0 && c === 0) issues.push(`Line ${n}: enter a debit or a credit, or remove the line.`);
    else used += 1;
  });
  if (used < 2) issues.push("A journal needs at least two lines with amounts: one debit and one credit.");
  const t = journalTotals(input.lines);
  if (used >= 2 && !t.balanced) {
    issues.push(
      `Debits are ${naira(t.debitNgn)} and credits are ${naira(t.creditNgn)}: ${naira(Math.abs(t.differenceNgn))} more ${t.differenceNgn > 0 ? "credit" : "debit"} is needed.`,
    );
  }
  const reversal = reversalDateIssue(input.date, input.reverseOn);
  if (reversal) issues.push(reversal);
  return issues;
}

/** Things worth a second look that don't stop posting: an account on both sides. */
export function journalWarnings(lines: readonly JournalLine[]): string[] {
  const sides = new Map<string, { label: string; d: number; c: number }>();
  for (const l of lines) {
    const code = parseAccountCode(l.accountCode);
    if (!code) continue;
    const s = sides.get(code) ?? { label: l.accountCode, d: 0, c: 0 };
    s.d += dr(l);
    s.c += cr(l);
    sides.set(code, s);
  }
  return [...sides.values()]
    .filter((s) => s.d > 0 && s.c > 0)
    .map((s) =>
      s.d === s.c
        ? `${s.label} is debited and credited with the same amount, so this journal doesn't change it.`
        : `${s.label} is both debited and credited: part of this journal cancels itself out.`,
    );
}

/** The lines on accounts a journal may not touch (an older draft, or a policy changed since). */
export function protectedJournalLines(
  lines: readonly JournalLine[],
  accounts: readonly JournalAccount[],
): { readonly line: number; readonly account: string }[] {
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  return lines.flatMap((l, i) => {
    const a = byCode.get(parseAccountCode(l.accountCode) ?? "");
    return a && isProtectedFromJournals(a) ? [{ line: i + 1, account: `${a.code} ${a.name}` }] : [];
  });
}

/** Lines as saved: empty ones left out, but always at least two rows to fill in. */
export function savedJournalLines(lines: readonly JournalLine[]): JournalLine[] {
  const kept = lines.filter((l) => !isBlankJournalLine(l)).map((l) => ({ ...l, unitPriceNgn: Math.max(dr(l), cr(l)) / 100 }));
  while (kept.length < 2) kept.push(blankJournalLine());
  return kept;
}

// ---------------------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------------------

/** Draft: save, submit or post. Waiting: approve, send back or remove. Posted: void only. */
export function journalActions(
  mode: "create" | "edit",
  record: { readonly status: string; readonly details?: Readonly<Record<string, string>> },
): PayrollActions {
  if (mode === "edit" && isJournalAwaitingApproval({ ...record, typeId: "general-journal" })) {
    return {
      canSaveDraft: false,
      canPost: false,
      canSaveChanges: false,
      canVoid: false,
      canRemove: true,
      locked: true,
      awaitingApproval: true,
      canSubmit: false,
    };
  }
  const base = documentActions(mode, record.status, { lockPosted: true });
  return { ...base, awaitingApproval: false, canSubmit: base.canPost };
}

// ---------------------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------------------

interface TemplateLine {
  readonly side: "debit" | "credit";
  readonly description: string;
  /** Picks the company's own account; the line stays blank when it has none. */
  readonly match?: (a: JournalAccount) => boolean;
}

export interface JournalTemplate {
  readonly id: string;
  readonly label: string;
  readonly title: string;
  readonly hint: string;
  readonly lines: readonly [TemplateLine, TemplateLine];
  /** An accrual is taken back out when the bill arrives. */
  readonly reverses?: boolean;
}

export const JOURNAL_TEMPLATES: readonly JournalTemplate[] = [
  {
    id: "depreciation",
    label: "Depreciation",
    title: "Depreciation for the month",
    hint: "Enter the month's depreciation once, then fill the difference.",
    lines: [
      { side: "debit", description: "Depreciation charge", match: (a) => a.category === "EXPENSE" && /depreciation/i.test(a.name) },
      { side: "credit", description: "Accumulated depreciation", match: (a) => a.category === "ASSET" && /accum.*depreciation/i.test(a.name) },
    ],
  },
  {
    id: "prepaid-rent",
    label: "Prepaid rent used up",
    title: "Rent for the month from prepaid rent",
    hint: "Enter one month's share of the rent you paid in advance.",
    lines: [
      { side: "debit", description: "Rent for the month", match: (a) => a.category === "EXPENSE" && /\brent\b/i.test(a.name) },
      { side: "credit", description: "Prepaid rent used up", match: (a) => a.category === "ASSET" && /prepa(id|yment)/i.test(a.name) },
    ],
  },
  {
    id: "accrual",
    label: "Cost not billed yet (accrual)",
    title: "Accrued cost, bill not received",
    hint: "Pick the cost account. It reverses on the first of next month, so the bill isn't counted twice.",
    reverses: true,
    lines: [
      { side: "debit", description: "Cost for the period, not billed yet" },
      { side: "credit", description: "Accrued cost", match: (a) => a.category === "LIABILITY" && /accru/i.test(a.name) },
    ],
  },
  {
    id: "owner-capital",
    label: "Owner put money in",
    title: "Owner's capital paid in",
    hint: "Pick the bank account the money went into.",
    lines: [
      { side: "debit", description: "Money paid in by the owner", match: (a) => isMoneyAccount(a) && /bank/i.test(a.name) },
      { side: "credit", description: "Owner's capital", match: (a) => a.category === "EQUITY" && /capital/i.test(a.name) },
    ],
  },
];

/** The template's lines on this company's own accounts, waiting for amounts. */
export function templateLines(template: JournalTemplate, options: readonly JournalAccountOption[]): JournalLine[] {
  return template.lines.map((t) =>
    blankJournalLine({ description: t.description, accountCode: (t.match ? options.find(t.match) : undefined)?.label ?? "" }),
  );
}

// ---------------------------------------------------------------------------------------
// Lines from Excel
// ---------------------------------------------------------------------------------------

export const MAX_PASTED_LINES = 500;

export interface PastedJournal {
  readonly lines: readonly JournalLine[];
  /** Rows that need a look, by their row in the pasted text. */
  readonly problems: readonly string[];
}

/** Split CSV or tab-separated text into cells ("quoted" cells may hold commas and line breaks). */
export function splitCells(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const separator = clean.includes("\t") ? "\t" : /;/.test(clean.split("\n")[0] ?? "") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i]!;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (clean[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (ch === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (ch === separator || ch === "\n") {
      row.push(cell.trim());
      cell = "";
      if (ch === "\n") {
        rows.push(row);
        row = [];
      }
    } else cell += ch;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((r) => r.some((c) => c !== ""));
}

/** A cell as Naira: 0 when blank or a dash, null when it isn't an amount. */
function cellAmount(text: string | undefined): number | null {
  const t = (text ?? "").replace(/₦|NGN|,|\s/gi, "");
  if (t === "" || /^[-–—]$/.test(t)) return 0;
  return /^-?\d+(\.\d+)?$/.test(t) ? roundNaira(Number(t)) : null;
}

interface Columns {
  readonly account: number;
  readonly name: number;
  readonly description: number;
  readonly debit: number;
  readonly credit: number;
}

function headerColumns(row: readonly string[]): Columns | null {
  const find = (re: RegExp, not?: RegExp) => row.findIndex((c) => re.test(c) && !(not && not.test(c)));
  const debit = find(/^(debits?|dr)\b/i);
  const credit = find(/^(credits?|cr)\b/i);
  if (debit < 0 || credit < 0) return null;
  const code = find(/code|account (no|num)/i);
  const name = find(/account|name|ledger/i, /code|account (no|num)/i);
  return {
    account: code >= 0 ? code : name,
    name: code >= 0 ? name : -1,
    description: find(/desc|memo|narrat|detail|note|particular/i),
    debit,
    credit,
  };
}

/**
 * Rows copied from Excel (or a CSV file): with a heading row the columns can be in any order;
 * without one they are account, description, debit, credit (or account, debit, credit). A row
 * whose account isn't recognised is still added, with the account left to pick.
 */
export function parsePastedJournal(text: string, options: readonly JournalAccountOption[]): PastedJournal {
  const rows = splitCells(text);
  const header = rows[0] ? headerColumns(rows[0]) : null;
  const width = Math.max(0, ...rows.map((r) => r.length));
  const cols: Columns = header ?? (width >= 4
    ? { account: 0, name: -1, description: 1, debit: 2, credit: 3 }
    : { account: 0, name: -1, description: -1, debit: 1, credit: 2 });
  const lines: JournalLine[] = [];
  const problems: string[] = [];
  if (rows.length > 0 && width < 3) {
    return { lines, problems: ["Copy at least three columns: account, debit and credit."] };
  }
  rows.slice(header ? 1 : 0).forEach((r, i) => {
    const n = i + (header ? 2 : 1);
    const cell = (at: number) => (at >= 0 ? (r[at] ?? "") : "");
    const accountText = cell(cols.account);
    const nameText = cell(cols.name);
    if (/^(grand )?totals?\b/i.test(accountText || nameText || cell(cols.description))) return;
    if (lines.length >= MAX_PASTED_LINES) {
      if (lines.length === MAX_PASTED_LINES && !problems.some((p) => p.startsWith("Only"))) problems.push(`Only the first ${MAX_PASTED_LINES} rows were added.`);
      return;
    }
    const debit = cellAmount(cell(cols.debit));
    const credit = cellAmount(cell(cols.credit));
    if (debit === null || credit === null) {
      problems.push(`Row ${n} wasn't added: "${debit === null ? cell(cols.debit) : cell(cols.credit)}" isn't an amount.`);
      return;
    }
    if (debit < 0 || credit < 0) {
      problems.push(`Row ${n} wasn't added: amounts can't be negative. Put it in the other column.`);
      return;
    }
    if (debit > 0 && credit > 0) {
      problems.push(`Row ${n} wasn't added: it has both a debit and a credit.`);
      return;
    }
    const account = findJournalAccount(options, accountText) ?? findJournalAccount(options, nameText);
    if (!account) problems.push(`Row ${n}: "${accountText || nameText || "blank"}" isn't an account a journal can use, so pick one on its line.`);
    lines.push(
      blankJournalLine({
        accountCode: account?.label ?? "",
        description: cell(cols.description) || (account ? "" : [accountText, nameText].filter(Boolean).join(" ")),
        debitNgn: debit,
        creditNgn: credit,
      }),
    );
  });
  return { lines, problems };
}

/** Pasted lines go in place of empty ones, after anything already typed. */
export function addJournalLines(existing: readonly JournalLine[], added: readonly JournalLine[]): JournalLine[] {
  return [...existing.filter((l) => !isBlankJournalLine(l)), ...added];
}

// ---------------------------------------------------------------------------------------
// Copy, reverse, repeat
// ---------------------------------------------------------------------------------------

/** A new journal filled in from a saved one: same purpose, accounts, amounts and jobs. */
export function journalCopy(source: Pick<TransactionRecord, "counterparty" | "memo" | "lineItems">): {
  readonly title: string;
  readonly memo: string;
  readonly lines: JournalLine[];
} {
  return {
    title: source.counterparty === UNTITLED_JOURNAL ? "" : source.counterparty,
    memo: source.memo === "General Journal Entry recorded in NairaBooks" ? "" : (source.memo ?? ""),
    lines: source.lineItems.map(({ id: _id, ...l }) => blankJournalLine(l)),
  };
}

/** The first of the month after a date: where an accrual is normally reversed. */
export function firstOfNextMonth(date: string): string {
  return addMonths(`${date.slice(0, 7)}-01`, 1);
}

export const reversalIdFor = (journalId: string) => `${journalId}-reversal`;

/** The opposite entry, on the reversal date, linked back to the journal it undoes. */
export function reversalOf(journal: TransactionRecord, reference: string): TransactionRecord {
  const date = journal.details?.reverseOn ?? "";
  const { voucherId: _v, voucherNumber: _n, isPostedToLedger: _p, ...rest } = journal;
  const approval: Record<string, string> = {};
  for (const k of ["approvedBy", "approvedById", "approvedAt", "submittedBy", "submittedById", "submittedAt"]) {
    if (journal.details?.[k]) approval[k] = journal.details[k]!;
  }
  return {
    ...rest,
    id: reversalIdFor(journal.id),
    reference,
    counterparty: `Reversal of ${journal.reference}: ${journal.counterparty}`,
    date,
    dueDate: date,
    status: "Posted",
    memo: "",
    lineItems: journal.lineItems.map((l) => ({ ...l, id: `${l.id}-r`, debitNgn: l.creditNgn ?? 0, creditNgn: l.debitNgn ?? 0 })),
    details: { ...approval, reversalOfId: journal.id, reversalOfRef: journal.reference },
  };
}

/** What a new recurring entry in Admin starts with when it is made from a journal. */
export function recurringFromJournal(journal: Pick<TransactionRecord, "counterparty" | "memo" | "lineItems">): {
  readonly name: string;
  readonly details: Record<string, string>;
} {
  const copy = journalCopy(journal);
  const typed = (n: number | undefined) => (n ? n.toFixed(2) : "");
  return {
    name: copy.title,
    details: {
      entryType: "Journal entry",
      memo: copy.memo || copy.title,
      journalLines: serializeMemorizedLines(
        copy.lines
          .filter((l) => !isBlankJournalLine(l))
          .map((l) => ({ id: l.id, accountCode: l.accountCode, debit: typed(l.debitNgn), credit: typed(l.creditNgn), memo: l.description })),
      ),
    },
  };
}

