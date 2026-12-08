"use client";

import React from "react";
import { motion, useReducedMotion } from "framer-motion";
import { CheckCircle2, TrendingUp } from "lucide-react";
import {
  formatBalanceWithSide,
  formatNairaAmount,
  parseNairaNumeric,
  type BalanceSide,
} from "@/components/admin/admin-maintain-data";
import type { EditorTabSpec } from "@/components/admin/admin-editor-schemas";
import { formatNaira, parseStrictNaira } from "@/components/admin/party-rules";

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
}

export function AdminEditorTabWidget({
  widget,
  balanceAmount,
  balanceSide,
  activity,
  details,
  onUpdateDetail,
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
    const currentNum = Math.max(0, parseNairaNumeric(balanceAmount || "₦0"));
    const baseSlice = Math.round(currentNum * 0.18);
    const periods = [
      { period: "Period 08 · Aug", debits: baseSlice + 420000, credits: 180000 },
      { period: "Period 09 · Sep", debits: baseSlice + 250000, credits: 95000 },
      { period: "Period 10 · Oct", debits: currentNum > 0 ? currentNum : 320000, credits: 110000 },
    ];

    return (
      <div className="mb-5 overflow-hidden rounded-2xl border border-borderSubtle bg-surfaceAlt">
        <div className="flex items-center justify-between border-b border-borderSubtle px-4 py-2.5">
          <span className="text-xs font-semibold text-ink">
            FY 2026 Period History Ledger
          </span>
          <span className="rounded-full bg-surface px-2.5 py-0.5 tabular-nums text-xs font-semibold text-positive">
            {balanceSide} Normal
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-borderSubtle bg-surface text-xs text-mutedInk">
                <th className="px-4 py-2 font-semibold">Period</th>
                <th className="px-4 py-2 text-right font-semibold">Debits</th>
                <th className="px-4 py-2 text-right font-semibold">Credits</th>
                <th className="px-4 py-2 text-right font-semibold">Net Activity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borderSubtle bg-surface tabular-nums tabular-nums">
              {periods.map((row) => {
                const net = row.debits - row.credits;
                return (
                  <tr key={row.period}>
                    <td className="px-4 py-2.5 font-sans font-medium text-ink">
                      {row.period}
                    </td>
                    <td className="px-4 py-2.5 text-right text-ink">
                      {formatNairaAmount(row.debits)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-mutedInk">
                      {formatNairaAmount(row.credits)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold text-positive">
                      {formatNairaAmount(Math.abs(net))} {net >= 0 ? "DR" : "CR"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (widget === "budget-12m-grid") {
    const defaultMonthly = Math.max(100000, parseNairaNumeric(balanceAmount || "₦1,200,000"));
    const monthValues = MONTHS.map((_, idx) => {
      const stored = details[`month_${idx}`];
      return stored !== undefined ? Number(stored) || 0 : defaultMonthly;
    });
    const annualTotal = monthValues.reduce((acc, v) => acc + v, 0);

    return (
      <div className="mb-5 space-y-3 rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-ink">
              12-Month Period Allocation Grid (₦)
            </p>
            <p className="text-xs text-mutedInk">
              Edit any month below to recalibrate your annual cost-center ceiling live.
            </p>
          </div>
          <div className="rounded-full bg-positiveSoft px-3.5 py-1.5 tabular-nums text-xs font-semibold tabular-nums text-positiveSoftInk">
            Annual Total: {formatNairaAmount(annualTotal)}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-6">
          {MONTHS.map((m, idx) => (
            <div key={m}>
              <label
                htmlFor={`budget-month-${idx}`}
                className="block text-xs font-semibold text-mutedInk"
              >
                {m} 2026
              </label>
              <input
                id={`budget-month-${idx}`}
                type="number"
                value={monthValues[idx]}
                onChange={(e) => onUpdateDetail(`month_${idx}`, e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-xl border border-borderInteractive bg-surface px-2.5 tabular-nums text-xs tabular-nums text-ink"
              />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (widget === "inventory-stock-kpi") {
    const onHand = Number(details.qtyOnHand ?? 0) || 0;
    const onSo = Number(details.qtyOnSo ?? 0) || 0;
    const minStock = Number(details.minStock ?? 0) || 0;
    const available = Math.max(0, onHand - onSo);
    const lowStock = minStock > 0 && available <= minStock;

    return (
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <p className="text-xs font-semibold text-mutedInk ">
            Qty on Hand (Physical)
          </p>
          <p className="mt-1 tabular-nums text-lg font-semibold tabular-nums text-ink ">
            {onHand} units
          </p>
        </div>
        <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <p className="text-xs font-semibold text-mutedInk ">
            Qty Available to Promise
          </p>
          <p className="mt-1 tabular-nums text-lg font-semibold tabular-nums text-positive ">
            {available} units
          </p>
        </div>
        <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <p className="text-xs font-semibold text-mutedInk ">
            Reorder Status
          </p>
          <p
            className={`mt-1 text-sm font-semibold ${
 lowStock ? " " : "text-positive "
 }`}
          >
            {minStock === 0 && onHand === 0
              ? "Zero Initial Stock"
              : lowStock
                ? `Low Stock (Min ${minStock})`
                : `Healthy Buffer (Min ${minStock})`}
          </p>
        </div>
      </div>
    );
  }

  if (widget === "job-progress-kpi") {
    const pct = Math.max(0, Math.min(100, Number(details.percentComplete ?? 45) || 0));
    const estRev = Number(details.estimatedRevenue ?? 6500000) || 0;
    const estCost = Number(details.estimatedCost ?? 4100000) || 0;
    const margin = estRev - estCost;

    return (
      <div className="mb-5 rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-ink">
              Job Completion &amp; Estimated Profit Margin
            </p>
            <p className="text-xs text-mutedInk">
              Projected Net Margin:{" "}
              <span className="tabular-nums font-semibold text-positive">
                {formatNairaAmount(margin)}
              </span>
            </p>
          </div>
          <span className="rounded-full bg-positiveSoft px-3 py-1 tabular-nums text-xs font-semibold text-positiveSoftInk">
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
    );
  }

  if (widget === "employee-statutory-kpi") {
    const gross = Number(details.monthlyGross ?? 680000) || 0;
    const empPension = Math.round(gross * 0.08);
    const coPension = Math.round(gross * 0.1);
    const nhf = Math.round(gross * 0.025);

    return (
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <p className="text-xs font-semibold text-mutedInk">Employee PenCom (8%)</p>
          <p className="mt-1 tabular-nums text-base font-semibold tabular-nums text-ink">
            {formatNairaAmount(empPension)} / mo
          </p>
        </div>
        <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <p className="text-xs font-semibold text-mutedInk">Employer PenCom (10%)</p>
          <p className="mt-1 tabular-nums text-base font-semibold tabular-nums text-positive">
            {formatNairaAmount(coPension)} / mo
          </p>
        </div>
        <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <p className="text-xs font-semibold text-mutedInk">NHF Relief (2.5%)</p>
          <p className="mt-1 tabular-nums text-base font-semibold tabular-nums text-ink">
            {formatNairaAmount(nhf)} / mo
          </p>
        </div>
      </div>
    );
  }

  if (widget === "asset-depreciation-kpi") {
    const cost = Number(details.acquisitionCost ?? 14500000) || 0;
    const residual = Number(details.residualValue ?? 1500000) || 0;
    const years = Math.max(1, Number(details.usefulLifeYears ?? 5) || 1);
    const annual = Math.max(0, Math.round((cost - residual) / years));
    const monthly = Math.round(annual / 12);

    return (
      <div className="mb-5 grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <p className="text-xs font-semibold text-mutedInk">
            IAS 16 Annual Depreciation
          </p>
          <p className="mt-1 tabular-nums text-lg font-semibold tabular-nums text-ink">
            {formatNairaAmount(annual)} / yr
          </p>
        </div>
        <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
          <p className="text-xs font-semibold text-mutedInk">
            Monthly Journal Charge (Dr Depr Exp / Cr 1590)
          </p>
          <p className="mt-1 tabular-nums text-lg font-semibold tabular-nums text-positive">
            {formatNairaAmount(monthly)} / mo
          </p>
        </div>
      </div>
    );
  }

  if (widget === "price-preview-kpi") {
    const pct = Number(details.adjustmentPct ?? -8) || 0;
    const sampleBase = 100000;
    const resulting = Math.max(0, Math.round(sampleBase * (1 + pct / 100)));

    return (
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-borderSubtle bg-surfaceAlt p-4">
        <div className="flex items-center gap-2.5">
          <TrendingUp className="h-5 w-5 text-mutedInk" aria-hidden="true" />
          <div>
            <p className="text-xs font-semibold text-ink">Live Tier Price Simulator</p>
            <p className="text-xs text-mutedInk">
              On a base ₦100,000 catalogue item at {pct >= 0 ? `+${pct}%` : `${pct}%`}
            </p>
          </div>
        </div>
        <span className="rounded-full bg-positiveSoft px-4 py-1.5 tabular-nums text-sm font-semibold text-positiveSoftInk">
          Invoice Price: {formatNairaAmount(resulting)}
        </span>
      </div>
    );
  }

  // journal-pair-preview
  // The amount is the record's "Amount per Run" (older records kept it in details.amountNgn).
  const amt = Math.max(0, parseStrictNaira(balanceAmount || details.amountNgn || "0") ?? 0);
  const dr = details.debitAccount?.trim() ?? "";
  const cr = details.creditAccount?.trim() ?? "";
  const problem = !dr || !cr
    ? "Pick a debit and a credit account."
    : dr === cr
      ? "Debit and credit must be different accounts."
      : amt <= 0
        ? "Enter an amount above ₦0."
        : null;
  return (
    <div
      data-testid="journal-pair-preview"
      className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-borderSubtle bg-surfaceAlt p-4"
    >
      <div className="flex items-center gap-2">
        <CheckCircle2 className="h-4 w-4 text-mutedInk" aria-hidden="true" />
        <span className="text-xs font-semibold text-ink">
          {problem ?? `DR ${dr} / CR ${cr}`}
        </span>
      </div>
      <span className="tabular-nums text-xs font-semibold text-positive">
        DR {formatNairaAmount(amt)} = CR {formatNairaAmount(amt)}
      </span>
    </div>
  );
}
