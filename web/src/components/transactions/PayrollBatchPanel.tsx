"use client";

/**
 * Paying staff in a batch: the month, pay type and bank, who is paid and how their pay is worked
 * out, one-off changes, and once posted the bank file and what is owed to the tax office, pension
 * providers and NHF. usePayrollBatchEditor.ts feeds this; payroll-batch-rules.ts holds the rules.
 */
import React, { useId, useState } from "react";
import Link from "next/link";
import { Copy, Download, SlidersHorizontal } from "lucide-react";
import { formatNaira } from "@/components/transactions/transactions-data";
import { MoneyInput } from "@/components/transactions/MoneyInput";
import { PAY_TYPES, type PayType } from "@/components/transactions/payroll-batch-rules";
import { BUTTON, FIELD, LABEL, PANEL, PayPeriodSelect, PayrollApprovalNote, displayDate } from "@/components/transactions/payroll-panel-parts";
import type { PayrollBatchPanelProps } from "@/components/transactions/usePayrollBatchEditor";
import type { PayrollLinePay, PayrollTotals } from "@/lib/payroll-batch-posting";

function Figure({ label, value, strong }: { readonly label: string; readonly value: number; readonly strong?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-mutedInk">{label}</dt>
      <dd className={`tabular-nums text-sm ${strong ? "font-semibold text-ink" : "font-medium text-inkBody"}`}>{formatNaira(value)}</dd>
    </div>
  );
}

function changeNotes(pay: PayrollLinePay): string[] {
  return [
    pay.bonus > 0 ? `Bonus ${formatNaira(pay.bonus)}` : "",
    pay.overtime > 0 ? `Overtime ${formatNaira(pay.overtime)}` : "",
    pay.unpaidDays > 0 ? `${pay.unpaidDays} unpaid day${pay.unpaidDays === 1 ? "" : "s"}` : "",
    pay.loanRepayment > 0 ? `Loan repayment ${formatNaira(pay.loanRepayment)}` : "",
    pay.payeOverride !== undefined ? "PAYE typed by hand" : "",
  ].filter(Boolean);
}

