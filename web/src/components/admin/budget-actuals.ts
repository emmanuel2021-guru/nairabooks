/**
 * Budget vs actual. A budget is linked to postable GL accounts; its actual for a month is the net
 * movement posted to those accounts in that month (debits less credits for spending budgets,
 * credits less debits for revenue targets). Variance is reported as favourable / adverse.
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { isExpenseAccount, isPpeAccount, isRevenueAccount } from "@/components/admin/account-pickers";
import {
  budgetMonthInputs,
  budgetMonthKeys,
  budgetMonthLabels,
  currentFiscalYear,
} from "@/components/admin/budget-rules";
import { formatNaira, parseStrictNaira } from "@/components/admin/party-rules";
import type { LedgerMovement } from "@/components/reports/ledger-report-rows";

export type BudgetKind = "expense" | "revenue" | "capex";

export const BUDGET_KIND_OPTIONS: Readonly<Record<BudgetKind, string>> = {
  expense: "Spending: expenses and cost of sales",
  revenue: "Income target: revenue accounts",
  capex: "Capital spending: property, plant & equipment",
};

export const OVER_BUDGET_WARN = "Warn when a posting goes over the month's budget";
export const OVER_BUDGET_BLOCK = "Block new postings that go over the month's budget";

/** Budget kind from Account Filter Type, including the labels saved before kinds existed. */
export function budgetKind(details: Readonly<Record<string, string>>): BudgetKind {
  const t = details.accountFilterType ?? "";
  if (t === BUDGET_KIND_OPTIONS.revenue) return "revenue";
  if (t === BUDGET_KIND_OPTIONS.capex || /capex|fixed assets/i.test(t)) return "capex";
  return "expense";
}

/** Postable, active accounts a budget of this kind may be linked to. */
export function budgetAccountChoices(kind: BudgetKind, records: readonly AdminRecord[]): AdminRecord[] {
  const filter = kind === "revenue" ? isRevenueAccount : kind === "capex" ? isPpeAccount : isExpenseAccount;
  return records
    .filter((r) => r.module === "accounts" && r.accountLevel !== "GROUP" && r.isActive && filter(r))
    .sort((a, b) => a.code.localeCompare(b.code));
}

/** Linked account codes, saved as "6110,6130". */
export function budgetAccountCodes(details: Readonly<Record<string, string>>): string[] {
  return (details.budgetAccounts ?? "")
    .split(",")
    .map((c) => c.trim())
    .filter((c) => /^\d{3,6}$/.test(c));
}

export function toggleBudgetAccount(saved: string | undefined, code: string): string {
  const codes = new Set((saved ?? "").split(",").map((c) => c.trim()).filter(Boolean));
  if (codes.has(code)) codes.delete(code);
  else codes.add(code);
  return [...codes].sort().join(",");
}

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

/** Net movement on the accounts, signed so that spending (or income earned) is positive. */
function netFor(kind: BudgetKind, m: LedgerMovement): number {
  return kind === "revenue" ? m.credit - m.debit : m.debit - m.credit;
}

export type BudgetStatus = "No accounts linked" | "Not started" | "On track" | "Alert" | "Over budget" | "On target" | "Below target";

export interface BudgetMonthResult {
  readonly key: string;
  readonly label: string;
  readonly budget: number;
  readonly actual: number;
  /** Positive = favourable (under spend, or income above target). */
  readonly variance: number;
}

export interface BudgetResult {
  readonly kind: BudgetKind;
  readonly fiscalYear: string;
  readonly accountCodes: readonly string[];
  readonly months: readonly BudgetMonthResult[];
  readonly annualBudget: number;
  /** Months up to and including the current one (the whole year once it has ended). */
  readonly monthsElapsed: number;
  readonly ytdBudget: number;
  readonly ytdActual: number;
  readonly ytdVariance: number;
  /** Actual as a % of budget to date (null when nothing is budgeted yet). */
  readonly ytdUsedPct: number | null;
  readonly alertPct: number;
  readonly status: BudgetStatus;
}

export interface BudgetContext {
  readonly startIdx: number;
  readonly today?: Date;
}

function monthKeyOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Monthly budget, actual and variance for one saved (or in-progress) budget. */
export function budgetVsActual(
  budget: Pick<AdminRecord, "details" | "primaryMetricValue">,
  movements: readonly LedgerMovement[],
  { startIdx, today = new Date() }: BudgetContext,
): BudgetResult {
  const details = budget.details ?? {};
  const kind = budgetKind(details);
  const fiscalYear = details.fiscalYear || currentFiscalYear(startIdx, today);
  const keys = budgetMonthKeys(fiscalYear, startIdx);
  const labels = budgetMonthLabels(fiscalYear, startIdx);
  const amounts = budgetMonthInputs(details, budget.primaryMetricValue ?? "").map((t) => Math.max(0, parseStrictNaira(t) ?? 0));
  const codes = budgetAccountCodes(details);
  const codeSet = new Set(codes);

  const byMonth = new Map<string, number>();
  for (const m of movements) {
    if (!codeSet.has(m.code)) continue;
    const key = m.date.slice(0, 7);
    byMonth.set(key, (byMonth.get(key) ?? 0) + netFor(kind, m));
  }

  const months = keys.map((key, i) => {
    const b = round2(amounts[i] ?? 0);
    const a = round2(byMonth.get(key) ?? 0);
    return { key, label: labels[i] ?? key, budget: b, actual: a, variance: round2(kind === "revenue" ? a - b : b - a) };
  });

  const nowKey = monthKeyOf(today);
  const monthsElapsed = keys.filter((k) => k <= nowKey).length;
  const toDate = months.slice(0, monthsElapsed);
  const ytdBudget = round2(toDate.reduce((s, m) => s + m.budget, 0));
  const ytdActual = round2(toDate.reduce((s, m) => s + m.actual, 0));
  const ytdVariance = round2(kind === "revenue" ? ytdActual - ytdBudget : ytdBudget - ytdActual);
  const ytdUsedPct = ytdBudget > 0 ? round2((ytdActual / ytdBudget) * 100) : null;
  const alertPct = Number(details.alertThresholdPct) > 0 ? Number(details.alertThresholdPct) : 90;

  let status: BudgetStatus;
  if (codes.length === 0) status = "No accounts linked";
  else if (monthsElapsed === 0) status = "Not started";
  else if (kind === "revenue") status = ytdActual >= ytdBudget ? "On target" : "Below target";
  else if (ytdActual > ytdBudget) status = "Over budget";
  else if (ytdUsedPct !== null && ytdUsedPct >= alertPct) status = "Alert";
  else status = "On track";

  return {
    kind,
    fiscalYear,
    accountCodes: codes,
    months,
    annualBudget: round2(months.reduce((s, m) => s + m.budget, 0)),
    monthsElapsed,
    ytdBudget,
    ytdActual,
    ytdVariance,
    ytdUsedPct,
    alertPct,
    status,
  };
}

/** "Favourable ₦50,000.00" / "Adverse ₦12,500.00" / "₦0.00". */
export function varianceLabel(variance: number): string {
  if (variance === 0) return formatNaira(0);
  return `${variance > 0 ? "Favourable" : "Adverse"} ${formatNaira(Math.abs(variance))}`;
}

export interface BudgetPostingIssue {
  readonly budgetCode: string;
  readonly block: boolean;
  readonly message: string;
}

/**
 * Check a transaction about to be saved against active spending budgets (expense and capital):
 * the month's actual (without this transaction's saved version) plus what it would post.
 * Over the month's budget → warn, or block when the budget says so and `allowBlock` (new postings);
 * at or above the alert % → warn. Income targets are never blocked.
 */
export function checkPostingAgainstBudgets(
  draft: readonly LedgerMovement[],
  others: readonly LedgerMovement[],
  budgets: readonly AdminRecord[],
  ctx: BudgetContext & { readonly allowBlock: boolean },
): BudgetPostingIssue[] {
  const issues: BudgetPostingIssue[] = [];
  for (const b of budgets) {
    if (b.module !== "budgets" || !b.isActive) continue;
    const details = b.details ?? {};
    const kind = budgetKind(details);
    if (kind === "revenue") continue;
    const codes = new Set(budgetAccountCodes(details));
    if (codes.size === 0) continue;
    const result = budgetVsActual(b, others, ctx);
    const byMonth = new Map<string, number>();
    for (const m of draft) {
      if (codes.has(m.code)) byMonth.set(m.date.slice(0, 7), (byMonth.get(m.date.slice(0, 7)) ?? 0) + netFor(kind, m));
    }
    for (const [key, add] of byMonth) {
      if (add <= 0) continue;
      const month = result.months.find((m) => m.key === key);
      if (!month) continue; // outside this budget's fiscal year
      const after = round2(month.actual + add);
      const name = `${b.code} ${b.name}`;
      if (after > month.budget) {
        const block = ctx.allowBlock && details.overBudgetAction === OVER_BUDGET_BLOCK;
        issues.push({
          budgetCode: b.code,
          block,
          message: `${name}: this adds ${formatNaira(add)} for ${month.label}, taking it to ${formatNaira(after)} of a ${formatNaira(month.budget)} budget (over by ${formatNaira(round2(after - month.budget))}).${block ? " This budget blocks over-budget postings: reduce the amount, or raise the budget in Admin." : ""}`,
        });
      } else {
        const alertPct = Number(details.alertThresholdPct) > 0 ? Number(details.alertThresholdPct) : 90;
        if (month.budget > 0 && (after / month.budget) * 100 >= alertPct) {
          issues.push({
            budgetCode: b.code,
            block: false,
            message: `${name}: this takes ${month.label} to ${Math.round((after / month.budget) * 100)}% of its ${formatNaira(month.budget)} budget (alert at ${alertPct}%).`,
          });
        }
      }
    }
  }
  return issues;
}

/** At least one linked account, each one active and of the budget's type. */
export function validateBudgetAccounts(details: Readonly<Record<string, string>>, records: readonly AdminRecord[]): string[] {
  const kind = budgetKind(details);
  const codes = budgetAccountCodes(details);
  if (codes.length === 0) {
    return ["Pick at least one Budgeted Account: actuals are measured on the accounts you link."];
  }
  const allowed = new Set(budgetAccountChoices(kind, records).map((a) => a.code));
  const wrong = codes.filter((c) => !allowed.has(c));
  return wrong.length > 0
    ? [`${wrong.join(", ")} can't be used on a "${BUDGET_KIND_OPTIONS[kind]}" budget (not an active account of that type). Untick ${wrong.length === 1 ? "it" : "them"}.`]
    : [];
}

/** Older budgets saved an Account Filter Type that is now a Budget Type. */
export function normalizeBudgetKindLabel(details: Readonly<Record<string, string>>): string {
  return BUDGET_KIND_OPTIONS[budgetKind(details)];
}
