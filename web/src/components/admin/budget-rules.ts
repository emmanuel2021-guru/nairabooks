import { formatNaira, parseStrictNaira } from "@/components/admin/party-rules";

/**
 * Budget cap rules. A budget is 12 monthly allocations over one fiscal year; the Monthly Cap is
 * the amount each month starts from. Saved budgets keep all 12 months, so changing the cap later
 * never quietly rewrites months already agreed.
 */

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const LONG_MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
] as const;

/** Month index (0 = Jan) from the company setting, e.g. "April" or "January (Jan – Dec)". */
export function fiscalStartIndex(fiscalStartMonth: string | undefined): number {
  const word = (fiscalStartMonth ?? "").trim().split(/[\s(]/)[0]?.toLowerCase() ?? "";
  const idx = LONG_MONTHS.findIndex((m) => m === word || m.slice(0, 3) === word);
  return idx >= 0 ? idx : 0;
}

/** "FY 2026 (Jan–Dec 2026)", or, for an April year-start, "FY 2026/27 (Apr 2026–Mar 2027)". */
export function fiscalYearLabel(startYear: number, startIdx: number): string {
  const endIdx = (startIdx + 11) % 12;
  const endYear = startIdx === 0 ? startYear : startYear + 1;
  const name = startIdx === 0 ? `FY ${startYear}` : `FY ${startYear}/${String(endYear).slice(-2)}`;
  const from = startIdx === 0 ? SHORT_MONTHS[0] : `${SHORT_MONTHS[startIdx]} ${startYear}`;
  return `${name} (${from}–${SHORT_MONTHS[endIdx]} ${endYear})`;
}

/** The year holding `today`, the one before and the one after, earliest first. */
export function fiscalYearOptions(startIdx: number, today: Date = new Date()): string[] {
  const currentStart = today.getMonth() >= startIdx ? today.getFullYear() : today.getFullYear() - 1;
  return [currentStart - 1, currentStart, currentStart + 1].map((y) => fiscalYearLabel(y, startIdx));
}

export function currentFiscalYear(startIdx: number, today: Date = new Date()): string {
  return fiscalYearOptions(startIdx, today)[1] as string;
}

/**
 * First month of the budget's year. Reads the current labels and the older ones
 * ("2026 (Jan–Dec)", "FY 2025/2026"), which carry a year but no start month of their own.
 */
function periodStart(fiscalYear: string | undefined, startIdx: number): { year: number; month: number } | null {
  const text = fiscalYear ?? "";
  // "(Apr 2026–Mar 2027)", or "(Jan–Dec 2026)" for a calendar year.
  const explicit = /\((\w{3})(?: (\d{4}))?–\w{3} (\d{4})\)/.exec(text);
  if (explicit) {
    const month = SHORT_MONTHS.findIndex((m) => m === explicit[1]);
    if (month >= 0) return { year: Number(explicit[2] ?? explicit[3]), month };
  }
  const legacyCalendar = /^(\d{4}) \(Jan/.exec(text);
  if (legacyCalendar) return { year: Number(legacyCalendar[1]), month: 0 };
  const legacySplit = /(\d{4})\/\d{2,4}/.exec(text);
  if (legacySplit) return { year: Number(legacySplit[1]), month: startIdx };
  return null;
}

/** Column labels for the 12-month grid, in fiscal order ("Apr 2026" … "Mar 2027"). */
export function budgetMonthLabels(fiscalYear: string | undefined, startIdx: number): string[] {
  const start = periodStart(fiscalYear, startIdx) ?? { year: new Date().getFullYear(), month: startIdx };
  return Array.from({ length: 12 }, (_, i) => {
    const m = start.month + i;
    return `${SHORT_MONTHS[m % 12]} ${start.year + Math.floor(m / 12)}`;
  });
}

/** "YYYY-MM" for each month of the budget's year, in fiscal order (matches ledger post dates). */
export function budgetMonthKeys(fiscalYear: string | undefined, startIdx: number): string[] {
  const start = periodStart(fiscalYear, startIdx) ?? { year: new Date().getFullYear(), month: startIdx };
  return Array.from({ length: 12 }, (_, i) => {
    const m = start.month + i;
    return `${start.year + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;
  });
}

/** The Monthly Cap as a number, or null when it isn't a valid amount (blank counts as 0). */
export function budgetCapAmount(capInput: string): number | null {
  return parseStrictNaira(capInput || "");
}

/**
 * Text shown in each month box: what was saved or typed, otherwise the Monthly Cap
 * (or blank when the cap isn't a valid amount yet). Index i is the i-th month of the fiscal year.
 */
export function budgetMonthInputs(details: Readonly<Record<string, string>>, capInput: string): string[] {
  const cap = budgetCapAmount(capInput);
  const fallback = cap !== null && cap > 0 ? String(cap) : "";
  return Array.from({ length: 12 }, (_, i) => details[`month_${i}`] ?? fallback);
}

/** Sum of the months; months that aren't valid amounts count as 0 (validation reports them). */
export function budgetAnnualTotal(monthInputs: readonly string[]): number {
  const kobo = monthInputs.reduce((acc, text) => {
    const n = parseStrictNaira(text);
    return acc + (n !== null && n > 0 ? Math.round(n * 100) : 0);
  }, 0);
  return kobo / 100;
}

export interface BudgetCheck {
  readonly capInput: string;
  readonly details: Readonly<Record<string, string>>;
  readonly monthLabels: readonly string[];
}

export function validateBudget({ capInput, details, monthLabels }: BudgetCheck): string[] {
  const errors: string[] = [];
  const cap = budgetCapAmount(capInput);
  if (!capInput.trim()) errors.push("Enter a Monthly Cap, e.g. ₦500,000.");
  else if (cap === null) errors.push("Monthly Cap must be an amount with at most 2 decimals, e.g. ₦500,000.00.");
  else if (cap <= 0) errors.push("Monthly Cap must be more than ₦0.");

  const months = budgetMonthInputs(details, capInput);
  months.forEach((text, i) => {
    const n = parseStrictNaira(text);
    const label = monthLabels[i] ?? `Month ${i + 1}`;
    if (n === null) errors.push(`${label}: enter an amount with at most 2 decimals.`);
    else if (n < 0) errors.push(`${label}: a budget allocation can't be negative.`);
  });
  if (cap !== null && cap > 0 && budgetAnnualTotal(months) <= 0) {
    errors.push("The 12 months add up to ₦0: enter at least one month's allocation.");
  }

  const pct = details.alertThresholdPct?.trim() ?? "";
  if (pct !== "") {
    const n = Number(pct);
    if (!/^\d+(\.\d+)?$/.test(pct) || n <= 0 || n > 100) {
      errors.push("Variance Alert Trigger must be a percentage from 1 to 100.");
    }
  }
  return errors;
}

/** Details as saved: every month written out (blank → "0") plus the annual total. */
export function budgetDetailsForSave(details: Readonly<Record<string, string>>, capInput: string): Record<string, string> {
  const months = budgetMonthInputs(details, capInput);
  const saved: Record<string, string> = { ...details };
  months.forEach((text, i) => {
    saved[`month_${i}`] = String(parseStrictNaira(text) ?? 0);
  });
  saved.annualTotal = String(budgetAnnualTotal(months));
  return saved;
}

/** List line under the budget: annual total, owner and alert, e.g. "Annual ₦6,000,000.00 · Ops Lead · Alert at 90%". */
export function budgetSummaryNote(details: Readonly<Record<string, string>>): string {
  return [
    details.annualTotal ? `Annual ${formatNaira(Number(details.annualTotal))}` : "",
    details.budgetOwner?.trim() ?? "",
    details.alertThresholdPct?.trim() ? `Alert at ${details.alertThresholdPct.trim()}%` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
