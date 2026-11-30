"use client";

import React, { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  Briefcase,
  Check,
  Factory,
  FileSpreadsheet,
  Hammer,
  Heart,
  Layers,
  Search,
  Store,
  Truck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import {
  type AccountGroup,
  buildComposableAccounts,
  COMPOSABLE_MODULES,
  getIfrsGroupForAccount,
  type IfrsGroupClassification,
  SECTOR_TEMPLATES,
  type SectorTemplateOption,
  type SetupMethod,
} from "@/components/onboarding/company-wizard-data";

const ACCOUNT_FILTERS: readonly ("All" | AccountGroup)[] = [
  "All",
  "Assets",
  "Liabilities",
  "Equity",
  "Income",
  "Expenses",
];

function renderSectorIcon(key: SectorTemplateOption["iconKey"]) {
  const props = { className: "h-5 w-5", strokeWidth: 2.2, "aria-hidden": true as const };
  switch (key) {
    case "store":
      return <Store {...props} />;
    case "truck":
      return <Truck {...props} />;
    case "factory":
      return <Factory {...props} />;
    case "hammer":
      return <Hammer {...props} />;
    case "briefcase":
      return <Briefcase {...props} />;
    case "heart":
      return <Heart {...props} />;
  }
}


function useStepOneAccounts(setupMethod: SetupMethod, selectedSector: string, selectedModules: readonly string[]) {
  const activeTemplate =
    SECTOR_TEMPLATES.find((s) => s.code === selectedSector) ?? SECTOR_TEMPLATES[0];
  const chosenComposableModules = COMPOSABLE_MODULES.filter((m) => selectedModules.includes(m.id));
  const previewAccounts =
    setupMethod === "CUSTOM_COMPOSABLE" && chosenComposableModules.length > 0
      ? buildComposableAccounts(activeTemplate.accounts, chosenComposableModules)
      : activeTemplate.accounts;
  return { activeTemplate, previewAccounts };
}

/** Step 1, left column: setup method, sector templates and optional packs. */
export function CompanyWizardStepOne({
  setupMethod,
  onSetupMethodChange,
  selectedSector,
  onSelectSector,
  selectedModules,
  onToggleModule,
}: {
  readonly setupMethod: SetupMethod;
  readonly onSetupMethodChange: (method: SetupMethod) => void;
  readonly selectedSector: string;
  readonly onSelectSector: (sectorCode: string) => void;
  readonly selectedModules: readonly string[];
  readonly onToggleModule: (moduleId: string) => void;
}) {
  const prefersReduced = useReducedMotion();
  const { previewAccounts } = useStepOneAccounts(setupMethod, selectedSector, selectedModules);

  return (
    <div className="space-y-5">
      {/* Intuitive company setup method — 3-way segmented control */}
      <div>
        <div
          role="group"
          aria-label="Company setup method"
          className="inline-flex flex-wrap gap-1 rounded-2xl bg-surfaceSubtle/90 p-1.5"
        >
          {[
            { id: "INDUSTRY_TEMPLATE" as const, label: "Industry Setup (Recommended)" },
            { id: "CUSTOM_COMPOSABLE" as const, label: "Mix & Match Packs" },
            { id: "CUSTOM_IMPORT" as const, label: "Custom / Accountant Import" },
          ].map((option) => {
            const active = setupMethod === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  onSetupMethodChange(option.id);
                  if (option.id === "CUSTOM_COMPOSABLE") {
                    onSelectSector("CUSTOM_COMPOSABLE");
                  } else if (selectedSector === "CUSTOM_COMPOSABLE") {
                    onSelectSector("CONSTRUCTION_CONTRACTING");
                  }
                }}
                className={`relative min-h-[40px] rounded-xl px-4 py-1.5 text-xs font-semibold transition-colors ${
 active ? "text-ink" : "text-mutedInk hover:text-ink"
 }`}
              >
                {active && (
                  <motion.span
                    layoutId="wizard-setup-method-pill"
                    transition={{ type: "spring", stiffness: 360, damping: 28 }}
                    className="absolute inset-0 rounded-xl bg-surface shadow-card"
                  />
                )}
                <span className="relative z-10">{option.label}</span>
              </button>
            );
          })}
        </div>
      </div>
        <div className="space-y-4">
          <div
            className="grid gap-3.5 sm:grid-cols-2"
            role="radiogroup"
            aria-label="Business sector templates"
          >
            {SECTOR_TEMPLATES.map((sector) => {
              const isSelected =
                setupMethod !== "CUSTOM_COMPOSABLE" &&
                selectedSector === sector.code;
              return (
                <motion.button
                  key={sector.code}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  whileHover={prefersReduced ? undefined : { y: -3 }}
                  whileTap={prefersReduced ? undefined : { scale: 0.98 }}
                  onClick={() => {
                    onSetupMethodChange("INDUSTRY_TEMPLATE");
                    onSelectSector(sector.code);
                  }}
                  className={`relative flex flex-col items-start rounded-2xl border p-4 text-left transition ${
 isSelected
 ? "border-2 border-ink bg-positiveSoft/65 shadow-card"
 : "border-borderSubtle bg-surface hover:border-borderInteractive"
 }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span
                      className={`inline-flex h-10 w-10 items-center justify-center rounded-xl ${
 isSelected
 ? "bg-surfaceSubtle text-ink"
 : "bg-surfaceAlt text-ink"
 }`}
                    >
                      {renderSectorIcon(sector.iconKey)}
                    </span>
                    {isSelected && (
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-surfaceSubtle text-ink">
                        <Check className="h-3.5 w-3.5" strokeWidth={2.6} aria-hidden="true" />
                      </span>
                    )}
                  </div>
                  <span className="mt-3 text-sm font-semibold text-ink">
                    {sector.title}
                  </span>
                  <span className="mt-0.5 text-xs text-mutedInk">
                    {sector.subtitle}
                  </span>
                  <span className="mt-2 tabular-nums text-xs font-medium text-positive">
                    {sector.sampleCity}
                  </span>
                </motion.button>
              );
            })}
          </div>

          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => {
                onSetupMethodChange("CUSTOM_COMPOSABLE");
                onSelectSector("CUSTOM_COMPOSABLE");
              }}
              className={`min-h-[44px] rounded-full px-4 py-2 text-sm font-medium transition ${
 setupMethod === "CUSTOM_COMPOSABLE" || selectedSector === "CUSTOM_COMPOSABLE"
 ? "bg-secondarySoft text-secondary underline"
 : "text-secondary hover:underline"
 }`}
            >
              Running more than one type? Mix and match modules (e.g. Hotel + Diner) &rarr;
            </button>
          </div>

          {setupMethod === "CUSTOM_COMPOSABLE" && (
            <Card className="border-secondary/30 bg-secondarySoft/45">
              <CardHeader className="pb-3">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-secondary" aria-hidden="true" />
                  <CardTitle className="text-sm text-ink">
                    Combine Extra Operating Modules
                  </CardTitle>
                </div>
                <CardDescription className="text-xs text-mutedInk">
                  Run a Hotel + Restaurant + Shop in one clean Nigerian ledger.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-2.5 sm:grid-cols-2">
                {COMPOSABLE_MODULES.map((mod) => {
                  const enabled = selectedModules.includes(mod.id);
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      aria-pressed={enabled}
                      onClick={() => onToggleModule(mod.id)}
                      className={`flex min-h-[56px] items-start justify-between gap-2 rounded-xl border p-3 text-left text-xs transition ${
 enabled
 ? "border-secondary bg-surface font-semibold text-ink shadow-sm"
 : "border-borderSubtle bg-white/75 text-mutedInk"
 }`}
                    >
                      <div>
                        <p className="font-semibold text-ink">{mod.label}</p>
                        <p className="mt-0.5 text-xs font-normal text-mutedInk">
                          {mod.subtitle}
                        </p>
                      </div>
                      <span
                        className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
 enabled ? "bg-surfaceSubtle text-ink" : "bg-surfaceSubtle text-transparent"
 }`}
                      >
                        <Check className="h-3 w-3" strokeWidth={2.6} aria-hidden="true" />
                      </span>
                    </button>
                  );
                })}
              </CardContent>
            </Card>
          )}

          {setupMethod === "CUSTOM_IMPORT" && (
            <Card className="bg-surface">
              <CardContent className="flex items-start gap-3 p-4">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-surfaceSubtle text-ink">
                  <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="space-y-1 text-xs">
                  <p className="font-semibold text-ink">
                    Bringing accounts from another software or Excel?
                  </p>
                  <p className="text-mutedInk">
                    We seed all {previewAccounts.length} baseline IFRS accounts now and
                    unlock Opening Balance &amp; CSV Trial Balance upload right after Step 4.
                  </p>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
    </div>
  );
}

