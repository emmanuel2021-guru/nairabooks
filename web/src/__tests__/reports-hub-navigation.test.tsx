import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextRequest } from "next/server";
import { GET as getFrcnReport } from "@/app/api/ledger/reports/frcn/route";
import { FrcnReportsDashboard } from "@/components/FrcnReportsDashboard";
import { TopNavCapsule } from "@/components/TopNavCapsule";
import { WorkspaceModeProvider } from "@/state/workspace-mode";
import type { FiscalPeriod, FrcnFinancialStatementPackage } from "@/types/ledger";

const PERIOD: FiscalPeriod = {
  id: "22222222-2222-4222-8222-222222220002",
  label: "FY2026",
  startDate: "2026-01-01",
  endDate: "2026-12-31",
  status: "OPEN",
  camaCertification: null,
};

async function loadPackage(): Promise<FrcnFinancialStatementPackage> {
  const res = await getFrcnReport(
    new NextRequest(`http://localhost:3000/api/ledger/reports/frcn?fiscalPeriodId=${PERIOD.id}`),
  );
  return (await res.json()) as FrcnFinancialStatementPackage;
}

function renderReports(pkg: FrcnFinancialStatementPackage, defaultReportId: string | null = null) {
  return render(
    <WorkspaceModeProvider>
      <TopNavCapsule activeTab="reports" />
      <main id="main-content">
        <FrcnReportsDashboard periods={[PERIOD]} initialPackage={pkg} defaultReportId={defaultReportId} />
      </main>
    </WorkspaceModeProvider>,
  );
}

describe("Reports hub navigation", () => {
  beforeEach(() => {
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    window.localStorage.clear();
    window.history.replaceState(null, "", "/reports");
  });
  afterEach(() => vi.restoreAllMocks());

  it("opens a report at ?report=<id>, shows a breadcrumb, scrolls to top, and Back returns to the catalog", async () => {
    const user = userEvent.setup();
    renderReports(await loadPackage());

    await user.click(screen.getByRole("button", { name: "Statement of Financial Position (Balance Sheet)" }));

    expect(window.location.search).toBe("?report=balance-sheet");
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 0 });
    const crumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumb).getByText(/Statement of Financial Position/)).toHaveAttribute("aria-current", "page");
    // The footer names the fiscal year, not the period's internal id.
    expect(screen.getByText("Period: FY2026")).toBeInTheDocument();
    expect(screen.queryByText(`Period: ${PERIOD.id}`)).not.toBeInTheDocument();

    // Browser Back
    act(() => {
      window.history.back();
    });
    expect(
      await screen.findByRole("heading", { level: 1, name: /Financial & Operational Reports/i }),
    ).toBeInTheDocument();
    expect(window.location.search).toBe("");
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();
  });

  it("the top-bar crumb returns to the catalog and the report shows up under Recently opened", async () => {
    const user = userEvent.setup();
    renderReports(await loadPackage());
    expect(screen.queryByRole("heading", { name: /Recently opened/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Payroll Register & Statutory Remittance" }));
    const crumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    await user.click(within(crumb).getByRole("button", { name: "Reports" }));

    const recentHeading = await screen.findByRole("heading", { name: /Recently opened/i });
    const recent = recentHeading.closest("section")!;
    expect(
      within(recent).getByRole("button", { name: /Payroll Register & Statutory Remittance/ }),
    ).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem("nb.reports.recent.v1")!)).toEqual(["payroll-register"]);
  });

  it("lands directly on a shared report link", async () => {
    window.history.replaceState(null, "", "/reports?report=aged-payables");
    renderReports(await loadPackage(), "aged-payables");
    expect(screen.getByRole("heading", { level: 1, name: /Aged Payables Schedule/ })).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole("button", { name: /Back to All Reports/i }));
    expect(screen.getByRole("heading", { level: 1, name: /Financial & Operational Reports/i })).toBeInTheDocument();
    expect(window.location.search).toBe("");
  });

  it("ignores an unknown ?report= id", async () => {
    renderReports(await loadPackage(), "not-a-report");
    expect(screen.getByRole("heading", { level: 1, name: /Financial & Operational Reports/i })).toBeInTheDocument();
  });

  it("search uses the real report count, '/' focuses it, and no matches offers a clear button", async () => {
    const user = userEvent.setup();
    renderReports(await loadPackage());
    const search = screen.getByRole("searchbox", { name: /Search reports/i });
    expect(search).toHaveAttribute("placeholder", "Search 16 reports by name or keyword");

    await user.keyboard("/");
    expect(search).toHaveFocus();

    await user.type(search, "zzzz-nothing");
    expect(screen.getByText(/No reports match/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Clear search/i }));
    expect(search).toHaveValue("");
    expect(screen.getByRole("heading", { level: 2, name: "Financial statements" })).toBeInTheDocument();
  });

  it("each card shows a live figure from the books", async () => {
    renderReports(await loadPackage());
    const card = (await screen.findByRole("button", { name: "Statement of Financial Position (Balance Sheet)" })).closest("li")!;
    await waitFor(() => expect(within(card).getByText("Total Assets")).toBeInTheDocument());
  });
});