/** One person's worked-out pay, with the boxes for this month's changes. */
function StaffPay({
  name,
  pay,
  payType,
  locked,
  onChanges,
}: {
  readonly name: string;
  readonly pay: PayrollLinePay;
  readonly payType: PayType;
  readonly locked: boolean;
  readonly onChanges: PayrollBatchPanelProps["onChanges"];
}) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const bonusRun = payType === "Bonus";
  const showBoxes = !locked && (open || bonusRun);
  const money = (key: "bonus" | "overtime" | "loanRepayment", label: string) => (
    <div>
      <label htmlFor={`${uid}-${key}`} className={LABEL}>{label}<span className="sr-only"> for {name}</span></label>
      <MoneyInput id={`${uid}-${key}`} value={pay[key]} onValueChange={(v) => onChanges(pay.employeeId, { [key]: v })} className={`${FIELD} tabular-nums`} />
    </div>
  );
  const notes = changeNotes(pay);
  return (
    <div className="mt-2 space-y-3">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-5">
        <Figure label="Gross pay" value={pay.gross} />
        <Figure label="Pension" value={pay.employeePension} />
        <Figure label="NHF" value={pay.nhf} />
        <Figure label="PAYE tax" value={pay.paye} />
        <Figure label="Net pay" value={pay.net} strong />
      </dl>
      {notes.length > 0 && <p className="text-xs text-mutedInk">{notes.join(" · ")}</p>}
      {!locked && !bonusRun && (
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={BUTTON}>
          <SlidersHorizontal className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
          <span>{open ? "Hide changes" : "Change this month's pay"}</span>
          <span className="sr-only"> for {name}</span>
        </button>
      )}
      {showBoxes && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {money("bonus", "Bonus (₦)")}
          {!bonusRun && money("overtime", "Overtime (₦)")}
          {!bonusRun && (
            <div>
              <label htmlFor={`${uid}-days`} className={LABEL}>Unpaid days<span className="sr-only"> for {name}</span></label>
              <input
                id={`${uid}-days`}
                type="number"
                min="0"
                step="0.5"
                value={pay.unpaidDays || ""}
                placeholder="0"
                onChange={(e) => onChanges(pay.employeeId, { unpaidDays: Math.max(0, Number(e.target.value) || 0) })}
                className={`${FIELD} tabular-nums`}
              />
            </div>
          )}
          {money("loanRepayment", "Loan repayment (₦)")}
          <div className="sm:col-span-2">
            {pay.payeOverride === undefined ? (
              <button type="button" onClick={() => onChanges(pay.employeeId, { payeOverride: pay.paye })} className={`${BUTTON} sm:mt-[22px]`}>
                Type the PAYE myself<span className="sr-only"> for {name}</span>
              </button>
            ) : (
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-[10rem] flex-1">
                  <label htmlFor={`${uid}-paye`} className={LABEL}>PAYE tax (₦)<span className="sr-only"> for {name}</span></label>
                  <MoneyInput id={`${uid}-paye`} value={pay.payeOverride} onValueChange={(v) => onChanges(pay.employeeId, { payeOverride: v })} className={`${FIELD} tabular-nums`} />
                </div>
                <button type="button" onClick={() => onChanges(pay.employeeId, { payeOverride: undefined })} className={BUTTON}>
                  Work it out for me<span className="sr-only"> for {name}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function PayrollBatchPanel({ preview, ...p }: PayrollBatchPanelProps & { readonly preview: React.ReactNode }) {
  const uid = useId();
  const picked = new Map(p.staff.map((l) => [l.pay.employeeId, l]));
  const open = p.choices.filter((c) => !c.blocked);
  const allPicked = open.length > 0 && open.every((c) => picked.has(c.employee.id));
  // Someone ticked earlier who can't be ticked now (made inactive, paid since) stays visible.
  const extra = p.staff.filter((l) => !p.choices.some((c) => !c.blocked && c.employee.id === l.pay.employeeId));

  return (
    <div className="space-y-5" data-testid="payroll-batch-panel">
      <PayrollApprovalNote {...p.approval} nobody="Nobody is paid" />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <PayPeriodSelect id={`${uid}-period`} value={p.period} options={p.periods} onChange={p.onPeriodChange} />
        <div>
          <label htmlFor={`${uid}-type`} className={LABEL}>Pay type</label>
          <select id={`${uid}-type`} value={p.payType} onChange={(e) => p.onPayTypeChange(e.target.value as PayType)} className={FIELD}>
            {PAY_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${uid}-bank`} className={LABEL}>Pay from</label>
          <select id={`${uid}-bank`} value={p.payFromCode} onChange={(e) => p.onPayFromChange(e.target.value)} className={FIELD}>
            {!p.banks.some((b) => b.code === p.payFromCode) && (
              <option value={p.payFromCode}>{p.locked ? "Main bank account" : "Pick a bank account"}</option>
            )}
            {p.banks.map((b) => <option key={b.code} value={b.code}>{b.label}</option>)}
          </select>
        </div>
        {p.payType === "Salary" && p.olderLines.length === 0 && (
          <div>
            <label htmlFor={`${uid}-days`} className={LABEL}>Working days in the month</label>
            <input
              id={`${uid}-days`}
              inputMode="numeric"
              value={p.workingDays}
              onChange={(e) => p.onWorkingDaysChange(e.target.value)}
              aria-describedby={`${uid}-days-hint`}
              className={`${FIELD} tabular-nums`}
            />
            <p id={`${uid}-days-hint`} className="mt-1 text-xs text-mutedInk">Used for unpaid days. Monday to Friday, public holidays included.</p>
          </div>
        )}
      </div>

      {p.olderLines.length > 0 && (
        <section className={PANEL} aria-label="Older batch lines" data-testid="older-batch-lines">
          <p className="text-xs text-mutedInk">
            {p.locked
              ? "This batch was saved before staff were picked from Admin, so it lists net amounts only."
              : "This draft was saved before staff were picked from Admin. Tick the staff below and they replace these lines."}
          </p>
          <ul className="mt-2 divide-y divide-borderSubtle">
            {p.olderLines.map((l) => (
              <li key={l.id} className="flex justify-between gap-4 py-2 text-sm">
                <span className="text-ink">{l.description || "No description"}</span>
                <span className="tabular-nums font-semibold text-ink">{formatNaira(l.quantity * l.unitPriceNgn)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!(p.locked && p.staff.length === 0) && (
        <section aria-labelledby={`${uid}-staff`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id={`${uid}-staff`} className="text-sm font-semibold text-ink">
              Staff to pay <span className="font-medium text-mutedInk">({p.staff.length} ticked)</span>
            </h2>
            {!p.locked && (
              <div className="flex flex-wrap gap-2">
                {p.previousReference && (
                  <button type="button" onClick={p.onCopyPrevious} className={BUTTON}>
                    <Copy className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                    <span>Copy last batch ({p.previousReference})</span>
                  </button>
                )}
                {open.length > 0 && (
                  <button type="button" onClick={() => p.onToggleAll(!allPicked)} className={BUTTON}>
                    {allPicked ? "Untick everyone" : `Tick everyone (${open.length})`}
                  </button>
                )}
              </div>
            )}
          </div>
          {p.copyNote && !p.locked && <p role="status" className="mt-2 text-xs text-mutedInk">{p.copyNote}</p>}
          {!p.locked && p.loaded && p.choices.length === 0 && (
            <p className={`${PANEL} mt-3 text-sm text-inkBody`}>
              No active staff in Admin yet.{" "}
              <Link href="/admin/employees/new" className="font-semibold underline underline-offset-2">Add a staff member</Link>
            </p>
          )}
          <ul className="mt-3 divide-y divide-borderSubtle rounded-2xl border border-borderSubtle">
            {extra.map((l) => (
              <li key={l.id} className="px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-ink">{l.description}</p>
                    <p className="text-xs text-mutedInk">{[l.pay.staffCode, l.pay.jobTitle].filter(Boolean).join(" · ")}</p>
                  </div>
                  {!p.locked && (
                    <button type="button" onClick={() => p.onToggle(l.pay.employeeId, false)} className={BUTTON}>
                      Take off<span className="sr-only"> {l.description}</span>
                    </button>
                  )}
                </div>
                <StaffPay name={l.description} pay={l.pay} payType={p.payType} locked={p.locked} onChanges={p.onChanges} />
              </li>
            ))}
            {p.choices.filter((c) => !extra.some((l) => l.pay.employeeId === c.employee.id)).map((c) => {
              const line = picked.get(c.employee.id);
              return (
                <li key={c.employee.id} className="px-4 py-3">
                  <label className={`flex min-h-[44px] items-center gap-3 ${c.blocked ? "" : "cursor-pointer"}`}>
                    <input
                      type="checkbox"
                      checked={Boolean(line)}
                      disabled={Boolean(c.blocked)}
                      onChange={(e) => p.onToggle(c.employee.id, e.target.checked)}
                      aria-label={`Pay ${c.employee.name}`}
                      className="h-5 w-5 shrink-0 accent-night"
                    />
                    <span>
                      <span className={`block text-sm font-semibold ${c.blocked ? "text-mutedInk" : "text-ink"}`}>{c.employee.name}</span>
                      <span className="block text-xs text-mutedInk">
                        {[c.employee.code, c.employee.details?.jobTitle, c.blocked ?? c.note].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </label>
                  {c.blockedKind === "no-pay" && (
                    <Link
                      href={`/admin/employees/${encodeURIComponent(c.employee.id)}`}
                      className="ml-8 inline-flex min-h-[44px] items-center text-xs font-semibold text-ink underline underline-offset-2"
                    >
                      Add {c.employee.name}&apos;s pay
                    </Link>
                  )}
                  {line && <StaffPay name={c.employee.name} pay={line.pay} payType={p.payType} locked={p.locked} onChanges={p.onChanges} />}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {p.remittances.length > 0 && (
        <section className={PANEL} aria-labelledby={`${uid}-owed`} data-testid="payroll-remittances">
          <h2 id={`${uid}-owed`} className="text-sm font-semibold text-ink">To pay over afterwards</h2>
          <p className="mt-0.5 text-xs text-mutedInk">Tax and pension this batch leaves you owing, and when it is due.</p>
          <ul className="mt-2 divide-y divide-borderSubtle">
            {p.remittances.map((r) => (
              <li key={`${r.kind}-${r.payTo}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
                <span className="text-sm text-ink">
                  <span className="font-semibold">{r.kind}</span>{" "}
                  <span className={r.missing ? "text-warningSoftInk" : ""}>{r.payTo}</span>{" "}
                  <span className="text-xs text-mutedInk">({r.staff} staff)</span>
                </span>
                <span className="text-sm">
                  <span className="tabular-nums font-semibold text-ink">{formatNaira(r.amountNgn)}</span>{" "}
                  <span className="text-xs text-mutedInk">{r.dueDate ? `by ${displayDate(r.dueDate)}` : "monthly, as set by NSITF"}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div>
        <label htmlFor={`${uid}-memo`} className={LABEL}>Notes</label>
        <textarea
          id={`${uid}-memo`}
          rows={2}
          value={p.memo}
          onChange={(e) => p.onMemoChange(e.target.value)}
          placeholder="Anything your team or auditor should know"
          className="mt-1.5 w-full rounded-xl border border-borderInteractive bg-surface p-3 text-sm text-ink disabled:bg-surfaceAlt"
        />
      </div>

      <details className="rounded-2xl border border-borderSubtle" data-testid="payroll-posting">
        <summary className="flex min-h-[44px] cursor-pointer items-center px-4 text-sm font-semibold text-ink">What this posts to your books</summary>
        <div className="px-4 pb-4">{preview}</div>
      </details>
    </div>
  );
}

/** The batch's totals, shown once: beside the buttons. */
export function PayrollBatchTotals({ totals, olderNetNgn }: { readonly totals: PayrollTotals; readonly olderNetNgn: number }) {
  const row = (label: string, value: number, minus = false) =>
    value > 0 ? (
      <div className="flex items-center justify-between gap-4">
        <dt className="text-mutedInk">{label}</dt>
        <dd className="tabular-nums font-semibold text-ink">{minus ? "−" : ""}{formatNaira(value)}</dd>
      </div>
    ) : null;
  return (
    <dl data-testid="payroll-totals" className="w-full space-y-2.5 self-end px-1 text-sm sm:max-w-sm min-[1360px]:max-w-none">
      {row(`Gross pay (${totals.staff} staff)`, totals.gross)}
      {row("PAYE tax", totals.paye, true)}
      {row("Staff pension", totals.employeePension, true)}
      {row("NHF", totals.nhf, true)}
      {row("Loan repayments", totals.loanRepayment, true)}
      <div aria-live="polite" className="flex items-center justify-between gap-4 border-t border-borderSubtle pt-2">
        <dt className="font-semibold text-ink">Leaves the bank</dt>
        <dd className="tabular-nums text-lg font-bold text-ink">{formatNaira(totals.staff > 0 ? totals.net : olderNetNgn)}</dd>
      </div>
      {totals.employerPension + totals.nsitf > 0 && (
        <div className="space-y-2.5 border-t border-borderSubtle pt-2">
          {row("Employer pension (your cost)", totals.employerPension)}
          {row("NSITF (your cost)", totals.nsitf)}
        </div>
      )}
    </dl>
  );
}

/** Beside the buttons on a batch with staff: available even though the posted form is read only. */
export function PayrollBatchFiles(p: PayrollBatchPanelProps) {
  if (p.staff.length === 0) return null;
  return (
    <div className="space-y-2" data-testid="payroll-files">
      <div className="flex flex-wrap gap-2 min-[1360px]:flex-col min-[1360px]:[&>*]:justify-center">
        <button type="button" onClick={p.onDownloadBankFile} disabled={!p.posted || p.missingBank.length === p.staff.length} className={BUTTON}>
          <Download className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
          <span>Download bank file</span>
        </button>
        {p.remittances.length > 0 && (
          <button type="button" onClick={p.onDownloadRemittances} className={BUTTON}>
            <Download className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
            <span>Download tax &amp; pension list</span>
          </button>
        )}
      </div>
      {!p.posted && p.status !== "Voided" && <p className="text-xs text-mutedInk">The bank file is ready once the batch is posted.</p>}
      {p.missingBank.length > 0 && (
        <p role="note" className="text-xs font-medium text-warningSoftInk">
          Not in the bank file, no bank account in Admin: {p.missingBank.join(", ")}.
        </p>
      )}
    </div>
  );
}
