/**
 * Memorized (recurring) journal templates: their lines, what makes one valid, when it is due,
 * and the General Journal each run posts. A run goes through the same posting path as a
 * General Journal typed by hand, so the ledger's checks (chart, control accounts, closed
 * periods) apply to it too.
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { CONTROL_ONLY_POLICY } from "@/components/admin/account-rules";
import { isInventoryAccount, isRevenueAccount } from "@/components/admin/account-pickers";
import {
  addDays,
  canTransactWith,
  formatNaira,
  isVendorExpenseAccount,
  parseStrictNaira,
  paymentTermsDays,
  vatAppliesTo,
  vendorWhtRatePct,
} from "@/components/admin/party-rules";
import { computeRecordTotals } from "@/lib/posting-rules";

export const MEMORIZED_FREQUENCIES = ["Weekly", "Monthly", "Quarterly", "Annually"] as const;
export type MemorizedFrequency = (typeof MEMORIZED_FREQUENCIES)[number];

/** Most runs one "Post due runs" press will post, so a far-past start date can't flood the ledger. */
export const MAX_RUNS_PER_POST = 24;

export interface MemorizedLine {
  readonly id: string;
  /** "6130 Power, Diesel & Generator Maintenance": code then name, as the account pickers save it. */
  readonly accountCode: string;
  /** Typed amounts (₦); a line carries a debit or a credit, not both. */
  readonly debit: string;
  readonly credit: string;
  readonly memo: string;
}

let lineSeq = 0;
export function blankMemorizedLine(): MemorizedLine {
  lineSeq += 1;
  return { id: `ml-${Date.now().toString(36)}-${lineSeq}`, accountCode: "", debit: "", credit: "", memo: "" };
}

/**
 * The template's journal lines. Saved templates keep them as JSON in `details.journalLines`;
 * older ones kept one debit account, one credit account and the amount per run.
 */
export function readMemorizedLines(
  details: Readonly<Record<string, string>>,
  legacyAmount = "",
): MemorizedLine[] {
  const raw = details.journalLines?.trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const lines = parsed
          .filter((l): l is Record<string, unknown> => typeof l === "object" && l !== null)
          .map((l, i) => ({
            id: typeof l.id === "string" && l.id ? l.id : `ml-saved-${i}`,
            accountCode: String(l.accountCode ?? ""),
            debit: String(l.debit ?? ""),
            credit: String(l.credit ?? ""),
            memo: String(l.memo ?? ""),
          }));
        if (lines.length > 0) return lines;
      }
    } catch {
      // Fall through to the older shape.
    }
  }
  const amount = legacyAmount.trim() || details.amountNgn?.trim() || "";
  const dr = details.debitAccount?.trim() ?? "";
  const cr = details.creditAccount?.trim() ?? "";
  return [
    { ...blankMemorizedLine(), accountCode: dr, debit: dr || amount ? amount : "" },
    { ...blankMemorizedLine(), accountCode: cr, credit: cr || amount ? amount : "" },
  ];
}

export function serializeMemorizedLines(lines: readonly MemorizedLine[]): string {
  return JSON.stringify(lines.map(({ id, accountCode, debit, credit, memo }) => ({ id, accountCode, debit, credit, memo })));
}

/** Kobo for a typed amount: 0 when blank, null when it isn't an amount (or has more than 2 decimals). */
export function lineAmountKobo(text: string): number | null {
  const n = parseStrictNaira(text);
  return n === null ? null : Math.round(n * 100);
}

export function memorizedTotals(lines: readonly MemorizedLine[]): {
  readonly debitKobo: number;
  readonly creditKobo: number;
  readonly balanced: boolean;
} {
  let debitKobo = 0;
  let creditKobo = 0;
  for (const l of lines) {
    debitKobo += Math.max(0, lineAmountKobo(l.debit) ?? 0);
    creditKobo += Math.max(0, lineAmountKobo(l.credit) ?? 0);
  }
  return { debitKobo, creditKobo, balanced: debitKobo === creditKobo && debitKobo > 0 };
}

