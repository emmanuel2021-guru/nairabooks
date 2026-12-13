/**
 * Tax rules (Admin → Sales Taxes): one source of truth for the authority, rate and tax control
 * account, plus the checks a rule must pass before it is saved.
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";

export const TAX_OUTPUT_VAT = "Output VAT (charged on sales)";
export const TAX_INPUT_VAT = "Input VAT (recoverable on purchases)";
export const TAX_WHT = "Withholding Tax (deducted from vendors)";
export const TAX_CONSUMPTION = "State Consumption / Hospitality Tax";
export const TAX_TYPES = [TAX_OUTPUT_VAT, TAX_INPUT_VAT, TAX_WHT, TAX_CONSUMPTION] as const;

export const TAX_AUTHORITY_FEDERAL = "FIRS / NRS Federal";
export const TAX_AUTHORITY_LIRS = "LIRS (Lagos State)";
export const TAX_AUTHORITIES = [TAX_AUTHORITY_FEDERAL, TAX_AUTHORITY_LIRS, "FCT-IRS", "Other State IRS"] as const;

export const TAX_FILING_SCHEDULES = [
  "Monthly by 21st via TaxPro Max",
  "Monthly to the state IRS (per state law)",
  "Quarterly",
  "Annually",
] as const;

/** Short authority label shown in the Sales Taxes list. */
export function taxAuthorityLabel(details: Readonly<Record<string, string>>): string {
  const authority = details.taxAuthority?.trim() ?? "";
  if (authority === TAX_AUTHORITY_FEDERAL) return details.taxType === TAX_WHT ? "NRS WHT" : "NRS Federal";
  if (authority === TAX_AUTHORITY_LIRS) return "LIRS State";
  return authority || "Not set";
}

/** The rate as a number, or null when it isn't one. */
export function taxRateValue(details: Readonly<Record<string, string>>): number | null {
  const raw = details.taxRatePct?.trim() ?? "";
  if (!/^-?\d+(\.\d+)?$/.test(raw)) return null;
  return Number(raw);
}

function pct(n: number): string {
  return `${Number(n.toFixed(4))}%`;
}

/** "7.5%"; WHT also shows the doubled rate that applies to a vendor with no TIN. */
export function taxRateLabel(details: Readonly<Record<string, string>>): string {
  const rate = taxRateValue(details);
  if (rate === null) return "Not set";
  return details.taxType === TAX_WHT ? `${pct(rate)} (${pct(rate * 2)} No-TIN)` : pct(rate);
}

/** The usual rate for a tax type and authority, or null when there's no single usual rate. */
export function suggestedTaxRate(details: Readonly<Record<string, string>>): string | null {
  if (details.taxType === TAX_OUTPUT_VAT || details.taxType === TAX_INPUT_VAT) return "7.5";
  if (details.taxType === TAX_CONSUMPTION) return "5";
  return null;
}

const element = (a: AdminRecord) => `${a.ifrsElement ?? ""} ${a.category}`;
const isCurrent = (a: AdminRecord, kind: "assets" | "liabilit") =>
  new RegExp(kind, "i").test(element(a)) && !/non-current/i.test(element(a));

/**
 * The control account a tax type posts to: tax collected or withheld is a current liability
 * until it is remitted; input VAT that can be recovered is a current asset. Trade payables,
 * loans and other non-tax accounts don't qualify.
 */
export function isTaxControlAccount(a: AdminRecord, taxType: string | undefined): boolean {
  const name = a.name;
  if (taxType === TAX_INPUT_VAT) return isCurrent(a, "assets") && /\bvat\b|value added|input tax/i.test(name);
  if (!isCurrent(a, "liabilit")) return false;
  if (taxType === TAX_OUTPUT_VAT) return /\bvat\b|value added/i.test(name);
  if (taxType === TAX_WHT) return /\bwht\b|withholding/i.test(name);
  if (taxType === TAX_CONSUMPTION) {
    return /consumption|hospitality|levy|\blirs\b|state.*tax|tax.*state/i.test(name) && !/\bvat\b|withholding|\bwht\b/i.test(name);
  }
  return /\bvat\b|value added|\bwht\b|withholding|\btax\b|levy|duty|consumption/i.test(name);
}

/** Older rules kept only the list line ("LIRS State", "5.0%", "2210 Output VAT …"): read the fields from it. */
export function legacyTaxDetails(existing: AdminRecord, accounts: readonly AdminRecord[]): Record<string, string> {
  const out: Record<string, string> = {};
  const d = existing.details ?? {};
  const text = `${existing.category} ${existing.name} ${existing.code}`;
  if (!d.taxType) {
    out.taxType = /wht|withholding/i.test(text)
      ? TAX_WHT
      : /lirs|consumption|hospitality|hotel|restaurant/i.test(text)
        ? TAX_CONSUMPTION
        : TAX_OUTPUT_VAT;
  }
  if (!d.taxAuthority) {
    out.taxAuthority = /lirs|lagos/i.test(existing.category) ? TAX_AUTHORITY_LIRS : /fct/i.test(existing.category) ? "FCT-IRS" : TAX_AUTHORITY_FEDERAL;
  }
  if (!d.taxRatePct) {
    const rate = existing.primaryMetricValue.match(/(\d+(?:\.\d+)?)\s*%/)?.[1];
    if (rate) out.taxRatePct = String(Number(rate));
  }
  if (!d.liabilityAccount) {
    const code = existing.contactOrNote.match(/^\s*(\d{3,6})\b/)?.[1];
    const acc = code ? accounts.find((a) => a.module === "accounts" && a.code === code && a.accountLevel !== "GROUP") : undefined;
    if (acc) out.liabilityAccount = `${acc.code} ${acc.name}`;
  }
  return out;
}

/** Every reason a tax rule can't be saved, in plain words. */
export function validateTaxRule(
  details: Readonly<Record<string, string>>,
  records: readonly AdminRecord[],
): string[] {
  const errors: string[] = [];
  if (!TAX_TYPES.includes(details.taxType as (typeof TAX_TYPES)[number])) errors.push("Pick a tax type.");
  if (!details.taxAuthority?.trim()) errors.push("Pick a tax authority.");

  const rate = taxRateValue(details);
  if (!details.taxRatePct?.trim()) errors.push("Enter the statutory rate.");
  else if (rate === null) errors.push("The statutory rate must be a number, e.g. 7.5.");
  else if (rate < 0 || rate > 100) errors.push("The statutory rate must be between 0% and 100%.");

  if (!details.effectiveDate?.trim()) errors.push("Enter the date the rate takes effect.");
  if (details.endDate?.trim() && details.effectiveDate?.trim() && details.endDate < details.effectiveDate) {
    errors.push("The end date can't be before the effective date.");
  }

  const accounts = records.filter((r) => r.module === "accounts" && r.accountLevel !== "GROUP");
  const value = details.liabilityAccount?.trim() ?? "";
  const kind = details.taxType === TAX_INPUT_VAT ? "a current-asset Input VAT account" : "a current-liability tax account";
  if (!value) {
    const any = accounts.some((a) => isTaxControlAccount(a, details.taxType));
    errors.push(
      any
        ? "Pick the tax control GL account this tax posts to."
        : `Your chart has no ${kind} for this tax type: add one in Chart of Accounts first.`,
    );
  } else {
    const acc = accounts.find((a) => `${a.code} ${a.name}` === value);
    if (!acc) errors.push(`"${value}" isn't an account in your chart.`);
    else if (!isTaxControlAccount(acc, details.taxType)) errors.push(`${acc.code} ${acc.name} isn't ${kind}.`);
  }
  return errors;
}
