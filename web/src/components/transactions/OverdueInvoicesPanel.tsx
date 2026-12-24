"use client";

/**
 * Finance charges: the customer's overdue position, how the charge is worked out (percent of the
 * overdue balance or a flat fee per invoice), and their overdue invoices to tick and charge.
 * The sums are in finance-charge-rules.ts; this component only shows them. It reads the saved
 * transactions, so it is rendered by the editor after mount.
 */
import React from "react";
import { AlarmClock } from "lucide-react";
import { formatNaira, type TransactionLineItem } from "@/components/transactions/transactions-data";
import { TRANSACTIONS_STORE_EVENT, loadTransactions } from "@/components/transactions/transactions-store";
import { openDocumentsForParty } from "@/components/reports/ledger-report-rows";
import {
  CHARGE_BASIS_LABELS,
  chargeLineFor,
  chargeableInvoices,
  chargedThroughByInvoice,
  overdueSummary,
  type ChargeBasis,
  type LateFeePolicy,
  type OpenInvoice,
} from "@/components/transactions/finance-charge-rules";

interface OverdueInvoicesPanelProps {
  /** The finance charge being edited (its own lines don't count as earlier charges). */
  readonly chargeId: string;
  /** The customer's name as on their invoices; empty until a customer is picked. */
  readonly customerName: string;
  /** The charge date: days overdue are counted to it. */
  readonly asOf: string;
  /** What the customer owes now (all documents), or null when not known. */
  readonly balanceNgn: number | null;
  readonly basis: ChargeBasis;
  readonly rateText: string;
  readonly flatFeeText: string;
  readonly policy: LateFeePolicy;
  /** Invoices already charged on this document's lines (not offered again). */
  readonly alreadyOnCharge: readonly string[];
  /** The income account new charge lines go to. */
  readonly accountCode: string;
  readonly disabled?: boolean;
  readonly onBasisChange: (basis: ChargeBasis) => void;
  readonly onRateChange: (text: string) => void;
  readonly onFlatFeeChange: (text: string) => void;
  readonly onAdd: (lines: readonly TransactionLineItem[]) => void;
}

function displayDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function OverdueInvoicesPanel(props: OverdueInvoicesPanelProps) {
  const [version, setVersion] = React.useState(0);
  React.useEffect(() => {
    const refresh = () => setVersion((v) => v + 1);
    window.addEventListener(TRANSACTIONS_STORE_EVENT, refresh);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, refresh);
  }, []);
  const [picked, setPicked] = React.useState<ReadonlySet<string>>(new Set());

  const customer = props.customerName.trim();
  const { open, chargedThrough } = React.useMemo(() => {
    if (!customer) return { open: [] as OpenInvoice[], chargedThrough: new Map<string, string>() };
    const all = loadTransactions();
    const typeById = new Map(all.map((t) => [t.id, t.typeId]));
    const docs = openDocumentsForParty(customer, "receivable", props.chargeId).map((d) => ({
      ...d,
      typeId: typeById.get(d.txId),
    }));
    return { open: docs, chargedThrough: chargedThroughByInvoice(all, props.chargeId) };
    // version: re-read when the saved transactions change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer, props.chargeId, version]);

  const rate = Number(props.rateText);
  const ratePct = Number.isFinite(rate) && rate >= 0 ? rate : props.policy.ratePct;
  const flat = Number(props.flatFeeText);
  const flatFeeNgn = Number.isFinite(flat) && flat > 0 ? flat : props.policy.flatFeeNgn;
  const invoicesOnly = open.filter((d) => d.typeId !== "finance-charge");
  const summary = overdueSummary(invoicesOnly, props.asOf);
  const chargeable = chargeableInvoices({
    openInvoices: open,
    chargedThrough,
    asOf: props.asOf,
    basis: props.basis,
    ratePct,
    policy: props.policy,
    flatFeeNgn,
  }).filter((c) => !props.alreadyOnCharge.includes(c.txId));
  const pickedTotal = chargeable.filter((c) => picked.has(c.txId)).reduce((s, c) => s + c.chargeNgn, 0);
  const allTicked = chargeable.length > 0 && chargeable.every((c) => picked.has(c.txId));

  function toggle(id: string, on: boolean) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function add() {
    const stamp = Date.now().toString(36);
    const lines = chargeable
      .filter((c) => picked.has(c.txId))
      .map((c, i) =>
        chargeLineFor(c, {
          basis: props.basis,
          ratePct,
          asOf: props.asOf,
          accountCode: props.accountCode,
          id: `fc-${c.txId}-${stamp}-${i + 1}`,
        }),
      );
    if (lines.length > 0) props.onAdd(lines);
    setPicked(new Set());
  }

  const fieldClass =
    "mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink disabled:opacity-60";

  return (
    <section
      aria-labelledby="fc-panel-title"
      data-testid="overdue-invoices-panel"
      className="space-y-4 rounded-xl border border-borderSubtle bg-surfaceAlt px-4 py-4"
    >
      <div className="flex items-center gap-2">
        <AlarmClock className="h-4 w-4 text-mutedInk" aria-hidden="true" />
        <h2 id="fc-panel-title" className="text-sm font-semibold text-ink">
          Overdue invoices to charge
        </h2>
      </div>

      {customer ? (
        <dl data-testid="customer-overdue-summary" className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
          <div>
            <dt className="text-mutedInk">Owes you now</dt>
            <dd className="mt-0.5 tabular-nums text-sm font-semibold text-ink">
              {props.balanceNgn === null ? "—" : formatNaira(props.balanceNgn)}
            </dd>
          </div>
          <div>
            <dt className="text-mutedInk">Overdue</dt>
            <dd
              className={`mt-0.5 tabular-nums text-sm font-semibold ${summary.overdueNgn > 0 ? "text-destructiveSoftInk" : "text-ink"}`}
            >
              {formatNaira(summary.overdueNgn)}
              {summary.count > 0 && (
                <span className="ml-1 text-xs font-medium text-mutedInk">
                  ({summary.count} invoice{summary.count === 1 ? "" : "s"})
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-mutedInk">Oldest overdue</dt>
            <dd className="mt-0.5 tabular-nums text-sm font-semibold text-ink">
              {summary.oldestDays > 0 ? `${summary.oldestDays} day${summary.oldestDays === 1 ? "" : "s"}` : "None"}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="text-xs text-mutedInk">Pick the customer to see their overdue invoices.</p>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="fc-basis" className="block text-xs font-semibold text-ink">
            How the charge is worked out
          </label>
          <select
            id="fc-basis"
            value={props.basis}
            disabled={props.disabled}
            onChange={(e) => props.onBasisChange(e.target.value as ChargeBasis)}
            className={fieldClass}
          >
            <option value="percent">{CHARGE_BASIS_LABELS.percent}</option>
            <option value="flat">{CHARGE_BASIS_LABELS.flat}</option>
          </select>
        </div>
        {props.basis === "percent" ? (
          <div>
            <label htmlFor="fc-rate" className="block text-xs font-semibold text-ink">
              Monthly rate (%)
            </label>
            <input
              id="fc-rate"
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              value={props.rateText}
              disabled={props.disabled}
              onChange={(e) => props.onRateChange(e.target.value)}
              aria-describedby="fc-rate-hint"
              className={`${fieldClass} tabular-nums`}
            />
            <p id="fc-rate-hint" className="mt-1 text-xs text-mutedInk">
              On what is still owed, for each day overdue (a month counts as 30 days).
            </p>
          </div>
        ) : (
          <div>
            <label htmlFor="fc-flat" className="block text-xs font-semibold text-ink">
              Flat fee per invoice (₦)
            </label>
            <input
              id="fc-flat"
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              value={props.flatFeeText}
              disabled={props.disabled}
              onChange={(e) => props.onFlatFeeChange(e.target.value)}
              aria-describedby="fc-flat-hint"
              className={`${fieldClass} tabular-nums`}
            />
            <p id="fc-flat-hint" className="mt-1 text-xs text-mutedInk">
              Charged once on each overdue invoice.
            </p>
          </div>
        )}
      </div>
      {props.policy.graceDays > 0 && (
        <p className="text-xs text-mutedInk">
          Invoices {props.policy.graceDays} days overdue or less aren&apos;t charged yet (your grace period in Admin → Default Information).
        </p>
      )}

      {customer && (
        chargeable.length === 0 ? (
          <p data-testid="no-chargeable-invoices" className="text-xs text-mutedInk">
            {summary.count === 0
              ? `${customer} has no overdue invoices on ${displayDate(props.asOf)}.`
              : "No overdue invoice can be charged: each is already on this charge, charged up to this date, or still within the grace period."}
          </p>
        ) : (
          <div className="space-y-3">
            <div className="overflow-x-auto rounded-lg border border-borderSubtle bg-surface">
              <table className="w-full min-w-[520px] text-left text-xs">
                <thead className="border-b border-borderSubtle text-mutedInk">
                  <tr>
                    <th scope="col" className="w-10 px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label="Tick every overdue invoice"
                        checked={allTicked}
                        disabled={props.disabled}
                        onChange={(e) => {
                          for (const c of chargeable) toggle(c.txId, e.target.checked);
                        }}
                        className="h-4 w-4 accent-night"
                      />
                    </th>
                    <th scope="col" className="px-3 py-2 font-semibold">Invoice</th>
                    <th scope="col" className="px-3 py-2 font-semibold">Due</th>
                    <th scope="col" className="px-3 py-2 text-right font-semibold">Still owed</th>
                    <th scope="col" className="px-3 py-2 text-right font-semibold">Days</th>
                    <th scope="col" className="px-3 py-2 text-right font-semibold">Charge</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderSubtle">
                  {chargeable.map((c) => {
                    const id = `fc-inv-${c.txId}`;
                    return (
                      <tr key={c.txId}>
                        <td className="px-3 py-2">
                          <input
                            id={id}
                            type="checkbox"
                            checked={picked.has(c.txId)}
                            disabled={props.disabled}
                            onChange={(e) => toggle(c.txId, e.target.checked)}
                            aria-label={`Charge ${c.reference}`}
                            className="h-4 w-4 accent-night"
                          />
                        </td>
                        <td className="px-3 py-2 font-semibold text-ink">
                          <label htmlFor={id} className="cursor-pointer">
                            {c.reference}
                          </label>
                          {c.previouslyChargedThrough && (
                            <span className="block font-normal text-mutedInk">
                              Charged to {displayDate(c.previouslyChargedThrough)} already
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 tabular-nums text-ink">{displayDate(c.dueDate)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-ink">{formatNaira(c.outstandingNgn)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-ink">{c.daysCharged}</td>
                        <td className="px-3 py-2 text-right tabular-nums font-semibold text-ink">{formatNaira(c.chargeNgn)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-3">
              <span className="text-xs tabular-nums text-mutedInk">
                {picked.size > 0 ? `Ticked: ${formatNaira(pickedTotal)}` : "Tick the invoices to charge"}
              </span>
              <button
                type="button"
                onClick={add}
                disabled={props.disabled || picked.size === 0}
                className="inline-flex min-h-[44px] items-center rounded-full border border-borderInteractive bg-surface px-4 text-sm font-medium text-ink transition hover:bg-surfaceSubtle disabled:cursor-not-allowed disabled:opacity-50"
              >
                Add charges to the lines
              </button>
            </div>
          </div>
        )
      )}
    </section>
  );
}
