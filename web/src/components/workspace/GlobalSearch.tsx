"use client";

/**
 * "Search or jump to…" in the top bar: one box that opens any page, report, new-transaction
 * form or recent record. Opens with the button or Ctrl+K / Cmd+K.
 */
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { BarChart3, CornerDownLeft, FileText, LayoutList, Plus, Search, X } from "lucide-react";
import { WHAT_HAPPENED_CHOICES } from "@/components/transactions/plain-language";

export interface SearchDestination {
  readonly id: string;
  readonly group: "Pages" | "Create" | "Reports" | "Recent";
  readonly label: string;
  readonly hint?: string;
  readonly href: string;
  /** Extra words that should also find it. */
  readonly keywords?: string;
}

const PAGES: readonly SearchDestination[] = [
  { id: "p-overview", group: "Pages", label: "Overview", href: "/overview", keywords: "dashboard home" },
  { id: "p-transactions", group: "Pages", label: "Transactions", href: "/transactions", keywords: "invoices bills receipts" },
  { id: "p-reconcile", group: "Pages", label: "Reconcile", href: "/reconcile", keywords: "bank feed match statement" },
  { id: "p-reports", group: "Pages", label: "Reports", href: "/reports" },
  { id: "p-admin", group: "Pages", label: "Admin", href: "/admin", keywords: "settings records" },
  { id: "p-customers", group: "Pages", label: "Customers", hint: "Admin", href: "/admin?module=customers" },
  { id: "p-vendors", group: "Pages", label: "Suppliers", hint: "Admin", href: "/admin?module=vendors", keywords: "vendors" },
  { id: "p-accounts", group: "Pages", label: "Chart of accounts", hint: "Admin", href: "/admin?module=accounts", keywords: "ifrs gl" },
  { id: "p-journal", group: "Pages", label: "General journal", href: "/books/journal", keywords: "vouchers ledger" },
  { id: "p-tax", group: "Pages", label: "Tax engine", href: "/tax", keywords: "vat paye wht" },
  { id: "p-operations", group: "Pages", label: "Operations", href: "/operations" },
];

const CREATE: readonly SearchDestination[] = WHAT_HAPPENED_CHOICES.map((c) => ({
  id: `c-${c.typeId}`,
  group: "Create",
  label: c.title,
  hint: "New",
  href: `/transactions/${c.typeId}/new`,
  keywords: `new add record ${c.hint}`,
}));

const REPORTS: readonly SearchDestination[] = [
  ["income-statement", "Profit & loss", "income statement"],
  ["balance-sheet", "Balance sheet", "financial position"],
  ["aged-receivables", "Aged receivables", "who owes me customers"],
  ["aged-payables", "Aged payables", "what i owe suppliers bills"],
  ["trial-balance", "Trial balance", ""],
  ["invoice-register", "Invoice register", "customer invoices"],
  ["budget-vs-actual", "Budget vs actual", ""],
  ["payroll-register", "Payroll register", "paye pension"],
].map(([id, label, keywords]) => ({
  id: `r-${id}`,
  group: "Reports" as const,
  label: label!,
  hint: "Report",
  href: `/reports?report=${id}`,
  keywords: keywords!,
}));

/** Destinations whose words match every word typed. Exported for tests. */
export function searchDestinations(query: string, recents: readonly SearchDestination[] = []): SearchDestination[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const all = [...recents, ...PAGES, ...CREATE, ...REPORTS];
  if (words.length === 0) return [...recents, ...PAGES.slice(0, 5), ...CREATE.slice(0, 4)];
  const text = (d: SearchDestination) => `${d.label} ${d.hint ?? ""} ${d.keywords ?? ""}`.toLowerCase();
  return all
    .map((d, i) => ({ d, i, label: words.every((w) => d.label.toLowerCase().includes(w)) }))
    .filter(({ d }) => words.every((w) => text(d).includes(w)))
    .sort((a, b) => Number(b.label) - Number(a.label) || a.i - b.i)
    .map(({ d }) => d)
    .slice(0, 12);
}

const GROUP_ICON: Record<SearchDestination["group"], React.ComponentType<{ className?: string }>> = {
  Pages: LayoutList,
  Create: Plus,
  Reports: BarChart3,
  Recent: FileText,
};