/** "Amount per Run" shown on the list: the journal's total debits. */
/** "Amount per Run" shown on the list: a journal's total debits, a document's total incl. VAT. */
export function memorizedAmountLabel(details: Readonly<Record<string, string>>, legacyAmount = ""): string {
  if (memorizedKind(details) !== "journal") return formatNaira(memorizedDocumentTotals(details).grandTotal);
  return formatNaira(memorizedTotals(readMemorizedLines(details, legacyAmount)).debitKobo / 100);
}

const codeOf = (value: string) => value.trim().match(/^(\d{3,6})\b/)?.[1] ?? "";

/**
 * Why a chart account can't be used on a recurring journal, or null when it can.
 * Receivables, payables and stock are sub-ledger control accounts: they must move through
 * invoices, bills, payments and stock documents so customer, vendor and item balances agree
 * with the ledger. Retained Earnings moves only through the year-end close (and dividends).
 */
export function memorizedAccountBlock(account: AdminRecord): string | null {
  if (account.details?.allowDirectPosting === CONTROL_ONLY_POLICY) return "sub-ledger control account";
  if (/trade\s+(accounts\s+)?(receivable|payable)|accounts\s+(receivable|payable)|debtors\s+control|creditors\s+control/i.test(account.name)) {
    return "sub-ledger control account";
  }
  if (isInventoryAccount(account)) return "stock account";
  if (/retained\s+earnings|accumulated\s+(profit|loss)/i.test(account.name)) return "moves only at year-end close";
  return null;
}

