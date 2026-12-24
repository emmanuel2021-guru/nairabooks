"use client";

/**
 * Voiding a cheque (blueprint flag `chequeVoid`): pick the cheque (stale ones first), see what
 * it was, choose the void date and say why, check the entry that takes it out of the books, then
 * once posted write a replacement or print the void voucher. State: useChequeVoidEditor.ts;
 * rules: cheque-void-rules.ts.
 */
import React from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Clock, FileText, Info, PenLine, Printer, Search } from "lucide-react";
import { formatNaira } from "@/components/transactions/transactions-data";
import { displayDate } from "@/components/transactions/invoice-rules";
import type { ChequeVoidPanelProps } from "@/components/transactions/useChequeVoidEditor";
import type { VoidableCheque } from "@/components/transactions/cheque-void-rules";

const FIELD =
  "mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink disabled:bg-surfaceAlt";
const NOTE = "flex items-start gap-2 rounded-xl border px-3 py-2 text-xs";
const SECONDARY =
  "inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-surfaceAlt";

function chequeLabel(c: VoidableCheque): string {
  return `${c.chequeNumber ? `Cheque ${c.chequeNumber}` : c.reference} to ${c.payee}, ${formatNaira(c.amountNgn)}, ${displayDate(c.date)}`;
}

function ChequeRow({ c, onPick, disabled }: { readonly c: VoidableCheque; readonly onPick: (id: string) => void; readonly disabled: boolean }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-ink">
          {c.chequeNumber ? `Cheque ${c.chequeNumber}` : c.reference}
          <span className="font-normal text-mutedInk"> · {c.payee}</span>
        </p>
        <p className="text-xs text-mutedInk">
          {c.reference} · {displayDate(c.date)}
          {c.bank ? ` · ${c.bank}` : ""}
          {c.stale ? (
            <span className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-warningSoft px-2 py-0.5 font-semibold text-warningSoftInk">
              <Clock className="h-3 w-3" aria-hidden="true" />
              Stale
            </span>
          ) : null}
        </p>
      </div>
      <div className="flex items-center gap-3">
        <span className="tabular-nums text-sm font-semibold text-ink">{formatNaira(c.amountNgn)}</span>
        <button
          type="button"
          onClick={() => onPick(c.id)}
          disabled={disabled}
          aria-label={`Void ${chequeLabel(c)}`}
          className="inline-flex min-h-[44px] items-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground transition hover:bg-primaryHover disabled:opacity-50"
        >
          Void this
        </button>
      </div>
    </li>
  );
}

