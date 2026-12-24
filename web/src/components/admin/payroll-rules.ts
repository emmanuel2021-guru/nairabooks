/**
 * Payroll Defaults: one rule per Nigerian statutory body, and how the active rules reach payslips.
 *
 * - PenCom (Pension Reform Act 2014): employer at least 10%, employee at least 8% (together at least
 *   18%) of basic + housing + transport; remitted within 7 working days of paying salaries.
 * - PAYE (personal income tax): worked out from the tax bands on each payslip, not a flat rate;
 *   remitted to the state IRS by the 10th of the following month.
 * - NHF (National Housing Fund Act): 2.5% of basic, deducted from the employee; no employer share.
 * - NSITF (Employees' Compensation Act 2010): 1% of total monthly payroll, paid by the employer only.
 * - ITF (Industrial Training Fund Act 2011): 1% of annual payroll, paid by the employer once a year.
 *
 * A payslip keeps the rates and accounts that applied when it was created (see payslipRuleDetails),
 * so changing a rule later never restates payslips already posted.
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";

export type StatutoryBody = "PENCOM" | "PAYE" | "NHF" | "NSITF" | "ITF";

export interface StatutoryPreset {
  /** The option shown (and saved) in the Statutory Body dropdown. */
  readonly label: string;
  readonly employerPct: string;
  readonly employeePct: string;
  /** What the percentages are applied to. */
  readonly base: string;
  readonly dueDay: string;
  /** PAYE uses tax bands: its rate fields don't apply. */
  readonly flatRate: boolean;
  /** Employer cost that needs an expense account. */
  readonly hasEmployerCost: boolean;
  /** Charged on each payslip (ITF is assessed once a year). */
  readonly perPayslip: boolean;
}

export const STATUTORY_PRESETS: Readonly<Record<StatutoryBody, StatutoryPreset>> = {
  PENCOM: {
    label: "PenCom Nigeria",
    employerPct: "10",
    employeePct: "8",
    base: "Basic + housing + transport",
    dueDay: "Within 7 working days of paying salaries",
    flatRate: true,
    hasEmployerCost: true,
    perPayslip: true,
  },
  PAYE: {
    label: "LIRS / State IRS PAYE",
    employerPct: "0",
    employeePct: "0",
    base: "Taxable pay, using the PAYE tax bands",
    dueDay: "10th of the following month",
    flatRate: false,
    hasEmployerCost: false,
    perPayslip: true,
  },
  NHF: {
    label: "FMBN NHF (2.5%)",
    employerPct: "0",
    employeePct: "2.5",
    base: "Basic salary",
    dueDay: "Within 1 month of the deduction",
    flatRate: true,
    hasEmployerCost: false,
    perPayslip: true,
  },
  NSITF: {
    label: "NSITF ECA (1%)",
    employerPct: "1",
    employeePct: "0",
    base: "Total monthly payroll (gross pay)",
    dueDay: "Monthly, as set by NSITF",
    flatRate: true,
    hasEmployerCost: true,
    perPayslip: true,
  },
  ITF: {
    label: "ITF",
    employerPct: "1",
    employeePct: "0",
    base: "Annual payroll (5+ staff or ₦50m+ turnover)",
    dueDay: "1 April each year",
    flatRate: true,
    hasEmployerCost: true,
    perPayslip: false,
  },
};

export const STATUTORY_BODY_OPTIONS: readonly string[] = Object.values(STATUTORY_PRESETS).map((p) => p.label);

/** Which body a saved value (dropdown label, or an older free-text category) refers to. */
export function statutoryBodyOf(value: string | undefined): StatutoryBody | null {
  const v = (value ?? "").trim();
  if (!v) return null;
  for (const [body, preset] of Object.entries(STATUTORY_PRESETS) as [StatutoryBody, StatutoryPreset][]) {
    if (preset.label === v) return body;
  }
  if (/paye|lirs|\birs\b|income tax|\btax\b/i.test(v)) return "PAYE";
  if (/nhf|fmbn|housing fund/i.test(v)) return "NHF";
  if (/nsitf|\beca\b|compensation/i.test(v)) return "NSITF";
  if (/\bitf\b|industrial training/i.test(v)) return "ITF";
  if (/pencom|pension/i.test(v)) return "PENCOM";
  return null;
}