/** Active, postable chart accounts a recurring journal line may use, in code order. */
export function memorizedAccountChoices(records: readonly AdminRecord[]): readonly AdminRecord[] {
  return records
    .filter((r) => r.module === "accounts" && r.accountLevel !== "GROUP" && r.isActive)
    .filter((r) => memorizedAccountBlock(r) === null)
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Problems that stop a recurring template being saved, in plain words. */
export function validateMemorizedTemplate(
  details: Readonly<Record<string, string>>,
  records: readonly AdminRecord[],
): string[] {
  const errors: string[] = [];
  if (!MEMORIZED_FREQUENCIES.includes(details.frequency as MemorizedFrequency)) {
    errors.push("Pick how often the entry repeats.");
  }
  const next = details.nextRunDate?.trim() ?? "";
  if (!ISO.test(next)) errors.push("Enter the next run date.");
  const end = details.endDate?.trim() ?? "";
  if (end && !ISO.test(end)) errors.push("End date isn't a valid date.");
  else if (end && ISO.test(next) && end < next) errors.push("End date can't be before the next run date.");
  if (memorizedKind(details) !== "journal") return [...errors, ...validateMemorizedDocument(details, records)];

  const lines = readMemorizedLines(details).filter(
    (l) => l.accountCode.trim() || l.debit.trim() || l.credit.trim() || l.memo.trim(),
  );
  const accounts = new Map(
    records.filter((r) => r.module === "accounts" && r.accountLevel !== "GROUP").map((r) => [r.code, r]),
  );
  lines.forEach((l, i) => {
    const n = i + 1;
    const dr = lineAmountKobo(l.debit);
    const cr = lineAmountKobo(l.credit);
    if (dr === null || cr === null) errors.push(`Line ${n}: amounts must be numbers with at most 2 decimals (kobo), e.g. 250,000.50.`);
    else if (dr < 0 || cr < 0) errors.push(`Line ${n}: amounts can't be negative. Put the amount in the other column instead.`);
    else if (dr > 0 && cr > 0) errors.push(`Line ${n}: a line is either a debit or a credit, not both.`);
    else if (dr === 0 && cr === 0) errors.push(`Line ${n}: enter a debit or a credit amount, or remove the line.`);
    const code = codeOf(l.accountCode);
    const account = code ? accounts.get(code) : undefined;
    if (!l.accountCode.trim()) errors.push(`Line ${n}: pick an account.`);
    else if (!account) errors.push(`Line ${n}: "${l.accountCode}" isn't an account in your chart.`);
    else if (!account.isActive) errors.push(`Line ${n}: ${account.code} ${account.name} is inactive.`);
    else {
      const block = memorizedAccountBlock(account);
      if (block) errors.push(`Line ${n}: ${account.code} ${account.name} can't be used on a recurring journal (${block}).`);
    }
  });
  if (lines.length < 2) errors.push("A journal needs at least one debit line and one credit line.");
  const { debitKobo, creditKobo } = memorizedTotals(lines);
  if (lines.length >= 2 && debitKobo !== creditKobo) {
    errors.push(
      `Debits (${formatNaira(debitKobo / 100)}) must equal credits (${formatNaira(creditKobo / 100)}): out by ${formatNaira(Math.abs(debitKobo - creditKobo) / 100)}.`,
    );
  } else if (lines.length >= 2 && debitKobo === 0) {
    errors.push("Enter an amount per run above ₦0.");
  }
  const usedDr = new Set<string>();
  const usedCr = new Set<string>();
  for (const l of lines) {
    const code = codeOf(l.accountCode);
    if (!code) continue;
    if ((lineAmountKobo(l.debit) ?? 0) > 0) usedDr.add(code);
    if ((lineAmountKobo(l.credit) ?? 0) > 0) usedCr.add(code);
  }
  const both = [...usedDr].filter((c) => usedCr.has(c));
  if (both.length > 0) errors.push(`Account ${both.join(", ")} is both debited and credited: the entry would cancel itself out.`);
  return errors;
}

// ---------------------------------------------------------------------------------------
// Schedule
// ---------------------------------------------------------------------------------------

function parseIso(iso: string): { y: number; m: number; d: number } {
  const [y, m, d] = iso.split("-").map(Number);
  return { y: y!, m: m!, d: d! };
}

function toIso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * The run after `iso`. Monthly / quarterly / annual runs keep their day of the month
 * (`runDay`): a template for the 31st runs on 28/29 Feb and back on 31 Mar, without drifting.
 */
export function nextRunAfter(iso: string, frequency: string, runDay?: number): string {
  const { y, m, d } = parseIso(iso);
  if (frequency === "Weekly") {
    const t = new Date(Date.UTC(y, m - 1, d + 7));
    return t.toISOString().slice(0, 10);
  }
  const months = frequency === "Quarterly" ? 3 : frequency === "Annually" ? 12 : 1;
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const day = Math.min(runDay && runDay > 0 ? runDay : d, daysInMonth(ny, nm));
  return toIso(ny, nm, day);
}

/** Day of the month runs fall on: kept in details.runDay, else the next run date's day. */
export function runDayOf(details: Readonly<Record<string, string>>): number {
  const saved = Number(details.runDay);
  if (Number.isInteger(saved) && saved >= 1 && saved <= 31) return saved;
  const next = details.nextRunDate?.trim() ?? "";
  return ISO.test(next) ? parseIso(next).d : 1;
}

/** Run dates that are due on `today` (next run date up to today, stopping at the end date). */
export function dueRunDates(details: Readonly<Record<string, string>>, today: string): string[] {
  const next = details.nextRunDate?.trim() ?? "";
  if (!ISO.test(next) || !MEMORIZED_FREQUENCIES.includes(details.frequency as MemorizedFrequency)) return [];
  const end = details.endDate?.trim() && ISO.test(details.endDate.trim()) ? details.endDate.trim() : "";
  const runDay = runDayOf(details);
  const dates: string[] = [];
  let d = next;
  while (d <= today && (!end || d <= end) && dates.length < MAX_RUNS_PER_POST) {
    dates.push(d);
    d = nextRunAfter(d, details.frequency!, runDay);
  }
  return dates;
}

/** Today in the company's time zone (Lagos, UTC+1), as YYYY-MM-DD. */
export function todayInLagos(now = new Date()): string {
  return new Date(now.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** First day of next month: the default first run for a new template. */
export function firstOfNextMonth(today: string): string {
  const { y, m } = parseIso(today);
  return m === 12 ? toIso(y + 1, 1, 1) : toIso(y, m + 1, 1);
}

/** List-row summary: next run and the accounts, e.g. "Next 2027-01-01 · Dr 6130 / Cr 1110". */
export function memorizedSummary(details: Readonly<Record<string, string>>, isActive = true): string {
  const kind = memorizedKind(details);
  const lines = readMemorizedLines(details);
  const drs = [...new Set(lines.filter((l) => (lineAmountKobo(l.debit) ?? 0) > 0).map((l) => codeOf(l.accountCode)).filter(Boolean))];
  const crs = [...new Set(lines.filter((l) => (lineAmountKobo(l.credit) ?? 0) > 0).map((l) => codeOf(l.accountCode)).filter(Boolean))];
  const partyName = details.partyName?.trim();
  const pair =
    kind === "invoice"
      ? partyName ? `Invoice to ${partyName}` : "Customer not set"
      : kind === "bill"
        ? partyName ? `Bill from ${partyName}` : "Vendor not set"
        : drs.length || crs.length ? `Dr ${drs.join(", ") || "—"} / Cr ${crs.join(", ") || "—"}` : "Accounts not set";
  const end = details.endDate?.trim();
  const next = details.nextRunDate?.trim();
  const when = !isActive
    ? "Paused"
    : next && end && next > end
      ? "Finished"
      : next
        ? `Next ${next}`
        : "No run date";
  return `${when} · ${pair}`;
}

// ---------------------------------------------------------------------------------------
// Posting
// ---------------------------------------------------------------------------------------

/** What one run posts: a General Journal record for the Transactions Hub. */
export interface MemorizedJournal {
  readonly id: string;
  readonly typeId: "general-journal";
  readonly reference: string;
  readonly counterparty: string;
  readonly date: string;
  readonly dueDate: string;
  readonly status: "Posted";
  readonly amountNgn: number;
  readonly vatAmountNgn: number;
  readonly whtRatePct: 0;
  readonly whtAmountNgn: number;
  readonly paymentMethod: string;
  readonly bankOrGlAccount: string;
  readonly memo: string;
  readonly lineItems: readonly {
    readonly id: string;
    readonly description: string;
    readonly accountCode: string;
    readonly quantity: number;
    readonly unitPriceNgn: number;
    readonly vatApplicable: boolean;
    readonly debitNgn: number;
    readonly creditNgn: number;
  }[];
  readonly details: Readonly<Record<string, string>>;
}

export function buildMemorizedJournal(
  template: Pick<AdminRecord, "id" | "code" | "name" | "details">,
  runDate: string,
  reference: string,
): MemorizedJournal {
  const details = template.details ?? {};
  const narration = details.memo?.trim() || template.name;
  const lines = readMemorizedLines(details).filter((l) => (lineAmountKobo(l.debit) ?? 0) > 0 || (lineAmountKobo(l.credit) ?? 0) > 0);
  const { debitKobo } = memorizedTotals(lines);
  return {
    id: `tx-general-journal-${template.id}-${runDate}`,
    typeId: "general-journal",
    reference,
    counterparty: template.name,
    date: runDate,
    dueDate: runDate,
    status: "Posted",
    amountNgn: debitKobo / 100,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "Double-Entry Journal",
    bankOrGlAccount: `Recurring ${template.code}`,
    memo: `${narration} (recurring ${template.code}, run ${runDate})`,
    lineItems: lines.map((l, i) => {
      const dr = (lineAmountKobo(l.debit) ?? 0) / 100;
      const cr = (lineAmountKobo(l.credit) ?? 0) / 100;
      return {
        id: `l${i + 1}`,
        description: l.memo.trim() || narration,
        accountCode: l.accountCode.trim(),
        quantity: 1,
        unitPriceNgn: dr || cr,
        vatApplicable: false,
        debitNgn: dr,
        creditNgn: cr,
      };
    }),
    details: { memorizedTemplateId: template.id, memorizedRunDate: runDate },
  };
}

// ---------------------------------------------------------------------------------------
// Recurring sales invoices and vendor bills
// ---------------------------------------------------------------------------------------

/**
 * What each run posts. Amounts owed by customers or to vendors go through invoices and
 * bills (never journals) so the receivable / payable sub-ledgers, VAT and WHT stay right.
 */
export const MEMORIZED_ENTRY_TYPES = ["Journal entry", "Sales invoice", "Vendor bill"] as const;
export type MemorizedKind = "journal" | "invoice" | "bill";

export function memorizedKind(details: Readonly<Record<string, string>>): MemorizedKind {
  const t = details.entryType ?? "";
  if (/invoice/i.test(t)) return "invoice";
  if (/bill/i.test(t)) return "bill";
  return "journal";
}

export const DOCUMENT_TYPE_ID = { invoice: "sales-invoicing", bill: "bills" } as const;
export const WHT_RATE_OPTIONS = ["0", "2", "5", "10"] as const;

export interface MemorizedDocLine {
  readonly id: string;
  readonly description: string;
  readonly accountCode: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly vatApplicable: boolean;
}

export function blankDocLine(accountCode = ""): MemorizedDocLine {
  lineSeq += 1;
  return {
    id: `md-${Date.now().toString(36)}-${lineSeq}`,
    description: "",
    accountCode,
    quantity: "1",
    unitPrice: "",
    vatApplicable: true,
  };
}

export function readDocLines(details: Readonly<Record<string, string>>): MemorizedDocLine[] {
  const raw = details.docLines?.trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed
          .filter((l): l is Record<string, unknown> => typeof l === "object" && l !== null)
          .map((l, i) => ({
            id: typeof l.id === "string" && l.id ? l.id : `md-saved-${i}`,
            description: String(l.description ?? ""),
            accountCode: String(l.accountCode ?? ""),
            quantity: String(l.quantity ?? "1"),
            unitPrice: String(l.unitPrice ?? ""),
            vatApplicable: l.vatApplicable !== false,
          }));
      }
    } catch {
      // Fall through to one blank line.
    }
  }
  return [blankDocLine()];
}

