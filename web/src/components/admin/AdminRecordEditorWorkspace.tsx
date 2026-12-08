"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "framer-motion";
import {
  ArrowLeft,
  CheckCircle2,
  FolderTree,
  Layers,
  Lock,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { DepthOrbs } from "@/components/ui/DepthOrbs";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  ADMIN_MODULES,
  IFRS_ELEMENTS,
  formatBalanceWithSide,
  type AccountHierarchyLevel,
  type AdminRecord,
  type BalanceSide,
  type IfrsElement,
  type RecordModuleId,
} from "@/components/admin/admin-maintain-data";
import {
  MODULE_EDITOR_BLUEPRINTS,
  type EditorFieldSpec,
} from "@/components/admin/admin-editor-schemas";
import { AdminEditorTabWidget } from "@/components/admin/AdminEditorWidgets";
import {
  ADMIN_STORE_EVENT,
  deleteAdminRecord,
  findAdminRecordById,
  loadAdminRecords,
  upsertAdminRecord,
} from "@/components/admin/admin-store";
import { getNextAdminRecordCode } from "@/lib/numbering-service";
import { accountChoices, accountPickerRule } from "@/components/admin/account-pickers";
import {
  formatNaira,
  joinRemitBank,
  parseStrictNaira,
  splitRemitBank,
  validatePartyForm,
  vendorWhtLabel,
} from "@/components/admin/party-rules";
import { livePartyBalance } from "@/components/admin/party-balances";
import { loadTransactions } from "@/components/transactions/transactions-store";
import { isTransactionForParty } from "@/components/transactions/party-links";


export type CreationDetailMode = "simple" | "full";

interface EditorFormState {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly category: string;
  readonly balanceAmount: string;
  readonly balanceSide: BalanceSide;
  readonly contactOrNote: string;
  readonly isActive: boolean;
  readonly isProspect: boolean;
  readonly isSalesRep: boolean;
  readonly isCommissionable: boolean;
  readonly trackPhases: boolean;
  readonly accountLevel: AccountHierarchyLevel;
  readonly parentGroupCode: string;
  readonly ifrsElement: IfrsElement;
  readonly ifrsStandard: string;
  readonly details: Readonly<Record<string, string>>;
}

function stripDrCrSuffix(value: string): {
  readonly amount: string;
  readonly side?: BalanceSide;
} {
  const match = value.match(/^(.*?)\s+(DR|CR)\s*$/i);
  if (match) {
    return {
      amount: (match[1] ?? "").trim(),
      side: match[2]?.toUpperCase() === "CR" ? "CR" : "DR",
    };
  }
  return { amount: value.trim() };
}

function buildInitialDetails(
  moduleId: RecordModuleId,
  existing?: AdminRecord,
): Record<string, string> {
  const blueprint = MODULE_EDITOR_BLUEPRINTS[moduleId];
  const base: Record<string, string> = {};
  for (const field of blueprint.fields) {
    if (field.defaultValue !== undefined) {
      base[field.key] = field.defaultValue;
    }
  }
  const details: Record<string, string> = {
    ...base,
    ...(existing?.details ?? {}),
  };
  // Older vendors keep bank and account number in one line: split it into the two fields.
  if (moduleId === "vendors" && details.remitBank && !details.remitBankName && !details.remitAccountNumber) {
    const { bank, account } = splitRemitBank(details.remitBank);
    details.remitBankName = bank;
    details.remitAccountNumber = account;
  }
  return details;
}

/**
 * Modules whose category is not typed but follows a detail field, so the two can't disagree
 * (vendors: the WHT category; recurring entries: the recurrence frequency).
 */
function derivedCategory(moduleId: RecordModuleId, details: Readonly<Record<string, string>>): string | null {
  if (moduleId === "vendors") return vendorWhtLabel(details.whtType);
  if (moduleId === "memorized") return details.frequency?.trim() || "Not set";
  return null;
}

/** "1250000" → "₦1,250,000.00 CR"; text that isn't an amount is shown as typed. */
function formatBalanceDisplay(amount: string, side: BalanceSide): string {
  const n = parseStrictNaira(amount || "0");
  return formatBalanceWithSide(n !== null && n >= 0 ? formatNaira(n) : amount, side);
}

function createInitialFormState(
  moduleId: RecordModuleId,
  mode: "create" | "edit",
  existing?: AdminRecord,
): EditorFormState {
  const blueprint = MODULE_EDITOR_BLUEPRINTS[moduleId];
  const nextCode =
    mode === "edit" && existing
      ? existing.code
      : getNextAdminRecordCode(moduleId, undefined, existing?.parentGroupCode);
  const parsedMetric = existing
    ? stripDrCrSuffix(existing.primaryMetricValue)
    : { amount: blueprint.supportsDebitCreditBalance ? "₦0.00" : "" };

  return {
    id:
      mode === "edit" && existing
        ? existing.id
        : `${moduleId}-${Date.now()}`,
    name: existing?.name ?? "",
    code: nextCode,
    category:
      existing?.category ??
      (moduleId === "accounts" ? "Assets — Non-Current" : "Standard"),
    balanceAmount: parsedMetric.amount,
    balanceSide:
      existing?.balanceSide ?? parsedMetric.side ?? blueprint.defaultBalanceSide,
    contactOrNote: existing?.contactOrNote ?? "",
    isActive: existing?.isActive ?? true,
    isProspect: existing?.details?.isProspect === "true",
    isSalesRep: existing?.details?.isSalesRep === "true",
    isCommissionable: existing?.details?.isCommissionable === "true",
    trackPhases: existing?.details?.trackPhases === "true",
    accountLevel: existing?.accountLevel ?? "INDIVIDUAL",
    parentGroupCode: existing?.parentGroupCode ?? "1500",
    ifrsElement: existing?.ifrsElement ?? "Assets — Non-Current",
    ifrsStandard: existing?.ifrsStandard ?? "IAS 16",
    details: buildInitialDetails(moduleId, existing),
  };
}

