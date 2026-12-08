"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { MotionConfig, motion, useReducedMotion } from "framer-motion";
import {
  Archive,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderTree,
  Layers,
  Mail,
  Pencil,
  Plus,
  Search,
  Settings2,
  Sparkles,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useWorkspaceMode } from "@/state/workspace-mode";
import { renderWithNairaSign } from "@/components/ui/NairaAmount";
import {
  ADMIN_MODULES,
  ADMIN_PILLARS,
  formatNairaAmount,
  IFRS_ELEMENTS,
  parseNairaNumeric,
  type AdminModuleId,
  type AdminPillarId,
  type AdminRecord,
  type CompanySettingsBundle,
  type CompanySettingsDefaults,
  type IfrsElement,
} from "@/components/admin/admin-maintain-data";
import {
  ADMIN_STORE_EVENT,
  loadAdminRecords,
  loadCompanySettings,
  saveCompanySettingsInStore,
  toggleAdminRecordActiveInStore,
} from "@/components/admin/admin-store";
import { withLivePartyBalances } from "@/components/admin/party-balances";
import { DashboardPageHeader } from "@/components/workspace/DashboardKit";
import {
  loadTransactions,
  TRANSACTIONS_STORE_EVENT,
} from "@/components/transactions/transactions-store";

const DEMO_WORKSPACE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0001";

function renderMetricWithSide(label: string, value: string, side?: "DR" | "CR") {
  const detectedSide =
    side ?? (/\bDR\b/i.test(value) ? "DR" : /\bCR\b/i.test(value) ? "CR" : undefined);

  return (
    <div className="text-left sm:text-right">
      <p className="text-xs font-medium text-mutedInk">{label}</p>
      <div className="flex items-center gap-1.5 sm:justify-end">
        <p className="tabular-nums text-sm font-semibold tabular-nums text-ink">
          {renderWithNairaSign(value)}
        </p>
        {detectedSide && (
          <span
            className={`rounded-full px-1.5 py-0.5 text-xs font-semibold ${
 detectedSide === "DR"
 ? "bg-positiveSoft text-positiveSoftInk"
 : "bg-warningSoft "
 }`}
          >
            {detectedSide === "DR" ? "Debit" : "Credit"}
          </span>
        )}
      </div>
    </div>
  );
}

