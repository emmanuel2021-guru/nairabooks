"use client";

/**
 * The parts of the supplier payment screen that other documents don't have: how it was paid and
 * from which bank or cash account, the amount to pay (oldest bills first), an advance held being
 * used, bank charges, what leaves the bank, the supplier's balance before and after, warnings
 * (possible duplicate, WHT already deducted, waiting for approval) and the month's WHT schedule.
 * The rules are in supplier-payment-rules.ts; the state in useSupplierPaymentEditor.ts.
 */
import React from "react";
import Link from "next/link";
import { AlertTriangle, Download, FileText, Info, Wand2 } from "lucide-react";
import { MoneyInput } from "@/components/transactions/MoneyInput";
import { formatNaira } from "@/components/transactions/transactions-data";
import { roundNaira } from "@/lib/posting-rules";
import { describeSupplierBalance } from "@/components/transactions/supplier-payment-rules";
import type { SupplierPaymentPanelProps, WhtSchedulePanelProps } from "@/components/transactions/useSupplierPaymentEditor";

const FIELD =
  "mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink disabled:bg-surfaceAlt";
const PANEL = "rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3";
const BUTTON =
  "inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink hover:bg-surfaceAlt disabled:cursor-not-allowed disabled:opacity-50";

function displayDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function SupplierPaymentPanel(p: SupplierPaymentPanelProps) {
  const short = p.bankBalance !== null && p.money.fromBankNgn > 0 && p.money.fromBankNgn > p.bankBalance + 0.004;
  const rows: readonly { readonly label: string; readonly value: number; readonly sign?: "-" | "+" }[] = ([
    { label: "Bills paid", value: p.money.billsNgn },
    { label: "Older amounts owed", value: p.money.oldBalanceNgn },
    { label: "Advance (before the bill)", value: p.money.advanceNgn },
    { label: "Items bought", value: p.money.itemsNgn },
    { label: "VAT 7.5% on items", value: p.money.vatNgn, sign: "+" },
    { label: "WHT withheld", value: p.money.whtNgn, sign: "-" },
    { label: "Covered by an advance", value: p.money.advanceUsedNgn, sign: "-" },
  ] as const).filter((r) => r.value > 0);
  return (
    <div className="space-y-4" data-testid="supplier-payment-panel">
      {p.approvalNote && (
        <p
          role="status"
          className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warningSoft px-3 py-2 text-xs font-semibold text-ink"
        >
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warningSoftInk" aria-hidden="true" />
          <span>{p.approvalNote}</span>
        </p>
      )}

      <fieldset disabled={p.locked} className="grid grid-cols-1 gap-4 sm:grid-cols-2" data-testid="pay-from-fields">
        <legend className="sr-only">How the supplier was paid and from which account</legend>
        <div>
          <label htmlFor="pay-method" className="block text-xs font-semibold text-ink">
            How did you pay?
          </label>
          <select id="pay-method" value={p.method} onChange={(e) => p.onMethodChange(e.target.value)} className={FIELD}>
            {!p.methods.includes(p.method) && p.method && <option value={p.method}>{p.method}</option>}
            {p.methods.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="pay-from-account" className="block text-xs font-semibold text-ink">
            Paid from
          </label>
          <select
            id="pay-from-account"
            aria-describedby="pay-from-hint"
            value={p.payFromCode}
            onChange={(e) => p.onPayFromChange(e.target.value)}
            className={FIELD}
          >
            {!p.payFromCode && (
              <option value="">{p.legacyBankLabel ? `${p.legacyBankLabel} (choose the account)` : "Main bank account (automatic)"}</option>
            )}
            {p.payFromOptions.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </select>
          <p id="pay-from-hint" className={`mt-1 text-xs ${short ? "font-semibold text-warningSoftInk" : "text-mutedInk"}`}>
            {p.payFromOptions.length === 0
              ? "Your chart has no bank or cash account yet: add one in Admin → Chart of Accounts."
              : p.bankBalance === null
                ? "Your bank and cash accounts from the chart."
                : short
                  ? `Book balance ${formatNaira(p.bankBalance)}: less than this payment. Check the account before posting.`
                  : `Book balance on the payment date: ${formatNaira(p.bankBalance)}.`}
          </p>
        </div>
      </fieldset>

      <fieldset disabled={p.locked} className={`${PANEL} space-y-3`}>
        <legend className="sr-only">Amounts</legend>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="pay-amount-to-pay" className="block text-xs font-semibold text-ink">
              Amount to pay (₦)
            </label>
            <MoneyInput
              id="pay-amount-to-pay"
              aria-describedby="pay-amount-to-pay-hint"
              value={p.amountToPay ?? 0}
              onValueChange={(v) => p.onAmountToPayChange(v > 0 ? roundNaira(v) : null)}
              className={`${FIELD} text-right tabular-nums font-semibold`}
            />
            <p id="pay-amount-to-pay-hint" className="mt-1 text-xs text-mutedInk">
              Optional: what the supplier is to receive. Then pay the oldest bills first.
            </p>
          </div>
          {p.advanceAvailable > 0 && (
            <div>
              <label htmlFor="pay-advance-used" className="block text-xs font-semibold text-ink">
                Use advance held (₦)
              </label>
              <MoneyInput
                id="pay-advance-used"
                aria-describedby="pay-advance-used-hint"
                value={p.advanceUsed}
                onValueChange={(v) => p.onAdvanceUsedChange(Math.max(0, roundNaira(v)))}
                className={`${FIELD} text-right tabular-nums font-semibold`}
              />
              <p id="pay-advance-used-hint" className="mt-1 text-xs text-mutedInk">
                {formatNaira(p.advanceAvailable)} paid to {p.supplierName} ahead of bills, not used yet.
              </p>
            </div>
          )}
          <div>
            <label htmlFor="pay-bank-charges" className="block text-xs font-semibold text-ink">
              Bank charges (₦)
            </label>
            <MoneyInput
              id="pay-bank-charges"
              aria-describedby="pay-bank-charges-hint"
              value={p.bankCharges}
              onValueChange={(v) => p.onBankChargesChange(Math.max(0, roundNaira(v)))}
              className={`${FIELD} text-right tabular-nums font-semibold`}
            />
            <p id="pay-bank-charges-hint" className="mt-1 text-xs text-mutedInk">
              The transfer fee your bank took (with its VAT). Posted to bank charges.
            </p>
          </div>
        </div>
        {p.canAllocate && (
          <button type="button" onClick={p.onAllocate} className={BUTTON}>
            <Wand2 className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
            Pay oldest bills first
          </button>
        )}
      </fieldset>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <dl className={`${PANEL} space-y-1 text-xs`} data-testid="payment-money" aria-label="What this payment adds up to">
          {rows.map((r) => (
            <div key={r.label} className="flex justify-between gap-3">
              <dt className="text-mutedInk">{r.label}</dt>
              <dd className="tabular-nums font-semibold text-ink">
                {r.sign === "-" ? "−" : r.sign === "+" ? "+" : ""}
                {formatNaira(r.value)}
              </dd>
            </div>
          ))}
          <div className="flex justify-between gap-3 border-t border-borderSubtle pt-1.5">
            <dt className="font-semibold text-ink">Paid to the supplier</dt>
            <dd className="tabular-nums font-semibold text-ink">{formatNaira(p.money.toSupplierNgn)}</dd>
          </div>
          {p.money.bankChargesNgn > 0 && (
            <div className="flex justify-between gap-3">
              <dt className="text-mutedInk">Bank charges</dt>
              <dd className="tabular-nums font-semibold text-ink">+{formatNaira(p.money.bankChargesNgn)}</dd>
            </div>
          )}
          <div className="flex justify-between gap-3" data-testid="from-bank">
            <dt className="font-semibold text-ink">Leaves the bank</dt>
            <dd aria-live="polite" className="tabular-nums text-sm font-semibold text-ink">
              {formatNaira(p.money.fromBankNgn)}
            </dd>
          </div>
        </dl>

        {p.balanceBefore !== null && p.balanceAfter !== null ? (
          <dl
            data-testid="supplier-balance-summary"
            aria-label={`${p.supplierName}'s account`}
            className={`${PANEL} grid grid-cols-1 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3`}
          >
            <div>
              <dt className="text-mutedInk">Before this payment</dt>
              <dd className="mt-0.5 tabular-nums text-sm font-semibold text-ink">{describeSupplierBalance(p.balanceBefore)}</dd>
            </div>
            <div>
              <dt className="text-mutedInk">This payment takes off</dt>
              <dd className="mt-0.5 tabular-nums text-sm font-semibold text-ink">
                {formatNaira(p.money.offSupplierBalanceNgn)}
              </dd>
            </div>
            <div>
              <dt className="text-mutedInk">After this payment</dt>
              <dd className={`mt-0.5 tabular-nums text-sm font-semibold ${p.balanceAfter < -0.004 ? "text-warningSoftInk" : "text-ink"}`}>
                {describeSupplierBalance(p.balanceAfter)}
              </dd>
            </div>
            {(p.advanceAvailable > 0 || p.money.advanceNgn > 0) && (
              <div className="sm:col-span-3 lg:col-span-1 xl:col-span-3">
                <dt className="inline text-mutedInk">Advances held: </dt>
                <dd className="inline tabular-nums font-semibold text-ink">
                  {formatNaira(Math.max(0, p.advanceAvailable - p.money.advanceUsedNgn + p.money.advanceNgn))} after this payment
                </dd>
              </div>
            )}
          </dl>
        ) : (
          <p className={`${PANEL} text-xs text-mutedInk`}>
            {p.supplierName
              ? p.isRegisteredSupplier
                ? "Working out the supplier's balance…"
                : `"${p.supplierName}" isn't a supplier in Admin: fine for items bought for cash. Paying bills or advances needs a supplier account.`
              : "Pick the supplier to see what you owe them."}
          </p>
        )}
      </div>

      {p.duplicates.length > 0 && (
        <div role="status" className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warningSoft px-3 py-2 text-xs text-ink" data-testid="duplicate-warning">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warningSoftInk" aria-hidden="true" />
          <div>
            <p className="font-semibold">This may be a second payment for the same thing:</p>
            <ul className="mt-1 space-y-0.5">
              {p.duplicates.map((d) => (
                <li key={d.id}>
                  <Link className="underline" href={`/transactions/payments/${encodeURIComponent(d.id)}`}>
                    {d.reference}
                  </Link>{" "}
                  on {displayDate(d.date)}, {formatNaira(d.amountNgn)}
                  {d.sameBills.length > 0 ? ` (also pays ${d.sameBills.join(", ")})` : " (same amount)"}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {p.whtAlreadyDeductedOn.length > 0 && (
        <p role="note" className="flex items-start gap-2 text-xs text-mutedInk">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            No WHT is taken here on {p.whtAlreadyDeductedOn.join(", ")}: it was already deducted on the bill.
          </span>
        </p>
      )}
    </div>
  );
}

/** WHT withheld this month from suppliers, when it must be paid over, the schedule and the certificate. */
export function WhtSchedulePanel(p: WhtSchedulePanelProps) {
  if (p.rows.length === 0 && p.thisPaymentWhtNgn <= 0) return null;
  const monthName = /^\d{4}-\d{2}$/.test(p.month)
    ? new Date(`${p.month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })
    : p.month;
  return (
    <section className={`${PANEL} space-y-2`} aria-labelledby="wht-schedule-title" data-testid="wht-schedule">
      <h3 id="wht-schedule-title" className="text-sm font-semibold text-ink">
        WHT withheld from suppliers
      </h3>
      <p className="text-xs text-mutedInk">
        {p.rows.length > 0
          ? `${formatNaira(p.totalNgn)} withheld in ${monthName} on ${p.rows.length} document${p.rows.length === 1 ? "" : "s"}. Pay it to the tax office by ${displayDate(p.dueDate)}, with the schedule.`
          : `This payment withholds ${formatNaira(p.thisPaymentWhtNgn)}. Once posted it goes on the ${monthName} schedule, due by ${displayDate(p.dueDate)}.`}
      </p>
      <div className="flex flex-wrap gap-2">
        {p.rows.length > 0 && (
          <button type="button" onClick={p.onDownload} className={BUTTON} aria-label={`Download the WHT schedule for ${monthName} as a spreadsheet (CSV)`}>
            <Download className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
            Download schedule (CSV)
          </button>
        )}
        {p.certificateHref && (
          <Link href={p.certificateHref} className={BUTTON} title="Opens the WHT credit note for this payment, ready to print or save as PDF">
            <FileText className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
            Print WHT credit note
          </Link>
        )}
      </div>
    </section>
  );
}
