/**
 * Chart-of-accounts rules for the GL Account editor: which side an account normally carries,
 * where it is presented in the IFRS statements, what code a new account gets, and what a
 * valid account looks like to the ledger.
 */
import type { AdminRecord, BalanceSide, IfrsElement } from "@/components/admin/admin-maintain-data";

export const DEBIT_NORMAL = "Debit Normal (Assets / Expenses)";
export const CREDIT_NORMAL = "Credit Normal (Liabilities / Equity / Revenue)";

export const POSTABLE_POLICY = "Postable Individual Account";
export const CONTROL_ONLY_POLICY = "Subledger Control Only (AR / AP / Stock)";
/** Receivables, payables and stock take no journals by default; this lets one take them. */
export const ALLOW_JOURNALS_POLICY = "Allow Journals (even if AR / AP / Stock)";

/** Assets and expenses increase with a debit; liabilities, equity and revenue with a credit. */
export function normalSideForElement(element: IfrsElement | string | undefined): BalanceSide {
  return element?.startsWith("Assets") || element?.startsWith("Expenses") ? "DR" : "CR";
}

export function normalBalanceLabel(side: BalanceSide): string {
  return side === "DR" ? DEBIT_NORMAL : CREDIT_NORMAL;
}

export function normalSideFromLabel(label: string | undefined): BalanceSide | null {
  if (label === DEBIT_NORMAL) return "DR";
  if (label === CREDIT_NORMAL) return "CR";
  return null;
}

/** IAS 1 line for each element; cost of sales is shown apart from other expenses (IAS 1.103). */
export function presentationForElement(element: IfrsElement | string, groupName = ""): string {
  switch (element) {
    case "Assets — Current":
      return "Statement of Financial Position — Current Asset (IAS 1.66)";
    case "Assets — Non-Current":
      return "Statement of Financial Position — Non-Current Asset (IAS 1.54a)";
    case "Liabilities — Current":
      return "Statement of Financial Position — Current Liability (IAS 1.69)";
    case "Liabilities — Non-Current":
      return "Statement of Financial Position — Non-Current Liability (IAS 1.69)";
    case "Equity":
      return "Statement of Financial Position — Equity (IAS 1.54r)";
    case "Revenue":
      return "Statement of Profit or Loss — Revenue (IFRS 15)";
    default:
      return /cost of (sales|goods)/i.test(groupName)
        ? "Statement of Profit or Loss — Cost of Sales (IAS 1.103)"
        : "Statement of Profit or Loss — Operating Expense (IAS 1.99)";
  }
}

const isAccount = (r: AdminRecord) => r.module === "accounts";
const isGroup = (r: AdminRecord) => isAccount(r) && r.accountLevel === "GROUP";

/** A group's numbering block: 1500 → "15" (1501–1599), 6000 → "6" (6001–6999). */
function groupPrefix(groupCode: string): string {
  return groupCode.replace(/0+$/, "") || groupCode;
}

/** The lowest and highest code in a group's block, e.g. 1500 → 1501–1599. */
export function groupCodeRange(groupCode: string): { readonly low: string; readonly high: string } {
  const prefix = groupPrefix(groupCode);
  return { low: String(Number(groupCode) + 1), high: prefix.padEnd(groupCode.length, "9") };
}

/**
 * The group a code's number places it in: the most specific group whose block contains it
 * (with groups 1000 and 1500, code 1520 belongs to 1500 and 1020 to 1000).
 */
export function groupForCode(code: string, records: readonly AdminRecord[]): AdminRecord | undefined {
  let best: AdminRecord | undefined;
  for (const g of records) {
    if (!isGroup(g) || g.code.length !== code.length || g.code === code) continue;
    const prefix = groupPrefix(g.code);
    if (!code.startsWith(prefix)) continue;
    if (!best || prefix.length > groupPrefix(best.code).length) best = g;
  }
  return best;
}

/**
 * Next free code under a group: group 1500 → 1510, 1520 … 1590, then 1501, 1502 … 1599.
 * Never a code that is already used (by an account or a group), never one in the next group's range.
 */
export function suggestAccountCode(records: readonly AdminRecord[], parentGroupCode: string): string {
  const base = Number.parseInt(parentGroupCode, 10);
  if (!Number.isFinite(base)) return "";
  const used = new Set(records.filter(isAccount).map((r) => r.code.trim()));
  const fits = (code: string) => !used.has(code) && groupForCode(code, records)?.code === parentGroupCode;
  const { high } = groupCodeRange(parentGroupCode);
  const last = Number(high);
  for (let n = base + 10; n <= last; n += 10) if (fits(String(n))) return String(n);
  for (let n = base + 1; n <= last; n += 1) if (fits(String(n))) return String(n);
  return "";
}

const ELEMENT_FIRST_DIGIT: Record<IfrsElement, number> = {
  "Assets — Current": 1,
  "Assets — Non-Current": 1,
  "Liabilities — Current": 2,
  "Liabilities — Non-Current": 2,
  Equity: 3,
  Revenue: 4,
  Expenses: 6,
};

/** Next free hundred for a new group header in its element's block (assets 1xxx, liabilities 2xxx …). */
export function suggestGroupCode(records: readonly AdminRecord[], element: IfrsElement): string {
  const used = new Set(records.filter(isAccount).map((r) => r.code.trim()));
  const first = ELEMENT_FIRST_DIGIT[element];
  const blocks = element === "Expenses" ? [5, 6, 7, 8] : [first];
  for (const digit of blocks) {
    for (let hundred = 0; hundred < 10; hundred += 1) {
      const code = String(digit * 1000 + hundred * 100);
      const takenRange = [...used].some((c) => c.length === 4 && c.startsWith(code.slice(0, 2)));
      if (!used.has(code) && !takenRange) return code;
    }
  }
  return "";
}

export interface AccountFormCheck {
  readonly code: string;
  readonly accountLevel: "GROUP" | "INDIVIDUAL";
  readonly parentGroupCode: string;
  readonly openingAmount: number | null;
  /**
   * Check that the code sits in the parent group's number block. True for new accounts and when
   * an edit changes the code or parent; accounts seeded from a sector template keep their numbers.
   */
  readonly checkCodeRange?: boolean;
}

export function validateAccountForm(form: AccountFormCheck, records: readonly AdminRecord[]): string[] {
  const errors: string[] = [];
  const code = form.code.trim();
  if (code && !/^\d{3,6}$/.test(code)) {
    errors.push("GL code must be 3 to 6 digits, e.g. 1520: the ledger only posts to numeric codes.");
  }
  if (form.accountLevel === "GROUP" && form.openingAmount !== null && form.openingAmount !== 0) {
    errors.push("A group account is a heading and can't hold a balance: put the opening balance on an individual account under it.");
  }
  const parent = records.find((r) => isGroup(r) && r.code === form.parentGroupCode);
  if (form.accountLevel === "INDIVIDUAL" && !parent) {
    errors.push("Pick the parent group this account rolls up into.");
  }
  if (form.accountLevel === "INDIVIDUAL" && parent && form.checkCodeRange !== false && /^\d{3,6}$/.test(code)) {
    const owner = groupForCode(code, records);
    if (owner?.code !== parent.code) {
      const { low, high } = groupCodeRange(parent.code);
      const sameLength = code.length === parent.code.length;
      errors.push(
        `GL code ${code} is outside ${parent.code} ${parent.name}: use a code from ${low} to ${high}` +
          (sameLength && owner ? ` (${code} is in the ${owner.code} ${owner.name} block).` : "."),
      );
    }
  }
  return errors;
}
