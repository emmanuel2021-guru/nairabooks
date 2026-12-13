"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "framer-motion";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Lock,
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
  TRANSACTION_EDITOR_BLUEPRINTS,
  type TransactionExtraField,
} from "@/components/transactions/transaction-editor-schemas";
import { TransactionIconBadge } from "@/components/transactions/TransactionIconBadge";
import { TransactionLayoutCanvas } from "@/components/transactions/TransactionEditorLayouts";
import {
  deleteTransaction,
  findTransactionById,
  loadTransactions,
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
import { customerPricing, linesBelowMarginFloor, type CustomerPricing } from "@/components/admin/price-rules";
import { stockItemUnitPrice } from "@/lib/posting-rules";
import { livePartyBalance } from "@/components/admin/party-balances";

/** Sales documents that take the customer's payment terms, VAT rule and income account. */
const CUSTOMER_DEFAULT_TYPES = new Set(["sales-invoicing", "invoice-time-expenses", "quotes-sales-orders"]);
/** Documents that put the customer in debt to us, so credit hold and credit limit apply. */
/** Purchase documents that take the vendor's purchase terms, WHT rate, expense account and TIN. */
const VENDOR_DEFAULT_TYPES = new Set(["bills"]);
const CREDIT_CONTROLLED_TYPES = new Set(["sales-invoicing", "invoice-time-expenses"]);
import {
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

export type TxCreationDetailMode = "simple" | "full";

interface EditorFormState {
  readonly id: string;
  readonly reference: string;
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
  const nextReference =
    mode === "edit" && existing
      ? existing.reference
      : getNextTransactionReference(typeId);

  // A new sales document starts on the company's Default Information (payment terms and VAT
  // treatment); picking a customer with their own terms or VAT rule then overrides these.
  const details = buildInitialDetails(typeId, existing);
  const startDate = existing?.date ?? isoDate();
  let dueDate = existing?.dueDate ?? isoDate(30);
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

  return {
    id:
      mode === "edit" && existing
        ? existing.id
        : `tx-${typeId}-${Date.now()}`,
    reference: nextReference,
    counterparty: existing?.counterparty ?? "",
    date: startDate,
    dueDate,
    status: existing?.status ?? "Posted",
    paymentMethod: existing?.paymentMethod ?? blueprint.defaultPaymentMethod,
    vatEnabled,
    whtRatePct: existing?.whtRatePct ?? blueprint.defaultWhtRatePct,
    memo: existing?.memo ?? "",
    lineItems:
      existing && existing.lineItems.length > 0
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
  // they are not offered on manual journal lines.
  const accountOptions = useMemo(
    () =>
      liveChart.length > 0
        ? liveChart
            .filter((a) => typeId !== "general-journal" || !a.controlOnly)
            .map((a) => `${a.code} ${a.name}`)
        : blueprint.defaultAccountOptions,
    [liveChart, blueprint.defaultAccountOptions, typeId],
  );

  const [form, setForm] = useState<EditorFormState>(() =>
    createInitialFormState(typeId, mode, initialRecord),
  );

  // New records start on accounts that exist in this company's chart.
  useEffect(() => {
    if (mode !== "create" || liveChart.length === 0) return;
    setForm((prev) => ({
      ...prev,
      lineItems: prev.lineItems.map((l) => normalizeLineAccount(l, typeId, liveChart)),
    }));
  }, [mode, typeId, liveChart]);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [counterpartySearchOpen, setCounterpartySearchOpen] = useState(false);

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
    const terms = pickedParty.details?.paymentTerms;
    const defaultAccount = blueprint.defaultAccountOptions[0];
    setForm((p) => ({
      ...p,
      ...(defaults.dueDate ? { dueDate: defaults.dueDate } : {}),
      ...(terms ? { details: { ...p.details, paymentTerms: terms } } : {}),
      ...(defaults.vatEnabled !== undefined && blueprint.supportsVat ? { vatEnabled: defaults.vatEnabled } : {}),
      ...(defaults.incomeAccount
        ? {
            lineItems: p.lineItems.map((l) =>
              !l.accountCode || parseAccountCode(l.accountCode) === parseAccountCode(defaultAccount ?? "")
                ? { ...l, accountCode: defaults.incomeAccount! }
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
        {
          id: `link-${doc.txId}`,
          description: doc.reference,
          accountCode: "",
          quantity: 1,
          unitPriceNgn: doc.outstandingNgn,
          vatApplicable: false,
          selected: true,
          entryKind: "invoice-link",
          linkedTxId: doc.txId,
        },
      ],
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
    setForm((prev) => ({
      ...prev,
      lineItems: [
        ...prev.lineItems,
        {
          id: `line-${prev.lineItems.length + 1}-${Date.now().toString(36)}`,
          description: "",
          accountCode: blueprint.defaultAccountOptions[0] ?? "4010 Sales Revenue",
          quantity: 1,
          unitPriceNgn: 0,
          vatApplicable: form.vatEnabled,
          debitNgn: 0,
          creditNgn: 0,
          selected: true,
          ...(entryKind ? { entryKind } : {}),
        },
      ],
    }));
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

  async function handleSave(saveAndNew = false) {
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

    const cleanCounterparty =
      form.counterparty.trim() || `${meta.singularLabel} Entry`;

    const savedRecord: TransactionRecord = {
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
      dueDate: form.dueDate,
      status: form.status,
      amountNgn: computedTotals.grandTotal,
      vatAmountNgn: computedTotals.vatAmount,
      whtRatePct: form.whtRatePct,
      whtAmountNgn: computedTotals.whtAmount,
      paymentMethod: form.paymentMethod,
      bankOrGlAccount: `${blueprint.defaultDebitAccount} · ${blueprint.defaultCreditAccount}`,
      memo: form.memo.trim() || `${meta.singularLabel} recorded in NairaBooks`,
      lineItems: form.lineItems,
      details: form.details,
    };

    upsertTransaction(savedRecord);
    setSaving(true);
    const posted = await postToLedger(savedRecord);
    setSaving(false);
    if (!posted) return; // stay on the form so the error can be read and fixed

    if (saveAndNew && mode === "create") {
      setStatusBanner(
        `Saved ${savedRecord.reference} (${formatNaira(savedRecord.amountNgn)}) — ready for your next ${meta.singularLabel}.`,
      );
      const fresh = createInitialFormState(typeId, "create");
      setForm({
        ...fresh,
        lineItems: fresh.lineItems.map((l) => normalizeLineAccount(l, typeId, liveChart)),
      });
      return;
    }

    setStatusBanner(
      mode === "create"
        ? `Created ${savedRecord.reference} for ${savedRecord.counterparty} (${formatNaira(savedRecord.amountNgn)}).`
        : `Updated ${savedRecord.reference} for ${savedRecord.counterparty}.`,
    );

    if (onNavigateBack && !saveAndNew) {
      window.setTimeout(() => {
        onNavigateBack(backHref);
      }, 450);
    }
  }

  /** Post (or re-post) the record to the server ledger and report what happened. */
  async function postToLedger(record: TransactionRecord): Promise<boolean> {
    if (typeof window === "undefined") return true;
    try {
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...record, vatEnabled: form.vatEnabled }),
      });
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (res.ok && data && data.posted === true) {
        upsertTransaction({
          ...record,
          voucherId: String(data.voucherId ?? ""),
          voucherNumber: String(data.voucherNumber ?? ""),
          isPostedToLedger: true,
        });
        return true;
      }
      if (res.ok && data && data.posted === false) {
        const { voucherId: _voucherId, voucherNumber: _voucherNumber, ...rest } = record;
        upsertTransaction({ ...rest, isPostedToLedger: false });
        return true;
      }
      upsertTransaction({ ...record, isPostedToLedger: false });
      const message =
        data && typeof data.message === "string" ? data.message : `HTTP ${res.status}`;
      setStatusBanner(null);
      setErrorBanner(`${record.reference} was saved but NOT posted to the ledger: ${message}`);
      return false;
    } catch {
      setErrorBanner(
        `${record.reference} was saved on this device but could not reach the ledger. Open it and save again when you are back online.`,
      );
      return false;
    }
  }

  function handleDeleteOrVoid() {
    if (mode !== "edit") return;
    deleteTransaction(form.id);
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

  const simpleExtraFields = blueprint.extraFields.filter((f) => f.includeInSimple);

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
          <p className="mt-1 text-xs text-mutedInk">Its revenue and costs count toward this job&apos;s profit.</p>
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
  const tabExtraFields = blueprint.extraFields.filter((f) => f.tab === activeFullTab);

  return (
    <MotionConfig reducedMotion="user">
      <div className="mx-auto max-w-5xl space-y-5 px-4 pb-sticky-clearance pt-4 sm:px-6">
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
                className={`relative min-h-[38px] rounded-full px-4 py-1.5 text-sm font-medium transition ${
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
                className={`relative min-h-[38px] rounded-full px-4 py-1.5 text-sm font-medium transition ${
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
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-semibold text-ink sm:text-2xl">
                    {mode === "create" ? `New ${meta.singularLabel}` : `Edit ${meta.singularLabel}`}
                  </h1>
                  <Badge variant="outline" className="tabular-nums text-xs">
                    {form.reference}
                  </Badge>
                </div>
                <p className="mt-0.5 text-sm font-medium text-inkBody">{PLAIN_TYPE_NAMES[typeId]}</p>
                <p className="mt-1 text-xs text-mutedInk">
                  {isFullMode ? blueprint.fullIntro : blueprint.simpleIntro}
                </p>
              </div>
            </div>

            <div className="text-left sm:text-right">
              <p className="text-xs font-semibold text-mutedInk">Total Value</p>
              <p
                aria-live="polite"
                className="nb-money-cell text-2xl font-semibold text-positive"
              >
                {formatNaira(computedTotals.grandTotal)}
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

        {/* Main Editor Form Container */}
        <div className="rounded-2xl border border-borderSubtle bg-surface p-5 shadow-card">
          {/* Core Identity Fields */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative sm:col-span-2">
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
              <div className="relative mt-1.5">
                <input
                  id="tx-counterparty"
                  type="text"
                  value={form.counterparty}
                  onChange={(e) => {
                    setForm((p) => ({ ...p, counterparty: e.target.value }));
                    setCounterpartySearchOpen(true);
                  }}
                  onFocus={() => setCounterpartySearchOpen(true)}
                  placeholder={blueprint.counterpartyPlaceholder}
                  className="min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 pr-10 text-sm font-semibold text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
                />
                {liveCounterparties.length > 0 && (
                  <button
                    type="button"
                    aria-label="Toggle Counterparty Picker"
                    onClick={() => setCounterpartySearchOpen((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-mutedInk hover:bg-surfaceAlt"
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
                    className="rounded-full border border-borderSubtle bg-surfaceAlt px-2.5 py-1 text-xs font-medium text-mutedInk transition hover:border-ink hover:bg-surfaceSubtle"
                  >
                    + {chip}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="tx-reference" className="block text-xs font-semibold text-ink">
                {blueprint.referenceLabel}
              </label>
              <input
                id="tx-reference"
                type="text"
                value={form.reference}
                onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 tabular-nums text-sm font-semibold text-ink"
              />
            </div>

            <div>
              <label htmlFor="tx-date" className="block text-xs font-semibold text-ink">
                Posting Date
              </label>
              <input
                id="tx-date"
                type="date"
                value={form.date}
                onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink"
              />
            </div>
          </div>

          {/* Job costing: tag the whole document to a job (and phase). */}
          {jobPicker}

          {/* Simple vs Full Mode Body */}
          {!isFullMode ? (
            <div data-testid="tx-simple-pane" className="mt-5 space-y-5 border-t border-borderSubtle pt-5">
              {simpleExtraFields.length > 0 && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {simpleExtraFields.map(renderExtraField)}
                </div>
              )}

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
              />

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
                    onCheckedChange={(checked) =>
                      setForm((p) => ({ ...p, vatEnabled: checked }))
                    }
                    aria-label="Apply 7.5% Nigeria VAT"
                  />
                </div>
              )}
            </div>
          ) : (
            <div data-testid="tx-full-pane" className="mt-5 space-y-5 border-t border-borderSubtle pt-5">
              {/* Full Mode Enterprise Tabs */}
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
                      className={`min-h-[40px] rounded-full border px-4 py-1.5 text-sm font-medium transition ${
 active
 ? "border-transparent bg-surfaceSubtle text-ink"
 : "border-borderSubtle bg-surfaceAlt text-mutedInk hover:text-ink"
 }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {activeFullTab === "details" && (
                <div className="space-y-5">
                  {tabExtraFields.length > 0 && (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {tabExtraFields.map(renderExtraField)}
                    </div>
                  )}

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
                  />
                </div>
              )}

              {activeFullTab === "accounting" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {blueprint.supportsVat && (
                      <div className="flex items-center justify-between rounded-xl border border-borderSubtle bg-surfaceAlt px-4 py-3">
                        <div>
                          <p className="text-xs font-semibold text-ink">7.5% NRS VAT</p>
                          <p className="text-xs text-mutedInk">
                            Computed VAT: {formatNaira(computedTotals.vatAmount)}
                          </p>
                        </div>
                        <Switch
                          checked={form.vatEnabled}
                          onCheckedChange={(checked) =>
                            setForm((p) => ({ ...p, vatEnabled: checked }))
                          }
                          aria-label="Toggle 7.5% NRS VAT"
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
                          <option value={10}>10% — Rent / Dividends / Directors</option>
                        </select>
                      </div>
                    )}
                  </div>

                  {tabExtraFields.length > 0 && (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {tabExtraFields.map(renderExtraField)}
                    </div>
                  )}

                  {/* Live Double-Entry GL Impact Preview */}
                  <div className="rounded-2xl bg-positiveSoft/45 p-4">
                    <div className="flex items-center gap-2 text-xs font-semibold text-positive">
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                      <span>Automatic Double-Entry Impact Preview</span>
                    </div>
                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="rounded-xl bg-surface p-3 text-xs">
                        <p className="font-semibold text-positive">DEBIT (DR)</p>
                        <p className="mt-0.5 font-semibold text-ink">
                          {blueprint.defaultDebitAccount}
                        </p>
                        <p className="nb-money-cell mt-1 text-left font-semibold text-ink">
                          {formatNaira(computedTotals.grandTotal)}
                        </p>
                      </div>
                      <div className="rounded-xl bg-surface p-3 text-xs">
                        <p className="font-semibold text-secondary">CREDIT (CR)</p>
                        <p className="mt-0.5 font-semibold text-ink">
                          {blueprint.defaultCreditAccount}
                          {computedTotals.vatAmount > 0 ? " + 2210 Output VAT" : ""}
                        </p>
                        <p className="nb-money-cell mt-1 text-left font-semibold text-ink">
                          {formatNaira(computedTotals.grandTotal)}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeFullTab === "settlement" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label htmlFor="tx-status" className="block text-xs font-semibold text-ink">
                        Transaction Status
                      </label>
                      <select
                        id="tx-status"
                        value={form.status}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            status: e.target.value as TransactionStatus,
                          }))
                        }
                        className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink"
                      >
                        {(["Posted", "Open", "Paid", "Cleared", "Pending", "Draft", "Voided"] as const).map(
                          (st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ),
                        )}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="tx-payment-method" className="block text-xs font-semibold text-ink">
                        Payment / Rail Method
                      </label>
                      <select
                        id="tx-payment-method"
                        value={form.paymentMethod}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, paymentMethod: e.target.value }))
                        }
                        className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink"
                      >
                        {blueprint.paymentMethods.map((pm) => (
                          <option key={pm} value={pm}>
                            {pm}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="tx-due-date" className="block text-xs font-semibold text-ink">
                        Due / Target Date
                      </label>
                      <input
                        id="tx-due-date"
                        type="date"
                        value={form.dueDate}
                        onChange={(e) => setForm((p) => ({ ...p, dueDate: e.target.value }))}
                        className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink"
                      />
                    </div>
                  </div>

                  {tabExtraFields.length > 0 && (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {tabExtraFields.map(renderExtraField)}
                    </div>
                  )}

                  <div>
                    <label htmlFor="tx-memo" className="block text-xs font-semibold text-ink">
                      Audit Memo &amp; Customer/Vendor Notes
                    </label>
                    <textarea
                      id="tx-memo"
                      rows={3}
                      value={form.memo}
                      onChange={(e) => setForm((p) => ({ ...p, memo: e.target.value }))}
                      placeholder="Add clear explanation for your team or auditor..."
                      className="mt-1.5 w-full rounded-xl border border-borderInteractive bg-surface p-3 text-sm text-ink"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Live Totals Bar & Action Footer */}
          <div className="mt-6 flex flex-col gap-4 border-t border-borderSubtle pt-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <div>
                <span className="text-mutedInk">Subtotal: </span>
                <span className="tabular-nums font-semibold text-ink">
                  {formatNaira(computedTotals.subtotal)}
                </span>
              </div>
              {computedTotals.vatAmount > 0 && (
                <div>
                  <span className="text-mutedInk">VAT (7.5%): </span>
                  <span className="tabular-nums font-semibold text-positive">
                    +{formatNaira(computedTotals.vatAmount)}
                  </span>
                </div>
              )}
              {computedTotals.whtAmount > 0 && (
                <div>
                  <span className="text-mutedInk">WHT ({form.whtRatePct}%): </span>
                  <span className="tabular-nums font-semibold text-warningSoftInk">
                    -{formatNaira(computedTotals.whtAmount)}
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {mode === "edit" && (
                <button
                  type="button"
                  onClick={handleDeleteOrVoid}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-destructive/30 bg-destructiveSoft px-4 py-2 text-sm font-medium text-destructiveSoftInk transition hover:bg-destructiveSoft"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Remove</span>
                </button>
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

              {mode === "create" && (
                <button
                  type="button"
                  onClick={() => void handleSave(true)}
                  disabled={saving}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-surfaceAlt"
                >
                  <Plus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Save &amp; New</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleSave(false)}
                disabled={saving}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground shadow-card transition hover:bg-primaryHover active:scale-[0.97]"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>
                  {mode === "create"
                    ? blueprint.primaryActionLabel
                    : `Save ${meta.singularLabel}`}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </MotionConfig>
  );
}
