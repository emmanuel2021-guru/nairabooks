"use client";

/**
 * Posts the due runs of a recurring entry. A journal template posts General Journals; a
 * recurring sales invoice or vendor bill posts real invoices / bills, so receivables,
 * payables, VAT and WHT post as they do for a typed document. Every run is sent to the ledger
 * through `/api/transactions`, so the server's checks (chart, control accounts, closed
 * periods) apply. Before an invoice or bill posts, the same checks the transaction editor
 * makes are run: the party is active and not a prospect, the customer isn't on credit hold,
 * and no spending budget set to block is exceeded. The next run date only moves past runs
 * that really posted.
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { loadAdminRecords, peekCompanyFiscalStartMonth, upsertAdminRecord } from "@/components/admin/admin-store";
import {
  buildMemorizedDocument,
  buildMemorizedJournal,
  dueRunDates,
  memorizedAmountLabel,
  memorizedKind,
  memorizedParty,
  memorizedSummary,
  nextRunAfter,
  runDayOf,
  validateMemorizedTemplate,
  type MemorizedDocument,
  type MemorizedJournal,
} from "@/components/admin/memorized-rules";
import { checkCustomerCredit } from "@/components/admin/party-rules";
import { livePartyBalance } from "@/components/admin/party-balances";
import { checkPostingAgainstBudgets } from "@/components/admin/budget-actuals";
import { fiscalStartIndex } from "@/components/admin/budget-rules";
import { draftLedgerMovements, postedLedgerMovements } from "@/components/reports/ledger-report-rows";
import { flushRecordPushes } from "@/components/records/records-sync";
import {
  deleteTransaction,
  findTransactionById,
  loadTransactions,
  upsertTransaction,
} from "@/components/transactions/transactions-store";
import { getNextTransactionReference } from "@/lib/numbering-service";

export type MemorizedRunRecord = MemorizedJournal | MemorizedDocument;

export interface MemorizedPostResult {
  readonly posted: readonly { readonly reference: string; readonly date: string }[];
  readonly error?: string;
  /** Things posted anyway that someone should look at (credit limit, budget alert). */
  readonly warnings: readonly string[];
  readonly template: AdminRecord;
}

type Poster = (record: MemorizedRunRecord) => Promise<
  { readonly ok: true; readonly voucherId: string; readonly voucherNumber: string } | { readonly ok: false; readonly message: string }
>;

/** Send one run to the ledger, as the transaction editor does. */
export const postRunToLedger: Poster = async (record) => {
  try {
    const res = await fetch("/api/transactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...record, vatEnabled: "vatEnabled" in record ? record.vatEnabled : false }),
    });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.ok && data?.posted === true) {
      return { ok: true, voucherId: String(data.voucherId ?? ""), voucherNumber: String(data.voucherNumber ?? "") };
    }
    const message = typeof data?.message === "string" ? data.message : res.ok ? "the ledger did not post it" : `HTTP ${res.status}`;
    return { ok: false, message };
  } catch {
    return { ok: false, message: "the ledger could not be reached (check your connection)" };
  }
};

/** Checks an invoice / bill run must pass before it is sent; warnings don't stop it. */
function documentRunChecks(
  doc: MemorizedDocument,
  party: AdminRecord,
): { readonly block?: string; readonly warnings: string[] } {
  const warnings: string[] = [];
  if (doc.typeId === "sales-invoicing") {
    const others = loadTransactions().filter((t) => t.id !== doc.id);
    const before = livePartyBalance(party, others) ?? 0;
    const credit = checkCustomerCredit(party, before, doc.amountNgn - doc.whtAmountNgn);
    if (credit.kind === "hold") return { block: credit.message, warnings };
    if (credit.kind === "over-limit") warnings.push(credit.message);
  }
  const budgets = loadAdminRecords().filter((r) => r.module === "budgets" && r.isActive);
  if (budgets.length > 0) {
    const draft = draftLedgerMovements(doc);
    const issues = checkPostingAgainstBudgets(draft, postedLedgerMovements(doc.id), budgets, {
      startIdx: fiscalStartIndex(peekCompanyFiscalStartMonth()),
      allowBlock: true,
    });
    const blocking = issues.find((i) => i.block);
    if (blocking) return { block: blocking.message, warnings };
    warnings.push(...issues.map((i) => i.message));
  }
  return { warnings };
}