function ChequePicker(p: ChequeVoidPanelProps) {
  if (p.loading) return <p className="text-sm text-mutedInk">Loading your cheques…</p>;
  if (p.cheques.length === 0) {
    return (
      <p data-testid="void-no-cheques" className={`${NOTE} border-borderSubtle bg-surfaceAlt text-ink`}>
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-mutedInk" aria-hidden="true" />
        <span>
          There are no uncleared cheques to void. A cheque is written in <Link className="underline underline-offset-2" href="/transactions/write-checks/new">Pay for something now</Link>{" "}
          or paid to a supplier in <Link className="underline underline-offset-2" href="/transactions/payments/new">Pay a supplier&apos;s bill</Link>.
          A cheque that has cleared the bank can&apos;t be voided.
        </span>
      </p>
    );
  }
  return (
    <div className="space-y-4">
      {p.stale.length > 0 && (
        <section
          aria-labelledby="void-stale-title"
          data-testid="void-stale-cheques"
          className="rounded-2xl border border-warning/40 bg-warningSoft"
        >
          <div className="flex items-start gap-2 px-4 pt-3">
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-warningSoftInk" aria-hidden="true" />
            <div>
              <h2 id="void-stale-title" className="text-sm font-semibold text-ink">
                {p.stale.length} stale cheque{p.stale.length === 1 ? "" : "s"} (6 months or older)
              </h2>
              <p className="text-xs text-ink">
                Banks won&apos;t pay a cheque this old. Void it so the money shows in your bank balance again.
              </p>
            </div>
          </div>
          <ul className="mt-2 divide-y divide-warning/30">
            {p.stale.map((c) => (
              <ChequeRow key={c.id} c={c} onPick={p.onPick} disabled={p.locked} />
            ))}
          </ul>
        </section>
      )}

      <div>
        <label htmlFor="void-cheque-search" className="block text-xs font-semibold text-ink">
          Cheque to void
        </label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 mt-[3px] h-4 w-4 -translate-y-1/2 text-mutedInk" aria-hidden="true" />
          <input
            id="void-cheque-search"
            type="search"
            value={p.query}
            onChange={(e) => p.onQueryChange(e.target.value)}
            placeholder="Cheque number, payee, reference or amount"
            aria-describedby="void-cheque-search-hint"
            className={`${FIELD} pl-9`}
          />
        </div>
        <p id="void-cheque-search-hint" className="mt-1 text-xs text-mutedInk">
          {p.cheques.length} uncleared cheque{p.cheques.length === 1 ? "" : "s"}, oldest first
          {p.stale.length > 0 && !p.query.trim() ? " (stale ones are listed above)" : ""}.
        </p>
      </div>
      {p.matches.length === 0 ? (
        p.query.trim() ? <p className="text-sm text-mutedInk">No cheque matches &ldquo;{p.query}&rdquo;.</p> : null
      ) : (
        <ul aria-label="Uncleared cheques" data-testid="void-cheque-list" className="max-h-80 divide-y divide-borderSubtle overflow-y-auto rounded-2xl border border-borderSubtle">
          {p.matches.map((c) => (
            <ChequeRow key={c.id} c={c} onPick={p.onPick} disabled={p.locked} />
          ))}
        </ul>
      )}
    </div>
  );
}

function PickedCheque(p: ChequeVoidPanelProps & { readonly picked: VoidableCheque }) {
  const c = p.picked;
  const editable = !p.locked && (p.mode === "create" || p.status === "Draft");
  return (
    <section aria-labelledby="void-picked-title" data-testid="void-picked-cheque" className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 id="void-picked-title" className="text-sm font-semibold text-ink">
          {c.chequeNumber ? `Cheque ${c.chequeNumber}` : c.reference} to {c.payee}
        </h2>
        <div className="flex flex-wrap gap-2">
          {p.chequeHref && (
            <Link href={p.chequeHref} className={SECONDARY} aria-label={`Open ${c.reference}`}>
              <FileText className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
              Open {c.reference}
            </Link>
          )}
          {editable && (
            <button type="button" onClick={p.onClear} className={SECONDARY}>
              Choose a different cheque
            </button>
          )}
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
        <div>
          <dt className="text-mutedInk">Written on</dt>
          <dd className="mt-0.5 text-sm font-semibold text-ink">{displayDate(c.date)}</dd>
        </div>
        <div>
          <dt className="text-mutedInk">Drawn on</dt>
          <dd className="mt-0.5 text-sm font-semibold text-ink">{c.bank || "Your usual bank"}</dd>
        </div>
        <div>
          <dt className="text-mutedInk">Its entry</dt>
          <dd className="mt-0.5 text-sm font-semibold text-ink">{p.originalVoucherNumber || c.reference}</dd>
        </div>
        <div>
          <dt className="text-mutedInk">Back into the bank</dt>
          <dd className="mt-0.5 tabular-nums text-sm font-bold text-ink">{formatNaira(c.amountNgn)}</dd>
        </div>
      </dl>
      {c.stale && editable && (
        <p className="mt-3 text-xs font-semibold text-warningSoftInk">This cheque is stale: it is 6 months old or more.</p>
      )}
    </section>
  );
}

