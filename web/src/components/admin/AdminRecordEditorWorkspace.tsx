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
import { DateField } from "@/components/transactions/DateField";
import { RecordSearchField } from "@/components/admin/RecordSearchField";
import {
  ADMIN_STORE_EVENT,
  deleteAdminRecord,
  findAdminRecordById,
  loadAdminRecords,
  peekCompanyFiscalStartMonth,
  upsertAdminRecord,
} from "@/components/admin/admin-store";
import {
  budgetCapAmount,
  budgetDetailsForSave,
  budgetMonthLabels,
  budgetSummaryNote,
  currentFiscalYear,
  fiscalStartIndex,
  fiscalYearOptions,
  validateBudget,
} from "@/components/admin/budget-rules";
import {
  budgetAccountChoices,
  budgetAccountCodes,
  budgetKind,
  budgetVsActual,
  normalizeBudgetKindLabel,
  toggleBudgetAccount,
  validateBudgetAccounts,
} from "@/components/admin/budget-actuals";
import { getNextAdminRecordCode } from "@/lib/numbering-service";
import { MemberMfaReset } from "@/components/admin/MemberMfaReset";
import { accountChoices, accountPickerRule } from "@/components/admin/account-pickers";
import {
  TAX_AUTHORITY_LIRS,
  TAX_CONSUMPTION,
  isTaxControlAccount,
  legacyTaxDetails,
  suggestedTaxRate,
  taxAuthorityLabel,
  taxRateLabel,
  validateTaxRule,
} from "@/components/admin/tax-rules";
import {
  memberPayload,
  normaliseMfaPolicy,
  roleDefaults,
  userAccessScope,
  userNote,
  userRole,
  validateUserRecord,
} from "@/components/admin/user-rules";
import {
  assetClassLabel,
  assetHeadline,
  assetNote,
  defaultAssetAccounts,
  validateAssetDetails,
} from "@/components/admin/asset-rules";
import {
  committedOnSalesOrders,
  inventoryFieldApplies,
  inventoryHeadline,
  inventoryNote,
  isStockedItem,
  openingStockValue,
  validateInventoryItem,
} from "@/components/admin/inventory-rules";
import {
  formatNaira,
  joinRemitBank,
  parseStrictNaira,
  splitRemitBank,
  validatePartyForm,
  vendorWhtLabel,
} from "@/components/admin/party-rules";
import { livePartyBalance } from "@/components/admin/party-balances";
import { employeePay, validateEmployeeDetails } from "@/components/admin/employee-rules";
import {
  jobActuals,
  jobContractHeadline,
  jobCustomerChoices,
  jobEstimatedCost,
  jobPosition,
  jobProgressMethod,
  jobTransactionCount,
  jobUsesPhases,
  PROGRESS_MANUAL,
  validateJob,
} from "@/components/admin/job-rules";
import { JobPhasesEditor } from "@/components/admin/JobEditorParts";
import {
  STANDARD_PRICE_LEVEL,
  priceTierHeadline,
  priceTierLevelText,
  priceTierLevelValue,
  priceTierNote,
  pricingLevelChoices,
  validateCustomerPricingLevel,
  validatePriceTier,
} from "@/components/admin/price-rules";
import {
  STATUTORY_PRESETS,
  payrollRateLabel,
  presetDetails,
  ruleBody,
  statutoryBodyOf,
  validatePayrollRule,
} from "@/components/admin/payroll-rules";
import { flushRecordPushes } from "@/components/records/records-sync";
import { TRANSACTIONS_STORE_EVENT, findTransactionById, loadTransactions } from "@/components/transactions/transactions-store";
import { recurringFromJournal } from "@/components/transactions/journal-rules";
import { isTransactionForParty } from "@/components/transactions/party-links";
import {
  groupCodeRange,
  normalBalanceLabel,
  normalSideForElement,
  normalSideFromLabel,
  presentationForElement,
  suggestAccountCode,
  suggestGroupCode,
  validateAccountForm,
} from "@/components/admin/account-rules";
import { accountMonthlyActivity, postedLedgerMovements } from "@/components/reports/ledger-report-rows";
import {
  firstOfNextMonth,
  memorizedAmountLabel,
  memorizedKind,
  memorizedSummary,
  memorizedTotals,
  readMemorizedLines,
  serializeMemorizedLines,
  todayInLagos,
  validateMemorizedTemplate,
} from "@/components/admin/memorized-rules";
import {
  MemorizedDocumentEditor,
  MemorizedLinesEditor,
  MemorizedPostingPanel,
} from "@/components/admin/MemorizedEditorParts";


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

/** JSON with object keys sorted, to compare two records regardless of key order. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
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
    // Payroll rules start from their statutory body's rates (older rules saved only a category).
    ...(moduleId === "payroll" ? presetDetails(ruleBody(existing)) : {}),
    ...(existing?.details ?? {}),
  };
  // Budgets: a new one covers the current fiscal year, from the company's year-start month.
  if (moduleId === "budgets" && !details.fiscalYear) {
    details.fiscalYear = currentFiscalYear(fiscalStartIndex(peekCompanyFiscalStartMonth()));
  }
  if (moduleId === "budgets") details.accountFilterType = normalizeBudgetKindLabel(details);
  // Older vendors keep bank and account number in one line: split it into the two fields.
  if (moduleId === "vendors" && details.remitBank && !details.remitBankName && !details.remitAccountNumber) {
    const { bank, account } = splitRemitBank(details.remitBank);
    details.remitBankName = bank;
    details.remitAccountNumber = account;
  }
  if (moduleId === "memorized") Object.assign(details, memorizedInitialDetails(details, existing));
  // Older tax rules kept only their list line: read type, authority, rate and account from it.
  if (moduleId === "taxes" && existing) Object.assign(details, legacyTaxDetails(existing, loadAdminRecords()));
  // Older users kept the role only as their category and the e-mail in their list line.
  if (moduleId === "users" && existing && !existing.details?.rbacRole) {
    details.rbacRole = userRole({}, existing.category);
    details.workEmail ||= existing.contactOrNote.split("·")[0]?.trim() ?? "";
  }
  // Older users had passkey / e-mail OTP wording, which the app never offered.
  if (moduleId === "users") details.mfaPolicy = normaliseMfaPolicy(details.mfaPolicy);
  // Fixed assets: a new one is acquired today and uses the chart's depreciation accounts.
  if (moduleId === "assets" && !existing) {
    details.acquisitionDate = todayInLagos();
    Object.assign(details, defaultAssetAccounts(loadAdminRecords()));
  }
  // Older employees keep salary bank and NUBAN in one line: split it the same way.
  if (moduleId === "employees" && details.salaryBank && !details.salaryBankName && !details.salaryAccountNumber) {
    const { bank, account } = splitRemitBank(details.salaryBank);
    details.salaryBankName = bank;
    details.salaryAccountNumber = account;
  }
  return details;
}

/**
 * Recurring entries: a new one first runs on the 1st of next month. Older ones kept a single
 * debit / credit account pair (or only a "Dr 6120 Rent / Cr 1110 Zenith" note and a
 * "Monthly · 15th" category): turn them into journal lines and a schedule.
 */
