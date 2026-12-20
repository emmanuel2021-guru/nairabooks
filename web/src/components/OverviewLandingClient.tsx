"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { MotionConfig } from "framer-motion";
import {
  ArrowDown,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  Receipt,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useWorkspaceMode } from "@/state/workspace-mode";
import { NairaSign, renderWithNairaSign } from "@/components/ui/NairaAmount";
import {
  BarSeriesChart,
  CardGrid,
  DashboardCard,
  DashboardPageHeader,
  DeltaPill,
  StatusPill,
  TaskRow,
  type BarPoint,
  type DeltaDirection,
} from "@/components/workspace/DashboardKit";
import { BAR_STAGGER } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { AuthUserSummary } from "@/types/auth";

import type {
  LiveOverviewData,
  OverdueInvoiceItem,
  OverviewTimeframeId,
  TimeframeSnapshot,
  UpcomingBillItem,
} from "@/types/overview";

export type { OverviewTimeframeId } from "@/types/overview";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Illustrative figures shown only for the demo company. Month labels and the chart caption
 * are filled in from today's date (see `demoTimeframes`) so the sample never looks stale.
 */
const TIMEFRAME_DATA: Record<OverviewTimeframeId, TimeframeSnapshot> = {
  month: {
    id: "month",
    label: "This Month",
    rangeNote: "Current month",
    netIncomeNgn: "6,940,000.00",
    netIncomeDelta: "+14.2%",
    cashFlowSummary: "Net +₦13.50M this month",
    cashFlowBars: [
      { label: "", inflowPct: 62, outflowPct: 48, inflowNgn: "₦18.4M", outflowNgn: "₦14.1M" },
      { label: "", inflowPct: 70, outflowPct: 52, inflowNgn: "₦21.2M", outflowNgn: "₦15.6M" },
      { label: "", inflowPct: 78, outflowPct: 58, inflowNgn: "₦23.9M", outflowNgn: "₦17.2M" },
      { label: "", inflowPct: 68, outflowPct: 45, inflowNgn: "₦20.5M", outflowNgn: "₦13.4M" },
      { label: "", inflowPct: 86, outflowPct: 60, inflowNgn: "₦26.1M", outflowNgn: "₦18.0M" },
      { label: "", inflowPct: 92, outflowPct: 50, inflowNgn: "₦28.4M", outflowNgn: "₦14.9M", isCurrent: true },
    ],
    topExpenses: [
      { id: "payroll", label: "Payroll & PAYE", proCode: "6110 Staff Salaries", amountNgn: "₦5,420,000", sharePct: 36, barClass: "bg-night" },
      { id: "inventory", label: "Stock & Purchases", proCode: "5100 Cost of Goods", amountNgn: "₦4,180,000", sharePct: 28, barClass: "bg-secondary" },
      { id: "power", label: "Power, Diesel & Logistics", proCode: "6130 Utilities & Fleet", amountNgn: "₦2,890,000", sharePct: 19, barClass: "bg-night" },
      { id: "software", label: "Software & Bank Fees", proCode: "6145 Cloud & Charges", amountNgn: "₦1,240,000", sharePct: 8, barClass: "bg-[#64748B]" },
    ],
    unreconciledCount: 7,
    moneyInNgn: "₦28.4M",
    moneyOutNgn: "₦14.9M",
  },
  quarter: {
    id: "quarter",
    label: "This Quarter",
    rangeNote: "Current quarter",
    netIncomeNgn: "19,820,000.00",
    netIncomeDelta: "+11.6%",
    cashFlowSummary: "QTD surplus +₦30.30M",
    cashFlowBars: [
      { label: "", inflowPct: 58, outflowPct: 44, inflowNgn: "₦18.4M", outflowNgn: "₦14.1M" },
      { label: "", inflowPct: 67, outflowPct: 50, inflowNgn: "₦21.2M", outflowNgn: "₦15.6M" },
      { label: "", inflowPct: 76, outflowPct: 56, inflowNgn: "₦23.9M", outflowNgn: "₦17.2M" },
      { label: "", inflowPct: 71, outflowPct: 46, inflowNgn: "₦22.4M", outflowNgn: "₦14.6M" },
      { label: "", inflowPct: 88, outflowPct: 58, inflowNgn: "₦27.1M", outflowNgn: "₦17.9M" },
      { label: "", inflowPct: 95, outflowPct: 53, inflowNgn: "₦29.8M", outflowNgn: "₦16.5M", isCurrent: true },
    ],
    topExpenses: [
      { id: "payroll", label: "Payroll & PAYE", proCode: "6110 Staff Salaries", amountNgn: "₦16,260,000", sharePct: 37, barClass: "bg-night" },
      { id: "inventory", label: "Stock & Purchases", proCode: "5100 Cost of Goods", amountNgn: "₦12,910,000", sharePct: 29, barClass: "bg-secondary" },
      { id: "power", label: "Power, Diesel & Logistics", proCode: "6130 Utilities & Fleet", amountNgn: "₦8,140,000", sharePct: 18, barClass: "bg-night" },
      { id: "software", label: "Software & Bank Fees", proCode: "6145 Cloud & Charges", amountNgn: "₦3,720,000", sharePct: 8, barClass: "bg-[#64748B]" },
    ],
    unreconciledCount: 14,
    moneyInNgn: "₦79.3M",
    moneyOutNgn: "₦49.0M",
  },
  ytd: {
    id: "ytd",
    label: "Year to Date",
    rangeNote: "Year to date",
    netIncomeNgn: "58,410,000.00",
    netIncomeDelta: "+18.4%",
    cashFlowSummary: "Year-to-date net reserve ratio 34%",
    cashFlowBars: [
      { label: "", inflowPct: 60, outflowPct: 45, inflowNgn: "₦18.4M", outflowNgn: "₦14.1M" },
      { label: "", inflowPct: 72, outflowPct: 51, inflowNgn: "₦21.2M", outflowNgn: "₦15.6M" },
      { label: "", inflowPct: 80, outflowPct: 57, inflowNgn: "₦23.9M", outflowNgn: "₦17.2M" },
      { label: "", inflowPct: 74, outflowPct: 48, inflowNgn: "₦22.8M", outflowNgn: "₦15.1M" },
      { label: "", inflowPct: 89, outflowPct: 59, inflowNgn: "₦27.6M", outflowNgn: "₦18.2M" },
      { label: "", inflowPct: 96, outflowPct: 54, inflowNgn: "₦30.2M", outflowNgn: "₦16.9M", isCurrent: true },
    ],
    topExpenses: [
      { id: "payroll", label: "Payroll & PAYE", proCode: "6110 Staff Salaries", amountNgn: "₦49,800,000", sharePct: 35, barClass: "bg-night" },
      { id: "inventory", label: "Stock & Purchases", proCode: "5100 Cost of Goods", amountNgn: "₦41,250,000", sharePct: 29, barClass: "bg-secondary" },
      { id: "power", label: "Power, Diesel & Logistics", proCode: "6130 Utilities & Fleet", amountNgn: "₦25,600,000", sharePct: 18, barClass: "bg-night" },
      { id: "software", label: "Software & Bank Fees", proCode: "6145 Cloud & Charges", amountNgn: "₦11,450,000", sharePct: 8, barClass: "bg-[#64748B]" },
    ],
    unreconciledCount: 21,
    moneyInNgn: "₦231.6M",
    moneyOutNgn: "₦158.2M",
  },
};

