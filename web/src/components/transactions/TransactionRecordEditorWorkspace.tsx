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
  Repeat,
  Save,
  Wallet,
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
import {
  NON_POSTING_TYPES,
  computeStockOnHand,
  isLegacyDeposit,
  isTrackedStockItem,
  roundNaira,
  stockItemUnitPrice,
} from "@/lib/posting-rules";
import { OverdueInvoicesPanel } from "@/components/transactions/OverdueInvoicesPanel";
import { CreditNotePanel } from "@/components/transactions/CreditNotePanel";
import { SupplierCreditPanel } from "@/components/transactions/SupplierCreditPanel";
import {
  creditedBillQuantities,
  stockReturnIssue,
  supplierCreditSaveIssue,
  supplierCreditsOnOpenBills,
  unusedSupplierCredit,
} from "@/components/transactions/supplier-credit-rules";
import {
  creditMemoKind,
  creditMemoSaveIssue,
  creditOnAccount,
  creditedQuantities,
  creditNoteShareText,
  creditNotesOnOpenInvoices,
  refundOfCreditLine,
} from "@/components/transactions/credit-memo-rules";
import {
  CHARGE_BASIS_LABELS,
  chargeBasisOf,
  chargeRateOf,
  chargeSettingsIssue,
  isBlankLine,
  lateFeePolicy,
} from "@/components/transactions/finance-charge-rules";
import { livePartyBalance } from "@/components/admin/party-balances";
import { useOptionalWorkspaceMode } from "@/state/workspace-mode";
import {
  AwaitingDepositList,
  CashCountPanel,
  DepositBankFields,
  DepositChargesPanel,
  DepositItemsTable,
  optionAccountLabel,
} from "@/components/transactions/DepositPanels";
import {
  cashExpected,
  depositBankOptions,
  depositLineFromReceipt,
  depositMoney,
  depositSaveIssue,
  depositSourceOptions,
  manualDepositLine,
  moneyAwaitingDeposit,
  parseCashCount,
  serializeCashCount,
  withUndepositedFunds,
  withoutBlankDepositLines,
  type AwaitingDepositItem,
} from "@/components/transactions/deposit-rules";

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
import { ALLOW_JOURNALS_POLICY, CONTROL_ONLY_POLICY } from "@/components/admin/account-rules";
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
      const journalsAllowed = r.details?.allowDirectPosting === ALLOW_JOURNALS_POLICY;
      chart.push({
        code: r.code,
        name: r.name,
        category,
        ...(controlOnly ? { controlOnly } : {}),
        ...(journalsAllowed ? { journalsAllowed } : {}),
      });
    }
  }
  return chart.sort((a, b) => a.code.localeCompare(b.code));
}

