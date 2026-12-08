"use client";

import React, { useId, useState, useTransition } from "react";
import Link from "next/link";
import { DashboardPageHeader } from "@/components/workspace/DashboardKit";
import { Badge } from "@/components/ui/badge";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  Layers,
  Receipt,
  Scale,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { useWorkspaceMode } from "@/state/workspace-mode";
import type {
  FiscalPeriod,
  FrcnFinancialStatementPackage,
  MutationError,
} from "@/types/ledger";
import {
  getReportDefinition,
  getReportsByCategory,
  REPORT_CATEGORIES,
  REPORTS_CATALOG,
  type ReportCategoryKey,
  type ReportDefinition,
} from "./reports-data";
import { ReportIconBadge } from "./ReportIconBadge";
import { ReportViewer } from "./ReportViewer";
import { FrcnAnnualReportModal } from "./FrcnAnnualReportModal";
import { exportFrcnPackageToExcel } from "@/lib/excel-export";
import type { CompanyProfile } from "@/lib/company-profile";

interface ReportsHubWorkspaceProps {
  readonly periods: readonly FiscalPeriod[];
  readonly initialPackage: FrcnFinancialStatementPackage;
  readonly defaultReportId?: string | null;
  readonly workspaceName?: string;
  readonly workspaceRc?: string;
  readonly company?: CompanyProfile;
}

