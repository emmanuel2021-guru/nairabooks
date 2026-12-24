"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "framer-motion";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Layers,
  LayoutGrid,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { CardGrid, DashboardPageHeader, StatCard } from "@/components/workspace/DashboardKit";
import { cashMovement } from "@/lib/posting-rules";
import { useWorkspaceMode } from "@/state/workspace-mode";
import { NairaAmount } from "@/components/ui/NairaAmount";
import {
  TRANSACTION_PILLARS,
  TRANSACTION_TYPES,
  formatNaira,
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
import { requisitionStage, stageLabel } from "@/components/transactions/requisition-rules";

/** "edit" is kept so old `?choice=edit` links still land on the list. */
export type TransactionsWorkspaceView = "create" | "list" | "edit";

type DirectionFilter = "all" | "IN" | "OUT" | "NEUTRAL";
type DateRange = "all" | "30d" | "month" | "year";

const STATUSES = ["Posted", "Open", "Paid", "Pending", "Cleared", "Draft", "Voided"] as const;

const DIRECTION_OPTIONS: readonly { readonly id: DirectionFilter; readonly label: string }[] = [
  { id: "all", label: "All" },
  { id: "IN", label: "Money in" },
  { id: "OUT", label: "Money out" },
  { id: "NEUTRAL", label: "Other" },
];

const DATE_RANGE_LABELS: Record<DateRange, string> = {
  all: "Any date",
  "30d": "Last 30 days",
  month: "This month",
  year: "This year",
};

function isoDay(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Earliest ISO date included in a range, or null for "any date". */
function dateRangeStart(range: DateRange, today: Date): string | null {
  if (range === "all") return null;
  if (range === "30d") {
    const d = new Date(today);
    d.setDate(d.getDate() - 30);
    return isoDay(d);
  }
  if (range === "month") return isoDay(new Date(today.getFullYear(), today.getMonth(), 1));
  return isoDay(new Date(today.getFullYear(), 0, 1));
}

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
  if (status === "Open") return "Mark paid";
  if (status === "Posted") return "Mark cleared";
  return "Re-post";
}

const FOCUS_RING =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

/** Row columns on wide screens: party · date · status · amount · actions. */
const ROW_GRID = "xl:grid-cols-[minmax(0,1fr)_5.5rem_6.5rem_9.5rem_11rem]";

const MENU_ITEM =
  "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium text-ink transition-colors hover:bg-surfaceSubtle focus-visible:bg-surfaceSubtle focus-visible:outline-none";

/** How long a status message stays before it goes away on its own. */
export const TOAST_MS = 4000;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "1 Dec", or "1 Dec 2025" outside the current year. Built by hand so it never depends on locale. */
function formatShortDate(iso: string, today: Date): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const base = `${d} ${MONTHS[m - 1]}`;
  return y === today.getFullYear() ? base : `${base} ${y}`;
}

/** Heading a record is grouped under, newest first. */
function dateGroupLabel(iso: string, today: Date): string {
  const todayIso = isoDay(today);
  if (iso > todayIso) return "Upcoming";
  if (iso === todayIso) return "Today";
  const weekAgo = new Date(today);
  weekAgo.setDate(weekAgo.getDate() - 7);
  if (iso > isoDay(weekAgo)) return "This week";
  if (iso >= isoDay(new Date(today.getFullYear(), today.getMonth(), 1))) return "Earlier this month";
  return "Earlier";
}

/** Auto-generated notes like "Sales Invoice recorded in NairaBooks" add nothing to a row. */
function isFillerMemo(memo: string): boolean {
  return /recorded in NairaBooks\.?$/i.test(memo.trim());
}