function toAmountSafe(value: unknown): number {
  const n = typeof value === "number" ? value : Number.parseFloat(String(value ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? Math.abs(n) : 0;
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
import { PayrollBatchFiles, PayrollBatchPanel, PayrollBatchTotals } from "@/components/transactions/PayrollBatchPanel";
import {
  usePayrollBatchEditor,
  type PayrollSaveAction,
  type PreparedPayrollSave,
} from "@/components/transactions/usePayrollBatchEditor";
import { usePayslipEditor } from "@/components/transactions/usePayslipEditor";
import { PayslipPanel, PayslipTotals } from "@/components/transactions/PayslipPanel";
import { JournalPanel } from "@/components/transactions/JournalPanel";
import { UNTITLED_JOURNAL, newJournalLines, savedJournalLines } from "@/components/transactions/journal-rules";
import { useJournalEditor } from "@/components/transactions/useJournalEditor";
import { StockCountPanel, StockCountSummary } from "@/components/transactions/StockCountPanel";
import { UNNAMED_PLACE, sheetDetails, sheetLines } from "@/components/transactions/stock-count-rules";
import { useStockCountEditor } from "@/components/transactions/useStockCountEditor";
import { BuildItemFields, BuildPanel, BuildSummary } from "@/components/transactions/BuildPanel";
import { openBuild } from "@/components/transactions/build-rules";
import { useBuildEditor } from "@/components/transactions/useBuildEditor";
import { newPayslipDetails } from "@/components/transactions/payslip-rules";
import {
  counterpartyModuleFor,
  findCounterpartyRecord,
  partyPickerNote,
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
import { RequisitionPanel } from "@/components/transactions/RequisitionPanel";
import { useRequisitionEditor } from "@/components/transactions/useRequisitionEditor";
import { usePurchaseOrderEditor } from "@/components/transactions/usePurchaseOrderEditor";
import { useOrderPrefill } from "@/components/transactions/useOrderPrefill";
import { PurchaseOrderPanel } from "@/components/transactions/PurchaseOrderPanel";
import { GoodsReceiptPanel } from "@/components/transactions/GoodsReceiptPanel";
import { useGoodsReceiptEditor } from "@/components/transactions/useGoodsReceiptEditor";
import { PaymentRunPanel } from "@/components/transactions/PaymentRunPanel";
import { usePaymentRunEditor } from "@/components/transactions/usePaymentRunEditor";
import { useSupplierPaymentEditor } from "@/components/transactions/useSupplierPaymentEditor";
import { useStaffTicketEditor, type TicketSaveAction } from "@/components/transactions/useStaffTicketEditor";
import { ReimbursePanel, StaffTicketPanel } from "@/components/transactions/StaffTicketPanel";
import { useCheckEditor } from "@/components/transactions/useCheckEditor";
import { CheckPaymentPanel } from "@/components/transactions/CheckPaymentPanel";
import { useChequeVoidEditor } from "@/components/transactions/useChequeVoidEditor";
import { ChequeVoidPanel, ChequeVoidPayee } from "@/components/transactions/ChequeVoidPanel";
import { reissueCopy } from "@/components/transactions/cheque-void-rules";
import { useBankRegisterEditor } from "@/components/transactions/useBankRegisterEditor";
import { BankRegisterAccountField, BankRegisterClearedCard, BankRegisterPanel } from "@/components/transactions/BankRegisterPanel";
import { withClearedOn } from "@/components/transactions/bank-register-rules";
import { SupplierPaymentPanel, WhtSchedulePanel } from "@/components/transactions/SupplierPaymentPanel";
import { withoutBlankPaymentLines } from "@/components/transactions/supplier-payment-rules";
import { emailPayslipToEmployee, emailRemittanceToSupplier } from "@/components/transactions/invoice-email-client";
import { runSaveTarget, type RunAction } from "@/components/transactions/payment-run-rules";
import { useReceiptBilling } from "@/components/transactions/useReceiptBilling";
import { isPurchaseLineAccount } from "@/components/transactions/purchase-order-rules";
import {
  AmountReceivedPanel,
  ConfirmReceiptDialog,
  CustomerBalanceStrip,
  DepositAccountFields,
  WhtCertificatePanel,
} from "@/components/transactions/ReceiptPanels";
import { useCompanyProfile } from "@/state/company-profile";
import {
  amountPayableToSupplier,
  billVoidBlocker,
  payBillHref,
  shouldDoubleWht,
  staleVendorAccount,
  supplierPosition,
  whtTotalsLabel,
  type StaleVendorAccount,
} from "@/components/transactions/bill-rules";
import { DocumentAttachments, SupplierPositionCard } from "@/components/transactions/BillPanels";
import { useRecordAttachments } from "@/components/transactions/useRecordAttachments";
import { WHT_DOUBLED_KEY, commonWhtRate, isWhtDoubled } from "@/lib/wht-rules";
import {
  WHT_RATE_OPTIONS,
  displayDate,
  documentActions,
  invoiceCopy,
  invoiceVoidBlocker,
  lineKindAccounts,
  lineKindChange,
  nextRepeatDate,
  repeatedInvoiceOf,
  saveOutcomeMessage,
  type WhtRate,
} from "@/components/transactions/invoice-rules";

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

  // A journal starts empty: no accounts and no amounts.
  if (blueprint.journalEntry) return newJournalLines();

  const supportsDirectManual = typeId === "receive-money" || typeId === "payments";
  // A receipt starts empty: an invoice payment needs no item line (one is added for a cash sale).
  // So does a bank deposit: its lines are the receipts and items picked for it.
  // A supplier payment starts empty too: bills are ticked, and an item row is added only when needed.
  // A payroll batch's lines are the staff ticked on it.
  if (blueprint.paymentAllocation || blueprint.depositSlip || blueprint.supplierPayment || blueprint.payrollBatch || blueprint.payslipFromStaff) return [];
  // A stock count's lines are the items counted.
  if (blueprint.stockCount || blueprint.buildSheet) return [];

  return [
    {
      id: "line-1",
      description: "",
      accountCode: defaultAccount,
      quantity: 1,
      unitPriceNgn: 0,
      vatApplicable: blueprint.newLineVat ?? blueprint.defaultVatEnabled,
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
    Object.assign(seeded, payslipRuleDetails(loadAdminRecords()), newPayslipDetails(isoDate()));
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
  // Documents whose due date follows their own payment terms (a finance charge starts "Due on
  // Receipt"): the due date is the document date plus the terms' days.
  if (!existing && blueprint.dueDateFromTerms) {
    const days = paymentTermsDays(details.paymentTerms);
    if (days !== null) dueDate = addDays(startDate, days);
  }
  // Finance charges start on the company's late-fee policy (Admin → Default Information).
  let paymentMethod = existing?.paymentMethod ?? blueprint.defaultPaymentMethod;
  if (blueprint.overdueInvoiceCharges) {
    const policy = lateFeePolicy(peekCompanySettings());
    if (!existing) {
      paymentMethod = CHARGE_BASIS_LABELS[policy.basis];
      details.chargeRatePct = String(policy.ratePct);
      if (policy.flatFeeNgn > 0) details.flatFeeNgn = String(policy.flatFeeNgn);
    } else {
      // Older charges saved "Overdue Balance Assessment (2.5%)" and a "2.5%" rate text.
      paymentMethod = CHARGE_BASIS_LABELS[chargeBasisOf(existing.paymentMethod)];
      if (!details.chargeRatePct) details.chargeRatePct = String(chargeRateOf(details, policy));
    }
  }
  // A quote's "due date" is its expiry: it starts 30 days out and follows the expiry field.
  const expiryKey = blueprint.dueDateFromField;
  if (expiryKey) {
    if (!details[expiryKey]) details[expiryKey] = existing?.dueDate ?? addDays(startDate, DEFAULT_QUOTE_VALIDITY_DAYS);
    dueDate = details[expiryKey];
  }

  // Journals tag each line to a job: an older one tagged as a whole shows its job on every line.
  let lineItems =
    existing && (existing.lineItems.length > 0 || blueprint.paymentAllocation || blueprint.depositSlip)
      ? [...existing.lineItems]
      : buildDefaultLines(typeId);
  if (blueprint.journalEntry && details.jobId) {
    const { jobId, jobPhaseId } = details;
    lineItems = lineItems.map((l) => (l.jobId ? l : { ...l, jobId, ...(jobPhaseId ? { jobPhaseId } : {}) }));
    delete details.jobId;
    delete details.jobPhaseId;
  }
  // Builds saved before parts were listed: posted ones keep their figures, drafts ask for parts.
  const build = blueprint.buildSheet && existing ? openBuild({ ...existing, details }) : null;
  if (build) lineItems = [...build.lineItems];
  // Older stock adjustments kept their one item in the details: it opens as a line on the sheet.
  if (blueprint.stockCount && existing) {
    lineItems = [...sheetLines(existing, loadAdminRecords().filter((r) => r.module === "inventory"), loadTransactions())];
  }

  return {
    id:
      mode === "edit" && existing
        ? existing.id
        : `tx-${typeId}-${Date.now()}`,
    reference: nextReference,
    autoReference: !(mode === "edit" && existing),
    counterparty:
      (blueprint.journalEntry && existing?.counterparty === UNTITLED_JOURNAL) || (blueprint.stockCount && existing?.counterparty === UNNAMED_PLACE)
        ? ""
        : (existing?.counterparty ?? ""),
    date: startDate,
    dueDate,
    status: existing?.status ?? blueprint.defaultStatus ?? "Posted",
    paymentMethod,
    vatEnabled,
    whtRatePct: existing?.whtRatePct ?? blueprint.defaultWhtRatePct,
    memo: existing?.memo ?? "",
    lineItems,
    details: blueprint.stockCount ? sheetDetails(details) : (build?.details ?? details),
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
  // Some documents follow the app's Simple / Pro switch instead of a switch of their own.
  const appMode = useOptionalWorkspaceMode();
  const followsAppMode = blueprint.followWorkspaceMode === true && appMode !== null;
  // Payment runs, cheque voids, payroll batches, payslips, journals, stock counts and builds have one layout in both modes: no tabs, no switch.
  const onePage =
    blueprint.paymentRun === true || blueprint.chequeVoid === true || blueprint.payrollBatch === true || blueprint.payslipFromStaff === true || blueprint.journalEntry === true || blueprint.stockCount === true || blueprint.buildSheet === true;
  const isFullMode = !onePage && (mode === "edit" || (followsAppMode ? appMode === "pro" : creationMode === "full"));
  const [activeFullTab, setActiveFullTab] = useState<"details" | "accounting" | "settlement">(
    "details",
  );
  // Invoices: the "what the customer will receive" preview.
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
    // A plain name (a purchase request batch) is not picked from Admin.
    if (blueprint.freeTextCounterparty) return [];
    return liveAdminRecords.filter((r) => r.module === targetCounterpartyModule);
  }, [liveAdminRecords, targetCounterpartyModule, blueprint.freeTextCounterparty]);

  const liveChart = useMemo(() => chartFromAdminRecords(liveAdminRecords), [liveAdminRecords]);
  // Journals offer their own accounts (useJournalEditor.ts). Sales document lines carry income only, so
  // they offer revenue accounts (the receivable and Output VAT sides are posted automatically).
  const accountOptions = useMemo(
    () =>
      liveChart.length > 0
        ? liveChart
            .filter(
              (a) => (!CUSTOMER_DEFAULT_TYPES.has(typeId) && !blueprint.incomeOnlyLineAccounts) || a.category === "REVENUE",
            )
            // Purchase orders buy stock, other assets or expenses: never bank, receivables, tax or income.
            .filter((a) => !blueprint.purchaseLineAccounts || isPurchaseLineAccount(a))
            // Staff expense claims post to expense accounts only.
            .filter((a) => !blueprint.expenseLineAccounts || a.category === "EXPENSE")
            .map((a) => `${a.code} ${a.name}`)
            .reduce<string[]>((list, option, _i, all) => {
              // The document's usual account (e.g. 4090 Finance Income) is offered first, even
              // before the first posting creates it in the chart.
              if (list.length === 0 && blueprint.offerUsualLineAccount) {
                const usual = blueprint.defaultAccountOptions[0];
                const code = usual?.split(" ")[0];
                if (usual && !all.some((o) => o.split(" ")[0] === code)) list.push(usual);
              }
              list.push(option);
              return list;
            }, [])
        : blueprint.defaultAccountOptions,
    [liveChart, blueprint.defaultAccountOptions, blueprint.incomeOnlyLineAccounts, blueprint.offerUsualLineAccount, typeId],
  );

  const [form, setForm] = useState<EditorFormState>(() =>
    createInitialFormState(typeId, mode, initialRecord),
  );

  // Transactions arrive from the server shortly after a fresh page load: until then the store is
  // empty and the suggested number would read ...-001. Re-suggest it while it is still automatic,
  // and when the date moves to another year. The server also knows the numbers of documents that
  // were removed since: they aren't used again.
  const numberYear = /^20\d\d-/.test(form.date) ? Number(form.date.slice(0, 4)) : null;
  useEffect(() => {
    if (mode !== "create" || numberYear === null) return;
    let lastIssued = 0;
    let cancelled = false;
    const refresh = () =>
      setForm((p) => {
        if (!p.autoReference) return p;
        const next = getNextTransactionReference(typeId, undefined, numberYear, lastIssued);
        return next === p.reference ? p : { ...p, reference: next };
      });
    refresh();
    window.addEventListener(TRANSACTIONS_STORE_EVENT, refresh);
    void (async () => {
      try {
        const res = await fetch(`/api/transactions/next-number?typeId=${encodeURIComponent(typeId)}&year=${numberYear}`);
        const body = res.ok ? ((await res.json()) as { lastIssued?: unknown } | null) : null;
        if (cancelled || typeof body?.lastIssued !== "number") return;
        lastIssued = body.lastIssued;
        refresh();
      } catch {
        // Offline: the suggestion from this device's list stands; the server confirms it on posting.
      }
    })();
    return () => {
      cancelled = true;
      window.removeEventListener(TRANSACTIONS_STORE_EVENT, refresh);
    };
  }, [mode, typeId, numberYear, form.id]);

  // New records start on accounts that exist in this company's chart.
  useEffect(() => {
    // A journal has no usual account to start on, and may use accounts only the ledger has.
    if (mode !== "create" || liveChart.length === 0 || blueprint.journalEntry || blueprint.stockCount || blueprint.buildSheet) return;
    setForm((prev) => ({
      ...prev,
      lineItems: prev.lineItems.map((l) => normalizeLineAccount(l, typeId, liveChart)),
    }));
  }, [mode, typeId, liveChart, blueprint.journalEntry, blueprint.stockCount, blueprint.buildSheet]);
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
  // A new error is brought into view and focused: the buttons are often far below the message.
  const errorRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = errorRef.current;
    if (!errorBanner || !el) return;
    if (typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.focus({ preventScroll: true });
  }, [errorBanner]);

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
    if (blueprint.hideCounterpartyChips) return [];
    // Once a name from the list is in the box, the quick picks have done their job.
    if (blueprint.chipsUntilPicked && liveCounterparties.some((c) => c.name.trim().toLowerCase() === form.counterparty.trim().toLowerCase())) {
      return [];
    }
    if (liveCounterparties.length > 0) {
      return selectableCounterparties.slice(0, 5).map((c) => c.name);
    }
    return blueprint.counterpartySuggestions;
  }, [liveCounterparties, selectableCounterparties, blueprint.counterpartySuggestions, blueprint.hideCounterpartyChips, blueprint.chipsUntilPicked, form.counterparty]);

  const pickedParty = useMemo(
    // A journal's title is what it is for, and a stock count's is where it was done: never a supplier.
    () => (blueprint.journalEntry || blueprint.stockCount || blueprint.buildSheet ? undefined : findCounterpartyRecord(liveAdminRecords, targetCounterpartyModule, form.counterparty.trim())),
    [liveAdminRecords, targetCounterpartyModule, form.counterparty, blueprint.journalEntry, blueprint.stockCount, blueprint.buildSheet],
  );

  // A new sales document takes the customer's settings when the customer is picked: due date
  // from their payment terms, VAT on/off from their VAT rule, and their income account on the
  // lines still on the default account. Changing the date later moves the due date with it.
  const appliedPartyId = useRef<string | undefined>(undefined);
  // An invoice copied from a saved one keeps that invoice's settings for the same customer.
  const keepSourceSettingsFor = useRef<string | null>(null);
  useEffect(() => {
    if (mode !== "create" || !CUSTOMER_DEFAULT_TYPES.has(typeId) || pickedParty?.module !== "customers") {
      appliedPartyId.current = undefined;
      return;
    }
    if (appliedPartyId.current === pickedParty.id) return;
    if (keepSourceSettingsFor.current && keepSourceSettingsFor.current === pickedParty.name) {
      appliedPartyId.current = pickedParty.id;
      return;
    }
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

  // Documents with their own payment terms (dueDateFromTerms): a picked customer's own terms
  // replace the document's starting terms, when the terms list offers them.
  const appliedTermsPartyId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (mode !== "create" || !blueprint.dueDateFromTerms || pickedParty?.module !== "customers") return;
    if (appliedTermsPartyId.current === pickedParty.id) return;
    appliedTermsPartyId.current = pickedParty.id;
    const terms = pickedParty.details?.paymentTerms;
    const options = blueprint.extraFields.find((f) => f.key === "paymentTerms")?.options;
    if (!terms || (options && !options.includes(terms))) return;
    setForm((p) => ({ ...p, details: { ...p.details, paymentTerms: terms } }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedParty?.id, mode]);

  const [staleSupplierAccount, setStaleSupplierAccount] = useState<StaleVendorAccount | null>(null);

  // A new bill takes the vendor's settings when the vendor is picked: due date from their
  // purchase terms, their WHT rate, their TIN, and their expense account on lines still on the
  // automatic account (or on the previous vendor's account). Lines picked by hand stay.
  const appliedVendorId = useRef<string | undefined>(undefined);
  const appliedVendorAccount = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (
      mode !== "create" ||
      (!VENDOR_DEFAULT_TYPES.has(typeId) && !blueprint.vendorTermsDefaults) ||
      pickedParty?.module !== "vendors"
    ) {
      appliedVendorId.current = undefined;
      setStaleSupplierAccount(null);
      return;
    }
    if (appliedVendorId.current === pickedParty.id) return;
    appliedVendorId.current = pickedParty.id;
    const defaults = vendorBillDefaults(pickedParty, form.date);
    const terms = pickedParty.details?.paymentTerms;
    const expenseCode = parseAccountCode(defaults.expenseAccount ?? "");
    // A saved account whose code now names another account (the chart was renumbered) isn't
    // used: the bill would post to the wrong account. The page says so instead.
    const stale = staleVendorAccount(defaults.expenseAccount, liveChart);
    setStaleSupplierAccount(VENDOR_DEFAULT_TYPES.has(typeId) ? stale : null);
    const expense = expenseCode && !stale ? liveChart.find((a) => a.code === expenseCode) : undefined;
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
        // A bill takes this supplier's TIN, or none: never the previous supplier's.
        ...(defaults.tin
          ? { vendorTin: defaults.tin }
          : VENDOR_DEFAULT_TYPES.has(typeId) || blueprint.whtDoubleWithoutTin
            ? { vendorTin: "" }
            : {}),
      },
      // Only a bill takes the vendor's expense account (a goods receipt's lines are stock).
      ...(expense && VENDOR_DEFAULT_TYPES.has(typeId)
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

  // Bills: WHT is deducted at double the rate when the supplier has no TIN (wht-rules.ts). It is
  // worked out again when the supplier, the TIN or the rate changes; the tick can still be changed
  // by hand afterwards. A posted bill keeps what it was posted with.
  const doubleWhtKey = blueprint.whtDoubleWithoutTin
    ? `${pickedParty?.id ?? ""}|${(form.details.vendorTin ?? "").trim()}|${form.whtRatePct}`
    : "";
  const lastDoubleWhtKey = useRef(doubleWhtKey);
  useEffect(() => {
    if (!blueprint.whtDoubleWithoutTin || lastDoubleWhtKey.current === doubleWhtKey) return;
    lastDoubleWhtKey.current = doubleWhtKey;
    if (form.status !== "Draft" && mode === "edit") return;
    const doubled = Boolean(pickedParty) && shouldDoubleWht(form.details.vendorTin, form.whtRatePct);
    setForm((p) =>
      isWhtDoubled(p.details) === doubled ? p : { ...p, details: { ...p.details, [WHT_DOUBLED_KEY]: doubled ? "true" : "" } },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doubleWhtKey]);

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
  // The account new lines of this document start on (e.g. 4020 Consulting Revenue), in this
  // company's chart: time lines go back to it, not to whichever income account is listed first.
  const usualLineAccount = useMemo(() => {
    const first = blueprint.defaultAccountOptions[0] ?? "";
    if (liveChart.length === 0) return first;
    return normalizeLineAccount({ accountCode: first } as TransactionLineItem, typeId, liveChart).accountCode || first;
  }, [blueprint.defaultAccountOptions, liveChart, typeId]);
  const { time: timeAccount, expense: expenseAccount } = useMemo(
    () =>
      lineKindAccounts({
        chart: liveChart,
        customerIncomeAccount,
        usualAccount: usualLineAccount,
        fallbackExpenseAccount: blueprint.defaultAccountOptions.find((a) => /reimburs/i.test(a)),
      }),
    [liveChart, customerIncomeAccount, usualLineAccount, blueprint.defaultAccountOptions],
  );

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
      lineItems: prev.lineItems.map((l, i) =>
        i === index
          ? lineKindChange(l, kind, {
              accounts: { time: timeAccount, expense: expenseAccount },
              hourlyRate,
              vatEnabled: prev.vatEnabled,
            })
          : l,
      ),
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
    if (!CUSTOMER_DEFAULT_TYPES.has(typeId) && !VENDOR_DEFAULT_TYPES.has(typeId) && !blueprint.dueDateFromTerms) return;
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

  // Invoices: "Create next invoice" (?repeatFrom=<id>, dated a month or quarter on) and "Copy to
  // a new invoice" (?copyFrom=<id>, dated today) open a new invoice filled in from a saved one.
  const [copiedFrom, setCopiedFrom] = useState<{ readonly reference: string; readonly repeat: boolean } | null>(null);
  useEffect(() => {
    if (mode !== "create" || !blueprint.repeatingInvoices) return;
    const params = new URLSearchParams(window.location.search);
    const repeatId = params.get("repeatFrom");
    const sourceId = repeatId ?? params.get("copyFrom");
    if (!sourceId) return;
    // Saved invoices arrive from the server shortly after a fresh page load: wait for them.
    const apply = (): boolean => {
      const source = findTransactionById(sourceId);
      if (!source || source.typeId !== typeId) return false;
      const repeat = Boolean(repeatId);
      const copy = invoiceCopy(source, {
        repeat,
        today: isoDate(),
        newLineId: (i) => `line-${i + 1}-${Date.now().toString(36)}`,
      });
      keepSourceSettingsFor.current = source.counterparty;
      setCopiedFrom({ reference: source.reference, repeat });
      setForm((p) => ({
        ...p,
        ...copy,
        whtRatePct: copy.whtRatePct as WhtRate,
        lineItems: copy.lineItems.map((l) => (liveChart.length > 0 ? normalizeLineAccount(l, typeId, liveChart) : l)),
        details: { ...p.details, ...copy.details },
      }));
      return true;
    };
    if (apply()) return;
    const retry = () => {
      if (apply()) window.removeEventListener(TRANSACTIONS_STORE_EVENT, retry);
    };
    window.addEventListener(TRANSACTIONS_STORE_EVENT, retry);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, retry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, typeId, blueprint.repeatingInvoices]);

  // Write Checks: "Write a replacement" on a cheque void (?reissueOf=<voided cheque id>) opens a
  // new cheque copied from the voided one, dated today with no leaf number (cheque-void-rules.ts).
  useEffect(() => {
    if (mode !== "create" || !blueprint.reissueFromVoid) return;
    const sourceId = new URLSearchParams(window.location.search).get("reissueOf");
    if (!sourceId) return;
    const apply = (): boolean => {
      const source = findTransactionById(sourceId);
      if (!source || source.typeId !== typeId) return false;
      const copy = reissueCopy(source, isoDate(), (i) => `line-${i + 1}-${Date.now().toString(36)}`);
      keepSourceSettingsFor.current = source.counterparty;
      setCopiedFrom({ reference: source.reference, repeat: false });
      setForm((p) => ({
        ...p,
        ...copy,
        whtRatePct: copy.whtRatePct as WhtRate,
        lineItems: copy.lineItems.map((l) => (liveChart.length > 0 ? normalizeLineAccount(l, typeId, liveChart) : l)),
        details: { ...p.details, ...copy.details },
      }));
      return true;
    };
    if (apply()) return;
    const retry = () => {
      if (apply()) window.removeEventListener(TRANSACTIONS_STORE_EVENT, retry);
    };
    window.addEventListener(TRANSACTIONS_STORE_EVENT, retry);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, retry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, typeId, blueprint.reissueFromVoid]);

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
  const company = useCompanyProfile(Boolean(blueprint.receiptSharing || blueprint.creditNotePanel || blueprint.supplierPayment));
  // Undeposited Funds is offered as well (the ledger adds it the first time it is used), but a
  // new receipt never starts on it: that is picked by hand.
  const depositOptions = useMemo(
    () => (blueprint.depositAccountPicker ? withUndepositedFunds(depositAccountOptions(liveChart)) : []),
    [blueprint.depositAccountPicker, liveChart],
  );

  // ---- Bank deposits (deposit-rules.ts) ---------------------------------------------------
  const depositBanks = useMemo(
    () => (blueprint.depositSlip ? depositBankOptions(liveChart) : []),
    [blueprint.depositSlip, liveChart],
  );
  const depositSources = useMemo(
    () => (blueprint.depositSlip ? depositSourceOptions(liveChart) : []),
    [blueprint.depositSlip, liveChart],
  );
  // Saved receipts arrive from the server shortly after a fresh page load: re-read them then.
  const [transactionsVersion, setTransactionsVersion] = useState(0);
  useEffect(() => {
    if (!blueprint.depositSlip) return;
    const bump = () => setTransactionsVersion((v) => v + 1);
    window.addEventListener(TRANSACTIONS_STORE_EVENT, bump);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, bump);
  }, [blueprint.depositSlip]);
  const awaitingDeposit = useMemo(() => {
    if (!blueprint.depositSlip) return [];
    const onSlip = new Set(form.lineItems.flatMap((l) => (l.linkedTxId ? [l.linkedTxId] : [])));
    return moneyAwaitingDeposit(loadTransactions(), depositSources, { depositId: form.id, asOf: form.date }).filter(
      (i) => !onSlip.has(i.txId),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blueprint.depositSlip, depositSources, form.id, form.date, form.lineItems, transactionsVersion, statusBanner]);
  const depositChargesNgn = blueprint.depositSlip ? Number(form.details.bankChargesNgn || 0) || 0 : 0;
  const depositTotals = useMemo(
    () => depositMoney(form.lineItems, depositChargesNgn),
    [form.lineItems, depositChargesNgn],
  );
  const cashCount = useMemo(() => parseCashCount(form.details.cashCount), [form.details.cashCount]);
  // A new deposit starts on the company's first bank account.
  useEffect(() => {
    if (!blueprint.depositSlip || mode !== "create" || depositBanks.length === 0) return;
    setForm((p) => {
      if (p.details.depositAccountCode && depositBanks.some((o) => o.code === p.details.depositAccountCode)) return p;
      const first = depositBanks[0]!;
      return { ...p, counterparty: first.name, details: { ...p.details, depositAccountCode: first.code } };
    });
  }, [blueprint.depositSlip, mode, depositBanks]);
  function addAwaitingToDeposit(items: readonly AwaitingDepositItem[]) {
    setForm((p) => ({
      ...p,
      lineItems: [
        ...withoutBlankDepositLines(p.lineItems),
        ...items.map((item, i) => depositLineFromReceipt(item, `dep-${item.txId}-${Date.now().toString(36)}-${i}`)),
      ],
    }));
  }
  function addManualDepositLine() {
    setForm((p) => {
      // A new item starts in the same account as the last item typed by hand, else Undeposited Funds.
      const last = [...p.lineItems].reverse().find((l) => !l.linkedTxId);
      const sameSource = last ? depositSources.find((o) => last.accountCode.startsWith(`${o.code} `)) : undefined;
      const source = sameSource ?? depositSources.find((o) => /undeposited/i.test(o.name)) ?? depositSources[0];
      return {
        ...p,
        lineItems: [...p.lineItems, manualDepositLine(`dep-line-${p.lineItems.length + 1}-${Date.now().toString(36)}`, source)],
      };
    });
  }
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
    return roundNaira(t.grandTotal - t.whtAmount);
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
            i === existing ? { ...l, quantity: 1, unitPriceNgn: roundNaira(l.unitPriceNgn + amount) } : l,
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
  // Saved transactions arrive from the server after the page opens: re-count stock when they do.
  const [txStoreVersion, setTxStoreVersion] = useState(0);
  useEffect(() => {
    if (!blueprint.liveStockPicker) return;
    const bump = () => setTxStoreVersion((v) => v + 1);
    // They may have arrived between the first render and this listener.
    bump();
    window.addEventListener(TRANSACTIONS_STORE_EVENT, bump);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, bump);
  }, [blueprint.liveStockPicker]);
  const stockOnHand = useMemo(() => {
    if (!blueprint.liveStockPicker) return undefined;
    const items = liveAdminRecords.filter((r) => r.module === "inventory");
    return computeStockOnHand(items, loadTransactions().filter((t) => t.id !== form.id && t.status !== "Draft"));
    // txStoreVersion / statusBanner: re-count when the saved transactions change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blueprint.liveStockPicker, liveAdminRecords, form.id, statusBanner, txStoreVersion]);
  const [confirming, setConfirming] = useState<"void" | "remove" | null>(null);
  const [voidReason, setVoidReason] = useState("");
  // Supplier payments (blueprint.supplierPayment): useSupplierPaymentEditor.ts.
  const supplierPayment = useSupplierPaymentEditor({
    enabled: blueprint.supplierPayment === true,
    mode,
    recordId: form.id,
    reference: form.reference,
    status: form.status,
    date: form.date,
    counterparty: form.counterparty,
    pickedParty: pickedParty ?? null,
    adminRecords: liveAdminRecords,
    paymentMethod: form.paymentMethod,
    details: form.details,
    lineItems: form.lineItems,
    chart: liveChart,
    totals: computedTotals,
    whtRatePct: blueprint.supportsWht ? form.whtRatePct : 0,
    openBills: openDocuments,
    companyName: company.legalName,
    refreshKey: statusBanner,
    paidFor: customerPaidFor,
    updateDetail,
    setPaymentMethod: (method) => setForm((p) => ({ ...p, paymentMethod: method })),
    setLines: (update) => setForm((p) => ({ ...p, lineItems: update(p.lineItems) })),
  });
  // Staff time / expense tickets (blueprint.staffTicket): useStaffTicketEditor.ts.
  const staffTicket = useStaffTicketEditor({
    enabled: blueprint.staffTicket === true,
    mode,
    recordId: form.id,
    status: form.status,
    date: form.date,
    counterparty: form.counterparty,
    counterpartyId: pickedParty?.id,
    paymentMethod: form.paymentMethod,
    details: form.details,
    lineItems: form.lineItems,
    chart: liveChart,
    adminRecords: liveAdminRecords,
    refreshKey: statusBanner,
    updateDetail,
    setPaymentMethod: (method) => setForm((p) => ({ ...p, paymentMethod: method })),
  });
  // Payroll batches (blueprint.payrollBatch): usePayrollBatchEditor.ts.
  const payrollBatch = usePayrollBatchEditor({
    enabled: blueprint.payrollBatch === true,
    mode,
    recordId: form.id,
    reference: form.reference,
    status: form.status,
    date: form.date,
    today: isoDate(),
    name: form.counterparty,
    paymentMethod: form.paymentMethod,
    memo: form.memo,
    details: form.details,
    lineItems: form.lineItems,
    chart: liveChart,
    adminRecords: liveAdminRecords,
    refreshKey: statusBanner,
    setName: (name) => setForm((p) => ({ ...p, counterparty: name })),
    setMemo: (memo) => setForm((p) => ({ ...p, memo })),
    setPaymentMethod: (method) => setForm((p) => ({ ...p, paymentMethod: method })),
    setDetails: (update) =>
      setForm((p) => {
        const next = update(p.details);
        return next === p.details ? p : { ...p, details: next };
      }),
    setLines: (update) =>
      setForm((p) => {
        const next = update(p.lineItems);
        return next === p.lineItems ? p : { ...p, lineItems: next };
      }),
  });
  // Single payslips (blueprint.payslipFromStaff): usePayslipEditor.ts.
  const payslip = usePayslipEditor({
    enabled: blueprint.payslipFromStaff === true,
    mode,
    recordId: form.id,
    status: form.status,
    date: form.date,
    today: isoDate(),
    employeeName: form.counterparty,
    employee: pickedParty?.module === "employees" ? pickedParty : null,
    paymentMethod: form.paymentMethod,
    memo: form.memo,
    details: form.details,
    chart: liveChart,
    adminRecords: liveAdminRecords,
    refreshKey: statusBanner,
    setMemo: (memo) => setForm((p) => ({ ...p, memo })),
    setPaymentMethod: (method) => setForm((p) => ({ ...p, paymentMethod: method })),
    setDetails: (update) =>
      setForm((p) => {
        const next = update(p.details);
        return next === p.details ? p : { ...p, details: next };
      }),
  });
  // General Journals (blueprint.journalEntry): useJournalEditor.ts.
  const journal = useJournalEditor({
    enabled: blueprint.journalEntry === true,
    mode,
    recordId: form.id,
    status: form.status,
    date: form.date,
    title: form.counterparty,
    memo: form.memo,
    details: form.details,
    lineItems: form.lineItems,
    chart: liveChart,
    adminRecords: liveAdminRecords,
    refreshKey: statusBanner,
    setTitle: (title) => setForm((p) => ({ ...p, counterparty: title })),
    setMemo: (memo) => setForm((p) => ({ ...p, memo })),
    setDetails: (update) => setForm((p) => ({ ...p, details: update(p.details) })),
    setLines: (update) => setForm((p) => ({ ...p, lineItems: update(p.lineItems) })),
  });
  // Stock counts (blueprint.stockCount): useStockCountEditor.ts.
  const stockCount = useStockCountEditor({
    enabled: blueprint.stockCount === true,
    mode,
    recordId: form.id,
    status: form.status,
    date: form.date,
    today: isoDate(),
    place: form.counterparty,
    memo: form.memo,
    details: form.details,
    lineItems: form.lineItems,
    adminRecords: liveAdminRecords,
    setMemo: (memo) => setForm((p) => ({ ...p, memo })),
    setDetails: (update) => setForm((p) => ({ ...p, details: update(p.details) })),
    setLines: (update) => setForm((p) => ({ ...p, lineItems: update(p.lineItems) })),
  });
  // Builds (blueprint.buildSheet): useBuildEditor.ts.
  const build = useBuildEditor({
    enabled: blueprint.buildSheet === true,
    mode,
    recordId: form.id,
    status: form.status,
    date: form.date,
    today: isoDate(),
    memo: form.memo,
    details: form.details,
    lineItems: form.lineItems,
    adminRecords: liveAdminRecords,
    chart: liveChart,
    setMemo: (memo) => setForm((p) => ({ ...p, memo })),
    setBuild: (update) =>
      setForm((p) => {
        const next = update({ details: p.details, lineItems: p.lineItems });
        return { ...p, details: next.details, lineItems: next.lineItems };
      }),
  });
  // Payroll, journals, stock counts and builds save, submit and approve the same way (payroll-approval.ts).
  const approvalDoc = blueprint.payrollBatch
    ? payrollBatch
    : blueprint.payslipFromStaff
      ? payslip
      : blueprint.journalEntry
        ? journal
        : blueprint.stockCount
          ? stockCount
          : blueprint.buildSheet
            ? build
            : null;
  const baseReceiptButtons = blueprint.draftPostVoidButtons
    ? blueprint.supplierPayment
      ? supplierPayment.actions
      : blueprint.staffTicket
        ? staffTicket.actions
      : approvalDoc
        ? approvalDoc.actions
      : documentActions(mode, form.status, { lockPosted: blueprint.lockWhenPosted })
    : null;
  // Cheque voids (blueprint.chequeVoid): useChequeVoidEditor.ts.
  const chequeVoid = useChequeVoidEditor({
    enabled: blueprint.chequeVoid === true,
    mode,
    recordId: form.id,
    status: form.status,
    date: form.date,
    today: isoDate(),
    details: form.details,
    refreshKey: statusBanner,
    locked: baseReceiptButtons?.locked === true,
    setDetails: (update) =>
      setForm((p) => {
        const next = update(p.details);
        return next === p.details ? p : { ...p, details: next };
      }),
    setCounterparty: (name) => setForm((p) => (p.counterparty === name ? p : { ...p, counterparty: name })),
    setLines: (lines) => setForm((p) => ({ ...p, lineItems: lines })),
    setDate: (iso) => setForm((p) => ({ ...p, date: iso })),
  });
  // A void of a cheque is undone by writing a replacement, never by voiding the void (only an
  // older void, saved without its cheque, has a Void button).
  const receiptButtons =
    baseReceiptButtons && blueprint.chequeVoid && chequeVoid.linked ? { ...baseReceiptButtons, canVoid: false } : baseReceiptButtons;
  // Cheques and direct payouts (blueprint.checkPayment): useCheckEditor.ts.
  const checkEditor = useCheckEditor({
    enabled: blueprint.checkPayment === true,
    mode,
    recordId: form.id,
    locked: receiptButtons?.locked === true,
    date: form.date,
    counterparty: form.counterparty,
    paymentMethod: form.paymentMethod,
    details: form.details,
    lineItems: form.lineItems,
    chart: liveChart,
    totals: computedTotals,
    refreshKey: statusBanner,
    updateDetail,
    setPaymentMethod: (method) => setForm((p) => ({ ...p, paymentMethod: method })),
  });
  // Account register entries (blueprint.bankRegister): useBankRegisterEditor.ts.
  const bankRegister = useBankRegisterEditor({
    enabled: blueprint.bankRegister === true,
    mode,
    recordId: form.id,
    locked: receiptButtons?.locked === true,
    status: form.status,
    date: form.date,
    counterparty: form.counterparty,
    details: form.details,
    lineItems: form.lineItems,
    chart: liveChart,
    refreshKey: statusBanner,
    setDetails: (update) =>
      setForm((p) => {
        const next = update(p.details);
        return next === p.details ? p : { ...p, details: next };
      }),
    setCounterparty: (name) => setForm((p) => (p.counterparty === name ? p : { ...p, counterparty: name })),
    setLines: (update) =>
      setForm((p) => {
        const next = update(p.lineItems);
        return next === p.lineItems ? p : { ...p, lineItems: next };
      }),
    saveCleared: (date) => void saveClearedOn(date),
  });
  // Supplier payment runs (blueprint.paymentRun): usePaymentRunEditor.ts.
  const paymentRun = usePaymentRunEditor({
    enabled: blueprint.paymentRun === true,
    mode,
    recordId: form.id,
    reference: form.reference,
    status: form.status,
    date: form.date,
    counterparty: form.counterparty,
    paymentMethod: form.paymentMethod,
    paymentMethods: blueprint.paymentMethods,
    details: form.details,
    lineItems: form.lineItems,
    chart: liveChart,
    adminRecords: liveAdminRecords,
    refreshKey: statusBanner,
    updateDetail: (key, value) => setForm((p) => ({ ...p, details: { ...p.details, [key]: value } })),
    setPaymentMethod: (method) => setForm((p) => ({ ...p, paymentMethod: method })),
    setLines: (update) => setForm((p) => ({ ...p, lineItems: update(p.lineItems) })),
  });
  // Purchase request batches (blueprint.requisitionWorkflow): useRequisitionEditor.ts.
  const requisition = useRequisitionEditor({
    enabled: blueprint.requisitionWorkflow === true,
    mode,
    recordId: form.id,
    status: form.status,
    details: form.details,
    lineItems: form.lineItems,
    adminRecords: liveAdminRecords,
    refreshKey: statusBanner,
    buildRecord,
    applySaved: (saved) =>
      setForm((p) => ({ ...p, status: saved.status, reference: saved.reference, details: saved.details ?? p.details })),
    setLines: (update) => setForm((p) => ({ ...p, lineItems: update(p.lineItems) })),
    updateLine,
    removeLine,
    updateDetail,
    defaultAccount: form.lineItems[0]?.accountCode || (blueprint.defaultAccountOptions[0] ?? ""),
    setStatusBanner,
    setErrorBanner,
  });
  // Purchase orders (blueprint.purchaseOrderWorkflow): usePurchaseOrderEditor.ts.
  const purchaseOrder = usePurchaseOrderEditor({
    enabled: blueprint.purchaseOrderWorkflow === true,
    mode,
    recordId: form.id,
    reference: form.reference,
    status: form.status,
    date: form.date,
    dueDate: form.dueDate,
    counterparty: form.counterparty,
    details: form.details,
    lineItems: form.lineItems,
    totalNgn: computedTotals.grandTotal,
    pickedParty,
    adminRecords: liveAdminRecords,
    refreshKey: statusBanner,
    buildRecord,
    applySaved: (saved) =>
      setForm((p) => ({ ...p, status: saved.status, reference: saved.reference, details: saved.details ?? p.details })),
    applyCopy: (copy) =>
      setForm((p) => ({
        ...p,
        ...copy,
        lineItems: copy.lineItems.map((l) => (liveChart.length > 0 ? normalizeLineAccount(l, typeId, liveChart) : l)),
        details: { ...p.details, ...copy.details },
      })),
    updateDetail,
    setDueDate: (iso) => setForm((p) => (p.dueDate === iso ? p : { ...p, dueDate: iso })),
    setStatusBanner,
    setErrorBanner,
  });
  // Bills: "Record bill" on a purchase order (?fromPo=) fills the bill from the order.
  useOrderPrefill({
    enabled: blueprint.prefillFromPurchaseOrder === true,
    mode,
    apply: (prefill) => {
      setForm((p) => ({
        ...p,
        counterparty: prefill.counterparty,
        vatEnabled: prefill.vatEnabled,
        memo: blueprint.goodsReceipt ? `Received against purchase order ${prefill.details.linkedPoNumber}` : prefill.memo,
        lineItems: prefill.lineItems.map((l) => (liveChart.length > 0 ? normalizeLineAccount(l, typeId, liveChart) : l)),
        details: { ...p.details, ...prefill.details },
      }));
      setStatusBanner(`Filled in from ${prefill.details.linkedPoNumber}: what is still to come on the order. Enter the supplier's invoice number and check the amounts.`);
    },
  });
  // Goods receipts (blueprint.goodsReceipt): useGoodsReceiptEditor.ts.
  const goodsReceipt = useGoodsReceiptEditor({
    enabled: blueprint.goodsReceipt === true,
    mode,
    locked: receiptButtons?.locked === true,
    recordId: form.id,
    status: form.status,
    counterparty: form.counterparty,
    date: form.date,
    dueDate: form.dueDate,
    details: form.details,
    lineItems: form.lineItems,
    pickedParty,
    chart: liveChart,
    totals: computedTotals,
    refreshKey: statusBanner,
    updateDetail,
    setPaymentMethod: (label) => setForm((p) => ({ ...p, paymentMethod: label })),
    applyOrder: (prefill) => {
      setForm((p) => ({
        ...p,
        counterparty: prefill.counterparty || p.counterparty,
        memo: p.memo || `Received against purchase order ${prefill.details.linkedPoNumber}`,
        lineItems: prefill.lineItems.map((l) => (liveChart.length > 0 ? normalizeLineAccount(l, typeId, liveChart) : l)),
        details: { ...p.details, ...prefill.details },
      }));
      setStatusBanner(`Filled in from ${prefill.details.linkedPoNumber}: what is still to come on the order. Change the quantities to what arrived.`);
    },
    setLines: (update) => setForm((p) => ({ ...p, lineItems: update(p.lineItems) })),
  });
  // Bills (blueprint.billFromReceipts): goods receipts waiting for their bill (useReceiptBilling.tsx).
  const receiptBilling = useReceiptBilling({
    enabled: blueprint.billFromReceipts === true,
    mode,
    locked: receiptButtons?.locked === true,
    recordId: form.id,
    counterparty: form.counterparty,
    details: form.details,
    lineItems: form.lineItems,
    chart: liveChart,
    refreshKey: statusBanner,
    setCounterparty: (name) => setForm((p) => (p.counterparty.trim() ? p : { ...p, counterparty: name })),
    setLines: (update) => setForm((p) => ({ ...p, lineItems: update(p.lineItems) })),
    setStatusBanner,
  });
  /** VAT and WHT are worked out here (not on a goods receipt waiting for its bill). */
  // A payment run holds WHT back per bill in its own panel (no page-wide WHT controls).
  const documentCarriesTax = (!blueprint.goodsReceipt || goodsReceipt.carriesTax) && !blueprint.paymentRun;
  /** What a repeating or copied document is called ("invoice", "bill"). */
  const repeatNoun = blueprint.documentNoun?.toLowerCase() ?? "invoice";
  /** Bills: what is already owed to the picked supplier, before this bill (bill-rules.ts). */
  const supplierPos = useMemo(() => {
    if (!blueprint.supplierPositionCard || pickedParty?.module !== "vendors") return null;
    return supplierPosition(openDocumentsForParty(pickedParty.name, "payable", form.id), form.date || isoDate());
    // statusBanner: re-read after a save
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blueprint.supplierPositionCard, pickedParty, form.id, form.date, statusBanner]);
  /** Bills: what is still to pay on this posted bill (0 when paid, a draft or voided). */
  const billOutstandingNgn = useMemo(() => {
    if (!blueprint.payNowLink || mode !== "edit" || form.status === "Draft" || form.status === "Voided") return 0;
    return openDocumentsForParty(form.counterparty, "payable").find((d) => d.txId === form.id)?.outstandingNgn ?? 0;
    // statusBanner: re-read after a save
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blueprint.payNowLink, mode, form.status, form.counterparty, form.id, statusBanner]);
  /** Files kept with the saved document (a bill's supplier invoice). */
  const documentFiles = useRecordAttachments({
    enabled: Boolean(blueprint.documentAttachments),
    saved: mode === "edit",
    recordId: form.id,
    refreshKey: statusBanner,
  });
  /** Bills: WHT at double the rate (no supplier TIN), and lines with rates of their own. */
  const whtDoubled = blueprint.whtDoubleWithoutTin === true && isWhtDoubled(form.details);
  /** The one WHT rate the lines use (null when they differ), so the totals name the real rate. */
  const whtLineRate = blueprint.lineWhtRates
    ? commonWhtRate(
        form.lineItems.filter((l) => l.unitPriceNgn > 0).map((l) => l.whtRatePct),
        form.whtRatePct,
      )
    : form.whtRatePct;
  const whtMixed = blueprint.lineWhtRates === true && whtLineRate === null;
  /** The buttons of a document with its own workflow (purchase requests, purchase orders). */
  const workflow = blueprint.requisitionWorkflow ? requisition : blueprint.purchaseOrderWorkflow ? purchaseOrder : null;
  /** A posted document that can't be changed (void it, or copy it to a new one). */
  // A supplier payment carries VAT only on items bought on it (a bill already carried its own),
  // so the VAT switch shows once there is an item (or VAT was switched on before).
  // A staff ticket's input VAT is a Full-mode choice (only from a VAT invoice in the company's name).
  const vatSwitchWanted =
    (!blueprint.supplierPayment || form.vatEnabled || form.lineItems.some((l) => l.entryKind === "manual-item")) &&
    (!blueprint.staffTicket || isFullMode || form.vatEnabled);
  const isLocked = receiptButtons?.locked === true || requisition.locked || purchaseOrder.locked || paymentRun.locked;
  const documentNoun = blueprint.documentNoun ?? "Receipt";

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
        vatApplicable: blueprint.newLineVat ?? prev.vatEnabled,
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
        : liveChart.length > 0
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
    // Choices typed boxes can offer (a purchase order's delivery addresses).
    const suggestions = (purchaseOrder.fieldSuggestions as Record<string, readonly string[]>)[field.key] ?? [];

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
            {(() => {
              const options = (purchaseOrder.fieldOptions as Record<string, readonly string[]>)[field.key] ?? field.options ?? [];
              // A saved value the list doesn't offer (a supplier's own terms) is shown, not swapped
              // for the first choice.
              return value && !options.includes(value) ? [...options, value] : options;
            })().map((opt) => (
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
            list={suggestions.length > 0 ? `${fieldId}-choices` : undefined}
            className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink"
          />
        )}
        {suggestions.length > 0 && (
          <datalist id={`${fieldId}-choices`}>
            {suggestions.map((choice) => (
              <option key={choice} value={choice} />
            ))}
          </datalist>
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
  const hasDueDate =
    !blueprint.dueDateFromField &&
    (CUSTOMER_DEFAULT_TYPES.has(typeId) || VENDOR_DEFAULT_TYPES.has(typeId) || blueprint.dueDateFromTerms === true);

  // Stock sold on this document beyond what is on hand (opening quantity plus posted movements).
  const stockShortfalls = useMemo(() => {
    // A supplier payment buys stock, so it can't be short (it only shows what is on hand).
    if ((!CUSTOMER_DEFAULT_TYPES.has(typeId) && !blueprint.liveStockPicker) || NON_POSTING_TYPES.has(typeId) || blueprint.supplierPayment) return [];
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
  }, [typeId, blueprint.liveStockPicker, blueprint.supplierPayment, liveAdminRecords, form.lineItems, form.id]);

  // What this document will post, by the ledger's own rules (shown on the Tax & Accounting tab).
  const journalPreview = useMemo(() => {
    // One-page form: worked out ahead, so it is ready (never a stale "nothing to post") when opened.
    const previewShown = blueprint.singlePageFull ? true : activeFullTab === "accounting";
    // A goods receipt also shows it, folded, under the Simple totals (blueprint.goodsReceipt).
    const simplePreview =
      (blueprint.goodsReceipt === true || blueprint.paymentRun === true || (approvalDoc !== null && !blueprint.journalEntry)) && !isFullMode;
    if (!simplePreview && (!previewShown || !isFullMode)) return null;
    if (NON_POSTING_TYPES.has(typeId)) return null;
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
      // How a credit is given (refund or off the balance) decides the account it posts to.
      paymentMethod: form.paymentMethod,
    });
  }, [activeFullTab, isFullMode, form, typeId, meta.refPrefix, blueprint.supportsVat, blueprint.supportsWht, computedTotals.vatAmount, computedTotals.grandTotal]);

  /** What stops this document being saved: missing party or lines, a zero quantity, a bad expiry. */
  function documentSaveIssue(status: TransactionStatus = form.status): string | null {
    // Goods receipts list every problem at once (goods-receipt-rules.ts).
    if (blueprint.goodsReceipt) {
      const issue = goodsReceipt.saveIssue(status);
      if (issue) return issue;
    }
    if (blueprint.billFromReceipts && status !== "Draft") {
      const issue = receiptBilling.saveIssue();
      if (issue) return issue;
    }
    if (blueprint.chequeVoid) {
      const issue = chequeVoid.saveIssue(status);
      if (issue) return issue;
    }
    if (!form.date) return `Enter the ${(blueprint.dateLabel ?? "posting date").toLowerCase()}.`;
    // Staff tickets list every problem at once, before anything is sent (staff-ticket-rules.ts).
    if (blueprint.staffTicket) {
      const issues = staffTicket.saveIssues(status);
      if (issues.length === 1) return issues[0]!;
      if (issues.length > 1) return `Fix these ${issues.length} things first: ${issues.map((m, i) => `(${i + 1}) ${m}`).join(" ")}`;
    }
    if (approvalDoc) {
      const issues = approvalDoc.saveIssues(status);
      if (issues.length === 1) return issues[0]!;
      if (issues.length > 1) return `Fix these ${issues.length} things first: ${issues.map((m, i) => `(${i + 1}) ${m}`).join(" ")}`;
    }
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
    if (blueprint.supplierPayment) {
      const issue = supplierPayment.saveIssue(status);
      if (issue) return issue;
    }
    if (blueprint.depositSlip) {
      const issue = depositSaveIssue({
        status,
        bankCode: form.details.depositAccountCode ?? "",
        lines: form.lineItems,
        chargesNgn: depositChargesNgn,
      });
      if (issue) return issue;
    }
    if (blueprint.editorLayout === "line-items") {
      const zeroQty = form.lineItems.findIndex((l) => l.unitPriceNgn > 0 && !(l.quantity > 0));
      if (zeroQty >= 0) return `Line ${zeroQty + 1} has a price but no quantity. Enter a quantity above zero.`;
    }
    const requisitionIssue = requisition.saveIssue(form.counterparty, form.lineItems);
    if (requisitionIssue) return requisitionIssue;
    const orderIssue = purchaseOrder.saveIssue();
    if (orderIssue) return orderIssue;
    // A goods receipt checks its own (a draft needs only the supplier and date: goods-receipt-rules.ts).
    if (blueprint.requireCounterpartyAndLines && !(blueprint.goodsReceipt && status === "Draft")) {
      if (!form.counterparty.trim()) return `Pick the ${blueprint.counterpartyLabel.toLowerCase()} this is for.`;
      if (computedTotals.subtotal <= 0) return "Add at least one line with a quantity and a price.";
    }
    if (blueprint.checkPayment) {
      const issue = checkEditor.saveIssue(status);
      if (issue) return issue;
    }
    if (blueprint.bankRegister) {
      const issue = bankRegister.saveIssue(status);
      if (issue) return issue;
    }
    // A VAT invoice must describe what was supplied on every charged line.
    if (blueprint.requireRegisteredCounterparty) {
      const noDescription = form.lineItems.findIndex(
        (l) => l.selected !== false && l.unitPriceNgn > 0 && !l.description.trim(),
      );
      if (noDescription >= 0) {
        return `Line ${noDescription + 1} needs a description of ${blueprint.lineDescriptionPrompt ?? "what is being sold"}.`;
      }
    }
    // A receivable is owed by a customer account, so a new invoice needs a customer from Admin.
    if (blueprint.requireRegisteredCounterparty && mode === "create" && form.counterparty.trim() && !pickedParty) {
      return `"${form.counterparty.trim()}" isn't a ${blueprint.counterpartyLabel.toLowerCase()} in Admin. Pick one from the list, or add them in Admin first.`;
    }
    if (blueprint.overdueInvoiceCharges) {
      const issue = chargeSettingsIssue(chargeBasisOf(form.paymentMethod), form.details);
      if (issue) return issue;
    }
    if (blueprint.creditNotePanel && status !== "Draft" && status !== "Voided") {
      const all = loadTransactions();
      const invoiceId = form.details.originalInvoiceId;
      const invoice = invoiceId ? all.find((t) => t.id === invoiceId) : undefined;
      const open = invoice ? openDocumentsForParty(invoice.counterparty, "receivable", form.id) : [];
      const issue = creditMemoSaveIssue({
        paymentMethod: form.paymentMethod,
        totalNgn: computedTotals.grandTotal,
        lines: form.lineItems,
        ...(invoice
          ? {
              invoice: {
                reference: invoice.reference,
                outstandingNgn: open.find((d) => d.txId === invoice.id)?.outstandingNgn ?? 0,
                lineItems: invoice.lineItems,
              },
              credited: creditedQuantities(invoice.id, all, form.id),
            }
          : {}),
        refundAccountCode: form.details.refundAccountCode,
        creditOnAccountNgn: creditOnAccount(creditNoteCustomerBalance),
      });
      if (issue) return issue;
    }
    if (blueprint.supplierCreditPanel && status !== "Draft" && status !== "Voided") {
      const all = loadTransactions();
      const billId = form.details.originalBillId;
      const bill = billId ? all.find((t) => t.id === billId) : undefined;
      const open = bill ? openDocumentsForParty(bill.counterparty, "payable", form.id) : [];
      const stockItems = liveAdminRecords.filter((r) => r.module === "inventory" && isTrackedStockItem(r));
      const issue = supplierCreditSaveIssue({
        paymentMethod: form.paymentMethod,
        netNgn: Math.round((computedTotals.grandTotal - computedTotals.whtAmount) * 100) / 100,
        lines: form.lineItems,
        ...(bill
          ? {
              bill: {
                reference: bill.reference,
                outstandingNgn: open.find((d) => d.txId === bill.id)?.outstandingNgn ?? 0,
                lineItems: bill.lineItems,
              },
              credited: creditedBillQuantities(bill.id, all, form.id),
            }
          : {}),
        refundAccountCode: form.details.refundAccountCode,
        stockIssue: stockReturnIssue(
          form.lineItems,
          computeStockOnHand(stockItems, all.filter((t) => t.id !== form.id)),
          new Map(stockItems.map((i) => [i.id, i.name])),
        ),
      });
      if (issue) return issue;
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
  // Repeating invoices: when the next one is due, and whether it has been raised already.
  const nextRepeat =
    blueprint.repeatingInvoices && mode === "edit" && form.status !== "Draft" && form.status !== "Voided"
      ? nextRepeatDate(form.date, form.details.repeatEvery)
      : null;
  const nextInvoice = useMemo(
    () => (nextRepeat ? repeatedInvoiceOf(form.id, loadTransactions()) : undefined),
    // statusBanner: re-read after a save
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nextRepeat, form.id, statusBanner],
  );

  /** Email a saved, posted invoice to the customer's billing email. */
  async function emailSavedInvoice() {
    setErrorBanner(null);
    setSaving(true);
    const sent = await emailInvoiceToCustomer(form.id);
    setSaving(false);
    if (sent.ok) setStatusBanner(`Emailed ${form.reference} to ${sent.sentTo}.`);
    else setErrorBanner(`The email wasn't sent: ${sent.message}`);
  }

  /**
   * "Dr account · Cr account" from what the record posts in this company's chart (the first debit
   * and credit lines), or null when it doesn't post (draft, voided, nothing to post).
   */
  function glAccountsLabel(status: TransactionStatus): string | null {
    if (NON_POSTING_TYPES.has(typeId) || blueprint.journalEntry) return null;
    const rows = draftJournalPreview({
      id: form.id,
      typeId,
      reference: form.reference.trim() || meta.refPrefix,
      counterparty: form.counterparty,
      date: form.date,
      status,
      vatEnabled: blueprint.supportsVat && form.vatEnabled,
      vatAmountNgn: computedTotals.vatAmount,
      amountNgn: computedTotals.grandTotal,
      whtRatePct: blueprint.supportsWht ? form.whtRatePct : 0,
      lineItems: form.lineItems,
      details: form.details,
      // How a credit is given (refund or off the balance) decides the account it posts to.
      paymentMethod: form.paymentMethod,
    });
    const debit = rows?.find((r) => r.debit > 0)?.account;
    const credit = rows?.find((r) => r.credit > 0)?.account;
    return debit && credit ? `${debit} · ${credit}` : null;
  }

  /** The record as it would be saved now (also what the print preview shows). */
  function buildRecord(status: TransactionStatus, detailsOverride?: Readonly<Record<string, string>>): TransactionRecord {
    // A receipt for cash sales only can be for a walk-in customer.
    const cleanCounterparty =
      form.counterparty.trim() ||
      (blueprint.paymentAllocation
        ? "Walk-in customer"
        : blueprint.paymentRun
          ? "Supplier payment run"
          : blueprint.journalEntry
            ? UNTITLED_JOURNAL
          : blueprint.stockCount
            ? UNNAMED_PLACE
          : blueprint.buildSheet
            ? build.recordName
          : // "Register Entry", not "Register Entry Entry".
            /\bentry$/i.test(meta.singularLabel)
            ? meta.singularLabel
            : `${meta.singularLabel} Entry`);

    return {
      id: form.id,
      typeId,
      reference: form.reference.trim() || `${meta.refPrefix}NEW`,
      counterparty: cleanCounterparty,
      // Link to the Admin record by ID so a later rename keeps this transaction attached.
      counterpartyId: blueprint.journalEntry || blueprint.stockCount || blueprint.buildSheet
        ? undefined
        : findCounterpartyRecord(liveAdminRecords, targetCounterpartyModule, cleanCounterparty)?.id,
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
      bankOrGlAccount: glAccountsLabel(status) ?? `${blueprint.defaultDebitAccount} · ${blueprint.defaultCreditAccount}`,
      // A supplier payment keeps only a note someone typed (no stock text).
      memo:
        form.memo.trim() ||
        (blueprint.supplierPayment || blueprint.checkPayment || blueprint.chequeVoid || approvalDoc ? "" : `${meta.singularLabel} recorded in NairaBooks`),
      lineItems: blueprint.paymentAllocation
        ? withoutBlankLines(form.lineItems)
        : blueprint.supplierPayment
          ? withoutBlankPaymentLines(form.lineItems)
          : blueprint.journalEntry
            ? savedJournalLines(form.lineItems)
          : blueprint.depositSlip
            ? withoutBlankDepositLines(form.lineItems)
            : form.lineItems,
      details:
        detailsOverride ??
        (blueprint.supplierPayment
          ? supplierPayment.savedDetails(form.details)
          : blueprint.checkPayment
            ? checkEditor.savedDetails(form.details)
          : blueprint.chequeVoid
            ? chequeVoid.savedDetails(form.details)
          : blueprint.bankRegister
            ? bankRegister.savedDetails(form.details)
          : blueprint.paymentAllocation || blueprint.depositSlip
            ? receiptDetails(form.details)
            : form.details),
    };
  }

  /** Receipt details as saved: empty boxes left out, amounts as plain numbers. */
  function receiptDetails(details: Readonly<Record<string, string>>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(details)) if (v !== "" && v !== "0") out[k] = v;
    return out;
  }

  /** Void a posted receipt or invoice: it stays in the list marked Voided and its entry is reversed. */
  async function voidDocument() {
    setErrorBanner(null);
    // An invoice a receipt has paid is voided after that receipt, so no money is left unapplied.
    const blocker = blueprint.invoiceActions
      ? invoiceVoidBlocker(form.id, loadTransactions())
      : blueprint.goodsReceipt
        ? goodsReceipt.voidBlocker()
        : blueprint.voidBlockedByPayments
          ? billVoidBlocker(form.id, loadTransactions())
          : blueprint.supplierPayment
            ? supplierPayment.voidBlocker()
            : blueprint.staffTicket
              ? staffTicket.voidBlocker()
              : blueprint.buildSheet
                ? build.voidBlocker()
                : null;
    if (blocker) {
      setConfirming(null);
      setErrorBanner(blocker);
      return;
    }
    const reason = voidReason.trim();
    if (blueprint.voidNeedsReason && reason.length < 3) {
      setErrorBanner("Type why it is being voided first.");
      return;
    }
    const record = buildRecord("Voided");
    const voided: TransactionRecord = {
      ...record,
      details: { ...record.details, voidedOn: isoDate(), ...(reason ? { voidReason: reason } : {}) },
    };
    setSaving(true);
    const result = await postToLedger(voided);
    setSaving(false);
    setConfirming(null);
    if (!result) return;
    setForm((p) => ({ ...p, status: "Voided", details: voided.details ?? p.details }));
    const journalVoid = blueprint.journalEntry ? await journal.afterVoid(result, reason) : null;
    if (journalVoid?.error) setErrorBanner(journalVoid.error);
    // Staff tickets billed on a voided invoice can be billed again.
    if (blueprint.lineKinds) {
      for (const ticket of ticketBillingUpdates(loadTransactions(), result)) upsertTransaction(ticket);
    }
    setStatusBanner(
      `Voided ${result.reference}. Its ledger entry was reversed; the ${documentNoun.toLowerCase()} stays in the list marked Voided, so the number isn't reused.${journalVoid?.note ?? ""}`,
    );
  }

  async function emailRemittance() {
    setErrorBanner(null);
    setSaving(true);
    const sent = await emailRemittanceToSupplier(form.id);
    setSaving(false);
    if (sent.ok) setStatusBanner(`Emailed the remittance advice for ${form.reference} to ${sent.sentTo}.`);
    else setErrorBanner(`The remittance advice wasn't emailed: ${sent.message}`);
  }

  async function emailSavedPayslip() {
    setErrorBanner(null);
    setSaving(true);
    const sent = await emailPayslipToEmployee(form.id);
    setSaving(false);
    if (sent.ok) setStatusBanner(`Emailed payslip ${form.reference} to ${sent.sentTo}.`);
    else setErrorBanner(`The payslip wasn't emailed: ${sent.message}`);
  }

  async function emailSavedReceipt() {
    setErrorBanner(null);
    setSaving(true);
    const sent = await emailReceiptToCustomer(form.id);
    setSaving(false);
    if (sent.ok) setStatusBanner(`Emailed receipt ${form.reference} to ${sent.sentTo}.`);
    else setErrorBanner(`The receipt wasn't emailed: ${sent.message}`);
  }

  // A posted credit note can be sent on WhatsApp to the customer's phone (Admin → Customers).
  const creditNoteWhatsAppUrl =
    blueprint.creditNotePanel && mode === "edit" && form.status !== "Draft" && form.status !== "Voided" && pickedParty?.module === "customers"
      ? whatsAppReceiptUrl(
          pickedParty.details?.phone1,
          creditNoteShareText({
            companyName: company.legalName,
            reference: form.reference,
            date: form.date,
            customer: pickedParty.name,
            totalNgn: computedTotals.grandTotal,
            paymentMethod: form.paymentMethod,
            invoiceRef: form.details.originalInvoiceId
              ? loadTransactions().find((t) => t.id === form.details.originalInvoiceId)?.reference
              : undefined,
          }),
        )
      : null;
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
   * A posted register entry was seen on (or taken off) the bank statement: only its cleared date
   * changes, so the ledger keeps the same entry (the server re-posts nothing when it is unchanged).
   */
  async function saveClearedOn(date: string | null) {
    setErrorBanner(null);
    const details = withClearedOn(form.details, date);
    setSaving(true);
    const saved = await postToLedger(buildRecord(form.status, bankRegister.savedDetails(details)));
    setSaving(false);
    if (!saved) return;
    setForm((p) => ({ ...p, details }));
    setStatusBanner(date ? `${saved.reference} marked as cleared on ${date}.` : `${saved.reference} marked as not cleared.`);
  }

  /**
   * Save the document. `options.status` saves it with that status instead of the one picked
   * (Save as Draft, Post Invoice); `options.email` emails a posted invoice to the customer after.
   */
  async function handleSave(
    saveAndNew = false,
    options: {
      readonly status?: TransactionStatus;
      readonly email?: boolean;
      readonly runAction?: RunAction;
      /** Staff tickets: submit for approval, approve, or send back to draft. */
      readonly ticketAction?: TicketSaveAction;
      /** Payroll batches: submit for approval, approve, or send back to draft. */
      readonly payrollAction?: PayrollSaveAction;
    } = {},
  ) {
    setErrorBanner(null);

    // Voiding a cheque is tidying up, not new business: a payee made inactive since is fine.
    if (mode === "create" && pickedParty && !blueprint.chequeVoid && !canTransactWith(pickedParty, typeId)) {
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

    // Payment runs check what each button needs (payment-run-rules.ts).
    if (blueprint.paymentRun && options.runAction) {
      const runIssue = paymentRun.saveIssue(options.runAction);
      if (runIssue) {
        setErrorBanner(runIssue);
        return;
      }
      options = { ...options, status: runSaveTarget(options.runAction).status };
    }

    const documentIssue = documentSaveIssue(options.status ?? form.status);
    if (documentIssue) {
      setErrorBanner(documentIssue);
      return;
    }

    const jobIssue = transactionJobIssue(
      { typeId, counterpartyId: pickedParty?.id, details: form.details, lineItems: form.lineItems },
      liveAdminRecords,
    );
    if (jobIssue) {
      setErrorBanner(jobIssue);
      return;
    }

    if (budgetBlock) {
      setErrorBanner(budgetBlock.message);
      return;
    }

    // Saving changes to an approved purchase request sends it back for approval.
    const requisitionSave = requisition.prepareSave(options.status);
    const savedRecord = buildRecord(requisitionSave.status ?? options.status ?? form.status, requisitionSave.details);

    // Saved once the server has accepted it (postToLedger), so a rejected document leaves no
    // half-saved record or used-up number behind.
    setSaving(true);
    // Purchase orders: "Issue" asks the server first (approval limit); the order is saved as
    // issued, or as waiting for approval.
    const orderSave = await purchaseOrder.prepareSave(savedRecord, options.status);
    if (orderSave.error) {
      setSaving(false);
      setErrorBanner(orderSave.error);
      return;
    }
    // Payment runs: scheduling, approving and paying ask the server first (approval limit).
    const runSave =
      blueprint.paymentRun && options.runAction ? await paymentRun.prepareSave(savedRecord, options.runAction) : {};
    if (runSave.error) {
      setSaving(false);
      setErrorBanner(runSave.error);
      return;
    }
    // Supplier payments: posting asks the server first (approval limit); above it the payment is
    // saved waiting for approval and posts nothing.
    // Payroll batches and payslips: posting asks the server first too (nobody paid twice, approval limit).
    const payrollSave: PreparedPayrollSave = approvalDoc ? await approvalDoc.prepareSave(savedRecord, options.payrollAction) : {};
    const paySave = blueprint.supplierPayment
      ? await supplierPayment.prepareSave(orderSave.record ?? runSave.record ?? savedRecord)
      : blueprint.staffTicket
        ? await staffTicket.prepareSave(savedRecord, options.ticketAction)
        : approvalDoc
          ? payrollSave
          : {};
    if (paySave.error) {
      setSaving(false);
      setErrorBanner(paySave.error);
      return;
    }
    let finalRecord = await postToLedger(paySave.record ?? orderSave.record ?? runSave.record ?? savedRecord);
    // A journal set to reverse on a later date: the opposite entry is posted with it.
    let journalNote = "";
    let journalError = "";
    if (finalRecord && blueprint.journalEntry) {
      const after = await journal.afterPost(finalRecord);
      finalRecord = after.record;
      journalNote = after.note;
      journalError = after.error ?? "";
    }
    setSaving(false);
    if (!finalRecord) return; // stay on the form so the error can be read and fixed
    const savedId = finalRecord.id;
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
    // A posted cheque void: the cheque itself is now Voided, linked back to this void.
    if (blueprint.chequeVoid) {
      chequeVoid.afterPost(finalRecord);
      if (finalRecord.details !== form.details) setForm((p) => ({ ...p, details: finalRecord.details ?? p.details }));
    }
    if (options.status) setForm((p) => ({ ...p, status: options.status! }));
    if (requisitionSave.status) {
      setForm((p) => ({ ...p, status: requisitionSave.status!, details: requisitionSave.details ?? p.details }));
    }
    if (orderSave.record || runSave.record || paySave.record) {
      setForm((p) => ({ ...p, status: finalRecord.status, details: finalRecord.details ?? p.details }));
    }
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

    // A cheque reports what left the bank (after WHT, with charges), not the gross.
    const amountText = blueprint.checkPayment
      ? `${formatNaira(checkEditor.money.fromBankNgn)} from the bank`
      : blueprint.payslipFromStaff
        ? `${formatNaira(payslip.slip.netPay)} from the bank`
        : formatNaira(finalRecord.amountNgn);
    if (saveAndNew && mode === "create") {
      setStatusBanner(
        payrollSave.banner
          ? `${payrollSave.banner.replace(savedRecord.reference, finalRecord.reference)}${numberNote}`
          : `${finalRecord.status === "Draft" || NON_POSTING_TYPES.has(typeId) ? "Saved" : "Posted"} ${finalRecord.reference} (${amountText}) — ready for your next ${meta.singularLabel}.${numberNote}${journalNote}${emailNote}`,
      );
      if (journalError) setErrorBanner(journalError);
      const fresh = createInitialFormState(typeId, "create");
      setForm({
        ...fresh,
        lineItems: blueprint.journalEntry || blueprint.stockCount || blueprint.buildSheet ? fresh.lineItems : fresh.lineItems.map((l) => normalizeLineAccount(l, typeId, liveChart)),
      });
      return;
    }

    setStatusBanner(
      (payrollSave.banner?.replace(savedRecord.reference, finalRecord.reference) ??
        saveOutcomeMessage({
          mode,
          previousStatus: form.status,
          status: finalRecord.status,
          reference: finalRecord.reference,
          counterparty: finalRecord.counterparty,
          amountText,
          posts: !NON_POSTING_TYPES.has(typeId),
        })) +
        numberNote +
        (orderSave.note ?? "") +
        (runSave.note ?? "") +
        (paySave.note ?? "") +
        journalNote +
        emailNote,
    );

    if (journalError) {
      setErrorBanner(journalError);
      return;
    }
    // Stay on the page when the email failed, so the message can be read.
    if (options.email && !emailNote) return;
    if (onNavigateBack && !saveAndNew) {
      // A new goods receipt opens as saved (its bill, attachments and Void are there); the
      // buttons stay off until then, so it can't be posted twice.
      const openSaved =
        (blueprint.goodsReceipt === true || blueprint.openSavedAfterCreate === true || blueprint.paymentRun === true) &&
        mode === "create";
      if (openSaved) setSaving(true);
      window.setTimeout(() => {
        onNavigateBack(openSaved ? `/transactions/${typeId}/${encodeURIComponent(savedId)}` : backHref);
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
        // A cheque void: the voucher that took the cheque out of the books is kept on the void.
        const reversal = typeof data.reversalVoucherNumber === "string" ? data.reversalVoucherNumber : "";
        const saved: TransactionRecord = {
          ...rest,
          reference: issued,
          isPostedToLedger: false,
          ...(reversal ? { details: { ...rest.details, reversalVoucherNumber: reversal } } : {}),
        };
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

  async function handleDeleteOrVoid() {
    if (mode !== "edit") return;
    setErrorBanner(null);
    // The server reverses any ledger entry first; the record goes from this device only after
    // that, so a failed removal never leaves an entry in the books with no document behind it.
    if (typeof window !== "undefined") {
      setSaving(true);
      try {
        const res = await fetch(`/api/transactions?id=${encodeURIComponent(form.id)}`, { method: "DELETE" });
        if (!res.ok && res.status !== 404) {
          const data = (await res.json().catch(() => null)) as { message?: unknown } | null;
          const why = data && typeof data.message === "string" ? data.message : `HTTP ${res.status}`;
          setErrorBanner(`${form.reference} wasn't removed: ${why}`);
          return;
        }
      } catch {
        setErrorBanner(`${form.reference} wasn't removed: the server couldn't be reached. Try again when you are back online.`);
        return;
      } finally {
        setSaving(false);
      }
    }
    deleteTransaction(form.id);
    // Tickets billed on a removed invoice can be billed again.
    if (blueprint.lineKinds) {
      for (const ticket of ticketBillingUpdates(loadTransactions(), { ...form, lineItems: form.lineItems }, true)) {
        upsertTransaction(ticket);
      }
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
          {/* A saved method that isn't one of today's options stays listed, so a re-save keeps it. */}
          {(form.paymentMethod && !blueprint.paymentMethods.includes(form.paymentMethod)
            ? [...blueprint.paymentMethods, form.paymentMethod]
            : blueprint.paymentMethods
          ).map((pm) => (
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
    JOB_TAGGABLE_TYPES.has(typeId) &&
    // Journals pick a job on each line instead.
    !blueprint.journalEntry &&
    (jobChoices.length > 0 || form.details.jobId) &&
    !(blueprint.jobPickerFullOnly && !isFullMode) ? (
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
              : (blueprint.jobPickerNote ?? "Its revenue and costs count toward this job's profit.")}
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
  const showStatusPicker =
    (!blueprint.singlePageFull || mode === "edit") &&
    !blueprint.draftPostVoidButtons &&
    !blueprint.requisitionWorkflow &&
    !blueprint.purchaseOrderWorkflow &&
    !blueprint.paymentRun;

  const accountingPreview = (NON_POSTING_TYPES.has(typeId) ? (
                    <div className="rounded-2xl bg-surfaceAlt p-4" data-testid="non-posting-preview">
                      <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                        <Sparkles className="h-4 w-4" aria-hidden="true" />
                        <span>Ledger impact: none</span>
                      </div>
                      <p className="mt-1 text-xs text-mutedInk">
                        This document doesn&apos;t post to the books, change a customer&apos;s or supplier&apos;s balance or move stock.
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
                      <span>{blueprint.journalPreviewTitle ?? "Automatic Double-Entry Impact Preview"}</span>
                    </div>
                    {journalPreview === null ? (
                      <p className="mt-2 text-xs text-mutedInk">
                        {isLegacyDeposit({ typeId, details: form.details })
                          ? "This deposit was saved before deposits posted to the books, so it is kept as history and has no ledger entry."
                          : form.status === "Draft" || form.status === "Voided"
                          ? `${form.status} documents don't post to the ledger.`
                          : blueprint.depositSlip
                            ? "Nothing to post yet: add an item being banked."
                            : blueprint.payslipFromStaff
                            ? payslip.previewNote
                            : blueprint.stockCount
                            ? stockCount.previewNote
                            : blueprint.buildSheet
                            ? build.previewNote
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

  // Finance charges: the customer's overdue invoices, charged on the late-fee policy.
  const chargePolicy = useMemo(
    () => (blueprint.overdueInvoiceCharges ? lateFeePolicy(peekCompanySettings()) : null),
    [blueprint.overdueInvoiceCharges],
  );
  const chargeCustomerBalance = useMemo(() => {
    if (!blueprint.overdueInvoiceCharges || pickedParty?.module !== "customers") return null;
    return livePartyBalance(pickedParty, loadTransactions().filter((t) => t.id !== form.id)) ?? 0;
    // statusBanner: re-read after a save
  }, [blueprint.overdueInvoiceCharges, pickedParty, form.id, statusBanner]);
  // Credit notes: the customer's balance without this note, and where a refund can come from.
  const creditNoteCustomerBalance = useMemo(() => {
    if (!blueprint.creditNotePanel || pickedParty?.module !== "customers") return null;
    return livePartyBalance(pickedParty, loadTransactions().filter((t) => t.id !== form.id)) ?? 0;
    // statusBanner: re-read after a save
  }, [blueprint.creditNotePanel, pickedParty, form.id, statusBanner]);
  const refundAccountOptions = useMemo(
    () => (blueprint.creditNotePanel || blueprint.supplierCreditPanel ? depositAccountOptions(liveChart) : []),
    [blueprint.creditNotePanel, blueprint.supplierCreditPanel, liveChart],
  );
  // Supplier credits: what you owe the supplier without this credit (negative: they owe you).
  const supplierCreditBalance = useMemo(() => {
    if (!blueprint.supplierCreditPanel || pickedParty?.module !== "vendors") return null;
    return livePartyBalance(pickedParty, loadTransactions().filter((t) => t.id !== form.id)) ?? 0;
    // statusBanner: re-read after a save
  }, [blueprint.supplierCreditPanel, pickedParty, form.id, statusBanner]);
  /** Switching to or from a refund of credit swaps the goods lines for one refund line. */
  function setCreditMethod(method: string) {
    setForm((prev) => {
      const wasRefundOfCredit = creditMemoKind(prev.paymentMethod) === "refund-credit";
      const isRefundOfCredit = creditMemoKind(method) === "refund-credit";
      if (wasRefundOfCredit === isRefundOfCredit) return { ...prev, paymentMethod: method };
      if (isRefundOfCredit) {
        return {
          ...prev,
          paymentMethod: method,
          vatEnabled: false,
          lineItems: [refundOfCreditLine(0)],
          details: { ...prev.details, originalInvoiceId: "" },
        };
      }
      const fresh = createInitialFormState(typeId, "create");
      return {
        ...prev,
        paymentMethod: method,
        vatEnabled: blueprint.defaultVatEnabled,
        lineItems: fresh.lineItems.map((l) => normalizeLineAccount(l, typeId, liveChart)),
      };
    });
  }
  /** Charge lines replace the blank line a new document starts with. */
  function addChargeLines(lines: readonly TransactionLineItem[]) {
    setForm((prev) => ({ ...prev, lineItems: [...prev.lineItems.filter((l) => !isBlankLine(l)), ...lines] }));
  }
  const chargePanel =
    blueprint.overdueInvoiceCharges && chargePolicy ? (
      <OverdueInvoicesPanel
        chargeId={form.id}
        customerName={pickedParty?.module === "customers" ? pickedParty.name : form.counterparty.trim()}
        asOf={form.date}
        balanceNgn={chargeCustomerBalance}
        basis={chargeBasisOf(form.paymentMethod)}
        rateText={form.details.chargeRatePct ?? ""}
        flatFeeText={form.details.flatFeeNgn ?? ""}
        policy={chargePolicy}
        alreadyOnCharge={form.lineItems.flatMap((l) => (l.chargedOnTxId ? [l.chargedOnTxId] : []))}
        accountCode={usualLineAccount}
        disabled={isLocked}
        onBasisChange={(basis) => setForm((p) => ({ ...p, paymentMethod: CHARGE_BASIS_LABELS[basis] }))}
        onRateChange={(text) => updateDetail("chargeRatePct", text)}
        onFlatFeeChange={(text) => updateDetail("flatFeeNgn", text)}
        onAdd={addChargeLines}
      />
    ) : null;

  // Credit notes: how the credit is given, the invoice it is for, and the refund account.
  const creditPanel = blueprint.creditNotePanel ? (
    <CreditNotePanel
      creditNoteId={form.id}
      customerName={pickedParty?.module === "customers" ? pickedParty.name : ""}
      balanceNgn={creditNoteCustomerBalance}
      method={form.paymentMethod}
      invoiceId={form.details.originalInvoiceId ?? ""}
      typedInvoiceRef={form.details.originalInvoice}
      refundAccountCode={form.details.refundAccountCode ?? ""}
      refundAccounts={refundAccountOptions}
      totalNgn={computedTotals.grandTotal}
      returnsAccount={usualLineAccount}
      disabled={isLocked}
      onMethodChange={setCreditMethod}
      onInvoiceChange={(id) => updateDetail("originalInvoiceId", id)}
      onRefundAccountChange={(code) => updateDetail("refundAccountCode", code)}
      onUseLines={(lines) => setForm((prev) => ({ ...prev, lineItems: lines.length > 0 ? [...lines] : prev.lineItems }))}
      onRefundCreditAmount={(amount) =>
        setForm((prev) => ({ ...prev, vatEnabled: false, lineItems: [refundOfCreditLine(amount, prev.lineItems[0]?.id)] }))
      }
    />
  ) : null;

  // Supplier payments: credits already taken off the bills listed, and credit the supplier owes you.
  const supplierCreditNote = useMemo(() => {
    if (!blueprint.supplierPayment || pickedParty?.module !== "vendors") return null;
    const all = loadTransactions();
    const onBills = supplierCreditsOnOpenBills(openDocuments, all);
    const unused = unusedSupplierCredit(livePartyBalance(pickedParty, all.filter((t) => t.id !== form.id)));
    if (onBills.length === 0 && unused <= 0) return null;
    return (
      <div data-testid="payment-supplier-credits" role="note" className="space-y-1 rounded-xl border border-borderSubtle bg-surfaceAlt px-4 py-3 text-xs text-mutedInk">
        {onBills.length > 0 && (
          <p>
            Supplier credits already taken off these bills:{" "}
            {onBills.map((c) => `${c.reference} (${formatNaira(c.amountNgn)} on ${c.billReference})`).join(", ")}. The amounts owed shown are after them.
          </p>
        )}
        {unused > 0 && (
          <p className="font-medium text-ink">
            {pickedParty.name} owes you {formatNaira(unused)} in unused credit. It comes off their next bill; if they pay it back
            instead, record a supplier credit settled as &ldquo;Supplier refunded me&rdquo;.
          </p>
        )}
      </div>
    );
    // statusBanner: re-read after a save
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blueprint.supplierPayment, pickedParty, openDocuments, form.id, statusBanner]);

  // Supplier credits: how the credit is settled, the bill it is for, and the refund account.
  const supplierCreditPanel = blueprint.supplierCreditPanel ? (
    <SupplierCreditPanel
      creditId={form.id}
      supplierName={pickedParty?.module === "vendors" ? pickedParty.name : ""}
      balanceNgn={supplierCreditBalance}
      method={form.paymentMethod}
      billId={form.details.originalBillId ?? ""}
      typedBillRef={form.details.originalBill}
      refundAccountCode={form.details.refundAccountCode ?? ""}
      refundAccounts={refundAccountOptions}
      totalNgn={computedTotals.grandTotal}
      whtNgn={computedTotals.whtAmount}
      fallbackAccount={usualLineAccount}
      disabled={isLocked}
      onMethodChange={(method) => setForm((p) => ({ ...p, paymentMethod: method }))}
      onBillChange={(billId, billRef, rate) =>
        setForm((p) => ({
          ...p,
          details: {
            ...p.details,
            originalBillId: billId,
            // The bill number is kept as typed text too, for the printed debit note.
            originalBill: billId ? billRef : p.details.originalBillId ? "" : p.details.originalBill ?? "",
            billWhtRatePct: rate > 0 ? String(rate) : "",
          },
        }))
      }
      onRefundAccountChange={(code) => updateDetail("refundAccountCode", code)}
      onUseLines={(lines) => setForm((prev) => ({ ...prev, lineItems: lines.length > 0 ? [...lines] : prev.lineItems }))}
    />
  ) : null;

  // Full mode's editable due date. Sales and purchase documents show it beside their payment
  // terms on Details; other documents keep it as a target date on Settlement & Notes.
  const dueDateField = (
    <div key="tx-due-date">
      <label htmlFor="tx-due-date" className="block text-xs font-semibold text-ink">
        {hasDueDate ? "Due Date" : (blueprint.dueDateLabel ?? "Due / Target Date")}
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
  const receiptTop = blueprint.supplierPayment ? (
    <>
      <SupplierPaymentPanel {...supplierPayment.panelProps} />
      {supplierCreditNote}
    </>
  ) : blueprint.checkPayment ? (
    <CheckPaymentPanel {...checkEditor.panelProps} />
  ) :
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
    ) : blueprint.goodsReceipt ? (
      <GoodsReceiptPanel {...goodsReceipt.panelProps} />
    ) : (
      receiptBilling.panel
    );
  const receiptCanvasProps = blueprint.supplierPayment
    ? { ...supplierPayment.canvasProps, stockOnHand }
    : blueprint.paymentAllocation
    ? {
        receiptMode: true,
        overpayments,
        onKeepExtraAsCredit: (o: (typeof overpayments)[number]) =>
          setForm((p) => ({ ...p, lineItems: moveOverpaymentToCredit(p.lineItems, o) })),
        onAddCustomerCredit: () => addCustomerCredit(0),
        stockOnHand,
      }
    : { stockOnHand };
  const whtPanel = blueprint.supplierPayment ? (
    <WhtSchedulePanel {...supplierPayment.whtProps} />
  ) : blueprint.whtCertificates ? (
    <WhtCertificatePanel
      whtNgn={computedTotals.whtAmount}
      certificateNo={form.details.whtCertificateNo ?? ""}
      certificateDate={form.details.whtCertificateDate ?? ""}
      onChange={updateDetail}
      toCollect={whtToCollect}
      currentId={form.id}
    />
  ) : null;

  // Bank deposits: what is waiting to be banked, the items on this slip, charges and the cash count.
  const depositArea = blueprint.depositSlip ? (
    <div className="space-y-5" data-testid="deposit-slip">
      {!isLocked && (
        <AwaitingDepositList
          items={awaitingDeposit}
          onAdd={(item) => addAwaitingToDeposit([item])}
          onAddAll={() => addAwaitingToDeposit(awaitingDeposit)}
        />
      )}
      <DepositItemsTable
        lines={form.lineItems}
        sources={depositSources}
        onUpdateLine={updateLine}
        onRemoveLine={removeLine}
        onAddManual={addManualDepositLine}
      />
      <DepositChargesPanel
        money={depositTotals}
        chargesNgn={depositChargesNgn}
        onChargesChange={(v) => updateDetail("bankChargesNgn", v > 0 ? String(v) : "")}
      />
      <CashCountPanel
        count={cashCount}
        expectedNgn={cashExpected(form.lineItems, depositSources)}
        onChange={(c) => updateDetail("cashCount", serializeCashCount(c))}
      />
    </div>
  ) : null;

  // Supplier payment runs: the bank, the bills to pick from, the run by supplier and what it posts.
  // Payroll batches: the month, the bank, the staff ticked and what is owed afterwards.
  const paymentRunArea = blueprint.payrollBatch ? (
    <PayrollBatchPanel {...payrollBatch.panelProps} preview={accountingPreview} />
  ) : blueprint.payslipFromStaff ? (
    <PayslipPanel {...payslip.panelProps} paymentMethods={blueprint.paymentMethods} preview={accountingPreview} />
  ) : blueprint.journalEntry ? (
    <JournalPanel {...journal.panelProps} />
  ) : blueprint.stockCount ? (
    <StockCountPanel {...stockCount.panelProps} job={jobPicker} preview={accountingPreview} />
  ) : blueprint.buildSheet ? (
    <BuildPanel {...build.panelProps} job={jobPicker} preview={accountingPreview} />
  ) : blueprint.paymentRun ? (
    <PaymentRunPanel {...paymentRun.panelProps} preview={accountingPreview} />
  ) : null;

  // Purchase orders: the expected delivery date, then the order's status, actions and progress.
  // Account register entries: direction, lines, charges, balance and the cleared tick.
  const bankRegisterArea = blueprint.bankRegister ? <BankRegisterPanel {...bankRegister.panelProps} /> : null;
  // Cheque voids: the cheque, the void date and reason, the entry that takes it out, then reissue.
  const chequeVoidArea = blueprint.chequeVoid ? (
    <ChequeVoidPanel {...chequeVoid.panelProps} memo={form.memo} onMemoChange={(memo) => setForm((p) => ({ ...p, memo }))} />
  ) : null;

  // Staff tickets: who paid and from which account, the customer to bill, approval and billing notes.
  const staffTicketArea = blueprint.staffTicket ? <StaffTicketPanel {...staffTicket.panelProps} /> : null;

  const orderArea = blueprint.purchaseOrderWorkflow ? (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{dueDateField}</div>
      <PurchaseOrderPanel {...purchaseOrder.panelProps} />
    </div>
  ) : null;

  // The totals and buttons: at the foot of the form, or in the summary rail (document layout).
  const totalsAndActions = (
    <>
          {/* Live Totals Bar & Action Footer */}
          <div className={docLayout ? "flex flex-col gap-4" : "mt-6 flex flex-col gap-4 border-t border-borderSubtle pt-5"}>
            {/* Invoice-style summary: right-aligned, one figure per row, the total in bold. */}
            {blueprint.payrollBatch && (
              <PayrollBatchTotals totals={payrollBatch.totals} olderNetNgn={computedTotals.grandTotal} />
            )}
            {blueprint.payslipFromStaff && <PayslipTotals slip={payslip.slip} />}
            {blueprint.stockCount && <StockCountSummary totals={stockCount.totals} />}
            {blueprint.buildSheet && !build.panelProps.older && <BuildSummary {...build.summary} />}
            {!blueprint.paymentRun && !blueprint.bankRegister && !blueprint.chequeVoid && !approvalDoc && (
            <dl
              data-testid="totals-summary"
              className={
                docLayout
                  ? "w-full space-y-2.5 self-end px-1 text-sm sm:max-w-sm min-[1360px]:max-w-none"
                  : "w-full space-y-2 self-end rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3 text-sm sm:max-w-sm"
              }
            >
              {!(blueprint.singleTotalWithoutVat && computedTotals.vatAmount === 0 && computedTotals.whtAmount === 0) && (
              <div className="flex items-center justify-between gap-4">
                <dt className="text-mutedInk">Subtotal:</dt>
                <dd className="tabular-nums font-semibold text-ink">{formatNaira(computedTotals.subtotal)}</dd>
              </div>
              )}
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
              {!isFullMode && blueprint.supportsWht && documentCarriesTax ? (
                <div className="flex items-center justify-between gap-4">
                  <dt>
                    <span className="text-mutedInk" aria-hidden="true">WHT</span>{" "}
                    <select
                      id="tx-wht-rate-simple"
                      aria-label="Withholding Tax (WHT) Rate"
                      value={form.whtRatePct}
                      onChange={(e) => setForm((p) => ({ ...p, whtRatePct: Number(e.target.value) as WhtRate }))}
                      className="ml-1 min-h-[44px] max-w-[12rem] rounded-[10px] border border-borderInteractive bg-surface px-3 text-xs font-medium text-ink sm:min-h-[36px]"
                    >
                      {WHT_RATE_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </dt>
                  <dd className="tabular-nums font-semibold text-warningSoftInk">
                    {computedTotals.whtAmount > 0 ? `-${formatNaira(computedTotals.whtAmount)}` : formatNaira(0)}
                  </dd>
                </div>
              ) : (
                computedTotals.whtAmount > 0 && (
                  <div className="flex items-center justify-between gap-4">
                    <dt className="text-mutedInk">
                      {blueprint.whtDoubleWithoutTin || blueprint.lineWhtRates
                        ? whtTotalsLabel(whtLineRate ?? form.whtRatePct, whtDoubled, whtMixed)
                        : `WHT (${form.whtRatePct}%):`}
                    </dt>
                    <dd className="tabular-nums font-semibold text-warningSoftInk">-{formatNaira(computedTotals.whtAmount)}</dd>
                  </div>
                )
              )}
              {blueprint.supplierPayment && (
                <div data-testid="payment-from-bank" className="flex items-center justify-between gap-4 border-t border-borderSubtle pt-2">
                  <dt className="font-semibold text-ink">Leaves the bank:</dt>
                  <dd className="tabular-nums text-lg font-bold text-ink">{formatNaira(supplierPayment.money.fromBankNgn)}</dd>
                </div>
              )}
              {blueprint.paymentAllocation && (
                <div data-testid="receipt-received" className="flex items-center justify-between gap-4 border-t border-borderSubtle pt-2">
                  <dt className="font-semibold text-ink">Received from customer:</dt>
                  <dd className="tabular-nums text-lg font-bold text-ink">{formatNaira(money.customerPaid)}</dd>
                </div>
              )}
              {!isFullMode && whtDoubled && computedTotals.whtAmount > 0 && (
                <p data-testid="wht-doubled-note" className="text-xs text-warningSoftInk">
                  Doubled to {(whtLineRate ?? form.whtRatePct) * 2}%: {form.counterparty.trim() || "the supplier"} has no TIN. Add their TIN
                  in Full mode (Tax &amp; accounts) if they have one.
                </p>
              )}
              {!isFullMode && whtMixed && (
                <p className="text-xs text-mutedInk">Some lines have their own WHT rate (Full mode).</p>
              )}
              {blueprint.netPayableLabel && computedTotals.whtAmount > 0 && (
                <div data-testid="net-payable" className="flex items-center justify-between gap-4 border-t border-borderSubtle pt-2">
                  <dt className="font-semibold text-ink">{blueprint.netPayableLabel}</dt>
                  <dd className="tabular-nums text-base font-bold text-ink">
                    {formatNaira(amountPayableToSupplier(computedTotals.grandTotal, computedTotals.whtAmount))}
                  </dd>
                </div>
              )}
              {blueprint.checkPayment && (
                <div data-testid="check-from-bank" className="flex items-center justify-between gap-4 border-t border-borderSubtle pt-2">
                  <dt className="font-semibold text-ink">Leaves the bank:</dt>
                  <dd className="tabular-nums text-lg font-bold text-ink">{formatNaira(checkEditor.money.fromBankNgn)}</dd>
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
              {goodsReceipt.owedLine && blueprint.goodsReceipt && (
                <div data-testid="receipt-owed" className="flex items-center justify-between gap-4 border-t border-borderSubtle pt-2">
                  <dt className="font-semibold text-ink">{goodsReceipt.owedLine.label}</dt>
                  <dd className="tabular-nums text-base font-bold text-ink">{formatNaira(goodsReceipt.owedLine.amountNgn)}</dd>
                </div>
              )}
            </dl>
            )}

            {blueprint.goodsReceipt && !isFullMode && (
              <details data-testid="simple-accounting-preview" className="rounded-2xl border border-borderSubtle">
                <summary className="flex min-h-[44px] cursor-pointer items-center px-4 text-sm font-semibold text-ink">
                  {blueprint.journalPreviewTitle ?? "What this posts to your books"}
                </summary>
                <div className="px-4 pb-4">{accountingPreview}</div>
              </details>
            )}

            <div
              className={
                docLayout
                  ? // In the rail the buttons stack, the main one on top.
                    "flex flex-wrap items-center justify-end gap-2.5 min-[1360px]:flex-col-reverse min-[1360px]:items-stretch min-[1360px]:[&>*]:justify-center"
                  : "flex flex-wrap items-center justify-end gap-2.5"
              }
            >
              {mode === "edit" && !receiptButtons && !(blueprint.requisitionWorkflow && requisition.stage === "converted") && !(blueprint.purchaseOrderWorkflow && !purchaseOrder.canRemove) && !(blueprint.paymentRun && paymentRun.stage !== "draft") && (
                <button
                  type="button"
                  onClick={() => (blueprint.requisitionWorkflow || blueprint.purchaseOrderWorkflow ? setConfirming("remove") : void handleDeleteOrVoid())}
                  disabled={saving}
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

              {billOutstandingNgn > 0 && recordId && (
                <Link
                  href={payBillHref({ id: recordId, counterparty: form.counterparty })}
                  data-testid="pay-bill"
                  title={`Opens a supplier payment with ${form.reference} ticked`}
                  className={secondaryButton}
                >
                  <Wallet className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Pay this {repeatNoun} ({formatNaira(billOutstandingNgn)} due)</span>
                </Link>
              )}

              {mode === "edit" && recordId && isPrintableDocumentType(typeId) && (!blueprint.payrollBatch || payrollBatch.hasStaff) && (
                <Link
                  href={`/transactions/${typeId}/${encodeURIComponent(recordId)}/print`}
                  title="Opens the saved version on your letterhead, ready to print or save as PDF"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-surfaceAlt"
                >
                  <Printer className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>{blueprint.payrollBatch ? "Print payslips" : "Print / PDF"}</span>
                </Link>
              )}

              {nextRepeat && recordId && (
                <Link
                  href={
                    nextInvoice
                      ? `/transactions/${typeId}/${encodeURIComponent(nextInvoice.id)}`
                      : `/transactions/${typeId}/new?repeatFrom=${encodeURIComponent(recordId)}`
                  }
                  data-testid="repeat-next-invoice"
                  title={
                    nextInvoice
                      ? `Opens the next ${repeatNoun} in this series`
                      : `Opens a new ${repeatNoun} filled in from this one, dated on${blueprint.lineKinds ? ", with the work period moved on" : ""}`
                  }
                  className={secondaryButton}
                >
                  <Repeat className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>{nextInvoice ? `Next ${repeatNoun}: ${nextInvoice.reference}` : `Create next ${repeatNoun} (${displayDate(nextRepeat)})`}</span>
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

              {creditNoteWhatsAppUrl && (
                <a
                  href={creditNoteWhatsAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Send ${form.reference} to ${pickedParty?.name ?? "the customer"} on WhatsApp`}
                  className={secondaryButton}
                >
                  <MessageCircle className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Send on WhatsApp</span>
                </a>
              )}

              {blueprint.invoiceActions && mode === "create" && !receiptButtons && (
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
                  title={customerEmail ? `Posts the ${blueprint.creditNotePanel ? "credit note" : "invoice"}, then emails it to ${customerEmail}` : "Pick a customer with a billing email (Admin → Customers)"}
                  className={secondaryButton}
                >
                  <Mail className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Post &amp; Email</span>
                </button>
              )}

              {receiptButtons?.canRemove && (
                <button type="button" onClick={() => setConfirming("remove")} disabled={saving} className={secondaryButton}>
                  <Trash2 className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>{staffTicket.actions.awaitingApproval || approvalDoc?.actions.awaitingApproval ? `Remove ${documentNoun}` : "Remove Draft"}</span>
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
                  <span>Void {documentNoun}</span>
                </button>
              )}
              {blueprint.payslipFromStaff && mode === "edit" && receiptButtons?.canVoid && (
                <button
                  type="button"
                  onClick={() => void emailSavedPayslip()}
                  disabled={saving || !payslip.employeeEmail}
                  aria-label={`Email payslip ${form.reference} to ${form.counterparty}`}
                  title={
                    payslip.employeeEmail
                      ? `Emails the payslip to ${payslip.employeeEmail}`
                      : "Add their email in Admin → Employees first"
                  }
                  className={secondaryButton}
                >
                  <Mail className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Email payslip</span>
                </button>
              )}
              {blueprint.supplierPayment && mode === "edit" && receiptButtons?.canVoid && (
                <>
                  <button
                    type="button"
                    onClick={() => void emailRemittance()}
                    disabled={saving || !supplierPayment.supplierEmail}
                    aria-label={`Email the remittance advice for ${form.reference} to the supplier`}
                    title={
                      supplierPayment.supplierEmail
                        ? `Emails the remittance advice to ${supplierPayment.supplierEmail}`
                        : "Add the supplier's email in Admin → Vendors first"
                    }
                    className={secondaryButton}
                  >
                    <Mail className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                    <span>Email remittance</span>
                  </button>
                  {supplierPayment.remittanceWhatsAppUrl ? (
                    <a
                      href={supplierPayment.remittanceWhatsAppUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Send the remittance advice for ${form.reference} on WhatsApp`}
                      title="Opens WhatsApp with the remittance advice typed out, ready to send"
                      className={secondaryButton}
                    >
                      <MessageCircle className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                      <span>Send on WhatsApp</span>
                    </a>
                  ) : (
                    <button type="button" disabled title="Add the supplier's phone number in Admin → Vendors first" className={secondaryButton}>
                      <MessageCircle className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                      <span>Send on WhatsApp</span>
                    </button>
                  )}
                </>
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

              {mode === "create" && !workflow && !blueprint.paymentRun && !blueprint.payrollBatch && (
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
                  <span>{blueprint.invoiceActions ? "Save as Draft" : "Save Draft"}</span>
                </button>
              )}

              {blueprint.paymentRun ? (
                <>
                  {paymentRun.stage === "paid" && (
                    <button
                      type="button"
                      onClick={() => setConfirming("void")}
                      disabled={saving}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-destructive/30 bg-destructiveSoft px-4 py-2 text-sm font-medium text-destructiveSoftInk transition disabled:opacity-50"
                    >
                      <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Void {documentNoun}</span>
                    </button>
                  )}
                  {paymentRun.buttons.map((b) => (
                    <button
                      key={b.action}
                      type="button"
                      data-run-action={b.action}
                      onClick={() => void handleSave(false, { runAction: b.action })}
                      disabled={saving || paymentRun.busy}
                      className={
                        b.primary
                          ? "inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground shadow-card transition hover:bg-primaryHover active:scale-[0.97] disabled:opacity-50"
                          : b.danger
                            ? "inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-destructive/30 bg-destructiveSoft px-4 py-2 text-sm font-medium text-destructiveSoftInk transition disabled:opacity-50"
                            : secondaryButton
                      }
                    >
                      {b.primary ? <Save className="h-4 w-4" aria-hidden="true" /> : null}
                      <span>{b.label}</span>
                    </button>
                  ))}
                </>
              ) : workflow ? (
                <>
                  {workflow.buttons.draftLabel && (
                    <button
                      type="button"
                      onClick={() => void handleSave(false, { status: "Draft" })}
                      disabled={saving || workflow.busy}
                      className={secondaryButton}
                    >
                      <FileText className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                      <span>{workflow.buttons.draftLabel}</span>
                    </button>
                  )}
                  {workflow.buttons.primary && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleSave(
                          false,
                          workflow.buttons.primary?.status ? { status: workflow.buttons.primary.status } : {},
                        )
                      }
                      disabled={saving || workflow.busy}
                      className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground shadow-card transition hover:bg-primaryHover active:scale-[0.97]"
                    >
                      <Save className="h-4 w-4" aria-hidden="true" />
                      <span>{workflow.buttons.primary.label}</span>
                    </button>
                  )}
                </>
              ) : (blueprint.staffTicket && staffTicket.actions.awaitingApproval) || approvalDoc?.actions.awaitingApproval ? (
                <>
                  <button
                    type="button"
                    onClick={() => void handleSave(false, { status: "Draft", ticketAction: "send-back", payrollAction: "send-back" })}
                    disabled={saving}
                    className={secondaryButton}
                  >
                    <FileText className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                    <span>Send back to draft</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSave(false, { status: "Posted", ticketAction: "approve", payrollAction: "approve" })}
                    disabled={saving}
                    className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground shadow-card transition hover:bg-primaryHover active:scale-[0.97]"
                  >
                    <Save className="h-4 w-4" aria-hidden="true" />
                    <span>Approve &amp; Post</span>
                  </button>
                </>
              ) : receiptButtons ? (
                <>
                {((blueprint.staffTicket && staffTicket.actions.canSubmit) || approvalDoc?.actions.canSubmit) && (
                  <button
                    type="button"
                    onClick={() => void handleSave(false, { status: "Pending", ticketAction: "submit", payrollAction: "submit" })}
                    disabled={saving}
                    title={`Saves the ${documentNoun.toLowerCase()} for someone else to approve; it posts nothing until then`}
                    className={secondaryButton}
                  >
                    <FileText className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                    <span>Submit for approval</span>
                  </button>
                )}
                {(receiptButtons.canPost || receiptButtons.canSaveChanges) && (
                  <button
                    type="button"
                    onClick={() => void handleSave(false, receiptButtons.canPost ? { status: "Posted" } : {})}
                    disabled={saving}
                    className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground shadow-card transition hover:bg-primaryHover active:scale-[0.97]"
                  >
                    <Save className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {receiptButtons.canPost
                        ? blueprint.supplierPayment && supplierPayment.actions.awaitingApproval
                          ? "Approve & Post"
                          : blueprint.primaryActionLabel
                        : "Save Changes"}
                    </span>
                  </button>
                )}
                </>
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
            {blueprint.bankRegister && <BankRegisterClearedCard {...bankRegister.panelProps} busy={saving} />}
            {blueprint.payslipFromStaff && mode === "edit" && receiptButtons?.canVoid && !payslip.employeeEmail && (
              <p className="text-xs text-mutedInk">To email this payslip, add their email address in Admin → Employees.</p>
            )}
            {blueprint.payrollBatch && <PayrollBatchFiles {...payrollBatch.panelProps} />}
            {blueprint.staffTicket && staffTicket.reimburseProps && <ReimbursePanel {...staffTicket.reimburseProps} />}
            {blueprint.documentAttachments && (
              <DocumentAttachments
                title={blueprint.documentAttachments.title}
                chooseLabel={blueprint.documentAttachments.chooseLabel}
                saveFirstNote={
                  form.status === "Voided"
                    ? `This ${documentNoun.toLowerCase()} is voided, so no more files can be added.`
                    : blueprint.documentAttachments.saveFirstNote
                }
                saved={mode === "edit" && form.status !== "Voided"}
                files={documentFiles}
              />
            )}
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

          {onePage ? null : mode === "create" && followsAppMode ? (
            <p data-testid="tx-follows-app-mode" className="text-xs font-medium text-mutedInk">
              {isFullMode ? "Pro view" : "Simple view"}: switch with Simple / Pro at the top of the page.
            </p>
          ) : mode === "create" ? (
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
                <span className="relative z-10">{blueprint.modeLabels?.simple ?? "Simple Creation"}</span>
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
                <span className="relative z-10">{blueprint.modeLabels?.full ?? "Full Creation"}</span>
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
                  {blueprint.pageTitle ?? (mode === "create" ? `New ${meta.singularLabel}` : `Edit ${meta.singularLabel}`)}
                </h1>
                <p className="mt-0.5 text-sm font-medium text-inkBody">{blueprint.pageTitle ? blueprint.simpleIntro : PLAIN_TYPE_NAMES[typeId]}</p>
              </div>
            </div>

            {!blueprint.hideHeaderTotal && (
            <div className="text-left sm:text-right">
              <p className="text-xs font-semibold text-mutedInk">
                {blueprint.paymentAllocation
                  ? "Amount Received"
                  : blueprint.depositSlip
                    ? "Into the Bank"
                    : blueprint.chequeVoid
                      ? "Back into the Bank"
                    : blueprint.paymentRun || blueprint.supplierPayment
                      ? "Leaves the Bank"
                      : blueprint.staffTicket
                        ? staffTicket.totalLabel
                        : "Total Value"}
              </p>
              <p
                aria-live="polite"
                className="nb-money-cell text-2xl font-semibold text-positive"
              >
                {formatNaira(
                  blueprint.paymentAllocation
                    ? money.customerPaid
                    : blueprint.depositSlip
                      ? depositTotals.intoBankNgn
                      : blueprint.paymentRun
                        ? paymentRun.netNgn
                        : blueprint.supplierPayment
                          ? supplierPayment.money.fromBankNgn
                          : computedTotals.grandTotal,
                )}
              </p>
            </div>
            )}
          </div>
        </motion.section>

        {/* Live Feedback Banners */}
        <div aria-live="polite" className="space-y-2">
          <AnimatePresence>
            {statusBanner && (
              <motion.div
                key="status-banner"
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
            {copiedFrom && mode === "create" && (
              <div
                key="copied-from"
                role="note"
                data-testid="copied-from-note"
                className="rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3 text-xs font-medium text-ink"
              >
                {copiedFrom.repeat
                  ? `The next ${repeatNoun} after ${copiedFrom.reference}: dated on${blueprint.lineKinds ? " and with the work period moved on" : ""}. Check the lines${blueprint.documentAttachments ? " and enter the supplier's new invoice number" : ""}, then post.`
                  : blueprint.lineKinds
                    ? `Copied from ${copiedFrom.reference}. Lines billed from staff tickets weren't copied, so they aren't billed twice. Check it, then post.`
                    : `Copied from ${copiedFrom.reference}. Check it, then post.`}
              </div>
            )}
            {blueprint.supplierPositionCard && supplierPos && pickedParty && (
              <SupplierPositionCard key="supplier-position" supplier={pickedParty.name} position={supplierPos} />
            )}
            {staleSupplierAccount && mode === "create" && (
              <div
                key="stale-supplier-account"
                role="status"
                data-testid="stale-supplier-account"
                className="rounded-2xl border border-warning/40 bg-warningSoft px-4 py-3 text-xs font-semibold text-ink"
              >
                {pickedParty?.name}&apos;s usual account is saved as &ldquo;{staleSupplierAccount.code} {staleSupplierAccount.savedName}&rdquo;,
                but {staleSupplierAccount.code} is now &ldquo;{staleSupplierAccount.chartName}&rdquo; in your chart, so it wasn&apos;t
                used. Pick the right account on each line, and fix the supplier&apos;s expense account in Admin.
              </div>
            )}
            {/* A ticket waiting for approval is locked too, but isn't posted: its panel explains why. */}
            {isLocked && form.status !== "Voided" && !blueprint.chequeVoid && !staffTicket.actions.awaitingApproval && !approvalDoc?.actions.awaitingApproval && (
              <div
                key="locked-note"
                role="note"
                data-testid="locked-note"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3 text-xs font-semibold text-ink"
              >
                <span className="inline-flex items-center gap-2">
                  <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  This {documentNoun.toLowerCase()} is posted, so it can&apos;t be changed. To correct it, void it and post a corrected copy.
                </span>
                {blueprint.repeatingInvoices && recordId && (
                  <Link
                    href={`/transactions/${typeId}/new?copyFrom=${encodeURIComponent(recordId)}`}
                    className="inline-flex min-h-[44px] items-center rounded-full border border-borderInteractive bg-surface px-4 text-xs font-medium text-ink hover:bg-surfaceAlt"
                  >
                    Copy to a new {repeatNoun}
                  </Link>
                )}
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
                {stockShortfalls.map((s) => `${s.name} (${blueprint.supplierCreditPanel ? "sending back" : "selling"} ${s.wanted}, ${s.onHand} on hand)`).join(", ")}.
                {blueprint.supplierCreditPanel
                  ? " A supplier credit can't send back more than you have; reduce the quantity."
                  : " Posting will take the stock below zero; receive the stock first or reduce the quantity."}
              </div>
            )}
            {budgetIssues.length > 0 && !errorBanner && (
              <div
                key="budget-warning"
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
                key="credit-warning"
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
                This {meta.singularLabel.toLowerCase()} was voided{form.details.voidedOn ? ` on ${displayDate(form.details.voidedOn)}` : ""}. Its
                ledger entry was reversed; it is kept here for the audit trail.
                {form.details.voidReason ? ` Reason: ${form.details.voidReason}` : ""}
                {/* Voided from Void Cheques: a link to that void (its voucher, replacement and print). */}
                {form.details.voidedByTxId ? (
                  <>
                    {" "}
                    <Link
                      href={`/transactions/void-checks/${encodeURIComponent(form.details.voidedByTxId)}`}
                      data-testid="voided-by-link"
                      className="underline underline-offset-2"
                    >
                      See {form.details.voidedByRef || "the void"}
                    </Link>
                  </>
                ) : null}
              </div>
            )}
            {errorBanner && (
              <motion.div
                key="error-banner"
                ref={errorRef}
                tabIndex={-1}
                initial={prefersReduced ? false : { opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReduced ? undefined : { opacity: 0 }}
                role="alert"
                className="scroll-mt-24 rounded-2xl border border-destructive/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-destructive/40 bg-destructiveSoft px-4 py-3 text-xs font-semibold text-destructiveSoftInk"
              >
                {errorBanner}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Main Editor Form Container (document layout: beside the summary rail on wide screens) */}
        <div className={docLayout ? "grid grid-cols-1 gap-5 min-[1360px]:grid-cols-[minmax(0,1fr)_300px] min-[1360px]:items-start" : ""}>
        <div className="min-w-0 rounded-2xl border border-borderSubtle bg-surface p-5 shadow-card">
          {/* A posted, locked document: every field is read only (lockWhenPosted). */}
          <fieldset
            disabled={isLocked}
            data-testid="editor-fields"
            aria-label={isLocked ? `${meta.singularLabel} (read only)` : undefined}
            className="m-0 min-w-0 border-0 p-0"
          >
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
            {blueprint.buildSheet ? (
              <BuildItemFields {...build.itemProps} />
            ) : blueprint.chequeVoid ? (
              <div className={docLayout ? "" : "sm:col-span-2"}>
                <ChequeVoidPayee payee={chequeVoid.payee || form.counterparty} />
              </div>
            ) : blueprint.bankRegister ? (
              <div className={docLayout ? "" : "sm:col-span-2"}>
                <BankRegisterAccountField {...bankRegister.accountProps} />
              </div>
            ) : blueprint.depositSlip ? (
              <div className={docLayout ? "" : "sm:col-span-2"}>
                <DepositBankFields
                  bankCode={form.details.depositAccountCode ?? ""}
                  bankOptions={depositBanks}
                  legacyName={form.details.depositAccountCode ? undefined : form.counterparty}
                  method={form.paymentMethod}
                  methods={blueprint.paymentMethods}
                  onBankChange={(o) =>
                    setForm((p) => ({ ...p, counterparty: o.name, details: { ...p.details, depositAccountCode: o.code } }))
                  }
                  onMethodChange={(m) => setForm((p) => ({ ...p, paymentMethod: m }))}
                />
              </div>
            ) : (
            <div className={docLayout ? "relative" : "relative sm:col-span-2"}>
              <div className="flex items-center justify-between">
                <label htmlFor="tx-counterparty" className="block text-xs font-semibold text-ink">
                  {blueprint.counterpartyLabel}
                </label>
                {liveCounterparties.length > 0 && !blueprint.purchaseOrderWorkflow && (
                  <span className="text-xs font-medium text-positive">
                    {liveCounterparties.length} available
                  </span>
                )}
              </div>
              <div
                ref={counterpartyPickerRef}
                className="relative mt-1.5"
                onKeyDown={(e) => {
                  if (e.key === "Escape" && counterpartySearchOpen) {
                    e.stopPropagation();
                    setCounterpartySearchOpen(false);
                  }
                }}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setCounterpartySearchOpen(false);
                }}
              >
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
                  aria-invalid={blueprint.goodsReceipt && errorBanner !== null && goodsReceipt.supplierMissing ? true : undefined}
                  className="min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 pr-10 text-sm font-semibold aria-[invalid=true]:border-destructive text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20"
                />
                {liveCounterparties.length > 0 && (
                  <button
                    type="button"
                    aria-label="Show the list of names"
                    aria-expanded={counterpartySearchOpen}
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
                          <p className="text-xs text-mutedInk">{partyPickerNote(c)}</p>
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
              {displayChips.length > 0 && (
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
              )}
            </div>
            )}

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
                    {displayDate(form.dueDate)}
                  </p>
                  <p className="text-xs text-mutedInk">Follows the payment terms. Change it in {blueprint.modeLabels?.full ?? "Full Creation"}.</p>
                </div>
              ))}
            </div>
          </div>

          {/* Job costing: tag the whole document to a job (and phase). */}
          {!blueprint.stockCount && !blueprint.buildSheet && jobPicker}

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

          {blueprint.paymentAllocation && (() => {
            // Credit notes already taken off the invoices listed: the customer's credit is used first.
            const notes = creditNotesOnOpenInvoices(openDocuments, loadTransactions());
            return notes.length > 0 ? (
              <p data-testid="receipt-credit-notes" className="mt-3 text-xs text-mutedInk">
                Credit notes already taken off these invoices:{" "}
                {notes.map((n) => `${n.reference} (${formatNaira(n.amountNgn)} on ${n.invoiceReference})`).join(", ")}.
              </p>
            ) : null;
          })()}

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
              title={
                confirming === "void"
                  ? `Void ${form.reference}?`
                  : blueprint.requisitionWorkflow
                    ? `Remove ${form.reference}?`
                    : `Remove draft ${form.reference}?`
              }
              description={
                confirming === "void"
                  ? blueprint.voidDescription
                    ? blueprint.voidDescription
                    : blueprint.invoiceActions
                    ? `The ${documentNoun.toLowerCase()} stays in the list marked Voided and a reversing entry takes it out of the books, so ${form.counterparty || "the customer"} no longer owes it.${blueprint.lineKinds ? " Staff tickets on it can be billed again." : ""} This can't be undone.`
                    : "The receipt stays in the list marked Voided and a reversing entry takes it out of the books. The invoices it paid are owed again. This can't be undone."
                  : blueprint.requisitionWorkflow
                    ? "The request never reached the books, so it is deleted. To keep a record of it, use Cancel request instead. This can't be undone."
                    : "The draft never reached the books, so it is deleted. This can't be undone."
              }
              confirmLabel={
                confirming === "void"
                  ? `Void ${documentNoun.toLowerCase()}`
                  : blueprint.requisitionWorkflow
                    ? "Remove request"
                    : "Remove draft"
              }
              busy={saving}
              reason={
                confirming === "void" && blueprint.voidNeedsReason
                  ? { value: voidReason, onChange: setVoidReason, placeholder: blueprint.voidReasonPlaceholder }
                  : undefined
              }
              onCancel={() => setConfirming(null)}
              onConfirm={() => {
                if (confirming === "void") void voidDocument();
                else {
                  setConfirming(null);
                  void handleDeleteOrVoid();
                }
              }}
            />
          )}

          {previewOpen && (
            <InvoicePreviewDialog
              record={buildRecord(form.status)}
              party={pickedParty ? { name: pickedParty.name, details: pickedParty.details } : undefined}
              jobLabel={selectedJob ? `${selectedJob.code} — ${selectedJob.name}` : undefined}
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
                        {displayDate(form.dueDate)}
                      </p>
                      <p className="text-xs text-mutedInk">Follows the payment terms. Change it in {blueprint.modeLabels?.full ?? "Full Creation"}.</p>
                    </div>
                  )}
                </div>
              )}

              {staffTicketArea}
              {orderArea}
              {receiptTop}
              {paymentRunArea ?? depositArea ?? bankRegisterArea ?? chequeVoidArea ?? (
              blueprint.requisitionWorkflow ? (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{dueDateField}</div>
                  <RequisitionPanel {...requisition.panelProps} />
                </div>
              ) : (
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
                  noStockPicker={blueprint.noStockLines}
                  linePlaceholder={blueprint.linePlaceholder}
                  creditNoteLines={blueprint.stockLinesKeepDocumentAccount}
                  simpleLineAccounts={blueprint.simpleLineAccounts}
                  accountLabel={blueprint.lineAccountLabel}
                  {...receiptCanvasProps}
                />
              )
              )}
              {ticketPicker}
              {chargePanel}
              {creditPanel}
              {supplierCreditPanel}

              {blueprint.supportsVat && !blueprint.perLineVatOnly && vatSwitchWanted && (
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
                    // A 44px tap target around the 30px switch.
                    className="relative before:absolute before:-inset-x-1 before:-inset-y-[9px] before:content-['']"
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
                    { id: "details", label: blueprint.fullTabLabels?.details ?? "Details & Lines" },
                    { id: "accounting", label: blueprint.fullTabLabels?.accounting ?? "Tax & Accounting" },
                    { id: "settlement", label: blueprint.fullTabLabels?.settlement ?? "Settlement & Notes" },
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

                  {staffTicketArea}
                  {orderArea}
                  {receiptTop}
                  {paymentRunArea ?? depositArea ?? bankRegisterArea ?? chequeVoidArea ?? (
                  blueprint.requisitionWorkflow ? (
                    <div className="space-y-5">
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{dueDateField}</div>
                      <RequisitionPanel {...requisition.panelProps} />
                    </div>
                  ) : (
                    <TransactionLayoutCanvas
                      layout={blueprint.editorLayout}
                      typeId={typeId}
                      isFullMode={true}
                      lineWhtRates={blueprint.lineWhtRates === true && blueprint.supportsWht && documentCarriesTax}
                      documentWhtRatePct={form.whtRatePct}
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
                      noStockPicker={blueprint.noStockLines}
                      linePlaceholder={blueprint.linePlaceholder}
                  creditNoteLines={blueprint.stockLinesKeepDocumentAccount}
                  simpleLineAccounts={blueprint.simpleLineAccounts}
                  accountLabel={blueprint.lineAccountLabel}
                      {...receiptCanvasProps}
                    />
                  )
                  )}
                  {ticketPicker}
                  {chargePanel}
                  {creditPanel}
                  {supplierCreditPanel}
                </div>
              )}

              {showSection("accounting") && !blueprint.requisitionWorkflow && !blueprint.purchaseOrderWorkflow && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {blueprint.supportsVat && vatSwitchWanted && (
                      <div className="flex items-center justify-between rounded-xl border border-borderSubtle bg-surfaceAlt px-4 py-3">
                        <div>
                          <p className="text-xs font-semibold text-ink">
                            {blueprint.staffTicket ? "Claim input VAT 7.5%" : "VAT 7.5%"}
                          </p>
                          <p className="text-xs text-mutedInk">
                            {blueprint.staffTicket
                              ? `Only with a VAT invoice in the company's name. Enter amounts before VAT. VAT: ${formatNaira(computedTotals.vatAmount)}`
                              : `Computed VAT: ${formatNaira(computedTotals.vatAmount)}`}
                          </p>
                        </div>
                        {blueprint.perLineVatOnly ? (
                          <span className="text-xs text-mutedInk">Ticked per line</span>
                        ) : (
                        <Switch
                          checked={form.vatEnabled}
                          onCheckedChange={setVatEnabled}
                          aria-label="Toggle VAT 7.5%"
                    // A 44px tap target around the 30px switch.
                    className="relative before:absolute before:-inset-x-1 before:-inset-y-[9px] before:content-['']"
                        />
                        )}
                      </div>
                    )}

                    {blueprint.supportsWht && documentCarriesTax && (
                      <div>
                        <label htmlFor="tx-wht-rate" className="block text-xs font-semibold text-ink">
                          {blueprint.lineWhtRates ? "WHT rate (lines without their own)" : "Withholding Tax (WHT) Rate"}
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
                          {WHT_RATE_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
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
                  {blueprint.whtDoubleWithoutTin && blueprint.supportsWht && (
                    <label className="flex min-h-[44px] items-start gap-3 rounded-xl border border-borderSubtle bg-surfaceAlt px-4 py-3 text-xs text-ink">
                      <input
                        type="checkbox"
                        aria-label="Deduct WHT at double the rate (supplier has no TIN)"
                        checked={whtDoubled}
                        onChange={(e) => updateDetail(WHT_DOUBLED_KEY, e.target.checked ? "true" : "")}
                        className="mt-0.5 h-4 w-4 accent-night"
                      />
                      <span>
                        <span className="block font-semibold">Deduct WHT at double the rate</span>
                        <span className="text-mutedInk">
                          Suppliers without a TIN suffer WHT at twice the rate. Ticked for you when the Supplier TIN is empty.
                        </span>
                      </span>
                    </label>
                  )}

                  {blueprint.singlePageFull ? (
                    // One-page layout: what this posts is folded away until asked for.
                    <details
                      data-testid="accounting-preview"
                      className="rounded-2xl border border-borderSubtle"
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
                  {((!isSimpleStatus && showStatusPicker) ||
                    (!blueprint.dueDateFromField && !hasDueDate && !blueprint.hideDueDate && !blueprint.requisitionWorkflow && !blueprint.purchaseOrderWorkflow)) && (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    {!isSimpleStatus && showStatusPicker && statusAndKindFields}
                    {/* Documents without payment terms keep their target date here. */}
                    {!blueprint.dueDateFromField && !hasDueDate && !blueprint.hideDueDate && !blueprint.requisitionWorkflow && !blueprint.purchaseOrderWorkflow && dueDateField}
                  </div>
                  )}

                  {fieldsFor("settlement").length > 0 && (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {fieldsFor("settlement").map(renderExtraField)}
                    </div>
                  )}

                  <div>
                    <label htmlFor="tx-memo" className="block text-xs font-semibold text-ink">
                      {blueprint.memoLabel ?? (CUSTOMER_DEFAULT_TYPES.has(typeId) ? "Notes" : "Audit Memo & Customer/Vendor Notes")}
                    </label>
                    <textarea
                      id="tx-memo"
                      rows={3}
                      value={form.memo}
                      onChange={(e) => setForm((p) => ({ ...p, memo: e.target.value }))}
                      placeholder={
                        CUSTOMER_DEFAULT_TYPES.has(typeId)
                          ? "Anything the customer or your team should know"
                          : blueprint.depositSlip
                            ? "Anything your team or auditor should know"
                          : "Add clear explanation for your team or auditor..."
                      }
                      className="mt-1.5 w-full rounded-xl border border-borderInteractive bg-surface p-3 text-sm text-ink"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          </fieldset>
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
              {hasDueDate && form.dueDate && <p className="text-xs tabular-nums text-mutedInk">Due {displayDate(form.dueDate)}</p>}
            </div>
            {totalsAndActions}
          </aside>
        )}
        </div>
      </div>
    </MotionConfig>
  );
}
