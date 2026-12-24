"use client";

/**
 * The supplier payment run's page body: where the money comes from (and whether the bank's
 * book balance covers it), every supplier's unpaid bills to pick from, the run grouped by
 * supplier with what is paid, WHT held back and their bank details, the totals, the bank upload
 * file and what it posts. usePaymentRunEditor.ts feeds this; payment-run-rules.ts holds the rules.
 */
import React, { useId, useState } from "react";
import { Download, Plus, Trash2 } from "lucide-react";
import { StatusPill } from "@/components/workspace/DashboardKit";
import { MoneyInput } from "@/components/transactions/MoneyInput";
import { formatNaira } from "@/components/admin/party-rules";
import { roundNaira } from "@/lib/posting-rules";
import {
  RUN_WHT_RATES,
  isOverdue,
  type BankCover,
  type RunBill,
  type RunStage,
  type RunTotals,
  type RunWhtRate,
  type SupplierBank,
} from "@/components/transactions/payment-run-rules";

export interface PaymentRunLineView {
  readonly id: string;
  readonly reference: string;
  /** False on runs saved before bills were linked. */
  readonly linked: boolean;
  readonly dueDate?: string;
  /** Still owed on the bill before this run (undefined on unlinked lines). */
  readonly owedNgn?: number;
  readonly amountNgn: number;
  readonly whtRatePct: RunWhtRate;
  readonly whtAllowed: boolean;
}

export interface PaymentRunGroupView {
  readonly supplier: string;
  readonly bank: SupplierBank | null;
  readonly grossNgn: number;
  readonly whtNgn: number;
  readonly netNgn: number;
  readonly lines: readonly PaymentRunLineView[];
}

export interface PaymentRunPanelProps {
  readonly stage: RunStage;
  readonly stageLabel: string;
  readonly linesLocked: boolean;
  readonly approvedBy?: string;
  readonly approvedAt?: string;
  readonly preparedBy?: string;
  readonly bankOptions: readonly { readonly code: string; readonly label: string }[];
  readonly payFromCode: string;
  /** Runs saved before the bank was picked from the chart. */
  readonly legacyBankLabel?: string;
  readonly onPayFromChange: (code: string) => void;
  readonly cover: BankCover;
  readonly paymentMethod: string;
  readonly methodOptions: readonly string[];
  readonly onPaymentMethodChange: (method: string) => void;
  readonly filters: { readonly dueBy: string; readonly supplier: string; readonly overdueOnly: boolean };
  readonly suppliers: readonly string[];
  readonly onFiltersChange: (f: Partial<{ dueBy: string; supplier: string; overdueOnly: boolean }>) => void;
  readonly today: string;
  /** Saved bills have been read (after mount). */
  readonly loaded: boolean;
  readonly visibleBills: readonly RunBill[];
  readonly onAddBill: (bill: RunBill) => void;
  readonly onAddAll: () => void;
  readonly groups: readonly PaymentRunGroupView[];
  readonly onAmountChange: (lineId: string, amount: number) => void;
  readonly onWhtRateChange: (lineId: string, rate: RunWhtRate) => void;
  readonly onRemoveLine: (lineId: string) => void;
  readonly totals: RunTotals;
  readonly onDownloadBankFile: () => void;
  readonly fileNote: string | null;
  /** What the run posts (the editor's journal preview). */
  readonly preview: React.ReactNode;
}

const BUTTON =
  "inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-full border border-borderInteractive bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-surfaceAlt disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[38px]";
const FIELD =
  "min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink disabled:opacity-60";
const LABEL = "block text-xs font-semibold text-ink";

const displayDate = (iso?: string) => {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return y && m && d ? `${d}/${m}/${y}` : iso;
};

const stageTone = (stage: RunStage) =>
  stage === "paid" ? "positive" : stage === "voided" ? "negative" : stage === "draft" ? "neutral" : "warning";