/** The ⋯ menu on a row: the less common actions, one click away. */
function RowMenu({
  label,
  open,
  onOpenChange,
  children,
}: {
  readonly label: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onOpenChange(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onOpenChange(false);
        ref.current?.querySelector<HTMLButtonElement>("button[aria-haspopup]")?.focus();
      }
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onOpenChange]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        className={`inline-flex h-9 w-9 items-center justify-center rounded-full text-mutedInk transition-colors hover:bg-surfaceSubtle hover:text-ink ${FOCUS_RING}`}
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={label}
          className="absolute right-0 top-full z-30 mt-1 w-48 rounded-xl border border-borderSubtle bg-surface p-1 shadow-lg"
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** A pill-shaped native select (keeps keyboard and screen-reader behaviour for free). */
function FilterSelect({
  id,
  label,
  value,
  onChange,
  active,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly active: boolean;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`min-h-[40px] max-w-full rounded-full [field-sizing:content] border pl-4 text-sm font-medium text-ink hover:bg-surfaceAlt ${
          active ? "border-ink bg-surfaceAlt" : "border-borderSubtle bg-surface"
        }`}
      >
        {children}
      </select>
    </div>
  );
}

export function TransactionsHubWorkspace({
  workspaceId,
  initialType,
  initialChoice,
}: {
  readonly workspaceId?: string;
  readonly initialType?: TransactionTypeId;
  readonly initialChoice?: TransactionsWorkspaceView;
}) {
  const { mode } = useWorkspaceMode();
  const prefersReduced = useReducedMotion();
  const isSimple = mode !== "pro";
  /** Plain-English name in Simple mode, the accounting name in Pro mode. */
  const typeName = (t: { readonly id: TransactionTypeId; readonly label: string }) =>
    isSimple ? PLAIN_TYPE_NAMES[t.id] : t.label;

  useEffect(() => {
    if (!workspaceId) return;
    try {
      window.localStorage.setItem("nairabooks_active_workspace", workspaceId);
    } catch {
      // Ignore
    }
  }, [workspaceId]);

  // ── Records ────────────────────────────────────────────────────────────────────────
  // Records live in browser storage, so they are read after mount: reading them during
  // render made the server HTML (demo data) differ from the client (the user's data).
  const [transactions, setTransactions] = useState<readonly TransactionRecord[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    function sync() {
      setTransactions(loadTransactions(workspaceId));
      setLoaded(true);
    }
    sync();
    window.addEventListener(TRANSACTIONS_STORE_EVENT, sync);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, sync);
  }, [workspaceId]);

  // ── Filters ────────────────────────────────────────────────────────────────────────
  const [searchQuery, setSearchQuery] = useState("");
  const [direction, setDirection] = useState<DirectionFilter>("all");
  const [typeFilter, setTypeFilter] = useState<TransactionTypeId | "all">(initialType ?? "all");
  const [statusFilter, setStatusFilter] = useState<"All" | TransactionStatus>("All");
  const [dateRange, setDateRange] = useState<DateRange>("all");

  const filtersActive =
    searchQuery.trim() !== "" ||
    direction !== "all" ||
    typeFilter !== "all" ||
    statusFilter !== "All" ||
    dateRange !== "all";

  function clearFilters() {
    setSearchQuery("");
    setDirection("all");
    setTypeFilter("all");
    setStatusFilter("All");
    setDateRange("all");
  }

  function handleDirection(next: DirectionFilter) {
    setDirection(next);
    if (typeFilter !== "all" && next !== "all" && getTransactionTypeMeta(typeFilter).direction !== next) {
      setTypeFilter("all");
    }
  }

  // ── "New transaction" picker ───────────────────────────────────────────────────────
  const [createOpen, setCreateOpen] = useState(initialChoice === "create");
  const [creationCategoryFilter, setCreationCategoryFilter] = useState<TransactionPillarId | "all">("all");
  const [creationSearch, setCreationSearch] = useState("");
  /** Simple mode: the full type list and the specialist types are one click away. */
  const [showAllTypes, setShowAllTypes] = useState(false);
  const [showSpecialist, setShowSpecialist] = useState(false);

  function handleCreateOpenChange(open: boolean) {
    setCreateOpen(open);
    if (!open) {
      setCreationSearch("");
      setCreationCategoryFilter("all");
      setShowAllTypes(false);
      setShowSpecialist(false);
    }
  }

  // Press "N" anywhere on the page (outside a text field) to start a new transaction.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "n" && e.key !== "N") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      e.preventDefault();
      setCreateOpen(true);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  /** Bumped on every message, so the same text shown twice still restarts the timer. */
  const [toastId, setToastId] = useState(0);
  function showToast(message: string) {
    setToastMessage(message);
    setToastId((n) => n + 1);
  }
  // Status messages clear themselves; Dismiss still closes one early.
  useEffect(() => {
    if (toastId === 0) return;
    const t = window.setTimeout(() => setToastMessage(null), TOAST_MS);
    return () => window.clearTimeout(t);
  }, [toastId]);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  // ── Derived data ───────────────────────────────────────────────────────────────────
  const typeCounts = useMemo(() => {
    const counts = new Map<TransactionTypeId, number>();
    for (const tx of transactions) {
      counts.set(tx.typeId, (counts.get(tx.typeId) ?? 0) + 1);
    }
    return counts;
  }, [transactions]);

  const statusCounts = useMemo(() => {
    const counts = new Map<TransactionStatus, number>();
    for (const tx of transactions) counts.set(tx.status, (counts.get(tx.status) ?? 0) + 1);
    return counts;
  }, [transactions]);

  /** What is still owed on each invoice / bill, for "Record payment". */
  const outstanding = useMemo(() => outstandingByDocument(transactions), [transactions]);

  const kpiSummary = useMemo(() => {
    let moneyIn = 0;
    let moneyOut = 0;
    let pendingCount = 0;
    for (const tx of transactions) {
      if (tx.status === "Voided") continue;
      const cash = cashMovement(tx);
      moneyIn += cash.inNgn;
      moneyOut += cash.outNgn;
      if (tx.status === "Open" || tx.status === "Pending") pendingCount += 1;
    }
    return { moneyIn, moneyOut, pendingCount };
  }, [transactions]);

  /** Type options, grouped by pillar, narrowed by the direction filter. */
  const typeGroups = useMemo(
    () =>
      TRANSACTION_PILLARS.map((pillar) => ({
        pillar,
        types: TRANSACTION_TYPES.filter((t) => {
          if (t.pillar !== pillar.id) return false;
          if (direction !== "all" && t.direction !== direction) return false;
          // Simple mode: specialist types only appear once they hold records.
          if (isSimple && SPECIALIST_TYPES.has(t.id) && !typeCounts.get(t.id) && t.id !== typeFilter) {
            return false;
          }
          return true;
        }),
      })).filter((g) => g.types.length > 0),
    [direction, isSimple, typeCounts, typeFilter],
  );

  const visibleTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const from = dateRangeStart(dateRange, new Date());
    return transactions
      .filter((tx) => {
        const meta = getTransactionTypeMeta(tx.typeId);
        if (direction !== "all" && meta.direction !== direction) return false;
        if (typeFilter !== "all" && tx.typeId !== typeFilter) return false;
        if (statusFilter !== "All" && tx.status !== statusFilter) return false;
        if (from && tx.date < from) return false;
        if (!q) return true;
        return (
          tx.reference.toLowerCase().includes(q) ||
          tx.counterparty.toLowerCase().includes(q) ||
          tx.memo.toLowerCase().includes(q) ||
          meta.label.toLowerCase().includes(q) ||
          PLAIN_TYPE_NAMES[tx.typeId].toLowerCase().includes(q) ||
          tx.paymentMethod.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [transactions, direction, typeFilter, statusFilter, dateRange, searchQuery]);

  const filteredCreationTypes = useMemo(() => {
    const q = creationSearch.trim().toLowerCase();
    return TRANSACTION_TYPES.filter((t) => {
      if (creationCategoryFilter !== "all" && t.pillar !== creationCategoryFilter) return false;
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

  const selectedTypeMeta = typeFilter === "all" ? null : getTransactionTypeMeta(typeFilter);

  // Only read after mount (rows and the summary render after the records load).
  const today = useMemo(() => new Date(), [transactions]); // eslint-disable-line react-hooks/exhaustive-deps

  const groupedTransactions = useMemo(() => {
    const groups: { label: string; items: TransactionRecord[] }[] = [];
    for (const tx of visibleTransactions) {
      const label = dateGroupLabel(tx.date, today);
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.items.push(tx);
      else groups.push({ label, items: [tx] });
    }
    return groups;
  }, [visibleTransactions, today]);

  /** The user's most-recorded types, offered first in the picker. */
  const usualTypes = useMemo(
    () =>
      [...typeCounts.entries()]
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([id]) => getTransactionTypeMeta(id)),
    [typeCounts],
  );

  function handleQuickStatusCycle(tx: TransactionRecord) {
    const nextStatus = getNextQuickStatus(tx.status);
    const { records } = updateTransactionStatusInStore(tx.id, nextStatus, workspaceId);
    setTransactions(records);
    showToast(`Updated ${tx.reference} (${tx.counterparty}) to ${nextStatus}.`);
  }

  // The cards carry the totals; the heading says where things stand instead of repeating them.
  const latest = transactions.reduce<string | null>((max, tx) => (!max || tx.date > max ? tx.date : max), null);
  const summary = !loaded
    ? "Loading your transactions…"
    : !latest
      ? "Nothing recorded yet. Press New transaction to record your first."
      : `Last entry ${formatShortDate(latest, today)}. ${
          kpiSummary.pendingCount === 0
            ? "Nothing is waiting on you."
            : `${kpiSummary.pendingCount} ${kpiSummary.pendingCount === 1 ? "item is" : "items are"} open or pending.`
        }`;

  const pillClass = (selected: boolean) =>
    `inline-flex min-h-[40px] shrink-0 items-center rounded-full px-3.5 text-sm font-medium whitespace-nowrap transition-colors ${FOCUS_RING} ${
      selected ? "bg-surfaceSubtle text-ink" : "text-mutedInk hover:bg-surfaceAlt hover:text-ink"
    }`;

  return (
    <MotionConfig reducedMotion="user">
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 pb-sticky-clearance sm:px-6 sm:py-10 lg:px-10">
        <DashboardPageHeader
          pageTitle="Transactions"
          summary={summary}
          onRefresh={() => {
            setTransactions(loadTransactions(workspaceId));
            showToast("Figures refreshed.");
          }}
          actions={
            <div className="flex items-center gap-2">
              {mode === "pro" && <Badge variant="outline">IFRS · VAT 7.5% · WHT</Badge>}
              <button
                type="button"
                data-testid="new-transaction-button"
                onClick={() => setCreateOpen(true)}
                aria-keyshortcuts="N"
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primaryHover ${FOCUS_RING}`}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                New transaction
                <kbd className="hidden rounded border border-white/30 px-1.5 text-[11px] font-medium leading-5 opacity-80 sm:inline">
                  N
                </kbd>
              </button>
            </div>
          }
        />

        {/* Live status toast */}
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

        {/* Summary cards */}
        <CardGrid label="Transactions summary metrics" className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard
            label="Money In Recorded"
            value={loaded ? <NairaAmount amount={kpiSummary.moneyIn} showDecimals={false} /> : "—"}
            caption="Cash received from customers"
          />
          <StatCard
            label="Money Out Recorded"
            value={loaded ? <NairaAmount amount={kpiSummary.moneyOut} showDecimals={false} /> : "—"}
            caption="Cash paid to suppliers & staff"
          />
          <StatCard
            label="Open & Pending Items"
            value={loaded ? `${kpiSummary.pendingCount} items` : "—"}
            caption="Actionable"
          />
        </CardGrid>

        {/* The register: one list, one filter bar */}
        <section aria-labelledby="transactions-hub-section-heading">
          <h2 id="transactions-hub-section-heading" className="sr-only">
            All transactions
          </h2>

          {/* Stays in reach while scrolling a long list. */}
          <div className="sticky top-16 z-20 -mx-4 flex flex-col gap-3 border-b border-borderSubtle bg-canvas/95 px-4 pb-3 pt-3 backdrop-blur-md sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
              <div className="relative min-w-0 flex-1">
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
                  placeholder="Search by customer, supplier, reference or note…"
                  className="min-h-[44px] w-full rounded-full border border-borderSubtle bg-surface pl-10 pr-4 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none"
                />
              </div>

              <div
                role="group"
                aria-label="Money direction"
                className="flex shrink-0 items-center gap-1 overflow-x-auto rounded-full bg-surfaceAlt p-1 no-scrollbar"
              >
                {DIRECTION_OPTIONS.map((opt) => {
                  const selected = direction === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleDirection(opt.id)}
                      className={`relative inline-flex min-h-[36px] shrink-0 items-center rounded-full px-4 text-sm font-medium whitespace-nowrap transition-colors ${FOCUS_RING} ${
                        selected ? "text-ink" : "text-mutedInk hover:text-ink"
                      }`}
                    >
                      {selected && (
                        <motion.span
                          layoutId="tx-direction-pill"
                          transition={{ type: "spring", stiffness: 380, damping: 30 }}
                          className="absolute inset-0 rounded-full bg-surface shadow-card"
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative z-10">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <FilterSelect
                id="tx-type-filter"
                label="Filter by transaction type"
                value={typeFilter}
                active={typeFilter !== "all"}
                onChange={(v) => setTypeFilter(v as TransactionTypeId | "all")}
              >
                <option value="all">All types</option>
                {typeGroups.map(({ pillar, types }) => (
                  <optgroup key={pillar.id} label={pillar.label}>
                    {types.map((t) => (
                      <option key={t.id} value={t.id}>
                        {`${typeName(t)} (${typeCounts.get(t.id) ?? 0})`}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </FilterSelect>

              <FilterSelect
                id="tx-status-filter"
                label="Filter transactions by status"
                value={statusFilter}
                active={statusFilter !== "All"}
                onChange={(v) => setStatusFilter(v as "All" | TransactionStatus)}
              >
                <option value="All">All statuses</option>
                {STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {`${st} (${statusCounts.get(st) ?? 0})`}
                  </option>
                ))}
              </FilterSelect>

              <FilterSelect
                id="tx-date-filter"
                label="Filter by date"
                value={dateRange}
                active={dateRange !== "all"}
                onChange={(v) => setDateRange(v as DateRange)}
              >
                {(Object.keys(DATE_RANGE_LABELS) as DateRange[]).map((r) => (
                  <option key={r} value={r}>
                    {DATE_RANGE_LABELS[r]}
                  </option>
                ))}
              </FilterSelect>

              {filtersActive && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3 text-sm font-medium text-mutedInk transition-colors hover:bg-surfaceAlt hover:text-ink ${FOCUS_RING}`}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                  Clear filters
                </button>
              )}

              <div className="ml-auto flex items-center gap-2">
                {loaded && (
                  <p className="text-sm tabular-nums text-mutedInk" aria-live="polite">
                    {filtersActive
                      ? `Showing ${visibleTransactions.length} of ${transactions.length}`
                      : `${transactions.length} ${transactions.length === 1 ? "record" : "records"}`}
                  </p>
                )}
                {selectedTypeMeta && (
                  <Link
                    href={`/transactions/${selectedTypeMeta.id}/new`}
                    className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-borderInteractive px-3.5 text-sm font-medium text-ink transition-colors hover:bg-surfaceAlt ${FOCUS_RING}`}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    {isSimple ? PLAIN_TYPE_NAMES[selectedTypeMeta.id] : `New ${selectedTypeMeta.singularLabel}`}
                  </Link>
                )}
              </div>
            </div>
          </div>

          {/* Rows */}
          <div className="mt-2">
            {!loaded ? (
              <ul aria-busy="true" aria-label="Loading transactions" className="divide-y divide-borderSubtle">
                {[0, 1, 2].map((i) => (
                  <li key={i} className="flex items-center gap-3 py-4">
                    <span className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-surfaceAlt motion-reduce:animate-none" />
                    <span className="flex-1 space-y-2">
                      <span className="block h-3.5 w-1/3 animate-pulse rounded bg-surfaceAlt motion-reduce:animate-none" />
                      <span className="block h-3 w-1/2 animate-pulse rounded bg-surfaceAlt motion-reduce:animate-none" />
                    </span>
                    <span className="h-4 w-20 animate-pulse rounded bg-surfaceAlt motion-reduce:animate-none" />
                  </li>
                ))}
              </ul>
            ) : visibleTransactions.length === 0 ? (
              <div className="mt-4 rounded-xl bg-surfaceAlt px-6 py-10 text-center">
                <p className="text-sm font-semibold text-ink">No matching transactions in this view</p>
                <p className="mt-1 text-sm text-mutedInk">
                  {filtersActive
                    ? "Try clearing your filters, or record something new."
                    : "Nothing recorded yet. Record your first transaction to get started."}
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  {filtersActive && (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className={`inline-flex min-h-[44px] items-center gap-2 rounded-full border border-borderInteractive bg-surface px-5 text-sm font-medium text-ink transition-colors hover:bg-surfaceSubtle ${FOCUS_RING}`}
                    >
                      Clear filters
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCreateOpen(true)}
                    className={`inline-flex min-h-[44px] items-center gap-2 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primaryHover ${FOCUS_RING}`}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    New transaction
                  </button>
                </div>
              </div>
            ) : (
              <div data-testid="transactions-outline-list">
                {/* Column labels (wide screens only; each row also reads on its own) */}
                <div
                  aria-hidden="true"
                  className={`hidden gap-4 px-3 pb-2 pt-3 text-xs font-medium uppercase tracking-wide text-mutedInk xl:grid ${ROW_GRID}`}
                >
                  <span>Party</span>
                  <span>Date</span>
                  <span>Status</span>
                  <span className="text-right">Amount</span>
                  <span />
                </div>
                {groupedTransactions.map((group) => (
                  <section key={group.label} aria-label={group.label} className="pb-2">
                    <h3 className="px-3 pb-1.5 pt-4 text-xs font-semibold text-mutedInk">
                      {group.label}
                    </h3>
                    <ul aria-label={`${group.label} transactions`} className="space-y-0.5">
                      {group.items.map((tx) => {
                        const meta = getTransactionTypeMeta(tx.typeId);
                        const owed = outstanding.get(tx.id) ?? 0;
                        const payHref = owed > 0 ? recordPaymentHref(tx.typeId, tx.counterparty, tx.id) : null;
                        const isReceivable = meta.direction === "IN";
                        const editHref = `/transactions/${tx.typeId}/${encodeURIComponent(tx.id)}`;
                        const subtitle = [tx.reference, isSimple ? PLAIN_TYPE_NAMES[tx.typeId] : meta.singularLabel];
                        if (mode === "pro") {
                          if (tx.vatAmountNgn > 0) subtitle.push("VAT 7.5%");
                          if (tx.whtRatePct > 0) subtitle.push(`WHT ${tx.whtRatePct}%`);
                        }
                        return (
                          <li
                            key={tx.id}
                            className={`group relative flex flex-col gap-2 rounded-xl px-3 py-3 transition-colors hover:bg-surfaceAlt xl:grid xl:items-center xl:gap-4 ${ROW_GRID} ${
                              tx.status === "Voided" ? "opacity-60" : ""
                            } ${
                              // Lift the row whose menu is open above the rows below it
                              // (their action buttons sit on their own z-10 layer).
                              openMenuId === tx.id ? "z-20" : ""
                            }`}
                          >
                            {/* The whole row opens the record. */}
                            <Link
                              href={editHref}
                              aria-label={`Edit ${tx.reference} ${tx.counterparty}`}
                              className={`absolute inset-0 rounded-xl ${FOCUS_RING}`}
                            />

                            <div className="flex min-w-0 items-center gap-3">
                              <TransactionIconBadge iconKey={meta.iconKey} tintBg={meta.tintBg} tintText={meta.tintText} />
                              <div className="min-w-0">
                                <h4 className="truncate text-sm font-semibold text-ink">{tx.counterparty}</h4>
                                <p className="truncate text-sm text-mutedInk">
                                  <span className="tabular-nums">{subtitle.join(" · ")}</span>
                                  <span className="xl:hidden"> · {formatShortDate(tx.date, today)}</span>
                                </p>
                                {tx.memo && !isFillerMemo(tx.memo) ? (
                                  <p className="truncate text-xs text-mutedInk">{tx.memo}</p>
                                ) : null}
                                {mode === "pro" && tx.bankOrGlAccount ? (
                                  <p className="truncate text-xs text-mutedInk">GL: {tx.bankOrGlAccount}</p>
                                ) : null}
                              </div>
                            </div>

                            <p className="hidden text-sm tabular-nums text-inkBody xl:block">
                              <time dateTime={tx.date}>{formatShortDate(tx.date, today)}</time>
                            </p>

                            <div className="flex items-center gap-3 pl-[3.25rem] xl:contents">
                              <span className="mr-auto xl:mr-0">
                                <Badge variant={getStatusBadgeVariant(tx.status)}>
                                  {tx.typeId === "select-for-purchase-orders" ? stageLabel(requisitionStage(tx)) : tx.status}
                                </Badge>
                              </span>

                              <div className="text-right">
                                <p className="nb-money-cell text-sm font-semibold tabular-nums text-ink">
                                  {formatNaira(tx.amountNgn)}
                                </p>
                                {payHref ? (
                                  <p className="text-xs font-medium text-warningSoftInk">
                                    {formatNaira(owed)} {isReceivable ? "still owed to you" : "still to pay"}
                                  </p>
                                ) : null}
                              </div>

                              <div className="relative z-10 flex items-center justify-end gap-1">
                                {payHref && (
                                  <Link
                                    href={payHref}
                                    aria-label={`Record payment for ${tx.reference} ${tx.counterparty}`}
                                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primaryHover ${FOCUS_RING}`}
                                  >
                                    {isReceivable ? (
                                      <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden="true" />
                                    ) : (
                                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                                    )}
                                    Record payment
                                  </Link>
                                )}
                                <RowMenu
                                  label={`More actions for ${tx.reference} ${tx.counterparty}`}
                                  open={openMenuId === tx.id}
                                  onOpenChange={(open) => setOpenMenuId(open ? tx.id : null)}
                                >
                                  {tx.status !== "Voided" && tx.typeId !== "select-for-purchase-orders" && (
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenMenuId(null);
                                        handleQuickStatusCycle(tx);
                                      }}
                                      className={MENU_ITEM}
                                    >
                                      <CheckCircle2 className="h-4 w-4 text-mutedInk" aria-hidden="true" />
                                      {getQuickStatusActionLabel(tx.status)}
                                    </button>
                                  )}
                                  <Link href={editHref} role="menuitem" className={MENU_ITEM}>
                                    <Pencil className="h-4 w-4 text-mutedInk" aria-hidden="true" />
                                    Open and edit
                                  </Link>
                                </RowMenu>
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </div>

          <p className="mt-4 flex items-start gap-2 border-t border-borderSubtle px-3 pt-4 text-xs text-mutedInk">
            <ShieldCheck className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Posted entries can&rsquo;t be deleted (CAMA 2020 s.374). To fix one, open it and post a reversal with a
              reason.
            </span>
          </p>
        </section>

        {/* "New transaction" picker */}
        <Dialog open={createOpen} onOpenChange={handleCreateOpenChange}>
          <DialogContent className="max-h-[88vh] w-[calc(100%-2rem)] max-w-4xl gap-0 overflow-y-auto border-borderSubtle bg-surface p-5 sm:rounded-2xl sm:p-6">
            <div className="flex flex-col gap-3 pr-8 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <DialogTitle className="text-lg font-semibold text-ink sm:text-xl">
                  {isSimple && !showAllTypes ? "What happened?" : "Record a New Transaction"}
                </DialogTitle>
                <DialogDescription className="mt-1 text-sm text-mutedInk">
                  {isSimple && !showAllTypes
                    ? "Pick what happened and we'll open the right form for you."
                    : isSimple
                      ? "Everyday transactions, in plain words. The accounting name is shown underneath."
                      : `Select the transaction sheet you want to open. All ${TRANSACTION_TYPES.length} Nigerian business templates are pre-configured.`}
                </DialogDescription>
              </div>
              <div className="relative sm:w-72">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-mutedInk" />
                <input
                  type="search"
                  value={creationSearch}
                  onChange={(e) => setCreationSearch(e.target.value)}
                  placeholder={isSimple ? "Search, e.g. rent, fees, salary..." : `Search among ${TRANSACTION_TYPES.length} types...`}
                  aria-label="Search transaction types"
                  className="min-h-[44px] w-full rounded-full border border-borderSubtle bg-surface pl-10 pr-4 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none"
                />
              </div>
            </div>

            {isSimple && !showAllTypes && !creationSearch.trim() ? (
              <>
                {usualTypes.length > 0 && (
                  <div className="mt-5">
                    <p className="text-xs font-semibold text-mutedInk">Your usual</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {usualTypes.map((t) => (
                        <Link
                          key={t.id}
                          href={`/transactions/${t.id}/new`}
                          className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-borderInteractive px-3.5 text-sm font-medium text-ink transition-colors hover:bg-surfaceAlt ${FOCUS_RING}`}
                        >
                          <Plus className="h-4 w-4 text-mutedInk" aria-hidden="true" />
                          {PLAIN_TYPE_NAMES[t.id]}
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
                <ul aria-label="What happened?" className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {WHAT_HAPPENED_CHOICES.map((choice) => {
                    const meta = getTransactionTypeMeta(choice.typeId);
                    return (
                      <li key={choice.typeId}>
                        <Link
                          href={`/transactions/${choice.typeId}/new`}
                          className={`group flex h-full items-start gap-3 rounded-2xl border border-borderSubtle bg-surface p-4 transition-colors hover:bg-surfaceAlt ${FOCUS_RING}`}
                        >
                          <TransactionIconBadge iconKey={meta.iconKey} tintBg={meta.tintBg} tintText={meta.tintText} />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-ink">{choice.title}</span>
                              <ArrowRight
                                className="h-4 w-4 shrink-0 text-mutedInk transition-transform duration-nb-fast group-hover:translate-x-0.5 motion-reduce:transition-none"
                                aria-hidden="true"
                              />
                            </span>
                            <span className="mt-1 block text-sm leading-relaxed text-mutedInk">{choice.hint}</span>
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
                    className={`inline-flex min-h-[44px] items-center gap-2 rounded-full border border-borderInteractive bg-surface px-5 text-sm font-medium text-ink transition-colors hover:bg-surfaceAlt ${FOCUS_RING}`}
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
                      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3 text-sm font-medium text-ink transition-colors hover:bg-surfaceAlt ${FOCUS_RING}`}
                    >
                      <ArrowRight className="h-4 w-4 rotate-180" aria-hidden="true" />
                      Back to &ldquo;What happened?&rdquo;
                    </button>
                  </div>
                )}
                <div className="-mx-1 mt-5 flex items-center gap-1 overflow-x-auto px-1 no-scrollbar">
                  <button
                    type="button"
                    aria-pressed={creationCategoryFilter === "all"}
                    onClick={() => setCreationCategoryFilter("all")}
                    className={pillClass(creationCategoryFilter === "all")}
                  >
                    {isSimple ? "All types" : `All ${TRANSACTION_TYPES.length} Types`}
                  </button>
                  {TRANSACTION_PILLARS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={creationCategoryFilter === p.id}
                      onClick={() => setCreationCategoryFilter(p.id)}
                      className={pillClass(creationCategoryFilter === p.id)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {filteredCreationTypes.map((txType) => {
                    const count = typeCounts.get(txType.id) ?? 0;
                    return (
                      <Link
                        key={txType.id}
                        href={`/transactions/${txType.id}/new`}
                        aria-label={`Record ${txType.singularLabel}`}
                        className={`group flex flex-col rounded-2xl border border-borderSubtle bg-surface p-5 transition-colors hover:bg-surfaceAlt ${FOCUS_RING}`}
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
                        <h3 className="mt-4 text-sm font-semibold text-ink">{typeName(txType)}</h3>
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
                      className={`inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 text-sm font-medium text-mutedInk transition-colors hover:bg-surfaceAlt hover:text-ink ${FOCUS_RING}`}
                    >
                      <Layers className="h-4 w-4" aria-hidden="true" />
                      Show {SPECIALIST_TYPES.size} specialist types (for accountants)
                    </button>
                  </div>
                )}
              </>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </MotionConfig>
  );
}
