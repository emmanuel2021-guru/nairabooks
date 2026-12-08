/**
 * Fiscal years from the sign-up choice, next years opened automatically, and the
 * year-end close that locks a year and carries its profit into Retained Earnings.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  changeFiscalYearStatusViaBff,
  getLocalAuthState,
  registerWorkspaceAccountViaBff,
  type AuthorizedActorContext,
} from "@/lib/auth-bff";
import {
  fetchChartOfAccounts,
  fetchFiscalPeriods,
  fetchFrcnPackage,
  postJournalVoucherViaBff,
} from "@/lib/bff-client";
import type { FiscalPeriod, FrcnFinancialStatementPackage } from "@/types/ledger";

// "Today" is mid-January 2027: FY2026 has ended and can be closed.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-15T10:00:00Z"));
});
afterAll(() => {
  vi.useRealTimers();
});

function register(extra: Record<string, unknown> = {}): { workspaceId: string; userId: string } {
  const res = registerWorkspaceAccountViaBff(
    JSON.stringify({
      fullName: "Kemi Owner",
      email: `fy-${Math.random().toString(36).slice(2)}@co.ng`,
      password: "Owner#2027pass",
      workspaceName: "Kemi Foods Ltd",
      businessType: "RETAIL_ECOMMERCE",
      ...extra,
    }),
  );
  expect(res.status).toBe(201);
  const body = res.body as { workspace: { id: string }; user: { id: string } };
  return { workspaceId: body.workspace.id, userId: body.user.id };
}

function ownerCtx(workspaceId: string, userId: string): AuthorizedActorContext {
  return {
    userId,
    email: "owner@co.ng",
    fullName: "Kemi Owner",
    workspaceId,
    role: "OWNER_MANAGING_DIRECTOR",
    permissions: ["LEDGER_READ", "LEDGER_POST", "LEDGER_PERIOD_CLOSE"],
    isAuthenticatedCookie: true,
  };
}

let seq = 0;
async function postEntry(
  workspaceId: string,
  date: string,
  debitCode: string,
  creditCode: string,
  amount: string,
) {
  const chart = await fetchChartOfAccounts(workspaceId);
  const id = (code: string) => chart.find((a) => a.code === code)!.id;
  seq += 1;
  return postJournalVoucherViaBff(
    JSON.stringify({
      idempotencyKey: `fy-test-${seq}`,
      postingDate: date,
      reference: `FY-${seq}`,
      sourceModule: "GENERAL_LEDGER",
      lines: [
        { accountId: id(debitCode), debitAmount: amount, creditAmount: "0.00" },
        { accountId: id(creditCode), debitAmount: "0.00", creditAmount: amount },
      ],
    }),
    workspaceId,
  );
}

async function report(workspaceId: string, label: string): Promise<FrcnFinancialStatementPackage> {
  const period = (await fetchFiscalPeriods(workspaceId)).find((p) => p.label === label)!;
  const res = await fetchFrcnPackage(period.id, workspaceId);
  expect(res.status).toBe(200);
  return res.body as FrcnFinancialStatementPackage;
}

function tbNet(pkg: FrcnFinancialStatementPackage, code: string): number {
  const row = pkg.trialBalance.find((r) => r.accountCode === code);
  return row ? Number(row.debitBalanceNgn) - Number(row.creditBalanceNgn) : 0;
}

describe("fiscal years follow the sign-up choice", () => {
  it("a July-start company gets July–June years and nothing before its books start", async () => {
    const { workspaceId } = register({ fiscalStartMonth: "July", fiscalYear: 2026 });
    const periods = await fetchFiscalPeriods(workspaceId);
    expect(periods.map((p) => [p.label, p.startDate, p.endDate, p.status])).toEqual([
      ["FY2026/27", "2026-07-01", "2027-06-30", "OPEN"],
    ]);

    const early = await postEntry(workspaceId, "2026-06-30", "1010", "3010", "1000.00");
    expect(early.status).toBe(400);
    expect((early.body as { message: string }).message).toMatch(/books start on 2026-07-01/);
  });

  it("a calendar-year company starts with its own years, not the demo company's FY2025", async () => {
    const { workspaceId } = register();
    const periods = await fetchFiscalPeriods(workspaceId);
    expect(periods.map((p) => p.label)).toEqual(["FY2026", "FY2027"]);
    expect(periods.every((p) => p.status === "OPEN" && p.camaCertification === null)).toBe(true);
  });

  it("opens the next year automatically, but refuses dates more than a year ahead", async () => {
    const { workspaceId } = register();
    expect((await postEntry(workspaceId, "2027-03-01", "1010", "3010", "500.00")).status).toBe(201);
    const ok = await postEntry(workspaceId, "2028-01-10", "1010", "3010", "500.00");
    expect(ok.status).toBe(201);
    expect((await fetchFiscalPeriods(workspaceId)).map((p) => p.label)).toEqual([
      "FY2026",
      "FY2027",
      "FY2028",
    ]);
    const tooFar = await postEntry(workspaceId, "2029-02-01", "1010", "3010", "500.00");
    expect(tooFar.status).toBe(400);
    expect((tooFar.body as { message: string }).message).toMatch(/more than a year ahead/);
  });
});

describe("year-end close", () => {
  let workspaceId = "";
  let userId = "";
  let fy2026: FiscalPeriod;
  let fy2027: FiscalPeriod;

  beforeAll(async () => {
    ({ workspaceId, userId } = register());
    // FY2026: capital 1,000,000; sales 400,000; expenses 150,000 → profit 250,000.
    expect((await postEntry(workspaceId, "2026-02-01", "1010", "3010", "1000000.00")).status).toBe(201);
    expect((await postEntry(workspaceId, "2026-05-10", "1010", "4010", "400000.00")).status).toBe(201);
    expect((await postEntry(workspaceId, "2026-09-20", "5010", "1010", "150000.00")).status).toBe(201);
    // FY2027: sales 80,000.
    expect((await postEntry(workspaceId, "2027-01-05", "1010", "4010", "80000.00")).status).toBe(201);
    const periods = await fetchFiscalPeriods(workspaceId);
    fy2026 = periods.find((p) => p.label === "FY2026")!;
    fy2027 = periods.find((p) => p.label === "FY2027")!;
  });

  it("carries earlier years' profit into Retained Earnings in the next year's reports", async () => {
    const next = await report(workspaceId, "FY2027");
    expect(tbNet(next, "1010")).toBe(1_330_000); // bank carries over: 1,000,000 + 400,000 - 150,000 + 80,000
    expect(tbNet(next, "3100")).toBe(-250_000); // FY2026 profit brought forward
    expect(tbNet(next, "4010")).toBe(-80_000); // only FY2027 sales
    expect(tbNet(next, "5010")).toBe(0);
    expect(next.totalDebitsNgn).toBe(next.totalCreditsNgn);
    expect(next.profitAndLoss.netProfitNgn).toBe("80000.00");
    expect(next.financialPosition.retainedAndCurrentEarningsNgn).toBe("80000.00");
    expect(next.financialPosition.equityLines.find((l) => l.accountCode === "3100")?.amountNgn).toBe(
      "250000.00",
    );
    expect(next.financialPosition.totalEquityNgn).toBe("1330000.00");
    expect(next.isBalanced).toBe(true);
  });

  it("only an Owner or Accountant can close a year", async () => {
    const res = await changeFiscalYearStatusViaBff(
      { ...ownerCtx(workspaceId, userId), role: "BOOKKEEPER", permissions: ["LEDGER_READ", "LEDGER_POST"] },
      JSON.stringify({ periodId: fy2026.id, action: "close" }),
    );
    expect(res.status).toBe(403);
  });

  it("closes FY2026, locks its entries and logs the close", async () => {
    const res = await changeFiscalYearStatusViaBff(
      ownerCtx(workspaceId, userId),
      JSON.stringify({ periodId: fy2026.id, action: "close" }),
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      period: { label: "FY2026", status: "SOFT_LOCKED" },
      nextPeriod: { label: "FY2027", status: "OPEN" },
      netProfitNgn: "250000.00",
    });

    const late = await postEntry(workspaceId, "2026-12-20", "5010", "1010", "1000.00");
    expect(late.status).toBe(422);
    expect((late.body as { message: string }).message).toMatch(/FY2026 is closed/);
    expect((await postEntry(workspaceId, "2027-02-01", "5010", "1010", "1000.00")).status).toBe(201);

    // The closed year's own income statement keeps its figures.
    const closed = await report(workspaceId, "FY2026");
    expect(closed.profitAndLoss.netProfitNgn).toBe("250000.00");
    expect(closed.isBalanced).toBe(true);

    const events = getLocalAuthState().auditEvents.filter(
      (e) => e.workspaceId === workspaceId && e.action === "FISCAL_YEAR_CLOSED",
    );
    expect(events).toHaveLength(1);
    expect(events[0]!.entityId).toBe(fy2026.id);
  });

  it("refuses to close a year that has not ended", async () => {
    const res = await changeFiscalYearStatusViaBff(
      ownerCtx(workspaceId, userId),
      JSON.stringify({ periodId: fy2027.id, action: "close" }),
    );
    expect(res.status).toBe(409);
    expect((res.body as { message: string }).message).toMatch(/runs until 2027-12-31/);
  });

  it("refuses to close it twice, and reopens it so entries can be changed again", async () => {
    const again = await changeFiscalYearStatusViaBff(
      ownerCtx(workspaceId, userId),
      JSON.stringify({ periodId: fy2026.id, action: "close" }),
    );
    expect(again.status).toBe(409);

    const reopen = await changeFiscalYearStatusViaBff(
      ownerCtx(workspaceId, userId),
      JSON.stringify({ periodId: fy2026.id, action: "reopen" }),
    );
    expect(reopen.status).toBe(200);
    expect((reopen.body as { period: FiscalPeriod }).period.status).toBe("OPEN");
    expect((await postEntry(workspaceId, "2026-12-20", "5010", "1010", "1000.00")).status).toBe(201);
  });

  it("closes years in order", async () => {
    const { workspaceId: ws, userId: uid } = register();
    await postEntry(ws, "2028-01-03", "1010", "3010", "100.00"); // opens FY2028
    const periods = await fetchFiscalPeriods(ws);
    // FY2027 cannot be closed while FY2026 is still open (and FY2027 hasn't ended).
    const fy2028 = periods.find((p) => p.label === "FY2028")!;
    const res = await changeFiscalYearStatusViaBff(
      ownerCtx(ws, uid),
      JSON.stringify({ periodId: fy2028.id, action: "close" }),
    );
    expect(res.status).toBe(409);
    expect((res.body as { message: string }).message).toMatch(/Close FY2026 first/);
  });
});