/** The demo's six chart months end on the current month. Exported for tests. */
export function demoTimeframes(now: Date): Record<OverviewTimeframeId, TimeframeSnapshot> {
  const labels = Array.from({ length: 6 }, (_, i) => MONTHS[(now.getMonth() - 5 + i + 12) % 12]!);
  const trailing = `Trailing 6 months (${labels[0]} – ${labels[5]})`;
  const out = {} as Record<OverviewTimeframeId, TimeframeSnapshot>;
  for (const id of ["month", "quarter", "ytd"] as const) {
    const t = TIMEFRAME_DATA[id];
    out[id] = {
      ...t,
      cashFlowSummary: `${trailing} · ${t.cashFlowSummary}`,
      cashFlowBars: t.cashFlowBars.map((b, i) => ({ ...b, label: labels[i]! })),
    };
  }
  return out;
}

const DEMO_OVERDUE_INVOICES: readonly OverdueInvoiceItem[] = [
  { id: "inv-2041", clientName: "Eko Atlantic Suites Ltd", daysOverdue: 18, amountNgn: "₦980,000.00", invoiceRef: "INV-2041" },
  { id: "inv-2054", clientName: "Zaria Agro Distributors", daysOverdue: 11, amountNgn: "₦740,000.00", invoiceRef: "INV-2054" },
  { id: "inv-2068", clientName: "Abuja Civic Catering", daysOverdue: 6, amountNgn: "₦430,000.00", invoiceRef: "INV-2068" },
];
const DEMO_OVERDUE_TOTAL = "₦2,150,000.00";

