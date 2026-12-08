"use client";

import React, { useState } from "react";
import Link from "next/link";
import { MotionConfig } from "framer-motion";
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Check, Plus, Receipt, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useWorkspaceMode } from "@/state/workspace-mode";
import { NairaSign, renderWithNairaSign } from "@/components/ui/NairaAmount";
import {
  BarSeriesChart,
  CardGrid,
  DashboardCard,
  DashboardPageHeader,
  StatusPill,
  TaskRow,
  type BarPoint,
  type DeltaDirection,
} from "@/components/workspace/DashboardKit";
import { BAR_STAGGER } from "@/lib/motion";
import type { AuthUserSummary } from "@/types/auth";

import type {
  LiveOverviewData,
  OverdueInvoiceItem,
  OverviewTimeframeId,
  TimeframeSnapshot,
} from "@/types/overview";

export type { OverviewTimeframeId } from "@/types/overview";

/** Illustrative figures shown only for the demo company. */
const TIMEFRAME_DATA: Record<OverviewTimeframeId, TimeframeSnapshot> = {
  month: {
    id: "month",
    label: "This Month",
    rangeNote: "October 2026 · Current cycle",
    netIncomeNgn: "6,940,000.00",
    netIncomeDelta: "+14.2%",
    cashFlowSummary: "Trailing 6 months (May – Oct) · Net +₦13.50M this month",
    cashFlowBars: [
      { label: "May", inflowPct: 62, outflowPct: 48, inflowNgn: "₦18.4M", outflowNgn: "₦14.1M" },
      { label: "Jun", inflowPct: 70, outflowPct: 52, inflowNgn: "₦21.2M", outflowNgn: "₦15.6M" },
      { label: "Jul", inflowPct: 78, outflowPct: 58, inflowNgn: "₦23.9M", outflowNgn: "₦17.2M" },
      { label: "Aug", inflowPct: 68, outflowPct: 45, inflowNgn: "₦20.5M", outflowNgn: "₦13.4M" },
      { label: "Sep", inflowPct: 86, outflowPct: 60, inflowNgn: "₦26.1M", outflowNgn: "₦18.0M" },
      { label: "Oct", inflowPct: 92, outflowPct: 50, inflowNgn: "₦28.4M", outflowNgn: "₦14.9M", isCurrent: true },
    ],
    topExpenses: [
      { id: "payroll", label: "Payroll & PAYE", proCode: "6110 Staff Salaries", amountNgn: "₦5,420,000", sharePct: 36, barClass: "bg-night" },
      { id: "inventory", label: "Stock & Purchases", proCode: "5100 Cost of Goods", amountNgn: "₦4,180,000", sharePct: 28, barClass: "bg-secondary" },
      { id: "power", label: "Power, Diesel & Logistics", proCode: "6130 Utilities & Fleet", amountNgn: "₦2,890,000", sharePct: 19, barClass: "bg-night" },
      { id: "software", label: "Software & Bank Fees", proCode: "6145 Cloud & Charges", amountNgn: "₦1,240,000", sharePct: 8, barClass: "bg-[#64748B]" },
    ],
    unreconciledCount: 7,
  },
  quarter: {
    id: "quarter",
    label: "This Quarter",
    rangeNote: "Q3 – Q4 2026 · Rolling 90 days",
    netIncomeNgn: "19,820,000.00",
    netIncomeDelta: "+11.6%",
    cashFlowSummary: "Trailing 6 months · QTD surplus +₦29.20M across inflows",
    cashFlowBars: [
      { label: "May", inflowPct: 58, outflowPct: 44, inflowNgn: "₦18.4M", outflowNgn: "₦14.1M" },
      { label: "Jun", inflowPct: 67, outflowPct: 50, inflowNgn: "₦21.2M", outflowNgn: "₦15.6M" },
      { label: "Jul", inflowPct: 76, outflowPct: 56, inflowNgn: "₦23.9M", outflowNgn: "₦17.2M" },
      { label: "Aug", inflowPct: 71, outflowPct: 46, inflowNgn: "₦22.4M", outflowNgn: "₦14.6M" },
      { label: "Sep", inflowPct: 88, outflowPct: 58, inflowNgn: "₦27.1M", outflowNgn: "₦17.9M" },
      { label: "Oct", inflowPct: 95, outflowPct: 53, inflowNgn: "₦29.8M", outflowNgn: "₦16.5M", isCurrent: true },
    ],
    topExpenses: [
      { id: "payroll", label: "Payroll & PAYE", proCode: "6110 Staff Salaries", amountNgn: "₦16,260,000", sharePct: 37, barClass: "bg-night" },
      { id: "inventory", label: "Stock & Purchases", proCode: "5100 Cost of Goods", amountNgn: "₦12,910,000", sharePct: 29, barClass: "bg-secondary" },
      { id: "power", label: "Power, Diesel & Logistics", proCode: "6130 Utilities & Fleet", amountNgn: "₦8,140,000", sharePct: 18, barClass: "bg-night" },
      { id: "software", label: "Software & Bank Fees", proCode: "6145 Cloud & Charges", amountNgn: "₦3,720,000", sharePct: 8, barClass: "bg-[#64748B]" },
    ],
    unreconciledCount: 14,
  },
  ytd: {
    id: "ytd",
    label: "Year to Date",
    rangeNote: "Jan – Oct 2026 · FY 2026",
    netIncomeNgn: "58,410,000.00",
    netIncomeDelta: "+18.4%",
    cashFlowSummary: "6 recent monthly closes · Positive YTD net reserve ratio 34%",
    cashFlowBars: [
      { label: "May", inflowPct: 60, outflowPct: 45, inflowNgn: "₦18.4M", outflowNgn: "₦14.1M" },
      { label: "Jun", inflowPct: 72, outflowPct: 51, inflowNgn: "₦21.2M", outflowNgn: "₦15.6M" },
      { label: "Jul", inflowPct: 80, outflowPct: 57, inflowNgn: "₦23.9M", outflowNgn: "₦17.2M" },
      { label: "Aug", inflowPct: 74, outflowPct: 48, inflowNgn: "₦22.8M", outflowNgn: "₦15.1M" },
      { label: "Sep", inflowPct: 89, outflowPct: 59, inflowNgn: "₦27.6M", outflowNgn: "₦18.2M" },
      { label: "Oct", inflowPct: 96, outflowPct: 54, inflowNgn: "₦30.2M", outflowNgn: "₦16.9M", isCurrent: true },
    ],
    topExpenses: [
      { id: "payroll", label: "Payroll & PAYE", proCode: "6110 Staff Salaries", amountNgn: "₦49,800,000", sharePct: 35, barClass: "bg-night" },
      { id: "inventory", label: "Stock & Purchases", proCode: "5100 Cost of Goods", amountNgn: "₦41,250,000", sharePct: 29, barClass: "bg-secondary" },
      { id: "power", label: "Power, Diesel & Logistics", proCode: "6130 Utilities & Fleet", amountNgn: "₦25,600,000", sharePct: 18, barClass: "bg-night" },
      { id: "software", label: "Software & Bank Fees", proCode: "6145 Cloud & Charges", amountNgn: "₦11,450,000", sharePct: 8, barClass: "bg-[#64748B]" },
    ],
    unreconciledCount: 21,
  },
};

