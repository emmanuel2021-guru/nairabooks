"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { CornerDownLeft, FileText, LayoutList, Search, X } from "lucide-react";
import {
  ADMIN_MODULES,
  ADMIN_PILLARS,
  type AdminModuleId,
  type AdminRecord,
} from "@/components/admin/admin-maintain-data";

type Result =
  | { readonly kind: "screen"; readonly id: AdminModuleId; readonly label: string; readonly hint: string }
  | { readonly kind: "record"; readonly record: AdminRecord; readonly hint: string };

const MAX_RECORDS = 8;

/** Screens and records whose words match every word typed. Exported for tests. */
export function quickFindResults(query: string, records: readonly AdminRecord[]): Result[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const pillarOf = (id: string) => ADMIN_PILLARS.find((p) => p.id === id);

  const screens: Result[] = ADMIN_MODULES.filter((m) => {
    if (words.length === 0) return true;
    const p = pillarOf(m.pillar);
    return matches(`${m.label} ${m.singularLabel} ${p?.label ?? ""} ${p?.proLabel ?? ""} ${m.simpleSummary}`);
  })
    // Screens whose own name matches come before ones matched by section or description.
    .map((m, i) => ({ m, rank: matches(m.label) ? 0 : 1, i }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(({ m }) => ({ kind: "screen", id: m.id, label: m.label, hint: pillarOf(m.pillar)?.label ?? "" }));

  if (words.length === 0) return screens;

  const found: Result[] = records
    .filter((r) => matches(`${r.name} ${r.code} ${r.category} ${r.contactOrNote}`))
    .slice(0, MAX_RECORDS)
    .map((r) => ({
      kind: "record",
      record: r,
      hint: ADMIN_MODULES.find((m) => m.id === r.module)?.label ?? r.module,
    }));

  return [...screens, ...found];
}

/**
 * "Find anything" in Admin: one box that jumps to any screen or opens any record.
 * Opens with the button, Ctrl+K / Cmd+K, or "/" when you're not typing.
 */
export function AdminQuickFind({
  records,
  onSelectScreen,
}: {
  readonly records: readonly AdminRecord[];
  readonly onSelectScreen: (id: AdminModuleId) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const results = useMemo(() => quickFindResults(query, records), [query, records]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const typing =
        target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "");
      if ((e.key === "k" || e.key === "K") && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        setOpen(true);
      } else if (e.key === "/" && !typing && !open) {
        e.preventDefault();
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      inputRef.current?.focus();
    }
  }, [open]);

  useEffect(() => setActiveIndex(0), [query]);

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function choose(index: number) {
    const r = results[index];
    if (!r) return;
    if (r.kind === "screen") {
      onSelectScreen(r.id);
      close();
    } else {
      document.getElementById(`${listId}-opt-${index}`)?.click();
    }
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
      choose(activeIndex);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  }

  useEffect(() => {
    if (!open) return;
    document.getElementById(`${listId}-opt-${activeIndex}`)?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex, open, listId]);

  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="inline-flex min-h-[44px] w-full items-center gap-2 rounded-full border border-borderSubtle bg-surface pl-4 pr-2 text-sm text-mutedInk transition-colors hover:border-borderInteractive hover:text-ink sm:w-72"
      >
        <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="flex-1 text-left">Find a screen or record…</span>
        <kbd className="hidden rounded-md border border-borderSubtle bg-surfaceAlt px-1.5 py-0.5 font-sans text-xs text-mutedInk sm:inline">
          {isMac ? "⌘K" : "Ctrl K"}
        </kbd>
      </button>

      {open && createPortal(
        <div className="fixed inset-0 z-[80] flex items-start justify-center bg-night/40 px-4 pt-[12vh] backdrop-blur-[2px]" onMouseDown={close}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Find in Admin"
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
                aria-label="Find a screen or record"
                placeholder="Customers, VAT, an account, a name…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onInputKey}
                className="min-h-[52px] flex-1 bg-transparent text-sm text-ink placeholder:text-mutedInk focus:outline-none"
              />
              <button
                type="button"
                onClick={close}
                aria-label="Close"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-mutedInk hover:bg-surfaceSubtle hover:text-ink"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <ul id={listId} role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto p-2">
              {results.length === 0 ? (
                <li className="px-3 py-6 text-center text-sm text-mutedInk">Nothing matches “{query}”.</li>
              ) : (
                results.map((r, i) => {
                  const active = i === activeIndex;
                  const rowClass = `flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm ${
                    active ? "bg-surfaceSubtle text-ink" : "text-ink hover:bg-surfaceAlt"
                  }`;
                  const firstRecord = r.kind === "record" && results[i - 1]?.kind !== "record";
                  const body = (
                    <>
                      {r.kind === "screen" ? (
                        <LayoutList className="h-4 w-4 shrink-0 text-mutedInk" aria-hidden="true" />
                      ) : (
                        <FileText className="h-4 w-4 shrink-0 text-mutedInk" aria-hidden="true" />
                      )}
                      <span className="min-w-0 flex-1 truncate">
                        {r.kind === "screen" ? r.label : r.record.name}
                        {r.kind === "record" && (
                          <span className="ml-2 tabular-nums text-xs text-mutedInk">{r.record.code}</span>
                        )}
                      </span>
                      <span className="shrink-0 text-xs text-mutedInk">{r.hint}</span>
                      {active && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-mutedInk" aria-hidden="true" />}
                    </>
                  );
                  return (
                    <React.Fragment key={r.kind === "screen" ? `s-${r.id}` : `r-${r.record.id}`}>
                      {(i === 0 || firstRecord) && (
                        <li role="presentation" className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-mutedInk">
                          {r.kind === "screen" ? "Screens" : "Records"}
                        </li>
                      )}
                      <li role="presentation" onMouseEnter={() => setActiveIndex(i)}>
                        {r.kind === "screen" ? (
                          <button
                            type="button"
                            role="option"
                            id={`${listId}-opt-${i}`}
                            aria-selected={active}
                            tabIndex={-1}
                            onClick={() => choose(i)}
                            className={rowClass}
                          >
                            {body}
                          </button>
                        ) : (
                          <Link
                            role="option"
                            id={`${listId}-opt-${i}`}
                            aria-selected={active}
                            tabIndex={-1}
                            href={`/admin/${r.record.module}/${encodeURIComponent(r.record.id)}`}
                            onClick={() => setOpen(false)}
                            className={rowClass}
                          >
                            {body}
                          </Link>
                        )}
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
