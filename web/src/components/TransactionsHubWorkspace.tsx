"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "framer-motion";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Filter,
  Layers,
  LayoutGrid,
  Pencil,
  PencilLine,
  Plus,
  PlusCircle,
  ReceiptText,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { CardGrid, DashboardPageHeader, StatCard } from "@/components/workspace/DashboardKit";
import { cashMovement } from "@/lib/posting-rules";
import { useWorkspaceMode } from "@/state/workspace-mode";
import { NairaAmount } from "@/components/ui/NairaAmount";
import {
  TRANSACTION_PILLARS,
  TRANSACTION_TYPES,
  formatNaira,
  getTransactionPillarMeta,
  getTransactionTypeMeta,
  type TransactionPillarId,
  type TransactionRecord,
  type TransactionStatus,
  type TransactionTypeId,
} from "@/components/transactions/transactions-data";
import {
  TRANSACTIONS_STORE_EVENT,
  loadTransactions,
  updateTransactionStatusInStore,
} from "@/components/transactions/transactions-store";
import { TransactionIconBadge } from "@/components/transactions/TransactionIconBadge";
import {
  PLAIN_TYPE_NAMES,
  SPECIALIST_TYPES,
  WHAT_HAPPENED_CHOICES,
  recordPaymentHref,
} from "@/components/transactions/plain-language";
import { outstandingByDocument } from "@/components/reports/ledger-report-rows";

export type TransactionsWorkspaceView = "create" | "list" | "edit";

function getStatusBadgeVariant(
  status: TransactionStatus,
): "emerald" | "iosBlue" | "amber" | "destructive" | "outline" | "secondary" {
  switch (status) {
    case "Paid":
    case "Cleared":
    case "Posted":
      return "emerald";
    case "Open":
      return "iosBlue";
    case "Pending":
      return "amber";
    case "Voided":
      return "destructive";
    case "Draft":
    default:
      return "outline";
  }
}

function getNextQuickStatus(status: TransactionStatus): TransactionStatus {
  if (status === "Draft" || status === "Pending") return "Posted";
  if (status === "Open") return "Paid";
  if (status === "Posted") return "Cleared";
  return "Posted";
}

function getQuickStatusActionLabel(status: TransactionStatus): string {
  if (status === "Draft" || status === "Pending") return "Post";
  if (status === "Open") return "Mark Paid";
  if (status === "Posted") return "Clear";
  return "Re-Post";
}

