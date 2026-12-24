"use client";

/**
 * Credit notes: how the credit is given, the invoice it is for (its lines fill in at the price
 * the customer was charged), the bank account a refund comes from, and the customer's balance
 * before and after. The rules are in credit-memo-rules.ts; this component only shows them. It
 * reads the saved transactions, so the editor renders it after mount.
 */
import React from "react";
import { ReceiptText } from "lucide-react";
import { formatNaira, type TransactionLineItem, type TransactionRecord } from "@/components/transactions/transactions-data";
import { TRANSACTIONS_STORE_EVENT, loadTransactions } from "@/components/transactions/transactions-store";
import { openDocumentsForParty } from "@/components/reports/ledger-report-rows";
import { describeBalance, type DepositAccountOption } from "@/components/transactions/receipt-rules";
import {
  CREDIT_MEMO_METHOD_LABELS,
  balanceAfterCredit,
  creditLinesFromInvoice,
  creditMemoKind,
  creditOnAccount,
  creditableInvoices,
  creditedQuantities,
  type CreditMemoKind,
  type CreditableInvoice,
} from "@/components/transactions/credit-memo-rules";

interface CreditNotePanelProps {
  /** The credit note being edited (it is left out of the balances and earlier credits). */
  readonly creditNoteId: string;
  /** The customer's name as on their invoices; empty until a customer is picked. */
  readonly customerName: string;
  /** What the customer owes now without this credit note (negative: in credit), or null. */
  readonly balanceNgn: number | null;
  readonly method: string;
  readonly invoiceId: string;
  /** An invoice number typed on an older credit memo (before invoices could be picked). */
  readonly typedInvoiceRef?: string;
  readonly refundAccountCode: string;
  readonly refundAccounts: readonly DepositAccountOption[];
  /** This credit note's total, VAT included. */
  readonly totalNgn: number;
  /** The account credit lines go to (Sales Returns). */
  readonly returnsAccount: string;
  readonly disabled?: boolean;
  readonly onMethodChange: (method: string) => void;
  readonly onInvoiceChange: (invoiceId: string) => void;
  readonly onRefundAccountChange: (code: string) => void;
  /** Replace the lines with these (copied from the invoice). */
  readonly onUseLines: (lines: readonly TransactionLineItem[]) => void;
  /** The amount of a refund of credit already on their account. */
  readonly onRefundCreditAmount: (amount: number) => void;
}

const KINDS: readonly CreditMemoKind[] = ["reduce", "refund", "refund-credit"];
const KIND_HINTS: Readonly<Record<CreditMemoKind, string>> = {
  reduce: "The credit comes off their invoice or account. No money moves.",
  refund: "You pay the money back now from a bank or till account.",
  "refund-credit": "They already have credit with you (an overpayment or an earlier credit note): pay it back.",
};

