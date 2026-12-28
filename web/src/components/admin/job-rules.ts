/**
 * Job (project) rules. A job is a customer contract (IFRS 15): its contract value is the
 * transaction price, estimated cost is the budget, and progress is measured either from costs
 * (input method: actual ÷ estimated cost), from phases, or typed in. Transactions are tagged to a
 * job (and phase) in `details.jobId` / `details.jobPhaseId`; the job's actual revenue and cost are
 * the posted movements of those transactions on revenue and expense accounts.
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { isExpenseAccount, isRevenueAccount } from "@/components/admin/account-pickers";
import { formatNaira, parseStrictNaira } from "@/components/admin/party-rules";

type Details = Readonly<Record<string, string | undefined>>;

export const JOB_STATUSES = ["In Progress", "Pending Kickoff", "On Hold", "Completed"] as const;

export const PROGRESS_COST = "Cost-to-cost (actual ÷ estimated cost)";
export const PROGRESS_PHASES = "Phases (weighted by phase budget)";
export const PROGRESS_MANUAL = "Typed in (manual %)";
export const PROGRESS_METHODS = [PROGRESS_COST, PROGRESS_PHASES, PROGRESS_MANUAL] as const;

/** Transaction types that can carry a job tag: everything that posts revenue or cost. */
export const JOB_TAGGABLE_TYPES: ReadonlySet<string> = new Set([
  "quotes-sales-orders",
  "sales-invoicing",
  "invoice-time-expenses",
  "credit-memos",
  "finance-charge",
  "purchase-orders",
  "purchases-receive-inventory",
  "bills",
  "write-checks",
  "vendor-credit-memos",
  "account-register",
  "time-expense",
  "payroll-entry",
  "general-journal",
  "inventory-adjustments",
]);

/** Customer-facing documents: their job must belong to the same customer. */
export const JOB_REVENUE_TYPES: ReadonlySet<string> = new Set([
  "quotes-sales-orders",
  "sales-invoicing",
  "invoice-time-expenses",
  "credit-memos",
  "finance-charge",
]);

function amount(value: string | undefined): number | null {
  return parseStrictNaira(value?.trim() ?? "");
}

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

// ---------------------------------------------------------------------------------------
// Phases
// ---------------------------------------------------------------------------------------

export interface JobPhase {
  readonly id: string;
  readonly name: string;
  /** Budgeted cost in Naira, as typed. */
  readonly budgetCost: string;
  /** 0–100, as typed (used by the phase-weighted progress method). */
  readonly percentComplete: string;
}

export function readJobPhases(details: Details): JobPhase[] {
  try {
    const parsed: unknown = JSON.parse(details.phases || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p): p is Record<string, unknown> => typeof p === "object" && p !== null)
      .map((p, i) => ({
        id: String(p.id ?? `ph-${i + 1}`),
        name: String(p.name ?? ""),
        budgetCost: String(p.budgetCost ?? ""),
        percentComplete: String(p.percentComplete ?? "0"),
      }));
  } catch {
    return [];
  }
}

export function writeJobPhases(phases: readonly JobPhase[]): string {
  return JSON.stringify(phases);
}

export function newJobPhase(existing: readonly JobPhase[]): JobPhase {
  let n = existing.length + 1;
  while (existing.some((p) => p.id === `ph-${n}`)) n += 1;
  return { id: `ph-${n}`, name: "", budgetCost: "", percentComplete: "0" };
}

export function phasesBudgetTotal(phases: readonly JobPhase[]): number {
  return round2(phases.reduce((s, p) => s + Math.max(0, amount(p.budgetCost) ?? 0), 0));
}

/** True when the job tracks phases and has at least one. */
export function jobUsesPhases(details: Details): boolean {
  return details.trackPhases === "true" && readJobPhases(details).length > 0;
}

/** Estimated cost: the sum of phase budgets when phases are tracked, otherwise as typed. */
export function jobEstimatedCost(details: Details): number {
  if (jobUsesPhases(details)) return phasesBudgetTotal(readJobPhases(details));
  return Math.max(0, amount(details.estimatedCost) ?? 0);
}

// ---------------------------------------------------------------------------------------
// Actuals from the ledger
// ---------------------------------------------------------------------------------------

export interface JobTaggedTransaction {
  readonly id: string;
  /** Journals tag each line to its own job instead of the whole document. */
  readonly lineItems?: readonly { readonly jobId?: string; readonly jobPhaseId?: string }[];
  readonly details?: Readonly<Record<string, string>>;
}