/** The body of a saved rule: its dropdown value, else its category (older records), else PenCom. */
export function ruleBody(record: Pick<AdminRecord, "category" | "details"> | undefined): StatutoryBody {
  return statutoryBodyOf(record?.details?.authority) ?? statutoryBodyOf(record?.category) ?? "PENCOM";
}

/** Detail values a body starts with; picking another body in the form replaces these. */
export function presetDetails(body: StatutoryBody): Record<string, string> {
  const p = STATUTORY_PRESETS[body];
  return {
    authority: p.label,
    employerRatePct: p.employerPct,
    employeeRatePct: p.employeePct,
    contributionBase: p.base,
    dueDay: p.dueDay,
  };
}

function pct(value: string | undefined): number | null {
  const v = (value ?? "").trim();
  if (!/^\d+(\.\d+)?$/.test(v)) return null;
  return Number(v);
}

const fmtPct = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2).replace(/0+$/, "")}%`;

/** The list's "Rates" figure, worked out from the rule's percentages. */
export function payrollRateLabel(details: Readonly<Record<string, string>>): string {
  const body = statutoryBodyOf(details.authority) ?? "PENCOM";
  if (!STATUTORY_PRESETS[body].flatRate) return "Tax bands";
  const er = pct(details.employerRatePct) ?? 0;
  const ee = pct(details.employeeRatePct) ?? 0;
  const parts = [er > 0 ? `${fmtPct(er)} employer` : "", ee > 0 ? `${fmtPct(ee)} employee` : ""].filter(Boolean);
  return parts.length > 0 ? parts.join(" / ") : "0%";
}

/** Problems that stop a payroll rule being saved, in plain words. */
export function validatePayrollRule(
  form: { readonly id: string; readonly isActive: boolean; readonly details: Readonly<Record<string, string>> },
  others: readonly AdminRecord[],
): string[] {
  const errors: string[] = [];
  const body = statutoryBodyOf(form.details.authority);
  if (!body) {
    errors.push("Pick the statutory body this rule is for.");
    return errors;
  }
  const preset = STATUTORY_PRESETS[body];

  if (preset.flatRate) {
    const er = pct(form.details.employerRatePct);
    const ee = pct(form.details.employeeRatePct);
    if (er === null || er > 100) errors.push("Employer contribution must be a percentage from 0 to 100.");
    if (ee === null || ee > 100) errors.push("Employee deduction must be a percentage from 0 to 100.");
    if (er !== null && ee !== null && er <= 100 && ee <= 100) {
      if (body === "PENCOM") {
        // PRA 2014 s.4: employer 10% + employee 8% minimum; an employer may bear it all at 20% or more.
        if (er + ee < 18) errors.push("PenCom contributions must total at least 18% (employer 10% + employee 8%).");
        else if (er < 10) errors.push("PenCom employer contribution can't be below 10%.");
        else if (ee < 8 && er < 20) {
          errors.push("PenCom employee deduction can't be below 8% unless the employer pays at least 20% on its own.");
        }
      }
      if (body === "NHF" && er > 0) errors.push("NHF has no employer share: set Employer Contribution to 0%.");
      if ((body === "NSITF" || body === "ITF") && ee > 0) {
        errors.push(`${body} is paid by the employer only: it can't be deducted from staff pay. Set Employee Deduction to 0%.`);
      }
      if (er + ee === 0) errors.push("Enter at least one rate above 0%.");
    }
  }

  if (form.isActive) {
    const clash = others.find(
      (r) => r.module === "payroll" && r.id !== form.id && r.isActive && ruleBody(r) === body,
    );
    if (clash) {
      errors.push(
        `"${clash.name}" (${clash.code}) is already the active ${preset.label} rule. Make it Inactive first, so payslips know which rate to use.`,
      );
    }
  }
  return errors;
}