export function GlobalSearch({
  recents = [],
  shortcuts = true,
}: {
  readonly recents?: readonly SearchDestination[];
  /** Off where the page has its own Ctrl+K finder (Admin). */
  readonly shortcuts?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [isMac, setIsMac] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const results = useMemo(() => searchDestinations(query, recents), [query, recents]);

  useEffect(() => setIsMac(/Mac|iPhone|iPad/.test(navigator.platform)), []);

  useEffect(() => {
    if (!shortcuts) return;
    // Ctrl+K / Cmd+K only: "/" stays with each page's own search box (Reports, Admin).
    function onKey(e: KeyboardEvent) {
      if ((e.key === "k" || e.key === "K") && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcuts]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      inputRef.current?.focus();
    }
  }, [open]);

  useEffect(() => setActiveIndex(0), [query]);

  useEffect(() => {
    if (!open) return;
    document.getElementById(`${listId}-opt-${activeIndex}`)?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex, open, listId]);

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function go(index: number) {
    if (!results[index]) return;
    document.getElementById(`${listId}-opt-${index}`)?.click();
  }

  function onInputKey(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(activeIndex);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Search or jump to"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center gap-2 rounded-full border border-borderSubtle bg-surface text-sm text-mutedInk transition-colors duration-nb-fast hover:border-borderInteractive hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink sm:w-64 sm:justify-start sm:pl-3.5 sm:pr-2"
      >
        <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="hidden flex-1 text-left sm:inline">Search or jump to…</span>
        {shortcuts ? (
          <kbd className="hidden rounded-md border border-borderSubtle bg-surfaceAlt px-1.5 py-0.5 font-sans text-xs text-mutedInk sm:inline">
            {isMac ? "⌘K" : "Ctrl K"}
          </kbd>
        ) : null}
      </button>

      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[80] flex items-start justify-center bg-night/40 px-4 pt-[12vh] backdrop-blur-[2px]"
            onMouseDown={close}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Search or jump to"
              onMouseDown={(e) => e.stopPropagation()}
              className="w-full max-w-xl overflow-hidden rounded-2xl border border-borderSubtle bg-surface shadow-2xl"
            >
              <div className="flex items-center gap-3 border-b border-borderSubtle px-4">
                <Search className="h-4 w-4 shrink-0 text-mutedInk" aria-hidden="true" />
                <input
                  ref={inputRef}
                  role="combobox"
                  aria-expanded="true"
                  aria-controls={listId}
                  aria-activedescendant={results.length ? `${listId}-opt-${activeIndex}` : undefined}
                  aria-label="Search pages, reports and actions"
                  placeholder="A page, a report, “bill a customer”…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={onInputKey}
                  className="min-h-[52px] flex-1 bg-transparent text-sm text-ink placeholder:text-mutedInk focus:outline-none"
                />
                <button
                  type="button"
                  onClick={close}
                  aria-label="Close search"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-mutedInk hover:bg-surfaceSubtle hover:text-ink"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <ul id={listId} role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto p-2">
                {results.length === 0 ? (
                  <li className="px-3 py-6 text-center text-sm text-mutedInk">Nothing matches “{query}”.</li>
                ) : (
                  results.map((d, i) => {
                    const active = i === activeIndex;
                    const Icon = GROUP_ICON[d.group];
                    const newGroup = i === 0 || results[i - 1]?.group !== d.group;
                    return (
                      <React.Fragment key={d.id}>
                        {newGroup && (
                          <li
                            role="presentation"
                            className="px-3 pb-1 pt-2 text-xs font-semibold text-mutedInk"
                          >
                            {d.group}
                          </li>
                        )}
                        <li role="presentation" onMouseEnter={() => setActiveIndex(i)}>
                          <Link
                            href={d.href}
                            role="option"
                            id={`${listId}-opt-${i}`}
                            aria-selected={active}
                            tabIndex={-1}
                            onClick={() => setOpen(false)}
                            className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-ink ${
                              active ? "bg-surfaceSubtle" : "hover:bg-surfaceAlt"
                            }`}
                          >
                            <Icon className="h-4 w-4 shrink-0 text-mutedInk" aria-hidden="true" />
                            <span className="min-w-0 flex-1 truncate">{d.label}</span>
                            {d.hint ? <span className="shrink-0 text-xs text-mutedInk">{d.hint}</span> : null}
                            {active && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-mutedInk" aria-hidden="true" />}
                          </Link>
                        </li>
                      </React.Fragment>
                    );
                  })
                )}
              </ul>
              <p className="border-t border-borderSubtle px-4 py-2 text-xs text-mutedInk">
                ↑ ↓ to move · Enter to open · Esc to close
              </p>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
