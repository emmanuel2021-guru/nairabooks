"use client";

/**
 * A General Journal on one page: start from a template, the lines with their debits and credits,
 * the totals row with "Fill the difference", lines pasted from Excel, the automatic reversal and
 * notes. On a phone each line stacks into its own card. useJournalEditor.ts feeds this;
 * journal-rules.ts holds the rules.
 */
import React, { useId, useRef, useState } from "react";
import Link from "next/link";
import { ClipboardPaste, Copy, Plus, Repeat, Scale, Trash2 } from "lucide-react";
import { DateField } from "@/components/transactions/DateField";
import { JournalAccountField } from "@/components/transactions/JournalAccountField";
import { MoneyInput } from "@/components/transactions/MoneyInput";
import { JOURNAL_TEMPLATES, balanceText, isBlankJournalLine, withAmount } from "@/components/transactions/journal-rules";
import { BUTTON, FIELD, LABEL, PANEL, PayrollApprovalNote, displayDate } from "@/components/transactions/payroll-panel-parts";
import { formatNaira } from "@/components/transactions/transactions-data";
import type { JournalPanelProps } from "@/components/transactions/useJournalEditor";
import { parseAccountCode } from "@/lib/posting-rules";

const NOTICE = "rounded-2xl border border-warning/40 bg-warningSoft px-4 py-3 text-sm text-ink";
const BOX = "min-h-[44px] w-full rounded-[10px] border border-borderInteractive bg-surface px-2.5 text-sm text-ink disabled:bg-surfaceAlt md:min-h-[40px]";
const CELL = "block p-0 md:table-cell md:px-2 md:py-2 md:align-top";
const SMALL = "mb-1 block text-xs font-semibold text-mutedInk md:hidden";
const HEAD = "px-2 py-2.5";