function VoidDateNote(p: ChequeVoidPanelProps) {
  if (!p.advice || !p.picked) return null;
  if (p.advice.chequeYearClosed) {
    return (
      <p data-testid="void-date-note" className={`${NOTE} border-borderSubtle bg-surfaceAlt text-ink`}>
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-mutedInk" aria-hidden="true" />
        <span>The cheque&apos;s financial year is closed, so the void is dated in an open year and the cheque comes out of the books then.</span>
      </p>
    );
  }
  const onChequeDate = p.date === p.picked.date;
  return (
    <div data-testid="void-date-note" className={`${NOTE} flex-wrap items-center justify-between border-borderSubtle bg-surfaceAlt text-ink`}>
      <span className="inline-flex items-start gap-2">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-mutedInk" aria-hidden="true" />
        <span>
          {onChequeDate
            ? "Dated the same day as the cheque: it comes out of the books as if it was never written."
            : "Dated the day you void it. If the leaf was spoiled the day it was written, use the cheque's date instead."}
        </span>
      </span>
      {p.advice.canUseChequeDate && !onChequeDate ? (
        <button type="button" onClick={() => p.onUseDate(p.picked!.date)} className={SECONDARY}>
          Use the cheque&apos;s date ({displayDate(p.picked.date)})
        </button>
      ) : onChequeDate && p.date !== p.today ? (
        <button type="button" onClick={() => p.onUseDate(p.today)} className={SECONDARY}>
          Use today
        </button>
      ) : null}
    </div>
  );
}