/** Step 1, preview panel: the live chart of accounts for the chosen setup. */
export function CompanyWizardStepOnePreview({
  setupMethod,
  selectedSector,
  selectedModules,
  showGlCodes,
  onToggleGlCodes,
}: {
  readonly setupMethod: SetupMethod;
  readonly selectedSector: string;
  readonly selectedModules: readonly string[];
  readonly showGlCodes: boolean;
  readonly onToggleGlCodes: (next: boolean) => void;
}) {
  const [groupFilter, setGroupFilter] = useState<"All" | AccountGroup>("All");
  const [accountQuery, setAccountQuery] = useState("");
  const { activeTemplate, previewAccounts } = useStepOneAccounts(setupMethod, selectedSector, selectedModules);

  const filteredAccounts = previewAccounts.filter((acc) => {
    if (groupFilter !== "All" && acc.group !== groupFilter) {
      return false;
    }
    const q = accountQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      acc.code.toLowerCase().includes(q) ||
      acc.simpleName.toLowerCase().includes(q) ||
      acc.accountName.toLowerCase().includes(q)
    );
  });

  return (
        <Card className="border-0 bg-transparent shadow-none">
          <CardHeader className="border-b border-borderSubtle pb-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <p className=" text-xs font-semibold text-mutedInk">
                    Live Chart of Accounts
                  </p>
                  <Badge variant="emerald" className="tabular-nums text-xs">
                    {previewAccounts.length} Accounts Ready
                  </Badge>
                </div>
                <CardTitle className="mt-1 text-base font-semibold text-ink">
                  {setupMethod === "CUSTOM_COMPOSABLE"
                    ? "Composable Hybrid Ledger"
                    : activeTemplate.title}
                </CardTitle>
              </div>
              <div className="flex items-center gap-2">
                <label
                  htmlFor="wizard-gl-toggle"
                  className="text-xs font-semibold text-mutedInk"
                >
                  GL Codes
                </label>
                <Switch
                  id="wizard-gl-toggle"
                  checked={showGlCodes}
                  onCheckedChange={onToggleGlCodes}
                  aria-label="Toggle accountant GL codes in Chart of Accounts preview"
                />
              </div>
            </div>
            <CardDescription className="text-xs text-mutedInk">
              Complete Assets, Liabilities, Taxes, Equity, Income &amp; Expenses — editable anytime.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-3 pt-4">
            <div className="flex flex-wrap gap-1.5">
              {activeTemplate.enabledBooks.map((book) => (
                <Badge key={book} variant="outline" className="bg-surfaceAlt text-xs text-ink">
                  {book}
                </Badge>
              ))}
            </div>

            {/* Category filter pills + quick filter box */}
            <div className="space-y-2">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-mutedInk"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={accountQuery}
                  onChange={(e) => setAccountQuery(e.target.value)}
                  placeholder="Search GL code or account (e.g. VAT, Diesel, 1110)..."
                  aria-label="Search preview GL accounts"
                  className="min-h-[38px] w-full rounded-[10px] border border-borderSubtle bg-surfaceAlt pl-8 pr-3 text-xs text-ink placeholder:text-mutedInk"
                />
              </div>

              <div className="flex flex-wrap gap-1" role="group" aria-label="Filter accounts by category">
                {ACCOUNT_FILTERS.map((cat) => {
                  const active = groupFilter === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setGroupFilter(cat)}
                      className={`min-h-[30px] rounded-full px-2.5 text-xs font-semibold transition ${
 active
 ? "bg-surfaceSubtle text-ink"
 : "bg-surfaceAlt text-mutedInk hover:text-ink"
 }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="max-h-[340px] overflow-y-auto rounded-2xl border border-borderSubtle bg-surfaceAlt">
              <div aria-label="Preview chart of accounts" className="divide-y divide-borderSubtle">
                {Array.from(
                  filteredAccounts.reduce<
                    Map<string, { meta: IfrsGroupClassification; items: typeof filteredAccounts }>
                  >((accMap, acc) => {
                    const meta = getIfrsGroupForAccount(acc);
                    const existing = accMap.get(meta.groupCode);
                    if (existing) {
                      existing.items = [...existing.items, acc];
                    } else {
                      accMap.set(meta.groupCode, { meta, items: [acc] });
                    }
                    return accMap;
                  }, new Map()).values(),
                ).map(({ meta, items }) => (
                  <div key={meta.groupCode} className="bg-surface">
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-surfaceAlt/80 px-3.5 py-2 text-xs">
                      <span className="font-semibold text-ink">
                        {showGlCodes ? `${meta.groupCode} · ` : ""}
                        {meta.groupName}
                      </span>
                      <span className="tabular-nums text-xs font-semibold text-positive">
                        {meta.ifrsSection} · {meta.ifrsStandard}
                      </span>
                    </div>
                    <ul className="divide-y divide-borderSubtle/70 border-t border-borderSubtle">
                      {items.map((acc) => (
                        <li
                          key={acc.code}
                          className="flex items-center justify-between gap-3 border-l-2 border-l-ink/30 py-2 pl-6 pr-3.5 text-xs hover:bg-surfaceAlt"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-ink">
                              {showGlCodes ? `${acc.code} · ${acc.accountName}` : acc.simpleName}
                            </p>
                            <p className="truncate text-xs text-mutedInk">
                              {showGlCodes ? acc.simpleName : `Individual · ${acc.accountName}`}
                            </p>
                          </div>
                          <Badge variant="outline" className="shrink-0 bg-surface tabular-nums text-xs text-positive">
                            {acc.code}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
  );
}
