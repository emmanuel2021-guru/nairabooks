import type { TransactionStatus, TransactionTypeId } from "@/components/transactions/transactions-data";
import { CREDIT_MEMO_METHOD_LABELS, SUPPLIER_CREDIT_METHOD_LABELS } from "@/lib/posting-rules";
import { TICKET_PAYMENT_METHODS } from "@/lib/staff-ticket-posting";
import { REQUISITION_STATUS_OPTIONS } from "@/components/transactions/requisition-rules";
import { PO_PAYMENT_TERMS, PO_STATUS_OPTIONS } from "@/components/transactions/purchase-order-rules";

export type EditorLayoutKind =
  | "line-items"
  | "settlement"
  | "reconcile-clear"
  | "workflow-note"
  | "deposit-slip"
  | "requisition";

export interface TransactionExtraField {
  readonly key: string;
  readonly label: string;
  readonly type: "text" | "select" | "date" | "number" | "textarea";
  readonly options?: readonly string[];
  readonly placeholder?: string;
  readonly defaultValue?: string;
  readonly includeInSimple?: boolean;
  readonly tab: "details" | "accounting" | "settlement";
}

export interface TransactionEditorBlueprint {
  readonly typeId: TransactionTypeId;
  readonly editorLayout: EditorLayoutKind;
  readonly counterpartyLabel: string;
  readonly counterpartyPlaceholder: string;
  readonly counterpartySuggestions: readonly string[];
  readonly referenceLabel: string;
  readonly defaultAccountOptions: readonly string[];
  readonly defaultDebitAccount: string;
  readonly defaultCreditAccount: string;
  readonly defaultPaymentMethod: string;
  readonly paymentMethods: readonly string[];
  readonly supportsVat: boolean;
  readonly defaultVatEnabled: boolean;
  readonly supportsWht: boolean;
  readonly defaultWhtRatePct: 0 | 2 | 5 | 10;
  readonly simpleIntro: string;
  readonly fullIntro: string;
  readonly primaryActionLabel: string;
  readonly extraFields: readonly TransactionExtraField[];
  /** Label for the document date (default "Posting Date"). */
  readonly dateLabel?: string;
  /** Label for the payment-method select (default "Payment / Rail Method"). */
  readonly paymentMethodLabel?: string;
  /** The statuses this document can have, with plain labels (default: every status). */
  readonly statusOptions?: readonly { readonly value: TransactionStatus; readonly label: string }[];
  /** Status a new document starts on (default "Posted"). */
  readonly defaultStatus?: TransactionStatus;
  /** A date field in `extraFields` that stands in for the due date (a quote's expiry). */
  readonly dueDateFromField?: string;
  /** Show the status and payment-method selects in Simple mode too. */
  readonly statusInSimple?: boolean;
  /** Saving needs a counterparty and at least one priced line. */
  readonly requireCounterpartyAndLines?: boolean;
  /** The counterparty must be a record in Admin (a receivable needs a customer account). */
  readonly requireRegisteredCounterparty?: boolean;
  /** Lines are Time, Expense or Item, and staff tickets can be billed (time & expense invoices). */
  readonly lineKinds?: boolean;
  /** Full mode is one page (no tabs), with the accounting preview folded away. */
  readonly singlePageFull?: boolean;
  /** No payment-method picker: the customer's preferred method (Admin) is saved instead. */
  readonly hidePaymentMethod?: boolean;
  /** Offers Save as Draft, a print preview before posting, and emailing to the customer. */
  readonly invoiceActions?: boolean;
  /**
   * Customer receipts (Receive Money): the money goes into a bank / till account picked from
   * the chart, with how it was paid beside it (no separate payment-method or status pickers).
   */
  readonly depositAccountPicker?: boolean;
  /**
   * Customer receipts: an "amount received" box that is applied to the oldest invoices, a
   * "left to apply" figure, overpayments kept as customer credit, and the receipt checks.
   */
  readonly paymentAllocation?: boolean;
  /** Customer receipts: bank / Paystack charges taken out of the money received. */
  readonly bankCharges?: boolean;
  /** Customer receipts: the WHT credit note number and date, and the notes still to collect. */
  readonly whtCertificates?: boolean;
  /** Shows the customer's balance before and after this document. */
  readonly partyBalanceSummary?: boolean;
  /** Save draft / Post / Void buttons in place of the status picker; Void keeps the record. */
  readonly draftPostVoidButtons?: boolean;
  /** The document's name on the Void button and its confirmation (default "Receipt"). */
  readonly documentNoun?: string;
  /**
   * A posted document is read only: to change it, void it (its entry is reversed) and post a
   * corrected copy. Needs `draftPostVoidButtons`.
   */
  readonly lockWhenPosted?: boolean;
  /**
   * Invoices can repeat monthly or quarterly (a "repeatEvery" field), and a saved invoice can be
   * copied to a new one, dated on, with the work period moved on (invoice-rules.ts).
   */
  readonly repeatingInvoices?: boolean;
  /** Email the saved document to the customer, or send it on WhatsApp. */
  readonly receiptSharing?: boolean;
  /** No due date (a receipt is paid on the day). */
  readonly hideDueDate?: boolean;
  /** The stock picker shows live quantities on hand and warns before selling more than that. */
  readonly liveStockPicker?: boolean;
  /** Line accounts offer income accounts only (the bank and tax sides are posted automatically). */
  readonly incomeOnlyLineAccounts?: boolean;
  /** No "next free number" note under the number (a changed number is reported after saving). */
  readonly quietReferenceHint?: boolean;
  /**
   * Laid out like the printed document: the party on the left, the number, dates and payment
   * terms in a column on the right, a calmer line table, and the totals and buttons in a summary
   * column beside the form. On for every editor; set false to keep the older stacked layout.
   */
  readonly documentLayout?: boolean;
  /**
   * Late-payment charges: pick the customer's overdue invoices and work the charge out from the
   * company's late-fee policy (finance-charge-rules.ts), with the customer's overdue position.
   */
  readonly overdueInvoiceCharges?: boolean;
  /** Lines never carry stock items (no stock search on the description). */
  readonly noStockLines?: boolean;
  /** Placeholder for a line's description. */
  readonly linePlaceholder?: string;
  /** What a line must describe, in "Line 2 needs a description of …" (default "what is being sold"). */
  readonly lineDescriptionPrompt?: string;
  /** Voiding asks why, and the reason is kept on the record (details.voidReason). */
  readonly voidNeedsReason?: boolean;
  /**
   * The due date follows a "paymentTerms" field (and the customer's own terms when picked), as on
   * a sales invoice, without the rest of the invoice's customer defaults.
   */
  readonly dueDateFromTerms?: boolean;
  /** The Job / Project picker shows in Full mode only. */
  readonly jobPickerFullOnly?: boolean;
  /** Offer the document's usual line account first even before it exists in the chart. */
  readonly offerUsualLineAccount?: boolean;
  /**
   * Credit notes: pick the invoice being credited (its lines fill in at the price charged, and
   * the credit is applied to that invoice), choose how the credit is given (taken off what they
   * owe, refunded now, or a refund of credit they have), and see their balance before and after
   * (credit-memo-rules.ts). Replaces the payment-method picker.
   */
  readonly creditNotePanel?: boolean;
  /**
   * Supplier credits: pick the bill being credited (its lines fill in at the price billed, the
   * credit is applied to that bill and gives back the WHT it held back), choose whether it comes
   * off what you owe or was refunded into a bank account, see what you owe before and after, and
   * refuse sending back more stock than is on hand (supplier-credit-rules.ts).
   */
  readonly supplierCreditPanel?: boolean;
  /** Picking a stock item keeps the line on the document's account (e.g. Sales Returns). */
  readonly stockLinesKeepDocumentAccount?: boolean;
  /** No quick-pick name buttons under the party box (the list already has everyone). */
  readonly hideCounterpartyChips?: boolean;
  /** Heading of the accounting preview (default "Automatic Double-Entry Impact Preview"). */
  readonly journalPreviewTitle?: string;
  /**
   * Purchase requests (useRequisitionEditor.ts): lines are item, quantity, unit cost and supplier;
   * the batch is sent for approval, approved, then turned into draft purchase orders (one per
   * supplier) or cancelled. No status picker: buttons move it on.
   */
  readonly requisitionWorkflow?: boolean;
  /** The counterparty box is a plain name (no Admin customer / supplier list or chips). */
  readonly freeTextCounterparty?: boolean;
  /** Label for the due / target date (default "Due / Target Date"). */
  readonly dueDateLabel?: string;
  /**
   * Bank deposits: the counterparty is the bank account the money went into, picked from the
   * chart (with how it was banked beside it), and the lines are receipts waiting to be banked or
   * items added by hand, with charges and a cash count (deposit-rules.ts).
   */
  readonly depositSlip?: boolean;
  /** No Simple / Full switch on the page: it follows the app's Simple / Pro mode at the top. */
  readonly followWorkspaceMode?: boolean;
  /** Labels for the Full mode tabs (default "Details & Lines", "Tax & Accounting", "Settlement & Notes"). */
  readonly fullTabLabels?: { readonly details?: string; readonly accounting?: string; readonly settlement?: string };
  /** Label for the notes box (default "Audit Memo & Customer/Vendor Notes"). */
  readonly memoLabel?: string;
  /** What the Void confirmation says happens (default: the receipt wording). */
  readonly voidDescription?: string;
  /**
   * Purchase orders (usePurchaseOrderEditor.ts): Draft → Issue (within the member's approval
   * limit, else waiting for approval) → received / closed / cancelled; the expected delivery date,
   * the supplier's terms, a received-so-far table, copy, receive goods, record the bill and send.
   * No status picker and no accounting tab (nothing posts).
   */
  readonly purchaseOrderWorkflow?: boolean;
  /** Line accounts offer stock, other assets bought and expenses only (purchase-order-rules.ts). */
  readonly purchaseLineAccounts?: boolean;
  /** Line accounts offer expense accounts only (staff expense claims). */
  readonly expenseLineAccounts?: boolean;
  /**
   * Staff time / expense tickets (useStaffTicketEditor.ts, staff-ticket-rules.ts): hours on their
   * own, who paid (staff, company card, petty cash) and the account it left, the customer to
   * bill, submit for approval / approve, every save problem at once, billed-on and paid-back
   * notes, a void check, and paying the staff member back.
   */
  readonly staffTicket?: boolean;
  /** The totals box shows one Total row unless VAT is added (no Subtotal repeating it). */
  readonly singleTotalWithoutVat?: boolean;
  /** No total in the page header (the totals box already shows it). */
  readonly hideHeaderTotal?: boolean;
  /** VAT is ticked per line only (no page-wide VAT switch). */
  readonly perLineVatOnly?: boolean;  /** A new document opened with ?fromPo=<order id> is filled in from that purchase order (useOrderPrefill.ts). */
  readonly prefillFromPurchaseOrder?: boolean;
  /** Labels on the page's Simple / Full switch (default "Simple Creation" / "Full Creation"). */
  readonly modeLabels?: { readonly simple: string; readonly full: string };
  /**
   * Goods receipts (useGoodsReceiptEditor.ts): pick a purchase order, choose how it is settled
   * (bill later, invoice with the goods, paid now from a bank), landed costs, what is owed beside
   * the totals, every save problem at once, a void check, and delivery-note attachments.
   */
  readonly goodsReceipt?: boolean;
  /** A picked supplier's payment terms, WHT rate and TIN fill in (without a bill's expense account). */
  readonly vendorTermsDefaults?: boolean;
  /** Bills: pick the supplier's goods receipts waiting for their bill and copy their lines in. */
  readonly billFromReceipts?: boolean;
  /** Void is refused while a payment or supplier credit still settles the document (bill-rules.ts). */
  readonly voidBlockedByPayments?: boolean;
  /** A new document opens as saved after posting (to attach files, pay it or void it there). */
  readonly openSavedAfterCreate?: boolean;
  /** A posted document with something still owed links to a new supplier payment for it. */
  readonly payNowLink?: boolean;
  /** Photos or PDFs kept with the saved document (the attachments API). */
  readonly documentAttachments?: {
    readonly title: string;
    readonly chooseLabel: string;
    readonly saveFirstNote: string;
  };
  /** The quick-pick name buttons show only until a name is picked. */
  readonly chipsUntilPicked?: boolean;
  /** What is already owed to the picked supplier, and how much of it is overdue (bill-rules.ts). */
  readonly supplierPositionCard?: boolean;
  /** WHT is deducted at double the rate when the supplier has no TIN (wht-rules.ts). */
  readonly whtDoubleWithoutTin?: boolean;
  /** Each line can carry its own WHT rate in Full mode (else the document's rate). */
  readonly lineWhtRates?: boolean;
  /** A line under the totals with what is paid to the party once WHT is held back. */
  readonly netPayableLabel?: string;
  /** The note under the Job / Project picker (default: revenue and costs). */
  readonly jobPickerNote?: string;
  /** Example in the void reason box (default: a customer charge in error). */
  readonly voidReasonPlaceholder?: string;
  /**
   * Supplier payment runs (usePaymentRunEditor.ts): every supplier's unpaid bills to pick from,
   * the bank paid from, WHT per bill, supplier bank details and the bank upload file, and
   * draft → approval → scheduled → paid buttons in place of the status picker. One page in
   * both modes (no Simple / Full switch or tabs), no due date.
   */
  readonly paymentRun?: boolean;
  /**
   * Supplier payments (useSupplierPaymentEditor.ts): the bank or cash account it was paid from
   * (from the chart), bank charges, bills first, advances and using them, overpayment fixes, the
   * supplier's balance before and after, duplicate warnings, the WHT schedule and certificate,
   * the remittance advice, and approval above the preparer's limit.
   */
  readonly supplierPayment?: boolean;
  /**
   * Cheques and direct payouts (useCheckEditor.ts): how it was paid and the bank or cash account
   * it left from (from the chart), the cheque leaf number on that bank (next one suggested, the
   * same one twice refused), a transfer reference, bank charges, the book balance after it, and
   * a note when the payee has unpaid bills. Rules: check-rules.ts.
   */
  readonly checkPayment?: boolean;
  /** Each line's account picker shows in Simple mode too (else Full mode only). */
  readonly simpleLineAccounts?: boolean;
  /** Heading of the line account column (default "GL Account"). */
  readonly lineAccountLabel?: string;
  /** Whether a new line starts with VAT ticked (default: the document's VAT setting). */
  readonly newLineVat?: boolean;
  /**
   * Account register entries (useBankRegisterEditor.ts): the bank or cash account picked from the
   * chart in the party slot; money in, money out or a transfer between the company's accounts;
   * lines with one amount each on accounts that suit the direction (never a control or money
   * account); bank charges with the ₦50 transfer levy; the balance before and after; and a
   * cleared tick on posted entries. Its own line table and totals. Rules: bank-register-rules.ts.
   */
  readonly bankRegister?: boolean;
  /**
   * Void Checks (useChequeVoidEditor.ts): pick an uncleared cheque already in NairaBooks (stale
   * ones first), the void date and reason; posting reverses the cheque's own entry on the void
   * date and marks the cheque Voided, then offers a replacement and the void voucher. One page
   * in both modes, the payee from the cheque. Rules: cheque-void-rules.ts.
   */
  readonly chequeVoid?: boolean;
  /**
   * Payroll batches (usePayrollBatchEditor.ts): the month and pay type, the bank paid from, staff
   * ticked from Admin with their tax, pension and net pay worked out, one-off changes, approval by
   * someone else, the bank file and what is owed afterwards. One page in both modes. Rules:
   * payroll-batch-rules.ts.
   */
  readonly payrollBatch?: boolean;
  /**
   * Single payslips (usePayslipEditor.ts): the picked employee's pay loads and PAYE is worked out,
   * with one-off extras and deductions, the account paid from, approval by someone else, what is
   * owed afterwards and emailing it. One page in both modes. Rules: payslip-rules.ts.
   */
  readonly payslipFromStaff?: boolean;
  /**
   * General Journal: debit and credit lines on one page, with templates, pasted lines, an
   * automatic reversal, a job per line and approval. Rules: journal-rules.ts.
   */
  readonly journalEntry?: boolean;
  /**
   * Stock count sheet: several items on one page, each with what the books show, what was counted
   * and why it differs; approval, and a value before and after. Rules: stock-count-rules.ts.
   */
  readonly stockCount?: boolean;
  /**
   * Builds (assemblies): the item built and how many, the parts used, labour and other costs, saved
   * recipes, taking an item apart again, and approval. One page in both modes. Rules: build-rules.ts.
   */
  readonly buildSheet?: boolean;
  /** The page heading, in place of "New <document>" / "Edit <document>". */
  readonly pageTitle?: string;
  /** A new cheque opened with ?reissueOf=<voided cheque id> is filled in from it (Write Checks). */
  readonly reissueFromVoid?: boolean;
}