export interface JobMovement {
  readonly txId: string;
  readonly code: string;
  readonly debit: number;
  readonly credit: number;
  /** The line's own job, when it has one: it counts there, whatever the document is tagged to. */
  readonly jobId?: string;
  readonly jobPhaseId?: string;
}

export interface JobActuals {
  readonly revenue: number;
  readonly cost: number;
  readonly transactionCount: number;
  readonly byPhase: Readonly<Record<string, { readonly revenue: number; readonly cost: number }>>;
}

const NO_PHASE = "";

/** How an account counts for a job: revenue (credit-normal) or cost (debit-normal), else ignored. */
function accountRole(code: string, accounts: ReadonlyMap<string, AdminRecord>): "revenue" | "cost" | null {
  const acct = accounts.get(code);
  if (acct) {
    if (isRevenueAccount(acct)) return "revenue";
    if (isExpenseAccount(acct)) return "cost";
    return null;
  }
  // Accounts the ledger created that aren't in the chart yet: classify by the code's class.
  if (/^4/.test(code)) return "revenue";
  if (/^[5-9]/.test(code)) return "cost";
  return null;
}

/**
 * A job's actual revenue and cost: the posted movements of its tagged transactions on revenue
 * accounts (credits less debits, so sales returns reduce it) and expense / cost of sales accounts
 * (debits less credits, so vendor credits reduce it). Stock bought for a job stays in inventory
 * until it is used, so it counts only when issued to cost.
 */
export function jobActuals(
  jobId: string,
  transactions: readonly JobTaggedTransaction[],
  movements: readonly JobMovement[],
  records: readonly AdminRecord[],
): JobActuals {
  const phaseOf = new Map<string, string>();
  for (const tx of transactions) {
    if (tx.details?.jobId === jobId) phaseOf.set(tx.id, tx.details.jobPhaseId ?? NO_PHASE);
  }
  const accounts = new Map(records.filter((r) => r.module === "accounts").map((r) => [r.code, r]));
  let revenue = 0;
  let cost = 0;
  const byPhase: Record<string, { revenue: number; cost: number }> = {};
  const posted = new Set<string>();
  for (const m of movements) {
    const phase = m.jobId ? (m.jobId === jobId ? (m.jobPhaseId ?? NO_PHASE) : undefined) : phaseOf.get(m.txId);
    if (phase === undefined) continue;
    const role = accountRole(m.code, accounts);
    if (!role) continue;
    posted.add(m.txId);
    const bucket = (byPhase[phase] ??= { revenue: 0, cost: 0 });
    if (role === "revenue") {
      revenue += m.credit - m.debit;
      bucket.revenue += m.credit - m.debit;
    } else {
      cost += m.debit - m.credit;
      bucket.cost += m.debit - m.credit;
    }
  }
  for (const b of Object.values(byPhase)) {
    b.revenue = round2(b.revenue);
    b.cost = round2(b.cost);
  }
  return { revenue: round2(revenue), cost: round2(cost), transactionCount: posted.size, byPhase };
}

/** Transactions tagged to the job, posted or not (a job in use can't be removed). */
export function jobTransactionCount(jobId: string, transactions: readonly JobTaggedTransaction[]): number {
  return transactions.filter((t) => t.details?.jobId === jobId || t.lineItems?.some((l) => l.jobId === jobId)).length;
}

// ---------------------------------------------------------------------------------------
// Progress and the IFRS 15 position
// ---------------------------------------------------------------------------------------

export function jobProgressMethod(details: Details): string {
  const m = details.progressMethod?.trim();
  return m && (PROGRESS_METHODS as readonly string[]).includes(m) ? m : PROGRESS_MANUAL;
}

/** Percent complete clamped to 0–100; blank or not a number reads as 0. */
function clampPct(text: string | undefined): number {
  const n = Number(text?.trim() || "0");
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
}

/** The typed percent complete, clamped for display. */
export function jobPercentComplete(details: Details): number {
  return clampPct(details.percentComplete);
}

/** Phase progress weighted by phase budget (a plain average when no phase has a budget). */
export function phaseWeightedPct(phases: readonly JobPhase[]): number {
  if (phases.length === 0) return 0;
  const total = phasesBudgetTotal(phases);
  if (total === 0) return phases.reduce((s, p) => s + clampPct(p.percentComplete), 0) / phases.length;
  return phases.reduce((s, p) => s + (Math.max(0, amount(p.budgetCost) ?? 0) / total) * clampPct(p.percentComplete), 0);
}

