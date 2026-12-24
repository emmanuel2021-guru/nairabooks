"use client";

/**
 * The parts of the Bank Deposit screen: the bank account the money went into and how it was
 * banked, the receipts waiting to be banked, the items on this slip, charges taken out, and
 * the cash count. The rules behind them are in deposit-rules.ts.
 */
import React from "react";
import { Check, Plus, Trash2 } from "lucide-react";
import { MoneyInput } from "@/components/transactions/MoneyInput";
import { formatNaira, type TransactionLineItem } from "@/components/transactions/transactions-data";
import type { DepositAccountOption } from "@/components/transactions/receipt-rules";
import {
  NAIRA_DENOMINATIONS,
  cashCountTotal,
  sourceOptionFor,
  type AwaitingDepositItem,
  type CashCount,
  type DepositMoney,
  type NairaDenomination,
} from "@/components/transactions/deposit-rules";
import { roundNaira } from "@/lib/posting-rules";

const FIELD =
  "mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink";
const PANEL = "rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3";
const SMALL_BUTTON =
  "inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink hover:bg-surfaceAlt disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[38px]";

/** "1110 Operating Bank (NGN)" for an option (no "added when first used" note). */
export const optionAccountLabel = (o: DepositAccountOption) => `${o.code} ${o.name}`;

