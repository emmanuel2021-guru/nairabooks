"use client";

import React, { Fragment, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "framer-motion";
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  MessageCircle,
  ChevronDown,
  Eye,
  FileText,
  Lock,
  Mail,
  Plus,
  Printer,
  ReceiptText,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  isPrintableDocumentType,
  supportsPosReceipt,
} from "@/components/transactions/print/print-documents";
import { DepthOrbs } from "@/components/ui/DepthOrbs";
import { Switch } from "@/components/ui/switch";
import {
  formatNaira,
  getTransactionTypeMeta,
  parseAmountNumber,
  type TransactionLineItem,
  type TransactionRecord,
  type TransactionStatus,
  type TransactionTypeId,
} from "@/components/transactions/transactions-data";
import {
  DEFAULT_QUOTE_VALIDITY_DAYS,
  TRANSACTION_EDITOR_BLUEPRINTS,
  type TransactionExtraField,
} from "@/components/transactions/transaction-editor-schemas";
import { TransactionIconBadge } from "@/components/transactions/TransactionIconBadge";
import { TransactionLayoutCanvas } from "@/components/transactions/TransactionEditorLayouts";
import {
  deleteTransaction,
  findTransactionById,
  loadTransactions,
  TRANSACTIONS_STORE_EVENT,
  upsertTransaction,
} from "@/components/transactions/transactions-store";
import { ADMIN_STORE_EVENT, loadAdminRecords, peekCompanySettings } from "@/components/admin/admin-store";
import { JOB_TAGGABLE_TYPES, jobChoicesFor, readJobPhases, transactionJobIssue } from "@/components/admin/job-rules";
import { payslipRuleDetails } from "@/components/admin/payroll-rules";
import {
  canTransactWith,
  addDays,
  checkCustomerCredit,
  customerInvoiceDefaults,
  paymentTermsDays,
  vatAppliesTo,
  vendorBillDefaults,
} from "@/components/admin/party-rules";
import {
  STANDARD_PRICE_LEVEL,
  customerPricing,
  linesBelowMarginFloor,
  type CustomerPricing,
} from "@/components/admin/price-rules";
import { NON_POSTING_TYPES, computeStockOnHand, isTrackedStockItem, stockItemUnitPrice } from "@/lib/posting-rules";
import { livePartyBalance } from "@/components/admin/party-balances";

/** Sales documents that take the customer's payment terms, VAT rule and income account. */
const CUSTOMER_DEFAULT_TYPES = new Set(["sales-invoicing", "invoice-time-expenses", "quotes-sales-orders"]);
/** Documents that put the customer in debt to us, so credit hold and credit limit apply. */
/** Purchase documents that take the vendor's purchase terms, WHT rate, expense account and TIN. */
const VENDOR_DEFAULT_TYPES = new Set(["bills"]);
const CREDIT_CONTROLLED_TYPES = new Set(["sales-invoicing", "invoice-time-expenses"]);
import {
  draftJournalPreview,
  draftLedgerMovements,
  openDocumentsForParty,
  postedLedgerMovements,
  type OpenDocument,
} from "@/components/reports/ledger-report-rows";
import { checkPostingAgainstBudgets } from "@/components/admin/budget-actuals";
import { fiscalStartIndex } from "@/components/admin/budget-rules";
import { peekCompanyFiscalStartMonth } from "@/components/admin/admin-store";
import { PLAIN_TYPE_NAMES } from "@/components/transactions/plain-language";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { CONTROL_ONLY_POLICY } from "@/components/admin/account-rules";
import {
  categoryFromIfrsElement,
  computeRecordTotals,
  parseAccountCode,
  suggestLineAccountCode,
  type PostingChartAccount,
} from "@/lib/posting-rules";

/** The company's postable accounts, as the ledger sees them. */
function chartFromAdminRecords(records: readonly AdminRecord[]): PostingChartAccount[] {
  const chart: PostingChartAccount[] = [];
  for (const r of records) {
    if (r.module !== "accounts" || r.accountLevel === "GROUP" || !r.isActive) continue;
    const category = categoryFromIfrsElement(r.ifrsElement ?? r.category);
    if (category && /^\d{3,6}$/.test(r.code)) {
      const controlOnly = r.details?.allowDirectPosting === CONTROL_ONLY_POLICY;
      chart.push({ code: r.code, name: r.name, category, ...(controlOnly ? { controlOnly } : {}) });
    }
  }
  return chart.sort((a, b) => a.code.localeCompare(b.code));
}

function toAmountSafe(value: unknown): number {
  const n = typeof value === "number" ? value : Number.parseFloat(String(value ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? Math.abs(n) : 0;
}

function journalControlMessage(lines: readonly { readonly line: number; readonly account: string }[]): string {
  const list = lines.map((l) => `line ${l.line} (${l.account})`).join(", ");
  return `This journal posts to a control account: ${list}. Control accounts only move through invoices, bills, payments and stock documents. Move ${lines.length === 1 ? "that line" : "those lines"} to another account to save.`;
}

/** Point a line at a real account in this company's chart ("" = choose automatically). */
function normalizeLineAccount(
  line: TransactionLineItem,
  typeId: TransactionTypeId,
  chart: readonly PostingChartAccount[],
): TransactionLineItem {
  const code = parseAccountCode(line.accountCode);
  const own = code ? chart.find((a) => a.code === code) : undefined;
  if (own) return { ...line, accountCode: `${own.code} ${own.name}` };
  const suggested = suggestLineAccountCode(typeId, chart);
  const match = suggested ? chart.find((a) => a.code === suggested) : undefined;
  return { ...line, accountCode: match ? `${match.code} ${match.name}` : "" };
}

function isoDate(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
import type { RecordModuleId } from "@/components/admin/admin-maintain-data";
import {
  counterpartyModuleFor,
  findCounterpartyRecord,
} from "@/components/transactions/party-links";
import { getNextTransactionReference } from "@/lib/numbering-service";
import {
  customerAccountSummary,
  customerWhtRatePct,
  hourlyRateFor,
  ticketBillingUpdates,
  type LineKind,
} from "@/components/transactions/time-billing";
import { BillableTicketsPicker } from "@/components/transactions/BillableTicketsPicker";
import { InvoicePreviewDialog } from "@/components/transactions/InvoicePreviewDialog";
import { emailInvoiceToCustomer, emailReceiptToCustomer } from "@/components/transactions/invoice-email-client";
import {
  allocateReceipt,
  balanceAfterReceipt,
  depositAccountOptions,
  invoicePaymentLine,
  leftToApply,
  moveOverpaymentToCredit,
  onAccountLine,
  overpaidInvoices,
  receiptActions,
  receiptMoney,
  receiptSaveIssue,
  receiptShareText,
  suggestDepositAccount,
  whatsAppReceiptUrl,
  whtCertificatesToCollect,
  withoutBlankLines,
} from "@/components/transactions/receipt-rules";
import { handleEnterKey } from "@/components/transactions/enter-navigation";
import { DateField } from "@/components/transactions/DateField";
import {
  AmountReceivedPanel,
  ConfirmReceiptDialog,
  CustomerBalanceStrip,
  DepositAccountFields,
  WhtCertificatePanel,
} from "@/components/transactions/ReceiptPanels";
import { useCompanyProfile } from "@/state/company-profile";

export type TxCreationDetailMode = "simple" | "full";

interface EditorFormState {
  readonly id: string;
  readonly reference: string;
  /** The number is the browser's preview: the server issues the real one when it is posted. */
  readonly autoReference: boolean;
  readonly counterparty: string;
  readonly date: string;
  readonly dueDate: string;
  readonly status: TransactionStatus;
  readonly paymentMethod: string;
  readonly vatEnabled: boolean;
  readonly whtRatePct: 0 | 2 | 5 | 10;
  readonly memo: string;
  readonly lineItems: readonly TransactionLineItem[];
  readonly details: Readonly<Record<string, string>>;
}

function buildDefaultLines(typeId: TransactionTypeId): TransactionLineItem[] {
  const blueprint = TRANSACTION_EDITOR_BLUEPRINTS[typeId];
  const defaultAccount = blueprint.defaultAccountOptions[0] ?? "4010 Sales Revenue";

  if (blueprint.editorLayout === "journal-grid") {
    return [
      {
        id: "line-1",
        description: "Debit ledger entry",
        accountCode: blueprint.defaultAccountOptions[0] ?? "6510 Depreciation Expense",
        quantity: 1,
        unitPriceNgn: 0,
        vatApplicable: false,
        debitNgn: 50000,
        creditNgn: 0,
      },
      {
        id: "line-2",
        description: "Credit ledger entry",
        accountCode: blueprint.defaultAccountOptions[1] ?? "1010 Zenith Bank Current (NGN)",
        quantity: 1,
        unitPriceNgn: 0,
        vatApplicable: false,
        debitNgn: 0,
        creditNgn: 50000,
      },
    ];
  }

  const supportsDirectManual = typeId === "receive-money" || typeId === "payments";
  // A receipt starts empty: an invoice payment needs no item line (one is added for a cash sale).
  if (blueprint.paymentAllocation) return [];

  return [
    {
      id: "line-1",
      description: "",
      accountCode: defaultAccount,
      quantity: 1,
      unitPriceNgn: 0,
      vatApplicable: blueprint.defaultVatEnabled,
      selected: true,
      ...(supportsDirectManual ? { entryKind: "manual-item" as const } : {}),
      ...(blueprint.lineKinds ? { lineKind: "time" as const } : {}),
    },
  ];
}

function buildInitialDetails(
  typeId: TransactionTypeId,
  existing?: TransactionRecord,
): Record<string, string> {
  const blueprint = TRANSACTION_EDITOR_BLUEPRINTS[typeId];
  const seeded: Record<string, string> = {};
  for (const field of blueprint.extraFields) {
    if (field.defaultValue !== undefined) {
      seeded[field.key] = field.defaultValue;
    }
  }
  // A new payslip records the rates and accounts of the active Payroll Defaults, so a later rule
  // change never restates it. Payslips saved before this keep the statutory rates they posted with.
  if (typeId === "payroll-entry" && !existing) {
    Object.assign(seeded, payslipRuleDetails(loadAdminRecords()));
  }
  return { ...seeded, ...(existing?.details ?? {}) };
}

function createInitialFormState(
  typeId: TransactionTypeId,
  mode: "create" | "edit",
  existing?: TransactionRecord,
): EditorFormState {
  const meta = getTransactionTypeMeta(typeId);
  const blueprint = TRANSACTION_EDITOR_BLUEPRINTS[typeId];
  // New numbers carry the document's year (INV-2027-001 from January 2027), not a fixed one.
  const nextReference =
    mode === "edit" && existing
      ? existing.reference
      : getNextTransactionReference(typeId, undefined, Number((existing?.date ?? isoDate()).slice(0, 4)));

  // A new sales document starts on the company's Default Information (payment terms and VAT
  // treatment); picking a customer with their own terms or VAT rule then overrides these.
  const details = buildInitialDetails(typeId, existing);
  const startDate = existing?.date ?? isoDate();
  let dueDate = existing?.dueDate ?? (blueprint.hideDueDate ? startDate : isoDate(30));
  let vatEnabled = existing ? existing.vatAmountNgn > 0 : blueprint.defaultVatEnabled;
  if (!existing && CUSTOMER_DEFAULT_TYPES.has(typeId)) {
    const company = peekCompanySettings();
    const terms = company?.defaultTerms;
    const days = paymentTermsDays(terms);
    if (terms && days !== null) {
      dueDate = addDays(startDate, days);
      const termsField = blueprint.extraFields.find((f) => f.key === "paymentTerms");
      if (termsField && (!termsField.options || termsField.options.includes(terms))) {
        details.paymentTerms = terms;
      }
    }
    const vat = vatAppliesTo(company?.defaultVatRule);
    if (vat !== null && blueprint.supportsVat) vatEnabled = vat;
  }
  // A quote's "due date" is its expiry: it starts 30 days out and follows the expiry field.
  const expiryKey = blueprint.dueDateFromField;
  if (expiryKey) {
    if (!details[expiryKey]) details[expiryKey] = existing?.dueDate ?? addDays(startDate, DEFAULT_QUOTE_VALIDITY_DAYS);
    dueDate = details[expiryKey];
  }

  return {
    id:
      mode === "edit" && existing
        ? existing.id
        : `tx-${typeId}-${Date.now()}`,
    reference: nextReference,
    autoReference: !(mode === "edit" && existing),
    counterparty: existing?.counterparty ?? "",
    date: startDate,
    dueDate,
    status: existing?.status ?? blueprint.defaultStatus ?? "Posted",
    paymentMethod: existing?.paymentMethod ?? blueprint.defaultPaymentMethod,
    vatEnabled,
    whtRatePct: existing?.whtRatePct ?? blueprint.defaultWhtRatePct,
    memo: existing?.memo ?? "",
    lineItems:
      existing && (existing.lineItems.length > 0 || blueprint.paymentAllocation)
        ? [...existing.lineItems]
        : buildDefaultLines(typeId),
    details,
  };
}

type TransactionRecordEditorProps = {
  readonly mode: "create" | "edit";
  readonly typeId: TransactionTypeId;
  readonly recordId?: string;
  readonly onNavigateBack?: (href: string) => void;
};

/**
 * Transactions, counterparties and numbering live in browser storage, so the server cannot render
 * the same form the client would. Render after mount to avoid a hydration mismatch.
 */
export function TransactionRecordEditorWorkspace(props: TransactionRecordEditorProps) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <DepthOrbs variant="trio" size="md" label="Opening transaction sheet" />
      </div>
    );
  }
  return <TransactionRecordEditorForm {...props} />;
}

