/**
 * Detail fields that pick an account from the company's chart, and which accounts each may use.
 * No field carries a hard-coded account: charts differ between companies, so a fixed code
 * ("6110 — Diesel") can point at the wrong account (6110 is Salaries in the demo chart).
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { isVendorExpenseAccount } from "@/components/admin/party-rules";

type AccountFilter = (account: AdminRecord) => boolean;

const element = (a: AdminRecord) => `${a.ifrsElement ?? ""} ${a.category}`;

export const isRevenueAccount: AccountFilter = (a) => /revenue|income/i.test(element(a)) || a.code.startsWith("4");
export const isExpenseAccount: AccountFilter = (a) => /expense/i.test(element(a));
export const isLiabilityAccount: AccountFilter = (a) => /liabilit/i.test(element(a));
export const isInventoryAccount: AccountFilter = (a) =>
  /assets/i.test(element(a)) && !/non-current/i.test(element(a)) && /inventor|stock|merchandise|goods/i.test(a.name);
/** Property, plant and equipment (IAS 16): non-current assets, less contra and intangible accounts. */
export const isPpeAccount: AccountFilter = (a) =>
  /non-current/i.test(element(a)) &&
  /assets/i.test(element(a)) &&
  !/accumulated|depreciation|amorti|intangible|software|licen|goodwill|patent|trademark/i.test(a.name);

interface PickerRule {
  readonly filter?: AccountFilter;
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
  glCogsAcct: { filter: isExpenseAccount, emptyLabel: AUTOMATIC },
  expenseAcct: { filter: isExpenseAccount },
  liabilityAcct: { filter: isLiabilityAccount },
  liabilityAccount: { filter: isLiabilityAccount },
  assetClassGl: { filter: isPpeAccount },
  debitAccount: {},
  creditAccount: {},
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
): readonly AdminRecord[] {
  const rule = accountPickerRule(moduleId, key);
  const postable = accounts.filter((a) => a.module === "accounts" && a.accountLevel !== "GROUP");
  return rule?.filter ? postable.filter(rule.filter) : postable;
}