/** The bank account it went into, and how it was banked. */
export function DepositBankFields({
  bankCode,
  bankOptions,
  legacyName,
  method,
  methods,
  onBankChange,
  onMethodChange,
}: {
  readonly bankCode: string;
  readonly bankOptions: readonly DepositAccountOption[];
  /** An older deposit's free-text bank name, shown until an account is picked. */
  readonly legacyName?: string;
  readonly method: string;
  readonly methods: readonly string[];
  readonly onBankChange: (option: DepositAccountOption) => void;
  readonly onMethodChange: (method: string) => void;
}) {
  const picked = bankOptions.find((o) => o.code === bankCode);
  return (
    <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-2" data-testid="deposit-bank-fields">
      <legend className="sr-only">Where the money was banked</legend>
      <div>
        <label htmlFor="dep-bank" className="block text-xs font-semibold text-ink">
          Bank Account It Went Into
        </label>
        <select
          id="dep-bank"
          value={picked ? picked.code : ""}
          onChange={(e) => {
            const option = bankOptions.find((o) => o.code === e.target.value);
            if (option) onBankChange(option);
          }}
          className={FIELD}
        >
          {!picked && <option value="">{legacyName ? `${legacyName} (choose the account)` : "Choose a bank account"}</option>}
          {bankOptions.map((o) => (
            <option key={o.code} value={o.code}>
              {o.label}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-mutedInk">
          {picked?.virtual
            ? "Your chart has no bank account yet: this one is added the first time you post."
            : "Your bank accounts from the chart."}
        </p>
      </div>
      <div>
        <label htmlFor="dep-method" className="block text-xs font-semibold text-ink">
          How It Was Banked
        </label>
        <select id="dep-method" value={method} onChange={(e) => onMethodChange(e.target.value)} className={FIELD}>
          {!methods.includes(method) && method && <option value={method}>{method}</option>}
          {methods.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>
    </fieldset>
  );
}

/** Receipts recorded into the till, Undeposited Funds or POS clearing, not banked yet. */
export function AwaitingDepositList({
  items,
  disabled,
  onAdd,
  onAddAll,
}: {
  readonly items: readonly AwaitingDepositItem[];
  readonly disabled?: boolean;
  readonly onAdd: (item: AwaitingDepositItem) => void;
  readonly onAddAll: () => void;
}) {
  const total = roundNaira(items.reduce((s, i) => s + i.amountNgn, 0));
  return (
    <section aria-labelledby="dep-waiting-heading" className="space-y-2" data-testid="deposit-waiting">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="dep-waiting-heading" className="text-xs font-semibold text-ink">
            Waiting to Be Banked
          </h2>
          <p className="text-xs text-mutedInk">
            {items.length > 0
              ? `${items.length} receipt${items.length === 1 ? "" : "s"} · ${formatNaira(total)}`
              : "Receipts recorded into the till, Undeposited Funds or a POS clearing account show here."}
          </p>
        </div>
        {items.length > 1 && (
          <button type="button" onClick={onAddAll} disabled={disabled} className={SMALL_BUTTON}>
            <Plus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
            <span>Add all {items.length}</span>
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-borderInteractive bg-surfaceAlt px-4 py-3 text-xs font-medium text-mutedInk">
          Nothing is waiting to be banked on or before this date.
        </p>
      ) : (
        <ul aria-label="Receipts waiting to be banked" className="space-y-2">
          {items.map((item) => (
            <li key={item.txId}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onAdd(item)}
                aria-label={`Add ${item.reference}, ${formatNaira(item.amountNgn)} in ${item.accountLabel}`}
                className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-2xl border border-borderInteractive bg-surface px-4 py-2.5 text-left transition-colors duration-nb-fast hover:bg-surfaceAlt focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Plus className="h-4 w-4 shrink-0 text-mutedInk" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-ink">
                      {item.reference} · {item.party}
                    </span>
                    <span className="block truncate text-xs text-mutedInk">
                      {item.date} · {item.method || "Receipt"} · in {item.accountLabel}
                    </span>
                  </span>
                </span>
                <span className="shrink-0 tabular-nums text-sm font-semibold text-ink">{formatNaira(item.amountNgn)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The items on this deposit slip: ticked to include, picked receipts read only. */
export function DepositItemsTable({
  lines,
  sources,
  onUpdateLine,
  onRemoveLine,
  onAddManual,
}: {
  readonly lines: readonly TransactionLineItem[];
  readonly sources: readonly DepositAccountOption[];
  readonly onUpdateLine: (index: number, patch: Partial<TransactionLineItem>) => void;
  readonly onRemoveLine: (index: number) => void;
  readonly onAddManual: () => void;
}) {
  return (
    <section aria-labelledby="dep-items-heading" className="space-y-2" data-testid="deposit-items">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="dep-items-heading" className="text-xs font-semibold text-ink">
          On This Deposit Slip
        </h2>
        <button type="button" onClick={onAddManual} className={SMALL_BUTTON}>
          <Plus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
          <span>Add Item by Hand</span>
        </button>
      </div>
      {lines.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-borderInteractive bg-surfaceAlt px-4 py-3 text-xs font-medium text-mutedInk">
          No items yet. Add receipts from the list above, or add cash or cheques by hand.
        </p>
      ) : (
        <div className="divide-y divide-borderSubtle overflow-hidden rounded-2xl border border-borderSubtle bg-surface">
          {lines.map((line, index) => {
            const row = index + 1;
            const included = line.selected !== false;
            const picked = Boolean(line.linkedTxId);
            const name = line.description.trim() || `item ${row}`;
            const source = sourceOptionFor(line.accountCode, sources);
            return (
              <div
                key={line.id}
                className={`flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-start ${included ? "" : "opacity-70"}`}
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={included}
                  aria-label={`Include ${name}`}
                  onClick={() => onUpdateLine(index, { selected: !included })}
                  className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border transition sm:mt-0.5 sm:h-8 sm:w-8 ${
                    included ? "border-transparent bg-surfaceSubtle text-ink" : "border-borderInteractive bg-surface text-transparent"
                  }`}
                >
                  <Check className="h-4 w-4" aria-hidden="true" />
                </button>
                <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)]">
                  <div className="min-w-0">
                    <label htmlFor={`dep-desc-${line.id}`} className="sr-only">
                      Line {row} description
                    </label>
                    <input
                      id={`dep-desc-${line.id}`}
                      type="text"
                      value={line.description}
                      readOnly={picked}
                      title={picked ? "The receipt being banked. Remove the row to bank a different one." : undefined}
                      onChange={(e) => onUpdateLine(index, { description: e.target.value })}
                      placeholder="What is being banked (e.g. Cash drawer, 22 Dec)"
                      className={`min-h-[44px] w-full rounded-[10px] border border-borderSubtle px-3 text-sm font-semibold text-ink sm:min-h-[38px] ${
                        picked ? "bg-surfaceAlt" : "bg-surface"
                      }`}
                    />
                  </div>
                  <div className="min-w-0">
                    <label htmlFor={`dep-from-${line.id}`} className="sr-only">
                      Line {row} waiting in
                    </label>
                    {picked ? (
                      <p id={`dep-from-${line.id}`} className="flex min-h-[44px] items-center truncate text-xs text-mutedInk sm:min-h-[38px]">
                        From {line.accountCode}
                      </p>
                    ) : (
                      <select
                        id={`dep-from-${line.id}`}
                        value={source?.code ?? ""}
                        onChange={(e) => {
                          const option = sources.find((o) => o.code === e.target.value);
                          if (option) onUpdateLine(index, { accountCode: optionAccountLabel(option) });
                        }}
                        className="min-h-[44px] w-full rounded-[10px] border border-borderInteractive bg-surface px-2 text-xs font-medium text-ink sm:min-h-[38px]"
                      >
                        {!source && <option value="">{line.accountCode ? `${line.accountCode} (choose)` : "Waiting in…"}</option>}
                        {sources.map((o) => (
                          <option key={o.code} value={o.code}>
                            From {o.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <label htmlFor={`dep-amt-${line.id}`} className="sr-only">
                    Line {row} amount (NGN)
                  </label>
                  <MoneyInput
                    id={`dep-amt-${line.id}`}
                    value={line.unitPriceNgn}
                    readOnly={picked}
                    onValueChange={(amount) => onUpdateLine(index, { quantity: 1, unitPriceNgn: Math.max(0, roundNaira(amount)) })}
                    className={`min-h-[44px] w-36 rounded-[10px] border border-borderInteractive px-3 text-right tabular-nums text-sm font-semibold text-ink sm:min-h-[38px] ${
                      picked ? "bg-surfaceAlt" : "bg-surface"
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => onRemoveLine(index)}
                    aria-label={`Remove ${name}`}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-full text-mutedInk hover:bg-destructiveSoft hover:text-destructiveSoftInk sm:h-9 sm:w-9"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** Charges the bank or POS provider took out, and what reaches the bank. */
export function DepositChargesPanel({
  money,
  chargesNgn,
  onChargesChange,
}: {
  readonly money: DepositMoney;
  readonly chargesNgn: number;
  readonly onChargesChange: (amount: number) => void;
}) {
  return (
    <div className={`${PANEL} grid grid-cols-1 gap-4 sm:grid-cols-2`} data-testid="deposit-summary">
      <div>
        <label htmlFor="dep-charges" className="block text-xs font-semibold text-ink">
          Bank / POS Charges Taken Out (₦)
        </label>
        <MoneyInput
          id="dep-charges"
          value={chargesNgn}
          onValueChange={(v) => onChargesChange(Math.max(0, roundNaira(v)))}
          aria-describedby="dep-charges-hint"
          className={`${FIELD} text-right tabular-nums`}
        />
        <p id="dep-charges-hint" className="mt-1 text-xs text-mutedInk">
          POS and Paystack settlements arrive less their fee. It is booked to Bank Charges.
        </p>
      </div>
      <dl className="space-y-1.5 self-end text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-mutedInk">Items banked</dt>
          <dd className="tabular-nums font-semibold text-ink">{formatNaira(money.itemsNgn)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-mutedInk">Less charges</dt>
          <dd className="tabular-nums font-semibold text-ink">
            {money.chargesNgn > 0 ? `−${formatNaira(money.chargesNgn)}` : formatNaira(0)}
          </dd>
        </div>
        <div className="flex justify-between gap-3 border-t border-borderSubtle pt-1.5">
          <dt className="font-semibold text-ink">Into the bank</dt>
          <dd className="tabular-nums text-base font-bold text-ink">{formatNaira(money.intoBankNgn)}</dd>
        </div>
      </dl>
    </div>
  );
}

/** Count the notes and coins before the cash goes to the bank (optional). */
export function CashCountPanel({
  count,
  expectedNgn,
  onChange,
}: {
  readonly count: CashCount;
  readonly expectedNgn: number;
  readonly onChange: (count: CashCount) => void;
}) {
  const total = cashCountTotal(count);
  const difference = roundNaira(total - expectedNgn);
  const counted = total > 0;
  return (
    <details className="rounded-2xl border border-borderSubtle" data-testid="cash-count" open={counted || undefined}>
      <summary className="flex min-h-[44px] cursor-pointer items-center px-4 text-sm font-semibold text-ink">
        Count the cash (optional){counted ? ` · ${formatNaira(total)}` : ""}
      </summary>
      <div className="space-y-3 px-4 pb-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {NAIRA_DENOMINATIONS.map((d: NairaDenomination) => (
            <div key={d}>
              <label htmlFor={`dep-count-${d}`} className="block text-xs font-semibold text-ink">
                ₦{d.toLocaleString("en-NG")} {d >= 50 ? "notes" : "notes / coins"}
              </label>
              <input
                id={`dep-count-${d}`}
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                value={count[d] ?? ""}
                onChange={(e) => {
                  const n = Math.max(0, Math.floor(Number(e.target.value) || 0));
                  onChange({ ...count, [d]: n });
                }}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-right tabular-nums text-sm font-medium text-ink"
              />
            </div>
          ))}
        </div>
        <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3" aria-live="polite">
          <div>
            <dt className="text-xs text-mutedInk">Counted</dt>
            <dd className="tabular-nums font-semibold text-ink">{formatNaira(total)}</dd>
          </div>
          <div>
            <dt className="text-xs text-mutedInk">Cash on this slip</dt>
            <dd className="tabular-nums font-semibold text-ink">{formatNaira(expectedNgn)}</dd>
          </div>
          <div>
            <dt className="text-xs text-mutedInk">Difference</dt>
            <dd
              data-testid="cash-count-difference"
              className={`tabular-nums font-semibold ${counted && difference !== 0 ? "text-destructiveSoftInk" : "text-ink"}`}
            >
              {counted ? (difference === 0 ? "Matches" : `${difference > 0 ? "+" : "−"}${formatNaira(Math.abs(difference))}`) : "—"}
            </dd>
          </div>
        </dl>
        {counted && difference !== 0 && (
          <p role="status" className="text-xs font-semibold text-destructiveSoftInk">
            The count doesn&apos;t match the cash on this slip. Recount, or check the items before posting.
          </p>
        )}
      </div>
    </details>
  );
}