/**
 * A sales invoice's statuses. Whether it is paid comes from the receipts linked to it
 * (Reports > Invoice Register), so "Paid" is not something you pick on the invoice.
 */
export const INVOICE_STATUS_OPTIONS = [
  { value: "Posted", label: "Posted — owed by the customer" },
  { value: "Draft", label: "Draft — not posted yet" },
  { value: "Voided", label: "Voided — cancelled, not posted" },
] as const satisfies readonly { readonly value: TransactionStatus; readonly label: string }[];

/** A quote's statuses. Open and Accepted sales orders reserve stock (inventory-rules.ts). */
export const QUOTE_STATUS_OPTIONS = [
  { value: "Draft", label: "Draft — not sent yet" },
  { value: "Open", label: "Open — sent to customer" },
  { value: "Pending", label: "Accepted — awaiting invoice" },
  { value: "Posted", label: "Closed — invoiced" },
  { value: "Voided", label: "Declined / cancelled" },
] as const satisfies readonly { readonly value: TransactionStatus; readonly label: string }[];

/** Days a new quote stays valid when nothing else is set. */
export const DEFAULT_QUOTE_VALIDITY_DAYS = 30;

const CUSTOMER_CHIPS = [
  "Eko Atlantic Suites Ltd",
  "Lekki Phase 1 Bistro Group",
  "Ikeja City Mall Pharmacy",
  "Victoria Island Fintech Hub",
] as const;

const VENDOR_CHIPS = [
  "Dangote Cement Depot (Apapa)",
  "MainOne Fiber & Cloud Services",
  "Oando Lubricants & Diesel Ltd",
  "Eko Electricity Distribution (EKEDC)",
] as const;

const BANK_CHIPS = [
  "Zenith Bank Current (•••• 4821)",
  "GTBank Operations (•••• 9012)",
  "Access Bank Naira (•••• 3314)",
  "Victoria Island Petty Cash Drawer",
] as const;

const SALES_ACCOUNTS = [
  "4010 Sales Revenue",
  "4020 Consulting Revenue",
  "4025 Reimbursed Expenses",
  "4090 Finance Income",
  "4015 Sales Returns",
] as const;

const EXPENSE_AND_INVENTORY_ACCOUNTS = [
  "1300 Inventory Asset",
  "5100 Cost of Goods Sold",
  "6130 Power, Diesel & Fleet",
  "6145 Software & Fiber",
  "6220 Licenses & Permits",
  "6180 Travel & Field Expenses",
] as const;

