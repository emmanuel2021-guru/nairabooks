"use client";

import React, { useCallback, useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { DashboardPageHeader } from "@/components/workspace/DashboardKit";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useWorkspaceMode } from "@/state/workspace-mode";
import { setPageCrumb } from "@/state/page-crumb";
import type {
  FiscalPeriod,
  FrcnFinancialStatementPackage,
  MutationError,
} from "@/types/ledger";
import {
  getReportDefinition,
  REPORT_CATEGORIES,
  REPORTS_CATALOG,
  type ReportCategoryKey,
  type ReportDefinition,
} from "./reports-data";
import { ReportGlyph } from "./ReportIconBadge";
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

/** The ten report categories, folded into four groups people can scan at a glance. */
const REPORT_GROUPS: readonly {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly categories: readonly ReportCategoryKey[];
  /** Token colour class for the group's icons. */
  readonly tone: string;
}[] = [
  {
    id: "statements",
    label: "Financial statements",
    description: "What the business earned, owns and owes.",
    categories: ["financial-statements"],
    tone: "text-accentGreen",
  },
  {
    id: "parties",
    label: "Customers & vendors",
    description: "Who owes you, and who you owe.",
    categories: ["accounts-receivable", "accounts-payable"],
    tone: "text-accentBlue",
  },
  {
    id: "operations",
    label: "Operations",
    description: "Stock, payroll, bank, jobs and billable time.",
    categories: ["inventory", "payroll", "reconciliation", "job-costing", "time-expense"],
    tone: "text-highlight",
  },
  {
    id: "ledger",
    label: "Ledger & audit",
    description: "Journals, budgets and the audit trail.",
    categories: ["general-ledger", "company-audit"],
    tone: "text-accentYellow",
  },
];

type GroupFilter = (typeof REPORT_GROUPS)[number]["id"] | "all";

/** Which of a report's summary figures to show on its card (default: the first). */
const CARD_FIGURE_INDEX: Readonly<Record<string, number>> = {
  "trial-balance": 2,
};

const RECENT_REPORTS_KEY = "nb.reports.recent.v1";
const MAX_RECENT_REPORTS = 4;
const REPORT_PARAM = "report";

function isKnownReport(id: string | null | undefined): id is string {
  return !!id && REPORTS_CATALOG.some((r) => r.id === id);
}

function readRecentReports(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_REPORTS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string" && isKnownReport(id)) : [];
  } catch {
    return [];
  }
}