export function AdminMaintainWorkspace({
  workspaceId,
  workspaceName,
  workspaceRc,
  businessType,
  initialModule,
  companyDefaults,
}: {
  readonly companyDefaults?: CompanySettingsDefaults;
  readonly workspaceId?: string;
  readonly workspaceName: string;
  readonly workspaceRc: string;
  readonly businessType?: string;
  readonly initialModule?: AdminModuleId;
}) {
  const { mode } = useWorkspaceMode();
  const prefersReduced = useReducedMotion();

  const effectiveWsId =
    workspaceId ??
    (workspaceName === "Lagos Trading & Hospitality Ltd"
      ? "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0001"
      : undefined);

  useEffect(() => {
    if (effectiveWsId && typeof window !== "undefined") {
      try {
        window.localStorage.setItem("nairabooks_active_workspace", effectiveWsId);
        if (businessType) {
          window.localStorage.setItem(`nairabooks_workspace_business_type_${effectiveWsId}`, businessType);
          window.sessionStorage.setItem(`nairabooks_workspace_business_type_${effectiveWsId}`, businessType);
        }
      } catch {
        // Ignore
      }
    }
  }, [effectiveWsId, businessType]);

  const resolvedInitialMeta =
    ADMIN_MODULES.find((m) => m.id === initialModule) ?? ADMIN_MODULES[0];

  const [activePillar, setActivePillar] = useState<AdminPillarId>(resolvedInitialMeta.pillar);
  const [activeModule, setActiveModule] = useState<AdminModuleId>(resolvedInitialMeta.id);
  const [searchQuery, setSearchQuery] = useState("");
  const [storedRecords, setRecords] = useState<readonly AdminRecord[]>(() =>
    loadAdminRecords(effectiveWsId, businessType),
  );
  const [transactions, setTransactions] = useState(() => loadTransactions(effectiveWsId));
  useEffect(() => {
    function syncTransactions() {
      setTransactions(loadTransactions(effectiveWsId));
    }
    syncTransactions();
    window.addEventListener(TRANSACTIONS_STORE_EVENT, syncTransactions);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, syncTransactions);
  }, [effectiveWsId]);
  // Customers and vendors show their opening balance plus every posted transaction.
  // (The demo company's sample balances already include its sample history.)
  const records = useMemo(() => {
    let wsId = effectiveWsId;
    if (!wsId && typeof window !== "undefined") {
      try {
        wsId = window.localStorage.getItem("nairabooks_active_workspace") ?? undefined;
      } catch {
        // Storage unavailable
      }
    }
    const isDemoCompany = !wsId || wsId === DEMO_WORKSPACE_ID;
    return isDemoCompany ? storedRecords : withLivePartyBalances(storedRecords, transactions);
  }, [storedRecords, transactions, effectiveWsId]);
  const [companySettings, setCompanySettings] = useState<CompanySettingsBundle>(() =>
    loadCompanySettings(workspaceName, workspaceRc, effectiveWsId, companyDefaults),
  );

  const [ifrsFilter, setIfrsFilter] = useState<"All" | IfrsElement>("All");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [isGroupedView, setIsGroupedView] = useState<boolean>(true);
  const [recentlySavedId, setRecentlySavedId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    function syncFromStore() {
      setRecords(loadAdminRecords(effectiveWsId, businessType));
      setCompanySettings(
        loadCompanySettings(workspaceName, workspaceRc, effectiveWsId, companyDefaults),
      );
    }
    syncFromStore();
    window.addEventListener(ADMIN_STORE_EVENT, syncFromStore);
    return () => window.removeEventListener(ADMIN_STORE_EVENT, syncFromStore);
  }, [effectiveWsId, workspaceName, workspaceRc, businessType, companyDefaults]);

  const currentModuleMeta =
    ADMIN_MODULES.find((m) => m.id === activeModule) ?? ADMIN_MODULES[0];

  const pillarModules = useMemo(
    () => ADMIN_MODULES.filter((m) => m.pillar === activePillar),
    [activePillar],
  );

  const activeRecordsCount = useMemo(
    () => records.filter((r) => r.isActive).length,
    [records],
  );

  const inactiveRecordsCount = records.length - activeRecordsCount;
  const setupHealthPct =
    records.length === 0
      ? 0
      : Math.min(100, Math.max(10, 82 + Math.min(18, activeRecordsCount - 20)));

  const visibleRecords = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const base =
      activeModule === "inactive"
        ? records
        : records.filter((r) => r.module === activeModule);

    if (!query) return base;
    return base.filter(
      (r) =>
        r.name.toLowerCase().includes(query) ||
        r.code.toLowerCase().includes(query) ||
        r.category.toLowerCase().includes(query) ||
        r.contactOrNote.toLowerCase().includes(query) ||
        (r.ifrsStandard ?? "").toLowerCase().includes(query),
    );
  }, [records, activeModule, searchQuery]);

  const accountsHierarchy = useMemo(() => {
    if (activeModule !== "accounts") {
      return { groups: [], orphans: [] as AdminRecord[] };
    }
    const allAccountRecords = records.filter((r) => r.module === "accounts");
    const query = searchQuery.trim().toLowerCase();

    const groups = allAccountRecords
      .filter((r) => r.accountLevel === "GROUP")
      .filter((g) => ifrsFilter === "All" || g.ifrsElement === ifrsFilter)
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((group) => {
        const allChildren = allAccountRecords
          .filter((r) => r.accountLevel !== "GROUP" && r.parentGroupCode === group.code)
          .sort((a, b) => a.code.localeCompare(b.code));
        const filteredChildren = !query
          ? allChildren
          : allChildren.filter(
              (c) =>
                c.name.toLowerCase().includes(query) ||
                c.code.toLowerCase().includes(query) ||
                (c.ifrsStandard ?? "").toLowerCase().includes(query) ||
                c.contactOrNote.toLowerCase().includes(query),
            );
        const groupMatchesQuery =
          !query ||
          group.name.toLowerCase().includes(query) ||
          group.code.toLowerCase().includes(query) ||
          (group.ifrsStandard ?? "").toLowerCase().includes(query);

        const rolledUpTotal = allChildren
          .filter((c) => c.isActive)
          .reduce((sum, c) => sum + parseNairaNumeric(c.primaryMetricValue), 0);

        return {
          group,
          children: groupMatchesQuery && filteredChildren.length === 0 ? allChildren : filteredChildren,
          totalChildrenCount: allChildren.length,
          rolledUpMetric:
            allChildren.length > 0 ? formatNairaAmount(rolledUpTotal) : group.primaryMetricValue,
          shouldShow: groupMatchesQuery || filteredChildren.length > 0,
        };
      })
      .filter((entry) => entry.shouldShow);

    const knownGroupCodes = new Set(allAccountRecords.filter((r) => r.accountLevel === "GROUP").map((g) => g.code));
    const orphans = visibleRecords.filter(
      (r) => r.accountLevel !== "GROUP" && (!r.parentGroupCode || !knownGroupCodes.has(r.parentGroupCode)),
    );

    return { groups, orphans };
  }, [activeModule, records, searchQuery, ifrsFilter, visibleRecords]);

  const isGroupableModule = ["customers", "vendors", "employees", "inventory"].includes(activeModule);

  const categoryGroups = useMemo(() => {
    if (!isGroupableModule) return [];
    const map: Record<string, AdminRecord[]> = {};
    for (const rec of visibleRecords) {
      const key = rec.category?.trim() || "General / Uncategorized";
      if (!map[key]) map[key] = [];
      map[key].push(rec);
    }
    return Object.entries(map).map(([category, items]) => {
      let totalNumeric = 0;
      let hasNaira = false;
      for (const item of items) {
        if (item.primaryMetricValue.includes("₦")) {
          hasNaira = true;
          totalNumeric += parseNairaNumeric(item.primaryMetricValue);
        }
      }
      return {
        category,
        items,
        count: items.length,
        subtotalFormatted: hasNaira ? formatNairaAmount(totalNumeric) : null,
      };
    });
  }, [visibleRecords, isGroupableModule]);

  function handleSelectPillar(pillarId: AdminPillarId) {
    setActivePillar(pillarId);
    const firstMod = ADMIN_MODULES.find((m) => m.pillar === pillarId);
    if (firstMod) {
      setActiveModule(firstMod.id);
    }
  }

  function handleToggleRecordActive(recordId: string) {
    const { records: nextRecords, updated } = toggleAdminRecordActiveInStore(recordId, effectiveWsId);
    setRecords(nextRecords);
    setRecentlySavedId(recordId);
    if (updated) {
      setToastMessage(
        updated.isActive
          ? `Restored "${updated.name}" to Active status.`
          : `Marked "${updated.name}" as Inactive safely.`,
      );
    }
  }

  function handleToggleGroupCollapse(groupCode: string) {
    setCollapsedGroups((prev) => ({
      ...prev,
      [groupCode]: !prev[groupCode],
    }));
  }

  function handleSaveCompanySettings(e: React.FormEvent, sectionLabel: string) {
    e.preventDefault();
    saveCompanySettingsInStore(companySettings, effectiveWsId);
    setToastMessage(`Saved ${sectionLabel} for ${companySettings.legalName}.`);
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-transparent text-ink">
        <main
          id="main-content"
          className="mx-auto max-w-7xl space-y-6 px-4 py-8 pb-sticky-clearance sm:px-6 sm:py-10 lg:px-10"
        >
          {/* Dashboard header: date, summary, admin pillars as tabs */}
          <DashboardPageHeader
            pageTitle="Maintain & Admin Studio"
            summary={`${companySettings.legalName} · ${activeRecordsCount} active ${activeRecordsCount === 1 ? "record" : "records"}, ${inactiveRecordsCount} paused · setup ${setupHealthPct}% complete.`}
            tabs={ADMIN_PILLARS.map((pillar) => ({
              id: pillar.id,
              label: mode === "pro" ? pillar.proLabel : pillar.label,
            }))}
            activeTab={activePillar}
            onTabChange={handleSelectPillar}
            tabsLabel="Admin Pillars"
            actions={<Badge variant="secondary">{companySettings.rcNumber}</Badge>}
          />

          {/* Celebratory Live Status Banner */}
          {toastMessage ? (
            <motion.div
              key={toastMessage}
              role="status"
              aria-live="polite"
              initial={prefersReduced ? false : { y: -8, scale: 0.98 }}
              animate={{ y: 0, scale: 1 }}
              transition={{ type: "spring", stiffness: 360, damping: 24 }}
              className="flex items-center justify-between gap-3 rounded-2xl border border-ink/30 bg-positiveSoft px-4 py-3 text-xs font-semibold text-positiveSoftInk"
            >
              <span className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-mutedInk" aria-hidden="true" />
                {toastMessage}
              </span>
              <button
                type="button"
                onClick={() => setToastMessage(null)}
                className="min-h-[32px] rounded-full px-3 text-xs font-semibold text-positive hover:bg-white/70"
              >
                Dismiss
              </button>
            </motion.div>
          ) : null}

          {/* Module selector (segmented track, like Transactions pillars) + search */}
          <section aria-label="Maintain category selector" className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex w-full max-w-full items-center gap-1 overflow-x-auto rounded-full bg-surfaceAlt p-1 no-scrollbar lg:w-auto">
              {pillarModules.map((mod) => {
                const isModActive = activeModule === mod.id;
                const count =
                  mod.mode === "records"
                    ? records.filter((r) => r.module === mod.id).length
                    : mod.mode === "archive"
                      ? inactiveRecordsCount
                      : null;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    aria-pressed={isModActive}
                    onClick={() => setActiveModule(mod.id)}
                    className={`inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-full px-4 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${
                      isModActive ? "bg-surface text-ink shadow-card" : "text-mutedInk hover:text-ink"
                    }`}
                  >
                    <span>{mod.label}</span>
                    {count !== null && <span className="tabular-nums text-xs text-mutedInk">{count}</span>}
                  </button>
                );
              })}
            </div>
              <div className="relative w-full shrink-0 lg:w-72">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-mutedInk "
                  aria-hidden="true"
                />
                <label htmlFor="admin-search" className="sr-only">
                  Search records in {currentModuleMeta.label}
                </label>
                <input
                  id="admin-search"
                  type="search"
                  placeholder={`Search ${currentModuleMeta.label.toLowerCase()}...`}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="min-h-[44px] w-full rounded-full border border-borderSubtle bg-surface pl-10 pr-4 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none"
                />
              </div>
          </section>

          {/* Active Workspace Canvas */}
          <motion.section
            key={activeModule}
            initial={prefersReduced ? false : { y: 8 }}
            animate={{ y: 0 }}
            transition={{ type: "spring", stiffness: 300, damping: 26 }}
            aria-labelledby="active-module-heading"
            className="rounded-2xl border border-borderSubtle bg-surface p-4 shadow-card sm:p-6"
          >
            <div className="flex flex-col gap-3 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2
                  id="active-module-heading"
                  className="text-lg font-semibold text-ink sm:text-xl"
                >
                  {currentModuleMeta.label}
                </h2>
                <p className="mt-1 text-[15px] text-mutedInk">
                  {mode === "pro"
                    ? currentModuleMeta.proSummary
                    : currentModuleMeta.simpleSummary}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isGroupableModule && (
                  <div
                    role="group"
                    aria-label="Records View Mode"
                    className="inline-flex items-center rounded-full bg-surfaceAlt p-1"
                  >
                    <button
                      type="button"
                      aria-pressed={isGroupedView}
                      onClick={() => setIsGroupedView(true)}
                      className={`min-h-[36px] rounded-full px-3 text-sm font-medium transition-colors ${
 isGroupedView
 ? "bg-surface text-ink shadow-card"
 : "text-mutedInk hover:text-ink"
 }`}
                    >
                      Group by Category
                    </button>
                    <button
                      type="button"
                      aria-pressed={!isGroupedView}
                      onClick={() => setIsGroupedView(false)}
                      className={`min-h-[36px] rounded-full px-3 text-sm font-medium transition-colors ${
 !isGroupedView
 ? "bg-surface text-ink shadow-card"
 : "text-mutedInk hover:text-ink"
 }`}
                    >
                      Flat List
                    </button>
                  </div>
                )}

                {currentModuleMeta.mode === "records" && (
                  <Link
                    href={`/admin/${currentModuleMeta.id}/new`}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primaryHover"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>New {currentModuleMeta.singularLabel}</span>
                  </Link>
                )}
              </div>
            </div>

            {/* Mode A & B: Top-to-Down Outline List (with IFRS Group -> Individual Outline for Chart of Accounts) */}
            {(currentModuleMeta.mode === "records" ||
              currentModuleMeta.mode === "archive") && (
              <div className="mt-4">
                {activeModule === "accounts" ? (
                  <div className="space-y-3">
                    {/* IFRS Statement Element Filter Strip */}
                    <div
                      className="flex flex-wrap items-center gap-1.5"
                      role="group"
                      aria-label="Filter Chart of Accounts by IFRS Element"
                    >
                      {(["All", ...IFRS_ELEMENTS] as const).map((el) => {
                        const active = ifrsFilter === el;
                        return (
                          <button
                            key={el}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setIfrsFilter(el)}
                            className={`min-h-[36px] rounded-full border px-3 py-1 text-sm font-medium transition ${
 active
 ? "border-transparent bg-surfaceSubtle text-ink"
 : "border-borderSubtle bg-surfaceAlt text-mutedInk hover:text-ink"
 }`}
                          >
                            {el}
                          </button>
                        );
                      })}
                    </div>

                    {accountsHierarchy.groups.length === 0 && accountsHierarchy.orphans.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-borderInteractive bg-surfaceAlt p-8 text-center">
                        <p className="text-sm font-semibold text-ink">
                          No matching IFRS accounts found
                        </p>
                        <p className="mt-1 text-xs text-mutedInk">
                          Clear your search filter or create a Group or Individual GL Account.
                        </p>
                      </div>
                    ) : (
                      <div
                        data-testid="admin-outline-list"
                        className="divide-y divide-borderSubtle overflow-hidden rounded-2xl border border-borderSubtle bg-surface"
                      >
                        {accountsHierarchy.groups.map(({ group, children, totalChildrenCount, rolledUpMetric }) => {
                          const isCollapsed = Boolean(collapsedGroups[group.code]) && !searchQuery.trim();
                          return (
                            <div key={group.id} className="bg-surface">
                              {/* Group Account Header Row */}
                              <div className="flex flex-col gap-2 bg-surfaceAlt px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex min-w-0 items-start gap-2 sm:items-center">
                                  <button
                                    type="button"
                                    aria-expanded={!isCollapsed}
                                    aria-label={`Toggle ${group.name} group`}
                                    onClick={() => handleToggleGroupCollapse(group.code)}
                                    className="inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg border border-borderSubtle bg-surface text-ink hover:bg-surfaceAlt"
                                  >
                                    {isCollapsed ? (
                                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                                    ) : (
                                      <ChevronDown className="h-4 w-4" aria-hidden="true" />
                                    )}
                                  </button>

                                  <div className="min-w-0 space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="rounded bg-night px-2 py-0.5 tabular-nums text-xs font-semibold text-white">
                                        {group.code}
                                      </span>
                                      <h3 className="text-sm font-semibold text-ink">
                                        {group.name}
                                      </h3>
                                      <Badge variant="outline" className="bg-surface text-xs text-ink">
                                        <FolderTree className="mr-1 h-3 w-3 text-mutedInk" aria-hidden="true" />
                                        Group Account
                                      </Badge>
                                      {group.ifrsStandard && (
                                        <Badge variant="emerald" className="tabular-nums text-xs">
                                          {group.ifrsStandard}
                                        </Badge>
                                      )}
                                    </div>
                                    <p className="text-xs text-mutedInk">
                                      {group.ifrsElement ?? group.category} &middot; {totalChildrenCount}{" "}
                                      {totalChildrenCount === 1 ? "individual account" : "individual accounts"} &middot;{" "}
                                      {group.contactOrNote}
                                    </p>
                                  </div>
                                </div>

                                <div className="flex shrink-0 items-center justify-between gap-3 pl-11 sm:justify-end sm:pl-0">
                                  <div className="text-left sm:text-right">
                                    <p className="text-xs font-medium text-mutedInk">
                                      Group Total
                                    </p>
                                    <p className="tabular-nums text-sm font-semibold tabular-nums text-ink">
                                      {rolledUpMetric}
                                    </p>
                                  </div>
                                  <Link
                                    href={`/admin/${group.module}/${encodeURIComponent(group.id)}`}
                                    aria-label={`Edit ${group.name}`}
                                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink transition hover:bg-surfaceAlt"
                                  >
                                    <Pencil className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                                    <span>Edit</span>
                                  </Link>
                                </div>
                              </div>

                              {/* Indented Individual Accounts under Group */}
                              {!isCollapsed && children.length > 0 && (
                                <ul
                                  aria-label={`Individual accounts under ${group.name}`}
                                  className="divide-y divide-borderSubtle/80 border-t border-borderSubtle"
                                >
                                  {children.map((acc) => {
                                    const isJustSaved = recentlySavedId === acc.id;
                                    return (
                                      <li
                                        key={acc.id}
                                        className={`flex flex-col gap-2 py-2.5 pl-8 pr-3.5 transition sm:flex-row sm:items-center sm:justify-between sm:pl-12 ${
 isJustSaved
 ? "border-l-4 border-l-ink bg-positiveSoft/35"
 : acc.isActive
 ? "border-l-4 border-l-ink/25 bg-surface hover:bg-surfaceAlt"
 : "border-l-4 border-l-borderInteractive bg-surfaceAlt/60 opacity-75"
 }`}
                                      >
                                        <div className="min-w-0 space-y-0.5">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="rounded bg-surfaceAlt px-2 py-0.5 tabular-nums text-xs font-semibold text-ink">
                                              {acc.code}
                                            </span>
                                            <h3 className="text-sm font-semibold text-ink">
                                              {acc.name}
                                            </h3>
                                            <Badge variant={acc.isActive ? "emerald" : "outline"}>
                                              {acc.isActive ? "Individual" : "Inactive"}
                                            </Badge>
                                            {acc.ifrsStandard && (
                                              <span className="tabular-nums text-xs font-medium text-mutedInk">
                                                {acc.ifrsStandard}
                                              </span>
                                            )}
                                            {isJustSaved && (
                                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-positive">
                                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                                Saved
                                              </span>
                                            )}
                                          </div>
                                          <p className="text-xs text-mutedInk">
                                            {acc.contactOrNote}
                                          </p>
                                        </div>

                                        <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                                          <p className="tabular-nums text-sm font-semibold tabular-nums text-ink">
                                            {acc.primaryMetricValue}
                                          </p>
                                          <Switch
                                            checked={acc.isActive}
                                            onCheckedChange={() => handleToggleRecordActive(acc.id)}
                                            aria-label={`Toggle active state for ${acc.name}`}
                                          />
                                          <Link
                                            href={`/admin/${acc.module}/${encodeURIComponent(acc.id)}`}
                                            aria-label={`Edit ${acc.name}`}
                                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink transition hover:bg-surfaceAlt"
                                          >
                                            <Pencil className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                                            <span>Edit</span>
                                          </Link>
                                        </div>
                                      </li>
                                    );
                                  })}
                                </ul>
                              )}
                            </div>
                          );
                        })}

                        {accountsHierarchy.orphans.length > 0 && (
                          <ul className="divide-y divide-borderSubtle">
                            {accountsHierarchy.orphans.map((rec) => (
                              <li
                                key={rec.id}
                                className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="rounded bg-surfaceAlt px-2 py-0.5 tabular-nums text-xs font-semibold text-ink">
                                      {rec.code}
                                    </span>
                                    <h3 className="text-sm font-semibold text-ink">
                                      {rec.name}
                                    </h3>
                                    <Badge variant={rec.isActive ? "emerald" : "outline"}>
                                      {rec.isActive ? "Individual" : "Inactive"}
                                    </Badge>
                                  </div>
                                  <p className="text-xs text-mutedInk">
                                    {rec.category} &middot; {rec.contactOrNote}
                                  </p>
                                </div>
                                <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                                  <p className="tabular-nums text-sm font-semibold tabular-nums text-ink">
                                    {rec.primaryMetricValue}
                                  </p>
                                  <Switch
                                    checked={rec.isActive}
                                    onCheckedChange={() => handleToggleRecordActive(rec.id)}
                                    aria-label={`Toggle active state for ${rec.name}`}
                                  />
                                  <Link
                                    href={`/admin/${rec.module}/${encodeURIComponent(rec.id)}`}
                                    aria-label={`Edit ${rec.name}`}
                                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink transition hover:bg-surfaceAlt"
                                  >
                                    <Pencil className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                                    <span>Edit</span>
                                  </Link>
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                ) : visibleRecords.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-borderInteractive bg-surfaceAlt p-8 text-center">
                    <p className="text-sm font-semibold text-ink">
                      No matching records found
                    </p>
                    <p className="mt-1 text-xs text-mutedInk">
                      Clear your search filter or create a fresh {currentModuleMeta.singularLabel}.
                    </p>
                  </div>
                ) : isGroupableModule && isGroupedView ? (
                  <div data-testid="admin-outline-list" className="space-y-4">
                    {categoryGroups.map((grp) => {
                      const isCollapsed = Boolean(collapsedGroups[grp.category]);
                      return (
                        <div
                          key={grp.category}
                          className="overflow-hidden rounded-2xl border border-borderSubtle bg-surface shadow-xs"
                        >
                          <div
                            role="button"
                            tabIndex={0}
                            aria-expanded={!isCollapsed}
                            onClick={() => handleToggleGroupCollapse(grp.category)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                handleToggleGroupCollapse(grp.category);
                              }
                            }}
                            className="flex cursor-pointer flex-wrap items-center justify-between gap-3 bg-surfaceAlt/60 px-4 py-3 transition hover:bg-surfaceAlt"
                          >
                            <div className="flex items-center gap-2.5">
                              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-surfaceSubtle text-ink ">
                                <Folder className="h-3.5 w-3.5" aria-hidden="true" />
                              </span>
                              <div>
                                <h3 className="text-sm font-semibold text-ink">
                                  {grp.category}
                                </h3>
                                <span className="text-xs text-mutedInk">
                                  {grp.count} {grp.count === 1 ? currentModuleMeta.singularLabel : currentModuleMeta.label}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-3">
                              {grp.subtotalFormatted && (
                                <div className="text-right">
                                  <span className="text-xs font-semibold text-mutedInk">Group Total</span>
                                  <p className="tabular-nums text-xs font-semibold text-ink tabular-nums">
                                    {renderWithNairaSign(grp.subtotalFormatted)}
                                  </p>
                                </div>
                              )}
                              <span className="rounded-full p-1 text-mutedInk">
                                {isCollapsed ? (
                                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                                )}
                              </span>
                            </div>
                          </div>

                          {!isCollapsed && (
                            <ul className="divide-y divide-borderSubtle">
                              {grp.items.map((rec) => {
                                const isJustSaved = recentlySavedId === rec.id;
                                return (
                                  <li
                                    key={rec.id}
                                    className={`flex flex-col gap-2 px-4 py-2.5 transition sm:flex-row sm:items-center sm:justify-between ${
 isJustSaved
 ? "bg-positiveSoft/40"
 : rec.isActive
 ? "bg-surface hover:bg-surfaceAlt/50"
 : "bg-surfaceAlt/60 opacity-80"
 }`}
                                  >
                                    <div className="min-w-0 space-y-0.5">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="rounded bg-surfaceAlt px-2 py-0.5 tabular-nums text-xs font-semibold text-ink">
                                          {rec.code}
                                        </span>
                                        <h4 className="text-sm font-semibold text-ink">
                                          {rec.name}
                                        </h4>
                                        <Badge variant={rec.isActive ? "emerald" : "outline"}>
                                          {rec.isActive ? "Active" : "Inactive"}
                                        </Badge>
                                        {isJustSaved && (
                                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-forest ">
                                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                            Saved
                                          </span>
                                        )}
                                      </div>
                                      <p className="truncate text-xs text-mutedInk">
                                        {rec.contactOrNote}
                                      </p>
                                    </div>

                                    <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                                      {renderMetricWithSide(
                                        rec.primaryMetricLabel,
                                        rec.primaryMetricValue,
                                        rec.balanceSide,
                                      )}

                                      <Switch
                                        checked={rec.isActive}
                                        onCheckedChange={() => handleToggleRecordActive(rec.id)}
                                        aria-label={`Toggle active state for ${rec.name}`}
                                      />

                                      <Link
                                        href={`/admin/${rec.module}/${encodeURIComponent(rec.id)}`}
                                        aria-label={`Edit ${rec.name}`}
                                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderSubtle bg-surface px-3.5 text-sm font-medium text-ink transition hover:bg-surfaceAlt"
                                      >
                                        <Pencil className="h-3.5 w-3.5 text-mutedInk " aria-hidden="true" />
                                        <span>Edit</span>
                                      </Link>
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <ul
                    data-testid="admin-outline-list"
                    className="divide-y divide-borderSubtle overflow-hidden rounded-2xl border border-borderSubtle bg-surface"
                  >
                    {visibleRecords.map((rec) => {
                      const isJustSaved = recentlySavedId === rec.id;
                      return (
                        <li
                          key={rec.id}
                          className={`flex flex-col gap-2 px-4 py-2.5 transition sm:flex-row sm:items-center sm:justify-between ${
 isJustSaved
 ? "bg-positiveSoft/40"
 : rec.isActive
 ? "bg-surface hover:bg-surfaceAlt"
 : "bg-surfaceAlt/65 opacity-80"
 }`}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded bg-surfaceAlt px-2 py-0.5 tabular-nums text-xs font-semibold text-ink">
                                {rec.code}
                              </span>
                              <h3 className="text-sm font-semibold text-ink">
                                {rec.name}
                              </h3>
                              <Badge variant={rec.isActive ? "emerald" : "outline"}>
                                {rec.isActive ? "Active" : "Inactive"}
                              </Badge>
                              {activeModule === "inactive" && (
                                <span className="rounded bg-surfaceSubtle/70 px-2 py-0.5 tabular-nums text-xs text-mutedInk">
                                  {rec.module}
                                </span>
                              )}
                              {isJustSaved && (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-positive">
                                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  Saved
                                </span>
                              )}
                            </div>
                            <p className="truncate text-xs text-mutedInk">
                              {rec.category} &middot; {rec.contactOrNote}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                            {renderMetricWithSide(
                              rec.primaryMetricLabel,
                              rec.primaryMetricValue,
                              rec.balanceSide,
                            )}

                            <Switch
                              checked={rec.isActive}
                              onCheckedChange={() => handleToggleRecordActive(rec.id)}
                              aria-label={`Toggle active state for ${rec.name}`}
                            />

                            <Link
                              href={`/admin/${rec.module}/${encodeURIComponent(rec.id)}`}
                              aria-label={`Edit ${rec.name}`}
                              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink transition hover:bg-surfaceAlt"
                            >
                              <Pencil className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                              <span>Edit</span>
                            </Link>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {currentModuleMeta.mode === "archive" && (
                  <div className="mt-4 flex items-center gap-2 rounded-xl border border-borderSubtle bg-surfaceAlt px-4 py-2.5 text-xs text-mutedInk">
                    <Archive className="h-4 w-4 text-mutedInk" aria-hidden="true" />
                    <span>
                      Pausing a record hides it from everyday invoice &amp; voucher dropdowns while preserving 100% of past Nigerian IFRS history.
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Mode C1: Company Information Editor */}
            {activeModule === "company" && (
              <form
                onSubmit={(e) => handleSaveCompanySettings(e, "Company Information")}
                className="mt-6 grid gap-5 sm:grid-cols-2"
              >
                <div className="sm:col-span-2 flex items-center gap-2 text-xs font-semibold text-positive">
                  <Building2 className="h-4 w-4" aria-hidden="true" />
                  <span>CAC Entity Identity &amp; Statutory Registration</span>
                </div>
                <div>
                  <label htmlFor="comp-legal" className="block text-xs font-semibold text-ink">
                    Legal Business Name
                  </label>
                  <input
                    id="comp-legal"
                    value={companySettings.legalName}
                    onChange={(e) =>
                      setCompanySettings((s) => ({ ...s, legalName: e.target.value }))
                    }
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="comp-rc" className="block text-xs font-semibold text-ink">
                    CAC RC Number
                  </label>
                  <input
                    id="comp-rc"
                    value={companySettings.rcNumber}
                    onChange={(e) =>
                      setCompanySettings((s) => ({ ...s, rcNumber: e.target.value }))
                    }
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 tabular-nums text-sm text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="comp-tin" className="block text-xs font-semibold text-ink">
                    Federal TIN (NRS)
                  </label>
                  <input
                    id="comp-tin"
                    value={companySettings.tinNumber}
                    onChange={(e) =>
                      setCompanySettings((s) => ({ ...s, tinNumber: e.target.value }))
                    }
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 tabular-nums text-sm text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="comp-city" className="block text-xs font-semibold text-ink">
                    Primary Business Address
                  </label>
                  <input
                    id="comp-city"
                    value={companySettings.cityState}
                    onChange={(e) =>
                      setCompanySettings((s) => ({ ...s, cityState: e.target.value }))
                    }
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink"
                  />
                </div>
                <div className="sm:col-span-2 pt-2 text-xs font-semibold text-positive">
                  Signatories and bank details for printed statements and invoices
                </div>
                {(
                  [
                    ["signatoryOneName", "First signatory name", "comp-sig1-name"],
                    ["signatoryOneTitle", "First signatory title", "comp-sig1-title"],
                    ["signatoryTwoName", "Second signatory name", "comp-sig2-name"],
                    ["signatoryTwoTitle", "Second signatory title", "comp-sig2-title"],
                    ["bankName", "Bank name (for invoices)", "comp-bank-name"],
                    ["bankAccountName", "Account name", "comp-bank-account-name"],
                    ["bankAccountNumber", "Account number (NUBAN)", "comp-bank-account-number"],
                  ] as const
                ).map(([field, label, id]) => (
                  <div key={field}>
                    <label htmlFor={id} className="block text-xs font-semibold text-ink">
                      {label}
                    </label>
                    <input
                      id={id}
                      value={companySettings[field] ?? ""}
                      onChange={(e) =>
                        setCompanySettings((s) => ({ ...s, [field]: e.target.value }))
                      }
                      className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink"
                    />
                  </div>
                ))}
                <div className="sm:col-span-2 flex justify-end pt-2">
                  <Button type="submit" variant="emerald" className="rounded-full">
                    Save Company Information
                  </Button>
                </div>
              </form>
            )}

            {/* Mode C2: Email Setup Editor */}
            {activeModule === "email" && (
              <form
                onSubmit={(e) => handleSaveCompanySettings(e, "Email Setup")}
                className="mt-6 grid gap-5 sm:grid-cols-2"
              >
                <div className="sm:col-span-2 flex items-center gap-2 text-xs font-semibold text-positive">
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  <span>Invoice Delivery &amp; Payment Reminder Mailer</span>
                </div>
                <div>
                  <label htmlFor="mail-sender" className="block text-xs font-semibold text-ink">
                    Display Sender Name
                  </label>
                  <input
                    id="mail-sender"
                    value={companySettings.senderName}
                    onChange={(e) =>
                      setCompanySettings((s) => ({ ...s, senderName: e.target.value }))
                    }
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="mail-reply" className="block text-xs font-semibold text-ink">
                    Reply-To Work Email
                  </label>
                  <input
                    id="mail-reply"
                    type="email"
                    value={companySettings.replyToEmail}
                    onChange={(e) =>
                      setCompanySettings((s) => ({ ...s, replyToEmail: e.target.value }))
                    }
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="mail-relay" className="block text-xs font-semibold text-ink">
                    Outbound Delivery Channel
                  </label>
                  <input
                    id="mail-relay"
                    value={companySettings.relayMode}
                    onChange={(e) =>
                      setCompanySettings((s) => ({ ...s, relayMode: e.target.value }))
                    }
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink"
                  />
                </div>
                <div className="sm:col-span-2 flex justify-end pt-2">
                  <Button type="submit" variant="emerald" className="rounded-full">
                    Save Email Setup
                  </Button>
                </div>
              </form>
            )}

            {/* Mode C3: Default Information Editor */}
            {activeModule === "defaults" && (
              <form
                onSubmit={(e) => handleSaveCompanySettings(e, "Default Information")}
                className="mt-6 grid gap-5 sm:grid-cols-2"
              >
                <div className="sm:col-span-2 flex items-center gap-2 text-xs font-semibold text-positive">
                  <Settings2 className="h-4 w-4" aria-hidden="true" />
                  <span>Workspace Currency, Invoice Terms &amp; VAT Handling</span>
                </div>
                <div>
                  <label htmlFor="def-terms" className="block text-xs font-semibold text-ink">
                    Default Customer Payment Terms
                  </label>
                  <input
                    id="def-terms"
                    value={companySettings.defaultTerms}
                    onChange={(e) =>
                      setCompanySettings((s) => ({ ...s, defaultTerms: e.target.value }))
                    }
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="def-vat" className="block text-xs font-semibold text-ink">
                    Default Tax &amp; VAT Handling
                  </label>
                  <input
                    id="def-vat"
                    value={companySettings.defaultVatRule}
                    onChange={(e) =>
                      setCompanySettings((s) => ({ ...s, defaultVatRule: e.target.value }))
                    }
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="def-currency" className="block text-xs font-semibold text-ink">
                    Functional Reporting Currency
                  </label>
                  <input
                    id="def-currency"
                    value={companySettings.baseCurrency}
                    onChange={(e) =>
                      setCompanySettings((s) => ({ ...s, baseCurrency: e.target.value }))
                    }
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 tabular-nums text-sm text-ink"
                  />
                </div>
                <div className="sm:col-span-2 flex justify-end pt-2">
                  <Button type="submit" variant="emerald" className="rounded-full">
                    Save Default Information
                  </Button>
                </div>
              </form>
            )}
          </motion.section>
        </main>
      </div>
    </MotionConfig>
  );
}
