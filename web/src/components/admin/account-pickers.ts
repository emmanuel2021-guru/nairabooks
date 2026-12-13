/**
 * Detail fields that pick an account from the company's chart, and which accounts each may use.
 * No field carries a hard-coded account: charts differ between companies, so a fixed code
 * ("6110 — Diesel") can point at the wrong account (6110 is Salaries in the demo chart).
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { isVendorExpenseAccount } from "@/components/admin/party-rules";
import { isTaxControlAccount } from "@/components/admin/tax-rules";

type AccountFilter = (account: AdminRecord) => boolean;

const element = (a: AdminRecord) => `${a.ifrsElement ?? ""} ${a.category}`;

export const isRevenueAccount: AccountFilter = (a) => /revenue|income/i.test(element(a)) || a.code.startsWith("4");
export const isExpenseAccount: AccountFilter = (a) => /expense/i.test(element(a));
/**
 * Cost of sales (IAS 2.34): the expense lines that make up gross profit, not operating
 * expenses such as salaries, power or depreciation.
 */
export const isCostOfSalesAccount: AccountFilter = (a) =>
  isExpenseAccount(a) &&
  (/cost of (sales|goods|revenue)|cogs|direct (cost|material|labou?r)|purchases|carriage in|freight in|inventory (write|variance|loss)|stock (write|variance|loss)/i.test(
    a.name,
  ) ||
    /^5\d/.test(a.code));
export const isLiabilityAccount: AccountFilter = (a) => /liabilit/i.test(element(a));
export const isInventoryAccount: AccountFilter = (a) =>
  /assets/i.test(element(a)) && !/non-current/i.test(element(a)) && /inventor|stock|merchandise|goods/i.test(a.name);
/** Property, plant and equipment (IAS 16): non-current assets, less contra and intangible accounts. */
export const isPpeAccount: AccountFilter = (a) =>
  /non-current/i.test(element(a)) &&
  /assets/i.test(element(a)) &&
  !/accumulated|depreciation|amorti|intangible|software|licen|goodwill|patent|trademark/i.test(a.name);

/** Contra-asset accounts that hold accumulated depreciation on PPE (IAS 16.73(d)). */
export const isAccumulatedDepreciationAccount: AccountFilter = (a) =>
  /assets/i.test(element(a)) && /accumulated\s+(depreciation|amorti)/i.test(a.name);
/** Expense accounts the yearly depreciation charge is posted to (IAS 16.48). */
export const isDepreciationExpenseAccount: AccountFilter = (a) =>
  isExpenseAccount(a) && /depreciation|amorti/i.test(a.name);

/** IAS 19 employee benefit expense: salaries, pension, levies and staff welfare. */
export const isEmployeeBenefitExpense: AccountFilter = (a) =>
  isExpenseAccount(a) &&
  /salar|payroll|wage|staff|employee|pension|benefit|welfare|nsitf|itf|training levy|gratuity/i.test(a.name);
/** Current liabilities for amounts withheld from or owed on payroll until remitted. */
export const isPayrollLiability: AccountFilter = (a) =>
  isLiabilityAccount(a) &&
  !/non-current/i.test(element(a)) &&
  /paye|pension|pencom|nhf|housing fund|nsitf|itf|payroll|salar|wage|staff|employee|statutory|deduction|levy/i.test(a.name);

interface PickerRule {
  readonly filter?: AccountFilter;
  /** When which accounts qualify depends on other fields of the record (e.g. a tax rule's type). */
  readonly filterFor?: (details: Readonly<Record<string, string>>) => AccountFilter;
  /** Label of the empty choice when leaving it blank has a meaning (default: "pick one"). */
  readonly emptyLabel?: string;
}

const AUTOMATIC = "Automatic (company default account)";

/** Keyed by detail-field key; `vendors:` prefixed keys apply to that module only. */
const RULES: Readonly<Record<string, PickerRule>> = {
  salesGlAccount: { filter: isRevenueAccount, emptyLabel: "Invoice default income account" },
  "vendors:expenseAccount": { filter: isVendorExpenseAccount },
  expenseGlAccount: { filter: isVendorExpenseAccount },
  glSalesAcct: { filter: isRevenueAccount, emptyLabel: AUTOMATIC },
  glInventoryAcct: { filter: isInventoryAccount, emptyLabel: AUTOMATIC },
  glCogsAcct: { filter: isCostOfSalesAccount, emptyLabel: AUTOMATIC },
  "payroll:expenseAcct": {
    filter: isEmployeeBenefitExpense,
    emptyLabel: "Automatic (salaries expense account)",
  },
  "payroll:liabilityAcct": {
    filter: isPayrollLiability,
    emptyLabel: "Automatic (this body's payable account, created on the first payslip)",
  },
  expenseAcct: { filter: isExpenseAccount },
  liabilityAcct: { filter: isLiabilityAccount },
  "taxes:liabilityAccount": { filterFor: (d) => (a) => isTaxControlAccount(a, d.taxType) },
  liabilityAccount: { filter: isLiabilityAccount },
  assetClassGl: { filter: isPpeAccount },
  accumDepreciationAccount: { filter: isAccumulatedDepreciationAccount },
  depreciationExpenseAccount: { filter: isDepreciationExpenseAccount },
};

/** The picker rule for a field, or undefined when the field isn't a chart-of-accounts picker. */
export function accountPickerRule(moduleId: string, key: string): PickerRule | undefined {
  return RULES[`${moduleId}:${key}`] ?? (key === "expenseAccount" ? undefined : RULES[key]);
}

/** Postable accounts a field may use, from the live chart. */
export function accountChoices(
  moduleId: string,
  key: string,
  accounts: readonly AdminRecord[],
  details: Readonly<Record<string, string>> = {},
): readonly AdminRecord[] {
  const rule = accountPickerRule(moduleId, key);
  const postable = accounts.filter((a) => a.module === "accounts" && a.accountLevel !== "GROUP");
  const filter = rule?.filterFor ? rule.filterFor(details) : rule?.filter;
  return filter ? postable.filter(filter) : postable;
}