function ReversalPreview(p: ChequeVoidPanelProps) {
  if (p.reversal.length === 0) return null;
  const dr = p.reversal.reduce((s, l) => s + l.debit, 0);
  const cr = p.reversal.reduce((s, l) => s + l.credit, 0);
  return (
    <details data-testid="void-reversal-preview" className="rounded-2xl border border-borderSubtle">
      <summary className="flex min-h-[44px] cursor-pointer items-center px-4 text-sm font-semibold text-ink">
        What this does to your books
      </summary>
      <div className="px-4 pb-4">
        <p className="text-xs text-mutedInk">
          The cheque&apos;s own entry, turned round{p.reversalVoucherNumber ? ` (voucher ${p.reversalVoucherNumber})` : ""}.
        </p>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[28rem] text-left text-xs">
            <thead className="text-mutedInk">
              <tr>
                <th scope="col" className="py-1.5 pr-3 font-semibold">Account</th>
                <th scope="col" className="py-1.5 pr-3 text-right font-semibold">Debit</th>
                <th scope="col" className="py-1.5 text-right font-semibold">Credit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borderSubtle">
              {p.reversal.map((l, i) => (
                <tr key={`${l.account}-${i}`}>
                  <td className="py-1.5 pr-3 text-ink">{l.account}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-ink">{l.debit ? formatNaira(l.debit) : ""}</td>
                  <td className="py-1.5 text-right tabular-nums text-ink">{l.credit ? formatNaira(l.credit) : ""}</td>
                </tr>
              ))}
              <tr className="font-semibold">
                <td className="py-1.5 pr-3 text-ink">Totals</td>
                <td className="py-1.5 pr-3 text-right tabular-nums text-ink">{formatNaira(dr)}</td>
                <td className="py-1.5 text-right tabular-nums text-ink">{formatNaira(cr)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </details>
  );
}

export function ChequeVoidPanel(
  p: ChequeVoidPanelProps & { readonly memo: string; readonly onMemoChange: (memo: string) => void },
) {
  if (p.legacy) {
    return (
      <p data-testid="void-legacy-note" className={`${NOTE} border-borderSubtle bg-surfaceAlt text-ink`}>
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-mutedInk" aria-hidden="true" />
        <span>
          An older void, saved without the cheque it was for. It put the money back in the bank against Trade Payables. If the
          cheque wasn&apos;t paying a supplier&apos;s bill, void this entry, then void the cheque itself from a new void.
        </span>
      </p>
    );
  }
  const posted = p.mode === "edit" && p.status !== "Draft";
  const editable = !p.locked && !posted;
  return (
    <div className="space-y-4" data-testid="cheque-void-panel">
      {posted && (
        <div role="status" data-testid="void-posted-card" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-positive/30 bg-positiveSoft px-4 py-3">
          <p className="inline-flex items-start gap-2 text-xs font-semibold text-positiveSoftInk">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Voided. The cheque&apos;s entry was reversed{p.reversalVoucherNumber ? ` (voucher ${p.reversalVoucherNumber})` : ""} and the cheque is marked Voided.
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            {p.reissueHref && (
              <Link href={p.reissueHref} data-testid="void-reissue" className={SECONDARY}>
                <PenLine className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                Write a replacement
              </Link>
            )}
            {p.printHref && (
              <Link href={p.printHref} data-testid="void-print" className={SECONDARY}>
                <Printer className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                Print void voucher
              </Link>
            )}
          </div>
        </div>
      )}

      {p.chequeMissing ? (
        <p role="status" className={`${NOTE} border-warning/40 bg-warningSoft font-semibold text-ink`}>
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warningSoftInk" aria-hidden="true" />
          <span>The cheque this void was for isn&apos;t in NairaBooks any more.</span>
        </p>
      ) : p.picked ? (
        <PickedCheque {...p} picked={p.picked} />
      ) : editable ? (
        <ChequePicker {...p} />
      ) : null}

      {p.blocker && (
        <p role="status" data-testid="void-blocker" className={`${NOTE} border-warning/40 bg-warningSoft font-semibold text-ink`}>
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warningSoftInk" aria-hidden="true" />
          <span>{p.blocker}</span>
        </p>
      )}

      {p.picked && (
        <>
          {editable && <VoidDateNote {...p} />}
          <fieldset disabled={!editable} className="space-y-2">
            <legend className="sr-only">Why the cheque is being voided</legend>
            <label htmlFor="void-reason" className="block text-xs font-semibold text-ink">
              Why is it being voided?
            </label>
            <input
              id="void-reason"
              type="text"
              value={p.reason}
              onChange={(e) => p.onReasonChange(e.target.value)}
              placeholder="e.g. Spoiled leaf / wrong payee name"
              aria-required="true"
              disabled={!editable}
              className={FIELD}
            />
            {editable && (
              <div className="flex flex-wrap gap-2" role="group" aria-label="Common reasons">
                {p.reasons.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => p.onReasonChange(r)}
                    aria-pressed={p.reason === r}
                    className={`min-h-[36px] rounded-full border px-3 text-xs font-medium transition ${
                      p.reason === r
                        ? "border-transparent bg-primary text-primary-foreground"
                        : "border-borderSubtle bg-surfaceAlt text-ink hover:border-borderInteractive"
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            )}
          </fieldset>
          <div>
            <label htmlFor="void-note" className="block text-xs font-semibold text-ink">
              Note <span className="font-normal text-mutedInk">(optional)</span>
            </label>
            <textarea
              id="void-note"
              rows={2}
              value={p.memo}
              disabled={!editable}
              onChange={(e) => p.onMemoChange(e.target.value)}
              placeholder="Anything your team or auditor should know"
              className="mt-1.5 w-full rounded-xl border border-borderInteractive bg-surface p-3 text-sm text-ink disabled:bg-surfaceAlt"
            />
          </div>
          <ReversalPreview {...p} />
        </>
      )}
    </div>
  );
}

/** The payee in the page header: it comes from the cheque, so it isn't typed. */
export function ChequeVoidPayee({ payee }: { readonly payee: string }) {
  return (
    <div>
      <p className="block text-xs font-semibold text-ink">Payee</p>
      <p data-testid="void-payee" className="mt-1.5 flex min-h-[44px] items-center text-sm font-medium text-ink">
        {payee || <span className="text-mutedInk">From the cheque you pick below</span>}
      </p>
    </div>
  );
}
