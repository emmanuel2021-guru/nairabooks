"use client";

/**
 * Sign-up wizard steps 2–4. Each step has a form part (left column of the split card) and
 * a preview part (the tinted panel on the right) that mirrors the form live.
 */

import React from "react";
import { Building2, Check, Edit3, Lock, ShieldCheck, Sparkles, UserCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { authInputClass, onboardItem, SkeletonLine } from "@/components/onboarding/AuthSplitCard";
import {
  type AccountingMethod,
  COMPOSABLE_MODULES,
  FISCAL_MONTHS,
  getShortMonthSequence,
  getTaxActSummary,
  LEGAL_STRUCTURES,
  NIGERIAN_STATES,
  type PeriodStructure,
  type PostingMethod,
  SECTOR_TEMPLATES,
  type SetupMethod,
  type TurnoverBand,
} from "@/components/onboarding/company-wizard-data";
import { cn } from "@/lib/utils";

export interface WizardFormState {
  setupMethod: SetupMethod;
  businessType: string;
  customModules: string[];
  legalStructure: string;
  workspaceName: string;
  rcNumber: string;
  tinNumber: string;
  state: string;
  address: string;
  fullName: string;
  email: string;
  password: string;
  accountingMethod: AccountingMethod;
  postingMethod: PostingMethod;
  periodStructure: PeriodStructure;
  fiscalStartMonth: string;
  fiscalYear: number;
  turnoverBand: TurnoverBand;
}

type OnChange = <K extends keyof WizardFormState>(field: K, value: WizardFormState[K]) => void;

const labelClass = "block text-xs font-semibold text-ink";
const groupTitleClass = "flex items-center gap-2 text-sm font-semibold text-ink";

function choiceClass(selected: boolean) {
  return cn(
    "rounded-xl border text-left transition-colors duration-nb-fast ease-nb-standard focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    selected
      ? "border-ink bg-surfaceAlt text-ink"
      : "border-borderSubtle bg-surface text-mutedInk hover:border-borderInteractive hover:text-ink",
  );
}

function initialsOf(text: string, fallback: string) {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return fallback;
  return parts
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

function sectorLabelOf(state: WizardFormState) {
  return state.businessType === "CUSTOM_COMPOSABLE"
    ? `Composable Pack (${
        COMPOSABLE_MODULES.filter((m) => state.customModules.includes(m.id))
          .map((m) => m.label)
          .join(", ") || "Custom Modules"
      })`
    : (SECTOR_TEMPLATES.find((s) => s.code === state.businessType)?.title ?? state.businessType);
}

// ── Step 2: company identity & owner login ───────────────────────────────────────────

export function CompanyWizardStepTwo({
  state,
  onChange,
  onFillDemo,
}: {
  readonly state: WizardFormState;
  readonly onChange: OnChange;
  readonly onFillDemo: () => void;
}) {
  const passwordScore =
    (state.password.length >= 8 ? 1 : 0) +
    (/[A-Z]/.test(state.password) ? 1 : 0) +
    (/[0-9]/.test(state.password) ? 1 : 0) +
    (state.password.length >= 12 ? 1 : 0);

  return (
    <div className="space-y-6">
      <div {...onboardItem(2)}>
        <Button type="button" variant="outline" size="sm" onClick={onFillDemo}>
          <Sparkles className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
          Fill Sample Lagos Company
        </Button>
      </div>

      <div {...onboardItem(3, "space-y-4")}>
        <p className={groupTitleClass}>
          <Building2 className="h-4 w-4 text-mutedInk" aria-hidden="true" />
          Company identity
        </p>
        <div>
          <span id="signup-legal-label" className={labelClass}>
            Business Registration Type
          </span>
          <div className="mt-2 grid grid-cols-2 gap-2" role="radiogroup" aria-labelledby="signup-legal-label">
            {LEGAL_STRUCTURES.map((item) => {
              const selected = state.legalStructure === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => onChange("legalStructure", item.id)}
                  className={cn(choiceClass(selected), "min-h-[44px] px-3 py-2 text-xs font-semibold")}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label htmlFor="signup-company" className={labelClass}>
            Company Legal Name <span className="text-destructiveSoftInk">*</span>
          </label>
          <input
            id="signup-company"
            type="text"
            autoComplete="organization"
            value={state.workspaceName}
            onChange={(e) => onChange("workspaceName", e.target.value)}
            placeholder="Ibadan Fresh Mart Ltd"
            className={authInputClass}
            required
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="signup-rc" className={labelClass}>
              CAC RC / BN Number (Optional)
            </label>
            <input
              id="signup-rc"
              type="text"
              value={state.rcNumber}
              onChange={(e) => onChange("rcNumber", e.target.value)}
              placeholder="RC 3104821"
              className={cn(authInputClass, "tabular-nums")}
            />
          </div>
          <div>
            <label htmlFor="signup-tin" className={labelClass}>
              NRS / FIRS TIN (Optional)
            </label>
            <input
              id="signup-tin"
              type="text"
              value={state.tinNumber}
              onChange={(e) => onChange("tinNumber", e.target.value)}
              placeholder="24108291-0001"
              className={cn(authInputClass, "tabular-nums")}
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-[0.9fr_1.1fr]">
          <div>
            <label htmlFor="signup-state" className={labelClass}>
              State
            </label>
            <select
              id="signup-state"
              value={state.state}
              onChange={(e) => onChange("state", e.target.value)}
              className={cn(authInputClass, "px-3")}
            >
              {NIGERIAN_STATES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="signup-address" className={labelClass}>
              Office / Shop Address (Optional)
            </label>
            <input
              id="signup-address"
              type="text"
              autoComplete="street-address"
              value={state.address}
              onChange={(e) => onChange("address", e.target.value)}
              placeholder="14 Admiralty Way, Lekki Phase 1"
              className={authInputClass}
            />
          </div>
        </div>
      </div>

      <div {...onboardItem(4, "space-y-4 border-t border-borderSubtle pt-5")}>
        <p className={groupTitleClass}>
          <UserCheck className="h-4 w-4 text-mutedInk" aria-hidden="true" />
          Your owner login
        </p>
        <div>
          <label htmlFor="signup-fullname" className={labelClass}>
            Owner / Founder Full Name <span className="text-destructiveSoftInk">*</span>
          </label>
          <input
            id="signup-fullname"
            type="text"
            autoComplete="name"
            value={state.fullName}
            onChange={(e) => onChange("fullName", e.target.value)}
            placeholder="Kemi Adeyemi"
            className={authInputClass}
            required
          />
        </div>
        <div>
          <label htmlFor="signup-email" className={labelClass}>
            Work Email <span className="text-destructiveSoftInk">*</span>
          </label>
          <input
            id="signup-email"
            type="email"
            autoComplete="email"
            value={state.email}
            onChange={(e) => onChange("email", e.target.value)}
            placeholder="kemi@ibadanmart.ng"
            className={authInputClass}
            required
          />
        </div>
        <div>
          <label htmlFor="signup-password" className={labelClass}>
            Create Password (minimum 8 characters) <span className="text-destructiveSoftInk">*</span>
          </label>
          <input
            id="signup-password"
            type="password"
            autoComplete="new-password"
            minLength={8}
            value={state.password}
            onChange={(e) => onChange("password", e.target.value)}
            placeholder="At least 8 characters"
            className={authInputClass}
            required
          />
          <div className="mt-2 flex items-center gap-1.5" aria-hidden="true">
            {[1, 2, 3, 4].map((bar) => (
              <span
                key={bar}
                className={cn(
                  "h-1.5 flex-1 rounded-full transition-colors duration-nb-base",
                  passwordScore >= bar ? "bg-night" : "bg-surfaceSubtle",
                )}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function CompanyWizardStepTwoPreview({ state }: { readonly state: WizardFormState }) {
  const legal = LEGAL_STRUCTURES.find((l) => l.id === state.legalStructure)?.label;
  return (
    <div className="relative h-full">
      <SkeletonLine className="w-1/3" />
      <SkeletonLine className="mt-3 w-1/2 bg-secondarySoft" />

      <div className="mt-5 max-w-[340px] rounded-2xl border border-borderSubtle bg-surface p-4 shadow-window">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand text-sm font-semibold text-white">
            {initialsOf(state.workspaceName, "₦")}
          </span>
          <div className="min-w-0">
            <p className="truncate text-base font-semibold text-ink">
              {state.workspaceName || "Your company name"}
            </p>
            <p className="truncate text-[11px] text-mutedInk">
              {[legal, state.state].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-lg bg-surfaceAlt px-2.5 py-2">
            <dt className="text-mutedInk">RC / BN</dt>
            <dd className="truncate font-semibold tabular-nums text-ink">{state.rcNumber || "Add later"}</dd>
          </div>
          <div className="rounded-lg bg-surfaceAlt px-2.5 py-2">
            <dt className="text-mutedInk">TIN</dt>
            <dd className="truncate font-semibold tabular-nums text-ink">{state.tinNumber || "Add later"}</dd>
          </div>
        </dl>
      </div>

      <div className="ml-6 mt-3 max-w-[300px] rounded-2xl border border-borderSubtle bg-surface p-4 shadow-window">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accentYellow text-xs font-semibold text-night">
            {initialsOf(state.fullName, "?")}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-ink">{state.fullName || "Owner name"}</p>
            <p className="truncate text-[11px] text-mutedInk">{state.email || "you@company.ng"}</p>
          </div>
        </div>
        <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-positiveSoft px-2 py-0.5 text-[10px] font-semibold text-positiveSoftInk">
          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
          Managing Director · CAMA audit trail on
        </p>
      </div>
    </div>
  );
}

// ── Step 3: accounting rules, calendar & tax ─────────────────────────────────────────

export function CompanyWizardStepThree({
  state,
  onChange,
}: {
  readonly state: WizardFormState;
  readonly onChange: OnChange;
}) {
  return (
    <div className="space-y-6">
      <div {...onboardItem(2)}>
        <div className="flex items-center justify-between gap-2">
          <span id="wizard-method-label" className={labelClass}>
            Accounting Method
          </span>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-warningSoftInk">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Locks after first entry
          </span>
        </div>
        <div className="mt-2 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-labelledby="wizard-method-label">
          {[
            {
              id: "ACCRUAL" as const,
              title: "Accrual (Most Choose This)",
              desc: "Counts sales & bills when issued, even before payment clears.",
            },
            {
              id: "CASH" as const,
              title: "Cash Basis",
              desc: "Counts money only when it actually arrives or leaves your bank.",
            },
          ].map((opt) => {
            const selected = state.accountingMethod === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onChange("accountingMethod", opt.id)}
                className={cn(choiceClass(selected), "p-3")}
              >
                <p className="text-xs font-semibold text-ink">{opt.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-mutedInk">{opt.desc}</p>
              </button>
            );
          })}
        </div>
      </div>

      <div {...onboardItem(3)}>
        <span id="wizard-posting-label" className={labelClass}>
          Transaction Posting Mode
        </span>
        <div className="mt-2 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-labelledby="wizard-posting-label">
          {[
            {
              id: "REAL_TIME" as const,
              title: "Real-Time Posting",
              desc: "Updates ledgers & bank balances immediately on save.",
            },
            {
              id: "BATCH" as const,
              title: "Batch Approval Review",
              desc: "Staff save drafts; owner or CFO reviews & posts together.",
            },
          ].map((opt) => {
            const selected = state.postingMethod === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onChange("postingMethod", opt.id)}
                className={cn(choiceClass(selected), "p-3")}
              >
                <p className="text-xs font-semibold text-ink">{opt.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-mutedInk">{opt.desc}</p>
              </button>
            );
          })}
        </div>
      </div>

      <div {...onboardItem(4, "grid gap-3 sm:grid-cols-3")}>
        <div>
          <label htmlFor="wizard-fiscal-month" className={labelClass}>
            Start Month
          </label>
          <select
            id="wizard-fiscal-month"
            value={state.fiscalStartMonth}
            onChange={(e) => onChange("fiscalStartMonth", e.target.value)}
            className={cn(authInputClass, "px-2.5")}
          >
            {FISCAL_MONTHS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="wizard-fiscal-year" className={labelClass}>
            First Year
          </label>
          <select
            id="wizard-fiscal-year"
            value={state.fiscalYear}
            onChange={(e) => onChange("fiscalYear", Number(e.target.value))}
            className={cn(authInputClass, "px-2.5 tabular-nums")}
          >
            {[2025, 2026, 2027].map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="wizard-period-structure" className={labelClass}>
            Periods
          </label>
          <select
            id="wizard-period-structure"
            value={state.periodStructure}
            onChange={(e) => onChange("periodStructure", e.target.value as PeriodStructure)}
            className={cn(authInputClass, "px-2.5")}
          >
            <option value="MONTHLY_12">12 Monthly Periods</option>
            <option value="QUARTERLY_13">Quarterly + 13th Audit</option>
          </select>
        </div>
      </div>

      <div {...onboardItem(5)}>
        <span id="wizard-turnover-label" className={labelClass}>
          Expected Annual Turnover (Nigeria Tax Act 2025)
        </span>
        <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-labelledby="wizard-turnover-label">
          {[
            { id: "UNDER_25M" as const, label: "Under ₦25M" },
            { id: "BETWEEN_25M_100M" as const, label: "₦25M – ₦100M" },
            { id: "OVER_100M" as const, label: "Over ₦100M" },
          ].map((band) => {
            const selected = state.turnoverBand === band.id;
            return (
              <button
                key={band.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onChange("turnoverBand", band.id)}
                className={cn(choiceClass(selected), "min-h-[44px] px-2 text-center text-xs font-semibold")}
              >
                {band.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function CompanyWizardStepThreePreview({ state }: { readonly state: WizardFormState }) {
  const monthPreview = getShortMonthSequence(state.fiscalStartMonth);
  const taxProfile = getTaxActSummary(state.turnoverBand, state.businessType);
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-borderSubtle bg-surface p-4 shadow-window">
        <p className="text-xs font-semibold text-mutedInk">Live Period Timeline ({state.fiscalYear})</p>
        <div className="mt-2 grid grid-cols-4 gap-1.5 sm:grid-cols-6">
          {monthPreview.map((abbr, index) => (
            <div
              key={`${abbr}-${index}`}
              className="rounded-lg border border-borderSubtle bg-surfaceAlt px-1 py-1.5 text-center"
            >
              <p className="text-[10px] tabular-nums text-mutedInk">P{index + 1}</p>
              <p className="text-xs font-semibold text-ink">{abbr}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="max-w-[360px] rounded-2xl border border-borderSubtle bg-surface p-4 text-xs shadow-window">
        <p className="font-semibold text-mutedInk">Tax Act 2025 profile</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Badge variant="emerald">{taxProfile.citLabel}</Badge>
          <Badge variant="iosBlue">{taxProfile.vatLabel}</Badge>
          <Badge variant="outline" className="bg-surface text-ink">
            {taxProfile.devLevyLabel}
          </Badge>
        </div>
        <p className="mt-2 leading-relaxed text-ink">{taxProfile.note}</p>
        <p className="mt-3 text-mutedInk">
          {state.accountingMethod === "ACCRUAL" ? "Accrual (IFRS)" : "Cash Basis"} ·{" "}
          {state.postingMethod === "REAL_TIME" ? "Real-Time Posting" : "Batch Approval Review"}
        </p>
      </div>
    </div>
  );
}

// ── Step 4: review & launch ──────────────────────────────────────────────────────────

export function CompanyWizardStepFour({
  state,
  onJumpToStep,
}: {
  readonly state: WizardFormState;
  readonly onJumpToStep: (step: 1 | 2 | 3) => void;
}) {
  const taxProfile = getTaxActSummary(state.turnoverBand, state.businessType);
  const rows: { title: string; step: 1 | 2 | 3; lines: React.ReactNode[] }[] = [
    {
      title: "Industry & Chart Setup",
      step: 1,
      lines: [sectorLabelOf(state), "Nigerian IFRS Double-Entry Chart + VAT/WHT buckets ready"],
    },
    {
      title: "Company & Owner",
      step: 2,
      lines: [
        `${state.workspaceName || "Pending Name"} · ${state.state}`,
        `Owner: ${state.fullName || "Pending"} (${state.email || "Pending"})`,
        `RC: ${state.rcNumber || "Pending"} · TIN: ${state.tinNumber || "Add later"}`,
      ],
    },
    {
      title: "Accounting & Approval Mode",
      step: 3,
      lines: [
        `${state.accountingMethod === "ACCRUAL" ? "Accrual (IFRS)" : "Cash Basis"} · ${
          state.postingMethod === "REAL_TIME" ? "Real-Time Posting" : "Batch Approval Review"
        }`,
        "Base currency locked to Nigerian Naira (₦ NGN)",
      ],
    },
    {
      title: "Fiscal Calendar & Tax Profile",
      step: 3,
      lines: [
        `Starts ${state.fiscalStartMonth} ${state.fiscalYear} (${
          state.periodStructure === "MONTHLY_12" ? "12 Monthly Periods" : "Quarterly + Audit"
        })`,
        `${taxProfile.citLabel} · ${taxProfile.vatLabel}`,
      ],
    },
  ];

  return (
    <ul className="divide-y divide-borderSubtle rounded-2xl border border-borderSubtle">
      {rows.map((row, i) => (
        <li key={row.title} {...onboardItem(2 + i, "flex items-start justify-between gap-3 px-4 py-3")}>
          <div className="min-w-0 text-xs text-mutedInk">
            <p className="text-sm font-semibold text-ink">{row.title}</p>
            {row.lines.map((line, j) => (
              <p key={j} className={cn("mt-0.5", j === 0 && "font-medium text-inkBody")}>
                {line}
              </p>
            ))}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onJumpToStep(row.step)}
            aria-label={`Edit ${row.title}`}
          >
            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
            Edit
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function CompanyWizardStepFourPreview({ state }: { readonly state: WizardFormState }) {
  return (
    <div className="space-y-4">
      <div className="flex max-w-[380px] items-center gap-3 rounded-2xl border border-borderSubtle bg-surface p-4 shadow-window">
        <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand text-sm font-semibold text-white">
          {initialsOf(state.workspaceName, "₦")}
        </span>
        <div className="min-w-0">
          <p className="truncate text-base font-semibold text-ink">{state.workspaceName || "Your company"}</p>
          <p className="truncate text-[11px] text-mutedInk">{sectorLabelOf(state)}</p>
          <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-positiveSoft px-2 py-0.5 text-[10px] font-semibold text-positiveSoftInk">
            <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
            Ready to launch
          </span>
        </div>
      </div>
      <div className="ml-6 max-w-[340px] rounded-2xl border border-borderSubtle bg-surface p-4 text-xs shadow-window">
        <p className="font-semibold text-ink">First-day Setup Guide included inside Overview</p>
        <p className="mt-1 leading-relaxed text-mutedInk">
          Add your first customer, import a Zenith/GTBank PDF, or adjust opening balances right after launch.
        </p>
      </div>
      <div className="space-y-2 px-1">
        <SkeletonLine className="w-2/5" />
        <SkeletonLine className="w-3/5 bg-secondarySoft" />
      </div>
    </div>
  );
}