const DEMO_OVERDUE_INVOICES: readonly OverdueInvoiceItem[] = [
  {
    id: "inv-2041",
    clientName: "Eko Atlantic Suites Ltd",
    daysOverdue: 18,
    amountNgn: "₦980,000.00",
    invoiceRef: "INV-2041",
  },
  {
    id: "inv-2054",
    clientName: "Zaria Agro Distributors",
    daysOverdue: 11,
    amountNgn: "₦740,000.00",
    invoiceRef: "INV-2054",
  },
  {
    id: "inv-2068",
    clientName: "Abuja Civic Catering",
    daysOverdue: 6,
    amountNgn: "₦430,000.00",
    invoiceRef: "INV-2068",
  },
];

export function OverviewLandingClient({
  authenticatedUser,
  workspaceName,
  workspaceRc,
  accountCount,
  voucherCount,
  bankBalanceNgn,
  receivablesNgn,
  payablesNgn,
  netIncomeNgn,
  isZeroState,
  liveOverview,
}: {
  authenticatedUser: AuthUserSummary | null;
  workspaceName: string;
  workspaceRc: string;
  accountCount: number;
  voucherCount: number;
  bankBalanceNgn: string;
  receivablesNgn: string;
  payablesNgn: string;
  netIncomeNgn?: string;
  isZeroState?: boolean;
  /** Figures from this company's own books (absent for the demo company). */
  liveOverview?: LiveOverviewData;
}) {
  const { mode } = useWorkspaceMode();
  const [timeframe, setTimeframe] = useState<OverviewTimeframeId>("month");
  const [remindedIds, setRemindedIds] = useState<readonly string[]>([]);
  const [reminderNotice, setReminderNotice] = useState<string | null>(null);

  const timeframes = liveOverview?.timeframes ?? TIMEFRAME_DATA;
  const activePeriod = timeframes[timeframe];
  const OVERDUE_INVOICES = liveOverview?.overdueInvoices ?? DEMO_OVERDUE_INVOICES;
  const overdueCount = liveOverview?.overdueCount ?? DEMO_OVERDUE_INVOICES.length;
  const noExpenses = activePeriod.topExpenses.length === 0;
  const noOverdue = OVERDUE_INVOICES.length === 0;

  const [reminderIsError, setReminderIsError] = useState(false);
  const [sendingReminderId, setSendingReminderId] = useState<string | null>(null);

  async function handleSendReminder(invoice: OverdueInvoiceItem) {
    // The demo company's overdue invoices are samples; nothing is emailed for them.
    if (!liveOverview) {
      setRemindedIds((prev) => (prev.includes(invoice.id) ? prev : [...prev, invoice.id]));
      setReminderIsError(false);
      setReminderNotice(`Sample company: no email is sent for ${invoice.invoiceRef}.`);
      return;
    }
    setSendingReminderId(invoice.id);
    setReminderNotice(null);
    try {
      const res = await fetch("/api/reminders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactionId: invoice.id }),
      });
      const body = (await res.json()) as { sentTo?: string; message?: string };
      if (!res.ok) {
        setReminderIsError(true);
        setReminderNotice(body.message ?? "The reminder could not be sent.");
        return;
      }
      setRemindedIds((prev) => (prev.includes(invoice.id) ? prev : [...prev, invoice.id]));
      setReminderIsError(false);
      setReminderNotice(`Reminder for ${invoice.invoiceRef} (${invoice.amountNgn}) emailed to ${body.sentTo}.`);
    } catch {
      setReminderIsError(true);
      setReminderNotice("Could not reach the server. Please try again.");
    } finally {
      setSendingReminderId(null);
    }
  }

  const zero = isZeroState || voucherCount === 0;
  // A brand-new company never sees sample invoices.
  const showOverdue = !zero && !noOverdue;
  const unreconciled = zero ? 0 : activePeriod.unreconciledCount;
  const netIncomeText = zero ? netIncomeNgn ?? "0.00" : activePeriod.netIncomeNgn;
  const deltaText = zero ? "0.0%" : activePeriod.netIncomeDelta;
  const deltaDirection: DeltaDirection =
    deltaText.startsWith("-") ? "down" : deltaText === "0.0%" || deltaText === "New" ? "flat" : "up";

  const summary = zero
    ? "Your books are ready. Post your first transaction to see live figures here."
    : `${overdueCount} ${overdueCount === 1 ? "invoice is" : "invoices are"} overdue and ${unreconciled} bank ${
        unreconciled === 1 ? "line needs" : "lines need"
      } matching ${activePeriod.label.toLowerCase()}.`;

  const naira = (amount: string) => (
    <span className="inline-flex items-baseline">
      <NairaSign className="mr-0.5 shrink-0" />
      <span>{amount}</span>
    </span>
  );

  const thisMonthBar = activePeriod.cashFlowBars[activePeriod.cashFlowBars.length - 1];
  const cashPositive = !!thisMonthBar && thisMonthBar.inflowPct >= thisMonthBar.outflowPct;
  /** The money in / out tiles show the latest month of the chart. */
  const currentWindow = thisMonthBar && !zero ? `In ${thisMonthBar.label}` : "This month";
  const bars: BarPoint[] = activePeriod.cashFlowBars.map((b) => ({
    label: b.label,
    primaryPct: b.inflowPct,
    secondaryPct: b.outflowPct,
    primaryLabel: b.inflowNgn,
    secondaryLabel: b.outflowNgn,
    ...(b.isCurrent ? { isCurrent: true } : {}),
  }));

  return (
    <MotionConfig reducedMotion="user">
      <main
        id="main-content"
        className="mx-auto max-w-7xl space-y-6 px-4 py-8 pb-sticky-clearance sm:px-6 sm:py-10 lg:px-10"
      >
        <DashboardPageHeader
          pageTitle="Financial Overview"
          summary={summary}
          tabs={(["month", "quarter", "ytd"] as const).map((id) => ({ id, label: timeframes[id].label }))}
          activeTab={timeframe}
          onTabChange={setTimeframe}
          tabsLabel="Global dashboard date filter"
          tabPanelId="overview-period-panel"
          actions={
            <div className="flex items-center gap-2">
              <span className="hidden text-sm text-mutedInk md:inline">
                {mode === "simple"
                  ? `${workspaceName} · ${workspaceRc}${authenticatedUser ? ` · ${authenticatedUser.fullName}` : ""}`
                  : `${accountCount} IFRS accounts · ${voucherCount} vouchers`}
              </span>
              <Button asChild size="sm" className="min-h-[44px]">
                <Link href="/transactions">
                  <Plus aria-hidden="true" />
                  New transaction
                </Link>
              </Button>
            </div>
          }
        />

        <div id="overview-period-panel" role="tabpanel" aria-label={activePeriod.label} className="space-y-6">
          {zero ? (
            <section
              aria-label="New organization zero-state guidance"
              className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-borderSubtle bg-surfaceAlt p-5 sm:flex-row sm:items-center"
            >
              <div className="space-y-1">
                <h2 className="text-[15px] font-semibold text-ink">Fresh Organization Ledger Initialized</h2>
                <p className="text-sm text-mutedInk">
                  Your Nigerian IFRS Chart of Accounts is active. Figures start at ₦0.00 until your first
                  transaction is posted.
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button asChild size="sm" className="min-h-[44px]">
                  <Link href="/transactions">Post First Voucher</Link>
                </Button>
                <Button asChild size="sm" variant="outline" className="min-h-[44px]">
                  <Link href="/reconcile">Import Statement</Link>
                </Button>
              </div>
            </section>
          ) : null}

          {/* Cash position: one large number; money in (green) and out (orange) beside it */}
          <section
            aria-labelledby="overview-cash-title"
            className="flex animate-nb-rise flex-wrap items-end justify-between gap-6 rounded-2xl border border-borderSubtle bg-surface p-6 shadow-card motion-reduce:animate-none sm:p-8"
          >
            <div className="min-w-0 flex-[1_1_420px] space-y-2">
              <h2 id="overview-cash-title" className="text-[15px] font-semibold text-inkBody">
                Cash on Hand
              </h2>
              <p className="text-[40px] font-bold leading-none tracking-tight tabular-nums text-ink sm:text-[56px]">
                {naira(bankBalanceNgn)}
              </p>
              <p className="text-sm text-mutedInk">
                {mode === "pro" ? `Cash & bank GL (${accountCount} accounts)` : "Across bank, POS & cash drawer"}
              </p>
            </div>
            <div className="grid min-w-0 flex-[1_1_340px] grid-cols-2 gap-3 lg:max-w-[440px]">
              <div className="rounded-2xl bg-positiveSoft px-4 py-3.5">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-positiveSoftInk">
                  <ArrowDownLeft className="h-4 w-4" aria-hidden="true" />
                  Money in
                </p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-positiveSoftInk">
                  {zero || !thisMonthBar ? naira("0") : renderWithNairaSign(thisMonthBar.inflowNgn)}
                </p>
                <p className="mt-0.5 text-xs text-positiveSoftInk">{currentWindow}</p>
              </div>
              <div className="rounded-2xl bg-moneyOutSoft px-4 py-3.5">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-moneyOutInk">
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                  Money out
                </p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-moneyOutInk">
                  {zero || !thisMonthBar ? naira("0") : renderWithNairaSign(thisMonthBar.outflowNgn)}
                </p>
                <p className="mt-0.5 text-xs text-moneyOutInk">{currentWindow}</p>
              </div>
            </div>
          </section>

          <CardGrid className="grid gap-4 xl:grid-cols-3">
            {/* Money in vs money out, in the same colours as the tiles above */}
            <DashboardCard
              titleId="overview-cashflow-title"
              title="Cash Flow Trend"
              status={
                zero ? null : (
                  <StatusPill tone={cashPositive ? "positive" : "warning"}>
                    {cashPositive ? "Cash positive" : "Watch spending"}
                  </StatusPill>
                )
              }
              subtitle={zero ? "Money in and out of your bank and cash accounts" : renderWithNairaSign(activePeriod.cashFlowSummary)}
              className="xl:col-span-2"
            >
              {zero ? (
                <EmptyState
                  icon={<TrendingUp className="h-5 w-5" aria-hidden="true" />}
                  title="No Cash Movements Yet"
                  body="Your 6-month inflow and outflow chart appears once your first sales receipt or bill payment is posted."
                />
              ) : (
                <BarSeriesChart
                  points={bars}
                  primaryName="Money In"
                  secondaryName="Money Out"
                  primaryClassName="bg-positive"
                  secondaryClassName="bg-moneyOut"
                  ariaLabel="Six month Cash Flow Trend comparing Money In against Money Out"
                  animationKey={timeframe}
                />
              )}
            </DashboardCard>

            {/* Today: bank lines waiting to be matched */}
            <DashboardCard
              titleId="overview-today-title"
              title="Today"
              subtitle={`${unreconciled} to reconcile · ${showOverdue ? OVERDUE_INVOICES.length : 0} overdue`}
            >
              <ul className="divide-y divide-borderSubtle">
                <TaskRow
                  title={unreconciled === 0 ? "Bank feed up to date" : `Reconcile ${unreconciled} bank lines`}
                  meta={
                    <>
                      <span className="font-semibold">{`${unreconciled} pending`}</span>
                      {" · "}
                      {unreconciled === 0
                        ? "All accounts are balanced and up to date. Import a bank statement to match entries."
                        : "Bank and POS feed lines are waiting for a category match."}
                    </>
                  }
                  action={
                    <Button asChild size="sm" variant="outline" className="min-h-[44px]">
                      <Link href="/reconcile">
                        {unreconciled === 0 ? "Open Bank Reconciliation" : "Review & Match Feed"}
                        <ArrowRight aria-hidden="true" />
                      </Link>
                    </Button>
                  }
                />
              </ul>
            </DashboardCard>
          </CardGrid>

          <CardGrid className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {/* Customers owe you: turns amber when anything is overdue */}
            <section
              aria-labelledby="overview-receivables-title"
              className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-card sm:p-6 ${
                showOverdue ? "border-warning/30 bg-warningSoft" : "border-borderSubtle bg-surface"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="overview-receivables-title" className="text-[15px] font-semibold text-ink">
                  Customers owe you
                </h2>
                {showOverdue ? (
                  <span className="rounded-full bg-warning/15 px-2.5 py-0.5 text-xs font-semibold text-warningSoftInk">
                    {overdueCount} overdue
                  </span>
                ) : null}
              </div>
              <p className="text-[24px] font-bold leading-tight tracking-tight tabular-nums text-ink sm:text-[28px]">{naira(receivablesNgn)}</p>
              <p className="text-xs text-mutedInk">Total receivables · open customer invoices</p>
              {reminderNotice ? (
                <p
                  role={reminderIsError ? "alert" : "status"}
                  aria-live="polite"
                  className={
                    reminderIsError
                      ? "rounded-xl bg-destructiveSoft px-3 py-2 text-sm text-destructiveSoftInk"
                      : "rounded-xl bg-positiveSoft px-3 py-2 text-sm text-positiveSoftInk"
                  }
                >
                  {reminderNotice}
                </p>
              ) : null}
              {showOverdue ? (
                <ul className="mt-1 divide-y divide-warning/20 border-t border-warning/20" aria-label="Overdue invoices">
                  {OVERDUE_INVOICES.map((inv) => {
                    const reminded = remindedIds.includes(inv.id);
                    const payHref = liveOverview
                      ? `/transactions/receive-money/new?${new URLSearchParams({ party: inv.clientName, link: inv.id }).toString()}`
                      : null;
                    return (
                      <li key={inv.id} className="space-y-2 py-3">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold text-ink">{inv.clientName}</span>
                            <span className="block text-xs text-warningSoftInk">
                              {inv.invoiceRef} · {inv.daysOverdue} days overdue
                            </span>
                          </span>
                          <span className="shrink-0 text-sm font-bold tabular-nums text-warningSoftInk">
                            {renderWithNairaSign(inv.amountNgn)}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {payHref ? (
                            <Button asChild size="sm" className="min-h-[44px]">
                              <Link href={payHref} aria-label={`Record payment for ${inv.invoiceRef} ${inv.clientName}`}>
                                Record payment
                              </Link>
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            size="sm"
                            variant={reminded ? "soft" : "outline"}
                            onClick={() => void handleSendReminder(inv)}
                            disabled={sendingReminderId !== null}
                            className="min-h-[44px] bg-surface"
                          >
                            {sendingReminderId === inv.id ? (
                              "Sending…"
                            ) : reminded ? (
                              <>
                                <Check aria-hidden="true" />
                                Reminded
                              </>
                            ) : (
                              "Send Reminder"
                            )}
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="mt-1 flex items-start gap-2 border-t border-borderSubtle pt-3">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-positive" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-ink">No Overdue Invoices</p>
                    <p className="text-sm text-mutedInk">
                      {zero ? "Create customer invoices to track who owes you." : "No customer invoice is past its due date."}
                    </p>
                  </div>
                </div>
              )}
            </section>

            {/* What you owe, and what you earned */}
            <section
              aria-labelledby="overview-payables-title"
              className="flex flex-col gap-3 rounded-2xl border border-borderSubtle bg-surfaceAlt p-5 shadow-card sm:p-6"
            >
              <h2 id="overview-payables-title" className="text-[15px] font-semibold text-ink">
                You owe suppliers &amp; tax
              </h2>
              <p className="text-[24px] font-bold leading-tight tracking-tight tabular-nums text-ink sm:text-[28px]">{naira(payablesNgn)}</p>
              <p className="text-xs text-mutedInk">Total payables · bills &amp; taxes due within 30 days</p>
              <div className="mt-auto space-y-1 border-t border-borderSubtle pt-4">
                <p className="text-sm font-semibold text-ink">Net Income · {activePeriod.label.toLowerCase()}</p>
                <p className="flex flex-wrap items-baseline gap-2.5">
                  <span
                    className={`text-[22px] font-bold tabular-nums ${
                      deltaDirection === "down" ? "text-destructiveSoftInk" : zero ? "text-ink" : "text-positiveSoftInk"
                    }`}
                  >
                    {naira(netIncomeText)}
                  </span>
                  <span
                    className={`text-sm font-semibold ${
                      deltaDirection === "up"
                        ? "text-positiveSoftInk"
                        : deltaDirection === "down"
                          ? "text-destructiveSoftInk"
                          : "text-mutedInk"
                    }`}
                  >
                    {deltaText}
                  </span>
                  <span className="text-xs text-mutedInk">
                    vs last {timeframe === "month" ? "month" : timeframe === "quarter" ? "quarter" : "year"}
                  </span>
                </p>
              </div>
            </section>

            {/* Top expenses */}
            <DashboardCard
              titleId="overview-expenses-title"
              title="Top Expense Categories"
              subtitle={zero ? "Your biggest spending areas" : `Top 4 spending areas for ${activePeriod.label}`}
            >
              {zero || noExpenses ? (
                <EmptyState
                  icon={<Receipt className="h-5 w-5" aria-hidden="true" />}
                  title="Zero Expenses Logged"
                  body="Operating expenses, payroll and cost of sales will rank here by share of spending."
                />
              ) : (
                <ul className="space-y-4">
                  {activePeriod.topExpenses.map((cat, i) => (
                    <li key={cat.id} className="space-y-2">
                      <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="font-medium text-ink">{mode === "pro" ? cat.proCode : cat.label}</span>
                        <span className="font-semibold tabular-nums text-ink">
                          {renderWithNairaSign(cat.amountNgn)}{" "}
                          <span className="font-normal text-mutedInk">({cat.sharePct}%)</span>
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-surfaceSubtle">
                        <div
                          key={`${timeframe}-${cat.id}`}
                          style={{
                            width: `${Math.min(100, cat.sharePct)}%`,
                            transformOrigin: "left",
                            animationDelay: `${Math.round(i * BAR_STAGGER * 1000)}ms`,
                          }}
                          className="h-full rounded-full bg-moneyOut animate-nb-grow-x motion-reduce:animate-none"
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </DashboardCard>
          </CardGrid>
        </div>
      </main>
    </MotionConfig>
  );
}

function EmptyState({
  icon,
  title,
  body,
}: {
  readonly icon: React.ReactNode;
  readonly title: string;
  readonly body: string;
}) {
  return (
    <div className="flex min-h-[180px] flex-col items-center justify-center rounded-xl border border-dashed border-borderSubtle bg-surfaceAlt/60 p-6 text-center">
      <span className="mb-2.5 inline-flex h-10 w-10 items-center justify-center rounded-full bg-surfaceSubtle text-ink">
        {icon}
      </span>
      <p className="text-sm font-semibold text-ink">{title}</p>
      <p className="mt-1 max-w-sm text-sm text-mutedInk">{body}</p>
    </div>
  );
}