const DEMO_UPCOMING_BILLS: readonly UpcomingBillItem[] = [
  { id: "bill-311", vendorName: "Mainland Power Services", billRef: "BILL-311", daysUntilDue: 3, amountNgn: "₦1,240,000.00" },
  { id: "tax-vat", vendorName: "VAT remittance", billRef: "TAX-VAT", daysUntilDue: 4, amountNgn: "₦1,860,000.00" },
  { id: "bill-318", vendorName: "Ikorodu Foods Supply", billRef: "BILL-318", daysUntilDue: 12, amountNgn: "₦920,000.00" },
];

const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";
const cardClass = "rounded-2xl border border-borderSubtle bg-surface shadow-card";
const inlineLink = `rounded font-semibold text-ink underline decoration-borderInteractive decoration-2 underline-offset-4 transition-colors hover:decoration-ink ${focusRing}`;

/** In-page jump: scrolls to the card and moves keyboard focus there. */
function jumpTo(e: React.MouseEvent<HTMLAnchorElement>) {
  const id = e.currentTarget.getAttribute("href")?.slice(1);
  const target = id ? document.getElementById(id) : null;
  if (!target) return;
  e.preventDefault();
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView?.({ behavior: reduce ? "auto" : "smooth", block: "start" });
  // No URL change: the router would re-scroll to the hash and hide the card under the top bar.
  target.focus({ preventScroll: true });
}

function dueText(days: number): string {
  if (days < 0) return `${-days} ${days === -1 ? "day" : "days"} late`;
  if (days === 0) return "due today";
  return `due in ${days} ${days === 1 ? "day" : "days"}`;
}

