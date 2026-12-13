import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { AdminRecordEditorWorkspace } from "@/components/admin/AdminRecordEditorWorkspace";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { loadAdminRecords, resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import { resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import { postedLedgerMovements } from "@/components/reports/ledger-report-rows";
import { REPORTS_CATALOG } from "@/components/reports/reports-data";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import {
  jobActuals,
  jobChoicesFor,
  jobContractHeadline,
  jobPercentComplete,
  jobPosition,
  jobProgressPct,
  jobProjectedMargin,
  PROGRESS_COST,
  PROGRESS_MANUAL,
  PROGRESS_PHASES,
  transactionJobIssue,
  validateJob,
  writeJobPhases,
} from "@/components/admin/job-rules";

beforeEach(() => {
  resetAdminStore();
  resetTransactionsStore();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());

const MANUAL = { progressMethod: PROGRESS_MANUAL };
const PHASES = writeJobPhases([
  { id: "ph-1", name: "Foundations", budgetCost: "300000", percentComplete: "100" },
  { id: "ph-2", name: "Fit-out", budgetCost: "700000", percentComplete: "50" },
]);

function job(partial: Partial<AdminRecord> & { details?: Record<string, string> } = {}): AdminRecord {
  return {
    id: "job-t",
    module: "jobs",
    name: "Lekki Fitout",
    code: "JOB-500",
    category: "In Progress",
    primaryMetricLabel: "Contract Value",
    primaryMetricValue: "₦1,000,000.00",
    contactOrNote: "",
    isActive: true,
    ...partial,
    details: { jobStatus: "In Progress", progressMethod: PROGRESS_COST, estimatedCost: "800000", ...partial.details },
  } as AdminRecord;
}

const thisMonth = new Date().toISOString().slice(0, 7);
function journal(id: string, debitCode: string, creditCode: string, amount: number, details: Record<string, string>, status = "Posted") {
  return {
    id,
    typeId: "general-journal",
    reference: id.toUpperCase(),
    counterparty: "General",
    date: `${thisMonth}-05`,
    status,
    amountNgn: amount,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "",
    bankOrGlAccount: "",
    memo: "",
    details,
    lineItems: [
      { id: "l1", description: "", accountCode: debitCode, quantity: 1, unitPriceNgn: 0, vatApplicable: false, debitNgn: amount },
      { id: "l2", description: "", accountCode: creditCode, quantity: 1, unitPriceNgn: 0, vatApplicable: false, creditNgn: amount },
    ],
  };
}

describe("job rules", () => {
  it("works out the projected margin and its % of revenue, including a loss", () => {
    expect(jobProjectedMargin({ estimatedRevenue: "6500000", estimatedCost: "4100000" }).margin).toBe(2_400_000);
    expect(jobProjectedMargin({ estimatedRevenue: "6500000", estimatedCost: "4100000" }).marginPct).toBeCloseTo(36.92, 2);
    expect(jobProjectedMargin({ estimatedRevenue: "1000", estimatedCost: "1500" }).margin).toBe(-500);
    expect(jobProjectedMargin({}).marginPct).toBeNull();
    // With phases, the estimated cost is the sum of the phase budgets.
    expect(jobProjectedMargin({ estimatedRevenue: "1500000", trackPhases: "true", phases: PHASES }).cost).toBe(1_000_000);
  });

  it("clamps percent complete for display and reads blank as 0", () => {
    expect(jobPercentComplete({ percentComplete: "150" })).toBe(100);
    expect(jobPercentComplete({ percentComplete: "" })).toBe(0);
    expect(jobPercentComplete({ percentComplete: "abc" })).toBe(0);
  });

  it("headlines the contract value, falling back to estimated revenue", () => {
    expect(jobContractHeadline("1,450,000", { estimatedRevenue: "9" })).toBe("₦1,450,000.00");
    expect(jobContractHeadline("", { estimatedRevenue: "6500000" })).toBe("₦6,500,000.00");
    expect(jobContractHeadline("", {})).toBe("₦0.00");
  });

  it("measures progress cost-to-cost, by budget-weighted phases, or as typed; Completed is 100%", () => {
    expect(jobProgressPct({ progressMethod: PROGRESS_COST, estimatedCost: "800000" }, 200_000)).toBe(25);
    expect(jobProgressPct({ progressMethod: PROGRESS_COST, estimatedCost: "800000" }, 2_000_000)).toBe(100);
    expect(jobProgressPct({ progressMethod: PROGRESS_PHASES, trackPhases: "true", phases: PHASES }, 0)).toBe(65);
    expect(jobProgressPct({ ...MANUAL, percentComplete: "40" }, 999)).toBe(40);
    expect(jobProgressPct({ ...MANUAL, percentComplete: "40", jobStatus: "Completed" }, 0)).toBe(100);
  });

  it("totals tagged postings on revenue and expense accounts, per phase, ignoring other accounts and jobs", () => {
    const txs: { id: string; details: Record<string, string> }[] = [
      { id: "a", details: { jobId: "job-t", jobPhaseId: "ph-1" } },
      { id: "b", details: { jobId: "job-t" } },
      { id: "c", details: { jobId: "other" } },
    ];
    const mv = (txId: string, code: string, debit: number, credit = 0) => ({ txId, code, debit, credit });
    const a = jobActuals(
      "job-t",
      txs,
      [
        mv("a", "5010", 300_000),
        mv("a", "1105", 0, 300_000), // cash: neither revenue nor cost
        mv("b", "4010", 0, 500_000),
        mv("b", "4010", 50_000), // a credit note reduces revenue
        mv("b", "6130", 0, 20_000), // a refund reduces cost
        mv("c", "5010", 999_999),
      ],
      loadAdminRecords(),
    );
    expect([a.revenue, a.cost, a.transactionCount]).toEqual([450_000, 280_000, 2]);
    expect(a.byPhase["ph-1"]).toEqual({ revenue: 0, cost: 300_000 });
  });

  it("reports earned revenue, contract asset / liability, retention and onerous losses", () => {
    const d = { progressMethod: PROGRESS_COST, estimatedCost: "800000", retentionPct: "5" };
    expect(jobPosition("1,000,000", d, { revenue: 100_000, cost: 400_000 })).toMatchObject({
      progressPct: 50,
      earnedRevenue: 500_000,
      contractAsset: 400_000,
      contractLiability: 0,
      grossProfit: 100_000,
      retentionHeld: 5_000,
    });
    expect(jobPosition("1,000,000", d, { revenue: 900_000, cost: 400_000 }).contractLiability).toBe(400_000);
    expect(jobPosition("500,000", d, { revenue: 0, cost: 0 }).expectedLoss).toBe(300_000);
  });

  it("rejects bad amounts, progress, status mismatches, phases and back-dated end dates", () => {
    const errors = validateJob("-abc", {
      ...MANUAL,
      estimatedRevenue: "-500",
      estimatedCost: "x",
      percentComplete: "150",
      retentionPct: "120",
      startDate: "2026-09-01",
      projectedEndDate: "2026-08-01",
    }).join(" ");
    expect(errors).toMatch(/Contract value must be an amount/);
    expect(errors).toMatch(/Estimated revenue can't be negative/);
    expect(errors).toMatch(/Estimated cost must be an amount/);
    expect(errors).toMatch(/between 0 and 100/);
    expect(errors).toMatch(/Retention must be between/);
    expect(errors).toMatch(/end date can't be before the start date/);
    expect(validateJob("", { ...MANUAL, jobStatus: "Completed", percentComplete: "80" }).join(" ")).toMatch(/100% complete/);
    expect(validateJob("", { ...MANUAL, jobStatus: "Pending Kickoff", percentComplete: "10" }).join(" ")).toMatch(/hasn't started/);
    expect(validateJob("", { progressMethod: PROGRESS_COST }).join(" ")).toMatch(/needs an estimated cost/);
    expect(validateJob("", { progressMethod: PROGRESS_PHASES }).join(" ")).toMatch(/Track Phases on/);
    const badPhases = writeJobPhases([
      { id: "ph-1", name: "", budgetCost: "-1", percentComplete: "0" },
      { id: "ph-2", name: "A", budgetCost: "1", percentComplete: "101" },
      { id: "ph-3", name: "a", budgetCost: "1", percentComplete: "0" },
    ]);
    const phaseErrors = validateJob("", { ...MANUAL, trackPhases: "true", phases: badPhases }).join(" ");
    expect(phaseErrors).toMatch(/Phase 1 needs a name/);
    expect(phaseErrors).toMatch(/budgeted cost must be an amount/);
    expect(phaseErrors).toMatch(/percent complete must be between/);
    expect(phaseErrors).toMatch(/Two phases are called "a"/);
    expect(validateJob("₦1,000,000", { ...MANUAL, jobStatus: "Completed", percentComplete: "100" })).toEqual([]);
  });

  it("offers active jobs, only the customer's own on customer documents, and checks the tag on save", () => {
    const records = [
      job({ id: "j1", code: "JOB-1", details: { forCustomerId: "cus-a", forCustomer: "Alpha" } }),
      job({ id: "j2", code: "JOB-2" }),
      job({ id: "j3", code: "JOB-3", isActive: false }),
      job({ id: "j4", code: "JOB-4", details: { forCustomerId: "cus-b", trackPhases: "true", phases: PHASES } }),
    ];
    expect(jobChoicesFor(records, "sales-invoicing", "cus-a").map((j) => j.code)).toEqual(["JOB-1", "JOB-2"]);
    expect(jobChoicesFor(records, "bills", "ven-x").map((j) => j.code)).toEqual(["JOB-1", "JOB-2", "JOB-4"]);
    expect(transactionJobIssue({ typeId: "sales-invoicing", counterpartyId: "cus-b", details: { jobId: "j1" } }, records)).toMatch(/for Alpha/);
    expect(transactionJobIssue({ typeId: "bills", details: { jobId: "j4", jobPhaseId: "ph-9" } }, records)).toMatch(/isn't one of JOB-4's phases/);
    expect(transactionJobIssue({ typeId: "bills", details: { jobId: "gone" } }, records)).toMatch(/no longer exists/);
    expect(transactionJobIssue({ typeId: "bills", details: { jobId: "j4", jobPhaseId: "ph-2" } }, records)).toBeNull();
  });
});

describe("job costing against the posted books", () => {
  it("counts posted (not draft) tagged journals and shows them in the Job Profitability report", () => {
    upsertAdminRecord(job({ details: { forCustomer: "Alpha Ltd" } }));
    upsertTransaction(journal("jv-cost", "5010 Cost of Goods Sold (COGS)", "1105 Cash in Hand", 200_000, { jobId: "job-t" }) as never);
    upsertTransaction(journal("jv-bill", "1105 Cash in Hand", "4010 Sales Revenue", 300_000, { jobId: "job-t" }) as never);
    upsertTransaction(
      journal("jv-draft", "5010 Cost of Goods Sold (COGS)", "1105 Cash in Hand", 9_000_000, { jobId: "job-t" }, "Draft") as never,
    );
    const actuals = jobActuals(
      "job-t",
      ["jv-cost", "jv-bill", "jv-draft"].map((id) => ({ id, details: { jobId: "job-t" } })),
      postedLedgerMovements(),
      loadAdminRecords(),
    );
    expect([actuals.cost, actuals.revenue]).toEqual([200_000, 300_000]);

    const report = REPORTS_CATALOG.find((r) => r.id === "job-profitability")!;
    const row = report.generateRows().rows.find((r) => r.id === "job-t")!;
    // 200k of 800k estimated = 25% of a ₦1m contract earned; 300k billed → 50k contract liability.
    expect(row.values).toMatchObject({
      client: "Lekki Fitout · Alpha Ltd",
      contractSum: 1_000_000,
      progress: "25.0%",
      earned: 250_000,
      billed: 300_000,
      contractBalance: -50_000,
      actualCosts: 200_000,
      grossMargin: 50_000,
      marginPct: "20.0%",
    });
  });
});

describe("job editor", () => {
  it("starts blank, links a customer, won't save a bad job, and saves status and contract value", () => {
    upsertAdminRecord({ ...job(), id: "cus-z", module: "customers", name: "Zeta Homes", code: "CUS-900", details: {} });
    render(<AdminRecordEditorWorkspace mode="create" moduleId="jobs" />);
    expect((screen.getByLabelText("Estimated Revenue (₦)") as HTMLInputElement).value).toBe("");
    expect(document.getElementById("editor-category")?.textContent).toBe("In Progress");

    fireEvent.change(screen.getByPlaceholderText("Enter project / job name"), { target: { value: "Lekki Fitout" } });
    fireEvent.change(screen.getByLabelText("For Customer"), { target: { value: "cus-z" } });
    fireEvent.change(document.getElementById("editor-balance-amount")!, { target: { value: "-abc" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Project \/ Job/i }));
    const alert = screen.getByRole("alert").textContent ?? "";
    expect(alert).toMatch(/Contract value must be an amount/);
    expect(alert).toMatch(/needs an estimated cost/);
    expect(loadAdminRecords().some((r) => r.name === "Lekki Fitout")).toBe(false);

    fireEvent.change(document.getElementById("editor-balance-amount")!, { target: { value: "2,000,000" } });
    fireEvent.change(screen.getByLabelText("Estimated Cost (₦)"), { target: { value: "1500000" } });
    fireEvent.change(screen.getByLabelText("Job Status"), { target: { value: "On Hold" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Project \/ Job/i }));
    const saved = loadAdminRecords().find((r) => r.name === "Lekki Fitout");
    expect(saved?.primaryMetricValue).toBe("₦2,000,000.00");
    expect(saved?.category).toBe("On Hold");
    expect(saved?.details).toMatchObject({ forCustomer: "Zeta Homes", forCustomerId: "cus-z", percentComplete: "0" });
  });

  it("shows a projected loss in the loss colour and flags an onerous contract", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="jobs" />);
    fireEvent.change(document.getElementById("editor-balance-amount")!, { target: { value: "1000" } });
    fireEvent.click(screen.getAllByRole("button", { name: /Full Creation/i })[0]!);
    fireEvent.click(screen.getByText("Estimated Expenses & Revenue"));
    fireEvent.change(screen.getByLabelText("Estimated Revenue (₦)"), { target: { value: "1000" } });
    fireEvent.change(screen.getByLabelText("Estimated Cost (₦)"), { target: { value: "1500" } });
    fireEvent.click(screen.getByText("General & Site"));
    const margin = screen.getByTestId("job-projected-margin");
    expect(margin.className).toMatch(/text-moneyOut/);
    expect(margin.textContent).toMatch(/\(₦500(\.00)?\)/);
    expect(screen.getByTestId("job-onerous").textContent).toMatch(/IAS 37/);
  });

  it("tracks phases: the estimated cost becomes the phase total", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="jobs" />);
    fireEvent.click(screen.getAllByRole("button", { name: /Full Creation/i })[0]!);
    fireEvent.click(screen.getByRole("switch", { name: "Use phases to track job" }));
    fireEvent.click(screen.getByText("Estimated Expenses & Revenue"));
    fireEvent.click(screen.getByRole("button", { name: /Add phase/i }));
    fireEvent.change(screen.getByLabelText("Phase 1 budgeted cost"), { target: { value: "250000" } });
    fireEvent.click(screen.getByRole("button", { name: /Add phase/i }));
    fireEvent.change(screen.getByLabelText("Phase 2 budgeted cost"), { target: { value: "150000" } });
    expect(screen.getByTestId("job-phase-total").textContent).toBe("₦400,000.00");
    expect(screen.getByLabelText("Estimated Cost (₦)").textContent).toBe("₦400,000.00");
  });

  it("won't remove a job that has tagged transactions", () => {
    upsertAdminRecord(job());
    upsertTransaction(journal("jv-1", "5010 Cost of Goods Sold (COGS)", "1105 Cash in Hand", 1000, { jobId: "job-t" }) as never);
    render(<AdminRecordEditorWorkspace mode="edit" moduleId="jobs" recordId="job-t" />);
    fireEvent.click(screen.getByRole("button", { name: /Remove Record/i }));
    expect(screen.getByRole("alertdialog").textContent).toMatch(/1 posted transaction/);
  });
});

describe("job picker on transactions", () => {
  it("lets a bill be tagged to a job and phase", () => {
    upsertAdminRecord(job({ details: { trackPhases: "true", phases: PHASES } }));
    render(<TransactionRecordEditorWorkspace mode="create" typeId="bills" />);
    fireEvent.change(screen.getByLabelText("Job / Project"), { target: { value: "job-t" } });
    const phase = screen.getByLabelText("Job Phase") as HTMLSelectElement;
    expect([...phase.options].map((o) => o.text)).toEqual(["No particular phase", "Foundations", "Fit-out"]);
  });
});
