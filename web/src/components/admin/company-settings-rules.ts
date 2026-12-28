/**
 * Rules for the Company & Defaults tabs: what each Save writes, what a valid value is, how
 * complete the company's setup is, and when a record may be made inactive.
 */
import {
  parseNairaNumeric,
  type AdminRecord,
  type CompanySettingsBundle,
} from "@/components/admin/admin-maintain-data";
import { isValidTin } from "@/components/admin/party-rules";
import { lateFeeSettingsErrors } from "@/components/transactions/finance-charge-rules";

export type CompanySectionId = "company" | "email" | "defaults";
export type CompanyField = keyof CompanySettingsBundle;

/** The fields each tab's Save button writes. Saving one tab never saves another tab's edits. */
export const COMPANY_SECTION_FIELDS: Readonly<Record<CompanySectionId, readonly CompanyField[]>> = {
  company: [
    "legalName",
    "rcNumber",
    "tinNumber",
    "cityState",
    "signatoryOneName",
    "signatoryOneTitle",
    "signatoryTwoName",
    "signatoryTwoTitle",
    "bankName",
    "bankAccountName",
    "bankAccountNumber",
  ],
  email: ["senderName", "replyToEmail"],
  defaults: [
    "defaultTerms",
    "defaultVatRule",
    "lateFeeBasis",
    "lateFeeRatePct",
    "lateFeeGraceDays",
    "lateFeeMinimumNgn",
    "lateFeeFlatNgn",
  ],
};

/** Same choices as the Payment Terms list on a sales invoice, so the default can pre-select it. */
export const PAYMENT_TERMS_OPTIONS = [
  "Due on Receipt (COD)",
  "Net 7 Days",
  "Net 14 Days",
  "Net 15 Days",
  "Net 30 Days",
  "Net 60 Days",
  "Advance Retainer",
] as const;

/** VAT treatment for new sales documents. Only the 7.5% rule charges VAT (see vatAppliesTo). */
export const VAT_RULE_OPTIONS: ReadonlyArray<{ readonly value: string; readonly label: string }> = [
  {
    value: "7.5% NRS VAT Exclusive + Auto Pot Split",
    label: "Standard 7.5% VAT, added on top of prices",
  },
  { value: "Zero-Rated 0% (exports, basic food, medical)", label: "Zero-rated (0% VAT)" },
  { value: "VAT Exempt (no VAT charged)", label: "Exempt (no VAT charged)" },
];

/** The books are kept in Naira only; the functional currency is fixed (IAS 21). */
export const FUNCTIONAL_CURRENCY_LABEL = "NGN (₦) — Nigerian Naira";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RC_NUMBER = /^(RC|BN|IT|LP|LLP)\s?\d{1,8}$/i;

export type FieldErrors = Partial<Record<CompanyField, string>>;

const clean = (v: string | undefined) => (v ?? "").trim();

/** Problems that stop a tab from saving, keyed by field. Empty when the tab can be saved. */
export function validateCompanySection(
  section: CompanySectionId,
  s: CompanySettingsBundle,
): FieldErrors {
  const errors: FieldErrors = {};
  if (section === "company") {
    if (clean(s.legalName).length < 2) errors.legalName = "Enter the company's registered legal name.";
    const rc = clean(s.rcNumber);
    if (!rc) errors.rcNumber = "Enter the CAC registration number, e.g. RC 1482910.";
    else if (!RC_NUMBER.test(rc)) errors.rcNumber = "Use the CAC format, e.g. RC 1482910 or BN 3049921.";
    const tin = clean(s.tinNumber);
    if (tin && !isValidTin(tin)) errors.tinNumber = "Use 12345678-0001 or a 10–13 digit Tax ID.";
    if (clean(s.signatoryOneName) && !clean(s.signatoryOneTitle)) {
      errors.signatoryOneTitle = "Enter the first signatory's title.";
    }
    if (clean(s.signatoryTwoName) && !clean(s.signatoryTwoTitle)) {
      errors.signatoryTwoTitle = "Enter the second signatory's title.";
    }
    const nuban = clean(s.bankAccountNumber).replace(/\s/g, "");
    const anyBank = Boolean(clean(s.bankName) || clean(s.bankAccountName) || nuban);
    if (nuban && !/^\d{10}$/.test(nuban)) {
      errors.bankAccountNumber = "A NUBAN account number is exactly 10 digits.";
    } else if (anyBank && !nuban) {
      errors.bankAccountNumber = "Enter the 10-digit account number customers pay into.";
    }
    if (anyBank && !clean(s.bankName)) errors.bankName = "Enter the bank's name.";
    if (anyBank && !clean(s.bankAccountName)) errors.bankAccountName = "Enter the account name.";
  }
  if (section === "email") {
    if (!clean(s.senderName)) errors.senderName = "Enter the name customers see on emails.";
    const reply = clean(s.replyToEmail);
    if (reply && !EMAIL.test(reply)) errors.replyToEmail = `"${reply}" is not a valid email address.`;
  }
  if (section === "defaults") {
    if (!(PAYMENT_TERMS_OPTIONS as readonly string[]).includes(s.defaultTerms)) {
      errors.defaultTerms = "Choose payment terms from the list.";
    }
    if (!VAT_RULE_OPTIONS.some((o) => o.value === s.defaultVatRule)) {
      errors.defaultVatRule = "Choose a VAT treatment from the list.";
    }
    Object.assign(errors, lateFeeSettingsErrors(s));
  }
  return errors;
}