/** Progress toward completing the job, by its chosen method. A Completed job is 100%. */
export function jobProgressPct(details: Details, actualCost: number): number {
  if (details.jobStatus === "Completed") return 100;
  const method = jobProgressMethod(details);
  if (method === PROGRESS_COST) {
    const est = jobEstimatedCost(details);
    return est > 0 ? Math.max(0, Math.min(100, (actualCost / est) * 100)) : 0;
  }
  if (method === PROGRESS_PHASES) return phaseWeightedPct(readJobPhases(details));
  return jobPercentComplete(details);
}

/** The contract value: typed in the header, or the estimated revenue when none is typed. */
export function jobContractValue(contractInput: string, details: Details): number {
  const contract = amount(contractInput);
  if (contractInput.trim() && contract !== null && contract > 0) return contract;
  const revenue = amount(details.estimatedRevenue);
  return revenue !== null && revenue > 0 ? revenue : 0;
}

/** The list headline: the contract value, formatted. */
export function jobContractHeadline(contractInput: string, details: Details): string {
  return formatNaira(jobContractValue(contractInput, details));
}

export interface JobPosition {
  readonly contract: number;
  readonly estimatedCost: number;
  readonly progressPct: number;
  /** Revenue earned to date (IFRS 15 over time): contract × progress. */
  readonly earnedRevenue: number;
  /** Revenue invoiced to date (net of credit notes). */
  readonly billed: number;
  /** Earned but not yet billed (contract asset), or billed ahead of work (contract liability). */
  readonly contractAsset: number;
  readonly contractLiability: number;
  readonly actualCost: number;
  /** Earned revenue less actual cost to date. */
  readonly grossProfit: number;
  /** IAS 37 onerous contract: the whole expected loss when estimated cost exceeds the contract value. */
  readonly expectedLoss: number;
  /** Retention the customer holds back from amounts billed (contract term). */
  readonly retentionHeld: number;
}

export function jobPosition(contractInput: string, details: Details, actuals: Pick<JobActuals, "revenue" | "cost">): JobPosition {
  const contract = jobContractValue(contractInput, details);
  const estimatedCost = jobEstimatedCost(details);
  const progressPct = jobProgressPct(details, actuals.cost);
  const earnedRevenue = round2((contract * progressPct) / 100);
  const billed = actuals.revenue;
  const retentionPct = Math.max(0, Math.min(100, Number(details.retentionPct?.trim() || "0") || 0));
  return {
    contract,
    estimatedCost,
    progressPct,
    earnedRevenue,
    billed,
    contractAsset: round2(Math.max(0, earnedRevenue - billed)),
    contractLiability: round2(Math.max(0, billed - earnedRevenue)),
    actualCost: actuals.cost,
    grossProfit: round2(earnedRevenue - actuals.cost),
    expectedLoss: contract > 0 ? round2(Math.max(0, estimatedCost - contract)) : 0,
    retentionHeld: round2((Math.max(0, billed) * retentionPct) / 100),
  };
}

/** Estimated revenue less estimated cost, with the margin as a % of revenue (null when no revenue). */
export function jobProjectedMargin(details: Details): {
  readonly revenue: number;
  readonly cost: number;
  readonly margin: number;
  readonly marginPct: number | null;
} {
  const revenue = Math.max(0, amount(details.estimatedRevenue) ?? 0);
  const cost = jobEstimatedCost(details);
  const margin = revenue - cost;
  return { revenue, cost, margin, marginPct: revenue > 0 ? (margin / revenue) * 100 : null };
}

// ---------------------------------------------------------------------------------------
// Customer link
// ---------------------------------------------------------------------------------------

