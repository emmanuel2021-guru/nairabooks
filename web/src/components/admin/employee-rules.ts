/**
 * Employee master-record rules (Nigeria): pay breakdown, statutory bases and field checks.
 *
 * - Pension (Pension Reform Act 2014): employee 8% / employer 10% of basic + housing + transport.
 * - NHF (National Housing Fund Act): 2.5% of basic salary, deducted from pay.
 * - PAYE is remitted to the tax authority of the employee's state of residence.
 */
import { isValidTin, parseStrictNaira } from "@/components/admin/party-rules";

export interface EmployeePay {
  readonly basic: number;
  readonly housing: number;
  readonly transport: number;
  readonly other: number;
  /** Basic + housing + transport: the base for pension contributions. */
  readonly pensionable: number;
  readonly gross: number;
  readonly employeePension: number;
  readonly employerPension: number;
  readonly nhf: number;
}

/** Amount typed in a pay field; blank or unreadable counts as 0 (validation reports unreadable ones). */
function amount(text: string | undefined): number {
  const n = parseStrictNaira(text ?? "");
  return n !== null && n > 0 ? n : 0;
}

export function employeePay(details: Readonly<Record<string, string>>): EmployeePay {
  const basic = amount(details.basicSalary);
  const housing = amount(details.housingAllowance);
  const transport = amount(details.transportAllowance);
  const other = amount(details.otherAllowances);
  const pensionable = basic + housing + transport;
  return {
    basic,
    housing,
    transport,
    other,
    pensionable,
    gross: pensionable + other,
    employeePension: Math.round(pensionable * 0.08),
    employerPension: Math.round(pensionable * 0.1),
    nhf: Math.round(basic * 0.025),
  };
}

/** PenCom RSA PIN: "PEN" followed by 12 digits. */
export function isValidRsaPin(pin: string): boolean {
  return /^PEN\d{12}$/i.test(pin.trim());
}

const PAY_FIELDS: ReadonlyArray<readonly [string, string]> = [
  ["basicSalary", "Basic salary"],
  ["housingAllowance", "Housing allowance"],
  ["transportAllowance", "Transport allowance"],
  ["otherAllowances", "Other allowances"],
  ["annualRent", "Rent they pay"],
];

export function validateEmployeeDetails(details: Readonly<Record<string, string>>): string[] {
  const errors: string[] = [];
  for (const [key, label] of PAY_FIELDS) {
    const n = parseStrictNaira(details[key] ?? "");
    if (n === null || n < 0) errors.push(`${label} must be an amount of ₦0 or more, e.g. 250000.`);
  }
  if (employeePay(details).basic <= 0) {
    errors.push("Enter the monthly basic salary: pension, NHF and PAYE are worked out from it.");
  }
  if (!details.hireDate?.trim()) errors.push("Enter the hire date.");
  if (!details.department?.trim()) errors.push("Pick a department.");

  const taxId = details.taxId?.trim() ?? "";
  if (taxId && !isValidTin(taxId)) {
    errors.push(`"${taxId}" is not a valid Tax ID. Use the 10–13 digit Tax ID (or NIN), or 12345678-0001.`);
  }
  const pin = details.rsaPin?.trim() ?? "";
  if (pin && !isValidRsaPin(pin)) errors.push(`"${pin}" is not a valid RSA PIN: it is PEN followed by 12 digits.`);

  const nuban = details.salaryAccountNumber?.replace(/\s/g, "") ?? "";
  if (nuban && !/^\d{10}$/.test(nuban)) errors.push("Salary account number (NUBAN) must be exactly 10 digits.");
  if (nuban && !details.salaryBankName?.trim()) errors.push("Enter the bank for the salary account.");
  return errors;
}

/** Licensed pension fund administrators offered as suggestions; any other name can be typed. */
export const PFA_SUGGESTIONS: readonly string[] = [
  "Access ARM Pensions",
  "AIICO Pension Managers",
  "CardinalStone Pensions",
  "Crusader Sterling Pensions",
  "FCMB Pensions",
  "Fidelity Pension Managers",
  "Guaranty Trust Pension Managers",
  "Leadway Pensure PFA",
  "NLPC Pension Fund Administrators",
  "Norrenberger Pensions",
  "NPF Pensions",
  "NUPEMCO",
  "OAK Pensions",
  "Pensions Alliance Limited",
  "Premium Pension",
  "Stanbic IBTC Pension Managers",
  "Tangerine APT Pensions",
  "Trustfund Pensions",
  "Veritas Glanvills Pensions",
];

/**
 * State internal revenue services (36 states + FCT). Lagos, FCT, Ogun and Rivers keep the labels
 * already saved on employee records and used by the PAYE-by-state report.
 */
export const PAYE_TAX_AUTHORITIES: readonly string[] = [
  "Abia State IRS",
  "Adamawa State IRS",
  "Akwa Ibom State IRS",
  "Anambra State IRS",
  "Bauchi State IRS",
  "Bayelsa State IRS",
  "Benue State IRS",
  "Borno State IRS",
  "Cross River State IRS",
  "Delta State IRS",
  "Ebonyi State IRS",
  "Edo State IRS",
  "Ekiti State IRS",
  "Enugu State IRS",
  "FCT-IRS (Abuja)",
  "Gombe State IRS",
  "Imo State IRS",
  "Jigawa State IRS",
  "Kaduna State IRS",
  "Kano State IRS",
  "Katsina State IRS",
  "Kebbi State IRS",
  "Kogi State IRS",
  "Kwara State IRS",
  "LIRS (Lagos State)",
  "Nasarawa State IRS",
  "Niger State IRS",
  "Ogun IRS",
  "Ondo State IRS",
  "Osun State IRS",
  "Oyo State IRS",
  "Plateau State IRS",
  "Rivers IRS",
  "Sokoto State IRS",
  "Taraba State IRS",
  "Yobe State IRS",
  "Zamfara State IRS",
];