export function OverviewLandingClient({
  authenticatedUser: _authenticatedUser,
  workspaceName: _workspaceName,
  workspaceRc: _workspaceRc,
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
  const [reminderIsError, setReminderIsError] = useState(false);
  const [sendingReminderId, setSendingReminderId] = useState<string | null>(null);

  const demo = useMemo(() => demoTimeframes(new Date()), []);
  const timeframes = liveOverview?.timeframes ?? demo;
  const activePeriod = timeframes[timeframe];
  const periodLabel = activePeriod.label.toLowerCase();
  const overdueInvoices = liveOverview?.overdueInvoices ?? DEMO_OVERDUE_INVOICES;
  const overdueCount = liveOverview?.overdueCount ?? DEMO_OVERDUE_INVOICES.length;
  const overdueTotal = liveOverview?.overdueTotalNgn ?? DEMO_OVERDUE_TOTAL;
  const noExpenses = activePeriod.topExpenses.length === 0;

  const zero = isZeroState || voucherCount === 0;
  // A brand-new company never sees sample invoices or bills.
  const showOverdue = !zero && overdueInvoices.length > 0;
  const upcomingBills = zero ? [] : (liveOverview?.upcomingBills ?? DEMO_UPCOMING_BILLS);
  const billsDueSoon = zero ? 0 : (liveOverview?.billsDueSoonCount ?? DEMO_UPCOMING_BILLS.filter((b) => b.daysUntilDue <= 7).length);
  const unreconciled = zero ? 0 : activePeriod.unreconciledCount;
  const netIncomeText = zero ? netIncomeNgn ?? "0.00" : activePeriod.netIncomeNgn;
  const deltaText = zero ? "0.0%" : activePeriod.netIncomeDelta;
  const deltaDirection: DeltaDirection =
    deltaText.startsWith("-") ? "down" : deltaText === "0.0%" || deltaText === "New" ? "flat" : "up";

  /** Sends one reminder; returns whether it went (the demo never emails). */
  async function sendReminder(invoice: OverdueInvoiceItem): Promise<{ ok: boolean; message: string }> {
    if (!liveOverview) {
      setRemindedIds((prev) => (prev.includes(invoice.id) ? prev : [...prev, invoice.id]));
      return { ok: true, message: `Sample company: no email is sent for ${invoice.invoiceRef}.` };
    }
    try {
      const res = await fetch("/api/reminders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactionId: invoice.id }),
      });
      const body = (await res.json()) as { sentTo?: string; message?: string };
      if (!res.ok) return { ok: false, message: body.message ?? "The reminder could not be sent." };
      setRemindedIds((prev) => (prev.includes(invoice.id) ? prev : [...prev, invoice.id]));
      return { ok: true, message: `Reminder for ${invoice.invoiceRef} (${invoice.amountNgn}) emailed to ${body.sentTo}.` };
    } catch {
      return { ok: false, message: "Could not reach the server. Please try again." };
    }
  }

  async function handleSendReminder(invoice: OverdueInvoiceItem) {
    setSendingReminderId(invoice.id);
    setReminderNotice(null);
    const result = await sendReminder(invoice);
    setReminderIsError(!result.ok);
    setReminderNotice(result.message);
    setSendingReminderId(null);
  }

  const pendingReminders = overdueInvoices.filter((inv) => !remindedIds.includes(inv.id));

  async function handleRemindAll() {
    setSendingReminderId("all");
    setReminderNotice(null);
    let sent = 0;
    let lastError: string | null = null;
    for (const inv of pendingReminders) {
      const result = await sendReminder(inv);
      if (result.ok) sent += 1;
      else lastError = result.message;
    }
    setSendingReminderId(null);
    setReminderIsError(lastError !== null);
    if (!liveOverview) setReminderNotice(`Sample company: no email is sent for these ${sent} invoices.`);
    else if (lastError) setReminderNotice(`${sent} sent. ${lastError}`);
    else setReminderNotice(`${sent} ${sent === 1 ? "reminder" : "reminders"} emailed.`);
  }

  const summary = zero ? (
    "Your books are ready. Post your first transaction to see live figures here."
  ) : (
    <>
      {overdueCount > 0 ? (
        <a href="#overview-receivables" onClick={jumpTo} className={inlineLink}>
          {overdueCount} {overdueCount === 1 ? "invoice is" : "invoices are"} overdue
        </a>
      ) : (
        "No invoices are overdue"
      )}{" "}
      and{" "}
      {unreconciled > 0 ? (
        <Link href="/reconcile" className={inlineLink}>
          {unreconciled} bank {unreconciled === 1 ? "line needs" : "lines need"} matching
        </Link>
      ) : (
        "every bank line is matched"
      )}{" "}
      {periodLabel}.
    </>
  );

  const naira = (amount: string) => (
    <span className="inline-flex items-baseline">
      <NairaSign className="mr-0.5 shrink-0" />
      <span>{amount}</span>
    </span>
  );

  const thisMonthBar = activePeriod.cashFlowBars[activePeriod.cashFlowBars.length - 1];
  const cashPositive = !!thisMonthBar && thisMonthBar.inflowPct >= thisMonthBar.outflowPct;
  const bars: BarPoint[] = activePeriod.cashFlowBars.map((b) => ({
    label: b.label,
    primaryPct: b.inflowPct,
    secondaryPct: b.outflowPct,
    primaryLabel: b.inflowNgn,
    secondaryLabel: b.outflowNgn,
    ...(b.isCurrent ? { isCurrent: true } : {}),
  }));

  const attentionCount = (unreconciled > 0 ? 1 : 0) + (showOverdue ? 1 : 0) + (billsDueSoon > 0 ? 1 : 0);
  const nextBill = upcomingBills[0];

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
          actions={<span className="hidden text-xs text-mutedInk sm:inline">Balances are as of today</span>}
        />

        <div id="overview-period-panel" role="tabpanel" aria-label={activePeriod.label} className="space-y-6">
          {zero ? (
            <section
              aria-label="New organization zero-state guidance"
              className={cn(cardClass, "flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center")}
            >
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-ink">Fresh organization ledger initialized</h2>
                <p className="text-sm text-mutedInk">
                  Your Nigerian IFRS chart of accounts is active. Figures start at ₦0.00 until your first
                  transaction is posted.
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button asChild size="sm" className="min-h-[44px]">
                  <Link href="/transactions">Post first transaction</Link>
                </Button>
                <Button asChild size="sm" variant="outline" className="min-h-[44px]">
                  <Link href="/reconcile">Import statement</Link>
                </Button>
              </div>
            </section>
          ) : null}

          {/* Headline figures: one row of equal tiles, each opening its detail */}
          <CardGrid label="Key figures" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiTile
              href="/reconcile"
              icon={<Wallet className="h-4 w-4" aria-hidden="true" />}
              iconClass="bg-surfaceSubtle text-ink"
              label="Cash on hand"
              value={naira(bankBalanceNgn)}
              caption={
                mode === "pro"
                  ? `Cash & bank GL (${accountCount} accounts) · as of today`
                  : "Bank, POS & cash drawer · as of today"
              }
            />
            <KpiTile
              href="/transactions?type=receive-money"
              icon={<ArrowDownLeft className="h-4 w-4" aria-hidden="true" />}
              iconClass="bg-positiveSoft text-positiveSoftInk"
              label="Money in"
              value={zero ? naira("0") : renderWithNairaSign(activePeriod.moneyInNgn)}
              caption={`Received ${periodLabel}`}
            />
            <KpiTile
              href="/transactions?type=write-checks"
              icon={<ArrowUpRight className="h-4 w-4" aria-hidden="true" />}
              iconClass="bg-moneyOutSoft text-moneyOutInk"
              label="Money out"
              value={zero ? naira("0") : renderWithNairaSign(activePeriod.moneyOutNgn)}
              caption={`Paid out ${periodLabel}`}
            />
            <KpiTile
              href="/reports?report=income-statement"
              icon={<TrendingUp className="h-4 w-4" aria-hidden="true" />}
              iconClass={deltaDirection === "down" ? "bg-destructiveSoft text-destructiveSoftInk" : "bg-positiveSoft text-positiveSoftInk"}
              label="Net income"
              value={naira(netIncomeText)}
              caption={
                <span className="flex flex-wrap items-center gap-2">
                  <DeltaPill value={deltaText} direction={deltaDirection} />
                  <span>vs last {timeframe === "month" ? "month" : timeframe === "quarter" ? "quarter" : "year"}</span>
                </span>
              }
            />
          </CardGrid>

          <CardGrid className="grid gap-4 xl:grid-cols-3">
            {/* Money in vs money out, in the same colours as the tiles above */}
            <DashboardCard
              titleId="overview-cashflow-title"
              title="Cash flow trend"
              status={
                zero ? null : (
                  <StatusPill tone={cashPositive ? "positive" : "warning"}>
                    {cashPositive ? "Cash positive" : "Watch spending"}
                  </StatusPill>
                )
              }
              subtitle={zero ? "Money in and out of your bank and cash accounts" : renderWithNairaSign(activePeriod.cashFlowSummary)}
              action={<CardLink href="/books/journal">Open journal</CardLink>}
              className="xl:col-span-2"
            >
              {zero ? (
                <EmptyState
                  icon={<TrendingUp className="h-5 w-5" aria-hidden="true" />}
                  title="No cash movements yet"
                  body="Your 6-month inflow and outflow chart appears once your first sales receipt or bill payment is posted."
                />
              ) : (
                <BarSeriesChart
                  points={bars}
                  primaryName="Money In"
                  secondaryName="Money Out"
                  primaryClassName="bg-positive"
                  secondaryClassName="bg-moneyOut"
                  ariaLabel="Six month cash flow trend comparing money in against money out"
                  animationKey={timeframe}
                />
              )}
            </DashboardCard>

            {/* Everything that needs doing, in one place */}
            <DashboardCard
              titleId="overview-attention-title"
              title="Needs attention"
              status={attentionCount > 0 ? <StatusPill tone="warning">{attentionCount}</StatusPill> : null}
              subtitle={attentionCount > 0 ? "Work through these to keep your books current" : "You're all caught up"}
            >
              <ul className="-my-3 divide-y divide-borderSubtle">
                <TaskRow
                  tone={unreconciled === 0 ? "done" : "neutral"}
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
                    <CardLink href="/reconcile">
                      {unreconciled === 0 ? "Open bank reconciliation" : "Review & match feed"}
                    </CardLink>
                  }
                />
                {showOverdue ? (
                  <TaskRow
                    tone="overdue"
                    title={`Chase ${overdueCount} overdue ${overdueCount === 1 ? "invoice" : "invoices"}`}
                    meta={
                      <>
                        {renderWithNairaSign(overdueTotal)} past due · oldest {overdueInvoices[0]!.daysOverdue} days
                      </>
                    }
                    action={
                      <CardLink href="#overview-receivables" icon="down">
                        See invoices
                      </CardLink>
                    }
                  />
                ) : null}
                {billsDueSoon > 0 && nextBill ? (
                  <TaskRow
                    title={`Pay ${billsDueSoon} ${billsDueSoon === 1 ? "bill" : "bills"} due this week`}
                    meta={`Next: ${nextBill.vendorName}, ${dueText(nextBill.daysUntilDue)}`}
                    action={
                      <CardLink href="#overview-payables" icon="down">
                        See bills
                      </CardLink>
                    }
                  />
                ) : null}
              </ul>
            </DashboardCard>
          </CardGrid>

          <CardGrid className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {/* Customers owe you */}
            <section
              id="overview-receivables"
              tabIndex={-1}
              aria-labelledby="overview-receivables-title"
              className={cn(cardClass, "flex scroll-mt-24 flex-col gap-3 p-5 outline-none sm:p-6")}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <h2 id="overview-receivables-title" className="text-sm font-semibold text-ink">
                    Customers owe you
                  </h2>
                  {showOverdue ? (
                    <span className="whitespace-nowrap">
                      <StatusPill tone="warning">{overdueCount} overdue</StatusPill>
                    </span>
                  ) : null}
                </div>
                <CardLink href="/reports?report=aged-receivables">Ageing</CardLink>
              </div>
              <p className="text-2xl font-bold leading-tight tracking-tight tabular-nums text-ink">{naira(receivablesNgn)}</p>
              <p className="text-xs text-mutedInk">Total receivables · open customer invoices · as of today</p>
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
                <>
                  <ul className="mt-1 divide-y divide-borderSubtle border-t border-borderSubtle" aria-label="Overdue invoices">
                    {overdueInvoices.map((inv) => {
                      const reminded = remindedIds.includes(inv.id);
                      const payHref = liveOverview
                        ? `/transactions/receive-money/new?${new URLSearchParams({ party: inv.clientName, link: inv.id }).toString()}`
                        : null;
                      return (
                        <li key={inv.id} className="flex items-center justify-between gap-3 py-2.5">
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold text-ink">{inv.clientName}</span>
                            <span className="block text-xs text-warningSoftInk">
                              {inv.invoiceRef} · {inv.daysOverdue} days overdue
                            </span>
                          </span>
                          <span className="flex shrink-0 flex-col items-end">
                            <span className="text-sm font-bold tabular-nums text-warningSoftInk">
                              {renderWithNairaSign(inv.amountNgn)}
                            </span>
                            <span className="flex items-center">
                              {payHref ? (
                                <Link
                                  href={payHref}
                                  aria-label={`Record payment for ${inv.invoiceRef} ${inv.clientName}`}
                                  className={`inline-flex min-h-[32px] items-center rounded-md px-1.5 text-xs font-semibold text-ink hover:underline ${focusRing}`}
                                >
                                  Record payment
                                </Link>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => void handleSendReminder(inv)}
                                disabled={sendingReminderId !== null || reminded}
                                aria-label={reminded ? `Reminded ${inv.clientName}` : `Send reminder to ${inv.clientName}`}
                                className={`-mr-1.5 inline-flex min-h-[32px] items-center gap-1 rounded-md px-1.5 text-xs font-semibold transition-colors disabled:cursor-default ${focusRing} ${
                                  reminded ? "text-positiveSoftInk" : "text-mutedInk hover:text-ink disabled:opacity-60"
                                }`}
                              >
                                {sendingReminderId === inv.id ? (
                                  "Sending…"
                                ) : reminded ? (
                                  <>
                                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                    Reminded
                                  </>
                                ) : (
                                  "Remind"
                                )}
                              </button>
                            </span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  {pendingReminders.length > 1 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleRemindAll()}
                      disabled={sendingReminderId !== null}
                      className="mt-auto min-h-[44px] self-start"
                    >
                      {sendingReminderId === "all" ? "Sending…" : `Remind all ${pendingReminders.length} customers`}
                    </Button>
                  ) : null}
                </>
              ) : (
                <div className="mt-1 flex items-start gap-2 border-t border-borderSubtle pt-3">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-positive" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-ink">No overdue invoices</p>
                    <p className="text-sm text-mutedInk">
                      {zero ? "Create customer invoices to track who owes you." : "No customer invoice is past its due date."}
                    </p>
                  </div>
                </div>
              )}
            </section>

            {/* You owe suppliers & tax, with the next bills to pay */}
            <section
              id="overview-payables"
              tabIndex={-1}
              aria-labelledby="overview-payables-title"
              className={cn(cardClass, "flex scroll-mt-24 flex-col gap-3 p-5 outline-none sm:p-6")}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <h2 id="overview-payables-title" className="text-sm font-semibold text-ink">
                    You owe suppliers &amp; tax
                  </h2>
                  {billsDueSoon > 0 ? (
                    <span className="whitespace-nowrap">
                      <StatusPill tone="neutral">{billsDueSoon} due this week</StatusPill>
                    </span>
                  ) : null}
                </div>
                <CardLink href="/reports?report=aged-payables">Ageing</CardLink>
              </div>
              <p className="text-2xl font-bold leading-tight tracking-tight tabular-nums text-ink">{naira(payablesNgn)}</p>
              <p className="text-xs text-mutedInk">Total payables · bills &amp; taxes due within 30 days · as of today</p>
              {upcomingBills.length > 0 ? (
                <ul className="mt-1 divide-y divide-borderSubtle border-t border-borderSubtle" aria-label="Upcoming bills">
                  {upcomingBills.map((bill) => {
                    const late = bill.daysUntilDue < 0;
                    const payHref = liveOverview
                      ? `/transactions/payments/new?${new URLSearchParams({ party: bill.vendorName, link: bill.id }).toString()}`
                      : null;
                    return (
                      <li key={bill.id} className="flex items-center justify-between gap-3 py-2.5">
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-ink">{bill.vendorName}</span>
                          <span className={cn("block text-xs", late ? "text-destructiveSoftInk" : "text-mutedInk")}>
                            {bill.billRef} · {dueText(bill.daysUntilDue)}
                          </span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end">
                          <span className="text-sm font-bold tabular-nums text-ink">{renderWithNairaSign(bill.amountNgn)}</span>
                          {payHref ? (
                            <Link
                              href={payHref}
                              aria-label={`Pay ${bill.billRef} ${bill.vendorName}`}
                              className={`-mr-1.5 inline-flex min-h-[32px] items-center rounded-md px-1.5 text-xs font-semibold text-mutedInk hover:text-ink ${focusRing}`}
                            >
                              Pay
                            </Link>
                          ) : null}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="mt-1 flex items-start gap-2 border-t border-borderSubtle pt-3">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-positive" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-ink">No unpaid bills</p>
                    <p className="text-sm text-mutedInk">
                      {zero ? "Record supplier bills to see what's due." : "Every supplier bill is settled."}
                    </p>
                  </div>
                </div>
              )}
            </section>

            {/* Top expenses: each row opens the profit & loss */}
            <DashboardCard
              titleId="overview-expenses-title"
              title="Top expense categories"
              subtitle={zero ? "Your biggest spending areas" : `Biggest spending areas · ${periodLabel}`}
              action={<CardLink href="/reports?report=income-statement">P&amp;L</CardLink>}
              className="md:col-span-2 xl:col-span-1"
            >
              {zero || noExpenses ? (
                <EmptyState
                  icon={<Receipt className="h-5 w-5" aria-hidden="true" />}
                  title="Zero expenses logged"
                  body="Operating expenses, payroll and cost of sales will rank here by share of spending."
                />
              ) : (
                <ul className="-mx-2 space-y-1">
                  {activePeriod.topExpenses.map((cat, i) => (
                    <li key={cat.id}>
                      <Link
                        href="/reports?report=income-statement"
                        className={`block space-y-2 rounded-xl px-2 py-2 transition-colors duration-nb-fast hover:bg-surfaceAlt ${focusRing}`}
                      >
                        <span className="flex items-baseline justify-between gap-2 text-sm">
                          <span className="font-medium text-ink">{mode === "pro" ? cat.proCode : cat.label}</span>
                          <span className="font-semibold tabular-nums text-ink">
                            {renderWithNairaSign(cat.amountNgn)}{" "}
                            <span className="font-normal text-mutedInk">({cat.sharePct}%)</span>
                          </span>
                        </span>
                        <span className="block h-2 w-full overflow-hidden rounded-full bg-surfaceSubtle">
                          <span
                            key={`${timeframe}-${cat.id}`}
                            style={{
                              width: `${Math.min(100, cat.sharePct)}%`,
                              transformOrigin: "left",
                              animationDelay: `${Math.round(i * BAR_STAGGER * 1000)}ms`,
                            }}
                            className="block h-full rounded-full bg-moneyOut animate-nb-grow-x motion-reduce:animate-none"
                          />
                        </span>
                      </Link>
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

/** A headline figure that opens its detail page. */
function KpiTile({
  href,
  icon,
  iconClass,
  label,
  value,
  caption,
  style,
}: {
  readonly href: string;
  readonly icon: React.ReactNode;
  readonly iconClass: string;
  readonly label: string;
  readonly value: React.ReactNode;
  readonly caption: React.ReactNode;
  readonly style?: React.CSSProperties;
}) {
  return (
    <Link
      href={href}
      style={style}
      className={cn(
        cardClass,
        "group flex animate-nb-rise flex-col gap-3 p-5 transition-colors duration-nb-fast ease-nb-standard hover:border-borderInteractive motion-reduce:animate-none",
        focusRing,
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-medium text-inkBody">
          <span className={cn("inline-flex h-7 w-7 items-center justify-center rounded-lg", iconClass)}>{icon}</span>
          {label}
        </span>
        <ChevronRight
          className="h-4 w-4 text-mutedInk transition-transform duration-nb-fast group-hover:translate-x-0.5 group-hover:text-ink"
          aria-hidden="true"
        />
      </span>
      <span className="whitespace-nowrap text-2xl font-bold leading-none tracking-tight tabular-nums text-ink">{value}</span>
      <span className="text-xs text-mutedInk">{caption}</span>
    </Link>
  );
}

/** Small text link used in card headers and task rows. */
function CardLink({
  href,
  children,
  icon = "right",
}: {
  readonly href: string;
  readonly children: React.ReactNode;
  readonly icon?: "right" | "down";
}) {
  const Icon = icon === "down" ? ArrowDown : ArrowRight;
  const className = `inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-md text-sm font-semibold text-ink underline-offset-4 hover:underline ${focusRing}`;
  const body = (
    <>
      {children}
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
    </>
  );
  // In-page anchors stay plain links so the browser scrolls to them.
  return href.startsWith("#") ? (
    <a href={href} onClick={jumpTo} className={className}>
      {body}
    </a>
  ) : (
    <Link href={href} className={className}>
      {body}
    </Link>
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