function writeRecentReports(ids: readonly string[]): void {
  try {
    window.localStorage.setItem(RECENT_REPORTS_KEY, JSON.stringify(ids));
  } catch {
    /* storage full or blocked: recents are a convenience only */
  }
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

function groupOf(report: ReportDefinition) {
  return REPORT_GROUPS.find((g) => g.categories.includes(report.category)) ?? REPORT_GROUPS[0]!;
}

function iconKeyOf(report: ReportDefinition): string {
  return REPORT_CATEGORIES.find((c) => c.key === report.category)?.iconKey ?? "bar-chart";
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
  const catalogSearchId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);

  // State
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>(
    initialPackage.fiscalPeriodId,
  );
  const [pkg, setPkg] = useState<FrcnFinancialStatementPackage>(initialPackage);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Active report (null = browse catalog). Mirrored in the URL as ?report=<id>.
  const [activeReportId, setActiveReportId] = useState<string | null>(
    isKnownReport(defaultReportId) ? defaultReportId : null,
  );
  /** True when the open report was pushed onto history by this page, so "back" can pop it. */
  const pushedReportRef = useRef(false);
  /** Catalog scroll position to return to after closing a report. */
  const catalogScrollRef = useRef(0);

  const [isFrcnModalOpen, setIsFrcnModalOpen] = useState(false);

  // Catalog filters
  const [selectedGroup, setSelectedGroup] = useState<GroupFilter>("all");
  const [catalogSearch, setCatalogSearch] = useState("");

  // Browser-scoped: read after mount.
  const [recentIds, setRecentIds] = useState<string[]>([]);
  useEffect(() => setRecentIds(readRecentReports()), []);

  // Live headline figure per report card; generated after mount because some reports read browser stores.
  const [cardFigures, setCardFigures] = useState<Record<string, { label: string; value: string }>>({});
  useEffect(() => {
    const next: Record<string, { label: string; value: string }> = {};
    for (const report of REPORTS_CATALOG) {
      try {
        const kpis = report.generateRows(pkg).summaryKpis;
        const kpi = kpis[CARD_FIGURE_INDEX[report.id] ?? 0] ?? kpis[0];
        if (kpi) next[report.id] = { label: kpi.label, value: kpi.value };
      } catch {
        /* a report that cannot summarise just shows no figure */
      }
    }
    setCardFigures(next);
  }, [pkg]);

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

  const openReport = useCallback((id: string) => {
    catalogScrollRef.current = window.scrollY;
    const url = new URL(window.location.href);
    url.searchParams.set(REPORT_PARAM, id);
    window.history.pushState(null, "", url);
    pushedReportRef.current = true;
    setActiveReportId(id);
    setRecentIds((prev) => {
      const next = [id, ...prev.filter((r) => r !== id)].slice(0, MAX_RECENT_REPORTS);
      writeRecentReports(next);
      return next;
    });
  }, []);

  const closeReport = useCallback(() => {
    if (pushedReportRef.current) {
      // Pop the entry we pushed so the browser Back button stays in step; popstate closes the report.
      pushedReportRef.current = false;
      window.history.back();
      return;
    }
    // Landed on a shared ?report= link: drop the param without adding a history entry.
    const url = new URL(window.location.href);
    url.searchParams.delete(REPORT_PARAM);
    window.history.replaceState(null, "", url);
    catalogScrollRef.current = 0;
    setActiveReportId(null);
  }, []);

  // Browser Back / Forward between the catalog and a report.
  useEffect(() => {
    const onPopState = () => {
      const id = new URLSearchParams(window.location.search).get(REPORT_PARAM);
      if (!isKnownReport(id)) pushedReportRef.current = false;
      setActiveReportId(isKnownReport(id) ? id : null);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // A report opens at its top; the catalog comes back where the user left it.
  useEffect(() => {
    window.scrollTo({ top: activeReportId ? 0 : catalogScrollRef.current });
  }, [activeReportId]);

  const activeReport = activeReportId ? getReportDefinition(activeReportId) : null;

  // Top-bar breadcrumb: "Reports › <report title>".
  useEffect(() => {
    if (!activeReport) return;
    setPageCrumb({ label: activeReport.title, onBack: closeReport });
    return () => setPageCrumb(null);
  }, [activeReport, closeReport]);

  // "/" jumps to the report search, unless the user is already typing somewhere.
  useEffect(() => {
    if (activeReportId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeReportId]);

  // Filter the catalog, then split it into the visible groups.
  const query = catalogSearch.trim().toLowerCase();
  const matchingReports = useMemo(
    () =>
      REPORTS_CATALOG.filter((report) => {
        if (!query) return true;
        return (
          report.title.toLowerCase().includes(query) ||
          report.summary.toLowerCase().includes(query) ||
          report.statutoryStandard.toLowerCase().includes(query) ||
          report.tags.some((t) => t.toLowerCase().includes(query))
        );
      }),
    [query],
  );
  const visibleSections = REPORT_GROUPS.filter(
    (g) => selectedGroup === "all" || g.id === selectedGroup,
  )
    .map((group) => ({
      group,
      reports: matchingReports.filter((r) => group.categories.includes(r.category)),
    }))
    .filter((section) => section.reports.length > 0);
  const shownCount = visibleSections.reduce((n, s) => n + s.reports.length, 0);

  const recentReports = recentIds
    .filter(isKnownReport)
    .map((id) => getReportDefinition(id));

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

      {activeReport ? (
        <ReportViewer
          report={activeReport}
          pkg={pkg}
          periods={periods}
          selectedPeriodId={selectedPeriodId}
          onPeriodChange={handlePeriodChange}
          isPending={isPending}
          onBack={closeReport}
          workspaceMode={mode}
          workspaceName={workspaceName}
          workspaceRc={workspaceRc}
          company={company}
        />
      ) : (
        <div className="space-y-6">
          {/* 1. Header: date and a one-line summary from the books */}
          <DashboardPageHeader
            pageTitle="Financial & Operational Reports"
            summary={`${pkg.isBalanced ? "Your books balance" : "Your books are out of balance"} for ${pkg.fiscalPeriodLabel}: net profit ${formatNairaSummary(pkg.profitAndLoss.netProfitNgn)} and total assets ${formatNairaSummary(pkg.financialPosition.totalAssetsNgn)}.`}
          />

          {/* 2. Slim balance strip with the year-end actions */}
          <div className="flex flex-col gap-3 rounded-2xl border border-borderSubtle bg-surface px-4 py-3 shadow-card sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
              <span
                data-testid="frcn-balance-status"
                aria-live="polite"
                className={
                  pkg.isBalanced
                    ? "inline-flex items-center gap-1.5 rounded-full bg-positiveSoft px-2.5 py-1 text-xs font-semibold text-positiveSoftInk"
                    : "inline-flex items-center gap-1.5 rounded-full bg-destructiveSoft px-2.5 py-1 text-xs font-semibold text-destructiveSoftInk"
                }
              >
                {pkg.isBalanced ? (
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {pkg.isBalanced ? "Balanced" : "Unbalanced"}
              </span>
              <p className="text-sm text-mutedInk">
                Debits{" "}
                <strong className="font-semibold text-ink tabular-nums">₦{formatLedgerTotal(pkg.totalDebitsNgn)}</strong>
                {pkg.isBalanced ? " = " : " ≠ "}
                Credits{" "}
                <strong className="font-semibold text-ink tabular-nums">₦{formatLedgerTotal(pkg.totalCreditsNgn)}</strong>
              </p>
              {mode === "pro" && (
                <p className="max-w-xs truncate text-xs tabular-nums text-mutedInk" title={pkg.snapshotHash}>
                  SHA-256 CAMA Sec 405 digest: <span className="font-semibold text-ink">{pkg.snapshotHash}</span>
                </p>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportFullExcel}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-borderSubtle px-4 text-sm font-medium text-ink transition-colors hover:bg-surfaceSubtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                <span>Export Excel (.xlsx)</span>
              </button>
              <button
                type="button"
                onClick={() => setIsFrcnModalOpen(true)}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primaryHover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                <span>Generate annual report</span>
              </button>
            </div>
          </div>

          {/* 3. Recently opened reports (stored in this browser) */}
          {recentReports.length > 0 && (
            <section aria-labelledby="reports-recent-heading" className="space-y-3">
              <h2
                id="reports-recent-heading"
                className="flex items-center gap-2 text-sm font-semibold text-mutedInk"
              >
                <Clock className="h-4 w-4" aria-hidden="true" />
                Recently opened
              </h2>
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {recentReports.map((rep) => (
                  <li key={rep.id}>
                    <button
                      type="button"
                      onClick={() => openReport(rep.id)}
                      className="group flex w-full items-center gap-3 rounded-xl bg-surfaceAlt px-3.5 py-3 text-left transition-colors hover:bg-surfaceSubtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                    >
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface ${groupOf(rep).tone}`}
                      >
                        <ReportGlyph iconKey={iconKeyOf(rep)} className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-ink">{rep.title}</span>
                        {cardFigures[rep.id] && (
                          <span className="block truncate text-xs tabular-nums text-mutedInk">
                            {cardFigures[rep.id]!.value}
                          </span>
                        )}
                      </span>
                      <ArrowRight
                        className="h-4 w-4 shrink-0 text-mutedInk transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* 4. Sticky search + group filter bar */}
          <div className="sticky top-16 z-20 -mx-4 border-b border-borderSubtle bg-canvas/90 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
              <div className="relative w-full lg:w-72 lg:shrink-0">
                <label htmlFor={catalogSearchId} className="sr-only">
                  Search reports
                </label>
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-mutedInk"
                  aria-hidden="true"
                />
                <input
                  ref={searchInputRef}
                  id={catalogSearchId}
                  type="search"
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  placeholder={`Search ${REPORTS_CATALOG.length} reports by name or keyword`}
                  aria-keyshortcuts="/"
                  className="min-h-[44px] w-full rounded-full border border-borderSubtle bg-surface pl-10 pr-10 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none"
                />
                <kbd
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3.5 top-1/2 hidden -translate-y-1/2 rounded border border-borderSubtle px-1.5 text-xs text-mutedInk sm:block"
                >
                  /
                </kbd>
              </div>

              <div
                role="group"
                aria-label="Report groups"
                className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0"
              >
                {[{ id: "all" as GroupFilter, label: "All" }, ...REPORT_GROUPS].map((g) => {
                  const count =
                    g.id === "all"
                      ? matchingReports.length
                      : matchingReports.filter((r) => groupOf(r).id === g.id).length;
                  const active = selectedGroup === g.id;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedGroup(g.id)}
                      className={
                        "inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink " +
                        (active
                          ? "bg-ink text-canvas"
                          : "border border-borderSubtle text-ink hover:bg-surfaceSubtle")
                      }
                    >
                      {g.label}
                      <span className={active ? "text-canvas/70" : "text-mutedInk"}>{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 5. Reports, grouped into sections */}
          <p className="sr-only" aria-live="polite">
            Showing {shownCount} of {REPORTS_CATALOG.length} reports
          </p>

          {visibleSections.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-borderSubtle px-6 py-12 text-center">
              <p className="text-sm font-medium text-ink">No reports match “{catalogSearch.trim()}”.</p>
              <button
                type="button"
                onClick={() => {
                  setCatalogSearch("");
                  setSelectedGroup("all");
                  searchInputRef.current?.focus();
                }}
                className="mt-3 inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-borderSubtle px-4 text-sm font-medium text-ink hover:bg-surfaceSubtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                <X className="h-4 w-4" aria-hidden="true" />
                Clear search
              </button>
            </div>
          ) : (
            <div className="space-y-10">
              {visibleSections.map(({ group, reports }) => (
                <section key={group.id} aria-labelledby={`reports-group-${group.id}`} className="space-y-4">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h2 id={`reports-group-${group.id}`} className="text-lg font-semibold text-ink">
                      {group.label}
                    </h2>
                    <p className="text-sm text-mutedInk">{group.description}</p>
                  </div>

                  <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {reports.map((rep) => {
                      const figure = cardFigures[rep.id];
                      return (
                        <li
                          key={rep.id}
                          className="group relative flex flex-col rounded-2xl border border-borderSubtle bg-surface p-5 shadow-card transition-colors hover:border-ink/30 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink"
                        >
                          <div className="flex flex-1 items-start gap-3">
                            <span
                              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surfaceSubtle ${group.tone}`}
                            >
                              <ReportGlyph iconKey={iconKeyOf(rep)} className="h-4 w-4" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <h3 className="text-sm font-semibold text-ink">
                                <button
                                  type="button"
                                  onClick={() => openReport(rep.id)}
                                  className="text-left after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none"
                                >
                                  {rep.title}
                                </button>
                              </h3>
                              {mode === "pro" && (
                                <p className="mt-0.5 text-xs text-mutedInk">{rep.statutoryStandard}</p>
                              )}
                              <p className="mt-1 line-clamp-2 text-sm text-mutedInk">{rep.summary}</p>
                            </div>
                            <ArrowRight
                              className="mt-0.5 h-4 w-4 shrink-0 text-mutedInk transition-transform group-hover:translate-x-0.5 group-hover:text-ink"
                              aria-hidden="true"
                            />
                          </div>

                          <div className="mt-4 flex items-baseline justify-between gap-3 border-t border-borderSubtle pt-3">
                            {figure ? (
                              <>
                                <span className="truncate text-xs text-mutedInk">{figure.label}</span>
                                <span className="truncate text-sm font-semibold tabular-nums text-ink">
                                  {figure.value}
                                </span>
                              </>
                            ) : (
                              <span className="h-4 w-full animate-pulse rounded bg-surfaceSubtle" aria-hidden="true" />
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}

          <p className="text-sm text-mutedInk">
            Looking for VAT, WHT or CIT figures?{" "}
            <Link
              href="/tax"
              className="inline-flex items-center gap-1 font-medium text-ink underline-offset-4 hover:underline"
            >
              Open the Tax engine
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </p>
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
