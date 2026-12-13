"use client";

import { memberPayload } from "@/components/admin/user-rules";
import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { MotionConfig, motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle,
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
import {
  COMPANY_SECTION_FIELDS,
  FUNCTIONAL_CURRENCY_LABEL,
  PAYMENT_TERMS_OPTIONS,
  VAT_RULE_OPTIONS,
  companySetupChecklist,
  deactivationBlocker,
  ledgerBalanceByCode,
  normalizeCompanySection,
  setupCompletePct,
  validateCompanySection,
  type CompanyField,
  type CompanySectionId,
  type FieldErrors,
} from "@/components/admin/company-settings-rules";
import { withLivePartyBalances } from "@/components/admin/party-balances";
import { budgetVsActual, type BudgetResult } from "@/components/admin/budget-actuals";
import { fiscalStartIndex } from "@/components/admin/budget-rules";
import { BudgetStatusPill } from "@/components/admin/AdminEditorWidgets";
import { postedLedgerMovements } from "@/components/reports/ledger-report-rows";
import { DashboardPageHeader } from "@/components/workspace/DashboardKit";
import { MemorizedDueBanner } from "@/components/admin/MemorizedEditorParts";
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

/**
 * Records, transactions and company settings live in browser storage, so the server can't know
 * the counts this page shows. Render after mount so the first client render matches the server HTML.
 */
export function AdminMaintainWorkspace(props: React.ComponentProps<typeof AdminMaintainWorkspaceView>) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) {
    return <div className="min-h-[50vh]" aria-busy="true" aria-label="Opening Maintain & Admin Studio" />;
  }
  return <AdminMaintainWorkspaceView {...props} />;
}

