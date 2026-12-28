"use client";

/**
 * Supplier credits: how the credit is given, the bill it is for (its lines fill in at the price
 * billed, and the WHT it held back is given back), the bank account a refund came into, and what
 * you owe the supplier before and after. The rules are in supplier-credit-rules.ts; this component
 * only shows them. It reads the saved transactions, so the editor renders it after mount.
 */
import React from "react";
import { ReceiptText } from "lucide-react";
import { formatNaira, type TransactionLineItem, type TransactionRecord } from "@/components/transactions/transactions-data";
import { TRANSACTIONS_STORE_EVENT, loadTransactions } from "@/components/transactions/transactions-store";
import { openDocumentsForParty } from "@/components/reports/ledger-report-rows";
import type { DepositAccountOption } from "@/components/transactions/receipt-rules";
import {
  SUPPLIER_CREDIT_METHOD_LABELS,
  balanceAfterSupplierCredit,
  billWhtRatePct,
  creditLinesFromBill,
  creditableBills,
  creditedBillQuantities,
  describeSupplierBalance,
  supplierCreditKind,
  type CreditableBill,
  type SupplierCreditKind,
} from "@/components/transactions/supplier-credit-rules";

interface SupplierCreditPanelProps {
  /** The credit being edited (it is left out of the balances and earlier credits). */
  readonly creditId: string;
  /** The supplier's name as on their bills; empty until a supplier is picked. */
  readonly supplierName: string;
  /** What you owe the supplier now without this credit (negative: they owe you), or null. */
  readonly balanceNgn: number | null;
  readonly method: string;
  readonly billId: string;
  /** A bill number typed on an older credit (before bills could be picked). */
  readonly typedBillRef?: string;
  readonly refundAccountCode: string;
  readonly refundAccounts: readonly DepositAccountOption[];
  /** This credit's total, VAT included. */
  readonly totalNgn: number;
  /** WHT given back on this credit. */
  readonly whtNgn: number;
  /** The account copied lines use when the bill line's own can't be used. */
  readonly fallbackAccount: string;
  readonly disabled?: boolean;
  readonly onMethodChange: (method: string) => void;
  /** A bill was picked (or cleared): its id, number and the WHT rate it held back. */
  readonly onBillChange: (billId: string, billReference: string, whtRatePct: number) => void;
  readonly onRefundAccountChange: (code: string) => void;
  /** Replace the lines with these (copied from the bill). */
  readonly onUseLines: (lines: readonly TransactionLineItem[]) => void;
}

const KINDS: readonly SupplierCreditKind[] = ["reduce", "refund"];
const KIND_HINTS: Readonly<Record<SupplierCreditKind, string>> = {
  reduce: "The credit comes off their bill, or what you owe them. No money moves.",
  refund: "The supplier paid the money back into one of your bank or till accounts.",
};

