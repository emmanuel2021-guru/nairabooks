"use client";

/**
 * The parts of a cheque or direct payout that other documents don't have: how it was paid and
 * from which bank or cash account, the cheque leaf (or transfer reference), bank charges, the
 * book balance after it, and a note when the payee has unpaid bills. State: useCheckEditor.ts;
 * rules: check-rules.ts.
 */
import React from "react";
import Link from "next/link";
import { AlertTriangle, Info } from "lucide-react";
import { MoneyInput } from "@/components/transactions/MoneyInput";
import { formatNaira } from "@/components/transactions/transactions-data";
import { roundNaira } from "@/lib/posting-rules";
import type { CheckPaymentPanelProps } from "@/components/transactions/useCheckEditor";

const FIELD =
  "mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink disabled:bg-surfaceAlt";
const NOTE = "flex items-start gap-2 rounded-xl border px-3 py-2 text-xs";

export function CheckPaymentPanel(p: CheckPaymentPanelProps) {
  const balanceHint =
    p.payFromOptions.length === 0
      ? "Your chart has no bank or cash account yet: add one in Admin → Chart of Accounts."
      : p.bookBalance === null
        ? "Your bank and cash accounts from the chart."
        : p.overdrawn
          ? `Book balance ${formatNaira(p.bookBalance)}: this payment takes it to ${formatNaira(p.balanceAfter ?? 0)}. Check the account before posting.`
          : `Book balance ${formatNaira(p.bookBalance)}, ${formatNaira(p.balanceAfter ?? 0)} after this payment.`;
  return (
    <div className="space-y-4" data-testid="check-payment-panel">
      {p.openBills && (
        <p role="status" data-testid="check-open-bills" className={`${NOTE} border-warning/40 bg-warningSoft font-semibold text-ink`}>
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warningSoftInk" aria-hidden="true" />
          <span>
            {p.payee} has {p.openBills.count} unpaid bill{p.openBills.count === 1 ? "" : "s"} ({formatNaira(p.openBills.totalNgn)}).
            If this pays one of them, record a supplier payment instead, so the bill is cleared and the cost isn&apos;t
            counted twice.{" "}
            <Link href={p.openBills.href} className="underline underline-offset-2">
              Pay their bills
            </Link>
          </span>
        </p>
      )}

      <fieldset disabled={p.locked} className="grid grid-cols-1 gap-4 sm:grid-cols-2" data-testid="check-pay-from-fields">
        <legend className="sr-only">How it was paid and from which account</legend>
        <div>
          <label htmlFor="check-method" className="block text-xs font-semibold text-ink">
            How did you pay?
          </label>
          <select id="check-method" value={p.method} onChange={(e) => p.onMethodChange(e.target.value)} className={FIELD}>
            {p.methods.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="check-pay-from" className="block text-xs font-semibold text-ink">
            Paid from
          </label>
          <select
            id="check-pay-from"
            aria-describedby="check-pay-from-hint"
            value={p.payFromCode}
            onChange={(e) => p.onPayFromChange(e.target.value)}
            className={FIELD}
          >
            {!p.payFromCode && (
              <option value="">{p.legacyBankLabel ? `${p.legacyBankLabel} (choose the account)` : "Choose the account"}</option>
            )}
            {p.payFromOptions.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </select>
          <p
            id="check-pay-from-hint"
            data-testid="check-balance"
            className={`mt-1 text-xs ${p.overdrawn ? "font-semibold text-warningSoftInk" : "text-mutedInk"}`}
          >
            {balanceHint}
          </p>
        </div>

        {p.isCheque && (
          <div>
            <label htmlFor="check-leaf" className="block text-xs font-semibold text-ink">
              Cheque number
            </label>
            <input
              id="check-leaf"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              aria-describedby="check-leaf-hint"
              aria-invalid={p.duplicateLeafRef ? true : undefined}
              placeholder="e.g. 004109"
              value={p.chequeNumber}
              onChange={(e) => p.onChequeNumberChange(e.target.value)}
              className={FIELD}
            />
            <p id="check-leaf-hint" className={`mt-1 text-xs ${p.duplicateLeafRef ? "font-semibold text-warningSoftInk" : "text-mutedInk"}`}>
              {p.duplicateLeafRef && `Already used on ${p.duplicateLeafRef} from this account. `}
              {p.suggestedLeaf ? (
                <>
                  Next leaf on this account:{" "}
                  <button
                    type="button"
                    onClick={() => p.onChequeNumberChange(p.suggestedLeaf!)}
                    aria-label={`Use cheque number ${p.suggestedLeaf}`}
                    className="min-h-[24px] font-semibold text-ink underline underline-offset-2"
                  >
                    use {p.suggestedLeaf}
                  </button>
                </>
              ) : p.duplicateLeafRef ? null : (
                "The number printed on the cheque leaf."
              )}
            </p>
          </div>
        )}
        {p.isTransfer && (
          <div>
            <label htmlFor="check-bank-ref" className="block text-xs font-semibold text-ink">
              Transfer reference
            </label>
            <input
              id="check-bank-ref"
              type="text"
              autoComplete="off"
              placeholder="e.g. NIP session ID"
              value={p.bankReference}
              onChange={(e) => p.onBankReferenceChange(e.target.value)}
              className={FIELD}
            />
          </div>
        )}
        {p.method !== "Cash" && (
          <div>
            <label htmlFor="check-bank-charges" className="block text-xs font-semibold text-ink">
              Bank charges (₦)
            </label>
            <MoneyInput
              id="check-bank-charges"
              aria-describedby="check-bank-charges-hint"
              value={p.bankCharges}
              onValueChange={(v) => p.onBankChargesChange(Math.max(0, roundNaira(v)))}
              className={`${FIELD} text-right tabular-nums`}
            />
            <p id="check-bank-charges-hint" className="mt-1 text-xs text-mutedInk">
              Transfer fee, cheque book or stamp duty taken by the bank. Booked as bank charges.
            </p>
          </div>
        )}
      </fieldset>

      {p.overdrawn && (
        <p role="alert" data-testid="check-overdrawn" className={`${NOTE} border-warning/40 bg-warningSoft font-semibold text-ink`}>
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warningSoftInk" aria-hidden="true" />
          <span>This payment is more than the book balance of the account it is paid from.</span>
        </p>
      )}
    </div>
  );
}
