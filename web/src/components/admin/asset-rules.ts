/**
 * Fixed asset rules (IAS 16 Property, Plant & Equipment): depreciation and the checks that
 * stop an asset being saved with figures the standard doesn't allow.
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { accountChoices } from "@/components/admin/account-pickers";
import { formatNaira, parseStrictNaira } from "@/components/admin/party-rules";

type Details = Readonly<Record<string, string>>;

export const STRAIGHT_LINE = "Straight-Line";
export const REDUCING_BALANCE = "Reducing Balance";
export const DEPRECIATION_METHODS = [STRAIGHT_LINE, REDUCING_BALANCE] as const;

/** Largest useful life accepted, in years: anything longer is almost certainly a typing slip. */
const MAX_USEFUL_LIFE_YEARS = 100;

/** "5" or "2.5" → number; blank or anything else → null. */
function parseYears(text: string | undefined): number | null {
  const t = (text ?? "").trim();
  return /^\d+(\.\d+)?$/.test(t) ? Number.parseFloat(t) : null;
}

/** Amount fields: blank counts as missing here (parseStrictNaira reads blank as 0). */
function parseAmount(text: string | undefined): number | null {
  const t = (text ?? "").trim();
  return t === "" ? null : parseStrictNaira(t);
}

const roundKobo = (n: number) => Math.round(n * 100) / 100;

export interface DepreciationSchedule {
  readonly method: string;
  /** Depreciable amount: cost less residual value (IAS 16.6). */
  readonly depreciableAmount: number;
  /** Yearly rate as a fraction of the opening carrying amount (reducing balance) or of cost (straight line). */
  readonly rate: number;
  /** Charge for the first full year of use. */
  readonly firstYear: number;
  /** Monthly charge in the first year, to the kobo. */
  readonly monthly: number;
  /** Month 12 takes the rounding difference so the twelve months add up to the year exactly. */
  readonly finalMonth: number;
}

/**
 * The first year's depreciation, or null while cost, residual value or useful life is missing
 * or not allowed (see validateAssetDetails).
 *
 * - Straight-Line: (cost − residual) ÷ useful life, the same every year.
 * - Reducing Balance: a fixed rate on the opening carrying amount, set so the carrying amount
 *   reaches the residual value at the end of the useful life: 1 − (residual ÷ cost)^(1 ÷ life).
 *   With no residual value that formula gives 100%, so the double-declining rate 2 ÷ life is used.
 */
export function depreciationSchedule(details: Details): DepreciationSchedule | null {
  const cost = parseAmount(details.acquisitionCost);
  const residual = parseAmount(details.residualValue) ?? 0;
  const life = parseYears(details.usefulLifeYears);
  if (cost === null || cost <= 0 || residual < 0 || residual >= cost) return null;
  if (life === null || life <= 0 || life > MAX_USEFUL_LIFE_YEARS) return null;

  const method = details.depreciationMethod === REDUCING_BALANCE ? REDUCING_BALANCE : STRAIGHT_LINE;
  const depreciableAmount = cost - residual;
  let rate: number;
  let firstYear: number;
  if (method === REDUCING_BALANCE) {
    rate = residual > 0 ? 1 - (residual / cost) ** (1 / life) : Math.min(1, 2 / life);
    // Never take the carrying amount below the residual value.
    firstYear = Math.min(cost * rate, depreciableAmount);
  } else {
    rate = Math.min(1, 1 / life);
    firstYear = depreciableAmount * rate;
  }
  firstYear = roundKobo(firstYear);
  const monthly = roundKobo(firstYear / 12);
  const finalMonth = roundKobo(firstYear - monthly * 11);
  return { method, depreciableAmount, rate, firstYear, monthly, finalMonth };
}

/** Account picker values are saved as "1530 Motor Vehicles": the code is the first word. */
export function accountCodeOf(value: string | undefined): string {
  return (value ?? "").trim().split(/\s+/)[0] ?? "";
}

/** Asset class shown in the list: the PPE account's name, e.g. "Motor Vehicles". */
export function assetClassLabel(details: Details): string {
  const value = (details.assetClassGl ?? "").trim();
  if (!value) return "Not set";
  return value.replace(/^\S+\s+/, "") || value;
}

