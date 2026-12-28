"use client";

/**
 * The parts of an account register entry other documents don't have: the bank or cash account it
 * is for, money in / money out / transfer, lines with one amount each on accounts that suit the
 * direction, bank charges with the ₦50 transfer levy, the balance before and after, and the
 * cleared tick. State: useBankRegisterEditor.ts; rules: bank-register-rules.ts.
 */
import React from "react";
import { AlertTriangle, CheckCircle2, Plus, Trash2 } from "lucide-react";
import { MoneyInput } from "@/components/transactions/MoneyInput";
import { formatNaira } from "@/components/transactions/transactions-data";
import { parseAccountCode, roundNaira } from "@/lib/posting-rules";
import type { BankRegisterAccountProps, BankRegisterPanelProps } from "@/components/transactions/useBankRegisterEditor";

const FIELD =
  "mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink disabled:bg-surfaceAlt";
const NOTE = "flex items-start gap-2 rounded-xl border px-3 py-2 text-xs";

/** The bank or cash account the entry is for (in the editor's party slot). */
export function BankRegisterAccountField(p: BankRegisterAccountProps) {
  const picked = p.options.find((o) => o.code === p.accountCode);
  return (
    <div data-testid="register-account-field">
      <label htmlFor="register-account" className="block text-xs font-semibold text-ink">
        Bank or cash account
      </label>
      <select
        id="register-account"
        value={picked ? picked.code : ""}
        disabled={p.locked}
        aria-describedby="register-account-hint"
        onChange={(e) => {
          const option = p.options.find((o) => o.code === e.target.value);
          if (option) p.onChange(option);
        }}
        className={FIELD}
      >
        {!picked && <option value="">{p.legacyName ? `${p.legacyName} (choose the account)` : "Choose the account"}</option>}
        {p.options.map((o) => (
          <option key={o.code} value={o.code}>
            {o.label}
          </option>
        ))}
      </select>
      <p id="register-account-hint" className="mt-1 text-xs text-mutedInk">
        {picked?.virtual
          ? "Your chart has no bank or cash account yet: this one is added the first time you post."
          : "Your bank, cash and Paystack/POS accounts from the chart."}
      </p>
    </div>
  );
}