type AdminRecordEditorProps = {
  readonly mode: "create" | "edit";
  readonly moduleId: RecordModuleId;
  readonly recordId?: string;
  readonly onNavigateBack?: (href: string) => void;
};

/**
 * The record store is browser-scoped (active workspace in localStorage, records in sessionStorage),
 * so the server cannot know the next code or the record being edited. Render the editor only after
 * mount so the first client render matches the server HTML (no hydration mismatch).
 */
export function AdminRecordEditorWorkspace(props: AdminRecordEditorProps) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <DepthOrbs variant="trio" size="md" label="Opening record editor" />
      </div>
    );
  }
  return <AdminRecordEditorForm {...props} />;
}

function AdminRecordEditorForm({
  mode,
  moduleId,
  recordId,
  onNavigateBack,
}: {
  readonly mode: "create" | "edit";
  readonly moduleId: RecordModuleId;
  readonly recordId?: string;
  readonly onNavigateBack?: (href: string) => void;
}) {
  const prefersReduced = useReducedMotion();
  const blueprint = MODULE_EDITOR_BLUEPRINTS[moduleId];
  const moduleMeta =
    ADMIN_MODULES.find((m) => m.id === moduleId) ?? ADMIN_MODULES[0];
  const backHref = `/admin?module=${moduleId}`;

  // Simple vs Full toggle applies strictly to creation; edit mode is ALWAYS locked to Full mode.
  const [creationMode, setCreationMode] = useState<CreationDetailMode>("simple");
  const isFullMode = mode === "edit" || creationMode === "full";

  const [allRecords, setAllRecords] = useState<readonly AdminRecord[]>(() =>
    loadAdminRecords(),
  );

  const initialRecord = useMemo(
    () => (mode === "edit" && recordId ? findAdminRecordById(recordId) : undefined),
    [mode, recordId],
  );

  const [form, setForm] = useState<EditorFormState>(() =>
    createInitialFormState(moduleId, mode, initialRecord),
  );
  const [activeTab, setActiveTab] = useState<string>(blueprint.tabs[0]?.id ?? "general");
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<readonly string[]>([]);

  // Customers / vendors being edited: what they owe (or are owed) now, from the opening balance
  // plus every posted transaction, and their latest invoice or bill.
  const partyActivity = useMemo(() => {
    if (mode !== "edit" || !initialRecord) return null;
    if (initialRecord.module !== "customers" && initialRecord.module !== "vendors") return null;
    const transactions = loadTransactions();
    const balance = livePartyBalance(initialRecord, transactions);
    const docType = initialRecord.module === "customers" ? "sales-invoicing" : "bills";
    const theirs = transactions.filter((tx) => isTransactionForParty(tx, initialRecord));
    const last = theirs
      .filter((tx) => tx.typeId === docType)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    return {
      balance: balance ?? 0,
      transactionCount: theirs.length,
      lastDocument: last ? { reference: last.reference, amount: last.amountNgn, date: last.date } : undefined,
    };
  }, [mode, initialRecord]);

  // Records arrive from the server shortly after a fresh page load: keep pickers current.
  useEffect(() => {
    const refresh = () => setAllRecords(loadAdminRecords());
    window.addEventListener(ADMIN_STORE_EVENT, refresh);
    return () => window.removeEventListener(ADMIN_STORE_EVENT, refresh);
  }, []);

  useEffect(() => {
    const records = loadAdminRecords();
    setAllRecords(records);
    if (mode === "edit" && recordId) {
      const found = records.find((r) => r.id === recordId);
      if (found) {
        setForm(createInitialFormState(moduleId, "edit", found));
      }
    }
  }, [moduleId, mode, recordId]);

  const groupAccounts = useMemo(
    () =>
      allRecords
        .filter((r) => r.module === "accounts" && r.accountLevel === "GROUP")
        .sort((a, b) => a.code.localeCompare(b.code)),
    [allRecords],
  );

  const simpleFields = useMemo(
    () => blueprint.fields.filter((f) => f.includeInSimple),
    [blueprint.fields],
  );

  const currentTabSpec =
    blueprint.tabs.find((t) => t.id === activeTab) ?? blueprint.tabs[0];

  const activeTabFields = useMemo(
    () => blueprint.fields.filter((f) => f.tab === currentTabSpec?.id),
    [blueprint.fields, currentTabSpec?.id],
  );

  // Fields the user filled in: pre-set defaults don't count until changed.
  const completedDetailsCount = useMemo(() => {
    const defaults = new Map(blueprint.fields.map((f) => [f.key, f.defaultValue]));
    return Object.entries(form.details).filter(
      ([key, v]) => v.trim().length > 0 && v !== defaults.get(key) && key !== "remitBank",
    ).length;
  }, [form.details, blueprint.fields]);

  const [removeStep, setRemoveStep] = useState<"idle" | "confirm">("idle");
  const removeBlockedBy = partyActivity?.transactionCount ?? 0;
  // A saved opening balance is already in the ledger's opening voucher: removing the party would change it.
  const savedOpening = partyActivity && initialRecord
    ? parseStrictNaira(initialRecord.primaryMetricValue.replace(/\s*(DR|CR)\s*$/i, "")) ?? 0
    : 0;
  const removeBlocked = removeBlockedBy > 0 || savedOpening !== 0;

  function updateDetail(key: string, value: string) {
    setForm((prev) => ({
      ...prev,
      details: {
        ...prev.details,
        [key]: value,
      },
    }));
  }

  // Customers: Bill-To Contact follows the customer name until the user types a different
  // contact. Clearing the contact makes it follow the name again.
  function updateName(name: string) {
    setForm((prev) => {
      if (moduleId !== "customers") return { ...prev, name };
      const contact = prev.details.billToContact ?? "";
      const following = contact.trim() === "" || contact === prev.name;
      return following
        ? { ...prev, name, details: { ...prev.details, billToContact: name } }
        : { ...prev, name };
    });
  }

  function buildRecordFromForm(): AdminRecord {
    const trimmedName = form.name.trim() || `New ${moduleMeta.singularLabel}`;
    const trimmedCode = form.code.trim() || `${blueprint.idPrefix}NEW`;

    const typedBalance = parseStrictNaira(form.balanceAmount || "0");
    const primaryMetricValue = blueprint.supportsDebitCreditBalance
      ? formatBalanceWithSide(
          typedBalance !== null ? formatNaira(Math.abs(typedBalance)) : "₦0.00",
          form.balanceSide,
        )
      : form.balanceAmount.trim() ||
        (moduleId === "inventory" && form.details.priceLevel1
          ? form.details.priceLevel1
          : "Active");

    const derivedContactNote =
      form.contactOrNote.trim() ||
      [
        form.details.email || form.details.workEmail || form.details.tinNumber,
        form.details.paymentTerms || form.details.whtType || form.details.cityStateZip,
      ]
        .filter(Boolean)
        .join(" · ") ||
      "Configured in Maintain Studio";

    const parentGroup = groupAccounts.find((g) => g.code === form.parentGroupCode);
    // Vendors: the remit-to line on payment documents is built from bank + NUBAN.
    const savedDetails =
      moduleId === "vendors"
        ? { ...form.details, remitBank: joinRemitBank(form.details.remitBankName, form.details.remitAccountNumber) }
        : form.details;

    return {
      id: form.id,
      module: moduleId,
      name: trimmedName,
      code: trimmedCode,
      category:
        moduleId === "accounts"
          ? parentGroup?.ifrsElement ?? form.ifrsElement
          : derivedCategory(moduleId, form.details) ??
            (form.category.trim() || form.details.department || "Standard"),
      primaryMetricLabel: moduleMeta.metricLabel,
      primaryMetricValue,
      balanceSide: blueprint.supportsDebitCreditBalance ? form.balanceSide : undefined,
      contactOrNote:
        moduleId === "accounts"
          ? form.accountLevel === "GROUP"
            ? `${form.ifrsStandard} · IFRS Group Roll-Up Header`
            : `Individual · ${form.details.notes || form.ifrsStandard}`
          : derivedContactNote,
      isActive: form.isActive,
      details: {
        ...savedDetails,
        isProspect: String(form.isProspect),
        isSalesRep: String(form.isSalesRep),
        isCommissionable: String(form.isCommissionable),
        trackPhases: String(form.trackPhases),
      },
      ...(moduleId === "accounts"
        ? {
            accountLevel: form.accountLevel,
            parentGroupCode:
              form.accountLevel === "INDIVIDUAL" ? form.parentGroupCode : undefined,
            ifrsElement:
              form.accountLevel === "INDIVIDUAL" && parentGroup?.ifrsElement
                ? parentGroup.ifrsElement
                : form.ifrsElement,
            ifrsStandard: form.ifrsStandard.trim() || "IAS 1",
          }
        : {}),
    };
  }

  function handleSave(saveAndNew = false) {
    const errors = validatePartyForm(
      {
        module: moduleId,
        id: form.id,
        name: form.name,
        code: form.code,
        balanceInput: form.balanceAmount,
        supportsBalance: blueprint.supportsDebitCreditBalance,
        isProspect: Boolean(blueprint.supportsProspectToggle && form.isProspect),
        details: form.details,
      },
      loadAdminRecords(),
    );
    setFormErrors(errors);
    if (errors.length > 0) {
      setStatusBanner(null);
      return;
    }
    const savedRecord = buildRecordFromForm();
    const nextRecords = upsertAdminRecord(savedRecord);
    setAllRecords(nextRecords);

    if (saveAndNew && mode === "create") {
      setStatusBanner(
        `Saved "${savedRecord.name}" (${savedRecord.code}) — ready for your next ${moduleMeta.singularLabel}.`,
      );
      setForm(createInitialFormState(moduleId, "create"));
      return;
    }

    setStatusBanner(
      mode === "create"
        ? `Created "${savedRecord.name}" (${savedRecord.code}) in ${moduleMeta.label}.`
        : `Updated "${savedRecord.name}" (${savedRecord.code}) cleanly.`,
    );

    if (onNavigateBack && !saveAndNew) {
      window.setTimeout(() => {
        onNavigateBack(backHref);
      }, 450);
    }
  }

  /** A customer / vendor with posted transactions is kept for the audit trail: deactivate instead. */
  function handleMarkInactive() {
    if (mode !== "edit") return;
    const saved = { ...buildRecordFromForm(), isActive: false };
    setForm((f) => ({ ...f, isActive: false }));
    setAllRecords(upsertAdminRecord(saved));
    setRemoveStep("idle");
    setStatusBanner(`"${saved.name}" is now Inactive: its history stays, and it can't be picked on new transactions.`);
  }

  function handleArchiveOrDelete() {
    if (mode !== "edit" || removeBlocked) return;
    setRemoveStep("idle");
    const next = deleteAdminRecord(form.id);
    setAllRecords(next);
    setStatusBanner(`Removed "${form.name || form.code}" from ${moduleMeta.label}.`);
    if (onNavigateBack) {
      window.setTimeout(() => {
        onNavigateBack(backHref);
      }, 350);
    }
  }

  function renderFieldControl(field: EditorFieldSpec, idPrefix: string) {
    const inputId = `${idPrefix}-${field.key}`;
    const value = form.details[field.key] ?? "";

    const liveVendors = allRecords.filter((r) => r.module === "vendors");
    const liveCustomers = allRecords.filter((r) => r.module === "customers");
    const liveAccounts = allRecords.filter((r) => r.module === "accounts" && r.accountLevel !== "GROUP");
    const liveEmployees = allRecords.filter((r) => r.module === "employees");
    const liveInventory = allRecords.filter((r) => r.module === "inventory");

    return (
      <div
        key={field.key}
        className={field.width === "full" || field.type === "textarea" ? "sm:col-span-2" : ""}
      >
        <label htmlFor={inputId} className="block text-xs font-semibold text-ink">
          {field.label}
        </label>
        {field.key === "preferredVendor" || field.key === "vendor" ? (
          <div className="mt-1.5 space-y-1">
            <select
              id={inputId}
              value={value}
              onChange={(e) => updateDetail(field.key, e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
            >
              <option value="">-- Pick Vendor ({liveVendors.length} registered) --</option>
              {liveVendors.map((v) => (
                <option key={v.id} value={v.name}>
                  {v.code} — {v.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={value}
              onChange={(e) => updateDetail(field.key, e.target.value)}
              placeholder="Or type custom vendor name..."
              className="min-h-[36px] w-full rounded-[10px] border border-borderSubtle bg-surface px-3 text-xs text-ink"
            />
          </div>
        ) : field.key === "customer" ? (
          <div className="mt-1.5 space-y-1">
            <select
              id={inputId}
              value={value}
              onChange={(e) => updateDetail(field.key, e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
            >
              <option value="">-- Pick Customer ({liveCustomers.length} registered) --</option>
              {liveCustomers.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.code} — {c.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={value}
              onChange={(e) => updateDetail(field.key, e.target.value)}
              placeholder="Or type custom customer name..."
              className="min-h-[36px] w-full rounded-[10px] border border-borderSubtle bg-surface px-3 text-xs text-ink"
            />
          </div>
        ) : accountPickerRule(moduleId, field.key) ? (
          (() => {
            const rule = accountPickerRule(moduleId, field.key);
            const choices = accountChoices(moduleId, field.key, liveAccounts);
            // A saved value that isn't one of these accounts (renamed, removed, or from old sample
            // data) is shown as such rather than silently hidden.
            const unmatched = value !== "" && !choices.some((a) => `${a.code} ${a.name}` === value);
            return (
              <>
                <select
                  id={inputId}
                  value={value}
                  aria-invalid={unmatched || undefined}
                  onChange={(e) => updateDetail(field.key, e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
                >
                  <option value="">
                    {rule?.emptyLabel ?? `-- Pick Chart of Account (${choices.length} accounts) --`}
                  </option>
                  {unmatched && <option value={value}>Not in your chart: {value}</option>}
                  {choices.map((acc) => (
                    <option key={acc.id} value={`${acc.code} ${acc.name}`}>
                      {acc.code} — {acc.name} ({acc.category})
                    </option>
                  ))}
                </select>
                {unmatched && (
                  <p data-testid={`${field.key}-not-in-chart`} className="mt-1 text-xs font-semibold text-destructiveSoftInk">
                    &quot;{value}&quot; isn&apos;t an account in your chart. Pick the right one.
                  </p>
                )}
              </>
            );
          })()
        ) : field.key === "salesRep" ? (
          <select
            id={inputId}
            value={value}
            onChange={(e) => updateDetail(field.key, e.target.value)}
            className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
          >
            <option value="">House account (no rep)</option>
            {liveEmployees.map((emp) => (
              <option key={emp.id} value={emp.name}>
                {emp.code} — {emp.name}
              </option>
            ))}
          </select>
        ) : field.key === "itemId" && liveInventory.length > 0 ? (
          <select
            id={inputId}
            value={value}
            onChange={(e) => updateDetail(field.key, e.target.value)}
            className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
          >
            <option value="">-- Pick Inventory Item ({liveInventory.length}) --</option>
            {liveInventory.map((item) => (
              <option key={item.id} value={item.code}>
                {item.code} — {item.name}
              </option>
            ))}
          </select>
        ) : field.type === "select" ? (
          <select
            id={inputId}
            value={value}
            onChange={(e) => updateDetail(field.key, e.target.value)}
            className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
          >
            {(field.options ?? []).map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        ) : field.type === "textarea" ? (
          <textarea
            id={inputId}
            rows={3}
            value={value}
            placeholder={field.placeholder}
            onChange={(e) => updateDetail(field.key, e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 py-2.5 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
          />
        ) : (
          <input
            id={inputId}
            type={field.type}
            value={value}
            placeholder={field.placeholder}
            onChange={(e) => updateDetail(field.key, e.target.value)}
            className={`mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20 ${
 field.type === "number" ? "tabular-nums tabular-nums" : ""
 }`}
          />
        )}
        {field.helperText && (
          <p className="mt-1 text-xs text-mutedInk">{field.helperText}</p>
        )}
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-surfaceAlt pb-20">
        <main className="mx-auto max-w-5xl space-y-5 px-4 pt-5 sm:px-8">
          {/* Top Minimal Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link
              href={backHref}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-borderSubtle bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-surfaceAlt"
            >
              <ArrowLeft className="h-4 w-4 text-mutedInk" aria-hidden="true" />
              <span>Back to {moduleMeta.label}</span>
            </Link>

            <div className="flex flex-wrap items-center gap-2">
              {mode === "create" ? (
                <div
                  role="group"
                  aria-label="Creation Mode Toggle"
                  data-testid="creation-mode-toggle"
                  className="inline-flex rounded-full border border-borderSubtle bg-surface p-1 "
                >
                  {(
                    [
                      { id: "simple", label: "Simple Creation" },
                      { id: "full", label: "Full Creation" },
                    ] as const
                  ).map((option) => {
                    const selected = creationMode === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setCreationMode(option.id)}
                        className={`relative min-h-[38px] rounded-full px-3.5 text-sm font-medium transition ${
 selected ? "text-ink" : "text-mutedInk hover:text-ink"
 }`}
                      >
                        {selected && (
                          <motion.span
                            layoutId="editor-creation-mode-pill"
                            transition={{ type: "spring", stiffness: 360, damping: 28 }}
                            className="absolute inset-0 rounded-full bg-surfaceSubtle"
                          />
                        )}
                        <span className="relative z-10">{option.label}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <Badge
                  variant="outline"
                  data-testid="edit-full-mode-badge"
                  className="min-h-[38px] gap-1.5 rounded-full border-borderSubtle bg-surface px-3.5 text-sm font-medium text-ink"
                >
                  <Lock className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Full Ledger Mode</span>
                </Badge>
              )}
            </div>
          </div>

          {formErrors.length > 0 && (
            <div
              role="alert"
              className="rounded-2xl border border-destructive/30 bg-destructiveSoft px-4 py-3 text-xs font-semibold text-destructiveSoftInk"
            >
              <p>Fix these before saving:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 font-medium">
                {formErrors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Live Confirmation Toast */}
          <AnimatePresence>
            {statusBanner && (
              <motion.div
                role="status"
                aria-live="polite"
                initial={prefersReduced ? false : { opacity: 0, y: -8, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ type: "spring", stiffness: 340, damping: 26 }}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ink/30 bg-positiveSoft px-4 py-3 text-xs font-semibold text-positiveSoftInk"
              >
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{statusBanner}</span>
                </div>
                <Link
                  href={backHref}
                  className="rounded-full bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primaryHover"
                >
                  Return to {moduleMeta.label} List
                </Link>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Compact Cupertino Identity Hero Card */}
          <motion.section
            initial={prefersReduced ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 280, damping: 25 }}
            aria-labelledby="editor-page-heading"
            className="rounded-2xl border border-borderSubtle bg-surface p-5 shadow-card sm:p-6"
          >
            <div className="flex flex-col gap-4 border-b border-borderSubtle pb-5 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="emerald">
                    <Sparkles className="mr-1 h-3 w-3" aria-hidden="true" />
                    {mode === "create"
                      ? creationMode === "simple"
                        ? "Quick Setup"
                        : "Full Setup"
                      : "Full Record Editor"}
                  </Badge>
                  <span className="tabular-nums text-xs font-semibold text-mutedInk">
                    {form.code || `${blueprint.idPrefix}NEW`}
                  </span>
                </div>
                <h1
                  id="editor-page-heading"
                  className="text-2xl font-semibold text-ink"
                >
                  {mode === "create"
                    ? `New ${moduleMeta.singularLabel}`
                    : `Edit ${moduleMeta.singularLabel}${form.name ? ` · ${form.name}` : ""}`}
                </h1>
                <p className="max-w-2xl text-xs text-mutedInk">
                  {isFullMode ? blueprint.fullIntro : blueprint.simpleIntro}
                </p>
              </div>

              {/* Right Quick Status & Live Balance Pill */}
              <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
                {blueprint.supportsDebitCreditBalance && (
                  <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt px-3.5 py-2 text-left sm:text-right">
                    <span className="block text-xs font-semibold text-mutedInk">
                      {partyActivity ? "Balance today" : "Opening balance"}
                    </span>
                    <span className="tabular-nums text-sm font-semibold tabular-nums text-ink">
                      {partyActivity
                        ? `${formatNaira(Math.abs(partyActivity.balance))} ${
                            (partyActivity.balance >= 0) === (moduleId === "customers") ? "DR" : "CR"
                          }`
                        : formatBalanceDisplay(form.balanceAmount, form.balanceSide)}
                    </span>
                  </div>
                )}
                <span className="text-xs font-medium text-mutedInk">
                  {completedDetailsCount} detail fields configured
                </span>
              </div>
            </div>

            {/* Core Identity Strip (Always visible in both Simple and Full modes) */}
            <form
              id="admin-record-editor-form"
              onSubmit={(e) => {
                e.preventDefault();
                handleSave(false);
              }}
              className="mt-5 space-y-6"
            >
              <div>
                <h2 className="text-xs font-semibold text-mutedInk">
                  Core Ledger Identity
                </h2>
                <div className="mt-3 grid gap-4 sm:grid-cols-12">
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="editor-code"
                      className="block text-xs font-semibold text-ink"
                    >
                      {moduleMeta.codeLabel}
                    </label>
                    <input
                      id="editor-code"
                      required
                      value={form.code}
                      onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
                      className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 tabular-nums text-sm font-semibold text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
                    />
                  </div>

                  <div className="sm:col-span-5">
                    <label
                      htmlFor="editor-name"
                      className="block text-xs font-semibold text-ink"
                    >
                      {moduleMeta.singularLabel} Name
                    </label>
                    <input
                      id="editor-name"
                      required
                      placeholder={`Enter ${moduleMeta.singularLabel.toLowerCase()} name`}
                      value={form.name}
                      onChange={(e) => updateName(e.target.value)}
                      className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm font-medium text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
                    />
                  </div>

                  {moduleId === "accounts" ? (
                    <div className="sm:col-span-4">
                      <label
                        htmlFor="editor-account-level"
                        className="block text-xs font-semibold text-ink"
                      >
                        IFRS Account Level
                      </label>
                      <select
                        id="editor-account-level"
                        value={form.accountLevel}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            accountLevel: e.target.value as AccountHierarchyLevel,
                          }))
                        }
                        className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
                      >
                        <option value="INDIVIDUAL">Individual Account (Postable)</option>
                        <option value="GROUP">Group Account (Roll-up Header)</option>
                      </select>
                    </div>
                  ) : (
                    <div className="sm:col-span-4">
                      <label
                        htmlFor="editor-category"
                        className="block text-xs font-semibold text-ink"
                      >
                        {moduleMeta.categoryLabel}
                      </label>
                      {derivedCategory(moduleId, form.details) !== null ? (
                        // One source of truth: follows the detail field it summarises (see derivedCategory).
                        <output
                          id="editor-category"
                          aria-live="polite"
                          className="mt-1.5 flex min-h-[44px] w-full items-center rounded-xl border border-borderSubtle bg-surface px-3.5 text-sm font-medium text-ink"
                        >
                          {derivedCategory(moduleId, form.details)}
                        </output>
                      ) : (
                        <input
                          id="editor-category"
                          value={form.category}
                          onChange={(e) =>
                            setForm((f) => ({ ...f, category: e.target.value }))
                          }
                          className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
                        />
                      )}
                    </div>
                  )}

                  {/* IFRS Parent Group / Standard row for Accounts */}
                  {moduleId === "accounts" && (
                    <>
                      <div className="sm:col-span-6">
                        {form.accountLevel === "INDIVIDUAL" ? (
                          <>
                            <label
                              htmlFor="editor-parent-group"
                              className="block text-xs font-semibold text-ink"
                            >
                              Parent Group Account
                            </label>
                            <select
                              id="editor-parent-group"
                              value={form.parentGroupCode}
                              onChange={(e) => {
                                const parent = groupAccounts.find(
                                  (g) => g.code === e.target.value,
                                );
                                setForm((f) => ({
                                  ...f,
                                  parentGroupCode: e.target.value,
                                  ifrsElement: parent?.ifrsElement ?? f.ifrsElement,
                                  ifrsStandard: parent?.ifrsStandard ?? f.ifrsStandard,
                                }));
                              }}
                              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3 text-sm text-ink"
                            >
                              {groupAccounts.map((grp) => (
                                <option key={grp.code} value={grp.code}>
                                  {grp.code} — {grp.name}
                                </option>
                              ))}
                            </select>
                          </>
                        ) : (
                          <>
                            <label
                              htmlFor="editor-ifrs-element"
                              className="block text-xs font-semibold text-ink"
                            >
                              IFRS Element Classification
                            </label>
                            <select
                              id="editor-ifrs-element"
                              value={form.ifrsElement}
                              onChange={(e) =>
                                setForm((f) => ({
                                  ...f,
                                  ifrsElement: e.target.value as IfrsElement,
                                }))
                              }
                              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3 text-sm text-ink"
                            >
                              {IFRS_ELEMENTS.map((el) => (
                                <option key={el} value={el}>
                                  {el}
                                </option>
                              ))}
                            </select>
                          </>
                        )}
                      </div>

                      <div className="sm:col-span-6">
                        <label
                          htmlFor="editor-ifrs-standard"
                          className="block text-xs font-semibold text-ink"
                        >
                          IFRS Standard Reference
                        </label>
                        <input
                          id="editor-ifrs-standard"
                          value={form.ifrsStandard}
                          onChange={(e) =>
                            setForm((f) => ({ ...f, ifrsStandard: e.target.value }))
                          }
                          className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 tabular-nums text-sm text-ink"
                        />
                      </div>
                    </>
                  )}

                  {/* Opening / Current Balance + Debit/Credit toggle or Primary Metric */}
                  <div className="sm:col-span-6">
                    <label
                      htmlFor="editor-balance-amount"
                      className="block text-xs font-semibold text-ink "
                    >
                      {blueprint.supportsDebitCreditBalance
                        ? "Opening Balance (₦)"
                        : moduleId === "inventory"
                          ? "Total Stock Valuation / Cost on Hand (₦)"
                          : moduleMeta.metricLabel}
                    </label>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <input
                        id="editor-balance-amount"
                        value={form.balanceAmount}
                        placeholder={moduleId === "inventory" ? "e.g. ₦1,450,000 (total inventory value)" : "e.g. ₦1,450,000"}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, balanceAmount: e.target.value }))
                        }
                        className="min-h-[44px] flex-1 rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 tabular-nums text-sm text-ink "
                      />
                      {blueprint.supportsDebitCreditBalance && (
                        <div
                          role="group"
                          aria-label="Debit or Credit Balance Side"
                          className="inline-flex rounded-full border border-borderSubtle bg-surfaceAlt p-1"
                        >
                          {(["DR", "CR"] as const).map((side) => {
                            const active = form.balanceSide === side;
                            return (
                              <button
                                key={side}
                                type="button"
                                aria-pressed={active}
                                onClick={() =>
                                  setForm((f) => ({ ...f, balanceSide: side }))
                                }
                                className={`min-h-[36px] rounded-full px-3 text-sm font-medium transition ${
 active
 ? side === "DR"
 ? "bg-surfaceSubtle text-ink"
 : "bg-[#92400E] text-white"
 : "text-mutedInk hover:text-ink"
 }`}
                              >
                                {side === "DR" ? "DR (Debit)" : "CR (Credit)"}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Quick Flags Strip (Clean Switches) */}
                  <div className="flex flex-wrap items-center gap-4 sm:col-span-6 sm:pt-5">
                    <div className="flex items-center gap-2.5 rounded-full border border-borderSubtle bg-surfaceAlt px-3.5 py-2">
                      <Switch
                        checked={form.isActive}
                        onCheckedChange={(checked) =>
                          setForm((f) => ({ ...f, isActive: checked }))
                        }
                        aria-label="Active record status"
                      />
                      <span className="text-xs font-semibold text-ink">
                        {form.isActive ? "Active" : "Inactive"}
                      </span>
                    </div>

                    {blueprint.supportsProspectToggle && (
                      <div className="flex items-center gap-2.5 rounded-full border border-borderSubtle bg-surfaceAlt px-3.5 py-2">
                        <Switch
                          checked={form.isProspect}
                          onCheckedChange={(checked) =>
                            setForm((f) => ({ ...f, isProspect: checked }))
                          }
                          aria-label="Mark customer as prospect"
                        />
                        <span className="text-xs font-semibold text-ink">
                          Prospect
                        </span>
                      </div>
                    )}

                    {blueprint.supportsSalesRepToggle && (
                      <div className="flex items-center gap-2.5 rounded-full border border-borderSubtle bg-surfaceAlt px-3.5 py-2">
                        <Switch
                          checked={form.isSalesRep}
                          onCheckedChange={(checked) =>
                            setForm((f) => ({ ...f, isSalesRep: checked }))
                          }
                          aria-label="Employee is a sales representative"
                        />
                        <span className="text-xs font-semibold text-ink">
                          Sales Rep
                        </span>
                      </div>
                    )}

                    {blueprint.supportsCommissionToggle && (
                      <div className="flex items-center gap-2.5 rounded-full border border-borderSubtle bg-surfaceAlt px-3.5 py-2">
                        <Switch
                          checked={form.isCommissionable}
                          onCheckedChange={(checked) =>
                            setForm((f) => ({ ...f, isCommissionable: checked }))
                          }
                          aria-label="Item subject to sales commission"
                        />
                        <span className="text-xs font-semibold text-ink">
                          Commissionable
                        </span>
                      </div>
                    )}

                    {blueprint.supportsPhasesToggle && (
                      <div className="flex items-center gap-2.5 rounded-full border border-borderSubtle bg-surfaceAlt px-3.5 py-2">
                        <Switch
                          checked={form.trackPhases}
                          onCheckedChange={(checked) =>
                            setForm((f) => ({ ...f, trackPhases: checked }))
                          }
                          aria-label="Use phases to track job"
                        />
                        <span className="text-xs font-semibold text-ink">
                          Track Phases
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Animated Simple vs Full Form Body */}
              {!isFullMode ? (
                <motion.div
                  key="simple-pane"
                  initial={prefersReduced ? false : { y: 8 }}
                  animate={{ y: 0 }}
                  transition={{ type: "spring", stiffness: 300, damping: 26 }}
                  data-testid="simple-creation-pane"
                  className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-5"
                >
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-ink">
                        Simple Creation Essentials
                      </h2>
                      <p className="text-xs text-mutedInk">
                        Fill these essentials now—or toggle Full Creation for every advanced enterprise tab.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCreationMode("full")}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-ink/30 bg-surface px-3.5 text-sm font-medium text-positive transition hover:bg-positiveSoft"
                    >
                      <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Switch to Full Creation</span>
                    </button>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    {simpleFields.map((field) => renderFieldControl(field, "simple"))}
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="full-pane"
                  initial={prefersReduced ? false : { y: 8 }}
                  animate={{ y: 0 }}
                  transition={{ type: "spring", stiffness: 300, damping: 26 }}
                  data-testid="full-editor-pane"
                  className="space-y-4"
                >
                  {/* Animated Horizontal Tab Bar */}
                  <div
                    role="tablist"
                    aria-label={`${moduleMeta.singularLabel} Ledger Sections`}
                    className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-borderSubtle bg-surfaceAlt p-1.5"
                  >
                    {blueprint.tabs.map((tab) => {
                      const isSelected = currentTabSpec?.id === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={isSelected}
                          onClick={() => setActiveTab(tab.id)}
                          className={`relative min-h-[40px] rounded-full px-4 py-1.5 text-sm font-medium transition ${
 isSelected
 ? "text-ink"
 : "text-mutedInk hover:text-ink"
 }`}
                        >
                          {isSelected && (
                            <motion.span
                              layoutId="editor-tab-indicator"
                              transition={{ type: "spring", stiffness: 360, damping: 28 }}
                              className="absolute inset-0 rounded-full bg-surfaceSubtle"
                            />
                          )}
                          <span className="relative z-10">{tab.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Tab Panel Body */}
                  {currentTabSpec && (
                    <motion.div
                      key={currentTabSpec.id}
                      role="tabpanel"
                      aria-label={currentTabSpec.label}
                      initial={prefersReduced ? false : { y: 6 }}
                      animate={{ y: 0 }}
                      transition={{ type: "spring", stiffness: 320, damping: 26 }}
                      className="rounded-2xl border border-borderSubtle bg-surface p-5"
                    >
                      <div className="mb-4 flex items-center justify-between gap-2 border-b border-borderSubtle pb-3">
                        <div>
                          <h2 className="text-sm font-semibold text-ink">
                            {currentTabSpec.label}
                          </h2>
                          <p className="text-xs text-mutedInk">{currentTabSpec.hint}</p>
                        </div>
                        {moduleId === "accounts" && (
                          <Badge variant="outline">
                            <FolderTree className="mr-1 h-3 w-3 text-mutedInk" aria-hidden="true" />
                            IFRS Tree Ready
                          </Badge>
                        )}
                      </div>

                      {currentTabSpec.widget && (
                        <AdminEditorTabWidget
                          widget={currentTabSpec.widget}
                          balanceAmount={form.balanceAmount}
                          balanceSide={form.balanceSide}
                          activity={partyActivity}
                          details={form.details}
                          onUpdateDetail={updateDetail}
                        />
                      )}

                      {activeTabFields.length > 0 && (
                        <div className="grid gap-4 sm:grid-cols-2">
                          {activeTabFields.map((field) =>
                            renderFieldControl(field, `full-${currentTabSpec.id}`),
                          )}
                        </div>
                      )}
                    </motion.div>
                  )}
                </motion.div>
              )}

              {/* Sticky Cupertino Bottom Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-borderSubtle pt-5">
                <div>
                  {mode === "edit" && removeStep === "idle" && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setRemoveStep("confirm")}
                      className="rounded-full text-destructiveSoftInk hover:bg-destructiveSoft"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      <span>Remove Record</span>
                    </Button>
                  )}
                  {mode === "edit" && removeStep === "confirm" && (
                    <div
                      role="alertdialog"
                      aria-label="Confirm removal"
                      className="flex max-w-md flex-wrap items-center gap-2 rounded-2xl border border-destructive/30 bg-destructiveSoft px-3.5 py-2.5 text-xs font-medium text-destructiveSoftInk"
                    >
                      {removeBlocked ? (
                        <>
                          <p className="w-full">
                            {form.name || form.code}{" "}
                            {removeBlockedBy > 0
                              ? `has ${removeBlockedBy} posted transaction${removeBlockedBy === 1 ? "" : "s"}`
                              : `has a posted opening balance of ${formatNaira(Math.abs(savedOpening))}`}
                            , so it can&apos;t be removed. Mark it Inactive to stop new transactions and keep its
                            history.
                          </p>
                          {form.isActive && (
                            <Button type="button" variant="outline" onClick={handleMarkInactive} className="rounded-full">
                              Mark Inactive
                            </Button>
                          )}
                        </>
                      ) : (
                        <>
                          <p className="w-full">
                            Remove {form.name || form.code} permanently? This can&apos;t be undone.
                          </p>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={handleArchiveOrDelete}
                            className="rounded-full text-destructiveSoftInk"
                          >
                            Yes, remove
                          </Button>
                        </>
                      )}
                      <Button type="button" variant="outline" onClick={() => setRemoveStep("idle")} className="rounded-full">
                        Keep it
                      </Button>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Link
                    href={backHref}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-borderInteractive bg-surface px-5 text-sm font-medium text-ink transition hover:bg-surfaceAlt"
                  >
                    Cancel
                  </Link>

                  {mode === "create" && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => handleSave(true)}
                      className="rounded-full"
                    >
                      <Plus className="h-4 w-4 text-mutedInk" aria-hidden="true" />
                      <span>Save &amp; New</span>
                    </Button>
                  )}

                  <Button type="submit" variant="emerald" className="rounded-full px-6">
                    <Save className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {mode === "create"
                        ? `Create ${moduleMeta.singularLabel}`
                        : `Save ${moduleMeta.singularLabel}`}
                    </span>
                  </Button>
                </div>
              </div>
            </form>
          </motion.section>
        </main>
      </div>
    </MotionConfig>
  );
}
