"use client";

import React from "react";
import { motion, useReducedMotion } from "framer-motion";
import { TrendingUp } from "lucide-react";
import {
  formatBalanceWithSide,
  formatNairaAmount,
  parseNairaNumeric,
  type BalanceSide,
} from "@/components/admin/admin-maintain-data";
import type { EditorTabSpec } from "@/components/admin/admin-editor-schemas";
import { formatNaira, parseStrictNaira } from "@/components/admin/party-rules";
import { employeePay } from "@/components/admin/employee-rules";
import { jobProgressMethod, jobProjectedMargin, type JobActuals, type JobPosition } from "@/components/admin/job-rules";
import { isStockedItem, stockUnitWord } from "@/components/admin/inventory-rules";
import { REDUCING_BALANCE, accountCodeOf, depreciationSchedule } from "@/components/admin/asset-rules";
import { peekCompanyFiscalStartMonth } from "@/components/admin/admin-store";
import {
  budgetAnnualTotal,
  budgetCapAmount,
  budgetMonthInputs,
  budgetMonthLabels,
  fiscalStartIndex,
} from "@/components/admin/budget-rules";
import { varianceLabel, type BudgetResult, type BudgetStatus } from "@/components/admin/budget-actuals";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { grossMarginPct, tierAdjustmentPct, tierFloorPct, tierUnitPrice } from "@/components/admin/price-rules";
import { stockItemUnitCost, stockItemUnitPrice } from "@/lib/posting-rules";

const STATUS_TONE: Readonly<Record<BudgetStatus, string>> = {
  "No accounts linked": "bg-surfaceSubtle text-mutedInk",
  "Not started": "bg-surfaceSubtle text-mutedInk",
  "On track": "bg-positiveSoft text-positiveSoftInk",
  "On target": "bg-positiveSoft text-positiveSoftInk",
  Alert: "bg-warningSoft text-warningSoftInk",
  "Below target": "bg-warningSoft text-warningSoftInk",
  "Over budget": "bg-destructiveSoft text-destructiveSoftInk",
};

