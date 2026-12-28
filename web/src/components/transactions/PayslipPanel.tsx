"use client";

/**
 * One staff member's payslip on one page: when and how they are paid, their pay, what is taken
 * off, and what is owed to the tax office and pension provider afterwards. usePayslipEditor.ts
 * feeds this; payslip-rules.ts holds the rules.
 */
import React, { useId } from "react";
import Link from "next/link";
import { Copy } from "lucide-react";
import { formatNaira } from "@/components/transactions/transactions-data";
import { MoneyInput } from "@/components/transactions/MoneyInput";
import { PAY_CYCLES } from "@/components/transactions/payslip-rules";
import { BUTTON, FIELD, LABEL, PANEL, PayPeriodSelect, PayrollApprovalNote, displayDate } from "@/components/transactions/payroll-panel-parts";
import type { PayslipPanelProps } from "@/components/transactions/usePayslipEditor";
import { toAmount, type Payslip } from "@/lib/posting-rules";

const NOTICE = "rounded-2xl border border-warning/40 bg-warningSoft px-4 py-3 text-sm text-ink";
const BOXES = "mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2";

export function PayslipPanel({
  preview,
  paymentMethods,
  ...p
}: PayslipPanelProps & { readonly preview: React.ReactNode; readonly paymentMethods: readonly string[] }) {
  const uid = useId();
  const bonusOnly = p.kind === "bonus";
  // Older bonus payslips kept the bonus under other allowances.
  const olderBonus = bonusOnly && toAmount(p.details.bonusNgn ?? 0) === 0;
  const money = (id: string, key: string, label: string, hint?: string) => (
    <div>
      <label htmlFor={id} className={LABEL}>{label}</label>
      <MoneyInput
        id={id}
        value={toAmount(p.details[key] ?? 0)}
        onValueChange={(v) => p.onPayTyped({ [key]: v > 0 ? String(v) : "" })}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className={`${FIELD} tabular-nums`}
      />
      {hint && <p id={`${id}-hint`} className="mt-1 text-xs text-mutedInk">{hint}</p>}
    </div>
  );
  const cycles = (PAY_CYCLES as readonly string[]).includes(p.cycle) ? PAY_CYCLES : [...PAY_CYCLES, p.cycle];
  const methods = paymentMethods.includes(p.paymentMethod) ? paymentMethods : [...paymentMethods, p.paymentMethod];

  return (
    <div className="space-y-5" data-testid="payslip-panel">
      <PayrollApprovalNote {...p.approval} nobody="They aren't paid" />

      {p.askWhosePay && p.employee && (
        <div role="alert" className={NOTICE} data-testid="whose-pay">
          <p className="font-semibold">The amounts below weren&apos;t entered for {p.employee.name}.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={p.onUseTheirPay} className={BUTTON}>Use {p.employee.name}&apos;s pay</button>
            <button type="button" onClick={p.onKeepTyped} className={BUTTON}>Keep what I typed</button>
          </div>
        </div>
      )}
      {p.noPayInAdmin && p.employee && (
        <p role="note" className={NOTICE} data-testid="no-pay-note">
          {p.employee.name} has no monthly pay in Admin, so nothing was filled in. Type it here for this payslip, or{" "}
          <Link href={`/admin/employees/${encodeURIComponent(p.employee.id)}`} className="font-semibold underline underline-offset-2">
            add their pay to the staff record
          </Link>{" "}
          so it loads every time.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <PayPeriodSelect id="pay-period" value={p.period} options={p.periods} onChange={p.onPeriodChange} />
        <div>
          <label htmlFor={`${uid}-cycle`} className={LABEL}>How often they are paid</label>
          <select id={`${uid}-cycle`} value={p.pendingCycle ?? p.cycle} onChange={(e) => p.onCycleChange(e.target.value)} className={FIELD}>
            {cycles.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${uid}-method`} className={LABEL}>How it is paid</label>
          <select id={`${uid}-method`} value={p.paymentMethod} onChange={(e) => p.onPaymentMethodChange(e.target.value)} className={FIELD}>
            {methods.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${uid}-bank`} className={LABEL}>Pay from</label>
          <select id={`${uid}-bank`} value={p.payFromCode} onChange={(e) => p.onDetail("payFromAccountCode", e.target.value)} className={FIELD}>
            {!p.banks.some((b) => b.code === p.payFromCode) && (
              <option value={p.payFromCode}>{p.locked ? "Main bank account" : "Pick an account"}</option>
            )}
            {p.banks.map((b) => <option key={b.code} value={b.code}>{b.label}</option>)}
          </select>
        </div>
      </div>

      {p.pendingCycle && (
        <div role="alert" className={NOTICE} data-testid="change-cycle">
          <p className="font-semibold">Changing to “{p.pendingCycle}” clears the amounts you typed.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => p.onPendingCycle(true)} className={BUTTON}>Change and clear them</button>
            <button type="button" onClick={() => p.onPendingCycle(false)} className={BUTTON}>Keep “{p.cycle}”</button>
          </div>
        </div>
      )}

      <section aria-labelledby={`${uid}-pay`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id={`${uid}-pay`} className="text-sm font-semibold text-ink">{bonusOnly ? "Bonus" : "Pay"}</h2>
          {!p.locked && p.previousReference && (
            <button type="button" onClick={p.onCopyPrevious} className={BUTTON}>
              <Copy className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
              <span>Copy last payslip ({p.previousReference})</span>
            </button>
          )}
        </div>
        {p.copyNote && !p.locked && <p role="status" className="mt-2 text-xs text-mutedInk">{p.copyNote}</p>}
        {bonusOnly ? (
          <div className={BOXES}>
            <div>
              <label htmlFor="pay-bonus" className={LABEL}>Bonus (₦)</label>
              <MoneyInput
                id="pay-bonus"
                value={olderBonus ? toAmount(p.details.otherAllowances ?? 0) : toAmount(p.details.bonusNgn ?? 0)}
                onValueChange={(v) => p.onPayTyped({ bonusNgn: v > 0 ? String(v) : "", otherAllowances: "" })}
                className={`${FIELD} tabular-nums`}
              />
            </div>
            {(p.noPayInAdmin || toAmount(p.details.usualMonthlyPay ?? 0) > 0) &&
              money("pay-usual", "usualMonthlyPay", "Their usual monthly pay (₦)", "Before tax. Only used to work out the PAYE on this bonus; it isn't paid here.")}
          </div>
        ) : (
          <>
            <div className={BOXES}>
              {money("pay-basic", "basicSalary", "Basic salary (₦)")}
              {money("pay-housing", "housingAllowance", "Housing allowance (₦)")}
              {money("pay-transport", "transportAllowance", "Transport allowance (₦)")}
              {money("pay-other", "otherAllowances", "Other allowances (₦)", "Paid every time. Put one-off extras under bonus or overtime.")}
            </div>
            <h3 className="mt-5 text-xs font-semibold text-mutedInk">This payslip only</h3>
            <div className={BOXES}>
              {money("pay-bonus", "bonusNgn", "Bonus (₦)")}
              {money("pay-overtime", "overtimeNgn", "Overtime (₦)")}
              <div>
                <label htmlFor="pay-unpaid-days" className={LABEL}>Unpaid days</label>
                <input
                  id="pay-unpaid-days"
                  type="number"
                  min="0"
                  step="0.5"
                  value={p.details.unpaidDays ?? ""}
                  placeholder="0"
                  onChange={(e) => p.onPayTyped({ unpaidDays: Number(e.target.value) > 0 ? e.target.value : "" })}
                  className={`${FIELD} tabular-nums`}
                />
              </div>
              {p.slip.unpaidDays > 0 && (
                <div>
                  <label htmlFor="pay-working-days" className={LABEL}>Working days in the {p.kind === "fortnight" ? "two weeks" : "month"}</label>
                  <input
                    id="pay-working-days"
                    inputMode="numeric"
                    value={p.details.workingDays ?? ""}
                    onChange={(e) => p.onDetail("workingDays", e.target.value.replace(/\D/g, "").slice(0, 2))}
                    aria-describedby="pay-working-days-hint"
                    className={`${FIELD} tabular-nums`}
                  />
                  <p id="pay-working-days-hint" className="mt-1 text-xs text-mutedInk">Monday to Friday, public holidays included.</p>
                </div>
              )}
            </div>
          </>
        )}
      </section>

      <section aria-labelledby={`${uid}-off`}>
        <h2 id={`${uid}-off`} className="text-sm font-semibold text-ink">Taken off</h2>
        <div className={BOXES}>
          <div>
            <label htmlFor="pay-paye" className={LABEL}>PAYE tax (₦)</label>
            <MoneyInput
              id="pay-paye"
              value={p.slip.paye}
              onValueChange={p.onPayeTyped}
              aria-describedby="pay-paye-hint"
              className={`${FIELD} tabular-nums`}
            />
            <p id="pay-paye-hint" className="mt-1 text-xs text-mutedInk">
              {p.locked
                ? "As posted."
                : p.payeGap === "before-2026"
                  ? "Type it: PAYE is only worked out for pay from January 2026, when the tax bands changed."
                  : p.payeGap === "no-usual-pay"
                    ? "Enter their usual monthly pay above to have it worked out, or type it here."
                    : p.payeTyped
                      ? "Typed by you, so it no longer follows the pay."
                      : "Worked out from the pay. Type over it to use your own figure."}
            </p>
            {!p.locked && p.payeGap && !p.payeTyped && (
              <button type="button" onClick={() => p.onPayeTyped(0)} className={`${BUTTON} mt-2`}>There is no PAYE to take off</button>
            )}
            {!p.locked && !p.payeGap && p.payeTyped && (
              <button type="button" onClick={p.onPayeAuto} className={`${BUTTON} mt-2`}>Work the PAYE out for me</button>
            )}
          </div>
          {money("pay-loan", "loanRepaymentNgn", "Loan repayment (₦)", "Money you lent them, coming back to the company.")}
          {money("pay-union", "unionDuesNgn", "Union dues (₦)")}
          {money("pay-deduction", "otherDeductionNgn", "Other deduction (₦)", "E.g. cooperative savings you pay over for them.")}
          {p.slip.otherDeduction > 0 && (
            <div>
              <label htmlFor="pay-deduction-for" className={LABEL}>What the other deduction is for</label>
              <input
                id="pay-deduction-for"
                type="text"
                value={p.details.otherDeductionFor ?? ""}
                onChange={(e) => p.onDetail("otherDeductionFor", e.target.value)}
                placeholder="e.g. Staff cooperative"
                className={FIELD}
              />
            </div>
          )}
        </div>
        {!bonusOnly && <p className="mt-3 text-xs text-mutedInk">Pension and NHF are worked out for you; they are in the totals.</p>}
      </section>

      {p.problem && !p.locked && (
        <p role="alert" data-testid="payslip-problem" className="rounded-2xl border border-destructive/30 bg-destructiveSoft px-4 py-3 text-sm font-semibold text-destructiveSoftInk">
          {p.problem}
        </p>
      )}

      {p.due.length > 0 && (
        <section className={PANEL} aria-labelledby={`${uid}-owed`} data-testid="payslip-due">
          <h2 id={`${uid}-owed`} className="text-sm font-semibold text-ink">To pay over afterwards</h2>
          <p className="mt-0.5 text-xs text-mutedInk">What this payslip leaves you owing, and when it is due.</p>
          <ul className="mt-2 divide-y divide-borderSubtle">
            {p.due.map((r) => (
              <li key={`${r.kind}-${r.payTo}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
                <span className="text-sm text-ink">
                  <span className="font-semibold">{r.kind}</span>{" "}
                  <span className={r.missing ? "text-warningSoftInk" : ""}>{r.payTo}</span>
                </span>
                <span className="text-sm">
                  <span className="tabular-nums font-semibold text-ink">{formatNaira(r.amountNgn)}</span>{" "}
                  <span className="text-xs text-mutedInk">
                    {r.dueDate ? `by ${displayDate(r.dueDate)}` : r.kind === "NSITF" ? "monthly, as set by NSITF" : "as agreed with them"}
                  </span>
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
          placeholder="For your team and auditor. Not shown on the payslip."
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

/** Gross pay down to what leaves the bank, beside the buttons. */
export function PayslipTotals({ slip }: { readonly slip: Payslip }) {
  const row = (label: string, value: number, minus = false) =>
    value > 0 ? (
      <div className="flex items-center justify-between gap-4">
        <dt className="text-mutedInk">{label}</dt>
        <dd className="tabular-nums font-semibold text-ink">{minus ? "−" : ""}{formatNaira(value)}</dd>
      </div>
    ) : null;
  return (
    <dl data-testid="payslip-totals" className="w-full space-y-2.5 self-end px-1 text-sm sm:max-w-sm min-[1360px]:max-w-none">
      {row("Gross pay", slip.gross)}
      {row("PAYE tax", slip.paye, true)}
      {row(`Pension (${slip.rates.pensionEmployee}%)`, slip.employeePension, true)}
      {row(`NHF (${slip.rates.nhf}% of basic)`, slip.nhf, true)}
      {row("Loan repayment", slip.loanRepayment, true)}
      {row("Union dues", slip.unionDues, true)}
      {row("Other deduction", slip.otherDeduction, true)}
      <div aria-live="polite" className="flex items-center justify-between gap-4 border-t border-borderSubtle pt-2">
        <dt className="font-semibold text-ink">Leaves the bank</dt>
        <dd className={`tabular-nums text-lg font-bold ${slip.netPay < 0 ? "text-destructiveSoftInk" : "text-ink"}`}>
          {slip.netPay < 0 ? "Not enough pay" : formatNaira(slip.netPay)}
        </dd>
      </div>
      {slip.employerPension + slip.nsitf > 0 && (
        <div className="space-y-2.5 border-t border-borderSubtle pt-2">
          {row("Employer pension (your cost)", slip.employerPension)}
          {row("NSITF (your cost)", slip.nsitf)}
        </div>
      )}
    </dl>
  );
}