const BANK_AND_CLEARING_ACCOUNTS = [
  "1010 Zenith Bank Current (NGN)",
  "1020 GTBank Operations (NGN)",
  "1030 Petty Cash Drawer (NGN)",
  "1040 Undeposited Funds",
  "1200 Trade Receivables",
  "2010 Trade Payables",
] as const;

const ALL_GL_ACCOUNTS = [
  ...BANK_AND_CLEARING_ACCOUNTS,
  ...SALES_ACCOUNTS,
  ...EXPENSE_AND_INVENTORY_ACCOUNTS,
  "6110 Staff Salaries",
  "2210 Output VAT (7.5%)",
  "2220 WHT Payable",
  "2240 PAYE & PenCom Payable",
  "6510 Depreciation Expense",
  "1539 Accum. Depreciation — Vehicles",
  "5190 Inventory Shrinkage / Gain",
  "1310 Finished Goods Inventory",
] as const;

const PAYMENT_IN_METHODS = [
  "NIP Bank Transfer",
  "Paystack Instant Settlement",
  "Moniepoint POS Terminal",
  "Cash / Till",
  "Cleared Cheque",
] as const;

/** How a supplier payment run leaves the bank. */
const PAYMENT_RUN_METHODS = ["Bank bulk upload", "NIP Bank Transfer", "Company Cheque"] as const;

const PAYMENT_OUT_METHODS = [
  "NIP Bank Transfer",
  "GTBank Instant NIP",
  "Company Cheque",
  "Corporate Debit Card",
  "Petty Cash",
] as const;

export const TRANSACTION_EDITOR_BLUEPRINTS: Record<
  TransactionTypeId,
  TransactionEditorBlueprint
