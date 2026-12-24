"use client";

/**
 * The parts of the Receive Money screen that other documents don't have: where the money went
 * and how it was paid, the amount received and what is left to apply, bank charges, the
 * customer's balance before and after, the WHT credit note, and the Void confirmation.
 * The rules behind them are in receipt-rules.ts.
 */
import React from "react";
import Link from "next/link";
import { Wand2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { MoneyInput } from "@/components/transactions/MoneyInput";
import { DateField } from "@/components/transactions/DateField";
import { formatNaira } from "@/components/transactions/transactions-data";
import { roundNaira } from "@/lib/posting-rules";
import {
  RECEIPT_METHODS,
  describeBalance,
  methodKind,
  type DepositAccountOption,
  type ReceiptMoney,
  type WhtCertificateDue,
} from "@/components/transactions/receipt-rules";

const FIELD =
  "mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink";
const PANEL = "rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3";

/** "How was it paid → which account": one choice made of two linked selects. */
export function DepositAccountFields({
  method,
  accountCode,
  options,
  legacyLabel,
  onMethodChange,
  onAccountChange,
}: {
  readonly method: string;
  readonly accountCode: string;
  readonly options: readonly DepositAccountOption[];
  /** An older receipt's free-text bank name, shown until an account is picked. */
  readonly legacyLabel?: string;
  readonly onMethodChange: (method: string) => void;
  readonly onAccountChange: (code: string) => void;
}) {
  const knownMethod = RECEIPT_METHODS.some((m) => m.value === method);
  const kind = methodKind(method);
  const noSuitableAccount = options.length > 0 && kind !== "bank" && !options.some((o) => o.kind === kind);
  return (
    <fieldset className="grid grid-cols-1 gap-4 sm:col-span-2 sm:grid-cols-2" data-testid="deposit-account-fields">
      <legend className="sr-only">How the money was paid and where it went</legend>
      <div>
        <label htmlFor="rcpt-method" className="block text-xs font-semibold text-ink">
          How Was It Paid?
        </label>
        <select id="rcpt-method" value={method} onChange={(e) => onMethodChange(e.target.value)} className={FIELD}>
          {!knownMethod && method && <option value={method}>{method}</option>}
          {RECEIPT_METHODS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="rcpt-deposit-account" className="block text-xs font-semibold text-ink">
          Received Into
        </label>
        <select
          id="rcpt-deposit-account"
          value={accountCode}
          onChange={(e) => onAccountChange(e.target.value)}
          className={FIELD}
        >
          {!accountCode && (
            <option value="">{legacyLabel ? `${legacyLabel} (choose the account)` : "Main bank account (automatic)"}</option>
          )}
          {options.map((o) => (
            <option key={o.code} value={o.code}>
              {o.label}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-mutedInk">
          {noSuitableAccount
            ? `Your chart has no ${kind === "cash" ? "cash or till" : "Paystack / POS clearing"} account yet: add one in Admin → Chart of Accounts, or pick the account it went into.`
            : "Your bank, till and Paystack / POS accounts from the chart."}
        </p>
      </div>
    </fieldset>
  );
}

/** The amount the customer paid, what is left to apply, and bank charges. */
export function AmountReceivedPanel({
  amountReceived,
  left,
  money,
  canAutoApply,
  showBankCharges,
  bankCharges,
  onAmountReceivedChange,
  onAutoApply,
  onKeepLeftAsCredit,
  onBankChargesChange,
}: {
  readonly amountReceived: number | null;
  readonly left: number | null;
  readonly money: ReceiptMoney;
  readonly canAutoApply: boolean;
  readonly showBankCharges: boolean;
  readonly bankCharges: number;
  readonly onAmountReceivedChange: (value: number | null) => void;
  readonly onAutoApply: () => void;
  readonly onKeepLeftAsCredit: () => void;
  readonly onBankChargesChange: (value: number) => void;
}) {
  return (
    <div className={`${PANEL} space-y-3`} data-testid="amount-received-panel">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="rcpt-amount-received" className="block text-xs font-semibold text-ink">
            Amount Received (₦)
          </label>
          <MoneyInput
            id="rcpt-amount-received"
            aria-describedby="rcpt-amount-received-hint"
            value={amountReceived ?? 0}
            onValueChange={(v) => onAmountReceivedChange(v > 0 ? roundNaira(v) : null)}
            className={`${FIELD} text-right tabular-nums font-semibold`}
          />
          <p id="rcpt-amount-received-hint" className="mt-1 text-xs text-mutedInk">
            What the customer sent, after any WHT they kept. Optional for a cash sale.
          </p>
        </div>
        {showBankCharges && (
          <div>
            <label htmlFor="rcpt-bank-charges" className="block text-xs font-semibold text-ink">
              Bank / Paystack Charges (₦)
            </label>
            <MoneyInput
              id="rcpt-bank-charges"
              aria-describedby="rcpt-bank-charges-hint"
              value={bankCharges}
              onValueChange={(v) => onBankChargesChange(Math.max(0, roundNaira(v)))}
              className={`${FIELD} text-right tabular-nums font-semibold`}
            />
            <p id="rcpt-bank-charges-hint" className="mt-1 text-xs text-mutedInk">
              Fees taken before the money arrived. Posted to bank charges.
            </p>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs">
          {left !== null && (
            <div data-testid="left-to-apply">
              <dt className="inline text-mutedInk">Left to apply: </dt>
              <dd
                aria-live="polite"
                className={`inline tabular-nums font-semibold ${
                  Math.abs(left) < 0.005 ? "text-positive" : "text-warningSoftInk"
                }`}
              >
                {left < -0.004 ? `-${formatNaira(-left)} (over)` : formatNaira(Math.max(0, left))}
              </dd>
            </div>
          )}
          {money.bankCharges > 0 && (
            <div data-testid="into-account">
              <dt className="inline text-mutedInk">Reaches the account: </dt>
              <dd className="inline tabular-nums font-semibold text-ink">{formatNaira(money.intoAccount)}</dd>
            </div>
          )}
          {money.creditNgn > 0 && (
            <div>
              <dt className="inline text-mutedInk">Kept as customer credit: </dt>
              <dd className="inline tabular-nums font-semibold text-ink">{formatNaira(money.creditNgn)}</dd>
            </div>
          )}
        </dl>
        <div className="flex flex-wrap gap-2">
          {left !== null && left > 0.004 && (
            <button
              type="button"
              onClick={onKeepLeftAsCredit}
              className="inline-flex min-h-[44px] items-center rounded-full border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink hover:bg-surfaceAlt"
            >
              Keep {formatNaira(left)} as customer credit
            </button>
          )}
          {canAutoApply && (
            <button
              type="button"
              onClick={onAutoApply}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink hover:bg-surfaceAlt"
            >
              <Wand2 className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
              Apply to oldest invoices first
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** What the customer owes before and after this receipt. */
export function CustomerBalanceStrip({
  customer,
  before,
  thisReceipt,
  after,
}: {
  readonly customer: string;
  readonly before: number;
  readonly thisReceipt: number;
  readonly after: number;
}) {
  return (
    <dl
      data-testid="receipt-balance-summary"
      aria-label={`${customer}'s account`}
      className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-borderSubtle bg-surfaceAlt px-4 py-3 text-xs sm:grid-cols-3"
    >
      <div>
        <dt className="text-mutedInk">Before this receipt</dt>
        <dd className="mt-0.5 tabular-nums text-sm font-semibold text-ink">{describeBalance(before)}</dd>
      </div>
      <div>
        <dt className="text-mutedInk">This receipt takes off</dt>
        <dd className="mt-0.5 tabular-nums text-sm font-semibold text-ink">{formatNaira(thisReceipt)}</dd>
      </div>
      <div>
        <dt className="text-mutedInk">After this receipt</dt>
        <dd className={`mt-0.5 tabular-nums text-sm font-semibold ${after < -0.004 ? "text-positive" : "text-ink"}`}>
          {describeBalance(after)}
        </dd>
      </div>
    </dl>
  );
}

/** The WHT credit note the customer owes us, and the ones still outstanding. */
export function WhtCertificatePanel({
  whtNgn,
  certificateNo,
  certificateDate,
  onChange,
  toCollect,
  currentId,
}: {
  readonly whtNgn: number;
  readonly certificateNo: string;
  readonly certificateDate: string;
  readonly onChange: (key: "whtCertificateNo" | "whtCertificateDate", value: string) => void;
  readonly toCollect: readonly WhtCertificateDue[];
  readonly currentId: string;
}) {
  const others = toCollect.filter((c) => c.id !== currentId);
  const total = others.reduce((sum, c) => sum + c.whtNgn, 0);
  if (whtNgn <= 0 && others.length === 0) return null;
  return (
    <div className={`${PANEL} space-y-3`} data-testid="wht-certificate-panel">
      {whtNgn > 0 && (
        <>
          <p className="text-xs text-ink">
            The customer kept <span className="font-semibold tabular-nums">{formatNaira(whtNgn)}</span> as WHT. Record
            their WHT credit note when it arrives: it is what lets you claim the tax back.
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="rcpt-wht-cert-no" className="block text-xs font-semibold text-ink">
                WHT Credit Note Number
              </label>
              <input
                id="rcpt-wht-cert-no"
                type="text"
                value={certificateNo}
                onChange={(e) => onChange("whtCertificateNo", e.target.value)}
                placeholder="Leave empty until it arrives"
                className={FIELD}
              />
            </div>
            <div>
              <label htmlFor="rcpt-wht-cert-date" className="block text-xs font-semibold text-ink">
                Credit Note Date
              </label>
              <DateField
                id="rcpt-wht-cert-date"
                value={certificateDate}
                onChange={(iso) => onChange("whtCertificateDate", iso)}
                wrapperClassName="mt-1.5"
                className={FIELD.replace("mt-1.5 ", "")}
              />
            </div>
          </div>
        </>
      )}
      {others.length > 0 && (
        <details data-testid="wht-to-collect">
          <summary className="flex min-h-[44px] cursor-pointer items-center text-xs font-semibold text-ink">
            {others.length} WHT credit note{others.length === 1 ? "" : "s"} still to collect ({formatNaira(total)})
          </summary>
          <ul className="mt-1 space-y-1 text-xs">
            {others.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  href={`/transactions/receive-money/${encodeURIComponent(c.id)}`}
                  className="inline-flex min-h-[44px] items-center font-semibold text-ink underline-offset-2 hover:underline sm:min-h-0"
                >
                  {c.reference} · {c.counterparty} · {c.date}
                </Link>
                <span className="tabular-nums text-mutedInk">{formatNaira(c.whtNgn)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** "Are you sure?" before voiding a posted receipt or removing a draft. */
export function ConfirmReceiptDialog({
  title,
  description,
  confirmLabel,
  busy,
  onConfirm,
  onCancel,
  reason,
}: {
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly busy: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  /** Ask why (e.g. a void): the confirm button waits until a reason is typed. */
  readonly reason?: { readonly value: string; readonly onChange: (value: string) => void; readonly placeholder?: string };
}) {
  const needsReason = reason !== undefined && reason.value.trim().length < 3;
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="max-w-md bg-surface" role="alertdialog">
        <DialogTitle className="text-base font-semibold text-ink">{title}</DialogTitle>
        <DialogDescription className="text-sm text-inkBody">{description}</DialogDescription>
        {reason && (
          <div>
            <label htmlFor="confirm-reason" className="block text-xs font-semibold text-ink">
              Reason (kept with the record)
            </label>
            <textarea
              id="confirm-reason"
              rows={2}
              value={reason.value}
              onChange={(e) => reason.onChange(e.target.value)}
              placeholder={reason.placeholder ?? "e.g. Charged in error: the customer paid on time"}
              className="mt-1.5 w-full rounded-xl border border-borderInteractive bg-surface p-3 text-sm text-ink"
            />
          </div>
        )}
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex min-h-[44px] items-center rounded-full border border-borderInteractive bg-surface px-4 text-sm font-medium text-ink hover:bg-surfaceAlt"
          >
            Keep it
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy || needsReason}
            title={needsReason ? "Type the reason first" : undefined}
            className="inline-flex min-h-[44px] items-center rounded-full border border-destructive/30 bg-destructiveSoft px-4 text-sm font-semibold text-destructiveSoftInk disabled:opacity-50"
          >
            {confirmLabel}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