/** Customers a job can be for: active ones, plus the one already linked. */
export function jobCustomerChoices(records: readonly AdminRecord[], linkedId?: string): AdminRecord[] {
  return records
    .filter((r) => r.module === "customers" && (r.isActive || r.id === linkedId))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Jobs a transaction can be tagged to: active ones (for a customer document, that customer's or unassigned). */
export function jobChoicesFor(
  records: readonly AdminRecord[],
  typeId: string,
  counterpartyId: string | undefined,
  currentJobId?: string,
): AdminRecord[] {
  return records
    .filter((r) => r.module === "jobs")
    .filter((r) => r.id === currentJobId || r.isActive)
    .filter(
      (r) =>
        r.id === currentJobId ||
        !JOB_REVENUE_TYPES.has(typeId) ||
        !r.details?.forCustomerId ||
        !counterpartyId ||
        r.details.forCustomerId === counterpartyId,
    )
    .sort((a, b) => a.code.localeCompare(b.code));
}

/** Why one job (and phase) tag is wrong, or null when it is fine. */
function jobTagIssue(jobId: string | undefined, phaseId: string | undefined, records: readonly AdminRecord[], what: string): string | null {
  if (!jobId) return null;
  const job = records.find((r) => r.module === "jobs" && r.id === jobId);
  if (!job) return `The job ${what} is tagged to no longer exists. Pick another job or clear it.`;
  if (phaseId && !(job.details?.trackPhases === "true" && readJobPhases(job.details).some((p) => p.id === phaseId))) {
    return `The phase picked isn't one of ${job.code}'s phases. Pick another phase or clear it.`;
  }
  return null;
}

/** Why a transaction's job tag is wrong, or null when it is fine. */
export function transactionJobIssue(
  tx: {
    readonly typeId: string;
    readonly counterpartyId?: string;
    readonly details?: Readonly<Record<string, string>>;
    readonly lineItems?: readonly { readonly jobId?: string; readonly jobPhaseId?: string }[];
  },
  records: readonly AdminRecord[],
): string | null {
  for (const [i, l] of (tx.lineItems ?? []).entries()) {
    const issue = jobTagIssue(l.jobId, l.jobPhaseId, records, `line ${i + 1}`);
    if (issue) return `Line ${i + 1}: ${issue}`;
  }
  const jobId = tx.details?.jobId;
  if (!jobId) return null;
  const job = records.find((r) => r.module === "jobs" && r.id === jobId);
  const customerId = job?.details?.forCustomerId;
  if (job && JOB_REVENUE_TYPES.has(tx.typeId) && customerId && tx.counterpartyId && customerId !== tx.counterpartyId) {
    return `${job.code} is for ${job.details?.forCustomer || "another customer"}: a customer document for a job must be for that job's customer.`;
  }
  return jobTagIssue(jobId, tx.details?.jobPhaseId, records, "this transaction");
}

// ---------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------

/** Every reason the job can't be saved, in plain words. */
export function validateJob(contractInput: string, details: Details): string[] {
  const errors: string[] = [];

  const contract = amount(contractInput);
  if (contract === null) errors.push("Contract value must be an amount, e.g. ₦1,450,000.");
  else if (contract < 0) errors.push("Contract value can't be negative.");

  const phasesOn = details.trackPhases === "true";
  const costKeys = phasesOn && readJobPhases(details).length > 0 ? [] : [["estimatedCost", "Estimated cost"] as const];
  for (const [key, label] of [["estimatedRevenue", "Estimated revenue"] as const, ...costKeys]) {
    const n = amount(details[key]);
    if (n === null) errors.push(`${label} must be an amount.`);
    else if (n < 0) errors.push(`${label} can't be negative.`);
  }

  const retention = details.retentionPct?.trim() ?? "";
  if (retention) {
    const r = Number(retention);
    if (!Number.isFinite(r) || r < 0 || r > 100) errors.push("Retention must be between 0 and 100%.");
  }

  const method = jobProgressMethod(details);
  if (method === PROGRESS_MANUAL) {
    const pct = Number(details.percentComplete?.trim() || "0");
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      errors.push("Percent complete must be between 0 and 100.");
    } else if (details.jobStatus === "Completed" && pct !== 100) {
      errors.push("A Completed job must be 100% complete. Set Percent Complete to 100 or pick another status.");
    } else if (details.jobStatus === "Pending Kickoff" && pct > 0) {
      errors.push("A job that hasn't started can't be partly complete. Set Percent Complete to 0 or pick another status.");
    }
  } else if (method === PROGRESS_COST && jobEstimatedCost(details) <= 0) {
    errors.push("Cost-to-cost progress needs an estimated cost above ₦0.");
  } else if (method === PROGRESS_PHASES && !(phasesOn && readJobPhases(details).length > 0)) {
    errors.push("Phase-weighted progress needs Track Phases on and at least one phase.");
  }

  if (phasesOn) {
    const phases = readJobPhases(details);
    const names = new Set<string>();
    phases.forEach((p, i) => {
      const label = p.name.trim() || `Phase ${i + 1}`;
      if (!p.name.trim()) errors.push(`Phase ${i + 1} needs a name.`);
      else if (names.has(p.name.trim().toLowerCase())) errors.push(`Two phases are called "${p.name.trim()}".`);
      names.add(p.name.trim().toLowerCase());
      const b = amount(p.budgetCost);
      if (b === null || b < 0) errors.push(`${label}: budgeted cost must be an amount of ₦0 or more.`);
      const pct = Number(p.percentComplete?.trim() || "0");
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) errors.push(`${label}: percent complete must be between 0 and 100.`);
    });
  }

  const start = details.startDate?.trim() ?? "";
  const end = details.projectedEndDate?.trim() ?? "";
  if (start && end && end < start) errors.push("Projected end date can't be before the start date.");

  return errors;
}