/**
 * The rates and accounts a new payslip records, from the active Payroll Defaults:
 * - PenCom and NHF are mandatory: with no rule at all the statutory rates apply; an Inactive rule turns them off.
 * - NSITF is charged only while an active NSITF rule exists.
 * - PAYE keeps the tax typed on the payslip; its rule only maps the payable account.
 * - ITF is a yearly levy and is never charged on a payslip.
 * Accounts are saved as "code name" and used only if they are still in the chart at posting time.
 */
export function payslipRuleDetails(records: readonly AdminRecord[]): Record<string, string> {
  const rules = records.filter((r) => r.module === "payroll");
  const active = (body: StatutoryBody) => rules.find((r) => r.isActive && ruleBody(r) === body);
  const exists = (body: StatutoryBody) => rules.some((r) => ruleBody(r) === body);
  const rate = (r: AdminRecord | undefined, key: "employerRatePct" | "employeeRatePct", body: StatutoryBody) =>
    String(pct(r?.details?.[key]) ?? Number(STATUTORY_PRESETS[body][key === "employerRatePct" ? "employerPct" : "employeePct"]));

  const out: Record<string, string> = {};
  const pencom = active("PENCOM");
  if (pencom || !exists("PENCOM")) {
    out.pensionEmployerPct = rate(pencom, "employerRatePct", "PENCOM");
    out.pensionEmployeePct = rate(pencom, "employeeRatePct", "PENCOM");
  } else {
    out.pensionEmployerPct = "0";
    out.pensionEmployeePct = "0";
  }
  const nhf = active("NHF");
  out.nhfEmployeePct = nhf || !exists("NHF") ? rate(nhf, "employeeRatePct", "NHF") : "0";
  const nsitf = active("NSITF");
  out.nsitfEmployerPct = nsitf ? rate(nsitf, "employerRatePct", "NSITF") : "0";

  const account = (r: AdminRecord | undefined, key: string, as: string) => {
    const v = r?.details?.[key]?.trim();
    if (v) out[as] = v;
  };
  account(pencom, "expenseAcct", "pensionExpenseAccount");
  account(pencom, "liabilityAcct", "pensionPayableAccount");
  account(nhf, "liabilityAcct", "nhfPayableAccount");
  account(nsitf, "expenseAcct", "nsitfExpenseAccount");
  account(nsitf, "liabilityAcct", "nsitfPayableAccount");
  account(active("PAYE"), "liabilityAcct", "payePayableAccount");
  return out;
}

const PAYSLIP_RULE_KEYS = [
  "pensionEmployerPct",
  "pensionEmployeePct",
  "nhfEmployeePct",
  "nsitfEmployerPct",
  "pensionExpenseAccount",
  "pensionPayableAccount",
  "nhfPayableAccount",
  "nsitfExpenseAccount",
  "nsitfPayableAccount",
  "payePayableAccount",
];

/** Pay still being filled in follows today's Payroll Defaults: these replace the ones it started with. */
export function withPayslipRules(
  details: Readonly<Record<string, string>>,
  rules: Readonly<Record<string, string>>,
): Record<string, string> {
  const next: Record<string, string> = { ...details };
  for (const k of PAYSLIP_RULE_KEYS) {
    const v = rules[k];
    if (v === undefined) delete next[k];
    else next[k] = v;
  }
  return next;
}

/**
 * A payroll rule's list text follows its details: body, rates and deadline. Rules saved before the
 * form derived them (or with no details at all) are read through this, so the list never shows
 * stale typed text such as "Split Rate" or "28th Monthly".
 */
export function normalizePayrollRecord(record: AdminRecord): AdminRecord {
  if (record.module !== "payroll") return record;
  const details = { ...presetDetails(ruleBody(record)), ...(record.details ?? {}) };
  return {
    ...record,
    category: details.authority ?? record.category,
    primaryMetricLabel: "Rates",
    primaryMetricValue: payrollRateLabel(details),
    contactOrNote: details.dueDay?.trim() || record.contactOrNote,
    details,
  };
}