function LineAccountSelect({
  id,
  value,
  groups,
  disabled,
  label,
  onChange,
}: {
  readonly id: string;
  readonly value: string;
  readonly groups: BankRegisterPanelProps["lineGroups"];
  readonly disabled: boolean;
  readonly label: string;
  readonly onChange: (value: string) => void;
}) {
  const code = parseAccountCode(value);
  const listed = groups.some((g) => g.options.some((o) => parseAccountCode(o) === code));
  return (
    <select id={id} aria-label={label} value={listed ? groups.flatMap((g) => g.options).find((o) => parseAccountCode(o) === code) : value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={FIELD}>
      {!value && <option value="">Choose what it was for</option>}
      {value && !listed && <option value={value}>{value} (saved earlier)</option>}
      {groups.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

export function BankRegisterPanel(p: BankRegisterPanelProps) {
  const isTransfer = p.direction === "transfer";
  const first = p.lines[0];
  const balanceText =
    p.balance === null
      ? null
      : `${p.accountName || "This account"}: ${formatNaira(p.balance)} before, ${formatNaira(p.balanceAfter ?? p.balance)} after this entry.`;

  return (
    <div className="space-y-5" data-testid="bank-register-panel">
      <fieldset disabled={p.locked} className="space-y-2">
        <legend className="block text-xs font-semibold text-ink">Which way did the money move?</legend>
        <div role="radiogroup" aria-label="Which way did the money move?" className="flex flex-wrap gap-2">
          {p.directions.map((d) => {
            const active = d.direction === p.direction;
            return (
              <button
                key={d.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => p.onDirectionChange(d.direction)}
                className={`min-h-[44px] rounded-full border px-4 text-sm font-semibold transition ${
                  active ? "border-ink bg-ink text-surface" : "border-borderInteractive bg-surface text-ink hover:bg-surfaceAlt"
                }`}
              >
                {d.label}
              </button>
            );
          })}
        </div>
      </fieldset>

      {isTransfer ? (
        <fieldset disabled={p.locked} className="grid grid-cols-1 gap-4 sm:grid-cols-2" data-testid="register-transfer">
          <legend className="sr-only">Transfer</legend>
          <div>
            <label htmlFor="register-transfer-to" className="block text-xs font-semibold text-ink">
              Moved to
            </label>
            <select
              id="register-transfer-to"
              value={p.transferOptions.some((o) => o.code === p.transferToCode) ? p.transferToCode : ""}
              onChange={(e) => p.onTransferToChange(e.target.value)}
              className={FIELD}
            >
              <option value="">Choose the account</option>
              {p.transferOptions.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.label}
                </option>
              ))}
            </select>
            {p.transferOptions.length === 0 && (
              <p className="mt-1 text-xs text-mutedInk">Add a second bank or cash account in Admin → Chart of Accounts first.</p>
            )}
          </div>
          <div>
            <label htmlFor="register-transfer-amount" className="block text-xs font-semibold text-ink">
              Amount moved (₦)
            </label>
            <MoneyInput
              id="register-transfer-amount"
              value={first?.unitPriceNgn ?? 0}
              onValueChange={(v) => p.onLineChange(0, { unitPriceNgn: Math.max(0, roundNaira(v)), quantity: 1 })}
              className={`${FIELD} text-right tabular-nums`}
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="register-transfer-note" className="block text-xs font-semibold text-ink">
              Description <span className="font-normal text-mutedInk">(optional)</span>
            </label>
            <input
              id="register-transfer-note"
              type="text"
              placeholder="e.g. Petty cash top-up for the week"
              value={first?.description ?? ""}
              onChange={(e) => p.onLineChange(0, { description: e.target.value })}
              className={FIELD}
            />
          </div>
        </fieldset>
      ) : (
        <fieldset disabled={p.locked} className="space-y-3" data-testid="register-lines">
          <legend className="block text-xs font-semibold text-ink">
            {p.direction === "in" ? "What came in" : "What went out"}
          </legend>
          {p.lines.map((line, i) => (
            <div
              key={line.id}
              className="grid grid-cols-1 gap-3 rounded-xl border border-borderSubtle bg-surfaceAlt/40 p-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1.4fr)_minmax(120px,0.8fr)_auto] sm:items-end"
            >
              <div>
                <label htmlFor={`register-line-${i}-desc`} className="block text-xs font-medium text-mutedInk">
                  Line {i + 1} description
                </label>
                <input
                  id={`register-line-${i}-desc`}
                  type="text"
                  placeholder={p.direction === "in" ? "e.g. Owner's capital, loan received, interest" : "e.g. Bank charges, owner drawings, loan repayment"}
                  value={line.description}
                  onChange={(e) => p.onLineChange(i, { description: e.target.value })}
                  className={FIELD}
                />
              </div>
              <div>
                <label htmlFor={`register-line-${i}-account`} className="block text-xs font-medium text-mutedInk">
                  Account
                </label>
                <LineAccountSelect
                  id={`register-line-${i}-account`}
                  label={`Line ${i + 1} account`}
                  value={line.accountCode ?? ""}
                  groups={p.lineGroups}
                  disabled={p.locked}
                  onChange={(v) => p.onLineChange(i, { accountCode: v })}
                />
              </div>
              <div>
                <label htmlFor={`register-line-${i}-amount`} className="block text-xs font-medium text-mutedInk">
                  Amount (₦)
                </label>
                <MoneyInput
                  id={`register-line-${i}-amount`}
                  value={roundNaira((line.quantity ?? 1) * line.unitPriceNgn)}
                  onValueChange={(v) => p.onLineChange(i, { unitPriceNgn: Math.max(0, roundNaira(v)), quantity: 1 })}
                  className={`${FIELD} text-right tabular-nums`}
                />
              </div>
              {p.lines.length > 1 && !p.locked ? (
                <button
                  type="button"
                  onClick={() => p.onRemoveLine(i)}
                  aria-label={`Remove line ${i + 1}`}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-mutedInk hover:bg-surfaceAlt hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : (
                <span className="hidden sm:block sm:w-11" />
              )}
            </div>
          ))}
          {!p.locked && (
            <button
              type="button"
              onClick={p.onAddLine}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive px-4 text-sm font-semibold text-ink hover:bg-surfaceAlt"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add line
            </button>
          )}
        </fieldset>
      )}

      <fieldset disabled={p.locked} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <legend className="sr-only">Bank charges</legend>
        <div>
          <label htmlFor="register-charges" className="block text-xs font-semibold text-ink">
            Bank charges taken (₦)
          </label>
          <MoneyInput
            id="register-charges"
            aria-describedby="register-charges-hint"
            value={p.chargesNgn}
            onValueChange={(v) => p.onChargesChange(Math.max(0, roundNaira(v)))}
            className={`${FIELD} text-right tabular-nums`}
          />
          <p id="register-charges-hint" className="mt-1 text-xs text-mutedInk">
            {p.direction === "in"
              ? "Taken out of the money received (levy, SMS or POS fee). Booked as bank charges."
              : "Transfer fee or SMS charge that left the account with it. Booked as bank charges."}
          </p>
          {p.levyApplies && p.chargesNgn === 0 && !p.locked && (
            <button
              type="button"
              onClick={p.onAddLevy}
              aria-label={`Add the ₦${p.levyNgn} transfer levy as a bank charge`}
              className="mt-2 inline-flex min-h-[44px] items-center rounded-full border border-borderInteractive px-3 text-xs font-semibold text-ink hover:bg-surfaceAlt"
            >
              + ₦{p.levyNgn} transfer levy (receipts of ₦10,000 or more)
            </button>
          )}
        </div>
        <dl className="space-y-1 self-end rounded-xl border border-borderSubtle bg-surfaceAlt px-4 py-3 text-sm" data-testid="register-summary">
          <div className="flex justify-between gap-3">
            <dt className="text-mutedInk">{isTransfer ? "Amount moved" : "Lines"}</dt>
            <dd className="tabular-nums font-medium text-ink">{formatNaira(p.money.amountNgn)}</dd>
          </div>
          {p.money.chargesNgn > 0 && (
            <div className="flex justify-between gap-3">
              <dt className="text-mutedInk">Bank charges</dt>
              <dd className="tabular-nums font-medium text-ink">{formatNaira(p.money.chargesNgn)}</dd>
            </div>
          )}
          <div className="flex justify-between gap-3 border-t border-borderSubtle pt-1">
            <dt className="font-semibold text-ink">{p.money.accountChangeNgn >= 0 ? "Into the account" : "Out of the account"}</dt>
            <dd className="tabular-nums font-bold text-ink" data-testid="register-account-change">
              {formatNaira(Math.abs(p.money.accountChangeNgn))}
            </dd>
          </div>
          {balanceText && (
            <p data-testid="register-balance" className={`pt-1 text-xs ${p.overdrawn ? "font-semibold text-warningSoftInk" : "text-mutedInk"}`}>
              {balanceText}
            </p>
          )}
        </dl>
      </fieldset>

      {p.overdrawn && (
        <p role="alert" data-testid="register-overdrawn" className={`${NOTE} border-warning/40 bg-warningSoft font-semibold text-ink`}>
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warningSoftInk" aria-hidden="true" />
          <span>This takes the account below zero in your books. Check the bank balance before posting.</span>
        </p>
      )}

    </div>
  );
}

/**
 * Seen on the bank statement or not. Outside the editor's locked fields: a posted entry can be
 * marked cleared without being changed.
 */
export function BankRegisterClearedCard(p: Pick<BankRegisterPanelProps, "canMarkCleared" | "clearedOn" | "onMarkCleared" | "today"> & { readonly busy: boolean }) {
  if (!p.canMarkCleared) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-borderSubtle px-4 py-3" data-testid="register-cleared">
      <p className="flex items-center gap-2 text-sm text-ink">
        {p.clearedOn ? (
          <>
            <CheckCircle2 className="h-4 w-4 text-positive" aria-hidden="true" />
            {p.clearedOn === "yes" ? "Cleared on the bank statement." : `Cleared on the bank statement on ${p.clearedOn}.`}
          </>
        ) : (
          "Not yet seen on the bank statement."
        )}
      </p>
      <button
        type="button"
        disabled={p.busy}
        onClick={() => p.onMarkCleared(p.clearedOn ? null : p.today)}
        className="min-h-[44px] rounded-full border border-borderInteractive px-4 text-sm font-semibold text-ink hover:bg-surfaceAlt disabled:opacity-50"
      >
        {p.clearedOn ? "Mark as not cleared" : "Mark as cleared"}
      </button>
    </div>
  );
}