export function JournalPanel(p: JournalPanelProps) {
  const uid = useId();
  const [pasting, setPasting] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteResult, setPasteResult] = useState<{ readonly added: number; readonly problems: readonly string[] } | null>(null);
  const [minusLine, setMinusLine] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const showJobs = p.jobs.length > 0;
  const { debitNgn, creditNgn, differenceNgn, balanced } = p.totals;
  const add = (text: string) => {
    const result = p.onPaste(text);
    setPasteResult(result);
    if (result.added > 0) {
      setPasteText("");
      setPasting(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="journal-panel">
      <PayrollApprovalNote {...p.approval} nobody="It isn't in the books" />
      {p.copiedFrom && (
        <p role="note" data-testid="journal-copied-from" className={`${PANEL} text-sm text-ink`}>
          Copied from {p.copiedFrom}. Check the date and amounts, then post.
        </p>
      )}
      {p.reversalOf && (
        <p role="note" data-testid="journal-reversal-of" className={`${PANEL} text-sm text-ink`}>
          This reverses{" "}
          <Link href={`/transactions/general-journal/${encodeURIComponent(p.reversalOf.id)}`} className="font-semibold underline underline-offset-2">
            {p.reversalOf.reference}
          </Link>
          .
        </p>
      )}

      {p.saved && (
        <div className="flex flex-wrap gap-2">
          <Link href={`/transactions/general-journal/new?copyFrom=${encodeURIComponent(p.recordId)}`} className={BUTTON}>
            <Copy className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
            <span>Copy to a new journal</span>
          </Link>
          <Link
            href={`/admin/memorized/new?fromJournal=${encodeURIComponent(p.recordId)}`}
            title="Opens a new recurring entry in Admin with these lines, to pick how often it repeats"
            className={BUTTON}
          >
            <Repeat className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
            <span>Make it recurring</span>
          </Link>
        </div>
      )}

      {!p.locked && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${uid}-template`} className={LABEL}>Start from a template (optional)</label>
            <select id={`${uid}-template`} value="" onChange={(e) => p.onTemplate(e.target.value)} className={FIELD}>
              <option value="">Pick a common journal</option>
              {JOURNAL_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
            {p.templateHint && <p role="status" className="mt-1 text-xs text-mutedInk">{p.templateHint}</p>}
          </div>
          <div className="flex items-end">
            <button type="button" aria-expanded={pasting} onClick={() => setPasting((v) => !v)} className={BUTTON}>
              <ClipboardPaste className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
              <span>Add lines from Excel</span>
            </button>
          </div>
        </div>
      )}

      {p.pendingTemplate && (
        <div role="alert" className={NOTICE} data-testid="replace-with-template">
          <p className="font-semibold">Using “{p.pendingTemplate.label}” replaces what you typed.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => p.onPendingTemplate(true)} className={BUTTON}>Use the template</button>
            <button type="button" onClick={() => p.onPendingTemplate(false)} className={BUTTON}>Keep what I typed</button>
          </div>
        </div>
      )}

      {pasting && !p.locked && (
        <section aria-labelledby={`${uid}-paste`} className={PANEL} data-testid="journal-paste">
          <h2 id={`${uid}-paste`} className="text-sm font-semibold text-ink">Add lines from Excel</h2>
          <label htmlFor={`${uid}-paste-text`} className="mt-1 block text-xs text-mutedInk">
            Copy the rows in Excel and paste them here: account, description, debit, credit. A heading row is fine.
          </label>
          <textarea
            id={`${uid}-paste-text`}
            rows={5}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            className={`${FIELD} py-2 font-mono text-xs`}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={!pasteText.trim()} onClick={() => add(pasteText)} className={BUTTON}>Add these lines</button>
            <button type="button" onClick={() => fileRef.current?.click()} className={BUTTON}>Choose a CSV file</button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.txt,text/csv,text/plain"
              aria-label="CSV file of journal lines"
              className="sr-only"
              tabIndex={-1}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                if (file.size > 1_000_000) {
                  setPasteResult({ added: 0, problems: ["That file is over 1 MB. Save only the journal's rows as CSV and try again."] });
                  return;
                }
                const reader = new FileReader();
                reader.onload = () => add(String(reader.result ?? ""));
                reader.onerror = () => setPasteResult({ added: 0, problems: ["The file couldn't be read."] });
                reader.readAsText(file);
              }}
            />
          </div>
        </section>
      )}
      {pasteResult && !p.locked && (
        <div role="status" data-testid="journal-paste-result" className={pasteResult.problems.length > 0 ? NOTICE : `${PANEL} text-sm text-ink`}>
          <p className="font-semibold">{pasteResult.added === 0 ? "No lines were added." : `Added ${pasteResult.added} line${pasteResult.added === 1 ? "" : "s"}.`}</p>
          {pasteResult.problems.length > 0 && (
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
              {pasteResult.problems.slice(0, 8).map((m) => <li key={m}>{m}</li>)}
              {pasteResult.problems.length > 8 && <li>And {pasteResult.problems.length - 8} more.</li>}
            </ul>
          )}
        </div>
      )}

      <section aria-labelledby={`${uid}-lines`} data-enter-lines="">
        <h2 id={`${uid}-lines`} className="text-sm font-semibold text-ink">Lines</h2>
        <div className="mt-2 rounded-2xl border border-borderSubtle">
          <table className="block w-full border-collapse text-left text-sm md:table md:table-fixed">
            <thead className="hidden border-b border-borderSubtle bg-surfaceAlt text-xs font-semibold text-mutedInk md:table-header-group">
              <tr>
                <th scope="col" className={`${HEAD} pl-3`}>Account and description</th>
                {showJobs && <th scope="col" className={`${HEAD} w-[22%]`}>Job</th>}
                <th scope="col" className={`${HEAD} w-28 text-right`}>Debit (₦)</th>
                <th scope="col" className={`${HEAD} w-28 text-right`}>Credit (₦)</th>
                <th scope="col" className="w-12"><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody className="block divide-y divide-borderSubtle md:table-row-group">
              {p.lines.map((line, i) => {
                const n = i + 1;
                const code = parseAccountCode(line.accountCode);
                return (
                  <tr
                    key={line.id}
                    data-enter-row=""
                    data-enter-blank={isBlankJournalLine(line) ? "" : undefined}
                    className="grid grid-cols-2 gap-3 p-3 md:table-row md:p-0"
                  >
                    <td className={`${CELL} col-span-2 md:pl-3`}>
                      <span className={SMALL} aria-hidden="true">Line {n}: account</span>
                      <JournalAccountField
                        id={`${uid}-account-${line.id}`}
                        aria-label={`Line ${n} account`}
                        value={line.accountCode}
                        options={p.options}
                        balances={p.balances}
                        onPick={(accountCode) => p.onLine(i, (l) => ({ ...l, accountCode }))}
                        className={`${BOX} font-medium`}
                      />
                      {code && !p.locked && (
                        <p className="mt-1 text-xs tabular-nums text-mutedInk"><span className="block text-inkBody">{line.accountCode}</span>Balance now: {balanceText(p.balances.get(code))}</p>
                      )}
                      <span className={`${SMALL} mt-3`} aria-hidden="true">Description</span>
                      <input
                        type="text"
                        aria-label={`Line ${n} description`}
                        value={line.description}
                        placeholder="Description (optional)"
                        onChange={(e) => p.onLine(i, (l) => ({ ...l, description: e.target.value }))}
                        className={`${BOX} md:mt-2`}
                      />
                    </td>
                    {showJobs && (
                      <td className={`${CELL} col-span-2`}>
                        <span className={SMALL} aria-hidden="true">Job</span>
                        <select
                          aria-label={`Line ${n} job`}
                          value={line.jobId ? `${line.jobId}${line.jobPhaseId ? `|${line.jobPhaseId}` : ""}` : ""}
                          onChange={(e) => {
                            const [jobId, jobPhaseId] = e.target.value.split("|");
                            p.onLine(i, ({ jobId: _j, jobPhaseId: _p, ...l }) => ({ ...l, ...(jobId ? { jobId } : {}), ...(jobPhaseId ? { jobPhaseId } : {}) }));
                          }}
                          className={BOX}
                        >
                          <option value="">No job</option>
                          {line.jobId && !p.jobs.some((j) => j.value === line.jobId) && <option value={line.jobId}>Job no longer available</option>}
                          {p.jobs.map((j) => <option key={j.value} value={j.value}>{j.label}</option>)}
                        </select>
                      </td>
                    )}
                    {(["debit", "credit"] as const).map((side) => (
                      <td key={side} className={CELL}>
                        <span className={SMALL} aria-hidden="true">{side === "debit" ? "Debit (₦)" : "Credit (₦)"}</span>
                        <MoneyInput
                          aria-label={`Line ${n} ${side}`}
                          value={(side === "debit" ? line.debitNgn : line.creditNgn) ?? 0}
                          onValueChange={(amount) => {
                            setMinusLine(null);
                            p.onLine(i, (l) => withAmount(l, side, amount));
                          }}
                          onRefusedMinus={() => setMinusLine(n)}
                          className={`${BOX} text-right font-semibold tabular-nums`}
                        />
                      </td>
                    ))}
                    <td className={`${CELL} col-span-2 text-right md:px-1`}>
                      {!p.locked && (
                        <button
                          type="button"
                          onClick={() => p.onRemoveLine(i)}
                          aria-label={`Remove line ${n}`}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-3 text-xs text-mutedInk hover:bg-destructiveSoft hover:text-destructiveSoftInk md:min-h-[40px]"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                          <span className="md:hidden">Remove line {n}</span>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div data-testid="journal-totals" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-b-2xl border-t border-borderSubtle bg-surfaceAlt px-3 py-3">
            {!p.locked ? (
              <button type="button" data-enter-add="" onClick={p.onAddLine} className={BUTTON}>
                <Plus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                <span>Add line</span>
              </button>
            ) : <span />}
            <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm tabular-nums">
              <div className="flex gap-2"><dt className="text-mutedInk">Total debit</dt><dd className="font-semibold text-ink">{formatNaira(debitNgn)}</dd></div>
              <div className="flex gap-2"><dt className="text-mutedInk">Total credit</dt><dd className="font-semibold text-ink">{formatNaira(creditNgn)}</dd></div>
            </dl>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3" aria-live="polite">
          {(debitNgn > 0 || creditNgn > 0) && (
            <p
              data-testid="journal-balance"
              className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold ${balanced ? "border-positive/30 bg-positiveSoft text-positiveSoftInk" : "border-warning/30 bg-warningSoft text-warningSoftInk"}`}
            >
              <Scale className="h-3.5 w-3.5" aria-hidden="true" />
              {balanced ? "Debits and credits match" : `${formatNaira(Math.abs(differenceNgn))} more ${differenceNgn > 0 ? "credit" : "debit"} needed`}
            </p>
          )}
          {!balanced && differenceNgn !== 0 && !p.locked && (
            <button type="button" onClick={p.onFillDifference} className={BUTTON}>Fill the difference</button>
          )}
        </div>
        {minusLine !== null && !p.locked && (
          <p role="status" className="mt-2 text-xs font-medium text-ink">
            Line {minusLine}: amounts can&apos;t be negative. To go the other way, put the amount in the other column.
          </p>
        )}
      </section>

      {p.protectedLines.length > 0 && (
        <p role="status" data-testid="journal-control-warning" className={NOTICE}>
          {p.protectedLines.map((l) => `line ${l.line} (${l.account})`).join(", ")}: customer receivables, supplier payables and
          stock change only through invoices, bills, payments and stock documents. Pick another account to post this.
        </p>
      )}
      {p.warnings.map((w) => <p key={w} role="status" data-testid="journal-warning" className={NOTICE}>{w}</p>)}

      <section aria-label="Automatic reversal" className={PANEL}>
        {p.reversal ? (
          <p data-testid="journal-reversal" className="text-sm text-ink">
            {p.reversal.status === "Voided" ? "Its reversal was voided: " : `Reverses on ${displayDate(p.reversal.date)}: `}
            <Link href={`/transactions/general-journal/${encodeURIComponent(p.reversal.id)}`} className="font-semibold underline underline-offset-2">
              {p.reversal.reference}
            </Link>
          </p>
        ) : (
          <>
            <label className="flex min-h-[44px] items-center gap-3 text-sm font-medium text-ink">
              <input
                type="checkbox"
                checked={p.reverseOn !== ""}
                onChange={(e) => p.onReverseOn(e.target.checked ? p.suggestedReverseOn : "")}
                className="h-5 w-5 accent-primary"
              />
              Reverse this automatically on a later date
            </label>
            {p.reverseOn !== "" && (
              <div className="mt-2 sm:max-w-xs">
                <label htmlFor={`${uid}-reverse`} className={LABEL}>Reversal date</label>
                <DateField id={`${uid}-reverse`} value={p.reverseOn} onChange={p.onReverseOn} wrapperClassName="mt-1.5" className={FIELD.replace("mt-1.5 ", "")} />
              </div>
            )}
            <p className="mt-1 text-xs text-mutedInk">For a cost you owe but haven&apos;t been billed for: the opposite entry is posted with that date.</p>
          </>
        )}
      </section>

      <div>
        <label htmlFor={`${uid}-memo`} className={LABEL}>Notes (optional)</label>
        <textarea
          id={`${uid}-memo`}
          rows={2}
          value={p.memo}
          onChange={(e) => p.onMemoChange(e.target.value)}
          placeholder="e.g. Agreed with the auditor, 12 December"
          className={`${FIELD} py-2`}
        />
      </div>
    </div>
  );
}