> = {
  // 1. Money In
  "quotes-sales-orders": {
    typeId: "quotes-sales-orders",
    editorLayout: "line-items",
    counterpartyLabel: "Customer / Prospect",
    counterpartyPlaceholder: "e.g. Lekki Phase 1 Bistro Group",
    counterpartySuggestions: CUSTOMER_CHIPS,
    referenceLabel: "Quote / SO #",
    defaultAccountOptions: SALES_ACCOUNTS,
    defaultDebitAccount: "Non-Posting Quote Commitment",
    defaultCreditAccount: "4010 Sales Revenue (on conversion)",
    defaultPaymentMethod: "Quote — Convert to Invoice",
    paymentMethods: ["Quote — Convert to Invoice", "Confirmed Sales Order", "Proposal Draft"],
    supportsVat: true,
    defaultVatEnabled: true,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Prepare a quick price quote or sales order without affecting your books yet.",
    fullIntro: "Full Quote / Sales Order sheet with validity expiry, delivery terms, and 7.5% VAT preview.",
    primaryActionLabel: "Save Quote / Order",
    dateLabel: "Quote Date",
    paymentMethodLabel: "Document Type",
    statusOptions: QUOTE_STATUS_OPTIONS,
    defaultStatus: "Open",
    dueDateFromField: "validUntil",
    statusInSimple: true,
    requireCounterpartyAndLines: true,
    extraFields: [
      { key: "validUntil", label: "Quote Valid Until", type: "date", includeInSimple: true, tab: "details" },
      { key: "deliveryTerms", label: "Delivery & Lead Time", type: "text", placeholder: "e.g. 48 hrs Lagos Mainland & Island", tab: "settlement" },
      { key: "salesRep", label: "Assigned Sales Rep", type: "text", placeholder: "e.g. Tunde Bakare", tab: "accounting" },
    ],
  },
  "sales-invoicing": {
    typeId: "sales-invoicing",
    editorLayout: "line-items",
    counterpartyLabel: "Customer",
    counterpartyPlaceholder: "e.g. Eko Atlantic Suites Ltd",
    counterpartySuggestions: CUSTOMER_CHIPS,
    referenceLabel: "Invoice Number",
    defaultAccountOptions: SALES_ACCOUNTS,
    defaultDebitAccount: "1200 Trade Receivables",
    defaultCreditAccount: "4010 Sales Revenue",
    defaultPaymentMethod: "NIP Bank Transfer",
    paymentMethods: PAYMENT_IN_METHODS,
    supportsVat: true,
    defaultVatEnabled: true,
    supportsWht: true,
    defaultWhtRatePct: 0,
    simpleIntro: "Create a crisp customer invoice with 7.5% Nigeria VAT calculated automatically.",
    fullIntro: "Full enterprise Sales/Invoicing worksheet with payment terms, VAT/WHT split, and AR GL routing.",
    primaryActionLabel: "Post Sales Invoice",
    dateLabel: "Invoice Date",
    paymentMethodLabel: "Expected Payment Method",
    statusOptions: INVOICE_STATUS_OPTIONS,
    requireCounterpartyAndLines: true,
    requireRegisteredCounterparty: true,
    // Income accounts are picked per line (GL Account column in Full mode).
    extraFields: [
      { key: "paymentTerms", label: "Payment Terms", type: "select", options: ["Due on Receipt (COD)", "Net 7 Days", "Net 14 Days", "Net 15 Days", "Net 30 Days", "Net 60 Days", "Advance Retainer"], defaultValue: "Net 30 Days", includeInSimple: true, tab: "details" },
      { key: "customerPoRef", label: "Customer PO #", type: "text", placeholder: "e.g. LPO-9914", tab: "settlement" },
    ],
  },
  "invoice-time-expenses": {
    typeId: "invoice-time-expenses",
    editorLayout: "line-items",
    counterpartyLabel: "Client / Customer",
    counterpartyPlaceholder: "e.g. Victoria Island Fintech Hub",
    counterpartySuggestions: CUSTOMER_CHIPS,
    referenceLabel: "Time Invoice #",
    // Income only: a time & expense invoice earns consulting fees and re-bills costs. Sales
    // returns (a contra-revenue account) belong on a credit memo, not on an invoice line.
    defaultAccountOptions: ["4020 Consulting Revenue", "4025 Reimbursed Expenses", "4010 Sales Revenue"],
    defaultDebitAccount: "1200 Trade Receivables",
    defaultCreditAccount: "4020 Consulting Revenue",
    defaultPaymentMethod: "NIP Bank Transfer",
    paymentMethods: PAYMENT_IN_METHODS,
    supportsVat: true,
    defaultVatEnabled: true,
    supportsWht: true,
    defaultWhtRatePct: 5,
    simpleIntro: "Bill tracked hours and re-billed expenses in one clean invoice.",
    fullIntro: "Billable hours, re-billed expenses, 7.5% VAT and the customer's withholding tax on one page.",
    primaryActionLabel: "Post Invoice",
    // It is a customer invoice: same date label, statuses and checks as a sales invoice.
    dateLabel: "Invoice Date",
    paymentMethodLabel: "Expected Payment Method",
    statusOptions: INVOICE_STATUS_OPTIONS,
    requireCounterpartyAndLines: true,
    requireRegisteredCounterparty: true,
    lineKinds: true,
    singlePageFull: true,
    hidePaymentMethod: true,
    invoiceActions: true,
    // Save draft / Post / Void in place of the status picker; posted invoices are locked.
    draftPostVoidButtons: true,
    documentNoun: "Invoice",
    lockWhenPosted: true,
    repeatingInvoices: true,
    extraFields: [
      { key: "paymentTerms", label: "Payment Terms", type: "select", options: ["Due on Receipt (COD)", "Net 7 Days", "Net 14 Days", "Net 15 Days", "Net 30 Days", "Net 60 Days", "Advance Retainer"], defaultValue: "Net 30 Days", includeInSimple: true, tab: "details" },
      // The work period billed: also narrows the billable tickets offered to these dates.
      { key: "periodFrom", label: "Work Period From", type: "date", includeInSimple: true, tab: "details" },
      { key: "periodTo", label: "Work Period To", type: "date", includeInSimple: true, tab: "details" },
      // The job itself is picked in "Job / Project" above; this is the customer's own reference,
      // printed on the invoice, so it sits with the other header details.
      { key: "projectJobCode", label: "Customer PO / Project Ref", type: "text", placeholder: "e.g. LPO-9914", tab: "details" },
      { key: "repeatEvery", label: "Repeat This Invoice", type: "select", options: ["Doesn't repeat", "Monthly", "Quarterly"], defaultValue: "Doesn't repeat", tab: "details" },
    ],
  },
  "receive-money": {
    typeId: "receive-money",
    editorLayout: "settlement",
    counterpartyLabel: "Customer Paying",
    counterpartyPlaceholder: "e.g. Ikeja City Mall Pharmacy (leave empty for a walk-in cash sale)",
    counterpartySuggestions: CUSTOMER_CHIPS,
    referenceLabel: "Receipt #",
    defaultAccountOptions: [...SALES_ACCOUNTS, ...BANK_AND_CLEARING_ACCOUNTS],
    defaultDebitAccount: "1010 Zenith Bank Current (NGN)",
    defaultCreditAccount: "1200 Trade Receivables",
    defaultPaymentMethod: "Bank transfer",
    paymentMethods: ["Bank transfer", "Paystack / card", "POS terminal", "Cash", "Cheque"],
    supportsVat: true,
    defaultVatEnabled: false,
    supportsWht: true,
    defaultWhtRatePct: 0,
    simpleIntro: "Record money a customer paid: against their invoices, as credit on their account, or for a cash sale.",
    fullIntro: "Customer receipt: clears invoices, keeps customer credit, and records cash sales with 7.5% VAT.",
    primaryActionLabel: "Post Receipt",
    // How it was paid and where the money went are picked together (depositAccountPicker).
    hidePaymentMethod: true,
    depositAccountPicker: true,
    paymentAllocation: true,
    bankCharges: true,
    whtCertificates: true,
    partyBalanceSummary: true,
    draftPostVoidButtons: true,
    receiptSharing: true,
    hideDueDate: true,
    liveStockPicker: true,
    incomeOnlyLineAccounts: true,
    quietReferenceHint: true,
    extraFields: [
      { key: "bankReference", label: "Bank or Transfer Reference", type: "text", placeholder: "e.g. NIP session ID or PSK_99482101", includeInSimple: true, tab: "details" },
    ],
  },
  "finance-charge": {
    typeId: "finance-charge",
    editorLayout: "line-items",
    counterpartyLabel: "Customer",
    counterpartyPlaceholder: "e.g. Apapa Haulage & Ports Co.",
    counterpartySuggestions: CUSTOMER_CHIPS,
    referenceLabel: "Charge Ref #",
    defaultAccountOptions: ["4090 Finance Income", ...SALES_ACCOUNTS],
    defaultDebitAccount: "1200 Trade Receivables",
    defaultCreditAccount: "4090 Finance Income",
    // "How the charge is worked out" (finance-charge-rules.ts); older records saved
    // "Overdue Balance Assessment (2.5%)" / "Custom Flat Late Fee" and read as these.
    defaultPaymentMethod: "Percent of the overdue balance",
    paymentMethods: ["Percent of the overdue balance", "Flat fee per invoice"],
    paymentMethodLabel: "How the charge is worked out",
    // Late fees are outside VAT here (compensation, not a supply); WHT, if any, is taken when paid.
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Add an agreed late-payment charge to an overdue customer balance.",
    fullIntro: "Late-payment charge on overdue invoices: the customer owes it (receivables) and it is finance income.",
    primaryActionLabel: "Post Finance Charge",
    statusOptions: INVOICE_STATUS_OPTIONS,
    requireCounterpartyAndLines: true,
    requireRegisteredCounterparty: true,
    // The basis, rate and fee are set in the overdue-invoices panel, not a separate picker.
    hidePaymentMethod: true,
    invoiceActions: true,
    draftPostVoidButtons: true,
    documentNoun: "Finance Charge",
    lockWhenPosted: true,
    voidNeedsReason: true,
    incomeOnlyLineAccounts: true,
    offerUsualLineAccount: true,
    overdueInvoiceCharges: true,
    noStockLines: true,
    linePlaceholder: "e.g. Late-payment charge on INV-2026-104",
    lineDescriptionPrompt: "what is being charged",
    dueDateFromTerms: true,
    jobPickerFullOnly: true,
    extraFields: [
      { key: "paymentTerms", label: "Payment Terms", type: "select", options: ["Due on Receipt (COD)", "Net 7 Days", "Net 14 Days", "Net 15 Days", "Net 30 Days", "Net 60 Days"], defaultValue: "Due on Receipt (COD)", includeInSimple: true, tab: "details" },
    ],
  },
  "select-for-deposit": {
    typeId: "select-for-deposit",
    editorLayout: "deposit-slip",
    counterpartyLabel: "Bank Account It Went Into",
    counterpartyPlaceholder: "Pick the bank account",
    counterpartySuggestions: [],
    referenceLabel: "Deposit Slip #",
    defaultAccountOptions: BANK_AND_CLEARING_ACCOUNTS,
    defaultDebitAccount: "1110 Operating Bank Accounts (NGN)",
    defaultCreditAccount: "1108 Undeposited Funds",
    defaultPaymentMethod: "Cash and cheques over the counter",
    paymentMethods: ["Cash and cheques over the counter", "POS / Paystack settlement", "Cash vault drop", "Bank teller collection"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Bank the cash, cheques and POS takings you have already recorded.",
    fullIntro: "Moves receipts waiting in the till, Undeposited Funds or POS clearing into your bank account.",
    primaryActionLabel: "Post Deposit",
    dateLabel: "Date Banked",
    paymentMethodLabel: "How It Was Banked",
    hideDueDate: true,
    hidePaymentMethod: true,
    depositSlip: true,
    followWorkspaceMode: true,
    // Save draft / Post / Void in place of the status picker; posted deposits are locked.
    draftPostVoidButtons: true,
    documentNoun: "Deposit",
    lockWhenPosted: true,
    voidNeedsReason: true,
    voidDescription:
      "The deposit stays in the list marked Voided and a reversing entry takes it out of the bank account. The receipts on it are waiting to be banked again. This can't be undone.",
    fullTabLabels: { details: "Deposit Slip", accounting: "Accounting Entry", settlement: "Notes" },
    memoLabel: "Notes",
    extraFields: [
      { key: "tellerNumber", label: "Bank Teller / Settlement ID", type: "text", placeholder: "e.g. ZNB-DEP-8821", includeInSimple: true, tab: "details" },
    ],
  },
  "credit-memos": {
    typeId: "credit-memos",
    editorLayout: "line-items",
    counterpartyLabel: "Customer",
    counterpartyPlaceholder: "e.g. Eko Atlantic Suites Ltd",
    counterpartySuggestions: [],
    referenceLabel: "Credit Note #",
    // The usual account is Sales Returns (posting-rules role "salesReturns", created on first use).
    defaultAccountOptions: ["4050 Sales Returns & Allowances"],
    defaultDebitAccount: "4050 Sales Returns & Allowances",
    defaultCreditAccount: "1210 Trade Accounts Receivable",
    // How the credit is given (posting-rules.ts creditMemoKind). Older records saved
    // "AR Credit Adjustment" / "Cash / Transfer Refund" and read as "Take it off what they owe".
    defaultPaymentMethod: CREDIT_MEMO_METHOD_LABELS.reduce,
    paymentMethods: [
      CREDIT_MEMO_METHOD_LABELS.reduce,
      CREDIT_MEMO_METHOD_LABELS.refund,
      CREDIT_MEMO_METHOD_LABELS["refund-credit"],
    ],
    paymentMethodLabel: "How the credit is given",
    supportsVat: true,
    defaultVatEnabled: true,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Give a customer credit for returned goods, an overcharge or a cancelled service.",
    fullIntro: "Reverses the sale and its 7.5% VAT. The credit comes off what the customer owes, or is refunded from your bank.",
    primaryActionLabel: "Post Credit Note",
    statusOptions: [
      { value: "Posted", label: "Posted — credit given" },
      { value: "Draft", label: "Draft — not posted yet" },
      { value: "Voided", label: "Voided — cancelled, not posted" },
    ],
    requireCounterpartyAndLines: true,
    requireRegisteredCounterparty: true,
    lineDescriptionPrompt: "what is being credited",
    linePlaceholder: "e.g. 2 cartons returned damaged",
    hideDueDate: true,
    hidePaymentMethod: true,
    invoiceActions: true,
    draftPostVoidButtons: true,
    documentNoun: "Credit Note",
    lockWhenPosted: true,
    voidNeedsReason: true,
    incomeOnlyLineAccounts: true,
    offerUsualLineAccount: true,
    creditNotePanel: true,
    stockLinesKeepDocumentAccount: true,
    hideCounterpartyChips: true,
    journalPreviewTitle: "What this posts",
    extraFields: [
      { key: "returnReason", label: "Reason for the credit", type: "text", placeholder: "e.g. Damaged cartons returned", includeInSimple: true, tab: "details" },
    ],
  },

  // 2. Money Out
  "select-for-purchase-orders": {
    typeId: "select-for-purchase-orders",
    editorLayout: "requisition",
    requisitionWorkflow: true,
    freeTextCounterparty: true,
    counterpartyLabel: "Batch name",
    counterpartyPlaceholder: "e.g. December restock, Ikeja",
    counterpartySuggestions: [],
    referenceLabel: "Request number",
    dateLabel: "Request date",
    dueDateLabel: "Needed by",
    memoLabel: "Notes",
    defaultAccountOptions: EXPENSE_AND_INVENTORY_ACCOUNTS,
    defaultDebitAccount: "Non-Posting Requisition Batch",
    defaultCreditAccount: "Converted to Purchase Orders",
    defaultPaymentMethod: "Purchase request",
    paymentMethods: ["Purchase request"],
    hidePaymentMethod: true,
    statusOptions: REQUISITION_STATUS_OPTIONS,
    defaultStatus: "Pending",
    requireCounterpartyAndLines: true,
    singlePageFull: true,
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "List the stock to buy, get it approved, then turn it into purchase orders, one per supplier.",
    fullIntro: "List the stock to buy, get it approved, then turn it into purchase orders, one per supplier.",
    primaryActionLabel: "Send for approval",
    noStockLines: true,
    extraFields: [],
  },
  "purchase-orders": {
    typeId: "purchase-orders",
    editorLayout: "line-items",
    counterpartyLabel: "Vendor / Supplier",
    counterpartyPlaceholder: "e.g. Dangote Cement Depot (Apapa)",
    counterpartySuggestions: VENDOR_CHIPS,
    referenceLabel: "PO Number",
    defaultAccountOptions: EXPENSE_AND_INVENTORY_ACCOUNTS,
    // Nothing posts: no accounts are named on the saved order (usePurchaseOrderEditor.ts).
    defaultDebitAccount: "",
    defaultCreditAccount: "",
    // The payment terms field is saved as the payment method too (older orders keep theirs).
    defaultPaymentMethod: "Net 14 Days",
    paymentMethods: [],
    supportsVat: true,
    defaultVatEnabled: true,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Order goods from a supplier: what you want, where to deliver it and by when.",
    fullIntro: "Order goods from a supplier: what you want, where to deliver it and by when.",
    primaryActionLabel: "Issue purchase order",
    dateLabel: "Order date",
    dueDateLabel: "Expected delivery",
    memoLabel: "Notes to supplier",
    defaultStatus: "Draft",
    statusOptions: PO_STATUS_OPTIONS,
    requireCounterpartyAndLines: true,
    requireRegisteredCounterparty: true,
    lineDescriptionPrompt: "what is being ordered",
    hidePaymentMethod: true,
    hideCounterpartyChips: true,
    singlePageFull: true,
    purchaseOrderWorkflow: true,
    quietReferenceHint: true,
    purchaseLineAccounts: true,
    hideHeaderTotal: true,
    perLineVatOnly: true,
    extraFields: [
      { key: "shipToWarehouse", label: "Deliver to", type: "text", placeholder: "Your address or warehouse", includeInSimple: true, tab: "details" },
      { key: "paymentTerms", label: "Payment terms", type: "select", options: [...PO_PAYMENT_TERMS], defaultValue: "Net 14 Days", includeInSimple: true, tab: "details" },
      { key: "shipVia", label: "Transport", type: "text", placeholder: "e.g. Supplier's truck", includeInSimple: true, tab: "details" },
    ],
  },
  "purchases-receive-inventory": {
    typeId: "purchases-receive-inventory",
    editorLayout: "line-items",
    counterpartyLabel: "Supplier",
    counterpartyPlaceholder: "e.g. Oando Lubricants & Diesel Ltd",
    counterpartySuggestions: VENDOR_CHIPS,
    referenceLabel: "Receipt number",
    dateLabel: "Date received",
    defaultAccountOptions: EXPENSE_AND_INVENTORY_ACCOUNTS,
    defaultDebitAccount: "1300 Inventory Asset",
    defaultCreditAccount: "2125 Goods Received Not Invoiced",
    // How it is settled is chosen in the goods receipt panel (goods-receipt-rules.ts); the
    // choice's label is saved as the payment method for lists and printing.
    defaultPaymentMethod: "Supplier will send a bill later",
    paymentMethods: ["Supplier will send a bill later", "Supplier's invoice came with the goods", "Paid now from a bank account"],
    hidePaymentMethod: true,
    supportsVat: true,
    defaultVatEnabled: true,
    supportsWht: true,
    defaultWhtRatePct: 0,
    simpleIntro: "Record goods a supplier delivered. Stock goes up as soon as you post.",
    fullIntro: "Record goods a supplier delivered, against a purchase order if there is one, with any freight, clearing or duty.",
    primaryActionLabel: "Post Goods Receipt",
    requireCounterpartyAndLines: true,
    requireRegisteredCounterparty: true,
    lineDescriptionPrompt: "the goods received",
    // Save draft / Post / Void in place of the status picker; a posted receipt is locked.
    draftPostVoidButtons: true,
    documentNoun: "Goods Receipt",
    lockWhenPosted: true,
    voidNeedsReason: true,
    voidDescription:
      "Its entry is reversed and the stock comes back off the shelf. It stays in the list marked Voided, so the number isn't reused.",
    liveStockPicker: true,
    purchaseLineAccounts: true,
    prefillFromPurchaseOrder: true,
    dueDateFromTerms: true,
    jobPickerFullOnly: true,
    memoLabel: "Notes",
    journalPreviewTitle: "What this posts to your books",
    fullTabLabels: { details: "Goods", accounting: "Tax & accounts", settlement: "Delivery & notes" },
    modeLabels: { simple: "Simple", full: "Full" },
    goodsReceipt: true,
    vendorTermsDefaults: true,
    extraFields: [
      { key: "vendorInvoiceNo", label: "Supplier invoice number", type: "text", placeholder: "e.g. INV-8821 (if it came with the goods)", includeInSimple: true, tab: "details" },
      { key: "paymentTerms", label: "Supplier payment terms", type: "select", options: ["Due on Receipt (COD)", "Net 7 Days", "Net 14 Days", "Net 15 Days", "Net 30 Days", "Net 60 Days"], defaultValue: "Net 30 Days", tab: "details" },
      { key: "waybillRef", label: "Waybill / delivery note number", type: "text", placeholder: "e.g. WB-7710", includeInSimple: true, tab: "settlement" },
      { key: "receivingLocation", label: "Received at", type: "text", placeholder: "e.g. Ikeja Main Warehouse", tab: "settlement" },
    ],
  },
  bills: {
    typeId: "bills",
    editorLayout: "line-items",
    counterpartyLabel: "Supplier",
    counterpartyPlaceholder: "e.g. MainOne Fiber & Cloud Services",
    counterpartySuggestions: VENDOR_CHIPS,
    referenceLabel: "Bill number",
    dateLabel: "Bill date",
    defaultAccountOptions: EXPENSE_AND_INVENTORY_ACCOUNTS,
    defaultDebitAccount: "6145 Software & Fiber / Expense",
    defaultCreditAccount: "2010 Trade Payables",
    defaultPaymentMethod: "NIP Transfer on Due Date",
    paymentMethods: PAYMENT_OUT_METHODS,
    // A bill isn't a payment: how it is paid is chosen on the supplier payment.
    hidePaymentMethod: true,
    supportsVat: true,
    defaultVatEnabled: true,
    supportsWht: true,
    defaultWhtRatePct: 5,
    simpleIntro: "Enter a supplier's bill so you know what you owe and when it is due.",
    fullIntro: "Split the bill across accounts, set VAT and WHT per line, and attach the supplier's invoice.",
    primaryActionLabel: "Post Bill",
    // A bill needs a supplier from Admin and lines that say what was bought.
    requireCounterpartyAndLines: true,
    requireRegisteredCounterparty: true,
    lineDescriptionPrompt: "what was bought",
    // Lines go to stock, equipment or expenses only (never bank, receivables, tax or income).
    purchaseLineAccounts: true,
    // Save draft / Post / Void in place of the status picker; a posted bill is locked.
    draftPostVoidButtons: true,
    documentNoun: "Bill",
    lockWhenPosted: true,
    voidNeedsReason: true,
    voidBlockedByPayments: true,
    voidReasonPlaceholder: "e.g. Entered twice, or the supplier cancelled their invoice",
    voidDescription:
      "Its entry is reversed, so you no longer owe it. It stays in the list marked Voided, so the number isn't reused. This can't be undone.",
    // After posting, the bill opens as saved: attach the supplier's invoice or pay it from there.
    openSavedAfterCreate: true,
    payNowLink: true,
    documentAttachments: {
      title: "Supplier's invoice",
      chooseLabel: "Choose a photo or PDF of the supplier's invoice",
      saveFirstNote: "Save or post the bill first, then attach a photo or PDF of the supplier's invoice.",
    },
    perLineVatOnly: true,
    hideHeaderTotal: true,
    chipsUntilPicked: true,
    supplierPositionCard: true,
    whtDoubleWithoutTin: true,
    lineWhtRates: true,
    netPayableLabel: "You pay the supplier (after WHT):",
    repeatingInvoices: true,
    jobPickerNote: "Its cost counts toward this job's profit.",
    memoLabel: "Notes",
    journalPreviewTitle: "What this posts to your books",
    fullTabLabels: { details: "Bill", accounting: "Tax & accounts", settlement: "Attachments & notes" },
    modeLabels: { simple: "Simple", full: "Full" },
    prefillFromPurchaseOrder: true,
    billFromReceipts: true,
    extraFields: [
      { key: "paymentTerms", label: "Payment terms", type: "select", options: PO_PAYMENT_TERMS, defaultValue: "Net 30 Days", includeInSimple: true, tab: "details" },
      { key: "vendorInvoiceNo", label: "Supplier's invoice number", type: "text", placeholder: "e.g. MO-INV-8821", includeInSimple: true, tab: "details" },
      { key: "repeatEvery", label: "Repeat this bill", type: "select", options: ["Doesn't repeat", "Monthly", "Quarterly"], defaultValue: "Doesn't repeat", tab: "details" },
      { key: "vendorTin", label: "Supplier TIN", type: "text", placeholder: "e.g. 10482910-0001", tab: "accounting" },
    ],
  },
  "select-for-payment": {
    typeId: "select-for-payment",
    editorLayout: "settlement",
    // The run's own label; the suppliers are on its lines.
    counterpartyLabel: "Run name (optional)",
    counterpartyPlaceholder: "e.g. Friday supplier payments",
    counterpartySuggestions: [],
    referenceLabel: "Run number",
    defaultAccountOptions: [],
    defaultDebitAccount: "2110 Trade Accounts Payable",
    defaultCreditAccount: "1110 Operating Bank Accounts (NGN)",
    defaultPaymentMethod: "Bank bulk upload",
    paymentMethods: PAYMENT_RUN_METHODS,
    supportsVat: false,
    defaultVatEnabled: false,
    // WHT is held back per bill on the run's lines (payment-run-rules.ts), not page-wide.
    supportsWht: true,
    defaultWhtRatePct: 0,
    simpleIntro: "Pick unpaid supplier bills and pay them in one go.",
    fullIntro: "Pick unpaid supplier bills and pay them in one go.",
    primaryActionLabel: "Pay now",
    dateLabel: "Payment date",
    memoLabel: "Notes",
    journalPreviewTitle: "The journal entry",
    hideDueDate: true,
    hidePaymentMethod: true,
    freeTextCounterparty: true,
    hideCounterpartyChips: true,
    quietReferenceHint: true,
    paymentRun: true,
    documentNoun: "Payment Run",
    voidNeedsReason: true,
    voidReasonPlaceholder: "e.g. paid the wrong bill",
    voidDescription:
      "The run stays in the list marked Voided and a reversing entry puts the money back in the bank account. The bills it paid are owed again. This can't be undone.",
    extraFields: [],
  },
  payments: {
    typeId: "payments",
    editorLayout: "settlement",
    counterpartyLabel: "Supplier",
    counterpartyPlaceholder: "e.g. Eko Electricity Distribution (EKEDC)",
    counterpartySuggestions: VENDOR_CHIPS,
    referenceLabel: "Payment number",
    dateLabel: "Payment date",
    defaultAccountOptions: [...EXPENSE_AND_INVENTORY_ACCOUNTS, ...BANK_AND_CLEARING_ACCOUNTS],
    defaultDebitAccount: "2010 Trade Payables",
    defaultCreditAccount: "1020 GTBank Operations (NGN)",
    defaultPaymentMethod: "Bank transfer (NIP)",
    paymentMethods: ["Bank transfer (NIP)", "Cheque", "Debit card / POS", "Cash"],
    supportsVat: true,
    defaultVatEnabled: false,
    supportsWht: true,
    defaultWhtRatePct: 0,
    simpleIntro: "Pay a supplier's bills, pay for something bought without a bill, or pay an advance.",
    fullIntro: "Pay bills, items bought for cash (with 7.5% VAT) and advances, and see exactly what it posts.",
    primaryActionLabel: "Post Payment",
    // How it was paid and the account it left from are picked together (useSupplierPaymentEditor.ts).
    supplierPayment: true,
    hidePaymentMethod: true,
    // Save draft / Post / Void in place of the status picker; a posted payment is locked.
    draftPostVoidButtons: true,
    documentNoun: "Payment",
    lockWhenPosted: true,
    voidNeedsReason: true,
    voidReasonPlaceholder: "e.g. Paid the wrong bill, or the transfer failed",
    voidDescription:
      "Its entry is reversed, so the money is back in the account and the bills it paid are owed again. It stays in the list marked Voided, so the number isn't reused. This can't be undone.",
    // A payment is made on the day: no due date.
    hideDueDate: true,
    // Items bought go to stock, equipment or expenses only (never bank, receivables, tax or income).
    purchaseLineAccounts: true,
    liveStockPicker: true,
    // After posting, the payment opens as saved: print the voucher or send the remittance advice.
    openSavedAfterCreate: true,
    documentAttachments: {
      title: "Receipt or proof of payment",
      chooseLabel: "Choose a photo or PDF of the supplier's receipt or the transfer confirmation",
      saveFirstNote: "Save or post the payment first, then attach the supplier's receipt or the transfer confirmation.",
    },
    // No bill-only "what you owe" card: the payment panel shows the whole balance, older amounts included.
    chipsUntilPicked: true,
    quietReferenceHint: true,
    memoLabel: "Note",
    journalPreviewTitle: "What this posts to your books",
    fullTabLabels: { details: "Payment", accounting: "Tax & accounts", settlement: "Attachments & notes" },
    modeLabels: { simple: "Simple", full: "Full" },
    extraFields: [
      { key: "bankReference", label: "Bank transfer reference", type: "text", placeholder: "e.g. NIP session ID or cheque number", includeInSimple: true, tab: "details" },
    ],
  },
  "write-checks": {
    typeId: "write-checks",
    editorLayout: "line-items",
    counterpartyLabel: "Payee",
    counterpartyPlaceholder: "e.g. Lagos State Signage & Advertisement Agency",
    counterpartySuggestions: VENDOR_CHIPS,
    referenceLabel: "Payment number",
    dateLabel: "Payment date",
    defaultAccountOptions: EXPENSE_AND_INVENTORY_ACCOUNTS,
    defaultDebitAccount: "6220 Licenses & Permits / Expense",
    defaultCreditAccount: "1010 Zenith Bank Current (NGN)",
    defaultPaymentMethod: "Cheque",
    paymentMethods: ["Cheque", "Bank transfer (NIP)", "Debit card / POS", "Cash"],
    // How it was paid and the account it left from are picked together (useCheckEditor.ts).
    checkPayment: true,
    // "Write a replacement" on a cheque void opens a new cheque copied from the voided one.
    reissueFromVoid: true,
    hidePaymentMethod: true,
    supportsVat: true,
    defaultVatEnabled: true,
    // VAT is ticked on each line it applies to (no page-wide switch that ticks nothing). Lines
    // start unticked: much paid directly (permits, rent, fuel, small buys) carries no VAT to claim.
    perLineVatOnly: true,
    newLineVat: false,
    supportsWht: true,
    defaultWhtRatePct: 0,
    simpleIntro: "Pay for something straight away by cheque, transfer, card or cash, without a bill first.",
    fullIntro: "Split the payment across accounts, set VAT and WHT per line, and see exactly what it posts.",
    primaryActionLabel: "Post Payment",
    // A payment needs a payee and lines that say what was paid for.
    requireCounterpartyAndLines: true,
    lineDescriptionPrompt: "what was paid for",
    // Lines go to stock, equipment or expenses only (never bank, receivables, tax or income).
    purchaseLineAccounts: true,
    // Each line says where the money went, in Simple mode too.
    simpleLineAccounts: true,
    lineAccountLabel: "Account",
    // Save draft / Post / Void in place of the status picker; a posted cheque is locked.
    draftPostVoidButtons: true,
    documentNoun: "Payment",
    lockWhenPosted: true,
    voidNeedsReason: true,
    voidReasonPlaceholder: "e.g. Cheque spoiled, or paid the wrong supplier",
    voidDescription:
      "Its entry is reversed, so the money is back in the account. It stays in the list marked Voided, so neither the payment number nor the cheque leaf is used again. This can't be undone.",
    // A payment is made on the day: no due date.
    hideDueDate: true,
    hideHeaderTotal: true,
    liveStockPicker: true,
    // After posting, the payment opens as saved: attach the receipt, print the voucher or void it.
    openSavedAfterCreate: true,
    documentAttachments: {
      title: "Receipt or proof of payment",
      chooseLabel: "Choose a photo or PDF of the receipt, invoice or transfer confirmation",
      saveFirstNote: "Save or post the payment first, then attach the receipt or the transfer confirmation.",
    },
    chipsUntilPicked: true,
    quietReferenceHint: true,
    // A picked supplier's WHT rate and TIN fill in; WHT doubles without a TIN; rates per line.
    vendorTermsDefaults: true,
    whtDoubleWithoutTin: true,
    lineWhtRates: true,
    netPayableLabel: "Payee receives (after WHT):",
    repeatingInvoices: true,
    jobPickerNote: "Its cost counts toward this job's profit.",
    memoLabel: "Note",
    journalPreviewTitle: "What this posts to your books",
    fullTabLabels: { details: "Payment", accounting: "Tax & accounts", settlement: "Attachments & notes" },
    modeLabels: { simple: "Simple", full: "Full" },
    extraFields: [
      { key: "repeatEvery", label: "Repeat this payment", type: "select", options: ["Doesn't repeat", "Monthly", "Quarterly"], defaultValue: "Doesn't repeat", tab: "details" },
      { key: "vendorTin", label: "Payee TIN", type: "text", placeholder: "e.g. 10482910-0001", tab: "accounting" },
    ],
  },
  "vendor-credit-memos": {
    typeId: "vendor-credit-memos",
    editorLayout: "line-items",
    counterpartyLabel: "Supplier",
    counterpartyPlaceholder: "e.g. Oando Lubricants & Diesel Ltd",
    counterpartySuggestions: VENDOR_CHIPS,
    referenceLabel: "Credit number",
    dateLabel: "Credit date",
    defaultAccountOptions: EXPENSE_AND_INVENTORY_ACCOUNTS,
    defaultDebitAccount: "2010 Trade Payables",
    defaultCreditAccount: "1300 Inventory Asset",
    // How the credit is settled (posting-rules.ts supplierCreditKind). Older records saved
    // "Supplier Debit Note", "Apply to Open Bill" or "Cash Refund" and read as taken off what you owe.
    defaultPaymentMethod: SUPPLIER_CREDIT_METHOD_LABELS.reduce,
    paymentMethods: [SUPPLIER_CREDIT_METHOD_LABELS.reduce, SUPPLIER_CREDIT_METHOD_LABELS.refund],
    paymentMethodLabel: "How the credit is settled",
    supportsVat: true,
    defaultVatEnabled: true,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Record goods sent back to a supplier, an overcharge or a rebate they gave you.",
    fullIntro: "Reverses the purchase and its 7.5% VAT (and any WHT its bill held back). It comes off what you owe, or the supplier refunds you.",
    primaryActionLabel: "Post Supplier Credit",
    statusOptions: [
      { value: "Posted", label: "Posted — credit recorded" },
      { value: "Draft", label: "Draft — not posted yet" },
      { value: "Voided", label: "Voided — cancelled, not posted" },
    ],
    // A credit is owed by a supplier account, with lines that say what is credited.
    requireCounterpartyAndLines: true,
    requireRegisteredCounterparty: true,
    lineDescriptionPrompt: "what is being credited",
    linePlaceholder: "e.g. 2 cartons returned damaged",
    // Lines go back to stock, equipment or expenses only (never bank, receivables, tax or income).
    purchaseLineAccounts: true,
    hidePaymentMethod: true,
    hideDueDate: true,
    hideCounterpartyChips: true,
    draftPostVoidButtons: true,
    documentNoun: "Supplier Credit",
    lockWhenPosted: true,
    voidNeedsReason: true,
    voidReasonPlaceholder: "e.g. Entered twice, or the supplier withdrew the credit",
    voidDescription:
      "Its entry is reversed, so the credit no longer comes off what you owe. It stays in the list marked Voided, so the number isn't reused. This can't be undone.",
    openSavedAfterCreate: true,
    supplierCreditPanel: true,
    // Live quantities in the stock search, and a warning before sending back more than is on hand.
    liveStockPicker: true,
    jobPickerNote: "It lowers this job's costs.",
    memoLabel: "Notes",
    journalPreviewTitle: "What this posts to your books",
    fullTabLabels: { details: "Credit", accounting: "Tax & accounts", settlement: "Notes" },
    modeLabels: { simple: "Simple", full: "Full" },
    extraFields: [
      {
        key: "creditReason",
        label: "Reason for the credit",
        type: "select",
        options: ["Goods returned", "Damaged or faulty goods", "Overcharged on the bill", "Rebate or discount", "Other"],
        defaultValue: "Goods returned",
        includeInSimple: true,
        tab: "details",
      },
    ],
  },

  // 3. Banking & Register
  "account-register": {
    typeId: "account-register",
    editorLayout: "line-items",
    counterpartyLabel: "Bank or cash account",
    counterpartyPlaceholder: "Pick the account",
    counterpartySuggestions: [],
    referenceLabel: "Entry number",
    dateLabel: "Date",
    // Only a fallback before the chart loads: lines start on the direction's account
    // (bank-register-rules.ts) and the bank is picked from the chart.
    defaultAccountOptions: [],
    defaultDebitAccount: "1110 Operating Bank Accounts (NGN)",
    defaultCreditAccount: "6900 General Operating Expenses",
    defaultPaymentMethod: "",
    paymentMethods: [],
    hidePaymentMethod: true,
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Record money that went in or out of a bank or cash account, or moved between them.",
    fullIntro: "Money in, money out or a transfer, with bank charges and exactly what it posts.",
    primaryActionLabel: "Post Entry",
    bankRegister: true,
    noStockLines: true,
    lineDescriptionPrompt: "what the money was for",
    // Save draft / Post / Void in place of the status picker; a posted entry is locked.
    draftPostVoidButtons: true,
    documentNoun: "Entry",
    lockWhenPosted: true,
    voidNeedsReason: true,
    voidReasonPlaceholder: "e.g. Entered twice, or the bank reversed it",
    voidDescription:
      "Its entry is reversed, so the account is back where it was. It stays in the list marked Voided, so the number isn't used again. This can't be undone.",
    hideDueDate: true,
    hideHeaderTotal: true,
    singlePageFull: true,
    memoLabel: "Note",
    journalPreviewTitle: "What this posts",
    modeLabels: { simple: "Simple", full: "Full" },
    // After posting, the entry opens as saved: attach the slip, mark it cleared or void it there.
    openSavedAfterCreate: true,
    documentAttachments: {
      title: "Bank slip or receipt",
      chooseLabel: "Choose a photo or PDF of the deposit slip, receipt or transfer confirmation",
      saveFirstNote: "Save or post the entry first, then attach the slip or confirmation.",
    },
    extraFields: [],
  },
  "account-reconciliation": {
    typeId: "account-reconciliation",
    editorLayout: "reconcile-clear",
    counterpartyLabel: "Bank Account Reconciled",
    counterpartyPlaceholder: "e.g. Zenith Bank Current (•••• 4821)",
    counterpartySuggestions: BANK_CHIPS,
    referenceLabel: "Recon Batch #",
    defaultAccountOptions: BANK_AND_CLEARING_ACCOUNTS,
    defaultDebitAccount: "1010 Zenith Bank Current (Cleared)",
    defaultCreditAccount: "Unreconciled Bank Clearing",
    defaultPaymentMethod: "Statement Synced",
    paymentMethods: ["PDF Bank Statement", "Manual Statement Check", "Paystack Settlement Sync"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Compare your bank statement ending balance with NairaBooks and mark items cleared.",
    fullIntro: "Statement-to-GL Reconciliation worksheet tracking cleared deposits, payouts, and variance.",
    primaryActionLabel: "Complete Reconciliation",
    extraFields: [
      { key: "statementEndingBalance", label: "Statement Ending Balance (₦)", type: "number", defaultValue: "18420000", includeInSimple: true, tab: "details" },
      { key: "statementDate", label: "Statement Cutoff Date", type: "date", includeInSimple: true, tab: "settlement" },
    ],
  },
  "void-checks": {
    typeId: "void-checks",
    editorLayout: "reconcile-clear",
    counterpartyLabel: "Payee",
    counterpartyPlaceholder: "From the cheque",
    counterpartySuggestions: [],
    hideCounterpartyChips: true,
    referenceLabel: "Void number",
    dateLabel: "Void date",
    defaultAccountOptions: BANK_AND_CLEARING_ACCOUNTS,
    defaultDebitAccount: "Bank account the cheque was drawn on",
    defaultCreditAccount: "The cheque's own accounts (reversed)",
    defaultPaymentMethod: "Cheque",
    paymentMethods: ["Cheque"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Void a cheque that won't be cashed: its entry comes back out of the books and it stays on record.",
    fullIntro: "Void a cheque that won't be cashed: its entry comes back out of the books and it stays on record.",
    primaryActionLabel: "Void cheque",
    chequeVoid: true,
    hideDueDate: true,
    draftPostVoidButtons: true,
    lockWhenPosted: true,
    voidNeedsReason: true,
    openSavedAfterCreate: true,
    documentNoun: "Entry",
    voidDescription:
      "This older void put the money back in the bank against Trade Payables. Voiding it takes that entry back out; the void stays in the list marked Voided. This can't be undone.",
    voidReasonPlaceholder: "e.g. Posted to the wrong account",
    extraFields: [],
  },

  // 4. Time & Payroll
  "time-expense": {
    typeId: "time-expense",
    editorLayout: "line-items",
    counterpartyLabel: "Employee / Contractor",
    counterpartyPlaceholder: "Type or pick a staff member",
    counterpartySuggestions: [],
    referenceLabel: "Ticket number",
    defaultAccountOptions: ["6180 Travel & Field Expenses"],
    defaultDebitAccount: "6180 Travel & Field Expenses",
    defaultCreditAccount: "2230 Staff Expense Claims Payable",
    defaultPaymentMethod: TICKET_PAYMENT_METHODS[0]!,
    paymentMethods: TICKET_PAYMENT_METHODS,
    paymentMethodLabel: "How was it paid?",
    // Input VAT only from a VAT invoice in the company's name: off unless switched on.
    supportsVat: true,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Record staff hours, site transport, or out-of-pocket expenses for reimbursement or billing.",
    fullIntro: "Hours and expenses for a staff member, the job or customer they are billed to, and the expense accounts they post to.",
    primaryActionLabel: "Post Ticket",
    staffTicket: true,
    chipsUntilPicked: true,
    expenseLineAccounts: true,
    noStockLines: true,
    linePlaceholder: "What was it for? e.g. Taxi to Ikoyi site",
    lineDescriptionPrompt: "what the money was spent on",
    singleTotalWithoutVat: true,
    draftPostVoidButtons: true,
    lockWhenPosted: true,
    voidNeedsReason: true,
    openSavedAfterCreate: true,
    hideDueDate: true,
    memoLabel: "Notes",
    documentNoun: "Ticket",
    voidDescription:
      "Voiding takes this ticket's entry back out of the books; the ticket stays in the list marked Voided. This can't be undone.",
    voidReasonPlaceholder: "e.g. Claimed twice",
    documentAttachments: {
      title: "Receipts",
      chooseLabel: "Choose a photo or PDF of the receipt",
      saveFirstNote: "Save the ticket first (as a draft or posted), then attach photos or PDFs of the receipts.",
    },
    extraFields: [
      { key: "billableToClient", label: "Billable to Customer?", type: "select", options: ["Yes — Billable to Client", "No — Internal Overhead"], defaultValue: "Yes — Billable to Client", includeInSimple: true, tab: "details" },
      // Time logged on the ticket. A time & expense invoice bills these hours at the ticket's
      // rate, else the staff member's bill rate, else the job's or customer's rate.
      { key: "hours", label: "Billable Hours", type: "number", placeholder: "e.g. 6.5", includeInSimple: true, tab: "details" },
      { key: "rate", label: "Bill Rate (₦/hr, optional)", type: "text", placeholder: "Blank = staff / job / customer rate", tab: "details" },
      // The job is picked from Admin → Jobs above; older tickets' typed job names are still
      // matched when billing (time-billing.ts) and shown on the ticket.
    ],
  },
  "select-for-payroll": {
    typeId: "select-for-payroll",
    editorLayout: "settlement",
    pageTitle: "Pay staff in a batch",
    counterpartyLabel: "Batch name",
    counterpartyPlaceholder: "e.g. December 2026 salaries",
    counterpartySuggestions: [],
    freeTextCounterparty: true,
    hideCounterpartyChips: true,
    referenceLabel: "Batch no.",
    quietReferenceHint: true,
    dateLabel: "Payment date",
    hideDueDate: true,
    defaultAccountOptions: ["6110 Staff Salaries", ...ALL_GL_ACCOUNTS.slice(0, 4)],
    defaultDebitAccount: "6110 Staff Salaries",
    defaultCreditAccount: "Bank · PAYE, pension and NHF owed",
    defaultPaymentMethod: "Salary",
    paymentMethods: ["Salary", "Bonus"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Tick the staff to pay. Tax, pension and net pay are worked out from their records in Admin.",
    fullIntro: "Tick the staff to pay. Tax, pension and net pay are worked out from their records in Admin.",
    primaryActionLabel: "Post payroll",
    payrollBatch: true,
    draftPostVoidButtons: true,
    lockWhenPosted: true,
    voidNeedsReason: true,
    openSavedAfterCreate: true,
    hideHeaderTotal: true,
    documentNoun: "Batch",
    voidDescription:
      "The batch stays in the list marked Voided, and a reversing entry takes the pay, tax and pension out of the books. Money already sent from the bank isn't called back. This can't be undone.",
    voidReasonPlaceholder: "e.g. Wrong month, paid the wrong staff",
    extraFields: [],
  },
  "payroll-entry": {
    typeId: "payroll-entry",
    editorLayout: "settlement",
    counterpartyLabel: "Employee",
    counterpartyPlaceholder: "Type or pick a staff member",
    counterpartySuggestions: [],
    hideCounterpartyChips: true,
    referenceLabel: "Payslip no.",
    quietReferenceHint: true,
    dateLabel: "Payment date",
    hideDueDate: true,
    defaultAccountOptions: ["6110 Staff Salaries"],
    defaultDebitAccount: "6110 Staff Salaries",
    defaultCreditAccount: "Bank · PAYE, pension and NHF owed",
    defaultPaymentMethod: "Bank transfer",
    paymentMethods: ["Bank transfer", "Cheque", "Cash"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Pick a staff member: their pay loads from Admin, and PAYE, pension and NHF are worked out.",
    fullIntro: "Pick a staff member: their pay loads from Admin, and PAYE, pension and NHF are worked out.",
    primaryActionLabel: "Post payslip",
    payslipFromStaff: true,
    journalPreviewTitle: "The entry this makes",
    draftPostVoidButtons: true,
    lockWhenPosted: true,
    voidNeedsReason: true,
    openSavedAfterCreate: true,
    hideHeaderTotal: true,
    documentNoun: "Payslip",
    voidDescription:
      "The payslip stays in the list marked Voided, and a reversing entry takes the pay, tax and pension out of the books. Money already sent from the bank isn't called back. This can't be undone.",
    voidReasonPlaceholder: "e.g. Wrong month, wrong amount",
    extraFields: [],
  },

  // 5. Ledger & Stock
  "general-journal": {
    typeId: "general-journal",
    editorLayout: "settlement",
    counterpartyLabel: "What is this for?",
    counterpartyPlaceholder: "e.g. Van depreciation, December 2026",
    counterpartySuggestions: [],
    freeTextCounterparty: true,
    hideCounterpartyChips: true,
    referenceLabel: "Journal no.",
    quietReferenceHint: true,
    dateLabel: "Date",
    hideDueDate: true,
    defaultAccountOptions: [],
    defaultDebitAccount: "Debits",
    defaultCreditAccount: "Credits",
    defaultPaymentMethod: "Double-Entry Journal",
    paymentMethods: [],
    hidePaymentMethod: true,
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Move amounts between accounts: depreciation, accruals, owner's money and corrections.",
    fullIntro: "Move amounts between accounts: depreciation, accruals, owner's money and corrections.",
    primaryActionLabel: "Post journal",
    journalEntry: true,
    draftPostVoidButtons: true,
    lockWhenPosted: true,
    voidNeedsReason: true,
    openSavedAfterCreate: true,
    hideHeaderTotal: true,
    documentNoun: "Journal",
    voidDescription:
      "The journal stays in the list marked Voided, and a reversing entry takes it out of the books. If it was set to reverse on a later date, that reversal is voided too. This can't be undone.",
    voidReasonPlaceholder: "e.g. Wrong account, entered twice",
    documentAttachments: {
      title: "Supporting documents",
      chooseLabel: "Choose a photo or PDF that supports this journal",
      saveFirstNote: "Save the journal first (as a draft or posted), then attach the working or document behind it.",
    },
    extraFields: [],
  },
  "inventory-adjustments": {
    typeId: "inventory-adjustments",
    editorLayout: "settlement",
    counterpartyLabel: "Where counted",
    counterpartyPlaceholder: "e.g. Ikeja main store",
    counterpartySuggestions: [],
    freeTextCounterparty: true,
    hideCounterpartyChips: true,
    referenceLabel: "Count no.",
    quietReferenceHint: true,
    dateLabel: "Date counted",
    hideDueDate: true,
    defaultAccountOptions: [],
    defaultDebitAccount: "Stock differences",
    defaultCreditAccount: "Stock",
    defaultPaymentMethod: "Stock count",
    paymentMethods: [],
    hidePaymentMethod: true,
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Count what is on the shelf, type it in, and the books are corrected to match.",
    fullIntro: "Count what is on the shelf, type it in, and the books are corrected to match.",
    primaryActionLabel: "Post stock count",
    stockCount: true,
    journalPreviewTitle: "The entry this makes",
    jobPickerNote: "The loss or gain on this count goes into the job's profit.",
    draftPostVoidButtons: true,
    lockWhenPosted: true,
    voidNeedsReason: true,
    openSavedAfterCreate: true,
    hideHeaderTotal: true,
    documentNoun: "Stock count",
    voidDescription:
      "The count stays in the list marked Voided, and a reversing entry takes it out of the books. The stock goes back to what it was before the count. This can't be undone.",
    voidReasonPlaceholder: "e.g. Counted the wrong store, typed 30 instead of 300",
    documentAttachments: {
      title: "Photos and signed count sheet",
      chooseLabel: "Choose a photo or PDF that supports this count",
      saveFirstNote: "Save the count first (as a draft or posted), then attach photos of damaged stock or the signed sheet.",
    },
    extraFields: [],
  },
  assemblies: {
    typeId: "assemblies",
    editorLayout: "settlement",
    counterpartyLabel: "Item built",
    counterpartyPlaceholder: "",
    counterpartySuggestions: [],
    hideCounterpartyChips: true,
    referenceLabel: "Build no.",
    quietReferenceHint: true,
    dateLabel: "Date built",
    hideDueDate: true,
    defaultAccountOptions: [],
    defaultDebitAccount: "Stock",
    defaultCreditAccount: "Stock",
    defaultPaymentMethod: "Build",
    paymentMethods: [],
    hidePaymentMethod: true,
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Turn parts from your stock into a finished item.",
    fullIntro: "Turn parts from your stock into a finished item.",
    primaryActionLabel: "Post build",
    buildSheet: true,
    journalPreviewTitle: "The entry this makes",
    jobPickerNote: "Parts lost by accident count as a cost of the job. Labour moved into stock comes off it until the item is sold.",
    draftPostVoidButtons: true,
    lockWhenPosted: true,
    voidNeedsReason: true,
    openSavedAfterCreate: true,
    hideHeaderTotal: true,
    documentNoun: "Build",
    voidDescription:
      "The build stays in the list marked Voided, and a reversing entry takes it out of the books. The parts go back into stock and the finished items come out. This can't be undone.",
    voidReasonPlaceholder: "e.g. Typed 100 instead of 10, wrong item",
    extraFields: [],
  },

  // 6. Follow-Ups & System
  "write-letters": {
    typeId: "write-letters",
    editorLayout: "workflow-note",
    counterpartyLabel: "Recipient",
    counterpartyPlaceholder: "e.g. Apapa Haulage & Ports Co.",
    counterpartySuggestions: [...CUSTOMER_CHIPS.slice(0, 2), ...VENDOR_CHIPS.slice(0, 2)],
    referenceLabel: "Letter Ref #",
    defaultAccountOptions: ["1200 Trade Receivables", "2010 Trade Payables"],
    defaultDebitAccount: "Non-Posting Communication",
    defaultCreditAccount: "Logged to Party Timeline",
    defaultPaymentMethod: "PDF Email + WhatsApp Notice",
    paymentMethods: ["PDF Email + WhatsApp Notice", "Printed Letterhead PDF", "Email Only"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Create a polite invoice reminder, thank-you receipt, or WHT credit note letter.",
    fullIntro: "Executive Write Letters generator with Nigerian dunning & statutory WHT notice templates.",
    primaryActionLabel: "Save & Generate Letter",
    extraFields: [
      { key: "templateType", label: "Letter Template", type: "select", options: ["Overdue Balance Reminder", "Payment Thank-You Receipt", "WHT Credit Certificate Request", "Vendor Statement Inquiry"], defaultValue: "Overdue Balance Reminder", includeInSimple: true, tab: "details" },
    ],
  },
  "action-items": {
    typeId: "action-items",
    editorLayout: "workflow-note",
    counterpartyLabel: "Task / Compliance Title",
    counterpartyPlaceholder: "e.g. NRS Monthly VAT 7.5% & WHT Remittance",
    counterpartySuggestions: [
      "NRS Monthly VAT 7.5% & WHT Remittance",
      "Follow up Eko Atlantic overdue invoice",
      "Verify contractor TIN before payout",
    ],
    referenceLabel: "Action ID #",
    defaultAccountOptions: ["2210 Output VAT (7.5%)", "2220 WHT Payable", "1200 Trade Receivables"],
    defaultDebitAccount: "Workflow Action Reminder",
    defaultCreditAccount: "Assigned Owner Follow-Up",
    defaultPaymentMethod: "TaxPro-Max Filing Reminder",
    paymentMethods: ["High Priority", "Normal Priority", "Statutory Deadline"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Set a clear reminder for tax filings, invoice follow-ups, or approval tasks.",
    fullIntro: "Action Item tracker with assigned role owner, statutory due date, and linked amount.",
    primaryActionLabel: "Save Action Item",
    extraFields: [
      { key: "assignedOwner", label: "Assigned To", type: "select", options: ["Owner / Managing Director", "Chartered Accountant / CFO", "Bookkeeper", "Cashier"], defaultValue: "Chartered Accountant / CFO", includeInSimple: true, tab: "details" },
    ],
  },
  "system-tasks": {
    typeId: "system-tasks",
    editorLayout: "workflow-note",
    counterpartyLabel: "System Task Name",
    counterpartyPlaceholder: "e.g. October Batch Verification & Period Health",
    counterpartySuggestions: [
      "October Batch Verification & Period Health",
      "Post Pending Batch Vouchers",
      "Verify Audit Hash-Chain Integrity",
    ],
    referenceLabel: "System Run #",
    defaultAccountOptions: ["System Control", "FY2026 · Period 10 (Open)"],
    defaultDebitAccount: "Ledger Integrity Verified",
    defaultCreditAccount: "Audit Event Logged",
    defaultPaymentMethod: "System Integrity Check",
    paymentMethods: ["System Integrity Check", "Batch Post Pending", "Period Pre-Close Audit"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Run or log a quick workspace maintenance check like batch posting or period health.",
    fullIntro: "System Control task verifying balanced vouchers, period open locks, and audit continuity.",
    primaryActionLabel: "Run & Log System Task",
    extraFields: [
      { key: "taskScope", label: "System Action", type: "select", options: ["Verify Balanced Vouchers & Audit Chain", "Post All Pending Drafts", "Purge Temporary Unposted Cache"], defaultValue: "Verify Balanced Vouchers & Audit Chain", includeInSimple: true, tab: "details" },
    ],
  },
};