/** "935000.00" -> "₦935,000.00" for the page summary line. */
function formatNairaSummary(amount: string): string {
  const n = Number(amount);
  if (!Number.isFinite(n)) return `₦${amount}`;
  const sign = n < 0 ? "-" : "";
  return `${sign}₦${Math.abs(n).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatLedgerTotal(value: number | string): string {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n)
    ? n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : String(value);
}

export function ReportsHubWorkspace({
  periods,
  initialPackage,
  defaultReportId = null,
  workspaceName = "Lagos Trading & Hospitality Ltd",
  workspaceRc = "RC 1482910",
  company,
}: ReportsHubWorkspaceProps) {
  const { mode } = useWorkspaceMode();
  const prefersReduced = useReducedMotion();
  const catalogSearchId = useId();

  // State
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>(
    initialPackage.fiscalPeriodId,
  );
  const [pkg, setPkg] = useState<FrcnFinancialStatementPackage>(initialPackage);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Active Report State (null = browse catalog, string = viewing that report)
  const [activeReportId, setActiveReportId] = useState<string | null>(defaultReportId);

  // 1-Click FRCN Annual Report Modal State
  const [isFrcnModalOpen, setIsFrcnModalOpen] = useState(false);

  // Catalog Filters
  const [selectedCategory, setSelectedCategory] = useState<ReportCategoryKey | "all">(
    "all",
  );
  const [catalogSearch, setCatalogSearch] = useState("");

  const handlePeriodChange = (periodId: string) => {
    setSelectedPeriodId(periodId);
    setErrorMsg(null);
    startTransition(async () => {
      try {
        const res = await fetch(
          `/api/ledger/reports/frcn?fiscalPeriodId=${encodeURIComponent(periodId)}`,
        );
        const body = (await res.json()) as
          | FrcnFinancialStatementPackage
          | MutationError;
        if (!res.ok || !("trialBalance" in body)) {
          setErrorMsg(
            "message" in body ? body.message : "Could not load FRCN statements.",
          );
          return;
        }
        setPkg(body);
      } catch {
        setErrorMsg("Network error while loading FRCN statements.");
      }
    });
  };

  const activeReport = activeReportId ? getReportDefinition(activeReportId) : null;

  // Filter catalog reports
  const displayedCatalogReports = REPORTS_CATALOG.filter((report) => {
    if (selectedCategory !== "all" && report.category !== selectedCategory) {
      return false;
    }
    if (catalogSearch.trim()) {
      const q = catalogSearch.toLowerCase();
      const matchTitle = report.title.toLowerCase().includes(q);
      const matchSummary = report.summary.toLowerCase().includes(q);
      const matchTags = report.tags.some((t) => t.toLowerCase().includes(q));
      const matchStandard = report.statutoryStandard.toLowerCase().includes(q);
      return matchTitle || matchSummary || matchTags || matchStandard;
    }
    return true;
  });

  const activePeriodLabel =
    periods.find((p) => p.id === selectedPeriodId)?.label ?? "FY2026";

  const handleExportFullExcel = () => {
    exportFrcnPackageToExcel(
      pkg,
      activePeriodLabel,
      company?.legalName || workspaceName,
      company?.signatories,
    );
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 pb-sticky-clearance sm:px-6 sm:py-10 lg:px-10">
      {/* Global Error Banner */}
      {errorMsg && (
        <div
          role="alert"
          className="rounded-2xl border border-destructive/30 bg-destructiveSoft p-4 text-xs font-semibold text-destructiveSoftInk"
        >
          {errorMsg}
        </div>
      )}

      {/* VIEW MODE: If user clicked a report, render the interactive ReportViewer */}
      {activeReport ? (
        <ReportViewer
          report={activeReport}
          pkg={pkg}
          periods={periods}
          selectedPeriodId={selectedPeriodId}
          onPeriodChange={handlePeriodChange}
          isPending={isPending}
          onBack={() => setActiveReportId(null)}
          workspaceMode={mode}
          workspaceName={workspaceName}
          workspaceRc={workspaceRc}
          company={company}
        />
      ) : (
        /* CATALOG MODE: Browse 15 FRCN & IFRS Reports across 10 Pillars */
        <div className="space-y-6">
          {/* 1. Dashboard header: date, summary from the books, category tabs */}
          <DashboardPageHeader
            pageTitle="Financial & Operational Reports"
            summary={`${pkg.isBalanced ? "Your books balance" : "Your books are out of balance"} for ${pkg.fiscalPeriodLabel}: net profit ${formatNairaSummary(pkg.profitAndLoss.netProfitNgn)} and total assets ${formatNairaSummary(pkg.financialPosition.totalAssetsNgn)}.`}
            tabs={[
              { id: "all", label: `All Reports (${REPORTS_CATALOG.length})` },
              ...REPORT_CATEGORIES.map((cat) => ({
                id: cat.key,
                label: `${cat.shortLabel} (${getReportsByCategory(cat.key).length})`,
              })),
            ]}
            activeTab={selectedCategory}
            onTabChange={(id) => setSelectedCategory(id as ReportCategoryKey | "all")}
            tabsLabel="Report Categories"
            tabPanelId="reports-catalog-panel"
            actions={
              <div className="flex flex-wrap items-center gap-2">
              <Badge variant="emerald">FRCN &amp; IFRS Compliant Suite</Badge>
              <Link
                href="/tax"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderSubtle px-4 text-sm font-medium text-ink transition-colors duration-nb-fast ease-nb-standard hover:bg-surfaceSubtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                <span>Nigerian Tax Rules &amp; NRS</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              </div>
            }
          />
          <p className="sr-only">
            {mode === "simple"
              ? "Simple Mode: clear summaries of what your business earned, owes and owns."
              : "Pro Mode: audit-ready IFRS statements, aging schedules, registers and CAMA Section 405 verification."}
          </p>

          {/* 2. FRCN Statutory Equilibrium & 1-Click Annual Report Generator Banner */}
          <div className="rounded-2xl border border-borderSubtle bg-surface p-5 shadow-card sm:p-6">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-start gap-3.5">
                <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-surfaceSubtle text-ink">
                  <Scale className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-semibold text-ink">
                      Statutory Equilibrium &amp; CAMA 405
                    </span>
                    <span
                      data-testid="frcn-balance-status"
                      aria-live="polite"
                      className="inline-flex items-center gap-1 rounded-full bg-positiveSoft px-2.5 py-0.5 text-xs font-medium text-positiveSoftInk"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      {pkg.isBalanced ? "Balanced (0.00 variance)" : "Unbalanced"}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-mutedInk">
                    Double-entry verified: Total Debits{" "}
                    <strong className="font-semibold text-ink tabular-nums">₦{formatLedgerTotal(pkg.totalDebitsNgn)}</strong> · Total Credits{" "}
                    <strong className="font-semibold text-ink tabular-nums">₦{formatLedgerTotal(pkg.totalCreditsNgn)}</strong>
                  </p>
                  {mode === "pro" && (
                    <p className="mt-1 tabular-nums text-xs text-mutedInk truncate max-w-xl">
                      SHA-256 CAMA Sec 405 Digest: <span className="font-semibold text-ink">{pkg.snapshotHash}</span>
                    </p>
                  )}
                </div>
              </div>

              {/* 1-Click Generation & Excel Actions */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsFrcnModalOpen(true)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primaryHover"
                >
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span>Generate FRCN Compliant Annual Report</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportFullExcel}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderSubtle px-4 text-sm font-medium text-ink transition-colors hover:bg-surfaceSubtle"
                >
                  <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                  <span>Export Excel (.xlsx)</span>
                </button>
              </div>
            </div>
          </div>

          {/* 3. Spotlight: Five Core Nigerian Statutory Reports */}
          <div className="rounded-2xl border border-borderSubtle bg-surface p-5 shadow-card">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-mutedInk" aria-hidden="true" />
                <h2 className="text-lg font-semibold text-ink">
                  Featured Statutory &amp; Executive Statements
                </h2>
              </div>
              <span className="text-sm text-mutedInk">
                Instant drilldown into verified ledger figures
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {[
                {
                  id: "trial-balance",
                  title: "General Ledger Trial Balance",
                  subtitle: pkg.isBalanced ? "Balanced (0.00)" : "Check Entries",
                  iconKey: "scale",
                  tintBg: "#E6F5ED",
                  tintText: "#006838",
                },
                {
                  id: "income-statement",
                  title: "Profit & Loss (Income Stmnt)",
                  subtitle: `Net: ₦${formatLedgerTotal(pkg.profitAndLoss.netProfitNgn)}`,
                  iconKey: "file-spreadsheet",
                  tintBg: "#EAF3FC",
                  tintText: "#0F4C81",
                },
                {
                  id: "balance-sheet",
                  title: "Balance Sheet (Financial Pos.)",
                  subtitle: `Assets: ₦${formatLedgerTotal(pkg.financialPosition.totalAssetsNgn)}`,
                  iconKey: "banknote",
                  tintBg: "#FDF2E9",
                  tintText: "#C25E00",
                },
                {
                  id: "value-added",
                  title: "FRCN Statement of Value Added",
                  subtitle: "Statutory Wealth Share",
                  iconKey: "receipt",
                  tintBg: "#F3E8FF",
                  tintText: "#6B21A8",
                },
                {
                  id: "five-year-summary",
                  title: "FRCN Five-Year Summary",
                  subtitle: "Historical Growth Trends",
                  iconKey: "book-open",
                  tintBg: "#FEF9C3",
                  tintText: "#854D0E",
                },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveReportId(item.id)}
                  className="group flex flex-col justify-between rounded-xl bg-surfaceAlt p-4 text-left transition-colors hover:bg-surfaceSubtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                >
                  <div className="flex items-start justify-between">
                    <ReportIconBadge
                      iconKey={item.iconKey}
                      tintBg={item.tintBg}
                      tintText={item.tintText}
                      size="sm"
                    />
                    <ChevronRight className="h-4 w-4 text-mutedInk transition group-hover:translate-x-0.5 " />
                  </div>
                  <div className="mt-3">
                    <p className="text-sm font-semibold text-ink">
                      {item.title}
                    </p>
                    <p className="mt-0.5 tabular-nums text-sm text-mutedInk">
                      {item.subtitle}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* 4. Search & 10 Category Switcher Bar */}
          <div className="space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              {/* Search Bar */}
              <div className="relative flex-1 max-w-md">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-mutedInk"
                  aria-hidden="true"
                />
                <input
                  id={catalogSearchId}
                  type="search"
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  placeholder="Search 15 reports by title, keyword, standard..."
                  className="min-h-[44px] w-full rounded-full border border-borderSubtle bg-surface pl-10 pr-4 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none"
                />
              </div>

              {/* Counter */}
              <p className="text-xs font-semibold text-mutedInk">
                Showing{" "}
                <span className="font-semibold text-ink">
                  {displayedCatalogReports.length}
                </span>{" "}
                of {REPORTS_CATALOG.length} reports
              </p>
            </div>

          </div>

          {/* 5. Catalog Reports Grid */}
          <div id="reports-catalog-panel" role="tabpanel" aria-label="Reports in this category" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {displayedCatalogReports.map((rep) => {
              const cat =
                REPORT_CATEGORIES.find((c) => c.key === rep.category) ??
                REPORT_CATEGORIES[0]!;

              return (
                <div
                  key={rep.id}
                  className="flex flex-col justify-between rounded-2xl border border-borderSubtle bg-surface p-5 shadow-card"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <ReportIconBadge
                        iconKey={cat.iconKey}
                        tintBg={cat.tintBg}
                        tintText={cat.tintText}
                        size="md"
                      />
                      <span
                       
                        className="rounded-full bg-surfaceSubtle px-2.5 py-0.5 text-xs font-medium text-mutedInk"
                      >
                        {cat.shortLabel}
                      </span>
                    </div>

                    <h3 className="mt-4 text-[15px] font-semibold text-ink">
                      {rep.title}
                    </h3>
                    <p className="mt-0.5 text-sm text-mutedInk">
                      Standard: {rep.statutoryStandard}
                    </p>
                    <p className="mt-2 line-clamp-2 text-sm text-mutedInk">
                      {rep.summary}
                    </p>
                  </div>

                  <div className="mt-4 border-t border-borderSubtle pt-3">
                    <div className="mb-3 flex flex-wrap gap-1">
                      {rep.tags.slice(0, 3).map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full bg-surfaceAlt px-2 py-0.5 text-xs font-medium text-mutedInk"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => setActiveReportId(rep.id)}
                      aria-label={`View & Customize Report: ${rep.title}`}
                      className="-ml-3 inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3 text-sm font-medium text-ink transition-colors hover:bg-surfaceSubtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                    >
                      <span>Open report</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 1-Click FRCN Compliant Annual Report Modal */}
      <FrcnAnnualReportModal
        isOpen={isFrcnModalOpen}
        onClose={() => setIsFrcnModalOpen(false)}
        periods={periods}
        currentPackage={pkg}
        selectedPeriodId={selectedPeriodId}
        onYearSelect={handlePeriodChange}
        workspaceName={workspaceName}
        workspaceRc={workspaceRc}
        company={company}
      />
    </div>
  );
}
