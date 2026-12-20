"use client";

import React from "react";
import {
  ADMIN_MODULES,
  ADMIN_PILLARS,
  type AdminModuleId,
} from "@/components/admin/admin-maintain-data";

/**
 * Every Admin screen in one list, grouped under its section name, so nothing is hidden behind a
 * second row of tabs. A sticky rail on wide screens; a "Jump to" dropdown on narrow ones.
 */
export function AdminSectionNav({
  activeModule,
  mode,
  counts,
  unsaved,
  onSelect,
}: {
  readonly activeModule: AdminModuleId;
  readonly mode: "simple" | "pro";
  /** Record count shown beside a screen (only screens that list records). */
  readonly counts: Partial<Record<AdminModuleId, number>>;
  /** Screens with unsaved edits, marked with a dot. */
  readonly unsaved: ReadonlySet<string>;
  readonly onSelect: (id: AdminModuleId) => void;
}) {
  const pillarLabel = (p: (typeof ADMIN_PILLARS)[number]) => (mode === "pro" ? p.proLabel : p.label);

  return (
    <>
      {/* Narrow screens: one dropdown with every screen */}
      <div className="xl:hidden">
        <label htmlFor="admin-jump-to" className="mb-1.5 block text-xs font-semibold text-mutedInk">
          Jump to
        </label>
        <select
          id="admin-jump-to"
          value={activeModule}
          onChange={(e) => onSelect(e.target.value as AdminModuleId)}
          className="min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink"
        >
          {ADMIN_PILLARS.map((pillar) => (
            <optgroup key={pillar.id} label={pillarLabel(pillar)}>
              {ADMIN_MODULES.filter((m) => m.pillar === pillar.id).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                  {counts[m.id] !== undefined ? ` (${counts[m.id]})` : ""}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>

      {/* Wide screens: sticky rail */}
      <nav
        aria-label="Admin sections"
        className="hidden space-y-5 pb-6 xl:block"
      >
        {ADMIN_PILLARS.map((pillar) => {
          const headingId = `admin-nav-${pillar.id}`;
          return (
            <div key={pillar.id}>
              <p id={headingId} className="px-3 pb-1.5 text-xs font-semibold uppercase tracking-wide text-mutedInk">
                {pillarLabel(pillar)}
              </p>
              <ul aria-labelledby={headingId} className="space-y-0.5">
                {ADMIN_MODULES.filter((m) => m.pillar === pillar.id).map((m) => {
                  const isActive = m.id === activeModule;
                  const count = counts[m.id];
                  return (
                    <li key={m.id}>
                      <button
                        type="button"
                        aria-current={isActive ? "page" : undefined}
                        onClick={() => onSelect(m.id)}
                        className={`flex min-h-[38px] w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink ${
                          isActive
                            ? "bg-surface font-semibold text-ink shadow-card"
                            : "font-medium text-mutedInk hover:bg-surfaceSubtle hover:text-ink"
                        }`}
                      >
                        <span className="min-w-0 flex-1 leading-snug">{m.label}</span>
                        {unsaved.has(m.id) && (
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning"
                            role="img"
                            aria-label="unsaved changes"
                            title="Unsaved changes"
                          />
                        )}
                        {count !== undefined && (
                          <span className="shrink-0 tabular-nums text-xs font-medium text-mutedInk">{count}</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
    </>
  );
}