export function TransactionsHubWorkspace({
  workspaceId,
  initialPillar,
  initialType,
  initialChoice,
}: {
  readonly workspaceId?: string;
  readonly initialPillar?: TransactionPillarId;
  readonly initialType?: TransactionTypeId;
  readonly initialChoice?: TransactionsWorkspaceView;
}) {
  const { mode } = useWorkspaceMode();
  const prefersReduced = useReducedMotion();

  useEffect(() => {
    if (workspaceId && typeof window !== "undefined") {
      try {
        window.localStorage.setItem("nairabooks_active_workspace", workspaceId);
      } catch {
        // Ignore
      }
    }
  }, [workspaceId]);

  const resolvedTypeMeta = initialType
    ? getTransactionTypeMeta(initialType)
    : undefined;

  // The 3 Core Choices Gateway state: "create" | "list" | "edit"
  // Default to "list" so the full register and existing test expectations are active immediately
  const [activeChoice, setActiveChoice] = useState<TransactionsWorkspaceView>(
    initialChoice ?? (initialType ? "create" : "list"),
  );

  const [activePillar, setActivePillar] = useState<TransactionPillarId>(
    resolvedTypeMeta?.pillar ?? initialPillar ?? "money-in",
  );
  const [selectedType, setSelectedType] = useState<TransactionTypeId | "all">(
    resolvedTypeMeta?.id ?? "all",
  );
  const [creationCategoryFilter, setCreationCategoryFilter] = useState<
    TransactionPillarId | "all"
  >("all");
  const [creationSearch, setCreationSearch] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"All" | TransactionStatus>("All");
  const [transactions, setTransactions] = useState<readonly TransactionRecord[]>(() =>
    loadTransactions(workspaceId),
  );
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  /** Simple mode: the full type list and the specialist types are one click away. */
  const [showAllTypes, setShowAllTypes] = useState(false);
  const [showSpecialist, setShowSpecialist] = useState(false);
  const isSimple = mode !== "pro";
  /** Plain-English name in Simple mode, the accounting name in Pro mode. */
  const typeName = (t: { readonly id: TransactionTypeId; readonly label: string }) =>
    isSimple ? PLAIN_TYPE_NAMES[t.id] : t.label;

  useEffect(() => {
    function sync() {
      setTransactions(loadTransactions(workspaceId));
    }
    sync();
    window.addEventListener(TRANSACTIONS_STORE_EVENT, sync);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, sync);
  }, [workspaceId]);

  const currentPillarMeta = getTransactionPillarMeta(activePillar);

  const pillarTypes = useMemo(
    () => TRANSACTION_TYPES.filter((t) => t.pillar === activePillar),
    [activePillar],
  );

  const primaryCreateType: TransactionTypeId =
    selectedType === "all"
      ? pillarTypes[1]?.id ?? pillarTypes[0]?.id ?? "sales-invoicing"
      : selectedType;
  const primaryCreateMeta = getTransactionTypeMeta(primaryCreateType);

  const typeCounts = useMemo(() => {
    const counts = new Map<TransactionTypeId, number>();
    for (const tx of transactions) {
      counts.set(tx.typeId, (counts.get(tx.typeId) ?? 0) + 1);
    }
    return counts;
  }, [transactions]);

  /** What is still owed on each invoice / bill, for "Record payment". */
  const outstanding = useMemo(() => outstandingByDocument(transactions), [transactions]);

  const kpiSummary = useMemo(() => {
    let moneyIn = 0;
    let moneyOut = 0;
    let pendingCount = 0;
    let draftCount = 0;
    for (const tx of transactions) {
      if (tx.status === "Voided") continue;
      const cash = cashMovement(tx);
      moneyIn += cash.inNgn;
      moneyOut += cash.outNgn;
      if (tx.status === "Open" || tx.status === "Pending") {
        pendingCount += 1;
      }
      if (tx.status === "Draft") {
        draftCount += 1;
      }
    }
    return { moneyIn, moneyOut, pendingCount, draftCount };
  }, [transactions]);

  const visibleTransactions = useMemo(() => {
    const pillarTypeIds = new Set(pillarTypes.map((t) => t.id));
    const q = searchQuery.trim().toLowerCase();

    return transactions
      .filter((tx) => {
        if (selectedType === "all") {
          return pillarTypeIds.has(tx.typeId);
        }
        return tx.typeId === selectedType;
      })
      .filter((tx) => (statusFilter === "All" ? true : tx.status === statusFilter))
      .filter((tx) => {
        if (!q) return true;
        const meta = getTransactionTypeMeta(tx.typeId);
        return (
          tx.reference.toLowerCase().includes(q) ||
          tx.counterparty.toLowerCase().includes(q) ||
          tx.memo.toLowerCase().includes(q) ||
          meta.label.toLowerCase().includes(q) ||
          tx.paymentMethod.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [transactions, pillarTypes, selectedType, statusFilter, searchQuery]);

  const filteredCreationTypes = useMemo(() => {
    const q = creationSearch.trim().toLowerCase();
    return TRANSACTION_TYPES.filter((t) => {
      if (creationCategoryFilter !== "all" && t.pillar !== creationCategoryFilter) {
        return false;
      }
      if (isSimple && !showSpecialist && !q && SPECIALIST_TYPES.has(t.id)) return false;
      if (!q) return true;
      return (
        PLAIN_TYPE_NAMES[t.id].toLowerCase().includes(q) ||
        t.label.toLowerCase().includes(q) ||
        t.singularLabel.toLowerCase().includes(q) ||
        t.simpleSummary.toLowerCase().includes(q) ||
        t.proSummary.toLowerCase().includes(q)
      );
    });
  }, [creationCategoryFilter, creationSearch, isSimple, showSpecialist]);

  const editableTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return transactions
      .filter((tx) => (statusFilter === "All" ? true : tx.status === statusFilter))
      .filter((tx) => {
        if (!q) return true;
        const meta = getTransactionTypeMeta(tx.typeId);
        return (
          tx.reference.toLowerCase().includes(q) ||
          tx.counterparty.toLowerCase().includes(q) ||
          tx.memo.toLowerCase().includes(q) ||
          meta.label.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [transactions, statusFilter, searchQuery]);

  function handleSelectPillar(pillarId: TransactionPillarId) {
    setActivePillar(pillarId);
    setSelectedType("all");
    setStatusFilter("All");
  }

  function handleQuickStatusCycle(tx: TransactionRecord) {
    const nextStatus = getNextQuickStatus(tx.status);
    const { records } = updateTransactionStatusInStore(tx.id, nextStatus, workspaceId);
    setTransactions(records);
    setToastMessage(`Updated ${tx.reference} (${tx.counterparty}) to ${nextStatus}.`);
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 pb-sticky-clearance sm:px-6 sm:py-10 lg:px-10">
        <DashboardPageHeader
          pageTitle="Transactions"
          summary={`${transactions.length} ${transactions.length === 1 ? "record" : "records"} · ₦${Math.round(kpiSummary.moneyIn).toLocaleString("en-NG")} in and ₦${Math.round(kpiSummary.moneyOut).toLocaleString("en-NG")} out · ${kpiSummary.pendingCount} open or pending.`}
          tabs={[
            { id: "create", label: "Create New", testId: "hero-choice-create" },
            { id: "list", label: "Transaction List", testId: "hero-choice-list" },
            { id: "edit", label: "Edit a Transaction", testId: "hero-choice-edit" },
          ]}
          activeTab={activeChoice}
          onTabChange={setActiveChoice}
          tabsLabel="Choose transaction view"
          actions={
            <div className="flex items-center gap-2">
              <Badge variant="secondary">{TRANSACTION_TYPES.length} entry types</Badge>
              {mode === "pro" && <Badge variant="outline">IFRS · VAT 7.5% · WHT</Badge>}
            </div>
          }
        />

        {/* Live Status Toast */}
        <div aria-live="polite" className="min-h-[4px]">
          <AnimatePresence>
            {toastMessage && (
              <motion.div
                initial={prefersReduced ? false : { opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReduced ? undefined : { opacity: 0, y: -6 }}
                className="flex items-center justify-between gap-3 rounded-2xl bg-positiveSoft px-4 py-2.5 text-xs font-semibold text-positiveSoftInk"
              >
                <span className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {toastMessage}
                </span>
                <button
                  type="button"
                  onClick={() => setToastMessage(null)}
                  className="rounded-full px-2.5 py-1 text-xs font-semibold hover:bg-white/60"
                >
                  Dismiss
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* ========================================================================= */}
        {/* VIEW 1: CREATE NEW TRANSACTION STUDIO                                      */}
        {/* ========================================================================= */}
        {activeChoice === "create" && (
          <section
            key="view-create"
            className="animate-nb-rise rounded-2xl border border-borderSubtle bg-surface p-4 shadow-card motion-reduce:animate-none sm:p-6"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-semibold text-ink sm:text-xl">
                  {isSimple && !showAllTypes ? "What happened?" : "Record a New Transaction"}
                </h2>
                <p className="mt-1 text-[15px] text-mutedInk">
                  {isSimple && !showAllTypes
                    ? "Pick what happened and we'll open the right form for you."
                    : isSimple
                      ? "Everyday transactions, in plain words. The accounting name is shown underneath."
                      : "Select the transaction sheet you want to open. All 27 Nigerian business templates are pre-configured."}
                </p>
              </div>

              {/* Instant Search among 27 types */}
              <div className="relative sm:w-72">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-mutedInk" />
                <input
                  type="search"
                  value={creationSearch}
                  onChange={(e) => setCreationSearch(e.target.value)}
                  placeholder={isSimple ? "Search, e.g. rent, fees, salary..." : "Search among 27 types..."}
                  aria-label="Search transaction types"
                  className="min-h-[44px] w-full rounded-full border border-borderSubtle bg-surface pl-10 pr-4 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none"
                />
              </div>
            </div>

            {isSimple && !showAllTypes && !creationSearch.trim() ? (
              <>
                <ul aria-label="What happened?" className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {WHAT_HAPPENED_CHOICES.map((choice, idx) => {
                    const meta = getTransactionTypeMeta(choice.typeId);
                    return (
                      <li key={choice.typeId}>
                        <Link
                          href={`/transactions/${choice.typeId}/new`}
                          style={{ animationDelay: `${Math.min(idx, 9) * 30}ms` }}
                          className="group flex h-full animate-nb-rise items-start gap-3 rounded-2xl border border-borderSubtle bg-surface p-4 transition-colors hover:bg-surfaceAlt focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink motion-reduce:animate-none"
                        >
                          <TransactionIconBadge iconKey={meta.iconKey} tintBg={meta.tintBg} tintText={meta.tintText} />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-2">
                              <span className="text-[15px] font-semibold text-ink">{choice.title}</span>
                              <ArrowRight
                                className="h-4 w-4 shrink-0 text-mutedInk transition-transform duration-nb-fast group-hover:translate-x-0.5 motion-reduce:transition-none"
                                aria-hidden="true"
                              />
                            </span>
                            <span className="mt-1 block text-sm leading-relaxed text-mutedInk">{choice.hint}</span>
                            <span className="mt-2 block text-xs text-mutedInk">Opens: {meta.label}</span>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                <div className="mt-5 flex justify-center">
                  <button
                    type="button"
                    onClick={() => setShowAllTypes(true)}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-borderInteractive bg-surface px-5 text-sm font-medium text-ink transition-colors hover:bg-surfaceAlt focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                  >
                    <LayoutGrid className="h-4 w-4 text-mutedInk" aria-hidden="true" />
                    Not listed? Show all transaction types
                  </button>
                </div>
              </>
            ) : (
            <>
            {isSimple && (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={() => {
                    setShowAllTypes(false);
                    setCreationSearch("");
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3 text-sm font-medium text-ink transition-colors hover:bg-surfaceAlt focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                >
                  <ArrowRight className="h-4 w-4 rotate-180" aria-hidden="true" />
                  Back to &ldquo;What happened?&rdquo;
                </button>
              </div>
            )}
            {/* Category Filter Chips */}
            <div className="-mx-1 mt-5 flex items-center gap-1 overflow-x-auto px-1 no-scrollbar">
              <button
                type="button"
                aria-pressed={creationCategoryFilter === "all"}
                onClick={() => setCreationCategoryFilter("all")}
                className={`inline-flex min-h-[40px] shrink-0 items-center rounded-full px-3.5 text-sm font-medium whitespace-nowrap transition-colors ${
 creationCategoryFilter === "all"
 ? "bg-surfaceSubtle text-ink"
 : "text-mutedInk hover:bg-surfaceAlt hover:text-ink"
 }`}
              >
                {isSimple ? "All types" : "All 27 Types"}
              </button>
              {TRANSACTION_PILLARS.map((p) => {
                const isSelected = creationCategoryFilter === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setCreationCategoryFilter(p.id)}
                    className={`inline-flex min-h-[40px] shrink-0 items-center rounded-full px-3.5 text-sm font-medium whitespace-nowrap transition-colors ${
 isSelected
 ? "bg-surfaceSubtle text-ink"
 : "text-mutedInk hover:bg-surfaceAlt hover:text-ink"
 }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>

            {/* Grid of transaction types: dashboard cards */}
            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredCreationTypes.map((txType, idx) => {
                const count = typeCounts.get(txType.id) ?? 0;
                return (
                  <Link
                    key={txType.id}
                    href={`/transactions/${txType.id}/new`}
                    aria-label={`Record ${txType.singularLabel}`}
                    style={{ animationDelay: `${Math.min(idx, 9) * 30}ms` }}
                    className="group flex animate-nb-rise flex-col rounded-2xl border border-borderSubtle bg-surface p-5 transition-colors hover:bg-surfaceAlt focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink motion-reduce:animate-none"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <TransactionIconBadge
                        iconKey={txType.iconKey}
                        tintBg={txType.tintBg}
                        tintText={txType.tintText}
                        size="md"
                      />
                      <Badge variant={txType.direction === "IN" ? "emerald" : txType.direction === "OUT" ? "iosBlue" : "secondary"}>
                        {txType.direction === "IN" ? "Money In" : txType.direction === "OUT" ? "Money Out" : "Journal"}
                      </Badge>
                    </div>

                    <h3 className="mt-4 text-[15px] font-semibold text-ink">{typeName(txType)}</h3>
                    {isSimple && <p className="text-xs text-mutedInk">{txType.label}</p>}
                    <p className="mt-1 line-clamp-2 flex-1 text-sm leading-relaxed text-mutedInk">
                      {mode === "pro" ? txType.proSummary : txType.simpleSummary}
                    </p>

                    <div className="mt-4 flex items-center justify-between text-sm">
                      <span className="tabular-nums text-mutedInk">{count} recorded</span>
                      <span className="inline-flex items-center gap-1 font-medium text-ink">
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        Record {txType.singularLabel}
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
            {isSimple && !showSpecialist && !creationSearch.trim() && (
              <div className="mt-5 flex justify-center">
                <button
                  type="button"
                  onClick={() => setShowSpecialist(true)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 text-sm font-medium text-mutedInk transition-colors hover:bg-surfaceAlt hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                >
                  <Layers className="h-4 w-4" aria-hidden="true" />
                  Show {SPECIALIST_TYPES.size} specialist types (for accountants)
                </button>
              </div>
            )}
            </>
            )}
          </section>
        )}

        {/* ========================================================================= */}
        {/* VIEW 2: TRANSACTION LIST & REGISTER (Standard Mainstream View)            */}
        {/* ========================================================================= */}
        {activeChoice === "list" && (
          <>
            {/* Summary cards */}
            <CardGrid label="Transactions summary metrics" className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <StatCard
                label="Money In Recorded"
                value={<NairaAmount amount={kpiSummary.moneyIn} showDecimals={false} />}
                caption="Cash received from customers"
              />
              <StatCard
                label="Money Out Recorded"
                value={<NairaAmount amount={kpiSummary.moneyOut} showDecimals={false} />}
                caption="Cash paid to suppliers & staff"
              />
              <StatCard
                label="Open & Pending Items"
                value={`${kpiSummary.pendingCount} items`}
                caption="Actionable"
              />
            </CardGrid>

            {/* Main Cupertino Workspace Register Card */}
            <section
              aria-labelledby="transactions-hub-section-heading"
              className="rounded-2xl border border-borderSubtle bg-surface p-4 shadow-card sm:p-6"
            >
              {/* 6 Pillar Segmented Tabs */}
              <div
                role="tablist"
                aria-label="Transaction pillars"
                className="flex w-full max-w-full items-center gap-1 overflow-x-auto rounded-full bg-surfaceAlt p-1 no-scrollbar sm:w-auto sm:inline-flex"
              >
                {TRANSACTION_PILLARS.map((pillar) => {
                  const isSelected = pillar.id === activePillar;
                  return (
                    <button
                      key={pillar.id}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      onClick={() => handleSelectPillar(pillar.id)}
                      className={`relative inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-full px-4 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${
                        isSelected ? "text-ink" : "text-mutedInk hover:text-ink"
                      }`}
                    >
                      {isSelected && (
                        <motion.span
                          layoutId="tx-pillar-pill"
                          transition={{ type: "spring", stiffness: 380, damping: 30 }}
                          className="absolute inset-0 rounded-full bg-surface shadow-card"
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative z-10 flex items-center gap-2">
                        <span>{pillar.label}</span>
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Active Pillar Summary & Type Filter Pills */}
              <div className="mt-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2
                      id="transactions-hub-section-heading"
                      className="text-lg font-semibold text-ink sm:text-xl"
                    >
                      {currentPillarMeta.label}
                    </h2>
                    <p className="mt-1 text-[15px] text-mutedInk">
                      {mode === "pro"
                        ? currentPillarMeta.proNote
                        : currentPillarMeta.description}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
                      <label htmlFor="tx-search-input" className="sr-only">
                        Search transactions
                      </label>
                      <Search
                        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-mutedInk"
                        aria-hidden="true"
                      />
                      <input
                        id="tx-search-input"
                        type="search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search ref, party, memo..."
                        className="min-h-[44px] w-full rounded-full border border-borderSubtle bg-surface pl-10 pr-4 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none"
                      />
                    </div>
                    <label htmlFor="tx-status-filter" className="sr-only">
                      Filter transactions by status
                    </label>
                    <div className="relative">
                      <select
                        id="tx-status-filter"
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value as "All" | TransactionStatus)}
                        className="min-h-[44px] appearance-none rounded-full border border-borderSubtle bg-surface pl-4 pr-9 text-sm font-medium text-ink transition-colors hover:bg-surfaceAlt focus:border-ink focus:outline-none"
                      >
                        {(["All", "Posted", "Open", "Paid", "Pending", "Cleared", "Draft", "Voided"] as const).map((st) => (
                          <option key={st} value={st}>
                            {st === "All" ? "All statuses" : st}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mutedInk"
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                </div>

                {/* Type filters: quiet chips, soft grey when selected (dashboard style) */}
                <div
                  className="-mx-1 mt-4 flex items-center gap-1 overflow-x-auto no-scrollbar px-1"
                  role="group"
                  aria-label={`Filter by transaction type in ${currentPillarMeta.label}`}
                >
                  <button
                    type="button"
                    aria-pressed={selectedType === "all"}
                    onClick={() => setSelectedType("all")}
                    className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${
                      selectedType === "all"
                        ? "bg-surfaceSubtle text-ink"
                        : "text-mutedInk hover:bg-surfaceAlt hover:text-ink"
                    }`}
                  >
                    <span>All {currentPillarMeta.shortLabel}</span>
                  </button>

                  {pillarTypes.map((txType) => {
                    const isActive = selectedType === txType.id;
                    const count = typeCounts.get(txType.id) ?? 0;
                    // Simple mode: specialist types only appear once they hold records.
                    if (isSimple && SPECIALIST_TYPES.has(txType.id) && count === 0 && !isActive) return null;
                    return (
                      <button
                        key={txType.id}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => setSelectedType(txType.id)}
                        className={`inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-full px-3.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${
                          isActive
                            ? "bg-surfaceSubtle text-ink"
                            : "text-mutedInk hover:bg-surfaceAlt hover:text-ink"
                        }`}
                      >
                        <span>{typeName(txType)}</span>
                        <span className="tabular-nums text-xs text-mutedInk">{count}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Selected type: what it does + its create action */}
                {selectedType !== "all" && (
                  <div className="mt-3 flex animate-nb-rise flex-col gap-3 rounded-xl bg-surfaceAlt px-4 py-3 motion-reduce:animate-none sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-3">
                      <TransactionIconBadge
                        iconKey={primaryCreateMeta.iconKey}
                        tintBg={primaryCreateMeta.tintBg}
                        tintText={primaryCreateMeta.tintText}
                      />
                      <div>
                        <p className="text-sm font-semibold text-ink">{typeName(primaryCreateMeta)}</p>
                        <p className="text-sm text-mutedInk">
                          {mode === "pro"
                            ? primaryCreateMeta.proSummary
                            : primaryCreateMeta.simpleSummary}
                        </p>
                      </div>
                    </div>
                    <Link
                      href={`/transactions/${primaryCreateMeta.id}/new`}
                      className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primaryHover"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      <span>{isSimple ? PLAIN_TYPE_NAMES[primaryCreateMeta.id] : `New ${primaryCreateMeta.singularLabel}`}</span>
                    </Link>
                  </div>
                )}
              </div>

              {/* Register: dashboard list rows (icon tile, name + meta, status pill, amount, quiet actions) */}
              <div className="mt-4">
                {visibleTransactions.length === 0 ? (
                  <div className="rounded-xl bg-surfaceAlt px-6 py-10 text-center">
                    <p className="text-[15px] font-semibold text-ink">
                      No matching transactions in this view
                    </p>
                    <p className="mt-1 text-sm text-mutedInk">
                      Clear your search filter or create a new {primaryCreateMeta.singularLabel}.
                    </p>
                    <div className="mt-5">
                      <Link
                        href={`/transactions/${primaryCreateMeta.id}/new`}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primaryHover"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        <span>New {primaryCreateMeta.singularLabel}</span>
                      </Link>
                    </div>
                  </div>
                ) : (
                  <ul
                    data-testid="transactions-outline-list"
                    aria-label={`${currentPillarMeta.label} transactions register`}
                    className="divide-y divide-borderSubtle"
                  >
                    {visibleTransactions.map((tx, idx) => {
                      const meta = getTransactionTypeMeta(tx.typeId);
                      const owed = outstanding.get(tx.id) ?? 0;
                      const payHref = owed > 0 ? recordPaymentHref(tx.typeId, tx.counterparty, tx.id) : null;
                      const isReceivable = meta.direction === "IN";
                      const taxNotes = [
                        tx.vatAmountNgn > 0 ? "VAT 7.5%" : null,
                        tx.whtRatePct > 0 ? `WHT ${tx.whtRatePct}%` : null,
                      ].filter(Boolean);
                      return (
                        <li
                          key={tx.id}
                          style={{ animationDelay: `${Math.min(idx, 8) * 25}ms` }}
                          className={`flex animate-nb-rise flex-col gap-3 py-4 motion-reduce:animate-none sm:flex-row sm:items-center sm:justify-between ${
                            tx.status === "Voided" ? "opacity-60" : ""
                          }`}
                        >
                          <div className="flex min-w-0 items-start gap-3">
                            <TransactionIconBadge
                              iconKey={meta.iconKey}
                              tintBg={meta.tintBg}
                              tintText={meta.tintText}
                            />
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="truncate text-[15px] font-semibold text-ink">
                                  {tx.counterparty}
                                </h3>
                                <Badge variant={getStatusBadgeVariant(tx.status)}>{tx.status}</Badge>
                              </div>
                              <p className="text-sm text-mutedInk">
                                <span className="tabular-nums">{tx.reference}</span>
                                {[isSimple ? PLAIN_TYPE_NAMES[tx.typeId] : meta.singularLabel, tx.date, tx.paymentMethod, ...taxNotes]
                                  .filter(Boolean)
                                  .map((part) => ` · ${part}`)
                                  .join("")}
                              </p>
                              {tx.memo ? <p className="truncate text-sm text-mutedInk">{tx.memo}</p> : null}
                              {mode === "pro" && (
                                <p className="text-xs text-mutedInk">GL: {tx.bankOrGlAccount}</p>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center justify-between gap-2 pl-[3.25rem] sm:justify-end sm:pl-0">
                            <div className="mr-2 text-left sm:text-right">
                              <p className="nb-money-cell text-[15px] font-semibold tabular-nums text-ink">
                                {formatNaira(tx.amountNgn)}
                              </p>
                              <p className="text-xs text-mutedInk">
                                {payHref ? (
                                  <span className="font-medium text-warningSoftInk">
                                    {formatNaira(owed)} {isReceivable ? "still owed to you" : "still to pay"}
                                  </span>
                                ) : meta.direction === "IN" ? (
                                  "Money In"
                                ) : meta.direction === "OUT" ? (
                                  "Money Out"
                                ) : (
                                  "Entry Value"
                                )}
                              </p>
                            </div>

                            <div className="flex items-center gap-1">
                              {payHref && (
                                <Link
                                  href={payHref}
                                  aria-label={`Record payment for ${tx.reference} ${tx.counterparty}`}
                                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primaryHover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                                >
                                  {isReceivable ? (
                                    <ArrowDownLeft className="h-4 w-4" aria-hidden="true" />
                                  ) : (
                                    <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                                  )}
                                  Record payment
                                </Link>
                              )}
                              {tx.status !== "Voided" && !(isSimple && payHref) && (
                                <button
                                  type="button"
                                  onClick={() => handleQuickStatusCycle(tx)}
                                  className="inline-flex min-h-[40px] items-center rounded-full px-3 text-sm font-medium text-ink transition-colors hover:bg-surfaceSubtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                                >
                                  {getQuickStatusActionLabel(tx.status)}
                                </button>
                              )}

                              <Link
                                href={`/transactions/${tx.typeId}/${encodeURIComponent(tx.id)}`}
                                aria-label={`Edit ${tx.reference} ${tx.counterparty}`}
                                title="Edit"
                                className="inline-flex h-10 w-10 items-center justify-center rounded-full text-ink transition-colors hover:bg-surfaceSubtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                              >
                                <Pencil className="h-4 w-4" aria-hidden="true" />
                              </Link>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </section>
          </>
        )}

        {/* ========================================================================= */}
        {/* VIEW 3: EDIT & AUDIT TRANSACTIONS                                         */}
        {/* ========================================================================= */}
        {activeChoice === "edit" && (
          <section
            key="view-edit"
            className="animate-nb-rise rounded-2xl border border-borderSubtle bg-surface p-4 shadow-card motion-reduce:animate-none sm:p-6"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-semibold text-ink sm:text-xl">
                    Edit &amp; Manage Transactions
                  </h2>
                  <Badge variant="amber">
                    CAMA Sec 374 Audited
                  </Badge>
                </div>
                <p className="text-xs text-mutedInk">
                  Modify open records, finalize draft invoices, or post statutory reversal journal vouchers.
                </p>
              </div>

              <div className="relative sm:w-72">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-mutedInk" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Find record to edit..."
                  className="min-h-[44px] w-full rounded-full border border-borderSubtle bg-surface pl-10 pr-4 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none"
                />
              </div>
            </div>

            {/* Statutory Guidance Callout */}
            <div className="mt-5 flex items-start gap-3 rounded-xl bg-warningSoft px-4 py-3 text-sm text-warningSoftInk">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">Nigerian Statutory Accounting Invariant:</p>
                <p className="mt-0.5">
                  Under CAMA 2020 Section 374, posted accounting entries cannot be silently deleted. To correct an erroneous posted voucher, open its sheet and post an authorized <strong>Reversal Journal Entry</strong> with an audit reason.
                </p>
              </div>
            </div>

            {/* Quick Status Filters for Edit */}
            <div className="-mx-1 mt-5 flex items-center gap-1 overflow-x-auto px-1 no-scrollbar">
              {(["All", "Draft", "Open", "Pending", "Posted"] as const).map((st) => {
                const active = statusFilter === st;
                return (
                  <button
                    key={st}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStatusFilter(st)}
                    className={`inline-flex min-h-[40px] shrink-0 items-center rounded-full px-3.5 text-sm font-medium whitespace-nowrap transition-colors ${
 active
 ? "bg-surfaceSubtle text-ink"
 : "text-mutedInk hover:bg-surfaceAlt hover:text-ink"
 }`}
                  >
                    {st === "All" ? `All Records (${transactions.length})` : `${st} (${transactions.filter((t) => t.status === st).length})`}
                  </button>
                );
              })}
            </div>

            {/* List of editable records: dashboard list rows */}
            <ul aria-label="Editable transactions" className="mt-4 divide-y divide-borderSubtle">
              {editableTransactions.map((tx) => {
                const meta = getTransactionTypeMeta(tx.typeId);
                return (
                  <li
                    key={tx.id}
                    className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <TransactionIconBadge
                        iconKey={meta.iconKey}
                        tintBg={meta.tintBg}
                        tintText={meta.tintText}
                      />
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-[15px] font-semibold text-ink">{tx.counterparty}</span>
                          <Badge variant={getStatusBadgeVariant(tx.status)}>{tx.status}</Badge>
                        </div>
                        <p className="text-sm text-mutedInk">
                          <span className="tabular-nums">{tx.reference}</span> &middot; {meta.label} &middot; {tx.date}{" "}
                          {tx.paymentMethod ? <>&middot; {tx.paymentMethod} </> : null}&middot;{" "}
                          <span className="nb-money-cell font-semibold tabular-nums text-ink">{formatNaira(tx.amountNgn)}</span>
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 pl-[3.25rem] sm:pl-0">
                      {tx.status !== "Voided" && (
                        <button
                          type="button"
                          onClick={() => handleQuickStatusCycle(tx)}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3 text-sm font-medium text-ink transition-colors hover:bg-surfaceSubtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{getQuickStatusActionLabel(tx.status)}</span>
                        </button>
                      )}

                      <Link
                        href={`/transactions/${tx.typeId}/${encodeURIComponent(tx.id)}`}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-borderSubtle px-4 text-sm font-medium text-ink transition-colors hover:bg-surfaceSubtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit Full Sheet</span>
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </MotionConfig>
  );
}