/** Post every run of `template` that is due on `today`, oldest first; stop at the first failure. */
export async function postDueMemorizedRuns(
  template: AdminRecord,
  today: string,
  post: Poster = postRunToLedger,
): Promise<MemorizedPostResult> {
  const details = template.details ?? {};
  const warnings: string[] = [];
  if (!template.isActive) {
    return { posted: [], warnings, error: `${template.name} is Inactive: make it Active to post its runs.`, template };
  }
  const records = loadAdminRecords();
  const problems = validateMemorizedTemplate(details, records);
  if (problems.length > 0) {
    return { posted: [], warnings, error: `${template.name} can't post yet: ${problems[0]}`, template };
  }
  const kind = memorizedKind(details);
  const party = memorizedParty(details, records);
  const typeId = kind === "journal" ? "general-journal" : kind === "invoice" ? "sales-invoicing" : "bills";
  const build = (date: string, reference: string): MemorizedRunRecord =>
    kind === "journal"
      ? buildMemorizedJournal(template, date, reference)
      : buildMemorizedDocument(template, date, reference, party);

  const dates = dueRunDates(details, today);
  const posted: { reference: string; date: string }[] = [];
  let error: string | undefined;
  for (const date of dates) {
    const id = build(date, "").id;
    const existing = findTransactionById(id);
    if (existing?.isPostedToLedger) {
      // Already posted (e.g. from another tab): don't post the same run twice.
      posted.push({ reference: existing.reference, date });
      continue;
    }
    const reference = existing?.reference || getNextTransactionReference(typeId, undefined, Number(date.slice(0, 4)));
    const record = build(date, reference);
    if (record.typeId !== "general-journal" && party) {
      const check = documentRunChecks(record, party);
      if (check.block) {
        error = `Run of ${date} was not posted: ${check.block}`;
        break;
      }
      warnings.push(...check.warnings.map((w) => `${reference}: ${w}`));
    }
    upsertTransaction({ ...record, isPostedToLedger: false });
    const result = await post(record);
    if (!result.ok) {
      deleteTransaction(record.id); // nothing half-posted is left behind; the run stays due
      error = `Run of ${date} was not posted: ${result.message}.`;
      break;
    }
    upsertTransaction({ ...record, voucherId: result.voucherId, voucherNumber: result.voucherNumber, isPostedToLedger: true });
    posted.push({ reference, date });
  }

  if (posted.length === 0) return { posted, warnings, error, template };
  const last = posted[posted.length - 1]!;
  const runDay = runDayOf(details);
  const nextDetails = {
    ...details,
    ...(party ? { partyName: party.name } : {}),
    runDay: String(runDay),
    nextRunDate: nextRunAfter(last.date, details.frequency ?? "Monthly", runDay),
    lastPostedDate: last.date,
    lastPostedRef: last.reference,
  };
  const updated: AdminRecord = {
    ...template,
    details: nextDetails,
    primaryMetricValue: memorizedAmountLabel(nextDetails),
    contactOrNote: memorizedSummary(nextDetails, template.isActive),
  };
  upsertAdminRecord(updated);
  flushRecordPushes();
  return { posted, warnings, error, template: updated };
}

/** Active templates with at least one run due on `today`. */
export function dueMemorizedTemplates(
  records: readonly AdminRecord[],
  today: string,
): readonly { readonly template: AdminRecord; readonly runs: number }[] {
  return records
    .filter((r) => r.module === "memorized" && r.isActive)
    .map((template) => ({ template, runs: dueRunDates(template.details ?? {}, today).length }))
    .filter((d) => d.runs > 0);
}