function AdminMaintainWorkspaceView({
  workspaceId,
  workspaceName,
  workspaceRc,
  businessType,
  initialModule,
  companyDefaults,
  emailProvider,
}: {
  readonly companyDefaults?: CompanySettingsDefaults;
  /** How this server delivers email (from its environment), shown on Email Setup. */
  readonly emailProvider?: "resend" | "outbox" | "none";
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

  // Budgets: live status from the posted books (worked out after mount: it reads browser storage).
  const [budgetResults, setBudgetResults] = useState<ReadonlyMap<string, BudgetResult>>(new Map());
  useEffect(() => {
    const budgets = storedRecords.filter((r) => r.module === "budgets");
    if (budgets.length === 0) return setBudgetResults(new Map());
    const movements = postedLedgerMovements();
    const startIdx = fiscalStartIndex(companySettings.fiscalStartMonth);
    setBudgetResults(new Map(budgets.map((b) => [b.id, budgetVsActual(b, movements, { startIdx })])));
  }, [storedRecords, transactions, companySettings.fiscalStartMonth]);

  // Unsaved edits per field, on top of the saved settings. Each tab's Save writes only its own
  // fields, so edits on another tab stay unsaved (and are marked) until that tab is saved.
  const [settingsEdits, setSettingsEdits] = useState<Partial<Record<CompanyField, string>>>({});
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const draftSettings = useMemo(
    () => ({ ...companySettings, ...settingsEdits }) as CompanySettingsBundle,
    [companySettings, settingsEdits],
  );
  const dirtySections = useMemo(() => {
    const dirty = new Set<CompanySectionId>();
    for (const [section, fields] of Object.entries(COMPANY_SECTION_FIELDS) as [CompanySectionId, readonly CompanyField[]][]) {
      if (fields.some((f) => f in settingsEdits && (settingsEdits[f] ?? "") !== ((companySettings[f] as string | undefined) ?? ""))) {
        dirty.add(section);
      }
    }
    return dirty;
  }, [settingsEdits, companySettings]);
  function setSettingField(field: CompanyField, value: string) {
    setSettingsEdits((e) => ({ ...e, [field]: value }));
    setFieldErrors((errs) => {
      if (!errs[field]) return errs;
      const next = { ...errs };
      delete next[field];
      return next;
    });
  }
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [blockedMessage, setBlockedMessage] = useState<string | null>(null);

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
  // Setup is measured by what invoices, statements and tax filings need, not by record counts.
  const setupChecklist = useMemo(
    () => companySetupChecklist(companySettings, records),
    [companySettings, records],
  );
  const setupHealthPct = setupCompletePct(setupChecklist);
  const setupMissing = setupChecklist.filter((i) => !i.done).map((i) => i.label);

  const visibleRecords = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const base =
      activeModule === "inactive"
        ? records.filter((r) =>
            statusFilter === "all" ? true : statusFilter === "active" ? r.isActive : !r.isActive,
          )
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
  }, [records, activeModule, searchQuery, statusFilter]);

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

  /** Switch tab: clears the search and old messages, and keeps the tab in the URL for reloads. */
  function selectModule(moduleId: AdminModuleId) {
    setActiveModule(moduleId);
    setSearchQuery("");
    setToastMessage(null);
    setBlockedMessage(null);
    setFieldErrors({});
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("module", moduleId);
      window.history.replaceState(window.history.state, "", url);
    } catch {
      // URL update is a convenience only
    }
  }

  function handleSelectPillar(pillarId: AdminPillarId) {
    setActivePillar(pillarId);
    const firstMod = ADMIN_MODULES.find((m) => m.pillar === pillarId);
    if (firstMod) {
      selectModule(firstMod.id);
    }
  }

  async function handleToggleRecordActive(recordId: string) {
    const target = records.find((r) => r.id === recordId);
    if (target?.isActive) {
      const blocker = deactivationBlocker(target, records, ledgerBalanceByCode(postedLedgerMovements()));
      if (blocker) {
        setToastMessage(null);
        setBlockedMessage(blocker);
        return;
      }
    }
    // Team users are sign-ins: switching one off (or on) changes whether they can sign in.
    if (target?.module === "users" && target.details?.workEmail) {
      try {
        const res = await fetch("/api/auth/members", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(memberPayload(target.name, !target.isActive, target.details)),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { message?: string };
          setToastMessage(null);
          setBlockedMessage(body.message ?? "Their sign-in could not be changed.");
          return;
        }
      } catch {
        setToastMessage(null);
        setBlockedMessage("Could not reach the server to change their sign-in. Try again.");
        return;
      }
    }
    setBlockedMessage(null);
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

  function handleSaveCompanySettings(
    e: React.FormEvent,
    section: CompanySectionId,
    sectionLabel: string,
  ) {
    e.preventDefault();
    const errors = validateCompanySection(section, draftSettings);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setToastMessage(null);
      setBlockedMessage(
        `${sectionLabel} was not saved: fix the ${Object.keys(errors).length === 1 ? "field" : "fields"} marked below.`,
      );
      const first = Object.keys(errors)[0];
      const el = first ? document.querySelector<HTMLElement>(`[data-field="${first}"]`) : null;
      el?.focus();
      return;
    }
    const next = { ...companySettings, ...normalizeCompanySection(section, draftSettings) };
    saveCompanySettingsInStore(next, effectiveWsId);
    setCompanySettings(next);
    setSettingsEdits((edits) => {
      const rest = { ...edits };
      for (const f of COMPANY_SECTION_FIELDS[section]) delete rest[f];
      return rest;
    });
    setFieldErrors({});
    setBlockedMessage(null);
    setToastMessage(`Saved ${sectionLabel} for ${next.legalName}.`);
  }

  /** A labelled text field of the company settings, with its error message. */
  function settingsInput(
    field: CompanyField,
    label: string,
    id: string,
    opts: { type?: string; placeholder?: string; inputMode?: "numeric" | "email"; maxLength?: number; required?: boolean; wide?: boolean } = {},
  ) {
    const error = fieldErrors[field];
    return (
      <div key={field} className={opts.wide ? "sm:col-span-2" : undefined}>
        <label htmlFor={id} className="block text-xs font-semibold text-ink">
          {label}
          {opts.required ? <span className="text-destructive" aria-hidden="true"> *</span> : null}
        </label>
        <input
          id={id}
          data-field={field}
          type={opts.type ?? "text"}
          inputMode={opts.inputMode}
          maxLength={opts.maxLength}
          placeholder={opts.placeholder}
          required={opts.required}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          value={(draftSettings[field] as string | undefined) ?? ""}
          onChange={(e) => setSettingField(field, e.target.value)}
          className={`mt-1.5 min-h-[44px] w-full rounded-xl border bg-surfaceAlt px-3.5 text-sm text-ink ${
            error ? "border-destructive" : "border-borderInteractive"
          }`}
        />
        {error ? (
          <p id={`${id}-error`} className="mt-1 text-xs font-medium text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  function unsavedNote(section: CompanySectionId) {
    return dirtySections.has(section) ? (
      <span className="mr-auto self-center text-xs font-medium text-mutedInk">Unsaved changes</span>
    ) : null;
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

          {/* Blocked action or failed save: says what to fix */}
          {blockedMessage ? (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructiveSoft px-4 py-3 text-xs font-semibold text-destructiveSoftInk"
            >
              <span className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                {blockedMessage}
              </span>
              <button
                type="button"
                onClick={() => setBlockedMessage(null)}
                className="min-h-[32px] shrink-0 rounded-full px-3 text-xs font-semibold hover:bg-white/40"
              >
                Dismiss
              </button>
            </div>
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
                    onClick={() => selectModule(mod.id)}
                    className={`inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-full px-4 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${
                      isModActive ? "bg-surface text-ink shadow-card" : "text-mutedInk hover:text-ink"
                    }`}
                  >
                    <span>{mod.label}</span>
                    {count !== null && (
                      <span
                        className="tabular-nums text-xs text-mutedInk"
                        aria-label={mod.mode === "archive" ? `${count} inactive` : undefined}
                      >
                        {count}
                      </span>
                    )}
                    {dirtySections.has(mod.id as CompanySectionId) && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-warning"
                        role="img"
                        aria-label="unsaved changes"
                        title="Unsaved changes"
                      />
                    )}
                  </button>
                );
              })}
            </div>
            {/* Search filters record lists; the settings forms have nothing to search. */}
            {currentModuleMeta.mode !== "settings" && (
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
            )}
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
                {currentModuleMeta.mode === "archive" && (
                  <div
                    role="group"
                    aria-label="Show records by status"
                    className="inline-flex items-center rounded-full bg-surfaceAlt p-1"
                  >
                    {(
                      [
                        ["all", `All (${records.length})`],
                        ["active", `Active (${activeRecordsCount})`],
                        ["inactive", `Inactive (${inactiveRecordsCount})`],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={statusFilter === value}
                        onClick={() => setStatusFilter(value)}
                        className={`min-h-[36px] rounded-full px-3 text-sm font-medium transition-colors ${
                          statusFilter === value ? "bg-surface text-ink shadow-card" : "text-mutedInk hover:text-ink"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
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

            {activeModule === "memorized" && <MemorizedDueBanner records={storedRecords} />}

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
                                            onCheckedChange={() => void handleToggleRecordActive(acc.id)}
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
                                    onCheckedChange={() => void handleToggleRecordActive(rec.id)}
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
                                        onCheckedChange={() => void handleToggleRecordActive(rec.id)}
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
                              {rec.module === "budgets" && budgetResults.get(rec.id) && (
                                <BudgetStatusPill
                                  status={budgetResults.get(rec.id)!.status}
                                  usedPct={budgetResults.get(rec.id)!.ytdUsedPct}
                                />
                              )}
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
                              onCheckedChange={() => void handleToggleRecordActive(rec.id)}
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
                noValidate
                onSubmit={(e) => handleSaveCompanySettings(e, "company", "Company Information")}
                className="mt-6 grid gap-5 sm:grid-cols-2"
              >
                {setupMissing.length > 0 && (
                  <p
                    data-testid="setup-missing"
                    className="sm:col-span-2 rounded-xl bg-warningSoft px-4 py-2.5 text-xs font-medium text-warningSoftInk"
                  >
                    Setup {setupHealthPct}% complete. Still needed on invoices and filings: {setupMissing.join(", ")}.
                  </p>
                )}
                <div className="sm:col-span-2 flex items-center gap-2 text-xs font-semibold text-positive">
                  <Building2 className="h-4 w-4" aria-hidden="true" />
                  <span>CAC Entity Identity &amp; Statutory Registration</span>
                </div>
                {settingsInput("legalName", "Legal Business Name", "comp-legal", { required: true })}
                {settingsInput("rcNumber", "CAC RC Number", "comp-rc", { required: true, placeholder: "RC 1482910" })}
                {settingsInput("tinNumber", "Federal TIN (NRS)", "comp-tin", { placeholder: "12345678-0001" })}
                {settingsInput("cityState", "Primary Business Address", "comp-city", {
                  placeholder: "e.g. 12 Adeola Odeku St, Victoria Island, Lagos",
                })}
                <div>
                  <p className="block text-xs font-semibold text-ink">Financial year</p>
                  <p
                    id="comp-fiscal"
                    className="mt-1.5 flex min-h-[44px] items-center rounded-xl border border-borderSubtle bg-surface px-3.5 text-sm text-ink"
                  >
                    Starts {companySettings.fiscalStartMonth}
                  </p>
                  <p className="mt-1 text-xs text-mutedInk">
                    Set when the company was created. Changing a year end needs a transitional period and a year-end close, so it isn&apos;t edited here.
                  </p>
                </div>
                <div className="sm:col-span-2 pt-2 text-xs font-semibold text-positive">
                  Signatories and bank details for printed statements and invoices
                </div>
                {settingsInput("signatoryOneName", "First signatory name", "comp-sig1-name")}
                {settingsInput("signatoryOneTitle", "First signatory title", "comp-sig1-title")}
                {settingsInput("signatoryTwoName", "Second signatory name", "comp-sig2-name")}
                {settingsInput("signatoryTwoTitle", "Second signatory title", "comp-sig2-title")}
                {settingsInput("bankName", "Bank name (for invoices)", "comp-bank-name")}
                {settingsInput("bankAccountName", "Account name", "comp-bank-account-name")}
                {settingsInput("bankAccountNumber", "Account number (NUBAN)", "comp-bank-account-number", {
                  inputMode: "numeric",
                  maxLength: 12,
                  placeholder: "10 digits",
                })}
                <div className="sm:col-span-2 flex items-center justify-end gap-3 pt-2">
                  {unsavedNote("company")}
                  <Button type="submit" variant="emerald" className="rounded-full">
                    Save Company Information
                  </Button>
                </div>
              </form>
            )}

            {/* Mode C2: Email Setup Editor */}
            {activeModule === "email" && (
              <form
                noValidate
                onSubmit={(e) => handleSaveCompanySettings(e, "email", "Email Setup")}
                className="mt-6 grid gap-5 sm:grid-cols-2"
              >
                <div className="sm:col-span-2 flex items-center gap-2 text-xs font-semibold text-positive">
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  <span>Invoice Delivery &amp; Payment Reminder Mailer</span>
                </div>
                {settingsInput("senderName", "Display Sender Name", "mail-sender", { required: true })}
                {settingsInput("replyToEmail", "Reply-To Work Email", "mail-reply", {
                  type: "email",
                  inputMode: "email",
                  placeholder: "accounts@yourcompany.ng",
                })}
                <div className="sm:col-span-2">
                  <p className="block text-xs font-semibold text-ink">Outbound Delivery Channel</p>
                  <p
                    id="mail-relay"
                    data-testid="mail-relay-status"
                    className="mt-1.5 flex min-h-[44px] items-center rounded-xl border border-borderSubtle bg-surface px-3.5 text-sm text-ink"
                  >
                    {emailProvider === "resend"
                      ? "Live delivery through Resend (server email settings are configured)"
                      : emailProvider === "none"
                        ? "Not configured: emails can't be sent until the server's email settings are added"
                        : "Development outbox: emails are kept at /dev/outbox, not sent to customers"}
                  </p>
                  <p className="mt-1 text-xs text-mutedInk">
                    Set by the server&apos;s email settings, not on this page.
                  </p>
                </div>
                <div className="sm:col-span-2 flex items-center justify-end gap-3 pt-2">
                  {unsavedNote("email")}
                  <Button type="submit" variant="emerald" className="rounded-full">
                    Save Email Setup
                  </Button>
                </div>
              </form>
            )}

            {/* Mode C3: Default Information Editor */}
            {activeModule === "defaults" && (
              <form
                noValidate
                onSubmit={(e) => handleSaveCompanySettings(e, "defaults", "Default Information")}
                className="mt-6 grid gap-5 sm:grid-cols-2"
              >
                <div className="sm:col-span-2 flex items-center gap-2 text-xs font-semibold text-positive">
                  <Settings2 className="h-4 w-4" aria-hidden="true" />
                  <span>Workspace Currency, Invoice Terms &amp; VAT Handling</span>
                </div>
                {(
                  [
                    [
                      "defaultTerms",
                      "Default Customer Payment Terms",
                      "def-terms",
                      PAYMENT_TERMS_OPTIONS.map((o) => ({ value: o, label: o })),
                      "New sales invoices and quotes start with these terms and their due date. A customer's own terms replace them.",
                    ],
                    [
                      "defaultVatRule",
                      "Default Tax & VAT Handling",
                      "def-vat",
                      VAT_RULE_OPTIONS,
                      "Whether new sales documents charge VAT. A customer's own VAT rule replaces it.",
                    ],
                  ] as const
                ).map(([field, label, id, options, hint]) => {
                  const value = (draftSettings[field] as string) ?? "";
                  const known = options.some((o) => o.value === value);
                  const error = fieldErrors[field];
                  return (
                    <div key={field}>
                      <label htmlFor={id} className="block text-xs font-semibold text-ink">
                        {label}
                      </label>
                      <select
                        id={id}
                        data-field={field}
                        value={value}
                        aria-invalid={error ? true : undefined}
                        aria-describedby={error ? `${id}-error` : `${id}-hint`}
                        onChange={(e) => setSettingField(field, e.target.value)}
                        className={`mt-1.5 min-h-[44px] w-full rounded-xl border bg-surfaceAlt px-3.5 text-sm text-ink ${
                          error ? "border-destructive" : "border-borderInteractive"
                        }`}
                      >
                        {!known && (
                          <option value={value} disabled>
                            {value ? `Not recognised: ${value} (choose one)` : "Choose…"}
                          </option>
                        )}
                        {options.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                      {error ? (
                        <p id={`${id}-error`} className="mt-1 text-xs font-medium text-destructive">
                          {error}
                        </p>
                      ) : (
                        <p id={`${id}-hint`} className="mt-1 text-xs text-mutedInk">
                          {hint}
                        </p>
                      )}
                    </div>
                  );
                })}
                <div className="sm:col-span-2">
                  <p className="block text-xs font-semibold text-ink">Functional Reporting Currency</p>
                  <p
                    id="def-currency"
                    className="mt-1.5 flex min-h-[44px] items-center rounded-xl border border-borderSubtle bg-surface px-3.5 tabular-nums text-sm text-ink"
                  >
                    {FUNCTIONAL_CURRENCY_LABEL}
                  </p>
                  <p className="mt-1 text-xs text-mutedInk">
                    Fixed: the books are kept in Naira (IAS 21 functional currency). Foreign-currency invoices aren&apos;t supported yet.
                  </p>
                </div>
                <div className="sm:col-span-2 flex items-center justify-end gap-3 pt-2">
                  {unsavedNote("defaults")}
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