export function SupplierCreditPanel(props: SupplierCreditPanelProps) {
  const [version, setVersion] = React.useState(0);
  React.useEffect(() => {
    const refresh = () => setVersion((v) => v + 1);
    window.addEventListener(TRANSACTIONS_STORE_EVENT, refresh);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, refresh);
  }, []);

  const supplier = props.supplierName.trim();
  const kind = supplierCreditKind(props.method);
  const { bills, all } = React.useMemo(() => {
    const txs = loadTransactions();
    if (!supplier) return { bills: [] as CreditableBill[], all: txs };
    return { bills: creditableBills(openDocumentsForParty(supplier, "payable", props.creditId), txs), all: txs };
    // version: re-read when the saved transactions change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supplier, props.creditId, version]);

  const picked: TransactionRecord | undefined = props.billId ? all.find((t) => t.id === props.billId) : undefined;
  const pickedOpen = bills.find((b) => b.txId === props.billId);
  const outstanding = pickedOpen?.outstandingNgn ?? 0;
  const net = Math.round((props.totalNgn - props.whtNgn) * 100) / 100;
  const after =
    props.balanceNgn === null
      ? null
      : balanceAfterSupplierCredit(props.balanceNgn, { paymentMethod: props.method, amountNgn: props.totalNgn, whtAmountNgn: props.whtNgn });
  const overBill = kind === "reduce" && pickedOpen && net > outstanding + 0.005;

  function pickBill(id: string) {
    const bill = id ? all.find((t) => t.id === id) : undefined;
    props.onBillChange(id, bill?.reference ?? "", bill ? billWhtRatePct(bill) : 0);
  }

  function fillFromBill() {
    if (!picked) return;
    const credited = creditedBillQuantities(picked.id, all, props.creditId);
    props.onUseLines(creditLinesFromBill(picked, credited, props.fallbackAccount));
  }

  const fieldClass =
    "mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink disabled:opacity-60";

  return (
    <section
      aria-labelledby="sc-panel-title"
      data-testid="supplier-credit-panel"
      className="space-y-4 rounded-xl border border-borderSubtle bg-surfaceAlt px-4 py-4"
    >
      <div className="flex items-center gap-2">
        <ReceiptText className="h-4 w-4 text-mutedInk" aria-hidden="true" />
        <h2 id="sc-panel-title" className="text-sm font-semibold text-ink">
          What the supplier is crediting
        </h2>
      </div>

      <fieldset>
        <legend className="text-xs font-semibold text-ink">How the credit is settled</legend>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {KINDS.map((k) => {
            const label = SUPPLIER_CREDIT_METHOD_LABELS[k];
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
                  name="sc-method"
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

      {supplier && (
        <dl data-testid="supplier-credit-balance" aria-label={`What you owe ${supplier}`} className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
          <div>
            <dt className="text-mutedInk">Before this credit</dt>
            <dd className="mt-0.5 tabular-nums text-sm font-semibold text-ink">
              {props.balanceNgn === null ? "—" : describeSupplierBalance(props.balanceNgn)}
            </dd>
          </div>
          <div>
            <dt className="text-mutedInk">{kind === "refund" ? "Refunded to you" : "Comes off what you owe"}</dt>
            <dd className="mt-0.5 tabular-nums text-sm font-semibold text-ink">{formatNaira(net)}</dd>
          </div>
          <div>
            <dt className="text-mutedInk">After this credit</dt>
            <dd className={`mt-0.5 tabular-nums text-sm font-semibold ${after !== null && after < -0.004 ? "text-positive" : "text-ink"}`}>
              {after === null ? "—" : describeSupplierBalance(after)}
            </dd>
          </div>
        </dl>
      )}

      {!supplier ? (
        <p className="text-xs text-mutedInk">Pick the supplier to see their bills and what you owe them.</p>
      ) : (
        <div>
          <label htmlFor="sc-bill" className="block text-xs font-semibold text-ink">
            Bill being credited
          </label>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <select
              id="sc-bill"
              value={props.billId}
              disabled={props.disabled}
              onChange={(e) => pickBill(e.target.value)}
              aria-describedby="sc-bill-hint"
              className={fieldClass}
            >
              <option value="">Not for one bill (taken off the oldest first)</option>
              {bills.map((b) => (
                <option key={b.txId} value={b.txId}>
                  {b.reference} · {formatNaira(b.outstandingNgn)} still owed
                </option>
              ))}
              {/* A picked bill that is now fully paid or credited stays listed. */}
              {picked && !pickedOpen && <option value={picked.id}>{picked.reference}</option>}
            </select>
            <button
              type="button"
              onClick={fillFromBill}
              disabled={props.disabled || !picked}
              aria-label={picked ? `Copy the lines of ${picked.reference}` : "Copy the bill's lines"}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full border border-borderInteractive bg-surface px-4 text-sm font-medium text-ink transition hover:bg-surfaceAlt disabled:opacity-50"
            >
              Copy its lines
            </button>
          </div>
          <p id="sc-bill-hint" className="mt-1 text-xs text-mutedInk">
            {picked
              ? pickedOpen
                ? `You still owe ${formatNaira(outstanding)} on ${picked.reference}. Copy its lines, then change the quantities to what is being credited.`
                : `${picked.reference} has nothing left owing.`
              : bills.length === 0
                ? `You have no unpaid bills from ${supplier}.`
                : "Pick a bill to credit it at the prices billed."}
            {props.typedBillRef && !props.billId ? ` Typed on this record: ${props.typedBillRef}.` : ""}
          </p>
          {props.whtNgn > 0 && (
            <p data-testid="supplier-credit-wht" className="mt-1 text-xs text-mutedInk">
              {picked?.reference ?? "The bill"} held back WHT, so {formatNaira(props.whtNgn)} of WHT is given back on this credit.
            </p>
          )}
          {overBill && (
            <p role="status" data-testid="supplier-credit-over-bill" className="mt-1 text-xs font-medium text-warningSoftInk">
              This is more than you still owe on {picked?.reference}. Lower it, or choose &ldquo;{SUPPLIER_CREDIT_METHOD_LABELS.refund}&rdquo; for the part you already paid.
            </p>
          )}
        </div>
      )}

      {supplier && kind === "refund" && (
        <div>
          <label htmlFor="sc-refund-account" className="block text-xs font-semibold text-ink">
            Refund paid into
          </label>
          <select
            id="sc-refund-account"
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