function memorizedInitialDetails(
  details: Readonly<Record<string, string>>,
  existing?: AdminRecord,
): Record<string, string> {
  const out: Record<string, string> = {};
  const today = todayInLagos();
  const legacyDay = Number(existing?.category.match(/(\d{1,2})(?:st|nd|rd|th)\b/i)?.[1]);
  const legacyFreq = existing?.category.match(/^(Weekly|Monthly|Quarterly|Annually)\b/)?.[1];
  if (!existing?.details?.frequency && legacyFreq) out.frequency = legacyFreq;
  if (!details.nextRunDate) {
    if (legacyDay >= 1 && legacyDay <= 31) {
      // The next time that day of the month comes round, from today.
      const [y, m] = today.split("-").map(Number) as [number, number];
      const dim = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 0)).getUTCDate();
      let yy = y;
      let mm = m;
      let candidate = `${yy}-${String(mm).padStart(2, "0")}-${String(Math.min(legacyDay, dim(yy, mm))).padStart(2, "0")}`;
      if (candidate < today) {
        mm = m === 12 ? 1 : m + 1;
        yy = m === 12 ? y + 1 : y;
        candidate = `${yy}-${String(mm).padStart(2, "0")}-${String(Math.min(legacyDay, dim(yy, mm))).padStart(2, "0")}`;
      }
      out.nextRunDate = candidate;
      out.runDay = String(legacyDay);
    } else {
      out.nextRunDate = firstOfNextMonth(today);
      out.runDay = "1";
    }
  }
  if (!details.journalLines) {
    const legacyAmount = existing ? existing.primaryMetricValue.replace(/[^\d.,₦-]/g, "") : "";
    let lines = readMemorizedLines(details, legacyAmount);
    const note = existing?.contactOrNote.match(/Dr\s+(\d{3,6})\b.*?Cr\s+(\d{3,6})\b/i);
    if (note && lines.every((l) => !l.accountCode)) {
      const chart = loadAdminRecords().filter((r) => r.module === "accounts" && r.accountLevel !== "GROUP");
      const label = (code: string) => {
        const acc = chart.find((a) => a.code === code);
        return acc ? `${acc.code} ${acc.name}` : code;
      };
      lines = [
        { ...lines[0]!, accountCode: label(note[1]!) },
        { ...lines[1]!, accountCode: label(note[2]!) },
      ];
    }
    out.journalLines = serializeMemorizedLines(lines);
  }
  return out;
}

/**
 * Modules whose category is not typed but follows a detail field, so the two can't disagree
 * (vendors: the WHT category; recurring entries: the recurrence frequency).
 */
function derivedCategory(moduleId: RecordModuleId, details: Readonly<Record<string, string>>): string | null {
  if (moduleId === "vendors") return vendorWhtLabel(details.whtType);
  if (moduleId === "memorized") return details.frequency?.trim() || "Not set";
  if (moduleId === "employees") return details.department?.trim() || "Not set";
  if (moduleId === "payroll") return details.authority?.trim() || "Not set";
  if (moduleId === "prices") return details.eligibleSegment?.trim() || "All customers";
  if (moduleId === "jobs") return details.jobStatus?.trim() || "In Progress";
  if (moduleId === "assets") return assetClassLabel(details);
  if (moduleId === "taxes") return taxAuthorityLabel(details);
  if (moduleId === "users") return userRole(details);
  return null;
}

/** Modules whose list amount is worked out from detail fields (employees: monthly gross pay). */
function derivedMetric(moduleId: RecordModuleId, details: Readonly<Record<string, string>>): string | null {
  if (moduleId === "employees") return formatNaira(employeePay(details).gross);
  if (moduleId === "payroll") return payrollRateLabel(details);
  if (moduleId === "memorized") return memorizedAmountLabel(details);
  if (moduleId === "inventory") return inventoryHeadline(details);
  if (moduleId === "assets") return assetHeadline(details);
  if (moduleId === "taxes") return taxRateLabel(details);
  if (moduleId === "users") return userAccessScope(details);
  return null;
}

/** "1250000" → "₦1,250,000.00 CR"; text that isn't an amount is shown as typed. */
function formatBalanceDisplay(amount: string, side: BalanceSide): string {
  const n = parseStrictNaira(amount || "0");
  return formatBalanceWithSide(n !== null && n >= 0 ? formatNaira(n) : amount, side);
}

/**
 * GL accounts: put the account under an IFRS element and keep everything that follows from it
 * in step: normal balance, statement line, the opening balance's default side and (while the
 * user hasn't typed one) the suggested code.
 */