/** Trimmed copy of a section's values, ready to store. */
export function normalizeCompanySection(
  section: CompanySectionId,
  s: CompanySettingsBundle,
): Partial<CompanySettingsBundle> {
  const out: Record<string, string> = {};
  for (const field of COMPANY_SECTION_FIELDS[section]) {
    const value = clean(s[field] as string | undefined);
    out[field] = field === "bankAccountNumber" ? value.replace(/\s/g, "") : value;
  }
  if (section === "company" && out.rcNumber) {
    out.rcNumber = out.rcNumber.replace(/^([a-z]+)\s?/i, (_, p: string) => `${p.toUpperCase()} `);
  }
  return out as Partial<CompanySettingsBundle>;
}

export interface SetupItem {
  readonly label: string;
  readonly done: boolean;
}

/** What a company needs before its invoices, statements and tax filings are complete. */
export function companySetupChecklist(
  s: CompanySettingsBundle,
  records: readonly AdminRecord[],
): readonly SetupItem[] {
  return [
    { label: "Legal business name", done: clean(s.legalName).length >= 2 },
    { label: "CAC RC number", done: RC_NUMBER.test(clean(s.rcNumber)) },
    { label: "Federal TIN", done: isValidTin(clean(s.tinNumber)) },
    { label: "Business address", done: Boolean(clean(s.cityState)) },
    { label: "First signatory", done: Boolean(clean(s.signatoryOneName) && clean(s.signatoryOneTitle)) },
    {
      label: "Bank details for invoices",
      done: Boolean(clean(s.bankName) && clean(s.bankAccountName) && /^\d{10}$/.test(clean(s.bankAccountNumber))),
    },
    { label: "Reply-to email", done: EMAIL.test(clean(s.replyToEmail)) },
    { label: "Chart of accounts", done: records.some((r) => r.module === "accounts" && r.isActive) },
  ];
}

export function setupCompletePct(items: readonly SetupItem[]): number {
  if (items.length === 0) return 0;
  return Math.round((items.filter((i) => i.done).length / items.length) * 100);
}

/** Net debit balance per account code from posted movements. */
export function ledgerBalanceByCode(
  movements: ReadonlyArray<{ readonly code: string; readonly debit: number; readonly credit: number }>,
): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  for (const m of movements) map.set(m.code, (map.get(m.code) ?? 0) + m.debit - m.credit);
  return map;
}

const nonZero = (n: number) => Math.abs(n) >= 0.005;

/**
 * Why a record can't be made inactive, or null when it can. Accounts with a balance or with
 * active accounts under them, customers/vendors who still owe or are owed, and stock still on
 * hand must be cleared first, so nothing with money attached disappears from pickers.
 */
export function deactivationBlocker(
  record: AdminRecord,
  all: readonly AdminRecord[],
  ledger: ReadonlyMap<string, number>,
): string | null {
  if (!record.isActive) return null;
  if (record.module === "accounts") {
    if (record.accountLevel === "GROUP") {
      const activeChildren = all.filter(
        (r) => r.module === "accounts" && r.parentGroupCode === record.code && r.isActive,
      );
      if (activeChildren.length > 0) {
        return `Can't pause group ${record.code} ${record.name}: ${activeChildren.length} active account${
          activeChildren.length === 1 ? "" : "s"
        } sit under it (${activeChildren
          .slice(0, 3)
          .map((c) => c.code)
          .join(", ")}${activeChildren.length > 3 ? ", …" : ""}). Pause those first.`;
      }
      return null;
    }
    const shown = parseNairaNumeric(record.primaryMetricValue);
    const posted = ledger.get(record.code) ?? 0;
    if (nonZero(shown) || nonZero(posted)) {
      const amount = record.primaryMetricValue.trim() || `₦${posted.toLocaleString("en-NG")}`;
      return `Can't pause ${record.code} ${record.name}: it still has a balance of ${amount}. Transfer or clear it to ₦0 with a journal first.`;
    }
    return null;
  }
  if (record.module === "customers" || record.module === "vendors") {
    if (/balance/i.test(record.primaryMetricLabel) && nonZero(parseNairaNumeric(record.primaryMetricValue))) {
      const who = record.module === "customers" ? "customer" : "vendor";
      return `Can't pause ${record.name}: this ${who} has an open balance of ${record.primaryMetricValue}. Settle or write it off first.`;
    }
    return null;
  }
  if (record.module === "inventory") {
    if (/stock|hand/i.test(record.primaryMetricLabel) && parseNairaNumeric(record.primaryMetricValue) > 0) {
      return `Can't pause ${record.name}: ${record.primaryMetricValue} are still in stock. Sell, write off or adjust the stock to zero first.`;
    }
  }
  return null;
}