export function serializeDocLines(lines: readonly MemorizedDocLine[]): string {
  return JSON.stringify(lines);
}

/** Active, postable accounts an invoice line (income) or bill line (expense, stock, PPE) may use. */
export function documentAccountChoices(kind: "invoice" | "bill", records: readonly AdminRecord[]): readonly AdminRecord[] {
  return records
    .filter((r) => r.module === "accounts" && r.accountLevel !== "GROUP" && r.isActive)
    .filter((r) => r.details?.allowDirectPosting !== CONTROL_ONLY_POLICY)
    .filter((r) => (kind === "invoice" ? isRevenueAccount(r) : isVendorExpenseAccount(r)))
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
}

/** Customers (invoices) or vendors (bills) a recurring document can be raised for. */
export function documentPartyChoices(kind: "invoice" | "bill", records: readonly AdminRecord[]): readonly AdminRecord[] {
  const module = kind === "invoice" ? "customers" : "vendors";
  return records
    .filter((r) => r.module === module)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function memorizedParty(
  details: Readonly<Record<string, string>>,
  records: readonly AdminRecord[],
): AdminRecord | undefined {
  const kind = memorizedKind(details);
  if (kind === "journal") return undefined;
  const module = kind === "invoice" ? "customers" : "vendors";
  const id = details.partyId?.trim();
  return id ? records.find((r) => r.id === id && r.module === module) : undefined;
}

/** The settings a party brings to a new recurring document: terms, VAT, WHT and default account. */
export function partyDocumentDefaults(
  kind: "invoice" | "bill",
  party: AdminRecord,
  records: readonly AdminRecord[],
): Record<string, string> {
  const d = party.details ?? {};
  const out: Record<string, string> = { partyId: party.id, partyName: party.name };
  if (d.paymentTerms) out.paymentTerms = d.paymentTerms;
  if (kind === "invoice") {
    const vat = vatAppliesTo(d.salesTaxRule);
    if (vat !== null) out.vatEnabled = String(vat);
  } else {
    const wht = vendorWhtRatePct(d.whtType);
    if (wht !== null) out.whtRatePct = String(wht);
  }
  const accountKey = kind === "invoice" ? d.salesGlAccount : d.expenseAccount;
  const code = codeOf(accountKey ?? "");
  const account = code ? documentAccountChoices(kind, records).find((a) => a.code === code) : undefined;
  if (account) out.defaultAccount = `${account.code} ${account.name}`;
  return out;
}

const docLineKobo = (l: MemorizedDocLine) => {
  const q = Number(l.quantity);
  const p = lineAmountKobo(l.unitPrice);
  return Number.isFinite(q) && q > 0 && p !== null && p > 0 ? Math.round(q * p) : 0;
};

/** One run's document: a Transactions Hub invoice or bill, open (unpaid) until settled. */
export interface MemorizedDocument {
  readonly id: string;
  readonly typeId: "sales-invoicing" | "bills";
  readonly reference: string;
  readonly counterparty: string;
  readonly counterpartyId?: string;
  readonly date: string;
  readonly dueDate: string;
  readonly status: "Open";
  readonly vatEnabled: boolean;
  readonly amountNgn: number;
  readonly vatAmountNgn: number;
  readonly whtRatePct: 0 | 2 | 5 | 10;
  readonly whtAmountNgn: number;
  readonly paymentMethod: string;
  readonly bankOrGlAccount: string;
  readonly memo: string;
  readonly lineItems: readonly {
    readonly id: string;
    readonly description: string;
    readonly accountCode: string;
    readonly quantity: number;
    readonly unitPriceNgn: number;
    readonly vatApplicable: boolean;
  }[];
  readonly details: Readonly<Record<string, string>>;
}

export function buildMemorizedDocument(
  template: Pick<AdminRecord, "id" | "code" | "name" | "details">,
  runDate: string,
  reference: string,
  party?: AdminRecord,
): MemorizedDocument {
  const details = template.details ?? {};
  const kind = memorizedKind(details) === "bill" ? "bill" : "invoice";
  const typeId = DOCUMENT_TYPE_ID[kind];
  const lines = readDocLines(details).filter((l) => docLineKobo(l) > 0);
  const whtRatePct = (WHT_RATE_OPTIONS.includes(details.whtRatePct as (typeof WHT_RATE_OPTIONS)[number])
    ? Number(details.whtRatePct)
    : 0) as 0 | 2 | 5 | 10;
  const vatEnabled = details.vatEnabled !== "false";
  const narration = details.memo?.trim() || template.name;
  const lineItems = lines.map((l, i) => ({
    id: `l${i + 1}`,
    description: l.description.trim() || narration,
    accountCode: l.accountCode.trim(),
    quantity: Number(l.quantity),
    unitPriceNgn: (lineAmountKobo(l.unitPrice) ?? 0) / 100,
    vatApplicable: l.vatApplicable,
  }));
  const totals = computeRecordTotals({ typeId, reference, date: runDate, vatEnabled, whtRatePct, lineItems });
  const days = paymentTermsDays(details.paymentTerms) ?? 0;
  return {
    id: `tx-${typeId}-${template.id}-${runDate}`,
    typeId,
    reference,
    counterparty: party?.name ?? details.partyName ?? "",
    ...(party ? { counterpartyId: party.id } : {}),
    date: runDate,
    dueDate: addDays(runDate, days),
    status: "Open",
    vatEnabled,
    amountNgn: totals.grandTotal,
    vatAmountNgn: totals.vatAmount,
    whtRatePct,
    whtAmountNgn: totals.whtAmount,
    paymentMethod: kind === "invoice" ? "On account (invoice)" : "On account (bill)",
    bankOrGlAccount: `Recurring ${template.code}`,
    memo: `${narration} (recurring ${template.code}, run ${runDate})`,
    lineItems,
    details: {
      memorizedTemplateId: template.id,
      memorizedRunDate: runDate,
      ...(details.paymentTerms ? { paymentTerms: details.paymentTerms } : {}),
      ...(kind === "bill" && party?.details?.tinNumber ? { vendorTin: party.details.tinNumber } : {}),
    },
  };
}

/** Subtotal, VAT, WHT and total of one run, from the same rules the ledger posts with. */
export function memorizedDocumentTotals(details: Readonly<Record<string, string>>) {
  const doc = buildMemorizedDocument({ id: "preview", code: "", name: "", details }, "2000-01-01", "");
  return computeRecordTotals(doc);
}

/** Problems that stop a recurring invoice or bill being saved. */
export function validateMemorizedDocument(
  details: Readonly<Record<string, string>>,
  records: readonly AdminRecord[],
): string[] {
  const errors: string[] = [];
  const kind = memorizedKind(details) === "bill" ? "bill" : "invoice";
  const who = kind === "invoice" ? "customer" : "vendor";
  const party = memorizedParty(details, records);
  if (!details.partyId?.trim()) errors.push(`Pick the ${who}.`);
  else if (!party) errors.push(`The ${who} "${details.partyName ?? details.partyId}" no longer exists. Pick another.`);
  else if (!party.isActive) errors.push(`${party.name} is Inactive: make them Active, or pick another ${who}.`);
  else if (!canTransactWith(party, DOCUMENT_TYPE_ID[kind])) {
    errors.push(`${party.name} is still a prospect: turn off Prospect before invoicing them.`);
  }
  if (!WHT_RATE_OPTIONS.includes((details.whtRatePct ?? "0") as (typeof WHT_RATE_OPTIONS)[number])) {
    errors.push("WHT must be 0%, 2%, 5% or 10%.");
  }
  const allowed = new Map(documentAccountChoices(kind, records).map((a) => [a.code, a]));
  const lines = readDocLines(details).filter((l) => l.description.trim() || l.accountCode.trim() || l.unitPrice.trim());
  if (lines.length === 0) errors.push("Add at least one line with a price.");
  lines.forEach((l, i) => {
    const n = i + 1;
    const q = Number(l.quantity);
    const p = lineAmountKobo(l.unitPrice);
    if (!l.description.trim()) errors.push(`Line ${n}: enter a description (it prints on the ${kind}).`);
    if (!Number.isFinite(q) || q <= 0) errors.push(`Line ${n}: quantity must be above 0.`);
    if (p === null) errors.push(`Line ${n}: price must be a number with at most 2 decimals (kobo).`);
    else if (p <= 0) errors.push(`Line ${n}: enter a price above ₦0.`);
    const code = codeOf(l.accountCode);
    if (!l.accountCode.trim()) errors.push(`Line ${n}: pick ${kind === "invoice" ? "an income" : "an expense"} account.`);
    else if (!allowed.has(code)) {
      errors.push(`Line ${n}: "${l.accountCode}" isn't ${kind === "invoice" ? "an active income" : "an active expense, stock or fixed-asset"} account.`);
    }
  });
  return errors;
}