export function CreditNotePanel(props: CreditNotePanelProps) {
  const [version, setVersion] = React.useState(0);
  React.useEffect(() => {
    const refresh = () => setVersion((v) => v + 1);
    window.addEventListener(TRANSACTIONS_STORE_EVENT, refresh);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, refresh);
  }, []);

  const customer = props.customerName.trim();
  const kind = creditMemoKind(props.method);
  const { invoices, all } = React.useMemo(() => {
    const txs = loadTransactions();
    if (!customer) return { invoices: [] as CreditableInvoice[], all: txs };
    return { invoices: creditableInvoices(openDocumentsForParty(customer, "receivable", props.creditNoteId), txs), all: txs };
    // version: re-read when the saved transactions change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer, props.creditNoteId, version]);

  const picked: TransactionRecord | undefined = props.invoiceId ? all.find((t) => t.id === props.invoiceId) : undefined;
  const pickedOpen = invoices.find((i) => i.txId === props.invoiceId);
  const outstanding = pickedOpen?.outstandingNgn ?? 0;
  const credit = creditOnAccount(props.balanceNgn);
  const after =
    props.balanceNgn === null ? null : balanceAfterCredit(props.balanceNgn, { paymentMethod: props.method, amountNgn: props.totalNgn });
  const overInvoice = kind === "reduce" && pickedOpen && props.totalNgn > outstanding + 0.005;

  function fillFromInvoice() {
    if (!picked) return;
    const credited = creditedQuantities(picked.id, all, props.creditNoteId);
    props.onUseLines(creditLinesFromInvoice(picked, credited, props.returnsAccount));
  }

  const fieldClass =
    "mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink disabled:opacity-60";

  return (
    <section
      aria-labelledby="cn-panel-title"
      data-testid="credit-note-panel"
      className="space-y-4 rounded-xl border border-borderSubtle bg-surfaceAlt px-4 py-4"
    >
      <div className="flex items-center gap-2">
        <ReceiptText className="h-4 w-4 text-mutedInk" aria-hidden="true" />
        <h2 id="cn-panel-title" className="text-sm font-semibold text-ink">
          What is being credited
        </h2>
      </div>

      <fieldset>
        <legend className="text-xs font-semibold text-ink">How the credit is given</legend>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {KINDS.map((k) => {
            const label = CREDIT_MEMO_METHOD_LABELS[k];
            const on = kind === k;
            return (
              <label
                key={k}
                className={`flex min-h-[44px] cursor-pointer items-start gap-2 rounded-xl border px-3 py-2 text-sm transition ${
                  on ? "border-night bg-surface font-semibold text-ink" : "border-borderInteractive bg-surface text-ink"
                } ${props.disabled ? "cursor-not-allowed opacity-60" : ""}`}
              >
                <input
                  type="radio"
                  name="cn-method"
                  value={label}
                  checked={on}
                  disabled={props.disabled}
                  onChange={() => props.onMethodChange(label)}
                  className="mt-1 h-4 w-4 accent-night"
                />
                <span>{label}</span>
              </label>
            );
          })}
        </div>
        <p className="mt-1.5 text-xs text-mutedInk">{KIND_HINTS[kind]}</p>
      </fieldset>

      {customer && (
        <dl data-testid="credit-note-balance" aria-label={`${customer}'s account`} className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
          <div>
            <dt className="text-mutedInk">Before this credit note</dt>
            <dd className="mt-0.5 tabular-nums text-sm font-semibold text-ink">
              {props.balanceNgn === null ? "—" : describeBalance(props.balanceNgn)}
            </dd>
          </div>
          <div>
            <dt className="text-mutedInk">{kind === "refund" ? "Refunded now" : kind === "refund-credit" ? "Credit refunded" : "Credit given"}</dt>
            <dd className="mt-0.5 tabular-nums text-sm font-semibold text-ink">{formatNaira(props.totalNgn)}</dd>
          </div>
          <div>
            <dt className="text-mutedInk">After this credit note</dt>
            <dd className={`mt-0.5 tabular-nums text-sm font-semibold ${after !== null && after < -0.004 ? "text-positive" : "text-ink"}`}>
              {after === null ? "—" : describeBalance(after)}
            </dd>
          </div>
        </dl>
      )}

      {!customer ? (
        <p className="text-xs text-mutedInk">Pick the customer to see their invoices and balance.</p>
      ) : kind === "refund-credit" ? (
        <div>
          <label htmlFor="cn-refund-credit" className="block text-xs font-semibold text-ink">
            Amount to refund (₦)
          </label>
          <input
            id="cn-refund-credit"
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={props.totalNgn > 0 ? String(props.totalNgn) : ""}
            disabled={props.disabled}
            onChange={(e) => props.onRefundCreditAmount(Number(e.target.value) || 0)}
            aria-describedby="cn-refund-credit-hint"
            className={`${fieldClass} tabular-nums`}
          />
          <p id="cn-refund-credit-hint" className="mt-1 text-xs text-mutedInk">
            {credit > 0 ? `${customer} has ${formatNaira(credit)} of credit with you.` : `${customer} has no credit on their account.`}
          </p>
        </div>
      ) : (
        <div>
          <label htmlFor="cn-invoice" className="block text-xs font-semibold text-ink">
            Invoice being credited
          </label>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <select
              id="cn-invoice"
              value={props.invoiceId}
              disabled={props.disabled}
              onChange={(e) => props.onInvoiceChange(e.target.value)}
              aria-describedby="cn-invoice-hint"
              className={fieldClass}
            >
              <option value="">Not for one invoice (taken off the oldest first)</option>
              {invoices.map((i) => (
                <option key={i.txId} value={i.txId}>
                  {i.reference} · {formatNaira(i.outstandingNgn)} still owed
                </option>
              ))}
              {/* A picked invoice that is now fully credited or paid stays listed. */}
              {picked && !pickedOpen && <option value={picked.id}>{picked.reference}</option>}
            </select>
            <button
              type="button"
              onClick={fillFromInvoice}
              disabled={props.disabled || !picked}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full border border-borderInteractive bg-surface px-4 text-sm font-medium text-ink transition hover:bg-surfaceAlt disabled:opacity-50"
            >
              Copy its lines
            </button>
          </div>
          <p id="cn-invoice-hint" className="mt-1 text-xs text-mutedInk">
            {picked
              ? pickedOpen
                ? `${picked.reference} still owes ${formatNaira(outstanding)}. Copy its lines, then change the quantities to what is being credited.`
                : `${picked.reference} has nothing left owing.`
              : invoices.length === 0
                ? `${customer} has no unpaid invoices.`
                : "Pick an invoice to credit it at the prices charged."}
            {props.typedInvoiceRef && !picked ? ` Typed on this record: ${props.typedInvoiceRef}.` : ""}
          </p>
          {overInvoice && (
            <p role="status" data-testid="credit-over-invoice" className="mt-1 text-xs font-medium text-warningSoftInk">
              This is more than {picked?.reference} still owes. Lower it, or choose &ldquo;{CREDIT_MEMO_METHOD_LABELS.refund}&rdquo; for the part already paid.
            </p>
          )}
        </div>
      )}

      {customer && kind !== "reduce" && (
        <div>
          <label htmlFor="cn-refund-account" className="block text-xs font-semibold text-ink">
            Refund paid from
          </label>
          <select
            id="cn-refund-account"
            value={props.refundAccountCode}
            disabled={props.disabled}
            onChange={(e) => props.onRefundAccountChange(e.target.value)}
            className={fieldClass}
          >
            <option value="">Pick a bank or till account</option>
            {props.refundAccounts.map((a) => (
              <option key={a.code} value={a.code}>
                {a.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </section>
  );
}