export function PaymentRunPanel(props: PaymentRunPanelProps) {
  const uid = useId();
  const [minusNote, setMinusNote] = useState<string | null>(null);
  const { totals, cover } = props;
  const allShown = props.visibleBills.reduce((s, b) => s + b.outstandingNgn, 0);

  return (
    <div className="space-y-5" data-testid="payment-run">
      {/* Where the money comes from */}
      <section aria-labelledby={`${uid}-from`} className="rounded-2xl border border-borderSubtle bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id={`${uid}-from`} className="text-sm font-semibold text-ink">Pay from</h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-mutedInk">
            <StatusPill tone={stageTone(props.stage)}>{props.stageLabel}</StatusPill>
            {props.approvedBy && (
              <span data-testid="run-approval">
                Approved by {props.approvedBy}
                {props.approvedAt ? ` on ${displayDate(props.approvedAt.slice(0, 10))}` : ""}
              </span>
            )}
            {!props.approvedBy && props.preparedBy && <span>Prepared by {props.preparedBy}</span>}
          </div>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${uid}-bank`} className={LABEL}>Bank account</label>
            <select
              id={`${uid}-bank`}
              aria-label="Bank account the run is paid from"
              value={props.payFromCode}
              disabled={props.linesLocked}
              onChange={(e) => props.onPayFromChange(e.target.value)}
              className={`mt-1.5 ${FIELD}`}
            >
              {!props.payFromCode && <option value="">Pick a bank account</option>}
              {props.bankOptions.map((o) => (
                <option key={o.code} value={o.code}>{o.label}</option>
              ))}
            </select>
            {props.legacyBankLabel && (
              <p className="mt-1 text-xs text-mutedInk">
                Saved before banks came from your chart as &ldquo;{props.legacyBankLabel}&rdquo;; it was posted to your main bank account.
              </p>
            )}
            {props.bankOptions.length === 0 && (
              <p className="mt-1 text-xs text-warningSoftInk">No bank accounts in your chart yet: the run will use your main bank account.</p>
            )}
          </div>
          <div>
            <label htmlFor={`${uid}-method`} className={LABEL}>How it is paid</label>
            <select
              id={`${uid}-method`}
              value={props.paymentMethod}
              disabled={props.linesLocked}
              onChange={(e) => props.onPaymentMethodChange(e.target.value)}
              className={`mt-1.5 ${FIELD}`}
            >
              {props.methodOptions.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
        </div>
        {cover.kind !== "unknown" && totals.netNgn > 0 && (
          <p
            role="status"
            data-testid="bank-cover"
            className={`mt-3 rounded-xl px-3 py-2 text-xs font-semibold ${
              cover.kind === "short" ? "bg-warningSoft text-warningSoftInk" : "bg-positiveSoft/60 text-positiveSoftInk"
            }`}
          >
            {cover.kind === "short"
              ? `Not enough in the bank: the books show ${formatNaira(cover.balanceNgn)} on the payment date, ${formatNaira(cover.shortNgn)} short of this run.`
              : `The books show ${formatNaira(cover.balanceNgn)} in this account on the payment date: ${formatNaira(cover.leftNgn)} left after this run.`}
          </p>
        )}
      </section>

      {/* Bills to pick from */}
      {!props.linesLocked && (
        <section aria-labelledby={`${uid}-bills`} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id={`${uid}-bills`} className="text-sm font-semibold text-ink">Unpaid bills</h2>
            <button
              type="button"
              onClick={props.onAddAll}
              disabled={props.visibleBills.length === 0}
              className={BUTTON}
            >
              <Plus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
              <span>
                {props.visibleBills.length > 0
                  ? `Add all ${props.visibleBills.length} shown (${formatNaira(allShown)})`
                  : "Add all shown"}
              </span>
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor={`${uid}-dueby`} className={LABEL}>Due on or before</label>
              <input
                id={`${uid}-dueby`}
                type="date"
                value={props.filters.dueBy}
                onChange={(e) => props.onFiltersChange({ dueBy: e.target.value })}
                className={`mt-1.5 ${FIELD}`}
              />
            </div>
            <div>
              <label htmlFor={`${uid}-supplier`} className={LABEL}>Supplier</label>
              <select
                id={`${uid}-supplier`}
                value={props.filters.supplier}
                onChange={(e) => props.onFiltersChange({ supplier: e.target.value })}
                className={`mt-1.5 ${FIELD}`}
              >
                <option value="">All suppliers</option>
                {props.suppliers.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <label className="flex min-h-[44px] items-center gap-2 self-end text-sm font-medium text-ink">
              <input
                type="checkbox"
                checked={props.filters.overdueOnly}
                onChange={(e) => props.onFiltersChange({ overdueOnly: e.target.checked })}
                className="h-4 w-4 rounded border-borderInteractive"
              />
              Overdue only
            </label>
          </div>
          {!props.loaded ? (
            <p className="text-xs text-mutedInk">Loading unpaid bills…</p>
          ) : props.visibleBills.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-borderInteractive bg-surfaceAlt px-4 py-3 text-xs font-medium text-mutedInk">
              No unpaid bills match. Change the filters, or record the supplier&apos;s bill first (Money out → Vendor Bills).
            </p>
          ) : (
            <ul aria-label="Unpaid supplier bills" className="max-h-[360px] space-y-2 overflow-y-auto pr-1">
              {props.visibleBills.map((b) => {
                const late = props.today ? isOverdue(b, props.today) : false;
                return (
                  <li key={b.txId}>
                    <button
                      type="button"
                      onClick={() => props.onAddBill(b)}
                      aria-label={`Add bill ${b.reference} from ${b.supplier}, ${formatNaira(b.outstandingNgn)} owed`}
                      className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-2xl border border-borderInteractive bg-surface px-4 py-2.5 text-left transition-colors duration-nb-fast hover:bg-surfaceAlt focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Plus className="h-4 w-4 shrink-0 text-mutedInk" aria-hidden="true" />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-ink">{b.supplier}</span>
                          <span className="block text-xs text-mutedInk">
                            {b.reference} · due {displayDate(b.dueDate)}
                            {b.outstandingNgn < b.totalNgn ? ` · part-paid of ${formatNaira(b.totalNgn)}` : ""}
                          </span>
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block tabular-nums text-sm font-semibold text-ink">{formatNaira(b.outstandingNgn)}</span>
                        {late ? <StatusPill tone="warning">Overdue</StatusPill> : <span className="block text-xs text-mutedInk">owed</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* The run, by supplier */}
      <section aria-labelledby={`${uid}-run`} className="space-y-3">
        <h2 id={`${uid}-run`} className="text-sm font-semibold text-ink">Bills in this run</h2>
        {minusNote && (
          <p role="alert" className="rounded-xl bg-warningSoft px-3 py-2 text-xs font-semibold text-warningSoftInk">{minusNote}</p>
        )}
        {props.groups.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-borderInteractive bg-surfaceAlt px-4 py-3 text-xs font-medium text-mutedInk">
            No bills yet. Add them from the unpaid bills above.
          </p>
        ) : (
          props.groups.map((g) => (
            <div key={g.supplier} className="overflow-hidden rounded-2xl border border-borderSubtle bg-surface" data-testid="run-supplier">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-borderSubtle bg-surfaceAlt px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">{g.supplier}</p>
                  {g.bank ? (
                    <p className="text-xs text-mutedInk">
                      {g.bank.bankName} · {g.bank.accountNumber}
                      {g.bank.accountName !== g.supplier ? ` · ${g.bank.accountName}` : ""}
                    </p>
                  ) : (
                    <p className="text-xs font-semibold text-warningSoftInk">No bank details: add them in Admin → Vendors before paying.</p>
                  )}
                </div>
                <div className="text-right text-xs">
                  <p className="tabular-nums font-semibold text-ink">{formatNaira(g.netNgn)} to send</p>
                  {g.whtNgn > 0 && <p className="tabular-nums text-mutedInk">{formatNaira(g.whtNgn)} WHT held back</p>}
                </div>
              </div>
              <ul className="divide-y divide-borderSubtle">
                {g.lines.map((l) => (
                  <li key={l.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink">{l.reference || "Payment"}</p>
                      <p className="text-xs text-mutedInk">
                        {l.linked
                          ? `Due ${displayDate(l.dueDate)} · ${formatNaira(l.owedNgn ?? 0)} owed`
                          : "Saved before bills were linked to runs"}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label htmlFor={`${uid}-amt-${l.id}`} className="sr-only">Amount to pay on {l.reference}</label>
                      <MoneyInput
                        id={`${uid}-amt-${l.id}`}
                        value={l.amountNgn}
                        disabled={props.linesLocked}
                        onRefusedMinus={() => setMinusNote("Amounts can't be negative. To pay less, type a smaller amount.")}
                        onValueChange={(amount) => {
                          setMinusNote(null);
                          props.onAmountChange(l.id, Math.max(0, roundNaira(amount)));
                        }}
                        className="min-h-[44px] w-36 rounded-[10px] border border-borderInteractive bg-surface px-3 text-right tabular-nums text-sm font-semibold text-ink disabled:opacity-60 sm:min-h-[38px]"
                      />
                      <label htmlFor={`${uid}-wht-${l.id}`} className="sr-only">WHT to hold back on {l.reference}</label>
                      <select
                        id={`${uid}-wht-${l.id}`}
                        value={l.whtAllowed ? l.whtRatePct : 0}
                        disabled={props.linesLocked || !l.whtAllowed}
                        title={l.whtAllowed ? "WHT held back on the bill's amount before VAT" : "The bill already deducted WHT"}
                        onChange={(e) => props.onWhtRateChange(l.id, Number(e.target.value) as RunWhtRate)}
                        className="min-h-[44px] rounded-[10px] border border-borderInteractive bg-surface px-2 text-sm font-medium text-ink disabled:opacity-60 sm:min-h-[38px]"
                      >
                        {RUN_WHT_RATES.map((r) => (
                          <option key={r} value={r}>{r === 0 ? (l.whtAllowed ? "No WHT" : "WHT on bill") : `WHT ${r}%`}</option>
                        ))}
                      </select>
                      {!props.linesLocked && (
                        <button
                          type="button"
                          onClick={() => props.onRemoveLine(l.id)}
                          aria-label={`Remove ${l.reference || "this line"} from the run`}
                          className="inline-flex h-11 w-11 items-center justify-center rounded-full text-mutedInk hover:bg-destructiveSoft hover:text-destructiveSoftInk sm:h-9 sm:w-9"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>

      {/* Totals */}
      <dl data-testid="run-totals" className="grid grid-cols-2 gap-3 rounded-2xl bg-surfaceAlt p-4 text-xs sm:grid-cols-4">
        <div>
          <dt className="text-mutedInk">Bills · suppliers</dt>
          <dd className="mt-0.5 text-sm font-semibold text-ink">{totals.bills} · {totals.suppliers}</dd>
        </div>
        <div>
          <dt className="text-mutedInk">Cleared off bills</dt>
          <dd className="mt-0.5 tabular-nums text-sm font-semibold text-ink">{formatNaira(totals.grossNgn)}</dd>
        </div>
        <div>
          <dt className="text-mutedInk">WHT held back</dt>
          <dd className="mt-0.5 tabular-nums text-sm font-semibold text-ink">{formatNaira(totals.whtNgn)}</dd>
        </div>
        <div>
          <dt className="text-mutedInk">Leaves the bank</dt>
          <dd className="mt-0.5 tabular-nums text-base font-bold text-ink">{formatNaira(totals.netNgn)}</dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={props.onDownloadBankFile}
          disabled={totals.bills === 0}
          className={BUTTON}
          title="A CSV of the transfers (one per supplier) for your bank's bulk-payment upload"
        >
          <Download className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
          <span>Download bank upload file</span>
        </button>
        {props.fileNote && (
          <p role="status" className="text-xs text-mutedInk">{props.fileNote}</p>
        )}
      </div>

      <details data-testid="run-accounting-preview" className="rounded-2xl border border-borderSubtle">
        <summary className="flex min-h-[44px] cursor-pointer items-center px-4 text-sm font-semibold text-ink">
          What this posts to your books
        </summary>
        <div className="px-4 pb-4">{props.preview}</div>
      </details>
    </div>
  );
}
