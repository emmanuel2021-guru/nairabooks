/**
 * Budget vs Actual: each budget's allocation against what was posted to its linked accounts.
 * Spending and capital budgets: variance = budget − actual (favourable when under).
 * Income targets: variance = actual − target (favourable when above).
 */
import type { FrcnFinancialStatementPackage } from "@/types/ledger";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { loadAdminRecords, peekCompanyFiscalStartMonth } from "@/components/admin/admin-store";
import {
  budgetVsActual,
  varianceLabel,
  type BudgetKind,
  type BudgetResult,
} from "@/components/admin/budget-actuals";
import { fiscalStartIndex } from "@/components/admin/budget-rules";
import {
  naira,
  postedLedgerMovements,
  type BuiltReport,
  type BuiltRow,
  type LedgerMovement,
} from "@/components/reports/ledger-report-rows";

type Options = Record<string, boolean | string> | undefined;
type Period = "ytd" | "month" | "year";

const KIND_SHORT: Readonly<Record<BudgetKind, string>> = {
  expense: "Spending",
  revenue: "Income target",
  capex: "Capital",
};

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

interface PeriodFigures {
  readonly budget: number;
  readonly actual: number;
  readonly label: string;
  /** Month keys ("YYYY-MM") the figures cover. */
  readonly keys: readonly string[];
}

function figuresFor(result: BudgetResult, period: Period): PeriodFigures {
  const months =
    period === "year"
      ? result.months
      : period === "month"
        ? result.months.slice(Math.max(0, result.monthsElapsed - 1), result.monthsElapsed)
        : result.months.slice(0, result.monthsElapsed);
  return {
    budget: round2(months.reduce((s, m) => s + m.budget, 0)),
    actual: round2(months.reduce((s, m) => s + m.actual, 0)),
    label:
      months.length === 0
        ? "Not started"
        : months.length === 1
          ? months[0]!.label
          : `${months[0]!.label} – ${months[months.length - 1]!.label}`,
    keys: months.map((m) => m.key),
  };
}

function accountActual(kind: BudgetKind, code: string, keys: ReadonlySet<string>, movements: readonly LedgerMovement[]): number {
  let total = 0;
  for (const m of movements) {
    if (m.code !== code || !keys.has(m.date.slice(0, 7))) continue;
    total += kind === "revenue" ? m.credit - m.debit : m.debit - m.credit;
  }
  return round2(total);
}

export function budgetVsActualRows(_pkg?: FrcnFinancialStatementPackage, opts?: Options): BuiltReport {
  const period: Period = opts?.period === "month" || opts?.period === "year" ? opts.period : "ytd";
  const showAccounts = opts?.showAccounts !== false;
  const includeInactive = opts?.includeInactive === true;

  const records = loadAdminRecords();
  const names = new Map(records.filter((r) => r.module === "accounts").map((a) => [a.code, a.name]));
  const budgets = records.filter((r) => r.module === "budgets" && (includeInactive || r.isActive));
  const movements = postedLedgerMovements();
  const startIdx = fiscalStartIndex(peekCompanyFiscalStartMonth());

  const rows: BuiltRow[] = [];
  let spendBudget = 0;
  let spendActual = 0;
  let over = 0;
  let alerts = 0;
  let unlinked = 0;

  const byCode = [...budgets].sort((a, b) => a.code.localeCompare(b.code));
  for (const b of byCode as AdminRecord[]) {
    const result = budgetVsActual(b, movements, { startIdx });
    const f = figuresFor(result, period);
    const variance = round2(result.kind === "revenue" ? f.actual - f.budget : f.budget - f.actual);
    if (result.status === "Over budget") over += 1;
    if (result.status === "Alert") alerts += 1;
    const measured = result.status !== "No accounts linked";
    if (!measured) unlinked += 1;
    if (measured && result.kind !== "revenue") {
      spendBudget += f.budget;
      spendActual += f.actual;
    }
    rows.push({
      id: b.id,
      values: {
        budget: `${b.code} · ${b.name}${b.isActive ? "" : " (inactive)"}`,
        type: KIND_SHORT[result.kind],
        period: `${result.fiscalYear.replace(/\s*\(.*\)$/, "")} · ${f.label}`,
        budgetNgn: f.budget,
        // Without linked accounts there is no actual to compare: shown, but not measured or totalled.
        actualNgn: measured ? f.actual : "—",
        variance: measured ? varianceLabel(variance) : "Not measured",
        usedPct: measured && f.budget > 0 ? `${((f.actual / f.budget) * 100).toFixed(1)}%` : "—",
        status: result.status,
      },
    });
    if (showAccounts) {
      const keys = new Set(f.keys);
      for (const code of result.accountCodes) {
        rows.push({
          id: `${b.id}-${code}`,
          values: {
            budget: `   ${code} ${names.get(code) ?? "(not in chart)"}`,
            type: "",
            period: "",
            budgetNgn: "",
            actualNgn: accountActual(result.kind, code, keys, movements),
            variance: "",
            usedPct: "",
            status: "",
          },
        });
      }
    }
  }

  const spendVariance = round2(spendBudget - spendActual);
  rows.push({
    id: "budget-total",
    isTotal: true,
    values: {
      budget: "Total spending & capital budgets (with linked accounts)",
      type: "",
      period: period === "year" ? "Full year" : period === "month" ? "Current month" : "Year to date",
      budgetNgn: round2(spendBudget),
      actualNgn: round2(spendActual),
      variance: varianceLabel(spendVariance),
      usedPct: spendBudget > 0 ? `${((spendActual / spendBudget) * 100).toFixed(1)}%` : "—",
      status: `${over} over · ${alerts} alert`,
    },
  });

  return {
    rows,
    summaryKpis: [
      { label: "Spending vs Budget", value: `${naira(round2(spendActual))} of ${naira(round2(spendBudget))}` },
      { label: "Budgets Over / on Alert", value: `${over} over · ${alerts} on alert` },
      { label: "Budgets Without Accounts", value: unlinked === 0 ? "None" : `${unlinked} (not measured)` },
    ],
  };
}