function TransactionRecordEditorForm({
  mode,
  typeId,
  recordId,
  onNavigateBack,
}: {
  readonly mode: "create" | "edit";
  readonly typeId: TransactionTypeId;
  readonly recordId?: string;
  readonly onNavigateBack?: (href: string) => void;
}) {
  const prefersReduced = useReducedMotion();
  const meta = getTransactionTypeMeta(typeId);
  const blueprint = TRANSACTION_EDITOR_BLUEPRINTS[typeId];
  const backHref = `/transactions?type=${typeId}`;

  // Simple vs Full toggle applies strictly to creation; Edit mode is ALWAYS locked to Full Mode.
  const [creationMode, setCreationMode] = useState<TxCreationDetailMode>("simple");
  const isFullMode = mode === "edit" || creationMode === "full";
  const [activeFullTab, setActiveFullTab] = useState<"details" | "accounting" | "settlement">(
    "details",
  );
  // One-page Full mode: whether the folded accounting preview is open.
  const [accountingOpen, setAccountingOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  const initialRecord = useMemo(
    () => (mode === "edit" && recordId ? findTransactionById(recordId) : undefined),
    [mode, recordId],
  );

  const targetCounterpartyModule = useMemo<RecordModuleId>(
    () => counterpartyModuleFor(typeId),
    [typeId],
  );

  const [liveAdminRecords, setLiveAdminRecords] = useState(() => loadAdminRecords());
  useEffect(() => {
    // Customers / vendors arrive from the server shortly after a fresh page load.
    const refresh = () => setLiveAdminRecords(loadAdminRecords());
    refresh();
    window.addEventListener(ADMIN_STORE_EVENT, refresh);
    return () => window.removeEventListener(ADMIN_STORE_EVENT, refresh);
  }, []);

  const liveCounterparties = useMemo(() => {
    return liveAdminRecords.filter((r) => r.module === targetCounterpartyModule);
  }, [liveAdminRecords, targetCounterpartyModule]);

  const liveChart = useMemo(() => chartFromAdminRecords(liveAdminRecords), [liveAdminRecords]);
  // Control accounts (receivables, payables, stock) move only through their own documents:
  // they are not offered on manual journal lines. Sales document lines carry income only, so
  // they offer revenue accounts (the receivable and Output VAT sides are posted automatically).
  const accountOptions = useMemo(
    () =>
      liveChart.length > 0
        ? liveChart
            .filter((a) => typeId !== "general-journal" || !a.controlOnly)
            .filter(
              (a) => (!CUSTOMER_DEFAULT_TYPES.has(typeId) && !blueprint.incomeOnlyLineAccounts) || a.category === "REVENUE",
            )
            .map((a) => `${a.code} ${a.name}`)
        : blueprint.defaultAccountOptions,
    [liveChart, blueprint.defaultAccountOptions, blueprint.incomeOnlyLineAccounts, typeId],
  );

  const [form, setForm] = useState<EditorFormState>(() =>
    createInitialFormState(typeId, mode, initialRecord),
  );

  // Transactions arrive from the server shortly after a fresh page load: until then the store is
  // empty and the suggested number would read ...-001. Re-suggest it while it is still automatic.
  useEffect(() => {
    if (mode !== "create") return;
    const refresh = () =>
      setForm((p) => {
        if (!p.autoReference) return p;
        const next = getNextTransactionReference(typeId, undefined, Number(p.date.slice(0, 4)));
        return next === p.reference ? p : { ...p, reference: next };
      });
    refresh();
    window.addEventListener(TRANSACTIONS_STORE_EVENT, refresh);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, refresh);
  }, [mode, typeId]);

  // New records start on accounts that exist in this company's chart.
  useEffect(() => {
    if (mode !== "create" || liveChart.length === 0) return;
    setForm((prev) => ({
      ...prev,
      lineItems: prev.lineItems.map((l) => normalizeLineAccount(l, typeId, liveChart)),
    }));
  }, [mode, typeId, liveChart]);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBannerState] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // An error is about the form as it was: once the form is edited, the old message goes.
  const formAtError = useRef<EditorFormState | null>(null);
  const formRef = useRef(form);
  formRef.current = form;
  function setErrorBanner(message: string | null) {
    formAtError.current = message ? formRef.current : null;
    setErrorBannerState(message);
  }
  useEffect(() => {
    if (formAtError.current && formAtError.current !== form) {
      formAtError.current = null;
      setErrorBannerState(null);
    }
  }, [form]);

  const [counterpartySearchOpen, setCounterpartySearchOpen] = useState(false);
  const counterpartyPickerRef = useRef<HTMLDivElement>(null);
  /** Whether the list was already open when the box was pressed: that tap closes it. */
  const counterpartyOpenOnPress = useRef(false);
  // A tap anywhere else closes the list.
  useEffect(() => {
    if (!counterpartySearchOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (!counterpartyPickerRef.current?.contains(e.target as Node)) setCounterpartySearchOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [counterpartySearchOpen]);

  // New transactions can't be raised for inactive records, and prospects only get quotes.
  const selectableCounterparties = useMemo(
    () => liveCounterparties.filter((c) => canTransactWith(c, typeId)),
    [liveCounterparties, typeId],
  );

  const filteredCounterparties = useMemo(() => {
    if (!form.counterparty.trim()) {
      return selectableCounterparties.slice(0, 8);
    }
    const q = form.counterparty.toLowerCase();
    return selectableCounterparties.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        (c.contactOrNote && c.contactOrNote.toLowerCase().includes(q)),
    );
  }, [selectableCounterparties, form.counterparty]);

  const displayChips = useMemo(() => {
    if (liveCounterparties.length > 0) {
      return selectableCounterparties.slice(0, 5).map((c) => c.name);
    }
    return blueprint.counterpartySuggestions;
  }, [liveCounterparties.length, selectableCounterparties, blueprint.counterpartySuggestions]);

  const pickedParty = useMemo(
    () => findCounterpartyRecord(liveAdminRecords, targetCounterpartyModule, form.counterparty.trim()),
    [liveAdminRecords, targetCounterpartyModule, form.counterparty],
  );

  // A new sales document takes the customer's settings when the customer is picked: due date
  // from their payment terms, VAT on/off from their VAT rule, and their income account on the
  // lines still on the default account. Changing the date later moves the due date with it.
  const appliedPartyId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (mode !== "create" || !CUSTOMER_DEFAULT_TYPES.has(typeId) || pickedParty?.module !== "customers") {
      appliedPartyId.current = undefined;
      return;
    }
    if (appliedPartyId.current === pickedParty.id) return;
    appliedPartyId.current = pickedParty.id;
    const defaults = customerInvoiceDefaults(pickedParty, form.date);
    const customerWht = customerWhtRatePct(pickedParty);
    const terms = pickedParty.details?.paymentTerms;
    const defaultAccount = blueprint.defaultAccountOptions[0];
    // The customer's income account is used only when it is in this company's chart.
    const incomeCode = parseAccountCode(defaults.incomeAccount ?? "");
    const income = incomeCode ? liveChart.find((a) => a.code === incomeCode) : undefined;
    const incomeAccount = liveChart.length === 0 ? defaults.incomeAccount : income ? `${income.code} ${income.name}` : undefined;
    setForm((p) => ({
      ...p,
      // A quote's due date is its expiry, not the customer's payment terms.
      ...(defaults.dueDate && !blueprint.dueDateFromField ? { dueDate: defaults.dueDate } : {}),
      ...(terms ? { details: { ...p.details, paymentTerms: terms } } : {}),
      ...(defaults.vatEnabled !== undefined && blueprint.supportsVat ? { vatEnabled: defaults.vatEnabled } : {}),
      // The WHT this customer deducts (Admin → Customers → Payment & Credit), when it is set.
      ...(customerWht !== null && blueprint.supportsWht ? { whtRatePct: customerWht } : {}),
      // No payment-method picker on this document: keep the customer's preferred method.
      ...(blueprint.hidePaymentMethod && pickedParty.details?.paymentMethod
        ? { paymentMethod: pickedParty.details.paymentMethod }
        : {}),
      ...(incomeAccount
        ? {
            lineItems: p.lineItems.map((l) =>
              !l.accountCode ||
              parseAccountCode(l.accountCode) === parseAccountCode(defaultAccount ?? "") ||
              parseAccountCode(l.accountCode) === suggestLineAccountCode(typeId, liveChart)
                ? { ...l, accountCode: incomeAccount }
                : l,
            ),
          }
        : {}),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedParty?.id, mode, typeId]);

  // A new bill takes the vendor's settings when the vendor is picked: due date from their
  // purchase terms, their WHT rate, their TIN, and their expense account on lines still on the
  // automatic account (or on the previous vendor's account). Lines picked by hand stay.
  const appliedVendorId = useRef<string | undefined>(undefined);
  const appliedVendorAccount = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (mode !== "create" || !VENDOR_DEFAULT_TYPES.has(typeId) || pickedParty?.module !== "vendors") {
      appliedVendorId.current = undefined;
      return;
    }
    if (appliedVendorId.current === pickedParty.id) return;
    appliedVendorId.current = pickedParty.id;
    const defaults = vendorBillDefaults(pickedParty, form.date);
    const terms = pickedParty.details?.paymentTerms;
    const expenseCode = parseAccountCode(defaults.expenseAccount ?? "");
    const expense = expenseCode ? liveChart.find((a) => a.code === expenseCode) : undefined;
    const automatic = suggestLineAccountCode(typeId, liveChart);
    const previous = appliedVendorAccount.current;
    appliedVendorAccount.current = expense?.code;
    setForm((p) => ({
      ...p,
      ...(defaults.dueDate ? { dueDate: defaults.dueDate } : {}),
      ...(defaults.whtRatePct !== undefined && blueprint.supportsWht ? { whtRatePct: defaults.whtRatePct } : {}),
      details: {
        ...p.details,
        ...(terms ? { paymentTerms: terms } : {}),
        ...(defaults.tin ? { vendorTin: defaults.tin } : {}),
      },
      ...(expense
        ? {
            lineItems: p.lineItems.map((l) => {
              const code = parseAccountCode(l.accountCode);
              const onAutomatic = !code || code === automatic || code === previous;
              return onAutomatic ? { ...l, accountCode: `${expense.code} ${expense.name}` } : l;
            }),
          }
        : {}),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedParty?.id, mode, typeId]);

  // Pricing level: stock items on a new sales document are priced at the customer's price tier
  // (list price adjusted by the tier's %, rounded, within its effective dates; see price-rules.ts).
  // Picking or changing the customer, or a date that moves in or out of the tier's dates, re-prices
  // them. Prices typed by hand are left alone.
  const pricingLevel = pickedParty?.module === "customers" ? pickedParty.details?.pricingLevel : undefined;
  const pricing = useMemo(
    () => (CUSTOMER_DEFAULT_TYPES.has(typeId) ? customerPricing(pricingLevel, liveAdminRecords, form.date) : null),
    [typeId, pricingLevel, liveAdminRecords, form.date],
  );
  function customerPriceFor(itemId: string | undefined, p: CustomerPricing | null): number | null {
    if (!itemId) return null;
    const item = liveAdminRecords.find((r) => r.id === itemId && r.module === "inventory");
    if (!item) return null;
    const list = stockItemUnitPrice(item);
    if (list <= 0) return null;
    return p?.priceFor(item) ?? list;
  }
  const pricingKey = pricing ? `${pricingLevel}|${pricing.label}` : "";
  const lastPricing = useRef<{ key: string; pricing: CustomerPricing | null }>({ key: pricingKey, pricing });
  useEffect(() => {
    const previous = lastPricing.current;
    if (previous.key === pricingKey) return;
    lastPricing.current = { key: pricingKey, pricing };
    if (mode !== "create") return;
    setForm((p) => ({
      ...p,
      lineItems: p.lineItems.map((l) => {
        // Only lines still at the previous tier (or list) price: a typed price stays.
        if (l.unitPriceNgn !== customerPriceFor(l.itemId, previous.pricing)) return l;
        const price = customerPriceFor(l.itemId, pricing);
        return price === null ? l : { ...l, unitPriceNgn: price };
      }),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pricingKey, mode]);
  // A pricing level that names no tier in effect would otherwise fall back to list price silently.
  const pricingLevelIgnored =
    CUSTOMER_DEFAULT_TYPES.has(typeId) &&
    !pricing &&
    !!pricingLevel?.trim() &&
    pricingLevel.trim() !== STANDARD_PRICE_LEVEL;
  // The customer's own income account must exist in the chart to be used on the lines.
  const missingIncomeAccount = useMemo(() => {
    if (!CUSTOMER_DEFAULT_TYPES.has(typeId) || pickedParty?.module !== "customers" || liveChart.length === 0) return null;
    const raw = pickedParty.details?.salesGlAccount?.trim();
    const code = parseAccountCode(raw);
    if (!raw || !code) return null;
    return liveChart.some((a) => a.code === code && a.category === "REVENUE") ? null : raw;
  }, [typeId, pickedParty, liveChart]);
  // The customer's own income account, when it is an income account in this company's chart.
  const customerIncomeAccount = useMemo(() => {
    if (mode !== "create" || !CUSTOMER_DEFAULT_TYPES.has(typeId) || pickedParty?.module !== "customers") return undefined;
    const code = parseAccountCode(pickedParty.details?.salesGlAccount);
    const account = code ? liveChart.find((a) => a.code === code && a.category === "REVENUE") : undefined;
    return account ? `${account.code} ${account.name}` : undefined;
  }, [mode, typeId, pickedParty, liveChart]);
  // Time & expense invoices: the job billed, the hourly rate new time lines start on (the
  // job's rate, else the customer's), and the income account re-billed expenses go to.
  const selectedJob = useMemo(
    () => liveAdminRecords.find((r) => r.module === "jobs" && r.id === form.details.jobId),
    [liveAdminRecords, form.details.jobId],
  );
  const hourlyRate = useMemo(
    () =>
      blueprint.lineKinds
        ? hourlyRateFor(pickedParty?.module === "customers" ? pickedParty : undefined, selectedJob)
        : null,
    [blueprint.lineKinds, pickedParty, selectedJob],
  );
  const timeAccount = customerIncomeAccount ?? accountOptions[0] ?? blueprint.defaultAccountOptions[0] ?? "";
  const expenseAccount = useMemo(() => {
    const reimbursed = liveChart.find((a) => a.category === "REVENUE" && /reimburs|recharg|re-?bill/i.test(a.name));
    if (reimbursed) return `${reimbursed.code} ${reimbursed.name}`;
    return liveChart.length > 0 ? timeAccount : "4025 Reimbursed Expenses";
  }, [liveChart, timeAccount]);

  // A new rate (customer or job picked) goes onto time lines that have no price yet.
  useEffect(() => {
    if (!blueprint.lineKinds || hourlyRate === null) return;
    setForm((p) => ({
      ...p,
      lineItems: p.lineItems.map((l) =>
        (l.lineKind ?? "time") === "time" && l.unitPriceNgn === 0 && !l.sourceTicketId ? { ...l, unitPriceNgn: hourlyRate } : l,
      ),
    }));
  }, [blueprint.lineKinds, hourlyRate]);

  /** Change what a line bills: its account and starting price follow the kind. */
  function setLineKind(index: number, kind: LineKind) {
    setForm((prev) => ({
      ...prev,
      lineItems: prev.lineItems.map((l, i) => {
        if (i !== index) return l;
        const { itemId: _itemId, ...rest } = l;
        if (kind === "item") return { ...l, lineKind: kind };
        return {
          ...rest,
          lineKind: kind,
          accountCode: kind === "expense" ? expenseAccount : timeAccount,
          unitPriceNgn: kind === "time" && l.unitPriceNgn === 0 && hourlyRate !== null ? hourlyRate : l.unitPriceNgn,
        };
      }),
    }));
  }

  /** Lines for billed staff tickets: dropping the untouched blank line the invoice starts with. */
  function addTicketLines(lines: readonly TransactionLineItem[]) {
    setForm((prev) => ({
      ...prev,
      lineItems: [
        // "Untouched" = no description, no stock item, and no price beyond the automatic rate.
        ...prev.lineItems.filter(
          (l) =>
            l.sourceTicketId ||
            l.itemId ||
            l.description.trim() ||
            (l.unitPriceNgn > 0 && l.unitPriceNgn !== hourlyRate),
        ),
        ...lines,
      ],
    }));
  }

  // The customer's account when they are picked: what they owe, how much is overdue, and the
  // credit left under their limit, so credit problems show before posting, not after.
  const customerSummary = useMemo(() => {
    if (!CREDIT_CONTROLLED_TYPES.has(typeId) || pickedParty?.module !== "customers") return null;
    const others = loadTransactions().filter((t) => t.id !== form.id);
    const balance = livePartyBalance(pickedParty, others) ?? 0;
    const open = openDocumentsForParty(pickedParty.name, "receivable").filter((d) => d.txId !== form.id);
    return customerAccountSummary(balance, open, pickedParty.details?.creditLimit, isoDate());
  }, [typeId, pickedParty, form.id]);

  const belowFloor = useMemo(
    () => linesBelowMarginFloor(form.lineItems, liveAdminRecords, pricing?.floorPct ?? null),
    [form.lineItems, liveAdminRecords, pricing],
  );

  // The due date follows the document's payment terms and date: changing either moves it.
  // (It can still be typed by hand afterwards.)
  const termsKey = `${form.details.paymentTerms ?? ""}|${form.date}`;
  const lastTermsKey = useRef(termsKey);
  useEffect(() => {
    if (lastTermsKey.current === termsKey) return;
    lastTermsKey.current = termsKey;
    if (!CUSTOMER_DEFAULT_TYPES.has(typeId) && !VENDOR_DEFAULT_TYPES.has(typeId)) return;
    if (blueprint.dueDateFromField) return;
    const days = paymentTermsDays(form.details.paymentTerms);
    if (days === null || !form.date) return;
    setForm((p) => ({ ...p, dueDate: addDays(p.date, days) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [termsKey, typeId]);

  useEffect(() => {
    const records = loadTransactions();
    if (mode === "edit" && recordId) {
      const found = records.find((tx) => tx.id === recordId);
      if (found) {
        setForm(createInitialFormState(typeId, "edit", found));
      }
    }
  }, [typeId, mode, recordId]);

  // Same rules the ledger posts with (src/lib/posting-rules.ts), so what the editor
  // shows is what reaches the books and the reports.
  const computedTotals = useMemo(
    () =>
      computeRecordTotals({
        typeId,
        reference: form.reference,
        date: form.date,
        vatEnabled: blueprint.supportsVat && form.vatEnabled,
        whtRatePct: blueprint.supportsWht ? form.whtRatePct : 0,
        lineItems: form.lineItems,
        details: form.details,
      }),
    [
      blueprint.supportsVat,
      blueprint.supportsWht,
      form.date,
      form.details,
      form.lineItems,
      form.reference,
      form.vatEnabled,
      form.whtRatePct,
      typeId,
    ],
  );

  // Unpaid invoices (receipts) or bills (payments) for the chosen party. Read from this
  // browser's saved records, so only after mount.
  const [openDocuments, setOpenDocuments] = useState<readonly OpenDocument[]>([]);
  useEffect(() => {
    if (typeId !== "receive-money" && typeId !== "payments") return;
    setOpenDocuments(
      openDocumentsForParty(form.counterparty, typeId === "receive-money" ? "receivable" : "payable", form.id),
    );
  }, [typeId, form.counterparty, form.id]);

  // "Record payment" from the Transactions list opens this screen with ?party=&link=.
  const [pendingLink, setPendingLink] = useState<string | null>(null);
  useEffect(() => {
    if (mode !== "create" || (typeId !== "receive-money" && typeId !== "payments")) return;
    const params = new URLSearchParams(window.location.search);
    const party = params.get("party")?.trim();
    if (party) setForm((prev) => (prev.counterparty ? prev : { ...prev, counterparty: party }));
    setPendingLink(params.get("link"));
  }, [mode, typeId]);
  // "Convert to Invoice" on a quote opens a new invoice with ?fromQuote=<id>: the customer, lines,
  // VAT choice and job come across, and the due date follows the customer's payment terms.
  const [sourceQuoteRef, setSourceQuoteRef] = useState<string | null>(null);
  useEffect(() => {
    if (mode !== "create" || typeId !== "sales-invoicing") return;
    const quoteId = new URLSearchParams(window.location.search).get("fromQuote");
    const quote = quoteId ? findTransactionById(quoteId) : undefined;
    if (!quote || quote.typeId !== "quotes-sales-orders") return;
    const party = findCounterpartyRecord(liveAdminRecords, "customers", quote.counterparty);
    if (party) appliedPartyId.current = party.id; // keep the quote's VAT choice and accounts
    setSourceQuoteRef(quote.reference);
    setForm((p) => ({
      ...p,
      counterparty: quote.counterparty,
      dueDate: (party && customerInvoiceDefaults(party, p.date).dueDate) || p.dueDate,
      vatEnabled: quote.vatAmountNgn > 0,
      memo: `Invoiced from ${quote.reference}`,
      lineItems: quote.lineItems.map((l, i) =>
        normalizeLineAccount({ ...l, id: `line-${i + 1}-${Date.now().toString(36)}` }, typeId, liveChart),
      ),
      details: {
        ...p.details,
        sourceQuoteId: quote.id,
        ...(quote.details?.jobId ? { jobId: quote.details.jobId } : {}),
        ...(quote.details?.jobPhaseId ? { jobPhaseId: quote.details.jobPhaseId } : {}),
      },
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, typeId]);

  useEffect(() => {
    if (!pendingLink) return;
    const doc = openDocuments.find((d) => d.txId === pendingLink);
    if (!doc) return;
    setPendingLink(null);
    if (!form.lineItems.some((l) => l.linkedTxId === doc.txId)) linkDocument(doc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDocuments, pendingLink]);

  /** Tick off an unpaid invoice / bill: adds a settlement line for what is still owed. */
  function linkDocument(doc: OpenDocument) {
    setForm((prev) => ({
      ...prev,
      lineItems: [
        // Drop an untouched blank settlement row so the list stays clean.
        ...prev.lineItems.filter(
          (l) => l.entryKind !== "invoice-link" || l.linkedTxId || l.description.trim() || l.unitPriceNgn > 0,
        ),
        // WHT on paying it is worked out on the invoice's amount before VAT (receipt-rules.ts).
        invoicePaymentLine(doc, doc.outstandingNgn),
      ],
    }));
  }

  // ---- Customer receipts (receipt-rules.ts) --------------------------------------------
  // Only receipts use the company name (in the WhatsApp text); other types make no extra request.
  const company = useCompanyProfile(Boolean(blueprint.receiptSharing));
  const depositOptions = useMemo(
    () => (blueprint.depositAccountPicker ? depositAccountOptions(liveChart) : []),
    [blueprint.depositAccountPicker, liveChart],
  );
  // A new receipt starts on the account that suits how it was paid.
  useEffect(() => {
    if (!blueprint.depositAccountPicker || mode !== "create" || depositOptions.length === 0) return;
    setForm((p) => {
      if (p.details.depositAccountCode && depositOptions.some((o) => o.code === p.details.depositAccountCode)) return p;
      const code = suggestDepositAccount(p.paymentMethod, depositOptions);
      return code ? { ...p, details: { ...p.details, depositAccountCode: code } } : p;
    });
  }, [blueprint.depositAccountPicker, mode, depositOptions]);
  function changePaymentMethod(method: string) {
    setForm((p) => {
      const code = suggestDepositAccount(method, depositOptions, p.details.depositAccountCode);
      return { ...p, paymentMethod: method, details: { ...p.details, ...(code ? { depositAccountCode: code } : {}) } };
    });
  }
  const amountReceived =
    blueprint.paymentAllocation && form.details.amountReceived ? Number(form.details.amountReceived) || null : null;
  const bankChargesNgn = blueprint.bankCharges ? Number(form.details.bankChargesNgn || 0) || 0 : 0;
  const money = useMemo(
    () => receiptMoney(computedTotals, form.lineItems, bankChargesNgn),
    [computedTotals, form.lineItems, bankChargesNgn],
  );
  const amountLeft = amountReceived === null ? null : leftToApply(amountReceived, money.customerPaid);
  const overpayments = useMemo(
    () => (blueprint.paymentAllocation ? overpaidInvoices(form.lineItems, openDocuments) : []),
    [blueprint.paymentAllocation, form.lineItems, openDocuments],
  );
  /** What the customer pays for these lines, by the ledger's own rules. */
  function customerPaidFor(lines: readonly TransactionLineItem[]): number {
    const t = computeRecordTotals({
      typeId,
      reference: form.reference,
      date: form.date,
      vatEnabled: blueprint.supportsVat && form.vatEnabled,
      whtRatePct: blueprint.supportsWht ? form.whtRatePct : 0,
      lineItems: lines,
    });
    return Math.round((t.grandTotal - t.whtAmount) * 100) / 100;
  }
  function autoApplyAmountReceived() {
    if (amountReceived === null) return;
    setForm((p) => ({
      ...p,
      lineItems: allocateReceipt({
        amountReceived,
        whtRatePct: blueprint.supportsWht ? p.whtRatePct : 0,
        openDocuments,
        lines: p.lineItems,
        customerPaidFor,
      }),
    }));
  }
  function addCustomerCredit(amount = 0) {
    setForm((p) => {
      const existing = p.lineItems.findIndex(
        (l) => l.entryKind !== "manual-item" && !l.linkedTxId && l.selected !== false,
      );
      if (existing >= 0 && amount > 0) {
        return {
          ...p,
          lineItems: p.lineItems.map((l, i) =>
            i === existing ? { ...l, quantity: 1, unitPriceNgn: Math.round((l.unitPriceNgn + amount) * 100) / 100 } : l,
          ),
        };
      }
      return { ...p, lineItems: [...p.lineItems, onAccountLine(amount)] };
    });
  }
  const customerBalanceBefore = useMemo(() => {
    if (!blueprint.partyBalanceSummary || pickedParty?.module !== "customers") return null;
    return livePartyBalance(pickedParty, loadTransactions().filter((t) => t.id !== form.id)) ?? 0;
    // statusBanner: re-read after a save
  }, [blueprint.partyBalanceSummary, pickedParty, form.id, statusBanner]);
  const whtToCollect = useMemo(
    () =>
      blueprint.whtCertificates
        ? whtCertificatesToCollect(loadTransactions(), pickedParty?.module === "customers" ? pickedParty.name : undefined)
        : [],
    [blueprint.whtCertificates, pickedParty, statusBanner],
  );
  const stockOnHand = useMemo(() => {
    if (!blueprint.liveStockPicker) return undefined;
    const items = liveAdminRecords.filter((r) => r.module === "inventory");
    return computeStockOnHand(items, loadTransactions().filter((t) => t.id !== form.id && t.status !== "Draft"));
  }, [blueprint.liveStockPicker, liveAdminRecords, form.id, statusBanner]);
  const [confirming, setConfirming] = useState<"void" | "remove" | null>(null);
  const receiptButtons = blueprint.draftPostVoidButtons ? receiptActions(mode, form.status) : null;

  /**
   * VAT on or off. On receipts and payments the cash-sale lines have no VAT tick box of their
   * own, so they follow the switch (lines added before it was turned on included).
   */
  function setVatEnabled(checked: boolean) {
    setForm((p) => ({
      ...p,
      vatEnabled: checked,
      lineItems:
        blueprint.editorLayout === "settlement"
          ? p.lineItems.map((l) => (l.entryKind === "manual-item" ? { ...l, vatApplicable: checked } : l))
          : p.lineItems,
    }));
  }

  function updateLine(index: number, patch: Partial<TransactionLineItem>) {
    if (patch.itemId && pricing) {
      const price = customerPriceFor(patch.itemId, pricing);
      if (price !== null) patch = { ...patch, unitPriceNgn: price };
    }
    setForm((prev) => ({
      ...prev,
      lineItems: prev.lineItems.map((line, i) => (i === index ? { ...line, ...patch } : line)),
    }));
  }

  function addLine(entryKind?: TransactionLineItem["entryKind"]) {
    setForm((prev) => {
      const line: TransactionLineItem = {
        id: `line-${prev.lineItems.length + 1}-${Date.now().toString(36)}`,
        description: "",
        accountCode: blueprint.defaultAccountOptions[0] ?? "4010 Sales Revenue",
        quantity: 1,
        unitPriceNgn: 0,
        vatApplicable: prev.vatEnabled,
        debitNgn: 0,
        creditNgn: 0,
        selected: true,
        ...(entryKind ? { entryKind } : {}),
        ...(blueprint.lineKinds ? { lineKind: "time" as const, unitPriceNgn: hourlyRate ?? 0 } : {}),
      };
      // A new line starts on an account that exists in this company's chart, like the first one.
      // Lines added after picking a customer go to the customer's income account, like line 1.
      const placed = customerIncomeAccount
        ? { ...line, accountCode: customerIncomeAccount }
        : blueprint.editorLayout !== "journal-grid" && liveChart.length > 0
          ? normalizeLineAccount(line, typeId, liveChart)
          : line;
      return { ...prev, lineItems: [...prev.lineItems, placed] };
    });
  }

  function removeLine(index: number) {
    setForm((prev) => ({
      ...prev,
      lineItems: prev.lineItems.filter((_, i) => i !== index),
    }));
  }

  function updateDetail(key: string, value: string) {
    setForm((prev) => ({
      ...prev,
      details: { ...prev.details, [key]: value },
    }));
  }

  function renderExtraField(field: TransactionExtraField) {
    const fieldId = `tx-extra-${field.key}`;
    const value = form.details[field.key] ?? "";

    return (
      <div key={field.key}>
        <label htmlFor={fieldId} className="block text-xs font-semibold text-ink">
          {field.label}
        </label>
        {field.type === "select" ? (
          <select
            id={fieldId}
            value={value}
            onChange={(e) => updateDetail(field.key, e.target.value)}
            className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink"
          >
            {(field.options ?? []).map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        ) : field.type === "textarea" ? (
          <textarea
            id={fieldId}
            rows={3}
            value={value}
            onChange={(e) => updateDetail(field.key, e.target.value)}
            placeholder={field.placeholder}
            className="mt-1.5 w-full rounded-xl border border-borderInteractive bg-surface p-3 text-sm text-ink"
          />
        ) : field.type === "date" ? (
          <DateField
            id={fieldId}
            value={value}
            onChange={(iso) => updateDetail(field.key, iso)}
            wrapperClassName="mt-1.5"
            className="min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink"
          />
        ) : (
          <input
            id={fieldId}
            type={field.type}
            value={value}
            onChange={(e) => updateDetail(field.key, e.target.value)}
            placeholder={field.placeholder}
            className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink"
          />
        )}
      </div>
    );
  }

  // A quote's revenue by income account, before VAT, for the "when invoiced" preview.
  const incomeAccountTotals = useMemo(() => {
    const byAccount = new Map<string, number>();
    for (const l of form.lineItems) {
      if (l.selected === false) continue;
      const kobo = Math.round(l.quantity * l.unitPriceNgn * 100);
      if (kobo === 0) continue;
      const account = l.accountCode.trim() || "Sales revenue (default account)";
      byAccount.set(account, (byAccount.get(account) ?? 0) + kobo);
    }
    return [...byAccount].map(([account, kobo]) => ({ account, amount: kobo / 100 }));
  }, [form.lineItems]);

  // Credit control on credit sales: what the customer owes before this document, plus this one.
  const creditCheck = useMemo(() => {
    if (!CREDIT_CONTROLLED_TYPES.has(typeId) || pickedParty?.module !== "customers") {
      return { kind: "ok" } as const;
    }
    const others = loadTransactions().filter((t) => t.id !== form.id);
    const before = livePartyBalance(pickedParty, others) ?? 0;
    return checkCustomerCredit(pickedParty, before, computedTotals.grandTotal - computedTotals.whtAmount);
  }, [typeId, pickedParty, form.id, computedTotals.grandTotal, computedTotals.whtAmount]);

  // General Journal lines on control accounts: rechecked on every save, old journals included.
  const journalControlLines = useMemo(() => {
    if (typeId !== "general-journal") return [];
    const out: { readonly line: number; readonly account: string }[] = [];
    form.lineItems.forEach((l, i) => {
      const code = parseAccountCode(l.accountCode);
      const account = code ? liveChart.find((a) => a.code === code) : undefined;
      const amount = toAmountSafe(l.debitNgn) + toAmountSafe(l.creditNgn);
      if (account?.controlOnly && amount !== 0) out.push({ line: i + 1, account: `${account.code} ${account.name}` });
    });
    return out;
  }, [typeId, form.lineItems, liveChart]);

  // Budgets: what this document would post, against each active spending budget's month.
  // The rest of the books are read once per record (not on every keystroke).
  const budgetsActive = liveAdminRecords.some((r) => r.module === "budgets" && r.isActive);
  const otherMovements = useMemo(
    () => (budgetsActive ? postedLedgerMovements(form.id) : []),
    [budgetsActive, form.id, liveAdminRecords],
  );
  const budgetIssues = useMemo(() => {
    const budgets = liveAdminRecords.filter((r) => r.module === "budgets" && r.isActive);
    if (budgets.length === 0) return [];
    const draft = draftLedgerMovements({
      id: form.id,
      typeId,
      reference: form.reference.trim() || meta.refPrefix,
      counterparty: form.counterparty,
      date: form.date,
      status: form.status,
      vatEnabled: form.vatEnabled,
      vatAmountNgn: computedTotals.vatAmount,
      amountNgn: computedTotals.grandTotal,
      whtRatePct: form.whtRatePct,
      lineItems: form.lineItems,
      details: form.details,
    });
    if (draft.length === 0) return [];
    return checkPostingAgainstBudgets(draft, otherMovements, budgets, {
      startIdx: fiscalStartIndex(peekCompanyFiscalStartMonth()),
      allowBlock: mode === "create",
    });
  }, [liveAdminRecords, otherMovements, form, typeId, meta.refPrefix, computedTotals.vatAmount, computedTotals.grandTotal, mode]);
  const budgetBlock = budgetIssues.find((i) => i.block);

  // Sales and purchase documents carry a due date that follows their payment terms.
  const hasDueDate = !blueprint.dueDateFromField && (CUSTOMER_DEFAULT_TYPES.has(typeId) || VENDOR_DEFAULT_TYPES.has(typeId));

  // Stock sold on this document beyond what is on hand (opening quantity plus posted movements).
  const stockShortfalls = useMemo(() => {
    if ((!CUSTOMER_DEFAULT_TYPES.has(typeId) && !blueprint.liveStockPicker) || NON_POSTING_TYPES.has(typeId)) return [];
    const stockItems = liveAdminRecords.filter((r) => r.module === "inventory");
    const wanted = new Map<string, number>();
    for (const l of form.lineItems) {
      if (l.selected === false || !l.itemId || !(l.quantity > 0)) continue;
      wanted.set(l.itemId, (wanted.get(l.itemId) ?? 0) + l.quantity);
    }
    if (wanted.size === 0) return [];
    const onHand = computeStockOnHand(stockItems, loadTransactions().filter((t) => t.id !== form.id));
    const out: { readonly name: string; readonly wanted: number; readonly onHand: number }[] = [];
    for (const [itemId, qty] of wanted) {
      const item = stockItems.find((i) => i.id === itemId);
      if (!item || !isTrackedStockItem(item)) continue;
      const have = onHand.get(itemId) ?? 0;
      if (qty > have) out.push({ name: `${item.code} ${item.name}`, wanted: qty, onHand: have });
    }
    return out;
  }, [typeId, blueprint.liveStockPicker, liveAdminRecords, form.lineItems, form.id]);

  // What this document will post, by the ledger's own rules (shown on the Tax & Accounting tab).
  const journalPreview = useMemo(() => {
    const previewShown = blueprint.singlePageFull ? accountingOpen : activeFullTab === "accounting";
    if (!previewShown || !isFullMode || NON_POSTING_TYPES.has(typeId)) return null;
    return draftJournalPreview({
      id: form.id,
      typeId,
      reference: form.reference.trim() || meta.refPrefix,
      counterparty: form.counterparty,
      date: form.date,
      status: form.status,
      vatEnabled: blueprint.supportsVat && form.vatEnabled,
      vatAmountNgn: computedTotals.vatAmount,
      amountNgn: computedTotals.grandTotal,
      whtRatePct: blueprint.supportsWht ? form.whtRatePct : 0,
      lineItems: form.lineItems,
      details: form.details,
    });
  }, [activeFullTab, accountingOpen, isFullMode, form, typeId, meta.refPrefix, blueprint.supportsVat, blueprint.supportsWht, computedTotals.vatAmount, computedTotals.grandTotal]);

  /** What stops this document being saved: missing party or lines, a zero quantity, a bad expiry. */
  function documentSaveIssue(status: TransactionStatus = form.status): string | null {
    if (!form.date) return `Enter the ${(blueprint.dateLabel ?? "posting date").toLowerCase()}.`;
    if (blueprint.paymentAllocation) {
      const issue = receiptSaveIssue({
        status,
        date: form.date,
        counterparty: form.counterparty,
        isRegisteredCustomer: pickedParty?.module === "customers",
        lines: form.lineItems,
        customerPaid: money.customerPaid,
        amountReceived,
        bankCharges: bankChargesNgn,
        openDocuments,
        depositAccountRequired: blueprint.depositAccountPicker === true && depositOptions.length > 0,
        depositAccountCode: form.details.depositAccountCode ?? "",
      });
      if (issue) return issue;
    }
    if (blueprint.editorLayout === "line-items") {
      const zeroQty = form.lineItems.findIndex((l) => l.unitPriceNgn > 0 && !(l.quantity > 0));
      if (zeroQty >= 0) return `Line ${zeroQty + 1} has a price but no quantity. Enter a quantity above zero.`;
    }
    if (blueprint.requireCounterpartyAndLines) {
      if (!form.counterparty.trim()) return `Pick the ${blueprint.counterpartyLabel.toLowerCase()} this is for.`;
      if (computedTotals.subtotal <= 0) return "Add at least one line with a quantity and a price.";
    }
    // A VAT invoice must describe what was supplied on every charged line.
    if (blueprint.requireRegisteredCounterparty) {
      const noDescription = form.lineItems.findIndex(
        (l) => l.selected !== false && l.unitPriceNgn > 0 && !l.description.trim(),
      );
      if (noDescription >= 0) return `Line ${noDescription + 1} needs a description of what is being sold.`;
    }
    // A receivable is owed by a customer account, so a new invoice needs a customer from Admin.
    if (blueprint.requireRegisteredCounterparty && mode === "create" && form.counterparty.trim() && !pickedParty) {
      return `"${form.counterparty.trim()}" isn't a ${blueprint.counterpartyLabel.toLowerCase()} in Admin. Pick one from the list, or add them in Admin first.`;
    }
    const periodFrom = form.details.periodFrom?.trim();
    const periodTo = form.details.periodTo?.trim();
    if (periodFrom && periodTo && periodTo < periodFrom) {
      return "The work period ends before it starts. Check the From and To dates.";
    }
    if (hasDueDate && form.dueDate && form.dueDate < form.date) {
      return `The due date can't be before the ${(blueprint.dateLabel ?? "posting date").toLowerCase()}.`;
    }
    const expiryKey = blueprint.dueDateFromField;
    if (expiryKey) {
      const expiry = form.details[expiryKey];
      const label = blueprint.extraFields.find((f) => f.key === expiryKey)?.label ?? "The expiry date";
      if (!expiry) return `${label} is required.`;
      if (expiry < form.date) return `${label} can't be before the ${(blueprint.dateLabel ?? "posting date").toLowerCase()}.`;
    }
    return null;
  }

  const customerEmail = pickedParty?.module === "customers" ? pickedParty.details?.email?.trim() ?? "" : "";

  /** Email a saved, posted invoice to the customer's billing email. */
  async function emailSavedInvoice() {
    setErrorBanner(null);
    setSaving(true);
    const sent = await emailInvoiceToCustomer(form.id);
    setSaving(false);
    if (sent.ok) setStatusBanner(`Emailed ${form.reference} to ${sent.sentTo}.`);
    else setErrorBanner(`The email wasn't sent: ${sent.message}`);
  }

  /** The record as it would be saved now (also what the print preview shows). */
  function buildRecord(status: TransactionStatus): TransactionRecord {
    // A receipt for cash sales only can be for a walk-in customer.
    const cleanCounterparty =
      form.counterparty.trim() || (blueprint.paymentAllocation ? "Walk-in customer" : `${meta.singularLabel} Entry`);

    return {
      id: form.id,
      typeId,
      reference: form.reference.trim() || `${meta.refPrefix}NEW`,
      counterparty: cleanCounterparty,
      // Link to the Admin record by ID so a later rename keeps this transaction attached.
      counterpartyId: findCounterpartyRecord(
        liveAdminRecords,
        targetCounterpartyModule,
        cleanCounterparty,
      )?.id,
      date: form.date,
      dueDate: blueprint.hideDueDate
        ? form.date
        : (blueprint.dueDateFromField && form.details[blueprint.dueDateFromField]) || form.dueDate,
      status,
      amountNgn: computedTotals.grandTotal,
      vatAmountNgn: computedTotals.vatAmount,
      whtRatePct: form.whtRatePct,
      whtAmountNgn: computedTotals.whtAmount,
      paymentMethod: form.paymentMethod,
      bankOrGlAccount: `${blueprint.defaultDebitAccount} · ${blueprint.defaultCreditAccount}`,
      memo: form.memo.trim() || `${meta.singularLabel} recorded in NairaBooks`,
      lineItems: blueprint.paymentAllocation ? withoutBlankLines(form.lineItems) : form.lineItems,
      details: blueprint.paymentAllocation ? receiptDetails(form.details) : form.details,
    };
  }

  /** Receipt details as saved: empty boxes left out, amounts as plain numbers. */
  function receiptDetails(details: Readonly<Record<string, string>>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(details)) if (v !== "" && v !== "0") out[k] = v;
    return out;
  }

  /** Void a posted receipt: it stays in the list marked Voided and its entry is reversed. */
  async function voidReceipt() {
    setErrorBanner(null);
    const record = buildRecord("Voided");
    const voided: TransactionRecord = { ...record, details: { ...record.details, voidedOn: isoDate() } };
    setSaving(true);
    const result = await postToLedger(voided);
    setSaving(false);
    setConfirming(null);
    if (!result) return;
    setForm((p) => ({ ...p, status: "Voided", details: voided.details ?? p.details }));
    setStatusBanner(
      `Voided ${result.reference}. Its ledger entry was reversed; the receipt stays in the list marked Voided, so the number isn't reused.`,
    );
  }

  async function emailSavedReceipt() {
    setErrorBanner(null);
    setSaving(true);
    const sent = await emailReceiptToCustomer(form.id);
    setSaving(false);
    if (sent.ok) setStatusBanner(`Emailed receipt ${form.reference} to ${sent.sentTo}.`);
    else setErrorBanner(`The receipt wasn't emailed: ${sent.message}`);
  }

  const receiptWhatsAppUrl =
    blueprint.receiptSharing && mode === "edit" && pickedParty?.module === "customers"
      ? whatsAppReceiptUrl(
          pickedParty.details?.phone1,
          receiptShareText({
            companyName: company.legalName,
            reference: form.reference,
            date: form.date,
            customer: pickedParty.name,
            customerPaid: money.customerPaid,
            invoices: form.lineItems.filter((l) => l.linkedTxId && l.selected !== false).map((l) => l.description),
            whtNgn: computedTotals.whtAmount,
            creditNgn: money.creditNgn,
          }),
        )
      : null;

  /**
   * Save the document. `options.status` saves it with that status instead of the one picked
   * (Save as Draft, Post Invoice); `options.email` emails a posted invoice to the customer after.
   */
  async function handleSave(
    saveAndNew = false,
    options: { readonly status?: TransactionStatus; readonly email?: boolean } = {},
  ) {
    setErrorBanner(null);

    if (mode === "create" && pickedParty && !canTransactWith(pickedParty, typeId)) {
      setErrorBanner(
        !pickedParty.isActive
          ? `${pickedParty.name} is marked Inactive. Make them Active in Admin before raising new transactions.`
          : `${pickedParty.name} is still a prospect. Raise a quote, or turn off Prospect in Admin before invoicing.`,
      );
      return;
    }
    if (mode === "create" && creditCheck.kind === "hold") {
      setErrorBanner(creditCheck.message);
      return;
    }

    const documentIssue = documentSaveIssue(options.status ?? form.status);
    if (documentIssue) {
      setErrorBanner(documentIssue);
      return;
    }

    const jobIssue = transactionJobIssue(
      { typeId, counterpartyId: pickedParty?.id, details: form.details },
      liveAdminRecords,
    );
    if (jobIssue) {
      setErrorBanner(jobIssue);
      return;
    }

    if (blueprint.editorLayout === "journal-grid" && !computedTotals.isBalanced) {
      setErrorBanner("General Journal Debits must equal Credits before posting.");
      return;
    }
    if (journalControlLines.length > 0) {
      setErrorBanner(journalControlMessage(journalControlLines));
      return;
    }
    if (budgetBlock) {
      setErrorBanner(budgetBlock.message);
      return;
    }

    const savedRecord = buildRecord(options.status ?? form.status);

    // Saved once the server has accepted it (postToLedger), so a rejected document leaves no
    // half-saved record or used-up number behind.
    setSaving(true);
    const finalRecord = await postToLedger(savedRecord);
    setSaving(false);
    if (!finalRecord) return; // stay on the form so the error can be read and fixed
    // The server may have issued a different number than the preview: show and keep that one.
    const numberChanged = finalRecord.reference !== form.reference;
    if (numberChanged) {
      setForm((p) => ({ ...p, reference: finalRecord.reference, autoReference: false }));
    }
    const numberNote =
      numberChanged && blueprint.quietReferenceHint && form.autoReference
        ? ` (${form.reference} had just been used, so it got the next free number.)`
        : "";
    if (mode === "create") closeSourceQuote(finalRecord);
    if (options.status) setForm((p) => ({ ...p, status: options.status! }));
    // Staff tickets on this invoice are now billed (and any taken off it are free again).
    if (blueprint.lineKinds) {
      for (const ticket of ticketBillingUpdates(loadTransactions(), finalRecord)) upsertTransaction(ticket);
    }
    let emailNote = "";
    if (options.email) {
      const emailed = await emailInvoiceToCustomer(finalRecord.id);
      if (!emailed.ok) {
        setErrorBanner(`${finalRecord.reference} was saved, but the email wasn't sent: ${emailed.message}`);
      } else {
        emailNote = ` Emailed to ${emailed.sentTo}.`;
      }
    }

    if (saveAndNew && mode === "create") {
      setStatusBanner(
        `Saved ${finalRecord.reference} (${formatNaira(finalRecord.amountNgn)}) — ready for your next ${meta.singularLabel}.${numberNote}${emailNote}`,
      );
      const fresh = createInitialFormState(typeId, "create");
      setForm({
        ...fresh,
        lineItems: fresh.lineItems.map((l) => normalizeLineAccount(l, typeId, liveChart)),
      });
      return;
    }

    setStatusBanner(
      (finalRecord.status === "Draft"
        ? `Saved ${finalRecord.reference} as a draft: it isn't posted or owed yet.`
        : mode === "create"
          ? `Created ${finalRecord.reference} for ${finalRecord.counterparty} (${formatNaira(finalRecord.amountNgn)}).`
          : `Updated ${finalRecord.reference} for ${finalRecord.counterparty}.`) + numberNote + emailNote,
    );

    // Stay on the page when the email failed, so the message can be read.
    if (options.email && !emailNote) return;
    if (onNavigateBack && !saveAndNew) {
      window.setTimeout(() => {
        onNavigateBack(backHref);
      }, 450);
    }
  }

  /** An invoice made from a quote closes the quote, so it no longer reserves stock. */
  function closeSourceQuote(invoice: TransactionRecord) {
    const quoteId = invoice.details?.sourceQuoteId;
    const quote = quoteId ? findTransactionById(quoteId) : undefined;
    if (!quote || quote.typeId !== "quotes-sales-orders") return;
    const closed: TransactionRecord = {
      ...quote,
      status: "Posted",
      details: { ...quote.details, convertedToInvoice: invoice.reference },
    };
    upsertTransaction(closed);
    void fetch("/api/transactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...closed, vatEnabled: closed.vatAmountNgn > 0 }),
    }).catch(() => undefined);
  }

  /**
   * Post (or re-post) the record to the server ledger and report what happened. Returns the
   * record as saved (with the number the server issued), or null when it didn't post.
   */
  async function postToLedger(record: TransactionRecord): Promise<TransactionRecord | null> {
    if (typeof window === "undefined") return record;
    try {
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...record,
          vatEnabled: form.vatEnabled,
          ...(mode === "create" && form.autoReference ? { autoReference: true } : {}),
        }),
      });
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const issued = data && typeof data.reference === "string" && data.reference.trim() ? data.reference : record.reference;
      if (res.ok && data && data.posted === true) {
        const saved: TransactionRecord = {
          ...record,
          reference: issued,
          voucherId: String(data.voucherId ?? ""),
          voucherNumber: String(data.voucherNumber ?? ""),
          isPostedToLedger: true,
        };
        upsertTransaction(saved);
        return saved;
      }
      if (res.ok && data && data.posted === false) {
        const { voucherId: _voucherId, voucherNumber: _voucherNumber, ...rest } = record;
        const saved: TransactionRecord = { ...rest, reference: issued, isPostedToLedger: false };
        upsertTransaction(saved);
        return saved;
      }
      const message =
        data && typeof data.message === "string" ? data.message : `HTTP ${res.status}`;
      setStatusBanner(null);
      setErrorBanner(
        mode === "edit"
          ? `Your changes to ${record.reference} weren't saved: ${message}`
          : `This ${meta.singularLabel.toLowerCase()} wasn't saved: ${message}`,
      );
      return null;
    } catch {
      // Offline: keep it on this device so it can be posted later.
      upsertTransaction({ ...record, isPostedToLedger: false });
      setErrorBanner(
        `${record.reference} was saved on this device but could not reach the ledger. Open it and save again when you are back online.`,
      );
      return null;
    }
  }

  function handleDeleteOrVoid() {
    if (mode !== "edit") return;
    deleteTransaction(form.id);
    // Tickets billed on a removed invoice can be billed again.
    if (blueprint.lineKinds) {
      for (const ticket of ticketBillingUpdates(loadTransactions(), { ...form, lineItems: form.lineItems }, true)) {
        upsertTransaction(ticket);
      }
    }
    if (typeof window !== "undefined") {
      void fetch(`/api/transactions?id=${encodeURIComponent(form.id)}`, { method: "DELETE" }).catch(
        () => undefined,
      );
    }
    setStatusBanner(`Removed ${form.reference} from ${meta.label}.`);
    if (onNavigateBack) {
      window.setTimeout(() => {
        onNavigateBack(backHref);
      }, 350);
    }
  }

  // Document layout: the payment terms sit in the header beside the number and dates.
  const docLayout = blueprint.documentLayout !== false;
  const headerTermsField = docLayout ? blueprint.extraFields.find((f) => f.key === "paymentTerms") : undefined;
  const inHeader = (f: TransactionExtraField) => f === headerTermsField;
  const simpleExtraFields = blueprint.extraFields.filter((f) => f.includeInSimple && !inHeader(f));

  // A document with its own status list (a quote) keeps an older saved status selectable.
  const baseStatusOptions =
    blueprint.statusOptions ??
    (["Posted", "Open", "Paid", "Cleared", "Pending", "Draft", "Voided"] as const).map((st) => ({ value: st, label: st }));
  const statusOptions = baseStatusOptions.some((o) => o.value === form.status)
    ? baseStatusOptions
    : [...baseStatusOptions, { value: form.status, label: form.status }];
  // Documents that show status and type up front keep them there in both modes.
  const isSimpleStatus = blueprint.statusInSimple === true;
  const statusAndKindFields = (
    <>
      <div>
        <label htmlFor="tx-status" className="block text-xs font-semibold text-ink">
          {blueprint.statusOptions ? "Status" : "Transaction Status"}
        </label>
        <select
          id="tx-status"
          value={form.status}
          onChange={(e) => setForm((p) => ({ ...p, status: e.target.value as TransactionStatus }))}
          className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink"
        >
          {statusOptions.map((st) => (
            <option key={st.value} value={st.value}>
              {st.label}
            </option>
          ))}
        </select>
      </div>
      {!blueprint.hidePaymentMethod && (
      <div>
        <label htmlFor="tx-payment-method" className="block text-xs font-semibold text-ink">
          {blueprint.paymentMethodLabel ?? "Payment / Rail Method"}
        </label>
        <select
          id="tx-payment-method"
          value={form.paymentMethod}
          onChange={(e) => setForm((p) => ({ ...p, paymentMethod: e.target.value }))}
          className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink"
        >
          {blueprint.paymentMethods.map((pm) => (
            <option key={pm} value={pm}>
              {pm}
            </option>
          ))}
        </select>
      </div>
      )}
    </>
  );

  const jobChoices = JOB_TAGGABLE_TYPES.has(typeId)
    ? jobChoicesFor(liveAdminRecords, typeId, pickedParty?.id, form.details.jobId)
    : [];
  const pickedJob = jobChoices.find((j) => j.id === form.details.jobId);
  const jobPhases = pickedJob?.details?.trackPhases === "true" ? readJobPhases(pickedJob.details) : [];
  const jobPicker =
    JOB_TAGGABLE_TYPES.has(typeId) && (jobChoices.length > 0 || form.details.jobId) ? (
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2" data-testid="tx-job-picker">
        <div>
          <label htmlFor="tx-job" className="block text-xs font-semibold text-ink">
            Job / Project
          </label>
          <select
            id="tx-job"
            value={form.details.jobId ?? ""}
            onChange={(e) =>
              setForm((p) => ({ ...p, details: { ...p.details, jobId: e.target.value, jobPhaseId: "" } }))
            }
            className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink"
          >
            <option value="">Not for a job</option>
            {form.details.jobId && !pickedJob && <option value={form.details.jobId}>Job no longer available</option>}
            {jobChoices.map((j) => (
              <option key={j.id} value={j.id}>
                {j.code} — {j.name}
                {j.isActive ? "" : " (inactive)"}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-mutedInk">
            {NON_POSTING_TYPES.has(typeId)
              ? "Tags it to the job. Nothing counts toward the job's profit until it is invoiced or billed."
              : "Its revenue and costs count toward this job's profit."}
          </p>
        </div>
        {jobPhases.length > 0 && (
          <div>
            <label htmlFor="tx-job-phase" className="block text-xs font-semibold text-ink">
              Job Phase
            </label>
            <select
              id="tx-job-phase"
              value={form.details.jobPhaseId ?? ""}
              onChange={(e) => setForm((p) => ({ ...p, details: { ...p.details, jobPhaseId: e.target.value } }))}
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink"
            >
              <option value="">No particular phase</option>
              {jobPhases.map((ph) => (
                <option key={ph.id} value={ph.id}>
                  {ph.name || ph.id}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    ) : null;
  const secondaryButton =
    "inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-full border border-borderInteractive bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-surfaceAlt disabled:cursor-not-allowed disabled:opacity-50";
  const fieldsFor = (tab: TransactionExtraField["tab"]) =>
    blueprint.extraFields.filter((f) => f.tab === tab && !inHeader(f));
  /** Full mode shows one tab at a time, or every section on one page. */
  const showSection = (tab: "details" | "accounting" | "settlement") =>
    blueprint.singlePageFull === true || activeFullTab === tab;
  // On a one-page invoice the Post / Save as Draft buttons decide the status of a new one.
  const showStatusPicker = (!blueprint.singlePageFull || mode === "edit") && !blueprint.draftPostVoidButtons;

  const accountingPreview = (NON_POSTING_TYPES.has(typeId) ? (
                    <div className="rounded-2xl bg-surfaceAlt p-4" data-testid="non-posting-preview">
                      <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                        <Sparkles className="h-4 w-4" aria-hidden="true" />
                        <span>Ledger impact: none</span>
                      </div>
                      <p className="mt-1 text-xs text-mutedInk">
                        This document doesn&apos;t post to the books, change the customer&apos;s balance or move stock.
                      </p>
                      {typeId === "quotes-sales-orders" && (
                        <div className="mt-3 rounded-xl bg-surface p-3 text-xs">
                          <p className="font-semibold text-ink">When it is invoiced, the invoice will post:</p>
                          <dl className="mt-2 space-y-1">
                            <div className="flex justify-between gap-3">
                              <dt>DR Trade receivables</dt>
                              <dd className="tabular-nums font-semibold">{formatNaira(computedTotals.grandTotal)}</dd>
                            </div>
                            {incomeAccountTotals.map((row) => (
                              <div key={row.account} className="flex justify-between gap-3">
                                <dt>CR {row.account}</dt>
                                <dd className="tabular-nums font-semibold">{formatNaira(row.amount)}</dd>
                              </div>
                            ))}
                            {computedTotals.vatAmount > 0 && (
                              <div className="flex justify-between gap-3">
                                <dt>CR Output VAT (7.5%)</dt>
                                <dd className="tabular-nums font-semibold">{formatNaira(computedTotals.vatAmount)}</dd>
                              </div>
                            )}
                          </dl>
                        </div>
                      )}
                    </div>
                  ) : (
                  <div className="rounded-2xl bg-positiveSoft/45 p-4" data-testid="journal-preview">
                    <div className="flex items-center gap-2 text-xs font-semibold text-positive">
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                      <span>Automatic Double-Entry Impact Preview</span>
                    </div>
                    {journalPreview === null ? (
                      <p className="mt-2 text-xs text-mutedInk">
                        {form.status === "Draft" || form.status === "Voided"
                          ? `${form.status} documents don't post to the ledger.`
                          : "Nothing to post yet: add a line with a quantity and a price."}
                      </p>
                    ) : (
                      <table className="mt-3 w-full rounded-xl bg-surface text-xs">
                        <thead>
                          <tr className="text-left text-mutedInk">
                            <th scope="col" className="px-3 py-2 font-semibold">Account</th>
                            <th scope="col" className="px-3 py-2 text-right font-semibold">Debit (DR)</th>
                            <th scope="col" className="px-3 py-2 text-right font-semibold">Credit (CR)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {journalPreview.map((row, i) => (
                            <tr key={`${row.account}-${i}`} className="border-t border-borderSubtle">
                              <td className="px-3 py-1.5">
                                <span className="font-semibold text-ink">{row.account}</span>
                                <span className="block text-mutedInk">{row.memo}</span>
                              </td>
                              <td className="px-3 py-1.5 text-right tabular-nums font-semibold">{row.debit ? formatNaira(row.debit) : ""}</td>
                              <td className="px-3 py-1.5 text-right tabular-nums font-semibold">{row.credit ? formatNaira(row.credit) : ""}</td>
                            </tr>
                          ))}
                          <tr className="border-t border-borderSubtle font-semibold text-ink">
                            <td className="px-3 py-1.5">Total</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">
                              {formatNaira(journalPreview.reduce((sum, r) => sum + r.debit, 0))}
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums">
                              {formatNaira(journalPreview.reduce((sum, r) => sum + r.credit, 0))}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    )}
                  </div>
                  )
  );

  // Time & expense invoices: bill staff tickets logged for this customer or job.
  const ticketPicker = blueprint.lineKinds ? (
    <BillableTicketsPicker
      invoiceId={form.id}
      customerName={pickedParty?.module === "customers" ? pickedParty.name : form.counterparty.trim()}
      jobId={form.details.jobId}
      jobName={selectedJob?.name}
      periodFrom={form.details.periodFrom}
      periodTo={form.details.periodTo}
      alreadyOnInvoice={form.lineItems.flatMap((l) => (l.sourceTicketId ? [l.sourceTicketId] : []))}
      fallbackRate={hourlyRate}
      employees={liveAdminRecords.filter((r) => r.module === "employees")}
      timeAccount={timeAccount}
      expenseAccount={expenseAccount}
      vatApplicable={form.vatEnabled}
      onAdd={addTicketLines}
    />
  ) : null;

  // Full mode's editable due date. Sales and purchase documents show it beside their payment
  // terms on Details; other documents keep it as a target date on Settlement & Notes.
  const dueDateField = (
    <div key="tx-due-date">
      <label htmlFor="tx-due-date" className="block text-xs font-semibold text-ink">
        {hasDueDate ? "Due Date" : "Due / Target Date"}
      </label>
      <DateField
        id="tx-due-date"
        value={form.dueDate}
        onChange={(iso) => setForm((p) => ({ ...p, dueDate: iso }))}
        wrapperClassName="mt-1.5"
        className="min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink"
      />
      {hasDueDate && <p className="mt-1 text-xs text-mutedInk">Set by the payment terms; you can change it.</p>}
    </div>
  );

  // ---- Receipt-only pieces (blueprint flags) ---------------------------------------------
  const receiptTop =
    blueprint.depositAccountPicker || blueprint.paymentAllocation ? (
      <div className="space-y-4" data-testid="receipt-money">
        {blueprint.depositAccountPicker && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <DepositAccountFields
              method={form.paymentMethod}
              accountCode={form.details.depositAccountCode ?? ""}
              options={depositOptions}
              legacyLabel={form.details.depositBank}
              onMethodChange={changePaymentMethod}
              onAccountChange={(code) => updateDetail("depositAccountCode", code)}
            />
          </div>
        )}
        {blueprint.paymentAllocation && (
          <AmountReceivedPanel
            amountReceived={amountReceived}
            left={amountLeft}
            money={money}
            canAutoApply={amountReceived !== null && openDocuments.length > 0}
            showBankCharges={blueprint.bankCharges === true}
            bankCharges={bankChargesNgn}
            onAmountReceivedChange={(v) => updateDetail("amountReceived", v === null ? "" : String(v))}
            onAutoApply={autoApplyAmountReceived}
            onKeepLeftAsCredit={() => amountLeft !== null && amountLeft > 0 && addCustomerCredit(amountLeft)}
            onBankChargesChange={(v) => updateDetail("bankChargesNgn", v > 0 ? String(v) : "")}
          />
        )}
      </div>
    ) : null;
  const receiptCanvasProps = blueprint.paymentAllocation
    ? {
        receiptMode: true,
        overpayments,
        onKeepExtraAsCredit: (o: (typeof overpayments)[number]) =>
          setForm((p) => ({ ...p, lineItems: moveOverpaymentToCredit(p.lineItems, o) })),
        onAddCustomerCredit: () => addCustomerCredit(0),
        stockOnHand,
      }
    : { stockOnHand };
  const whtPanel = blueprint.whtCertificates ? (
    <WhtCertificatePanel
      whtNgn={computedTotals.whtAmount}
      certificateNo={form.details.whtCertificateNo ?? ""}
      certificateDate={form.details.whtCertificateDate ?? ""}
      onChange={updateDetail}
      toCollect={whtToCollect}
      currentId={form.id}
    />
  ) : null;

  // The totals and buttons: at the foot of the form, or in the summary rail (document layout).
  const totalsAndActions = (
    <>
          {/* Live Totals Bar & Action Footer */}
          <div className={docLayout ? "flex flex-col gap-4" : "mt-6 flex flex-col gap-4 border-t border-borderSubtle pt-5"}>
            {/* Invoice-style summary: right-aligned, one figure per row, the total in bold. */}
            <dl
              data-testid="totals-summary"
              className={
                docLayout
                  ? "w-full space-y-2.5 self-end px-1 text-sm sm:max-w-sm min-[1360px]:max-w-none"
                  : "w-full space-y-2 self-end rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3 text-sm sm:max-w-sm"
              }
            >
              <div className="flex items-center justify-between gap-4">
                <dt className="text-mutedInk">Subtotal:</dt>
                <dd className="tabular-nums font-semibold text-ink">{formatNaira(computedTotals.subtotal)}</dd>
              </div>
              {computedTotals.vatAmount > 0 && (
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-mutedInk">VAT (7.5%):</dt>
                  <dd className="tabular-nums font-semibold text-positive">+{formatNaira(computedTotals.vatAmount)}</dd>
                </div>
              )}
              {blueprint.editorLayout === "line-items" && (
                <div className="flex items-center justify-between gap-4 border-t border-borderSubtle pt-2">
                  <dt className="font-semibold text-ink">Total:</dt>
                  <dd className="tabular-nums text-lg font-bold text-ink">{formatNaira(computedTotals.grandTotal)}</dd>
                </div>
              )}
              {/* Simple mode has no Tax tab, so the WHT rate is picked here, beside its amount. */}
              {!isFullMode && blueprint.supportsWht ? (
                <div className="flex items-center justify-between gap-4">
                  <dt>
                    <span className="text-mutedInk" aria-hidden="true">WHT</span>{" "}
                    <select
                      id="tx-wht-rate-simple"
                      aria-label="Withholding Tax (WHT) Rate"
                      value={form.whtRatePct}
                      onChange={(e) => setForm((p) => ({ ...p, whtRatePct: Number(e.target.value) as 0 | 2 | 5 | 10 }))}
                      className="ml-1 min-h-[44px] rounded-[10px] border border-borderInteractive bg-surface px-3 text-xs font-medium text-ink sm:min-h-[36px]"
                    >
                      <option value={0}>0% — none</option>
                      <option value={2}>2% — goods</option>
                      <option value={5}>5% — services</option>
                      <option value={10}>10% — rent, interest</option>
                    </select>
                  </dt>
                  <dd className="tabular-nums font-semibold text-warningSoftInk">
                    {computedTotals.whtAmount > 0 ? `-${formatNaira(computedTotals.whtAmount)}` : formatNaira(0)}
                  </dd>
                </div>
              ) : (
                computedTotals.whtAmount > 0 && (
                  <div className="flex items-center justify-between gap-4">
                    <dt className="text-mutedInk">WHT ({form.whtRatePct}%):</dt>
                    <dd className="tabular-nums font-semibold text-warningSoftInk">-{formatNaira(computedTotals.whtAmount)}</dd>
                  </div>
                )
              )}
              {blueprint.paymentAllocation && (
                <div data-testid="receipt-received" className="flex items-center justify-between gap-4 border-t border-borderSubtle pt-2">
                  <dt className="font-semibold text-ink">Received from customer:</dt>
                  <dd className="tabular-nums text-lg font-bold text-ink">{formatNaira(money.customerPaid)}</dd>
                </div>
              )}
              {computedTotals.whtAmount > 0 && CUSTOMER_DEFAULT_TYPES.has(typeId) && (
                <div data-testid="net-receivable" className="flex items-center justify-between gap-4">
                  <dt className="text-mutedInk">Customer pays (after WHT):</dt>
                  <dd className="tabular-nums font-semibold text-ink">
                    {formatNaira(computedTotals.grandTotal - computedTotals.whtAmount)}
                  </dd>
                </div>
              )}
            </dl>

            <div
              className={
                docLayout
                  ? // In the rail the buttons stack, the main one on top.
                    "flex flex-wrap items-center justify-end gap-2.5 min-[1360px]:flex-col-reverse min-[1360px]:items-stretch min-[1360px]:[&>*]:justify-center"
                  : "flex flex-wrap items-center justify-end gap-2.5"
              }
            >
              {mode === "edit" && !receiptButtons && (
                <button
                  type="button"
                  onClick={handleDeleteOrVoid}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-destructive/30 bg-destructiveSoft px-4 py-2 text-sm font-medium text-destructiveSoftInk transition hover:bg-destructiveSoft"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Remove</span>
                </button>
              )}

              {mode === "edit" &&
                recordId &&
                typeId === "quotes-sales-orders" &&
                !form.details.convertedToInvoice &&
                form.status !== "Voided" && (
                  <Link
                    href={`/transactions/sales-invoicing/new?fromQuote=${encodeURIComponent(recordId)}`}
                    title="Opens a new invoice filled in from this saved quote"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-surfaceAlt"
                  >
                    <ReceiptText className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                    <span>Convert to Invoice</span>
                  </Link>
                )}

              {mode === "edit" && recordId && isPrintableDocumentType(typeId) && (
                <Link
                  href={`/transactions/${typeId}/${encodeURIComponent(recordId)}/print`}
                  title="Opens the saved version on your letterhead, ready to print or save as PDF"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-surfaceAlt"
                >
                  <Printer className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Print / PDF</span>
                </Link>
              )}

              {mode === "edit" && recordId && supportsPosReceipt(typeId) && (
                <Link
                  href={`/transactions/${typeId}/${encodeURIComponent(recordId)}/pos`}
                  title="A narrow slip for 58 mm or 80 mm POS printers, including Bluetooth printers paired with a phone"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-surfaceAlt"
                >
                  <ReceiptText className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>POS receipt</span>
                </Link>
              )}

              {blueprint.invoiceActions && (
                <button
                  type="button"
                  onClick={() => setPreviewOpen(true)}
                  className={secondaryButton}
                >
                  <Eye className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Preview</span>
                </button>
              )}

              {blueprint.invoiceActions && mode === "edit" && form.status !== "Draft" && form.status !== "Voided" && (
                <button
                  type="button"
                  onClick={() => void emailSavedInvoice()}
                  disabled={saving || !customerEmail}
                  title={customerEmail ? `Emails ${form.reference} to ${customerEmail}` : "Add a billing email to this customer in Admin first"}
                  className={secondaryButton}
                >
                  <Mail className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Email to Customer</span>
                </button>
              )}

              {blueprint.invoiceActions && mode === "create" && (
                <button
                  type="button"
                  onClick={() => void handleSave(false, { status: "Draft" })}
                  disabled={saving}
                  className={secondaryButton}
                >
                  <FileText className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Save as Draft</span>
                </button>
              )}

              {blueprint.invoiceActions && mode === "create" && (
                <button
                  type="button"
                  onClick={() => void handleSave(false, { status: "Posted", email: true })}
                  disabled={saving || !customerEmail}
                  title={customerEmail ? `Posts the invoice, then emails it to ${customerEmail}` : "Pick a customer with a billing email (Admin → Customers)"}
                  className={secondaryButton}
                >
                  <Mail className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Post &amp; Email</span>
                </button>
              )}

              {receiptButtons?.canRemove && (
                <button type="button" onClick={() => setConfirming("remove")} disabled={saving} className={secondaryButton}>
                  <Trash2 className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Remove Draft</span>
                </button>
              )}
              {receiptButtons?.canVoid && (
                <button
                  type="button"
                  onClick={() => setConfirming("void")}
                  disabled={saving}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-destructive/30 bg-destructiveSoft px-4 py-2 text-sm font-medium text-destructiveSoftInk transition disabled:opacity-50"
                >
                  <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Void Receipt</span>
                </button>
              )}
              {blueprint.receiptSharing && mode === "edit" && form.status !== "Draft" && form.status !== "Voided" && (
                <button
                  type="button"
                  onClick={() => void emailSavedReceipt()}
                  disabled={saving || !customerEmail}
                  title={customerEmail ? `Emails ${form.reference} to ${customerEmail}` : "Add a billing email to this customer in Admin first"}
                  className={secondaryButton}
                >
                  <Mail className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Email Receipt</span>
                </button>
              )}
              {blueprint.receiptSharing && mode === "edit" && form.status !== "Draft" && form.status !== "Voided" && (
                receiptWhatsAppUrl ? (
                  <a
                    href={receiptWhatsAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Opens WhatsApp with the receipt typed out, ready to send"
                    className={secondaryButton}
                  >
                    <MessageCircle className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                    <span>Send on WhatsApp</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    title="Add the customer's phone number in Admin first"
                    className={secondaryButton}
                  >
                    <MessageCircle className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                    <span>Send on WhatsApp</span>
                  </button>
                )
              )}

              {mode === "create" && (
                <button
                  type="button"
                  onClick={() => void handleSave(true, receiptButtons ? { status: "Posted" } : {})}
                  disabled={saving}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-surfaceAlt"
                >
                  <Plus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>{receiptButtons ? "Post & New" : "Save & New"}</span>
                </button>
              )}

              {receiptButtons?.canSaveDraft && (
                <button
                  type="button"
                  onClick={() => void handleSave(false, { status: "Draft" })}
                  disabled={saving}
                  className={secondaryButton}
                >
                  <FileText className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Save Draft</span>
                </button>
              )}

              {receiptButtons ? (
                (receiptButtons.canPost || receiptButtons.canSaveChanges) && (
                  <button
                    type="button"
                    onClick={() => void handleSave(false, receiptButtons.canPost ? { status: "Posted" } : {})}
                    disabled={saving}
                    className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground shadow-card transition hover:bg-primaryHover active:scale-[0.97]"
                  >
                    <Save className="h-4 w-4" aria-hidden="true" />
                    <span>{receiptButtons.canPost ? blueprint.primaryActionLabel : "Save Changes"}</span>
                  </button>
                )
              ) : (
              <button
                type="button"
                onClick={() =>
                  void handleSave(
                    false,
                    // Invoices: "Post Invoice" posts (a draft being edited is posted too).
                    blueprint.invoiceActions && (mode === "create" || form.status === "Draft") ? { status: "Posted" } : {},
                  )
                }
                disabled={saving}
                className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground shadow-card transition hover:bg-primaryHover active:scale-[0.97]"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>
                  {mode === "create" || (blueprint.invoiceActions && form.status === "Draft")
                    ? blueprint.primaryActionLabel
                    : `Save ${meta.singularLabel}`}
                </span>
              </button>
              )}
            </div>
          </div>
    </>
  );

  return (
    <MotionConfig reducedMotion="user">
      {/* Enter moves to the next box (Shift+Enter back), as on a paper form: enter-navigation.ts. */}
      <div
        className={`nb-editor mx-auto space-y-5 px-4 pb-sticky-clearance pt-4 sm:px-6 ${
          docLayout ? "max-w-5xl min-[1360px]:max-w-[82rem]" : "max-w-5xl"
        }`}
        onKeyDown={(e) => {
          const key = {
            key: e.key,
            shiftKey: e.shiftKey,
            ctrlKey: e.ctrlKey,
            altKey: e.altKey,
            metaKey: e.metaKey,
            defaultPrevented: e.defaultPrevented,
            isComposing: e.nativeEvent.isComposing,
          };
          if (handleEnterKey(key, e.target, e.currentTarget)) e.preventDefault();
        }}
      >
        {/* Back Breadcrumb & Mode Switcher */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Link
            href={backHref}
            className="inline-flex min-h-[44px] w-fit items-center gap-2 rounded-full border border-borderInteractive bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-surfaceAlt"
          >
            <ArrowLeft className="h-4 w-4 text-mutedInk" aria-hidden="true" />
            <span>Back to {meta.label}</span>
          </Link>

          {mode === "create" ? (
            <div
              data-testid="tx-creation-mode-toggle"
              role="group"
              aria-label="Creation complexity mode"
              className="inline-flex items-center rounded-full border border-borderSubtle bg-surface p-1 "
            >
              <button
                type="button"
                aria-pressed={creationMode === "simple"}
                onClick={() => setCreationMode("simple")}
                className={`relative min-h-[44px] rounded-full px-4 py-1.5 text-sm font-medium transition sm:min-h-[38px] ${
 creationMode === "simple" ? "text-ink" : "text-mutedInk hover:text-ink"
 }`}
              >
                {creationMode === "simple" && (
                  <motion.span
                    layoutId="tx-create-mode-pill"
                    transition={{ type: "spring", stiffness: 380, damping: 28 }}
                    className="absolute inset-0 rounded-full bg-surfaceSubtle"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">Simple Creation</span>
              </button>
              <button
                type="button"
                aria-pressed={creationMode === "full"}
                onClick={() => setCreationMode("full")}
                className={`relative min-h-[44px] rounded-full px-4 py-1.5 text-sm font-medium transition sm:min-h-[38px] ${
 creationMode === "full" ? "text-ink" : "text-mutedInk hover:text-ink"
 }`}
              >
                {creationMode === "full" && (
                  <motion.span
                    layoutId="tx-create-mode-pill"
                    transition={{ type: "spring", stiffness: 380, damping: 28 }}
                    className="absolute inset-0 rounded-full bg-surfaceSubtle"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">Full Creation</span>
              </button>
            </div>
          ) : (
            <Badge
              data-testid="tx-edit-full-badge"
              variant="default"
              className="min-h-[36px] px-3.5 text-xs"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Full Transaction Mode (Edit)</span>
            </Badge>
          )}
        </div>

        {/* Editor Hero Card */}
        <motion.section
          initial={prefersReduced ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 300, damping: 26 }}
          className="rounded-2xl border border-borderSubtle bg-surface p-5 shadow-card"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3.5">
              <TransactionIconBadge
                iconKey={meta.iconKey}
                tintBg={meta.tintBg}
                tintText={meta.tintText}
                size="lg"
              />
              <div>
                {/* One title and one plain description: the number is in its own field below. */}
                <h1 className="text-xl font-semibold text-ink sm:text-2xl">
                  {mode === "create" ? `New ${meta.singularLabel}` : `Edit ${meta.singularLabel}`}
                </h1>
                <p className="mt-0.5 text-sm font-medium text-inkBody">{PLAIN_TYPE_NAMES[typeId]}</p>
              </div>
            </div>

            <div className="text-left sm:text-right">
              <p className="text-xs font-semibold text-mutedInk">
                {blueprint.paymentAllocation ? "Amount Received" : "Total Value"}
              </p>
              <p
                aria-live="polite"
                className="nb-money-cell text-2xl font-semibold text-positive"
              >
                {formatNaira(blueprint.paymentAllocation ? money.customerPaid : computedTotals.grandTotal)}
              </p>
            </div>
          </div>
        </motion.section>

        {/* Live Feedback Banners */}
        <div aria-live="polite" className="space-y-2">
          <AnimatePresence>
            {statusBanner && (
              <motion.div
                initial={prefersReduced ? false : { opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReduced ? undefined : { opacity: 0 }}
                className="flex items-center gap-2 rounded-2xl bg-positiveSoft px-4 py-3 text-xs font-semibold text-positiveSoftInk"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{statusBanner}</span>
              </motion.div>
            )}
            {pricing && (
              <div
                key="pricing-note"
                role="note"
                data-testid="pricing-discount-note"
                className="rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3 text-xs font-medium text-ink"
              >
                {pickedParty?.name} is on {pricing.label}: stock items are priced at this tier, before VAT.
                Prices you type yourself aren&apos;t changed.
              </div>
            )}
            {sourceQuoteRef && mode === "create" && (
              <div
                key="from-quote"
                role="note"
                data-testid="from-quote-note"
                className="rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3 text-xs font-medium text-ink"
              >
                Filled in from quote {sourceQuoteRef}. Check the lines and dates, then post: the quote is closed
                as invoiced when this invoice is saved.
              </div>
            )}
            {pricingLevelIgnored && (
              <div
                key="pricing-level-ignored"
                role="status"
                data-testid="pricing-level-ignored"
                className="rounded-2xl border border-warning/40 bg-warningSoft px-4 py-3 text-xs font-semibold text-ink"
              >
                {pickedParty?.name}&apos;s pricing level &ldquo;{pricingLevel}&rdquo; isn&apos;t a price tier in effect on
                this date, so list prices are used. Check the customer&apos;s pricing level in Admin.
              </div>
            )}
            {missingIncomeAccount && (
              <div
                key="missing-income-account"
                role="status"
                data-testid="missing-income-account"
                className="rounded-2xl border border-warning/40 bg-warningSoft px-4 py-3 text-xs font-semibold text-ink"
              >
                {pickedParty?.name}&apos;s sales account &ldquo;{missingIncomeAccount}&rdquo; isn&apos;t an income account in
                your chart, so the lines keep their own account. Fix the customer&apos;s sales account in Admin.
              </div>
            )}
            {belowFloor.length > 0 && pricing?.floorPct != null && (
              <div
                key="pricing-floor"
                role="status"
                data-testid="pricing-floor-warning"
                className="rounded-2xl border border-warning/40 bg-warningSoft px-4 py-3 text-xs font-semibold text-ink"
              >
                Below the tier&apos;s {pricing.floorPct}% minimum gross margin:{" "}
                {belowFloor.map((b) => `line ${b.index + 1} ${b.itemName} (${b.marginPct.toFixed(1)}%)`).join(", ")}.
              </div>
            )}
            {stockShortfalls.length > 0 && (
              <div
                key="stock-shortfall"
                role="status"
                data-testid="stock-shortfall-warning"
                className="rounded-2xl border border-warning/40 bg-warningSoft px-4 py-3 text-xs font-semibold text-ink"
              >
                Not enough stock on hand:{" "}
                {stockShortfalls.map((s) => `${s.name} (selling ${s.wanted}, ${s.onHand} on hand)`).join(", ")}.
                Posting will take the stock below zero; receive the stock first or reduce the quantity.
              </div>
            )}
            {journalControlLines.length > 0 && !errorBanner && (
              <div
                role="status"
                data-testid="journal-control-warning"
                className="rounded-2xl border border-warning/40 bg-warningSoft px-4 py-3 text-xs font-semibold text-ink"
              >
                {journalControlMessage(journalControlLines)}
              </div>
            )}
            {budgetIssues.length > 0 && !errorBanner && (
              <div
                role="status"
                data-testid="budget-warning"
                className="space-y-1 rounded-2xl border border-warning/40 bg-warningSoft px-4 py-3 text-xs font-semibold text-ink"
              >
                {budgetIssues.map((issue) => (
                  <p key={`${issue.budgetCode}-${issue.message}`}>{issue.message}</p>
                ))}
              </div>
            )}
            {creditCheck.kind !== "ok" && !errorBanner && (
              <div
                role="status"
                data-testid="credit-warning"
                className="rounded-2xl border border-warning/40 bg-warningSoft px-4 py-3 text-xs font-semibold text-ink"
              >
                {creditCheck.message}
              </div>
            )}
            {blueprint.draftPostVoidButtons && mode === "edit" && form.status === "Voided" && (
              <div
                key="voided-note"
                role="note"
                data-testid="voided-note"
                className="rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3 text-xs font-semibold text-ink"
              >
                This {meta.singularLabel.toLowerCase()} was voided{form.details.voidedOn ? ` on ${form.details.voidedOn}` : ""}. Its
                ledger entry was reversed; it is kept here for the audit trail.
              </div>
            )}
            {errorBanner && (
              <motion.div
                initial={prefersReduced ? false : { opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReduced ? undefined : { opacity: 0 }}
                role="alert"
                className="rounded-2xl border border-destructive/30 bg-destructiveSoft px-4 py-3 text-xs font-semibold text-destructiveSoftInk"
              >
                {errorBanner}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Main Editor Form Container (document layout: beside the summary rail on wide screens) */}
        <div className={docLayout ? "grid grid-cols-1 gap-5 min-[1360px]:grid-cols-[minmax(0,1fr)_300px] min-[1360px]:items-start" : ""}>
        <div className="min-w-0 rounded-2xl border border-borderSubtle bg-surface p-5 shadow-card">
          {/* Core Identity Fields. Document layout: the customer on the left, the document's
              number, dates and terms in a column on the right, as on the printed invoice. */}
          <div
            data-testid={docLayout ? "document-header" : undefined}
            className={
              docLayout
                ? "grid grid-cols-1 gap-x-10 gap-y-5 lg:grid-cols-[minmax(0,1fr)_minmax(300px,380px)]"
                : "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
            }
          >
            <div className={docLayout ? "relative" : "relative sm:col-span-2"}>
              <div className="flex items-center justify-between">
                <label htmlFor="tx-counterparty" className="block text-xs font-semibold text-ink">
                  {blueprint.counterpartyLabel}
                </label>
                {liveCounterparties.length > 0 && (
                  <span className="text-xs font-medium text-positive">
                    {liveCounterparties.length} available
                  </span>
                )}
              </div>
              <div ref={counterpartyPickerRef} className="relative mt-1.5">
                <input
                  id="tx-counterparty"
                  type="text"
                  value={form.counterparty}
                  onChange={(e) => {
                    setForm((p) => ({ ...p, counterparty: e.target.value }));
                    setCounterpartySearchOpen(true);
                  }}
                  onFocus={() => setCounterpartySearchOpen(true)}
                  onPointerDown={() => {
                    counterpartyOpenOnPress.current = counterpartySearchOpen;
                  }}
                  onClick={() => {
                    setCounterpartySearchOpen(!counterpartyOpenOnPress.current);
                    counterpartyOpenOnPress.current = false;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setCounterpartySearchOpen(false);
                    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                    // Enter takes the matching name (unless one is already typed in full), then moves on.
                    const typed = form.counterparty.trim().toLowerCase();
                    const exact = filteredCounterparties.some((c) => c.name.toLowerCase() === typed);
                    const match = filteredCounterparties[0];
                    if (counterpartySearchOpen && typed && !exact && match) {
                      setForm((p) => ({ ...p, counterparty: match.name }));
                    }
                    setCounterpartySearchOpen(false);
                  }}
                  placeholder={blueprint.counterpartyPlaceholder}
                  className="min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 pr-10 text-sm font-semibold text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
                />
                {liveCounterparties.length > 0 && (
                  <button
                    type="button"
                    aria-label="Toggle Counterparty Picker"
                    onClick={() => setCounterpartySearchOpen((v) => !v)}
                    className="absolute right-0 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-mutedInk hover:bg-surfaceAlt"
                  >
                    <ChevronDown className="h-4 w-4" />
                  </button>
                )}

                {/* Searchable Picker Dropdown Popover */}
                {counterpartySearchOpen && filteredCounterparties.length > 0 && (
                  <div
                    role="listbox"
                    aria-label={`Matching ${targetCounterpartyModule}`}
                    className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-borderSubtle bg-surface py-1.5 shadow-lg"
                  >
                    {filteredCounterparties.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        role="option"
                        aria-selected={form.counterparty === c.name}
                        onClick={() => {
                          setForm((p) => ({ ...p, counterparty: c.name }));
                          setCounterpartySearchOpen(false);
                        }}
                        className="flex w-full items-center justify-between px-3.5 py-2 text-left text-xs transition hover:bg-positiveSoft"
                      >
                        <div>
                          <p className="font-semibold text-ink">{c.name}</p>
                          <p className="text-xs text-mutedInk">{c.contactOrNote || c.category}</p>
                        </div>
                        <Badge variant="outline" className="tabular-nums text-xs">
                          {c.code}
                        </Badge>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Quick Party Suggestions / Registered Chips */}
              <div className="mt-2 flex flex-wrap gap-1.5">
                {displayChips.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => {
                      setForm((p) => ({ ...p, counterparty: chip }));
                      setCounterpartySearchOpen(false);
                    }}
                    className="min-h-[44px] rounded-full border border-borderSubtle bg-surfaceAlt px-2.5 py-1 text-xs font-medium text-mutedInk transition hover:border-ink hover:bg-surfaceSubtle sm:min-h-[28px]"
                  >
                    + {chip}
                  </button>
                ))}
              </div>
            </div>

            {/* "contents": in the standard layout these join the grid above as before. */}
            <div
              role={docLayout ? "group" : undefined}
              aria-label={docLayout ? `${meta.singularLabel} details` : undefined}
              className={docLayout ? "nb-doc-meta space-y-3" : "contents"}
            >
            <div>
              <label htmlFor="tx-reference" className="block text-xs font-semibold text-ink">
                {blueprint.referenceLabel}
              </label>
              <input
                id="tx-reference"
                type="text"
                value={form.reference}
                onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value, autoReference: false }))}
                aria-describedby={form.autoReference ? "tx-reference-hint" : undefined}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 tabular-nums text-sm font-semibold text-ink"
              />
              {form.autoReference && mode === "create" && !blueprint.quietReferenceHint && (
                <p id="tx-reference-hint" className="mt-1 text-xs text-mutedInk">
                  Next free number, confirmed when you post.
                </p>
              )}
            </div>

            <div>
              <label htmlFor="tx-date" className="block text-xs font-semibold text-ink">
                {blueprint.dateLabel ?? "Posting Date"}
              </label>
              <DateField
                id="tx-date"
                value={form.date}
                onChange={(iso) => setForm((p) => ({ ...p, date: iso }))}
                wrapperClassName="mt-1.5"
                className="min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink"
              />
            </div>
            {headerTermsField && renderExtraField(headerTermsField)}
            {docLayout &&
              hasDueDate &&
              (isFullMode ? (
                dueDateField
              ) : (
                <div>
                  <p className="block text-xs font-semibold text-ink">Due Date</p>
                  <p data-testid="simple-due-date" className="mt-1.5 flex min-h-[44px] items-center text-sm font-medium tabular-nums text-ink">
                    {form.dueDate || "—"}
                  </p>
                  <p className="text-xs text-mutedInk">Follows the payment terms. Change it in Full Creation.</p>
                </div>
              ))}
            </div>
          </div>

          {/* Job costing: tag the whole document to a job (and phase). */}
          {jobPicker}

          {customerSummary && (
            <dl
              data-testid="customer-account-summary"
              className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-borderSubtle bg-surfaceAlt px-4 py-3 text-xs sm:grid-cols-4"
            >
              <div>
                <dt className="text-mutedInk">Owes you now</dt>
                <dd className="mt-0.5 tabular-nums text-sm font-semibold text-ink">{formatNaira(customerSummary.balance)}</dd>
              </div>
              <div>
                <dt className="text-mutedInk">Overdue</dt>
                <dd
                  className={`mt-0.5 tabular-nums text-sm font-semibold ${customerSummary.overdue > 0 ? "text-destructiveSoftInk" : "text-ink"}`}
                >
                  {formatNaira(customerSummary.overdue)}
                  {customerSummary.overdueCount > 0 && (
                    <span className="ml-1 text-xs font-medium text-mutedInk">
                      ({customerSummary.overdueCount} invoice{customerSummary.overdueCount === 1 ? "" : "s"})
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-mutedInk">Credit limit</dt>
                <dd className="mt-0.5 tabular-nums text-sm font-semibold text-ink">
                  {customerSummary.creditLimit === null ? "No limit" : formatNaira(customerSummary.creditLimit)}
                </dd>
              </div>
              <div>
                <dt className="text-mutedInk">Credit left after this</dt>
                <dd
                  className={`mt-0.5 tabular-nums text-sm font-semibold ${
                    customerSummary.available !== null &&
                    customerSummary.available - (computedTotals.grandTotal - computedTotals.whtAmount) < 0
                      ? "text-destructiveSoftInk"
                      : "text-ink"
                  }`}
                >
                  {customerSummary.available === null
                    ? "—"
                    : formatNaira(customerSummary.available - (computedTotals.grandTotal - computedTotals.whtAmount))}
                </dd>
              </div>
            </dl>
          )}

          {customerBalanceBefore !== null && pickedParty && (
            <CustomerBalanceStrip
              customer={pickedParty.name}
              before={customerBalanceBefore}
              thisReceipt={money.offCustomerBalance}
              after={balanceAfterReceipt(customerBalanceBefore, money.offCustomerBalance)}
            />
          )}

          {confirming && (
            <ConfirmReceiptDialog
              title={confirming === "void" ? `Void ${form.reference}?` : `Remove draft ${form.reference}?`}
              description={
                confirming === "void"
                  ? "The receipt stays in the list marked Voided and a reversing entry takes it out of the books. The invoices it paid are owed again. This can't be undone."
                  : "The draft never reached the books, so it is deleted. This can't be undone."
              }
              confirmLabel={confirming === "void" ? "Void receipt" : "Remove draft"}
              busy={saving}
              onCancel={() => setConfirming(null)}
              onConfirm={() => {
                if (confirming === "void") void voidReceipt();
                else {
                  setConfirming(null);
                  handleDeleteOrVoid();
                }
              }}
            />
          )}

          {previewOpen && (
            <InvoicePreviewDialog
              record={buildRecord(form.status)}
              party={pickedParty ? { name: pickedParty.name, details: pickedParty.details } : undefined}
              onClose={() => setPreviewOpen(false)}
            />
          )}

          {/* Simple vs Full Mode Body */}
          {!isFullMode ? (
            <div data-testid="tx-simple-pane" className="mt-5 space-y-5 border-t border-borderSubtle pt-5">
              {isSimpleStatus && <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{statusAndKindFields}</div>}
              {simpleExtraFields.length > 0 && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {simpleExtraFields.map(renderExtraField)}
                  {hasDueDate && !docLayout && (
                    <div>
                      <p className="block text-xs font-semibold text-ink">Due Date</p>
                      <p data-testid="simple-due-date" className="mt-1.5 flex min-h-[44px] items-center text-sm font-medium text-ink">
                        {form.dueDate || "—"}
                      </p>
                      <p className="text-xs text-mutedInk">Follows the payment terms. Change it in Full Creation.</p>
                    </div>
                  )}
                </div>
              )}

              {receiptTop}
              <TransactionLayoutCanvas
                layout={blueprint.editorLayout}
                typeId={typeId}
                isFullMode={false}
                accountOptions={accountOptions}
                lineItems={form.lineItems}
                onUpdateLine={updateLine}
                onAddLine={addLine}
                onRemoveLine={removeLine}
                details={form.details}
                onUpdateDetail={updateDetail}
                vatEnabled={form.vatEnabled}
                memo={form.memo}
                onMemoChange={(memo) => setForm((p) => ({ ...p, memo }))}
                openDocuments={openDocuments}
                counterparty={form.counterparty}
                onLinkDocument={linkDocument}
                lineKinds={blueprint.lineKinds}
                onSetLineKind={setLineKind}
                documentStyle={docLayout}
                {...receiptCanvasProps}
              />
              {ticketPicker}

              {blueprint.supportsVat && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-borderSubtle bg-surfaceAlt px-4 py-3">
                  <div>
                    <p className="text-xs font-semibold text-ink">Apply 7.5% Nigeria VAT</p>
                    <p className="text-xs text-mutedInk">
                      Automatically computes 7.5% VAT on checked lines.
                    </p>
                  </div>
                  <Switch
                    checked={form.vatEnabled}
                    onCheckedChange={setVatEnabled}
                    aria-label="Apply 7.5% Nigeria VAT"
                  />
                </div>
              )}
              {whtPanel}
            </div>
          ) : (
            <div data-testid="tx-full-pane" className="mt-5 space-y-5 border-t border-borderSubtle pt-5">
              {/* Full Mode Enterprise Tabs (one page instead, for documents that are short enough) */}
              {!blueprint.singlePageFull && (
              <div
                role="tablist"
                aria-label="Full transaction editor sections"
                className="flex flex-wrap items-center gap-1.5"
              >
                {(
                  [
                    { id: "details", label: "Details & Lines" },
                    { id: "accounting", label: "Tax & Accounting" },
                    { id: "settlement", label: "Settlement & Notes" },
                  ] as const
                ).map((tab) => {
                  const active = activeFullTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveFullTab(tab.id)}
                      // The selected tab is filled with the primary colour so it reads in both themes.
                      className={`min-h-[40px] rounded-full border px-4 py-1.5 text-sm font-medium transition ${
                        active
                          ? "border-transparent bg-primary font-semibold text-primary-foreground shadow-card"
                          : "border-borderSubtle bg-surfaceAlt text-mutedInk hover:border-borderInteractive hover:text-ink"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
              )}

              {showSection("details") && (
                <div className="space-y-5">
                  {isSimpleStatus && <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{statusAndKindFields}</div>}
                  {(fieldsFor("details").length > 0 || (hasDueDate && !docLayout)) && (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {/* The due date sits right after the payment terms it follows. */}
                      {fieldsFor("details").map((field) =>
                        field.key === "paymentTerms" && hasDueDate ? (
                          <Fragment key={field.key}>
                            {renderExtraField(field)}
                            {dueDateField}
                          </Fragment>
                        ) : (
                          renderExtraField(field)
                        ),
                      )}
                      {hasDueDate && !docLayout && !fieldsFor("details").some((f) => f.key === "paymentTerms") && dueDateField}
                    </div>
                  )}

                  {receiptTop}
                  <TransactionLayoutCanvas
                    layout={blueprint.editorLayout}
                    typeId={typeId}
                    isFullMode={true}
                    accountOptions={accountOptions}
                    lineItems={form.lineItems}
                    onUpdateLine={updateLine}
                    onAddLine={addLine}
                    onRemoveLine={removeLine}
                    details={form.details}
                    onUpdateDetail={updateDetail}
                    vatEnabled={form.vatEnabled}
                    memo={form.memo}
                    onMemoChange={(memo) => setForm((p) => ({ ...p, memo }))}
                    openDocuments={openDocuments}
                    counterparty={form.counterparty}
                    onLinkDocument={linkDocument}
                    lineKinds={blueprint.lineKinds}
                    onSetLineKind={setLineKind}
                    documentStyle={docLayout}
                    {...receiptCanvasProps}
                  />
                  {ticketPicker}
                </div>
              )}

              {showSection("accounting") && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {blueprint.supportsVat && (
                      <div className="flex items-center justify-between rounded-xl border border-borderSubtle bg-surfaceAlt px-4 py-3">
                        <div>
                          <p className="text-xs font-semibold text-ink">VAT 7.5%</p>
                          <p className="text-xs text-mutedInk">
                            Computed VAT: {formatNaira(computedTotals.vatAmount)}
                          </p>
                        </div>
                        <Switch
                          checked={form.vatEnabled}
                          onCheckedChange={setVatEnabled}
                          aria-label="Toggle VAT 7.5%"
                        />
                      </div>
                    )}

                    {blueprint.supportsWht && (
                      <div>
                        <label htmlFor="tx-wht-rate" className="block text-xs font-semibold text-ink">
                          Withholding Tax (WHT) Rate
                        </label>
                        <select
                          id="tx-wht-rate"
                          value={form.whtRatePct}
                          onChange={(e) =>
                            setForm((p) => ({
                              ...p,
                              whtRatePct: Number(e.target.value) as 0 | 2 | 5 | 10,
                            }))
                          }
                          className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink"
                        >
                          <option value={0}>0% — No WHT</option>
                          <option value={2}>2% — Goods &amp; Supply</option>
                          <option value={5}>5% — Services &amp; Contracts</option>
                          <option value={10}>10% — Rent, Interest, Royalties</option>
                        </select>
                      </div>
                    )}
                  </div>

                  {whtPanel}
                  {fieldsFor("accounting").length > 0 && (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {fieldsFor("accounting").map(renderExtraField)}
                    </div>
                  )}

                  {blueprint.singlePageFull ? (
                    // One-page layout: what this posts is folded away until asked for.
                    <details
                      data-testid="accounting-preview"
                      className="rounded-2xl border border-borderSubtle"
                      onToggle={(e) => setAccountingOpen((e.currentTarget as HTMLDetailsElement).open)}
                    >
                      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-ink">
                        Accounting preview — what this posts to the books
                      </summary>
                      <div className="px-4 pb-4">{accountingPreview}</div>
                    </details>
                  ) : (
                    accountingPreview
                  )}
                </div>
              )}

              {showSection("settlement") && (
                <div className="space-y-4">
                  {((!isSimpleStatus && showStatusPicker) || (!blueprint.dueDateFromField && !hasDueDate && !blueprint.hideDueDate)) && (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    {!isSimpleStatus && showStatusPicker && statusAndKindFields}
                    {/* Documents without payment terms keep their target date here. */}
                    {!blueprint.dueDateFromField && !hasDueDate && !blueprint.hideDueDate && dueDateField}
                  </div>
                  )}

                  {fieldsFor("settlement").length > 0 && (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {fieldsFor("settlement").map(renderExtraField)}
                    </div>
                  )}

                  <div>
                    <label htmlFor="tx-memo" className="block text-xs font-semibold text-ink">
                      {CUSTOMER_DEFAULT_TYPES.has(typeId) ? "Notes" : "Audit Memo & Customer/Vendor Notes"}
                    </label>
                    <textarea
                      id="tx-memo"
                      rows={3}
                      value={form.memo}
                      onChange={(e) => setForm((p) => ({ ...p, memo: e.target.value }))}
                      placeholder={
                        CUSTOMER_DEFAULT_TYPES.has(typeId)
                          ? "Anything the customer or your team should know"
                          : "Add clear explanation for your team or auditor..."
                      }
                      className="mt-1.5 w-full rounded-xl border border-borderInteractive bg-surface p-3 text-sm text-ink"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {!docLayout && totalsAndActions}
        </div>
        {/* Document layout: the totals and buttons in a column of their own that stays in view
            while the lines are filled in (on screens wide enough for it; below, under the form). */}
        {docLayout && (
          <aside
            aria-label={`${meta.singularLabel} summary`}
            data-testid="summary-rail"
            // Sticks just under the app's top bar (4rem plus its border), and scrolls inside itself
            // if it is ever taller than the space left on screen.
            className="rounded-2xl border border-borderSubtle bg-surface p-5 shadow-card min-[1360px]:sticky min-[1360px]:top-[5.25rem] min-[1360px]:max-h-[calc(100vh-6.5rem)] min-[1360px]:overflow-y-auto"
          >
            <div className="mb-4 hidden space-y-1 border-b border-borderSubtle pb-4 min-[1360px]:block">
              <h2 className="text-sm font-semibold text-ink">{meta.singularLabel} summary</h2>
              <p className="truncate text-xs text-mutedInk">{form.counterparty.trim() || `No ${blueprint.counterpartyLabel.toLowerCase()} yet`}</p>
              {hasDueDate && form.dueDate && <p className="text-xs tabular-nums text-mutedInk">Due {form.dueDate}</p>}
            </div>
            {totalsAndActions}
          </aside>
        )}
        </div>
      </div>
    </MotionConfig>
  );
}