function classifyAccount(
  f: EditorFormState,
  change: { readonly element: IfrsElement; readonly groupName?: string; readonly code?: string },
): EditorFormState {
  const side = normalSideForElement(change.element);
  return {
    ...f,
    ifrsElement: change.element,
    code: change.code ?? f.code,
    balanceSide: side,
    details: {
      ...f.details,
      normalBalanceType: normalBalanceLabel(side),
      accountStatementMap: presentationForElement(change.element, change.groupName),
    },
  };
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
  // Bumped on a save that's refused, so the error list is scrolled into view.
  const [errorScrollTick, setErrorScrollTick] = useState(0);
  // The user changed something since the form opened (or was last saved): Cancel asks first.
  const [edited, setEdited] = useState(false);
  const [cancelStep, setCancelStep] = useState<"idle" | "confirm">("idle");

  useEffect(() => {
    if (errorScrollTick === 0) return;
    document.getElementById("admin-record-editor-errors")?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }, [errorScrollTick]);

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

  // Stock items: units promised on confirmed sales orders still open (worked out, not typed).
  const committedQty = useMemo(
    () => (moduleId === "inventory" ? committedOnSalesOrders(form.id, loadTransactions()) : 0),
    [moduleId, form.id],
  );
  const stockDetails = useMemo(
    () => (moduleId === "inventory" ? { ...form.details, qtyOnSo: String(committedQty) } : form.details),
    [moduleId, form.details, committedQty],
  );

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

  // "Make it recurring" on a journal (?fromJournal=<id>): its lines, ready for a frequency and a
  // first run date. Saved journals arrive from the server shortly after a fresh page load.
  const [fromJournal, setFromJournal] = useState<string | null>(null);
  useEffect(() => {
    if (mode !== "create" || moduleId !== "memorized") return;
    const id = new URLSearchParams(window.location.search).get("fromJournal");
    if (!id) return;
    const apply = (): boolean => {
      const journal = findTransactionById(id);
      if (!journal || journal.typeId !== "general-journal") return false;
      const start = recurringFromJournal(journal);
      setForm((p) => ({ ...p, name: start.name, details: { ...p.details, ...start.details } }));
      setFromJournal(journal.reference);
      setEdited(true);
      return true;
    };
    if (apply()) return;
    const retry = () => {
      if (apply()) window.removeEventListener(TRANSACTIONS_STORE_EVENT, retry);
    };
    window.addEventListener(TRANSACTIONS_STORE_EVENT, retry);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, retry);
  }, [mode, moduleId]);

  const groupAccounts = useMemo(
    () =>
      allRecords
        .filter((r) => r.module === "accounts" && r.accountLevel === "GROUP")
        .sort((a, b) => a.code.localeCompare(b.code)),
    [allRecords],
  );

  // GL accounts: a code the user typed is theirs; until then the code follows the parent group.
  const [codeTyped, setCodeTyped] = useState(mode === "edit");
  const suggestCode = (level: AccountHierarchyLevel, parentCode: string, element: IfrsElement) =>
    codeTyped
      ? undefined
      : level === "GROUP"
        ? suggestGroupCode(allRecords, element)
        : suggestAccountCode(allRecords, parentCode);

  function setAccountParent(parentCode: string) {
    const parent = groupAccounts.find((g) => g.code === parentCode);
    setForm((f) => {
      const next = { ...f, parentGroupCode: parentCode, ifrsStandard: parent?.ifrsStandard ?? f.ifrsStandard };
      const element = parent?.ifrsElement ?? f.ifrsElement;
      return classifyAccount(next, {
        element,
        groupName: parent?.name,
        code: suggestCode("INDIVIDUAL", parentCode, element),
      });
    });
  }

  function setAccountLevel(level: AccountHierarchyLevel) {
    if (level === "INDIVIDUAL") {
      setForm((f) => ({ ...f, accountLevel: level }));
      setAccountParent(form.parentGroupCode);
      return;
    }
    // A group is a heading: it never carries a balance of its own.
    setForm((f) =>
      classifyAccount(
        { ...f, accountLevel: level, balanceAmount: "₦0.00" },
        { element: f.ifrsElement, code: suggestCode("GROUP", f.parentGroupCode, f.ifrsElement) },
      ),
    );
  }

  function setGroupElement(element: IfrsElement) {
    setForm((f) => classifyAccount(f, { element, code: suggestCode("GROUP", f.parentGroupCode, element) }));
  }

  // New account: start under a parent that exists in this company's chart, with its code and sides.
  const [accountSynced, setAccountSynced] = useState(false);
  useEffect(() => {
    if (moduleId !== "accounts" || mode !== "create" || accountSynced || groupAccounts.length === 0) return;
    setAccountSynced(true);
    const start = groupAccounts.some((g) => g.code === form.parentGroupCode)
      ? form.parentGroupCode
      : groupAccounts[0]!.code;
    setAccountParent(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleId, mode, accountSynced, groupAccounts]);

  const accountNormalSide =
    moduleId === "accounts"
      ? normalSideFromLabel(form.details.normalBalanceType) ?? normalSideForElement(form.ifrsElement)
      : null;

  // Period History: what has really been posted to this account, month by month.
  // Budgets: monthly actuals from the posted books for the linked accounts, as the form stands.
  const budgetActuals = useMemo(
    () =>
      moduleId === "budgets"
        ? budgetVsActual(
            { details: form.details, primaryMetricValue: form.balanceAmount },
            postedLedgerMovements(),
            { startIdx: fiscalStartIndex(peekCompanyFiscalStartMonth()) },
          )
        : null,
    [moduleId, form.details, form.balanceAmount],
  );

  // Jobs: actual revenue and cost from posted transactions tagged to this job.
  const jobDetails = useMemo(
    () => (moduleId === "jobs" ? { ...form.details, trackPhases: String(form.trackPhases) } : form.details),
    [moduleId, form.details, form.trackPhases],
  );
  const jobLive = useMemo(() => {
    if (moduleId !== "jobs") return null;
    const transactions = loadTransactions();
    const actuals = jobActuals(form.id, transactions, postedLedgerMovements(), allRecords);
    return { actuals, tagged: jobTransactionCount(form.id, transactions) };
  }, [moduleId, form.id, allRecords]);
  const jobPos = useMemo(
    () => (jobLive ? jobPosition(form.balanceAmount, jobDetails, jobLive.actuals) : null),
    [jobLive, form.balanceAmount, jobDetails],
  );

  const accountActivity = useMemo(
    () => (moduleId === "accounts" && mode === "edit" ? accountMonthlyActivity(form.code.trim()) : []),
    [moduleId, mode, form.code],
  );

  // Stock items: Service and Non-Stock items have no quantity, cost formula or stock accounts.
  const fieldApplies = (f: EditorFieldSpec) =>
    moduleId === "jobs"
      ? f.key !== "phases" || form.trackPhases
      : moduleId !== "inventory" || inventoryFieldApplies(f.key, form.details);

  const simpleFields = useMemo(
    () => blueprint.fields.filter((f) => f.includeInSimple && fieldApplies(f)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [blueprint.fields, moduleId, form.details.itemClass, form.trackPhases],
  );

  const currentTabSpec =
    blueprint.tabs.find((t) => t.id === activeTab) ?? blueprint.tabs[0];

  const activeTabFields = useMemo(
    () => blueprint.fields.filter((f) => f.tab === currentTabSpec?.id && fieldApplies(f)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [blueprint.fields, currentTabSpec?.id, moduleId, form.details.itemClass, form.trackPhases],
  );

  // Fields the user filled in: pre-set defaults don't count until changed.
  const completedDetailsCount = useMemo(() => {
    const defaults = new Map(blueprint.fields.map((f) => [f.key, f.defaultValue]));
    if (moduleId === "accounts") {
      // These follow the parent group; only an override counts as configured.
      const parentName = groupAccounts.find((g) => g.code === form.parentGroupCode)?.name;
      defaults.set("normalBalanceType", normalBalanceLabel(normalSideForElement(form.ifrsElement)));
      defaults.set("accountStatementMap", presentationForElement(form.ifrsElement, parentName));
    }
    if (moduleId === "budgets") {
      defaults.set("fiscalYear", currentFiscalYear(fiscalStartIndex(peekCompanyFiscalStartMonth())));
    }
    if (moduleId === "assets" && mode === "create") {
      defaults.set("acquisitionDate", todayInLagos());
      for (const [key, value] of Object.entries(defaultAssetAccounts(allRecords))) defaults.set(key, value);
    }
    // Header switches ("false") and worked-out totals are saved in details too, but aren't detail fields.
    const switches = new Set([
      "remitBank", "annualTotal", "isProspect", "isSalesRep", "isCommissionable", "trackPhases", "forCustomerId",
      // Recurring entries: bookkeeping the posting keeps, not fields the user fills.
      "runDay", "lastPostedDate", "lastPostedRef",
    ]);
    if (moduleId === "memorized") {
      defaults.set("nextRunDate", firstOfNextMonth(todayInLagos()));
      if (memorizedTotals(readMemorizedLines(form.details)).debitKobo === 0 &&
          readMemorizedLines(form.details).every((l) => !l.accountCode)) {
        defaults.set("journalLines", form.details.journalLines);
      }
    }
    return Object.entries(form.details).filter(
      ([key, v]) =>
        v.trim().length > 0 && v !== defaults.get(key) && !switches.has(key) && !/^month_\d+$/.test(key),
    ).length;
  }, [form.details, blueprint.fields, moduleId, mode, allRecords, groupAccounts, form.parentGroupCode, form.ifrsElement]);

  const [removeStep, setRemoveStep] = useState<"idle" | "confirm">("idle");
  const removeBlockedBy = partyActivity?.transactionCount ?? (mode === "edit" ? jobLive?.tagged ?? 0 : 0);
  // A saved opening balance is already in the ledger's opening voucher: removing the party would change it.
  const savedOpening = partyActivity && initialRecord
    ? parseStrictNaira(initialRecord.primaryMetricValue.replace(/\s*(DR|CR)\s*$/i, "")) ?? 0
    : 0;
  const removeBlocked = removeBlockedBy > 0 || savedOpening !== 0;

  /** A pick from a search list: the form's own change event doesn't see it, so mark the edit here. */
  function pickDetail(key: string, value: string) {
    setEdited(true);
    updateDetail(key, value);
  }

  function updateDetail(key: string, value: string) {
    // Payroll: a different statutory body brings its own statutory rates, base and deadline.
    const body = moduleId === "payroll" && key === "authority" ? statutoryBodyOf(value) : null;
    if (body) {
      setForm((prev) => ({ ...prev, details: { ...prev.details, ...presetDetails(body) } }));
      return;
    }
    // GL accounts: a contra account's opening balance sits on its (reversed) normal side.
    const side = moduleId === "accounts" && key === "normalBalanceType" ? normalSideFromLabel(value) : null;
    if (side) {
      setForm((prev) => ({ ...prev, balanceSide: side, details: { ...prev.details, [key]: value } }));
      return;
    }
    // Recurring entries: later runs fall on the day of the month the user picks here.
    if (moduleId === "memorized" && key === "nextRunDate") {
      const day = /^\d{4}-\d{2}-(\d{2})$/.exec(value)?.[1];
      setForm((prev) => ({
        ...prev,
        details: { ...prev.details, [key]: value, ...(day ? { runDay: String(Number(day)) } : {}) },
      }));
      return;
    }
    // Tax rules: a new type brings its usual rate (unless the user typed their own), state
    // consumption tax goes to LIRS, and an account that doesn't suit the new type is cleared.
    if (moduleId === "taxes" && (key === "taxType" || key === "taxAuthority")) {
      setForm((prev) => {
        const next: Record<string, string> = { ...prev.details, [key]: value };
        const before = suggestedTaxRate(prev.details);
        const after = suggestedTaxRate(next);
        if (after !== null && (prev.details.taxRatePct === before || !prev.details.taxRatePct?.trim())) {
          next.taxRatePct = after;
        }
        if (key === "taxType" && value === TAX_CONSUMPTION && prev.details.taxType !== TAX_CONSUMPTION) {
          next.taxAuthority = TAX_AUTHORITY_LIRS;
        }
        const acc = allRecords.find(
          (a) => a.module === "accounts" && `${a.code} ${a.name}` === next.liabilityAccount,
        );
        if (key === "taxType" && acc && !isTaxControlAccount(acc, next.taxType)) next.liabilityAccount = "";
        return { ...prev, details: next };
      });
      return;
    }
    // Users: a new role brings its usual close permission (and no approvals for the auditor).
    if (moduleId === "users" && key === "rbacRole") {
      setForm((prev) => ({ ...prev, details: { ...prev.details, ...roleDefaults(value) } }));
      return;
    }
    // Budgets: changing the type unticks accounts that aren't of the new type.
    if (moduleId === "budgets" && key === "accountFilterType") {
      setForm((prev) => {
        const next: Record<string, string> = { ...prev.details, [key]: value };
        const allowed = new Set(budgetAccountChoices(budgetKind(next), allRecords).map((a) => a.code));
        next.budgetAccounts = budgetAccountCodes(prev.details).filter((c) => allowed.has(c)).join(",");
        return { ...prev, details: next };
      });
      return;
    }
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
    const primaryMetricValue = (moduleId === "prices" ? priceTierHeadline(form.details, allRecords) : null) ??
      (moduleId === "jobs" ? jobContractHeadline(form.balanceAmount, form.details) : null) ??
      derivedMetric(moduleId, form.details) ?? (blueprint.supportsDebitCreditBalance
      ? formatBalanceWithSide(
          typedBalance !== null ? formatNaira(Math.abs(typedBalance)) : "₦0.00",
          form.balanceSide,
        )
      : form.balanceAmount.trim() ||
        (moduleId === "inventory" && form.details.priceLevel1
          ? form.details.priceLevel1
          : "Active"));

    const derivedContactNote =
      (moduleId === "inventory" ? inventoryNote(form.details) : "") ||
      (moduleId === "jobs"
        ? [form.details.forCustomer, form.details.supervisor && `Supervisor: ${form.details.supervisor}`]
            .filter(Boolean)
            .join(" · ")
        : "") ||
      (moduleId === "prices" ? priceTierNote(form.details, allRecords) : "") ||
      (moduleId === "assets" ? assetNote(form.details) : "") ||
      (moduleId === "users" ? userNote(form.details) : "") ||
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
    // Employees: payslips print one "Paid into" line, and monthlyGross is kept in step with the breakdown.
    const savedDetails =
      moduleId === "vendors"
        ? { ...form.details, remitBank: joinRemitBank(form.details.remitBankName, form.details.remitAccountNumber) }
        : moduleId === "employees"
          ? {
              ...form.details,
              salaryBank: joinRemitBank(form.details.salaryBankName, form.details.salaryAccountNumber),
              monthlyGross: String(employeePay(form.details).gross),
            }
          : moduleId === "budgets"
            ? budgetDetailsForSave(form.details, form.balanceAmount)
            : moduleId === "inventory"
              ? (() => {
                  // Committed quantity is counted from sales orders, never stored.
                  const { qtyOnSo: _so, ...rest } = form.details;
                  return rest;
                })()
            : moduleId === "jobs"
              ? {
                  ...form.details,
                  // Worked-out progress is saved too, so the list and reports read the same figure.
                  ...(jobPos && jobProgressMethod(jobDetails) !== PROGRESS_MANUAL
                    ? { percentComplete: String(Math.round(jobPos.progressPct * 10) / 10) }
                    : {}),
                  ...(jobUsesPhases(jobDetails) ? { estimatedCost: String(jobEstimatedCost(jobDetails)) } : {}),
                }
            : moduleId === "memorized"
              ? (() => {
                  // The journal lines replace the older single debit / credit pair and amount.
                  const { debitAccount: _dr, creditAccount: _cr, amountNgn: _amt, ...rest } = form.details;
                  // Keep only what the chosen entry type uses.
                  if (memorizedKind(rest) === "journal") {
                    const { partyId: _p, partyName: _pn, docLines: _dl, vatEnabled: _v, whtRatePct: _w, paymentTerms: _t, ...journal } = rest;
                    return journal;
                  }
                  const { journalLines: _jl, ...doc } = rest;
                  return doc;
                })()
              : form.details;
    const budgetCap = moduleId === "budgets" ? budgetCapAmount(form.balanceAmount) : null;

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
      primaryMetricValue: budgetCap !== null ? formatNaira(budgetCap) : primaryMetricValue,
      balanceSide: blueprint.supportsDebitCreditBalance ? form.balanceSide : undefined,
      contactOrNote:
        moduleId === "accounts"
          ? form.accountLevel === "GROUP"
            ? `${form.ifrsStandard} · IFRS Group Roll-Up Header`
            : `Individual · ${form.details.notes || form.ifrsStandard}`
          : moduleId === "payroll"
            ? form.details.dueDay?.trim() || derivedContactNote
            : moduleId === "budgets"
              ? budgetSummaryNote(savedDetails) || derivedContactNote
              : moduleId === "memorized"
                ? memorizedSummary(savedDetails, form.isActive)
                : moduleId === "taxes"
                  ? form.details.liabilityAccount?.trim() || "No GL account"
                  : derivedContactNote,
      isActive: form.isActive,
      details: {
        ...savedDetails,
        // Header switches are saved only for modules that have them.
        ...(blueprint.supportsProspectToggle ? { isProspect: String(form.isProspect) } : {}),
        ...(blueprint.supportsSalesRepToggle ? { isSalesRep: String(form.isSalesRep) } : {}),
        ...(blueprint.supportsCommissionToggle ? { isCommissionable: String(form.isCommissionable) } : {}),
        ...(blueprint.supportsPhasesToggle ? { trackPhases: String(form.trackPhases) } : {}),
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

  /** Every check that stops the record being saved, in plain words. */
  function collectFormErrors(): string[] {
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
    if (moduleId === "accounts") {
      errors.push(
        ...validateAccountForm(
          {
            code: form.code,
            accountLevel: form.accountLevel,
            parentGroupCode: form.parentGroupCode,
            openingAmount: parseStrictNaira(form.balanceAmount || "0"),
            checkCodeRange: (() => {
              const saved = loadAdminRecords().find((r) => r.id === form.id);
              return (
                !saved ||
                saved.code.trim() !== form.code.trim() ||
                saved.parentGroupCode !== form.parentGroupCode
              );
            })(),
          },
          loadAdminRecords(),
        ),
      );
    }
    if (moduleId === "employees") errors.push(...validateEmployeeDetails(form.details));
    if (moduleId === "budgets") {
      const startIdx = fiscalStartIndex(peekCompanyFiscalStartMonth());
      errors.push(
        ...validateBudget({
          capInput: form.balanceAmount,
          details: form.details,
          monthLabels: budgetMonthLabels(form.details.fiscalYear, startIdx),
        }),
        ...validateBudgetAccounts(form.details, loadAdminRecords()),
      );
    }
    if (moduleId === "payroll") {
      errors.push(...validatePayrollRule({ id: form.id, isActive: form.isActive, details: form.details }, loadAdminRecords()));
    }
    if (moduleId === "memorized") errors.push(...validateMemorizedTemplate(form.details, loadAdminRecords()));
    if (moduleId === "inventory") errors.push(...validateInventoryItem(form.details, loadAdminRecords()));
    if (moduleId === "prices") errors.push(...validatePriceTier(form.details, loadAdminRecords()));
    if (moduleId === "jobs") errors.push(...validateJob(form.balanceAmount, jobDetails));
    if (moduleId === "customers") errors.push(...validateCustomerPricingLevel(form.details, loadAdminRecords()));
    if (moduleId === "assets") errors.push(...validateAssetDetails(form.details, loadAdminRecords()));
    if (moduleId === "taxes") errors.push(...validateTaxRule(form.details, loadAdminRecords()));
    if (moduleId === "users") {
      errors.push(...validateUserRecord({ id: form.id, isActive: form.isActive, details: form.details }, loadAdminRecords()));
    }
    return errors;
  }

  // Once problems are listed, keep the list in step with the form so fixed ones disappear.
  useEffect(() => {
    setFormErrors((shown) => (shown.length > 0 ? collectFormErrors() : shown));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);

  /**
   * Team users are real sign-ins: create or update the person's workspace membership (role,
   * approval limit, close right, MFA) before the directory record is saved. Returns the note to
   * show (invite sent / one-time password), or the server's errors.
   */
  async function syncTeamMember(): Promise<{ errors: string[]; note: string }> {
    try {
      const res = await fetch("/api/auth/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(memberPayload(form.name, form.isActive, form.details)),
      });
      const body = (await res.json().catch(() => ({}))) as {
        message?: string;
        temporaryPassword?: string;
        emailSent?: boolean;
        emailError?: string;
      };
      if (!res.ok) return { errors: [body.message ?? "The sign-in account could not be saved."], note: "" };
      const note = body.emailSent
        ? " An invitation was e-mailed to them."
        : body.temporaryPassword
          ? ` E-mail isn't set up, so give them this one-time password privately: ${body.temporaryPassword}`
          : "";
      return { errors: [], note };
    } catch {
      return { errors: ["Could not reach the server to save the sign-in account. Check your connection and try again."], note: "" };
    }
  }

  async function handleSave(saveAndNew = false) {
    const errors = collectFormErrors();
    setFormErrors(errors);
    if (errors.length > 0) {
      setStatusBanner(null);
      setErrorScrollTick((t) => t + 1);
      return;
    }
    let memberNote = "";
    if (moduleId === "users") {
      const synced = await syncTeamMember();
      if (synced.errors.length > 0) {
        setFormErrors(synced.errors);
        setStatusBanner(null);
        setErrorScrollTick((t) => t + 1);
        return;
      }
      memberNote = synced.note;
    }
    setEdited(false);
    setCancelStep("idle");
    const savedRecord = buildRecordFromForm();
    const nextRecords = upsertAdminRecord(savedRecord);
    flushRecordPushes(); // send now, so leaving or reloading the page can't drop the change
    setAllRecords(nextRecords);

    if (saveAndNew && mode === "create") {
      setStatusBanner(
        `Saved "${savedRecord.name}" (${savedRecord.code}) — ready for your next ${moduleMeta.singularLabel}.${memberNote}`,
      );
      setForm(createInitialFormState(moduleId, "create"));
      setCodeTyped(false);
      setAccountSynced(false); // next account: fresh code under the default parent
      return;
    }

    setStatusBanner(
      (mode === "create"
        ? `Created "${savedRecord.name}" (${savedRecord.code}) in ${moduleMeta.label}.`
        : `Updated "${savedRecord.name}" (${savedRecord.code}) cleanly.`) + memberNote,
    );

    // A one-time password must stay on screen until the owner has copied it.
    if (onNavigateBack && !saveAndNew && !memberNote.includes("one-time password")) {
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
    flushRecordPushes();
    setRemoveStep("idle");
    setStatusBanner(`"${saved.name}" is now Inactive: its history stays, and it can't be picked on new transactions.`);
  }

  async function handleArchiveOrDelete() {
    if (mode !== "edit" || removeBlocked) return;
    setRemoveStep("idle");
    // Removing a team user takes away their sign-in (the account is kept for the audit trail).
    if (moduleId === "users" && initialRecord?.details?.workEmail) {
      try {
        const res = await fetch("/api/auth/members", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...memberPayload(form.name, false, initialRecord.details), isActive: false }),
        });
        if (!res.ok && res.status !== 400) throw new Error(String(res.status));
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { message?: string };
          // Nothing to deactivate (never had a sign-in) is fine; anything else stops the removal.
          if (!/no member with that e-mail/i.test(body.message ?? "")) {
            setFormErrors([body.message ?? "The sign-in account could not be deactivated."]);
            return;
          }
        }
      } catch {
        setFormErrors(["Could not reach the server to remove this person's sign-in. Try again."]);
        return;
      }
    }
    const next = deleteAdminRecord(form.id);
    flushRecordPushes();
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
    const value =
      moduleId === "inventory" && field.key === "qtyOnSo" ? String(committedQty) : (form.details[field.key] ?? "");
    const payroll = moduleId === "payroll" ? STATUTORY_PRESETS[statutoryBodyOf(form.details.authority) ?? "PENCOM"] : null;
    // PAYE uses tax bands, so its flat-rate fields don't apply; the base always follows the body.
    const readOnly =
      (moduleId === "inventory" && field.key === "qtyOnSo") ||
      (payroll !== null &&
        (field.key === "contributionBase" ||
          (!payroll.flatRate && (field.key === "employerRatePct" || field.key === "employeeRatePct"))));
    const helperText =
      moduleId === "inventory" && field.key === "lastUnitCost"
        ? isStockedItem(form.details)
          ? "What each unit of the opening quantity cost; also suggested as the price on new purchases. Sales are costed from actual purchases using the IAS 2 cost method."
          : "Suggested price on purchases of this item."
        : payroll === null
        ? field.helperText
        : field.key === "employeeRatePct" && !payroll.flatRate
          ? "PAYE is worked out from the tax bands on each payslip, not a flat rate."
          : field.key === "contributionBase" && !payroll.perPayslip
            ? "Assessed once a year on annual payroll: record it with a bill or journal, not on payslips."
            : field.key === "expenseAcct"
              ? payroll.hasEmployerCost
                ? "Where the employer's share is expensed (IAS 19 employee benefits)."
                : "Not used: this body has no employer cost."
              : field.key === "liabilityAcct"
                ? "Current liability the amount is owed on until it is remitted."
                : field.helperText;

    const liveVendors = allRecords.filter((r) => r.module === "vendors");
    const liveCustomers = allRecords.filter((r) => r.module === "customers");
    const liveAccounts = allRecords.filter((r) => r.module === "accounts" && r.accountLevel !== "GROUP");
    // Only active employees flagged as sales reps can be assigned to customers; saved by Staff ID + name.
    const salesReps = allRecords.filter(
      (r) => r.module === "employees" && r.isActive && r.details?.isSalesRep === "true",
    );
    const repValue = (emp: AdminRecord) => `${emp.code} · ${emp.name}`;
    // Inactive stock items can't be picked, but a record that already uses one keeps it.
    const liveInventory = allRecords.filter((r) => r.module === "inventory" && (r.isActive || r.code === value));

    return (
      <div
        key={field.key}
        className={field.width === "full" || field.type === "textarea" ? "sm:col-span-2" : ""}
      >
        <label htmlFor={inputId} className="block text-xs font-semibold text-ink">
          {field.label}
        </label>
        {field.type === "journal-lines" && memorizedKind(form.details) !== "journal" ? (
          <MemorizedDocumentEditor
            id={inputId}
            details={form.details}
            records={allRecords}
            onUpdate={updateDetail}
          />
        ) : field.type === "journal-lines" ? (
          <MemorizedLinesEditor
            id={inputId}
            details={form.details}
            records={allRecords}
            onChange={(json) => updateDetail(field.key, json)}
          />
        ) : moduleId === "budgets" && field.key === "budgetAccounts" ? (
          (() => {
            const choices = budgetAccountChoices(budgetKind(form.details), allRecords);
            const picked = new Set(budgetAccountCodes(form.details));
            const missing = [...picked].filter((c) => !choices.some((a) => a.code === c));
            return (
              <fieldset id={inputId} className="mt-1.5 rounded-xl border border-borderInteractive bg-surfaceAlt p-2">
                <legend className="sr-only">{field.label}</legend>
                {choices.length === 0 ? (
                  <p className="px-1.5 py-1 text-xs text-mutedInk">
                    No active accounts of this type in the chart. Add one under Chart of Accounts.
                  </p>
                ) : (
                  <div className="grid max-h-56 gap-1 overflow-y-auto sm:grid-cols-2">
                    {choices.map((a) => (
                      <label key={a.id} className="flex min-h-[36px] cursor-pointer items-center gap-2 rounded-lg px-1.5 text-sm text-ink hover:bg-surface">
                        <input
                          type="checkbox"
                          checked={picked.has(a.code)}
                          onChange={() => updateDetail(field.key, toggleBudgetAccount(form.details.budgetAccounts, a.code))}
                          className="h-4 w-4 accent-current"
                        />
                        <span className="tabular-nums text-xs font-semibold">{a.code}</span>
                        <span className="truncate">{a.name}</span>
                      </label>
                    ))}
                  </div>
                )}
                {missing.length > 0 && (
                  <p role="status" className="mt-1 px-1.5 text-xs font-semibold text-warningSoftInk">
                    Linked but not an active account of this type: {missing.join(", ")}.{" "}
                    <button
                      type="button"
                      className="underline"
                      onClick={() =>
                        updateDetail(field.key, [...picked].filter((c) => !missing.includes(c)).join(","))
                      }
                    >
                      Untick
                    </button>
                  </p>
                )}
              </fieldset>
            );
          })()
        ) : field.key === "preferredVendor" || field.key === "vendor" ? (
          <RecordSearchField
            id={inputId}
            value={value}
            freeText
            listLabel="Vendors"
            placeholder={`Search ${liveVendors.length} vendors or type a name`}
            options={liveVendors.map((v) => ({ value: v.name, code: v.code, name: v.name }))}
            onChange={(v) => pickDetail(field.key, v)}
            className={"mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"}
          />
        ) : field.key === "customer" ? (
          <RecordSearchField
            id={inputId}
            value={value}
            freeText
            listLabel="Customers"
            placeholder={`Search ${liveCustomers.length} customers or type a name`}
            options={liveCustomers.map((c) => ({ value: c.name, code: c.code, name: c.name }))}
            onChange={(v) => pickDetail(field.key, v)}
            className={"mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"}
          />
        ) : accountPickerRule(moduleId, field.key) ? (
          (() => {
            const rule = accountPickerRule(moduleId, field.key);
            const choices = accountChoices(moduleId, field.key, liveAccounts, form.details);
            // A saved value that isn't one of these accounts (renamed, removed, or from old sample
            // data) is shown as such rather than silently hidden.
            const unmatched = value !== "" && !choices.some((a) => `${a.code} ${a.name}` === value);
            return (
              <>
                <RecordSearchField
                  id={inputId}
                  value={value}
                  invalid={unmatched}
                  listLabel="Accounts"
                  emptyLabel={rule?.emptyLabel ?? `Search ${choices.length} accounts by code or name`}
                  options={choices.map((acc) => ({
                    value: `${acc.code} ${acc.name}`,
                    code: acc.code,
                    name: acc.name,
                    detail: acc.category,
                  }))}
                  onChange={(v) => pickDetail(field.key, v)}
                  className={"mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"}
                />
                {unmatched && (
                  <p data-testid={`${field.key}-not-in-chart`} className="mt-1 text-xs font-semibold text-destructiveSoftInk">
                    {liveAccounts.some((a) => `${a.code} ${a.name}` === value) ? (
                      <>&quot;{value}&quot; isn&apos;t the right kind of account for this field. Pick one from the list.</>
                    ) : (
                      <>&quot;{value}&quot; isn&apos;t an account in your chart. Pick the right one.</>
                    )}
                  </p>
                )}
              </>
            );
          })()
        ) : moduleId === "jobs" && field.type === "job-phases" ? (
          <JobPhasesEditor
            id={inputId}
            details={form.details}
            actuals={jobLive?.actuals}
            onChange={(json) => updateDetail(field.key, json)}
          />
        ) : moduleId === "jobs" && field.key === "forCustomer" ? (
          (() => {
            const linkedId = form.details.forCustomerId;
            const choices = jobCustomerChoices(allRecords, linkedId);
            const unlinked = value !== "" && !choices.some((c) => c.id === linkedId);
            return (
              <RecordSearchField
                id={inputId}
                value={unlinked ? value : (linkedId ?? "")}
                invalid={unlinked}
                listLabel="Customers"
                emptyLabel="No customer yet"
                options={choices.map((c) => ({
                  value: c.id,
                  code: c.code,
                  name: c.name,
                  text: c.name,
                  detail: c.isActive ? undefined : "inactive",
                }))}
                onChange={(id) => {
                  const picked = choices.find((c) => c.id === id);
                  setEdited(true);
                  setForm((prev) => ({
                    ...prev,
                    details: { ...prev.details, forCustomer: picked?.name ?? "", forCustomerId: picked?.id ?? "" },
                  }));
                }}
                className={"mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"}
              />
            );
          })()
        ) : moduleId === "jobs" &&
          ((field.key === "percentComplete" && jobProgressMethod(jobDetails) !== PROGRESS_MANUAL) ||
            (field.key === "estimatedCost" && jobUsesPhases(jobDetails))) ? (
          <output
            id={inputId}
            aria-live="polite"
            className="mt-1.5 flex min-h-[44px] w-full items-center rounded-xl border border-borderSubtle bg-surface px-3.5 text-sm font-medium tabular-nums text-ink"
          >
            {field.key === "percentComplete"
              ? `${(jobPos?.progressPct ?? 0).toFixed(1)}%`
              : formatNaira(jobEstimatedCost(jobDetails))}
          </output>
        ) : moduleId === "customers" && field.key === "pricingLevel" ? (
          (() => {
            const tiers = pricingLevelChoices(allRecords, form.details.customerSegment?.trim() || undefined);
            // Only Standard Retail Price and real tiers: an old flat-discount level is shown as unavailable.
            const known =
              value === "" || value === STANDARD_PRICE_LEVEL || tiers.some((t) => priceTierLevelValue(t) === value);
            return (
              <select
                id={inputId}
                value={value}
                onChange={(e) => updateDetail(field.key, e.target.value)}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
              >
                {value === "" && <option value="">-- Select {field.label} --</option>}
                {!known && <option value={value}>{value} (not available for this customer)</option>}
                <option value={STANDARD_PRICE_LEVEL}>{STANDARD_PRICE_LEVEL}</option>
                {tiers.length > 0 && (
                  <optgroup label="Price tiers (Item Prices)">
                    {tiers.map((t) => (
                      <option key={t.id} value={priceTierLevelValue(t)}>
                        {priceTierLevelText(t)}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            );
          })()
        ) : field.key === "salesRep" ? (
          <RecordSearchField
            id={inputId}
            value={value}
            invalid={value !== "" && !salesReps.some((emp) => repValue(emp) === value)}
            listLabel="Sales reps"
            emptyLabel="House account (no rep)"
            options={salesReps.map((emp) => ({ value: repValue(emp), code: emp.code, name: emp.name }))}
            onChange={(v) => pickDetail(field.key, v)}
            className={"mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"}
          />
        ) : field.key === "itemId" && liveInventory.length > 0 ? (
          <RecordSearchField
            id={inputId}
            value={value}
            listLabel="Stock items"
            emptyLabel={`Search ${liveInventory.length} stock items`}
            options={liveInventory.map((item) => ({
              value: item.code,
              code: item.code,
              name: item.name,
              text: `${item.code} · ${item.name}`,
              detail: item.isActive ? undefined : "inactive",
            }))}
            onChange={(v) => pickDetail(field.key, v)}
            className={"mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"}
          />
        ) : field.type === "select" ? (
          (() => {
            const options =
              moduleId === "budgets" && field.key === "fiscalYear"
                ? fiscalYearOptions(fiscalStartIndex(peekCompanyFiscalStartMonth()))
                : (field.options ?? []);
            return (
          <select
            id={inputId}
            value={value}
            onChange={(e) => updateDetail(field.key, e.target.value)}
            className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
          >
            {/* Without this the box would show the first option while nothing is actually picked. */}
            {value === "" && <option value="">-- Select {field.label} --</option>}
            {value !== "" && !options.includes(value) && (
              <option value={value}>{value} (not in list)</option>
            )}
            {options.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
            );
          })()
        ) : field.type === "textarea" ? (
          <textarea
            id={inputId}
            rows={3}
            value={value}
            placeholder={field.placeholder}
            onChange={(e) => updateDetail(field.key, e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 py-2.5 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
          />
        ) : field.type === "date" && !readOnly ? (
          <DateField
            id={inputId}
            value={value}
            onChange={(iso) => updateDetail(field.key, iso)}
            wrapperClassName="mt-1.5"
            className="min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
          />
        ) : (
          <input
            id={inputId}
            type={field.type}
            value={value}
            readOnly={readOnly}
            aria-readonly={readOnly || undefined}
            {...(payroll !== null && field.type === "number" ? { min: 0, max: 100, step: "any" } : {})}
            {...(field.min !== undefined ? { min: field.min, step: "any" } : {})}
            {...(field.max !== undefined ? { max: field.max } : {})}
            // Without a step, the browser only accepts whole steps from the starting value
            // (7.5 → 5 and 10 were refused): any decimal is fine, the app's checks do the rest.
            {...(field.type === "number" ? { step: "any" } : {})}
            placeholder={field.placeholder}
            onChange={(e) => updateDetail(field.key, e.target.value)}
            list={field.suggestions ? `${inputId}-suggestions` : undefined}
            className={`mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 text-sm text-ink placeholder:text-mutedInk focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20 ${
 field.type === "number" ? "tabular-nums tabular-nums" : ""
 } ${readOnly ? "cursor-default border-borderSubtle bg-surface text-mutedInk" : ""}`}
          />
        )}
        {field.suggestions && (
          <datalist id={`${inputId}-suggestions`}>
            {field.suggestions.map((opt) => (
              <option key={opt} value={opt} />
            ))}
          </datalist>
        )}
        {helperText && (
          <p className="mt-1 text-xs text-mutedInk">{helperText}</p>
        )}
      </div>
    );
  }

  // Recurring entries: runs post from the saved template, so posting waits for unsaved edits.
  const savedMemorized =
    moduleId === "memorized" ? allRecords.find((r) => r.id === form.id && r.module === "memorized") : undefined;
  const memorizedDirty =
    moduleId === "memorized" && (!savedMemorized || stableJson(buildRecordFromForm()) !== stableJson(savedMemorized));

  const codeRange =
    moduleId === "accounts" && form.accountLevel === "INDIVIDUAL" && groupAccounts.some((g) => g.code === form.parentGroupCode)
      ? groupCodeRange(form.parentGroupCode)
      : null;
  const codeRangeHint = codeRange ? `${codeRange.low}–${codeRange.high} under ${form.parentGroupCode}` : null;

  // GL accounts: what the opening balance means here, and anything unusual about it.
  const openingAmount = parseStrictNaira(form.balanceAmount || "0") ?? 0;
  const accountBalanceNote =
    moduleId !== "accounts"
      ? null
      : form.accountLevel === "GROUP"
        ? "A group is a heading: its balance is the total of the accounts under it."
        : openingAmount > 0 && accountNormalSide && form.balanceSide !== accountNormalSide
          ? `This account is normally ${accountNormalSide === "DR" ? "a debit" : "a credit"} balance: a ${form.balanceSide} opening balance is only expected for an overdrawn or contra position.`
          : openingAmount > 0 && (form.ifrsElement === "Revenue" || form.ifrsElement === "Expenses")
            ? "Income and expense accounts start a new financial year at ₦0 (last year's result is in Retained Earnings). Enter a figure only when moving books over mid-year."
            : "Posted on the first day of your first financial year, against Opening Balance Equity.";

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-surfaceAlt pb-20">
        <main className="nb-editor mx-auto max-w-5xl space-y-5 px-4 pt-5 sm:px-8">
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
              id="admin-record-editor-errors"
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

          {fromJournal && mode === "create" && (
            <p role="note" data-testid="from-journal-note" className="rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3 text-sm text-ink">
              Filled in from journal {fromJournal}. Pick how often it repeats and the first date, then save.
            </p>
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
                  {completedDetailsCount} detail {completedDetailsCount === 1 ? "field" : "fields"} configured
                </span>
              </div>
            </div>

            {/* Core Identity Strip (Always visible in both Simple and Full modes) */}
            <form
              id="admin-record-editor-form"
              // The app's own checks (shown in the banner) run for every save button alike.
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                void handleSave(false);
              }}
              onChange={() => setEdited(true)}
              onClickCapture={(e) => {
                if ((e.target as HTMLElement).closest('[role="switch"]')) setEdited(true);
              }}
              className="mt-5 space-y-6"
            >
              <div>
                <h2 className="text-xs font-semibold text-mutedInk">
                  {moduleId === "prices" ? "Price Tier Identity" : moduleId === "users" ? "User Identity" : "Core Ledger Identity"}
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
                      onChange={(e) => {
                        setCodeTyped(true);
                        setForm((f) => ({ ...f, code: e.target.value }));
                      }}
                      aria-describedby={codeRangeHint ? "editor-code-hint" : undefined}
                      className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surfaceAlt px-3.5 tabular-nums text-sm font-semibold text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
                    />
                    {codeRangeHint && (
                      <p id="editor-code-hint" className="mt-1 text-xs text-mutedInk">
                        {codeRangeHint}
                      </p>
                    )}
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
                        onChange={(e) => setAccountLevel(e.target.value as AccountHierarchyLevel)}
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
                              onChange={(e) => setAccountParent(e.target.value)}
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
                              onChange={(e) => setGroupElement(e.target.value as IfrsElement)}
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
                          ? "Opening Stock Value (₦)"
                          : moduleMeta.metricLabel}
                    </label>
                    {moduleId === "inventory" ? (
                      // IAS 2: stock is carried at cost, so this is worked out, never typed.
                      <>
                        <output
                          id="editor-balance-amount"
                          aria-live="polite"
                          aria-describedby="editor-balance-note"
                          className="mt-1.5 flex min-h-[44px] w-full items-center rounded-xl border border-borderSubtle bg-surface px-3.5 tabular-nums text-sm font-medium text-ink"
                        >
                          {isStockedItem(form.details) ? formatNaira(openingStockValue(form.details)) : "Not held in stock"}
                        </output>
                        <p id="editor-balance-note" className="mt-1 text-xs text-mutedInk">
                          {isStockedItem(form.details)
                            ? "Quantity on Hand × Unit Cost. Posted to the inventory account on the opening balances voucher."
                            : "Service and non-stock items are expensed or sold as bought, not carried as inventory."}
                        </p>
                      </>
                    ) : moduleId === "prices" ? (
                      // Worked out from the tier's % and its item's list price, never typed.
                      <>
                        <output
                          id="editor-balance-amount"
                          aria-live="polite"
                          aria-describedby="editor-balance-note"
                          className="mt-1.5 flex min-h-[44px] w-full items-center rounded-xl border border-borderSubtle bg-surface px-3.5 tabular-nums text-sm font-medium text-ink"
                        >
                          {priceTierHeadline(form.details, allRecords)}
                        </output>
                        <p id="editor-balance-note" className="mt-1 text-xs text-mutedInk">
                          {form.details.itemId?.trim()
                            ? "Item's list price (Price Level 1) adjusted by the tier's % and rounded. Excludes VAT."
                            : "Applies to every stock item's list price. Pick an item below to see its tier price. Excludes VAT."}
                        </p>
                      </>
                    ) : derivedMetric(moduleId, form.details) !== null ? (
                      // One source of truth: the total of the pay fields below.
                      <output
                        id="editor-balance-amount"
                        aria-live="polite"
                        className="mt-1.5 flex min-h-[44px] w-full items-center rounded-xl border border-borderSubtle bg-surface px-3.5 tabular-nums text-sm font-medium text-ink"
                      >
                        {derivedMetric(moduleId, form.details)}
                      </output>
                    ) : (
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <input
                        id="editor-balance-amount"
                        value={form.balanceAmount}
                        disabled={moduleId === "accounts" && form.accountLevel === "GROUP"}
                        aria-describedby={accountBalanceNote ? "editor-balance-note" : undefined}
                        placeholder="e.g. ₦1,450,000"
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
                                disabled={moduleId === "accounts" && form.accountLevel === "GROUP"}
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
                    )}
                    {accountBalanceNote && (
                      <p id="editor-balance-note" className="mt-1 text-xs text-mutedInk">
                        {accountBalanceNote}
                      </p>
                    )}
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

              {moduleId === "memorized" && (
                <MemorizedPostingPanel
                  saved={mode === "edit" ? savedMemorized : undefined}
                  dirty={memorizedDirty}
                  onPosted={(updated, message, error) => {
                    setAllRecords(loadAdminRecords());
                    setForm(createInitialFormState(moduleId, "edit", updated));
                    setStatusBanner(message || null);
                    setFormErrors(error ? [error] : []);
                  }}
                />
              )}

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
                          accountActivity={accountActivity}
                          accountIsNew={mode === "create"}
                          details={stockDetails}
                          onUpdateDetail={updateDetail}
                          budgetActuals={budgetActuals}
                          records={allRecords}
                          jobPosition={jobPos}
                          jobActuals={jobLive?.actuals}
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
                            onClick={() => void handleArchiveOrDelete()}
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
                  {mode === "edit" && moduleId === "users" && form.details.workEmail?.trim() ? (
                    <MemberMfaReset email={form.details.workEmail.trim()} name={form.name || form.code} />
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {cancelStep === "confirm" ? (
                    <div
                      role="alertdialog"
                      aria-label="Discard unsaved changes"
                      className="flex flex-wrap items-center gap-2 rounded-2xl border border-borderSubtle bg-surfaceAlt px-3.5 py-2 text-xs font-medium text-ink"
                    >
                      <span>Discard your unsaved changes?</span>
                      <Link
                        href={backHref}
                        className="inline-flex min-h-[36px] items-center rounded-full border border-borderInteractive bg-surface px-3.5 text-xs font-medium text-destructiveSoftInk transition hover:bg-destructiveSoft"
                      >
                        Yes, discard
                      </Link>
                      <Button type="button" variant="outline" onClick={() => setCancelStep("idle")} className="rounded-full">
                        Keep editing
                      </Button>
                    </div>
                  ) : edited ? (
                    // A button, not a link: the route loader starts on any link click.
                    <button
                      type="button"
                      onClick={() => setCancelStep("confirm")}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-borderInteractive bg-surface px-5 text-sm font-medium text-ink transition hover:bg-surfaceAlt"
                    >
                      Cancel
                    </button>
                  ) : (
                    <Link
                      href={backHref}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-borderInteractive bg-surface px-5 text-sm font-medium text-ink transition hover:bg-surfaceAlt"
                    >
                      Cancel
                    </Link>
                  )}

                  {mode === "create" && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void handleSave(true)}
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