export function BudgetStatusPill({ status, usedPct }: { readonly status: BudgetStatus; readonly usedPct?: number | null }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_TONE[status]}`}>
      {status}
      {usedPct !== null && usedPct !== undefined && status !== "No accounts linked" && status !== "Not started"
        ? ` · ${Math.round(usedPct)}% ${status === "On target" || status === "Below target" ? "achieved" : "used"}`
        : ""}
    </span>
  );
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

interface WidgetProps {
  readonly widget: NonNullable<EditorTabSpec["widget"]>;
  readonly balanceAmount: string;
  readonly balanceSide: BalanceSide;
  /** Live figures for a saved customer / vendor (null while creating one). */
  readonly activity?: {
    readonly balance: number;
    readonly lastDocument?: { readonly reference: string; readonly amount: number; readonly date: string };
  } | null;
  readonly details: Readonly<Record<string, string>>;
  readonly onUpdateDetail: (key: string, value: string) => void;
  /** GL account: posted debits and credits per month ("2026-08"). */
  readonly accountActivity?: readonly { readonly month: string; readonly debits: number; readonly credits: number }[];
  /** GL account being created: nothing can have been posted to it yet. */
  readonly accountIsNew?: boolean;
  /** Budget: monthly actuals from the posted books for the linked accounts. */
  readonly budgetActuals?: BudgetResult | null;
  /** Price tier: the records its linked item is looked up in. */
  readonly records?: readonly AdminRecord[];
  /** Job: contract position worked out from tagged transactions (IFRS 15). */
  readonly jobPosition?: JobPosition | null;
  readonly jobActuals?: JobActuals | null;
}

export function AdminEditorTabWidget({
  widget,
  balanceAmount,
  balanceSide,
  activity,
  details,
  onUpdateDetail,
  accountActivity = [],
  accountIsNew = false,
  budgetActuals = null,
  records = [],
  jobPosition = null,
  jobActuals = null,
}: WidgetProps) {
  const prefersReduced = useReducedMotion();

  if (widget === "customer-history" || widget === "vendor-history") {
    const isCustomer = widget === "customer-history";
    const normal: BalanceSide = isCustomer ? "DR" : "CR";
    const liveSide: BalanceSide | undefined = activity
      ? activity.balance >= 0
        ? normal
        : normal === "DR"
          ? "CR"
          : "DR"
      : undefined;
    const formattedBalance = activity
      ? `${formatNairaAmount(Math.abs(activity.balance))} ${liveSide}`
      : formatBalanceWithSide(
          (() => {
            const n = parseStrictNaira(balanceAmount || "0");
            return n !== null && n >= 0 ? formatNaira(n) : balanceAmount;
          })(),
          balanceSide,
        );
    const isDebit = (liveSide ?? balanceSide) === "DR";
    const last = activity?.lastDocument;
    const limit = parseNairaNumeric(details.creditLimit || "");
    const owed = activity ? Math.max(0, isCustomer ? activity.balance : 0) : 0;

    return (
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <motion.div
          initial={prefersReduced ? false : { scale: 0.97, opacity: 0.85 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: "spring", stiffness: 320, damping: 26 }}
          className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4"
        >
          <p className="text-xs font-semibold text-mutedInk">
            {activity ? "Balance today" : "Opening balance (not saved yet)"}
          </p>
          <div className="mt-1.5 flex items-center gap-2">
            <span className="tabular-nums text-lg font-semibold tabular-nums text-ink">
              {formattedBalance}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
 isDebit
 ? "bg-positiveSoft text-positiveSoftInk"
 : "bg-warningSoft "
 }`}
            >
              {isDebit ? "Debit Balance" : "Credit Balance"}
            </span>
          </div>
        </motion.div>

        <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <p className="text-xs font-semibold text-mutedInk">
            {isCustomer ? "Last Invoice Posted" : "Last Supplier Bill"}
          </p>
          <p className="mt-1.5 tabular-nums text-base font-semibold tabular-nums text-ink">
            {last
              ? `${formatNairaAmount(last.amount)} · ${last.reference} · ${last.date}`
              : "None yet"}
          </p>
        </div>

        <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <p className="text-xs font-semibold text-mutedInk">
            {isCustomer ? "Credit Limit Control" : "NRS WHT Classification"}
          </p>
          <p className="mt-1.5 tabular-nums text-base font-semibold text-ink">
            {isCustomer
              ? limit > 0
                ? `${formatNairaAmount(owed)} used of ${formatNairaAmount(limit)}`
                : "No limit set"
              : details.whtType || "Not set"}
          </p>
        </div>
      </div>
    );
  }

  if (widget === "account-period-history") {
    // Real postings only: the typed opening balance, then each month's debits and credits.
    const opening = Math.max(0, parseStrictNaira(balanceAmount || "0") ?? 0);
    let running = balanceSide === "DR" ? opening : -opening; // debit positive
    const rows = accountActivity.map((m) => {
      running += m.debits - m.credits;
      const [y, mo] = m.month.split("-");
      return { ...m, label: `${MONTHS[Number(mo) - 1] ?? mo} ${y}`, running };
    });
    const signed = (n: number) => `${formatNairaAmount(Math.abs(n))} ${n >= 0 ? "DR" : "CR"}`;

    return (
      <div className="mb-5 overflow-hidden rounded-2xl border border-borderSubtle bg-surfaceAlt">
        <div className="flex items-center justify-between border-b border-borderSubtle px-4 py-2.5">
          <span className="text-xs font-semibold text-ink">Period History</span>
          <span className="rounded-full bg-surface px-2.5 py-0.5 tabular-nums text-xs font-semibold text-mutedInk">
            Opening {formatBalanceWithSide(formatNairaAmount(opening), balanceSide)}
          </span>
        </div>
        {rows.length === 0 ? (
          <p className="bg-surface px-4 py-3 text-xs text-mutedInk">
            {accountIsNew
              ? "Nothing is posted to a new account yet. Its monthly debits, credits and running balance appear here once transactions use it."
              : "No transactions have been posted to this account yet."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-borderSubtle bg-surface text-xs text-mutedInk">
                  <th className="px-4 py-2 font-semibold">Period</th>
                  <th className="px-4 py-2 text-right font-semibold">Debits</th>
                  <th className="px-4 py-2 text-right font-semibold">Credits</th>
                  <th className="px-4 py-2 text-right font-semibold">Net Activity</th>
                  <th className="px-4 py-2 text-right font-semibold">Running Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderSubtle bg-surface tabular-nums">
                {rows.map((row) => (
                  <tr key={row.month}>
                    <td className="px-4 py-2.5 font-sans font-medium text-ink">{row.label}</td>
                    <td className="px-4 py-2.5 text-right text-ink">{formatNairaAmount(row.debits)}</td>
                    <td className="px-4 py-2.5 text-right text-ink">{formatNairaAmount(row.credits)}</td>
                    <td className="px-4 py-2.5 text-right text-mutedInk">{signed(row.debits - row.credits)}</td>
                    <td className="px-4 py-2.5 text-right font-semibold text-ink">{signed(row.running)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  if (widget === "budget-12m-grid") {
    const labels = budgetMonthLabels(details.fiscalYear, fiscalStartIndex(peekCompanyFiscalStartMonth()));
    const monthInputs = budgetMonthInputs(details, balanceAmount);
    const annualTotal = budgetAnnualTotal(monthInputs);
    const cap = budgetCapAmount(balanceAmount);
    const canFill = cap !== null && cap > 0;

    return (
      <div className="mb-5 space-y-3 rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-ink">
              12-Month Period Allocation Grid (₦)
            </p>
            <p className="text-xs text-mutedInk">
              {labels[0]} – {labels[11]}. Months you haven&apos;t changed follow the Monthly Cap until you save.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!canFill}
              onClick={() => monthInputs.forEach((_, idx) => onUpdateDetail(`month_${idx}`, String(cap)))}
              className="min-h-[36px] rounded-full border border-borderInteractive bg-surface px-3 text-xs font-medium text-ink transition hover:bg-surfaceSubtle disabled:cursor-not-allowed disabled:opacity-50"
            >
              Fill all months with Monthly Cap
            </button>
            <div
              aria-live="polite"
              className="rounded-full bg-positiveSoft px-3.5 py-1.5 text-xs font-semibold tabular-nums text-positiveSoftInk"
            >
              Annual Total: {formatNaira(annualTotal)}
            </div>
          </div>
        </div>

        {budgetActuals && (
          <div
            data-testid="budget-actuals-summary"
            className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-borderSubtle bg-surface px-3 py-2 text-xs text-mutedInk"
          >
            <BudgetStatusPill status={budgetActuals.status} usedPct={budgetActuals.ytdUsedPct} />
            {budgetActuals.status === "No accounts linked" ? (
              <span>Link accounts under Scope &amp; Account Filters to see actuals.</span>
            ) : (
              <>
                <span>
                  {budgetActuals.kind === "revenue" ? "Target" : "Budget"} to date{" "}
                  <strong className="tabular-nums text-ink">{formatNaira(budgetActuals.ytdBudget)}</strong>
                </span>
                <span>
                  Actual to date <strong className="tabular-nums text-ink">{formatNaira(budgetActuals.ytdActual)}</strong>
                </span>
                <span>
                  Variance <strong className="tabular-nums text-ink">{varianceLabel(budgetActuals.ytdVariance)}</strong>
                </span>
              </>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-6">
          {labels.map((label, idx) => {
            const n = parseStrictNaira(monthInputs[idx] ?? "");
            const invalid = n === null || n < 0;
            const actual = budgetActuals && budgetActuals.accountCodes.length > 0 ? budgetActuals.months[idx] : undefined;
            const over =
              actual !== undefined &&
              (budgetActuals?.kind === "revenue" ? false : actual.actual > (n !== null && n > 0 ? n : 0));
            return (
              <div key={idx}>
                <label
                  htmlFor={`budget-month-${idx}`}
                  className="block text-xs font-semibold text-mutedInk"
                >
                  {label}
                </label>
                <input
                  id={`budget-month-${idx}`}
                  type="text"
                  inputMode="decimal"
                  value={monthInputs[idx]}
                  placeholder="0"
                  aria-invalid={invalid || undefined}
                  onChange={(e) => onUpdateDetail(`month_${idx}`, e.target.value)}
                  className={`mt-1 min-h-[40px] w-full rounded-xl border bg-surface px-2.5 text-xs tabular-nums text-ink ${
                    invalid ? "border-warning" : "border-borderInteractive"
                  }`}
                />
                {actual !== undefined && (
                  <p
                    data-testid={`budget-actual-${idx}`}
                    className={`mt-1 text-xs tabular-nums ${over ? "font-semibold text-destructiveSoftInk" : "text-mutedInk"}`}
                  >
                    Actual {formatNaira(actual.actual)}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (widget === "inventory-stock-kpi") {
    if (!isStockedItem(details)) {
      return (
        <p className="mb-5 rounded-2xl border border-borderSubtle bg-surfaceAlt p-4 text-sm text-mutedInk">
          {details.itemClass || "This item"} isn&apos;t held in stock: it has no quantity on hand, cost formula or
          inventory account. Purchases go to the account on each line and sales post revenue only.
        </p>
      );
    }
    const unit = stockUnitWord(details);
    const onHand = Number(details.qtyOnHand ?? 0) || 0;
    const onSo = Number(details.qtyOnSo ?? 0) || 0;
    const minStock = Number(details.minStock ?? 0) || 0;
    const available = onHand - onSo;
    const status =
      onHand < 0
        ? { text: "Negative stock: check the quantity", tone: "text-destructiveSoftInk" }
        : available < 0
          ? { text: `Short by ${-available} ${unit} for open orders`, tone: "text-destructiveSoftInk" }
          : minStock > 0 && available <= minStock
            ? { text: `Low Stock (reorder at ${minStock})`, tone: "text-warningSoftInk" }
            : onHand === 0
              ? { text: "Zero Initial Stock", tone: "text-mutedInk" }
              : { text: minStock > 0 ? `Healthy Buffer (reorder at ${minStock})` : "In Stock (no reorder point)", tone: "text-positive" };

    return (
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <p className="text-xs font-semibold text-mutedInk ">
            Opening Qty on Hand
          </p>
          <p className={`mt-1 tabular-nums text-lg font-semibold ${onHand < 0 ? "text-destructiveSoftInk" : "text-ink"}`}>
            {onHand} {unit}
          </p>
        </div>
        <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <p className="text-xs font-semibold text-mutedInk ">
            Qty Available to Promise
          </p>
          <p className={`mt-1 tabular-nums text-lg font-semibold ${available < 0 ? "text-destructiveSoftInk" : "text-positive"}`}>
            {available} {unit}
          </p>
        </div>
        <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <p className="text-xs font-semibold text-mutedInk ">
            Reorder Status
          </p>
          <p role="status" className={`mt-1 text-sm font-semibold ${status.tone}`}>
            {status.text}
          </p>
        </div>
      </div>
    );
  }

  if (widget === "job-progress-kpi") {
    const pos = jobPosition;
    const pct = Math.round((pos?.progressPct ?? 0) * 10) / 10;
    const { margin, marginPct } = jobProjectedMargin(details);
    const loss = margin < 0;
    const money = (n: number) => (n < 0 ? `(${formatNairaAmount(Math.abs(n))})` : formatNairaAmount(n));
    const tiles = pos
      ? [
          { label: "Revenue earned (IFRS 15)", value: money(pos.earnedRevenue), note: `${pct}% of ${formatNairaAmount(pos.contract)} contract`, tone: "text-ink" },
          { label: "Billed to date", value: money(pos.billed), note: pos.retentionHeld > 0 ? `${formatNairaAmount(pos.retentionHeld)} retention held` : "Tagged invoices less credit notes", tone: "text-ink" },
          { label: "Actual cost to date", value: money(pos.actualCost), note: `of ${formatNairaAmount(pos.estimatedCost)} estimated`, tone: pos.estimatedCost > 0 && pos.actualCost > pos.estimatedCost ? "text-moneyOut" : "text-ink" },
          { label: "Gross profit to date", value: money(pos.grossProfit), note: "Earned revenue less actual cost", tone: pos.grossProfit < 0 ? "text-moneyOut" : "text-positive" },
        ]
      : [];

    return (
      <div className="mb-5 space-y-3" data-testid="job-progress-kpi">
        <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-ink">Job Progress &amp; Estimated Profit Margin</p>
              <p className="text-xs text-mutedInk">
                {loss ? "Projected Loss" : "Projected Margin"}:{" "}
                <span
                  data-testid="job-projected-margin"
                  className={`tabular-nums font-semibold ${loss ? "text-moneyOut" : "text-positive"}`}
                >
                  {loss ? `(${formatNairaAmount(Math.abs(margin))})` : formatNairaAmount(margin)}
                  {marginPct !== null && ` · ${marginPct.toFixed(1)}%`}
                </span>
              </p>
            </div>
            <span
              data-testid="job-progress-pct"
              title={jobProgressMethod(details)}
              className="rounded-full bg-positiveSoft px-3 py-1 tabular-nums text-xs font-semibold text-positiveSoftInk"
            >
              {pct}% Complete
            </span>
          </div>
          <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-surfaceSubtle">
            <motion.div
              initial={prefersReduced ? false : { width: 0 }}
              animate={{ width: `${pct}%` }}
              transition={{ type: "spring", stiffness: 220, damping: 24 }}
              className="h-full rounded-full bg-night"
            />
          </div>
        </div>
        {tiles.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {tiles.map((t) => (
              <div key={t.label} className="rounded-2xl border border-borderSubtle bg-surface p-3">
                <p className="text-xs font-semibold text-mutedInk">{t.label}</p>
                <p className={`mt-1 tabular-nums text-sm font-semibold ${t.tone}`}>{t.value}</p>
                <p className="text-xs text-mutedInk">{t.note}</p>
              </div>
            ))}
          </div>
        )}
        {pos && (pos.contractAsset > 0 || pos.contractLiability > 0) && (
          <p role="status" data-testid="job-contract-balance" className="text-xs text-mutedInk">
            {pos.contractAsset > 0
              ? `Contract asset ${formatNairaAmount(pos.contractAsset)}: work done but not yet invoiced. Accrue it with a journal (Dr Contract asset / Cr Revenue) at period end.`
              : `Contract liability ${formatNairaAmount(pos.contractLiability)}: invoiced ahead of the work done. Defer it with a journal (Dr Revenue / Cr Contract liability) at period end.`}
          </p>
        )}
        {pos && pos.expectedLoss > 0 && (
          <p role="alert" data-testid="job-onerous" className="rounded-xl bg-moneyOutSoft px-3 py-2 text-xs font-semibold text-moneyOutInk">
            Onerous contract: estimated cost is {formatNairaAmount(pos.expectedLoss)} more than the contract value. IAS 37
            requires the whole expected loss to be provided for now, not as the work is done.
          </p>
        )}
        {jobActuals && jobActuals.transactionCount === 0 && (
          <p className="text-xs text-mutedInk">
            No posted transactions are tagged to this job yet. Pick this job on a bill, expense, invoice or journal.
          </p>
        )}
      </div>
    );
  }

  if (widget === "employee-statutory-kpi") {
    const pay = employeePay(details);
    const tiles = [
      { label: "Gross pay", value: pay.gross, note: "Basic + all allowances", tone: "text-ink" },
      { label: "Employee pension (8%)", value: pay.employeePension, note: `of ${formatNairaAmount(pay.pensionable)} pensionable`, tone: "text-ink" },
      { label: "Employer pension (10%)", value: pay.employerPension, note: "Company cost, on top of gross", tone: "text-positive" },
      { label: "NHF deduction (2.5%)", value: pay.nhf, note: "of basic salary", tone: "text-ink" },
    ];

    return (
      <div data-testid="employee-statutory-kpi" className="mb-5 grid gap-3 sm:grid-cols-2">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
            <p className="text-xs font-semibold text-mutedInk">{t.label}</p>
            <p className={`mt-1 tabular-nums text-base font-semibold ${t.tone}`}>
              {formatNairaAmount(t.value)} / mo
            </p>
            <p className="mt-0.5 text-xs text-mutedInk">{t.note}</p>
          </div>
        ))}
      </div>
    );
  }

  if (widget === "asset-depreciation-kpi") {
    const schedule = depreciationSchedule(details);
    const dr = accountCodeOf(details.depreciationExpenseAccount) || "?";
    const cr = accountCodeOf(details.accumDepreciationAccount) || "?";
    const startDate = details.availableForUseDate?.trim() || details.acquisitionDate?.trim() || "";

    if (!schedule) {
      return (
        <div data-testid="asset-depreciation-kpi" className="mb-5 rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <p className="text-xs font-semibold text-mutedInk">IAS 16 Annual Depreciation</p>
          <p className="mt-1 text-sm text-mutedInk">
            Enter a cost above ₦0, a residual value below cost, and a useful life above 0 years to see the charge.
          </p>
        </div>
      );
    }
    const reducing = schedule.method === REDUCING_BALANCE;
    const ratePct = `${(schedule.rate * 100).toFixed(2)}%`;

    return (
      <div data-testid="asset-depreciation-kpi" className="mb-5 grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <p className="text-xs font-semibold text-mutedInk">
            IAS 16 Annual Depreciation{reducing ? " (Year 1)" : ""}
          </p>
          <p className="mt-1 tabular-nums text-lg font-semibold text-ink">
            {formatNaira(schedule.firstYear)} / yr
          </p>
          <p className="mt-0.5 text-xs text-mutedInk">
            {reducing
              ? `${ratePct} of the carrying amount each year: the charge falls every year.`
              : `${ratePct} of the depreciable amount (${formatNaira(schedule.depreciableAmount)}), the same every year.`}
            {startDate ? ` Starts ${startDate}.` : ""}
          </p>
        </div>
        <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <p className="text-xs font-semibold text-mutedInk">
            Monthly Journal Charge (Dr {dr} / Cr {cr})
          </p>
          <p className="mt-1 tabular-nums text-lg font-semibold text-positive">
            {formatNaira(schedule.monthly)} / mo
          </p>
          <p className="mt-0.5 text-xs text-mutedInk">
            {schedule.finalMonth === schedule.monthly
              ? `12 × ${formatNaira(schedule.monthly)} = ${formatNaira(schedule.firstYear)}.`
              : `11 × ${formatNaira(schedule.monthly)} + ${formatNaira(schedule.finalMonth)} in month 12 = ${formatNaira(schedule.firstYear)}.`}
          </p>
        </div>
      </div>
    );
  }

  if (widget === "price-preview-kpi") {
    const pct = tierAdjustmentPct(details);
    const floor = tierFloorPct(details);
    const itemCode = details.itemId?.trim();
    const item = itemCode ? records.find((r) => r.module === "inventory" && r.code === itemCode) : undefined;
    const list = item ? stockItemUnitPrice(item) : 0;
    const base = list > 0 ? list : 100000;
    const price = pct === null ? null : tierUnitPrice(base, details);
    const cost = item ? stockItemUnitCost(item) : 0;
    const margin = price !== null && cost > 0 ? grossMarginPct(price, cost) : null;
    const belowFloor = margin !== null && floor !== null && margin < floor;
    const signed = pct === null ? "" : pct > 0 ? `+${pct}%` : `${pct}%`;

    return (
      <div
        data-testid="price-tier-simulator"
        className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-borderSubtle bg-surfaceAlt p-4"
      >
        <div className="flex items-center gap-2.5">
          <TrendingUp className="h-5 w-5 text-mutedInk" aria-hidden="true" />
          <div>
            <p className="text-xs font-semibold text-ink">Live Tier Price Simulator</p>
            <p className="text-xs text-mutedInk">
              {pct === null
                ? "Enter a discount above -100% or a markup up to 1000% to see the price."
                : item && list > 0
                  ? `${item.name} (list ${formatNaira(list)}) at ${signed}, ${details.roundingRule || "exact kobo"}`
                  : `A ₦100,000 list price at ${signed}, ${details.roundingRule || "exact kobo"}`}
            </p>
            {margin !== null && (
              <p className={`text-xs font-semibold ${belowFloor ? "text-destructiveSoftInk" : "text-mutedInk"}`}>
                {margin.toFixed(1)}% gross margin on its {formatNaira(cost)} unit cost
                {floor !== null ? (belowFloor ? ` — below the ${floor}% floor` : ` (floor ${floor}%)`) : ""}
              </p>
            )}
          </div>
        </div>
        <span
          className={`rounded-full px-4 py-1.5 tabular-nums text-sm font-semibold ${
            price === null || belowFloor ? "bg-destructiveSoft text-destructiveSoftInk" : "bg-positiveSoft text-positiveSoftInk"
          }`}
        >
          {price === null ? "Tier Price: —" : `Tier Price: ${formatNaira(price)} excl. VAT`}
        </span>
      </div>
    );
  }

  return null;
}
