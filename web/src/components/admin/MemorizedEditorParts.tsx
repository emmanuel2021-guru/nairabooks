"use client";

import React, { useState } from "react";
import { Plus, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { formatNaira } from "@/components/admin/party-rules";
import {
  WHT_RATE_OPTIONS,
  blankDocLine,
  blankMemorizedLine,
  documentAccountChoices,
  documentPartyChoices,
  dueRunDates,
  memorizedDocumentTotals,
  memorizedKind,
  partyDocumentDefaults,
  readDocLines,
  serializeDocLines,
  memorizedAccountChoices,
  memorizedTotals,
  readMemorizedLines,
  serializeMemorizedLines,
  todayInLagos,
  type MemorizedDocLine,
  type MemorizedLine,
} from "@/components/admin/memorized-rules";
import { canTransactWith, paymentTermsDays } from "@/components/admin/party-rules";
import { dueMemorizedTemplates, postDueMemorizedRuns } from "@/components/admin/memorized-posting";

const inputClass =
  "min-h-[40px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20";

/** Balanced debit / credit lines of a recurring journal, saved as JSON in details.journalLines. */
export function MemorizedLinesEditor({
  id,
  details,
  records,
  onChange,
}: {
  readonly id: string;
  readonly details: Readonly<Record<string, string>>;
  readonly records: readonly AdminRecord[];
  readonly onChange: (json: string) => void;
}) {
  const lines = readMemorizedLines(details);
  const choices = memorizedAccountChoices(records);
  const { debitKobo, creditKobo, balanced } = memorizedTotals(lines);
  const diff = debitKobo - creditKobo;

  const write = (next: readonly MemorizedLine[]) => onChange(serializeMemorizedLines(next));
  const update = (i: number, patch: Partial<MemorizedLine>) =>
    write(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <div id={id} role="group" aria-label="Journal lines" className="mt-1.5 space-y-2">
      <div className="hidden grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.6fr)_40px] gap-2 px-1 text-xs font-semibold text-mutedInk sm:grid">
        <span>Account</span>
        <span className="text-right">Debit (₦)</span>
        <span className="text-right">Credit (₦)</span>
        <span>Line memo</span>
        <span className="sr-only">Remove</span>
      </div>
      {lines.map((line, i) => {
        const n = i + 1;
        const unmatched = line.accountCode !== "" && !choices.some((a) => `${a.code} ${a.name}` === line.accountCode);
        return (
          <div
            key={line.id}
            data-testid="memorized-line"
            className="grid gap-2 rounded-xl border border-borderSubtle bg-surface p-2 sm:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.6fr)_40px] sm:border-0 sm:bg-transparent sm:p-0"
          >
            <select
              aria-label={`Line ${n} account`}
              aria-invalid={unmatched || undefined}
              value={line.accountCode}
              onChange={(e) => update(i, { accountCode: e.target.value })}
              className={inputClass}
            >
              <option value="">-- Pick account ({choices.length}) --</option>
              {unmatched && <option value={line.accountCode}>Not usable here: {line.accountCode}</option>}
              {choices.map((a) => (
                <option key={a.id} value={`${a.code} ${a.name}`}>
                  {a.code} — {a.name} ({a.category})
                </option>
              ))}
            </select>
            <input
              aria-label={`Line ${n} debit`}
              inputMode="decimal"
              placeholder="0.00"
              value={line.debit}
              onChange={(e) => update(i, { debit: e.target.value, ...(e.target.value.trim() ? { credit: "" } : {}) })}
              className={`${inputClass} text-right tabular-nums`}
            />
            <input
              aria-label={`Line ${n} credit`}
              inputMode="decimal"
              placeholder="0.00"
              value={line.credit}
              onChange={(e) => update(i, { credit: e.target.value, ...(e.target.value.trim() ? { debit: "" } : {}) })}
              className={`${inputClass} text-right tabular-nums`}
            />
            <input
              aria-label={`Line ${n} memo`}
              placeholder="Optional"
              value={line.memo}
              onChange={(e) => update(i, { memo: e.target.value })}
              className={inputClass}
            />
            <button
              type="button"
              aria-label={`Remove line ${n}`}
              disabled={lines.length <= 2}
              onClick={() => write(lines.filter((_, j) => j !== i))}
              className="inline-flex min-h-[40px] items-center justify-center rounded-xl text-mutedInk hover:bg-surfaceAlt hover:text-ink disabled:opacity-40"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
            {unmatched && (
              <p className="text-xs font-semibold text-destructiveSoftInk sm:col-span-5">
                &quot;{line.accountCode}&quot; isn&apos;t a usable account. Pick one from your chart.
              </p>
            )}
          </div>
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <Button type="button" variant="outline" className="rounded-full" onClick={() => write([...lines, blankMemorizedLine()])}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Add line</span>
        </Button>
        <p
          data-testid="memorized-totals"
          aria-live="polite"
          className={`tabular-nums text-xs font-semibold ${balanced ? "text-positive" : "text-warningSoftInk"}`}
        >
          Total DR {formatNaira(debitKobo / 100)} · Total CR {formatNaira(creditKobo / 100)} ·{" "}
          {balanced ? "Balanced" : debitKobo === 0 && creditKobo === 0 ? "Enter amounts" : `Out by ${formatNaira(Math.abs(diff) / 100)}`}
        </p>
      </div>
      <p className="text-xs text-mutedInk">
        Receivables, payables and stock accounts aren&apos;t offered: post those through invoices, bills and stock documents so
        customer, vendor and item balances stay in step. Retained Earnings only moves at year-end close. For VAT, add the VAT
        account as its own line.
      </p>
    </div>
  );
}

/** Edit page: the template's schedule status and a button to post the runs that are due. */
export function MemorizedPostingPanel({
  saved,
  dirty,
  onPosted,
}: {
  readonly saved: AdminRecord | undefined;
  /** The form has unsaved changes: posting uses the saved template, so ask to save first. */
  readonly dirty: boolean;
  readonly onPosted: (updated: AdminRecord, message: string, error?: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  if (!saved) {
    return (
      <p data-testid="memorized-posting" className="rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3 text-xs text-mutedInk">
        After you create this entry, each run is posted (as a journal, invoice or bill) from its edit page or from the
        Memorized Transactions list when it falls due.
      </p>
    );
  }
  const details = saved.details ?? {};
  const today = todayInLagos();
  const due = saved.isActive ? dueRunDates(details, today) : [];
  const last = details.lastPostedDate ? `${details.lastPostedDate} (${details.lastPostedRef ?? "posted"})` : "Never";

  async function run() {
    if (!saved) return;
    setBusy(true);
    const result = await postDueMemorizedRuns(saved, today);
    setBusy(false);
    const refs = result.posted.map((p) => p.reference).join(", ");
    onPosted(
      result.template,
      result.posted.length > 0
        ? `Posted ${result.posted.length} run${result.posted.length === 1 ? "" : "s"} of ${saved.name} as ${refs}. Next run ${result.template.details?.nextRunDate ?? "—"}.` +
            (result.warnings.length > 0 ? ` Check: ${result.warnings.join(" ")}` : "")
        : "",
      result.error,
    );
  }

  return (
    <div
      data-testid="memorized-posting"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3"
    >
      <dl className="grid grid-cols-3 gap-x-6 gap-y-0.5 text-xs">
        <dt className="text-mutedInk">Next run</dt>
        <dt className="text-mutedInk">Last posted</dt>
        <dt className="text-mutedInk">Due now</dt>
        <dd className="font-semibold text-ink">{saved.isActive ? details.nextRunDate || "—" : "Paused (Inactive)"}</dd>
        <dd className="font-semibold text-ink">{last}</dd>
        <dd className="font-semibold text-ink">{due.length === 0 ? "Nothing due" : `${due.length} run${due.length === 1 ? "" : "s"} (from ${due[0]})`}</dd>
      </dl>
      <Button
        type="button"
        variant="emerald"
        className="rounded-full"
        disabled={busy || dirty || due.length === 0}
        title={dirty ? "Save your changes first: runs post from the saved entry." : undefined}
        onClick={run}
      >
        <Send className="h-4 w-4" aria-hidden="true" />
        <span>{busy ? "Posting…" : due.length > 0 ? `Post ${due.length} due run${due.length === 1 ? "" : "s"}` : "Post due runs"}</span>
      </Button>
      {dirty && (
        <p className="w-full text-xs text-mutedInk">
          You have unsaved changes: save first, because runs post from the saved entry and its schedule.
        </p>
      )}
    </div>
  );
}

/**
 * Memorized Transactions list: how many runs are due across the active templates, and a
 * button that posts them all. Rendered after mount: due dates depend on today and browser data.
 */
export function MemorizedDueBanner({ records }: { readonly records: readonly AdminRecord[] }) {
  const [mounted, setMounted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ readonly ok: string; readonly errors: readonly string[] } | null>(null);
  React.useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  const today = todayInLagos();
  const due = dueMemorizedTemplates(records, today);
  const runs = due.reduce((n, d) => n + d.runs, 0);

  async function postAll() {
    setBusy(true);
    let posted = 0;
    const errors: string[] = [];
    for (const { template } of due) {
      const result = await postDueMemorizedRuns(template, today);
      posted += result.posted.length;
      if (result.error) errors.push(result.error);
      errors.push(...result.warnings);
    }
    setBusy(false);
    setOutcome({ ok: posted > 0 ? `Posted ${posted} recurring entr${posted === 1 ? "y" : "ies"} to the ledger.` : "", errors });
  }

  if (runs === 0 && !outcome) return null;
  return (
    <div
      role="status"
      data-testid="memorized-due-banner"
      className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3 text-xs"
    >
      <div className="space-y-0.5">
        {runs > 0 && (
          <p className="font-semibold text-ink">
            {runs} run{runs === 1 ? "" : "s"} due today across {due.length} recurring entr{due.length === 1 ? "y" : "ies"}.
          </p>
        )}
        {outcome?.ok && <p className="font-semibold text-positive">{outcome.ok}</p>}
        {outcome?.errors.map((e) => (
          <p key={e} className="font-semibold text-destructiveSoftInk">
            {e}
          </p>
        ))}
      </div>
      {runs > 0 && (
        <Button type="button" variant="emerald" className="rounded-full" disabled={busy} onClick={postAll}>
          <Send className="h-4 w-4" aria-hidden="true" />
          <span>{busy ? "Posting…" : `Post ${runs} due run${runs === 1 ? "" : "s"}`}</span>
        </Button>
      )}
    </div>
  );
}

const TERMS_OPTIONS = [
  "Due on Receipt (COD)",
  "Net 7 Days",
  "Net 14 Days",
  "Net 30 Days",
  "Net 60 Days",
  "Advance Retainer",
] as const;

/**
 * Recurring sales invoice / vendor bill: who it is for, terms, VAT, WHT and priced lines.
 * Picking the party brings their payment terms, VAT rule, WHT rate and default account.
 */
export function MemorizedDocumentEditor({
  id,
  details,
  records,
  onUpdate,
}: {
  readonly id: string;
  readonly details: Readonly<Record<string, string>>;
  readonly records: readonly AdminRecord[];
  readonly onUpdate: (key: string, value: string) => void;
}) {
  const kind = memorizedKind(details) === "bill" ? "bill" : "invoice";
  const who = kind === "invoice" ? "Customer" : "Vendor";
  const parties = documentPartyChoices(kind, records);
  const accounts = documentAccountChoices(kind, records);
  const lines = readDocLines(details);
  const totals = memorizedDocumentTotals(details);
  const terms = details.paymentTerms ?? "";
  const termsDays = paymentTermsDays(terms);
  const typeId = kind === "invoice" ? "sales-invoicing" : "bills";
  const partyKnown = !details.partyId || parties.some((p) => p.id === details.partyId);

  const writeLines = (next: readonly MemorizedDocLine[]) => onUpdate("docLines", serializeDocLines(next));
  const updateLine = (i: number, patch: Partial<MemorizedDocLine>) =>
    writeLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  function pickParty(partyId: string) {
    const party = parties.find((p) => p.id === partyId);
    if (!party) {
      onUpdate("partyId", "");
      onUpdate("partyName", "");
      return;
    }
    const defaults = partyDocumentDefaults(kind, party, records);
    for (const [key, value] of Object.entries(defaults)) {
      if (key !== "defaultAccount") onUpdate(key, value);
    }
    if (defaults.defaultAccount) {
      writeLines(lines.map((l) => (l.accountCode ? l : { ...l, accountCode: defaults.defaultAccount! })));
    }
  }

  return (
    <div id={id} role="group" aria-label={`Recurring ${kind} details`} className="mt-1.5 space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-semibold text-ink">
          {who}
          <select
            aria-label={who}
            value={details.partyId ?? ""}
            onChange={(e) => pickParty(e.target.value)}
            className={`${inputClass} mt-1.5`}
          >
            <option value="">-- Pick {who.toLowerCase()} ({parties.length}) --</option>
            {!partyKnown && <option value={details.partyId}>No longer exists: {details.partyName ?? details.partyId}</option>}
            {parties.map((p) => {
              const usable = canTransactWith(p, typeId);
              return (
                <option key={p.id} value={p.id} disabled={!usable && p.id !== details.partyId}>
                  {p.code} — {p.name}
                  {!p.isActive ? " (Inactive)" : !usable ? " (Prospect)" : ""}
                </option>
              );
            })}
          </select>
        </label>
        <label className="block text-xs font-semibold text-ink">
          Payment Terms
          <select
            aria-label="Payment Terms"
            value={terms}
            onChange={(e) => onUpdate("paymentTerms", e.target.value)}
            className={`${inputClass} mt-1.5`}
          >
            <option value="">Due on the {kind} date</option>
            {terms && !(TERMS_OPTIONS as readonly string[]).includes(terms) && <option value={terms}>{terms}</option>}
            {TERMS_OPTIONS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <span className="mt-1 block font-normal text-mutedInk">
            {termsDays === null || termsDays === 0
              ? `Each ${kind} is due on its own date.`
              : `Each ${kind} is due ${termsDays} days after its date.`}
          </span>
        </label>
        <label className="flex min-h-[40px] items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            aria-label="Charge 7.5% VAT"
            checked={details.vatEnabled !== "false"}
            onChange={(e) => onUpdate("vatEnabled", String(e.target.checked))}
            className="h-4 w-4 accent-current"
          />
          {kind === "invoice" ? "Charge 7.5% output VAT" : "Vendor charges 7.5% VAT (input VAT)"}
        </label>
        <label className="block text-xs font-semibold text-ink">
          {kind === "invoice" ? "WHT deducted by customer" : "WHT withheld from vendor"}
          <select
            aria-label="WHT rate"
            value={details.whtRatePct ?? "0"}
            onChange={(e) => onUpdate("whtRatePct", e.target.value)}
            className={`${inputClass} mt-1.5`}
          >
            {WHT_RATE_OPTIONS.map((r) => (
              <option key={r} value={r}>
                {r === "0" ? "None (0%)" : `${r}%`}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="hidden grid-cols-[minmax(0,1.8fr)_minmax(0,1.8fr)_70px_minmax(0,1fr)_56px_40px] gap-2 px-1 text-xs font-semibold text-mutedInk sm:grid">
        <span>Description</span>
        <span>{kind === "invoice" ? "Income account" : "Expense account"}</span>
        <span className="text-right">Qty</span>
        <span className="text-right">Unit price (₦)</span>
        <span className="text-center">VAT</span>
        <span className="sr-only">Remove</span>
      </div>
      {lines.map((line, i) => {
        const n = i + 1;
        const unmatched = line.accountCode !== "" && !accounts.some((a) => `${a.code} ${a.name}` === line.accountCode);
        return (
          <div
            key={line.id}
            data-testid="memorized-doc-line"
            className="grid gap-2 rounded-xl border border-borderSubtle bg-surface p-2 sm:grid-cols-[minmax(0,1.8fr)_minmax(0,1.8fr)_70px_minmax(0,1fr)_56px_40px] sm:border-0 sm:bg-transparent sm:p-0"
          >
            <input
              aria-label={`Line ${n} description`}
              placeholder={kind === "invoice" ? "e.g. Monthly retainer — December" : "e.g. Office rent — December"}
              value={line.description}
              onChange={(e) => updateLine(i, { description: e.target.value })}
              className={inputClass}
            />
            <select
              aria-label={`Line ${n} account`}
              aria-invalid={unmatched || undefined}
              value={line.accountCode}
              onChange={(e) => updateLine(i, { accountCode: e.target.value })}
              className={inputClass}
            >
              <option value="">-- Pick account ({accounts.length}) --</option>
              {unmatched && <option value={line.accountCode}>Not usable here: {line.accountCode}</option>}
              {accounts.map((a) => (
                <option key={a.id} value={`${a.code} ${a.name}`}>
                  {a.code} — {a.name}
                </option>
              ))}
            </select>
            <input
              aria-label={`Line ${n} quantity`}
              inputMode="decimal"
              value={line.quantity}
              onChange={(e) => updateLine(i, { quantity: e.target.value })}
              className={`${inputClass} text-right tabular-nums`}
            />
            <input
              aria-label={`Line ${n} unit price`}
              inputMode="decimal"
              placeholder="0.00"
              value={line.unitPrice}
              onChange={(e) => updateLine(i, { unitPrice: e.target.value })}
              className={`${inputClass} text-right tabular-nums`}
            />
            <label className="flex min-h-[40px] items-center justify-center">
              <input
                type="checkbox"
                aria-label={`Line ${n} VAT applies`}
                checked={line.vatApplicable}
                onChange={(e) => updateLine(i, { vatApplicable: e.target.checked })}
                className="h-4 w-4 accent-current"
              />
            </label>
            <button
              type="button"
              aria-label={`Remove line ${n}`}
              disabled={lines.length <= 1}
              onClick={() => writeLines(lines.filter((_, j) => j !== i))}
              className="inline-flex min-h-[40px] items-center justify-center rounded-xl text-mutedInk hover:bg-surfaceAlt hover:text-ink disabled:opacity-40"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        );
      })}
      <div className="flex flex-wrap items-start justify-between gap-3 pt-1">
        <Button
          type="button"
          variant="outline"
          className="rounded-full"
          onClick={() => {
            const fallback = lines.find((l) => l.accountCode)?.accountCode ?? "";
            writeLines([...lines, blankDocLine(fallback)]);
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Add line</span>
        </Button>
        <dl data-testid="memorized-doc-totals" className="grid grid-cols-[auto_auto] gap-x-6 text-xs tabular-nums">
          <dt className="text-mutedInk">Subtotal</dt>
          <dd className="text-right font-semibold text-ink">{formatNaira(totals.subtotal)}</dd>
          <dt className="text-mutedInk">VAT 7.5%</dt>
          <dd className="text-right font-semibold text-ink">{formatNaira(totals.vatAmount)}</dd>
          <dt className="text-mutedInk">{kind === "invoice" ? "Invoice total" : "Bill total"}</dt>
          <dd className="text-right font-semibold text-ink">{formatNaira(totals.grandTotal)}</dd>
          {totals.whtAmount > 0 && (
            <>
              <dt className="text-mutedInk">Less WHT</dt>
              <dd className="text-right font-semibold text-ink">−{formatNaira(totals.whtAmount)}</dd>
              <dt className="text-mutedInk">{kind === "invoice" ? "Customer pays" : "You pay the vendor"}</dt>
              <dd className="text-right font-semibold text-ink">{formatNaira(totals.grandTotal - totals.whtAmount)}</dd>
            </>
          )}
        </dl>
      </div>
      <p className="text-xs text-mutedInk">
        {kind === "invoice"
          ? "Each run posts a sales invoice: Dr trade receivables (less WHT, which goes to WHT credit notes), Cr income and output VAT. The customer's credit hold and budgets are checked before it posts."
          : "Each run posts a vendor bill: Dr expense (and input VAT), Cr trade payables (less WHT, which is owed to NRS). Spending budgets are checked before it posts."}
      </p>
    </div>
  );
}