/** Headline shown in the list: the acquisition cost, formatted. */
export function assetHeadline(details: Details): string {
  const cost = parseAmount(details.acquisitionCost);
  return cost !== null && cost > 0 ? formatNaira(cost) : "Cost not set";
}

/** Note shown in the list, e.g. "Straight-Line · 5 yrs useful life". */
export function assetNote(details: Details): string {
  const life = parseYears(details.usefulLifeYears);
  const method = details.depreciationMethod?.trim() || STRAIGHT_LINE;
  return life !== null && life > 0 ? `${method} · ${life} yrs useful life` : method;
}

const ACCOUNT_FIELDS: readonly (readonly [key: string, label: string, kind: string])[] = [
  ["assetClassGl", "Fixed Asset (PPE) Account", "a property, plant & equipment account"],
  ["accumDepreciationAccount", "Accumulated Depreciation Account", "an accumulated depreciation account"],
  ["depreciationExpenseAccount", "Depreciation Expense Account", "a depreciation expense account"],
];

/** A new asset's ledger accounts: the chart's own accumulated depreciation and expense accounts. */
export function defaultAssetAccounts(records: readonly AdminRecord[]): Record<string, string> {
  const accounts = records.filter((r) => r.module === "accounts" && r.isActive);
  const first = (key: string) => {
    const a = accountChoices("assets", key, accounts)[0];
    return a ? `${a.code} ${a.name}` : "";
  };
  return {
    accumDepreciationAccount: first("accumDepreciationAccount"),
    depreciationExpenseAccount: first("depreciationExpenseAccount"),
  };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Every check that stops a fixed asset being saved, in plain words. */
export function validateAssetDetails(details: Details, records: readonly AdminRecord[]): string[] {
  const errors: string[] = [];

  const accounts = records.filter((r) => r.module === "accounts");
  for (const [key, label, kind] of ACCOUNT_FIELDS) {
    const value = details[key]?.trim();
    if (!value) {
      errors.push(`Pick the ${label}.`);
    } else if (!accountChoices("assets", key, accounts).some((a) => `${a.code} ${a.name}` === value)) {
      errors.push(`${label}: "${value}" isn't ${kind}. Pick one from the list.`);
    }
  }

  const cost = parseAmount(details.acquisitionCost);
  if (cost === null || cost <= 0) {
    errors.push("Acquisition Cost must be an amount above ₦0, e.g. ₦14,500,000 (IAS 16.15: an asset is first measured at cost).");
  }
  // Blank residual value means none (₦0).
  const residual = parseStrictNaira((details.residualValue ?? "").trim());
  if (residual === null || residual < 0) {
    errors.push("Residual Value must be an amount of ₦0 or more.");
  } else if (cost !== null && cost > 0 && residual >= cost) {
    errors.push("Residual Value must be less than the Acquisition Cost: otherwise there is nothing to depreciate (IAS 16.6).");
  }

  const life = parseYears(details.usefulLifeYears);
  if (life === null || life <= 0) {
    errors.push("Useful Life must be a number of years above 0, e.g. 5 (IAS 16.6).");
  } else if (life > MAX_USEFUL_LIFE_YEARS) {
    errors.push(`Useful Life can't be more than ${MAX_USEFUL_LIFE_YEARS} years.`);
  }

  if (!DEPRECIATION_METHODS.includes(details.depreciationMethod as (typeof DEPRECIATION_METHODS)[number])) {
    errors.push("Pick a Depreciation Method: Straight-Line or Reducing Balance.");
  }

  const acquired = details.acquisitionDate?.trim() ?? "";
  if (!ISO_DATE.test(acquired)) {
    errors.push("Enter the Acquisition Date.");
  }
  const inUse = details.availableForUseDate?.trim() ?? "";
  if (inUse && !ISO_DATE.test(inUse)) {
    errors.push("Available for Use Date isn't a valid date.");
  } else if (inUse && ISO_DATE.test(acquired) && inUse < acquired) {
    errors.push("Available for Use Date can't be before the Acquisition Date.");
  }
  const insurance = details.insuranceRenewalDate?.trim() ?? "";
  if (insurance && !ISO_DATE.test(insurance)) {
    errors.push("Insurance Renewal Date isn't a valid date.");
  }

  return errors;
}
