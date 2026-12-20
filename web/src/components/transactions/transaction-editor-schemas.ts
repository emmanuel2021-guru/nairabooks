import type { TransactionStatus, TransactionTypeId } from "@/components/transactions/transactions-data";

export type EditorLayoutKind =
  | "line-items"
  | "settlement"
  | "journal-grid"
  | "payroll-slip"
  | "inventory-bom"
  | "reconcile-clear"
  | "workflow-note";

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

const STAFF_CHIPS = [
  "Amina Mohammed — Senior Accountant",
  "Chidi Okafor — Field Engineer",
  "Tunde Bakare — Operations Lead",
  "Ngozi Adeyemi — Retail Store Manager",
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
    extraFields: [
      { key: "paymentTerms", label: "Payment Terms", type: "select", options: ["Due on Receipt (COD)", "Net 7 Days", "Net 14 Days", "Net 15 Days", "Net 30 Days", "Net 60 Days", "Advance Retainer"], defaultValue: "Net 30 Days", includeInSimple: true, tab: "details" },
      // The work period billed: also narrows the billable tickets offered to these dates.
      { key: "periodFrom", label: "Work Period From", type: "date", includeInSimple: true, tab: "details" },
      { key: "periodTo", label: "Work Period To", type: "date", includeInSimple: true, tab: "details" },
      // The job itself is picked in "Job / Project" above; this is the customer's own reference.
      { key: "projectJobCode", label: "Customer PO / Project Ref", type: "text", placeholder: "e.g. LPO-9914", tab: "settlement" },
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
    counterpartyLabel: "Customer Charged",
    counterpartyPlaceholder: "e.g. Apapa Haulage & Ports Co.",
    counterpartySuggestions: CUSTOMER_CHIPS,
    referenceLabel: "Charge Ref #",
    defaultAccountOptions: ["4090 Finance Income", ...SALES_ACCOUNTS],
    defaultDebitAccount: "1200 Trade Receivables",
    defaultCreditAccount: "4090 Finance Income",
    defaultPaymentMethod: "Overdue Balance Assessment (2.5%)",
    paymentMethods: ["Overdue Balance Assessment (2.5%)", "Custom Flat Late Fee"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Add an agreed late-payment charge to an overdue customer balance.",
    fullIntro: "Finance Charge assessment posting overdue interest to 1200 AR and 4090 Finance Income.",
    primaryActionLabel: "Assess Finance Charge",
    extraFields: [
      { key: "overdueDays", label: "Days Overdue", type: "number", defaultValue: "30", includeInSimple: true, tab: "details" },
      { key: "interestRate", label: "Monthly Rate (%)", type: "text", defaultValue: "2.5%", tab: "accounting" },
    ],
  },
  "select-for-deposit": {
    typeId: "select-for-deposit",
    editorLayout: "settlement",
    counterpartyLabel: "Destination Bank Account",
    counterpartyPlaceholder: "e.g. Zenith Bank Current (•••• 4821)",
    counterpartySuggestions: BANK_CHIPS,
    referenceLabel: "Deposit Slip #",
    defaultAccountOptions: BANK_AND_CLEARING_ACCOUNTS,
    defaultDebitAccount: "1010 Zenith Bank Current (NGN)",
    defaultCreditAccount: "1040 Undeposited Funds",
    defaultPaymentMethod: "Batch Deposit Slip",
    paymentMethods: ["Batch Deposit Slip", "POS Terminal Settlement", "Cash Vault Drop"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Tick POS batches and cash receipts to sweep them into your bank account.",
    fullIntro: "Select for Deposit worksheet sweeping 1040 Undeposited Funds into your chosen bank GL.",
    primaryActionLabel: "Post Bank Deposit",
    extraFields: [
      { key: "tellerNumber", label: "Bank Teller / Settlement ID", type: "text", placeholder: "e.g. ZNB-DEP-8821", includeInSimple: true, tab: "settlement" },
    ],
  },
  "credit-memos": {
    typeId: "credit-memos",
    editorLayout: "line-items",
    counterpartyLabel: "Customer",
    counterpartyPlaceholder: "e.g. Eko Atlantic Suites Ltd",
    counterpartySuggestions: CUSTOMER_CHIPS,
    referenceLabel: "Credit Memo #",
    defaultAccountOptions: ["4015 Sales Returns", ...SALES_ACCOUNTS],
    defaultDebitAccount: "4015 Sales Returns",
    defaultCreditAccount: "1200 Trade Receivables",
    defaultPaymentMethod: "AR Credit Adjustment",
    paymentMethods: ["AR Credit Adjustment", "Cash / Transfer Refund"],
    supportsVat: true,
    defaultVatEnabled: true,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Issue a clean credit note for returned goods or invoice corrections.",
    fullIntro: "Customer Credit Memo reversing 4015 Sales Returns & 7.5% Output VAT on returned items.",
    primaryActionLabel: "Post Credit Memo",
    extraFields: [
      { key: "originalInvoice", label: "Applies to Invoice #", type: "text", placeholder: "e.g. INV-2026-104", includeInSimple: true, tab: "details" },
      { key: "returnReason", label: "Return / Credit Reason", type: "text", placeholder: "e.g. Damaged cartons returned", tab: "accounting" },
    ],
  },

  // 2. Money Out
  "select-for-purchase-orders": {
    typeId: "select-for-purchase-orders",
    editorLayout: "settlement",
    counterpartyLabel: "Warehouse / Requisition Batch",
    counterpartyPlaceholder: "e.g. Lagos Main Warehouse Reorder Batch",
    counterpartySuggestions: ["Lagos Main Warehouse Reorder Batch", "Victoria Island Store Replenishment", ...VENDOR_CHIPS.slice(0, 2)],
    referenceLabel: "Requisition #",
    defaultAccountOptions: EXPENSE_AND_INVENTORY_ACCOUNTS,
    defaultDebitAccount: "Non-Posting Requisition Batch",
    defaultCreditAccount: "Converted to Purchase Orders",
    defaultPaymentMethod: "Auto-Replenishment Queue",
    paymentMethods: ["Auto-Replenishment Queue", "Manual Reorder Approval"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Pick low-stock SKUs below safety levels and generate supplier purchase orders.",
    fullIntro: "Replenishment selector building approved POs by preferred Nigerian supplier.",
    primaryActionLabel: "Generate PO Batch",
    extraFields: [
      { key: "warehouse", label: "Target Warehouse", type: "select", options: ["Ikeja Main Warehouse", "Lekki Depot", "Abuja Hub"], defaultValue: "Ikeja Main Warehouse", includeInSimple: true, tab: "details" },
    ],
  },
  "purchase-orders": {
    typeId: "purchase-orders",
    editorLayout: "line-items",
    counterpartyLabel: "Vendor / Supplier",
    counterpartyPlaceholder: "e.g. Dangote Cement Depot (Apapa)",
    counterpartySuggestions: VENDOR_CHIPS,
    referenceLabel: "PO Number",
    defaultAccountOptions: EXPENSE_AND_INVENTORY_ACCOUNTS,
    defaultDebitAccount: "Non-Posting Purchase Commitment",
    defaultCreditAccount: "Converts to GRN / Vendor Bill",
    defaultPaymentMethod: "Supplier Credit 14 Days",
    paymentMethods: ["Supplier Credit 14 Days", "Advance Deposit 50%", "Pay on Delivery"],
    supportsVat: true,
    defaultVatEnabled: true,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Create an official Purchase Order for your supplier with expected arrival date.",
    fullIntro: "Full Purchase Order with warehouse ship-to address, supplier terms, and line pricing.",
    primaryActionLabel: "Issue Purchase Order",
    extraFields: [
      { key: "shipToWarehouse", label: "Ship To Location", type: "text", defaultValue: "Ikeja Main Warehouse, Lagos", includeInSimple: true, tab: "details" },
      { key: "shipVia", label: "Transport / Dispatch", type: "text", placeholder: "e.g. Supplier Flatbed Truck", tab: "settlement" },
    ],
  },
  "purchases-receive-inventory": {
    typeId: "purchases-receive-inventory",
    editorLayout: "line-items",
    counterpartyLabel: "Vendor / Supplier",
    counterpartyPlaceholder: "e.g. Oando Lubricants & Diesel Ltd",
    counterpartySuggestions: VENDOR_CHIPS,
    referenceLabel: "GRN / Purchase #",
    defaultAccountOptions: EXPENSE_AND_INVENTORY_ACCOUNTS,
    defaultDebitAccount: "1300 Inventory Asset",
    defaultCreditAccount: "2010 Trade Payables",
    defaultPaymentMethod: "Goods Received + Vendor Bill",
    paymentMethods: ["Goods Received + Vendor Bill", "Paid on Delivery (Bank)", "PO Conversion"],
    supportsVat: true,
    defaultVatEnabled: true,
    supportsWht: true,
    defaultWhtRatePct: 2,
    simpleIntro: "Record delivered stock or vendor purchases and update inventory value cleanly.",
    fullIntro: "Purchases / Receive Inventory matching waybill quantities with Input VAT & 2% WHT.",
    primaryActionLabel: "Post Goods Receipt",
    extraFields: [
      { key: "linkedPoNumber", label: "Linked PO #", type: "text", placeholder: "e.g. PO-2026-044", includeInSimple: true, tab: "details" },
      { key: "waybillRef", label: "Waybill / Delivery Note #", type: "text", placeholder: "e.g. WB-7710", tab: "settlement" },
    ],
  },
  bills: {
    typeId: "bills",
    editorLayout: "line-items",
    counterpartyLabel: "Vendor / Supplier",
    counterpartyPlaceholder: "e.g. MainOne Fiber & Cloud Services",
    counterpartySuggestions: VENDOR_CHIPS,
    referenceLabel: "Bill Reference #",
    defaultAccountOptions: EXPENSE_AND_INVENTORY_ACCOUNTS,
    defaultDebitAccount: "6145 Software & Fiber / Expense",
    defaultCreditAccount: "2010 Trade Payables",
    defaultPaymentMethod: "NIP Transfer on Due Date",
    paymentMethods: PAYMENT_OUT_METHODS,
    supportsVat: true,
    defaultVatEnabled: true,
    supportsWht: true,
    defaultWhtRatePct: 5,
    simpleIntro: "Enter an unpaid supplier bill so you never miss a due date or WHT deduction.",
    fullIntro: "Full Vendor Bill with expense GL split, 7.5% Input VAT, and 2%/5%/10% Nigeria WHT.",
    primaryActionLabel: "Post Vendor Bill",
    extraFields: [
      { key: "vendorInvoiceNo", label: "Supplier Invoice #", type: "text", placeholder: "e.g. MO-INV-8821", includeInSimple: true, tab: "details" },
      { key: "vendorTin", label: "Supplier TIN (2x WHT Guard)", type: "text", placeholder: "e.g. 10482910-0001", tab: "accounting" },
    ],
  },
  "select-for-payment": {
    typeId: "select-for-payment",
    editorLayout: "settlement",
    counterpartyLabel: "Payment Run Name",
    counterpartyPlaceholder: "e.g. Weekly Supplier NIP Settlement Run",
    counterpartySuggestions: ["Weekly Supplier NIP Settlement Run", "Month-End Utility & Rent Payout", ...VENDOR_CHIPS.slice(0, 2)],
    referenceLabel: "Payment Run #",
    defaultAccountOptions: BANK_AND_CLEARING_ACCOUNTS,
    defaultDebitAccount: "2010 Trade Payables",
    defaultCreditAccount: "1020 GTBank Operations (NGN)",
    defaultPaymentMethod: "Batch NIP Payout",
    paymentMethods: PAYMENT_OUT_METHODS,
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Select due vendor bills and schedule a single clean bank transfer batch.",
    fullIntro: "Batch AP payment selector verifying bank balance coverage and WHT holdbacks.",
    primaryActionLabel: "Schedule Payment Run",
    extraFields: [
      { key: "payingBank", label: "Pay From Bank Account", type: "select", options: BANK_CHIPS, defaultValue: BANK_CHIPS[1], includeInSimple: true, tab: "settlement" },
    ],
  },
  payments: {
    typeId: "payments",
    editorLayout: "settlement",
    counterpartyLabel: "Vendor Paid",
    counterpartyPlaceholder: "e.g. Eko Electricity Distribution (EKEDC)",
    counterpartySuggestions: VENDOR_CHIPS,
    referenceLabel: "Payment Voucher #",
    defaultAccountOptions: [...EXPENSE_AND_INVENTORY_ACCOUNTS, ...BANK_AND_CLEARING_ACCOUNTS],
    defaultDebitAccount: "2010 Trade Payables",
    defaultCreditAccount: "1020 GTBank Operations (NGN)",
    defaultPaymentMethod: "GTBank Instant NIP",
    paymentMethods: PAYMENT_OUT_METHODS,
    supportsVat: true,
    defaultVatEnabled: false,
    supportsWht: true,
    defaultWhtRatePct: 0,
    simpleIntro: "Enter items you are paying for directly (no bill/invoice needed) or settle open supplier bills.",
    fullIntro: "Vendor Payment supporting direct non-invoiced expense/stock lines (with optional 7.5% VAT) and clearing AP bills via NIP.",
    primaryActionLabel: "Post Vendor Payment",
    extraFields: [
      { key: "payingBank", label: "Paid From Bank Account", type: "select", options: BANK_CHIPS, defaultValue: BANK_CHIPS[1], includeInSimple: true, tab: "details" },
      { key: "nipSessionId", label: "NIP / Bank Session ID", type: "text", placeholder: "e.g. 000013261018...", tab: "settlement" },
    ],
  },
  "write-checks": {
    typeId: "write-checks",
    editorLayout: "line-items",
    counterpartyLabel: "Pay to the Order of",
    counterpartyPlaceholder: "e.g. Lagos State Signage & Advertisement Agency",
    counterpartySuggestions: VENDOR_CHIPS,
    referenceLabel: "Cheque / Transfer #",
    defaultAccountOptions: EXPENSE_AND_INVENTORY_ACCOUNTS,
    defaultDebitAccount: "6220 Licenses & Permits / Expense",
    defaultCreditAccount: "1010 Zenith Bank Current (NGN)",
    defaultPaymentMethod: "Zenith Cheque #004108",
    paymentMethods: ["Zenith Cheque", "GTBank Cheque", "Instant Direct Transfer"],
    supportsVat: true,
    defaultVatEnabled: false,
    supportsWht: true,
    defaultWhtRatePct: 0,
    simpleIntro: "Record an instant cheque or direct bank payout straight to an expense or asset.",
    fullIntro: "Direct Cheque / Payout sheet debiting chosen expense GLs and crediting bank directly.",
    primaryActionLabel: "Issue Check / Payout",
    extraFields: [
      { key: "chequeNumber", label: "Cheque Leaf Number", type: "text", placeholder: "e.g. 004109", includeInSimple: true, tab: "details" },
      { key: "bankAccount", label: "Bank Account", type: "select", options: BANK_CHIPS, defaultValue: BANK_CHIPS[0], tab: "settlement" },
    ],
  },
  "vendor-credit-memos": {
    typeId: "vendor-credit-memos",
    editorLayout: "line-items",
    counterpartyLabel: "Vendor / Supplier",
    counterpartyPlaceholder: "e.g. Oando Lubricants & Diesel Ltd",
    counterpartySuggestions: VENDOR_CHIPS,
    referenceLabel: "Vendor Credit #",
    defaultAccountOptions: EXPENSE_AND_INVENTORY_ACCOUNTS,
    defaultDebitAccount: "2010 Trade Payables",
    defaultCreditAccount: "1300 Inventory Asset",
    defaultPaymentMethod: "Supplier Debit Note",
    paymentMethods: ["Supplier Debit Note", "Apply to Open Bill", "Cash Refund"],
    supportsVat: true,
    defaultVatEnabled: true,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Log a credit note or return allowance received back from a supplier.",
    fullIntro: "Vendor Credit Memo reducing 2010 Trade Payables and crediting Inventory/Expense.",
    primaryActionLabel: "Post Vendor Credit",
    extraFields: [
      { key: "originalBill", label: "Applies to Bill / GRN #", type: "text", placeholder: "e.g. GRN-2026-032", includeInSimple: true, tab: "details" },
    ],
  },

  // 3. Banking & Register
  "account-register": {
    typeId: "account-register",
    editorLayout: "line-items",
    counterpartyLabel: "Bank / Cash Account",
    counterpartyPlaceholder: "e.g. Victoria Island Petty Cash Imprest",
    counterpartySuggestions: BANK_CHIPS,
    referenceLabel: "Register Entry #",
    defaultAccountOptions: BANK_AND_CLEARING_ACCOUNTS,
    defaultDebitAccount: "1030 Petty Cash Drawer (NGN)",
    defaultCreditAccount: "1010 Zenith Bank Current (NGN)",
    defaultPaymentMethod: "Petty Cash Float Top-Up",
    paymentMethods: ["Cash Withdrawal / Top-Up", "Bank Charge", "Direct Deposit", "Transfer Between Accounts"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Record a quick deposit, withdrawal, or petty cash entry directly in an account register.",
    fullIntro: "Direct Account Register line updating running cash/bank balance with offset GL.",
    primaryActionLabel: "Post Register Entry",
    extraFields: [
      { key: "entryDirection", label: "Movement Type", type: "select", options: ["Deposit / Increase (+)", "Withdrawal / Decrease (-)"], defaultValue: "Deposit / Increase (+)", includeInSimple: true, tab: "details" },
    ],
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
    counterpartyLabel: "Payee on Voided Cheque",
    counterpartyPlaceholder: "e.g. Alpha Courier Services",
    counterpartySuggestions: VENDOR_CHIPS,
    referenceLabel: "Void Reference #",
    defaultAccountOptions: BANK_AND_CLEARING_ACCOUNTS,
    defaultDebitAccount: "1010 Zenith Bank Current (NGN)",
    defaultCreditAccount: "2010 Trade Payables / Reversed Expense",
    defaultPaymentMethod: "Cheque Reversal",
    paymentMethods: ["Cheque Reversal", "Stopped Bank Draft"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Safely void a spoiled or cancelled cheque while preserving its audit trail.",
    fullIntro: "Audit-safe Void Check reversal creating an opposite entry without deleting history.",
    primaryActionLabel: "Void Check Safely",
    extraFields: [
      { key: "originalCheckNo", label: "Original Cheque #", type: "text", placeholder: "e.g. 004099", includeInSimple: true, tab: "details" },
      { key: "voidReason", label: "Audit Void Reason", type: "text", placeholder: "e.g. Spoiled leaf / wrong payee name", includeInSimple: true, tab: "accounting" },
    ],
  },

  // 4. Time & Payroll
  "time-expense": {
    typeId: "time-expense",
    editorLayout: "line-items",
    counterpartyLabel: "Employee / Contractor",
    counterpartyPlaceholder: "e.g. Chidi Okafor (Field Engineer)",
    counterpartySuggestions: STAFF_CHIPS,
    referenceLabel: "Ticket #",
    defaultAccountOptions: ["6180 Travel & Field Expenses", ...EXPENSE_AND_INVENTORY_ACCOUNTS],
    defaultDebitAccount: "6180 Travel & Field Expenses",
    defaultCreditAccount: "2020 Staff Expense Payable",
    defaultPaymentMethod: "Staff Reimbursement Claim",
    paymentMethods: ["Staff Reimbursement Claim", "Billable to Client Job", "Corporate Card Receipt"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Record staff hours, site transport, or out-of-pocket expenses for reimbursement or billing.",
    fullIntro: "Time & Expense ticket linked to employee, client job code, and GL cost allocation.",
    primaryActionLabel: "Submit Time / Expense",
    extraFields: [
      { key: "billableToClient", label: "Billable to Customer?", type: "select", options: ["Yes — Billable to Client", "No — Internal Overhead"], defaultValue: "Yes — Billable to Client", includeInSimple: true, tab: "details" },
      // Time logged on the ticket. A time & expense invoice bills these hours at the ticket's
      // rate, else the staff member's bill rate, else the job's or customer's rate.
      { key: "hours", label: "Billable Hours", type: "number", placeholder: "e.g. 6.5", includeInSimple: true, tab: "details" },
      { key: "rate", label: "Bill Rate (₦/hr, optional)", type: "text", placeholder: "Blank = staff / job / customer rate", tab: "details" },
      { key: "jobRef", label: "Project / Job Name", type: "text", placeholder: "e.g. Abuja Site Commissioning", tab: "settlement" },
    ],
  },
  "select-for-payroll": {
    typeId: "select-for-payroll",
    editorLayout: "settlement",
    counterpartyLabel: "Payroll Batch Name",
    counterpartyPlaceholder: "e.g. October 2026 Full-Time Staff",
    counterpartySuggestions: ["October 2026 Full-Time Staff", "Lagos Retail Branch Shift Staff", "Contract & Field Staff"],
    referenceLabel: "Payroll Batch #",
    defaultAccountOptions: ["6110 Staff Salaries", ...ALL_GL_ACCOUNTS.slice(0, 4)],
    defaultDebitAccount: "6110 Staff Salaries",
    defaultCreditAccount: "2240 PAYE & PenCom Payable",
    defaultPaymentMethod: "Monthly Salary Prep",
    paymentMethods: ["Monthly Salary Prep", "Mid-Month Bonus Run"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Select active employees to include in this pay run before generating payslips.",
    fullIntro: "Payroll Run Selector verifying active staff rosters, PAYE, and PenCom schedules.",
    primaryActionLabel: "Confirm Payroll Selection",
    extraFields: [
      { key: "payPeriod", label: "Pay Period", type: "text", defaultValue: "October 2026", includeInSimple: true, tab: "details" },
    ],
  },
  "payroll-entry": {
    typeId: "payroll-entry",
    editorLayout: "payroll-slip",
    counterpartyLabel: "Employee",
    counterpartyPlaceholder: "e.g. Amina Mohammed — Senior Accountant",
    counterpartySuggestions: STAFF_CHIPS,
    referenceLabel: "Payslip #",
    defaultAccountOptions: ["6110 Staff Salaries", "2240 PAYE & PenCom Payable"],
    defaultDebitAccount: "6110 Staff Salaries + 10% Employer PenCom",
    defaultCreditAccount: "1010 Bank (Net) + 2240 PAYE/PenCom",
    defaultPaymentMethod: "Zenith Payroll Direct Credit",
    paymentMethods: ["Zenith Payroll Direct Credit", "GTBank Salary Schedule", "Cheque"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Calculate staff salary, PenCom pension, NHF and PAYE tax at the rates in your Payroll Defaults.",
    fullIntro: "Nigerian payroll entry: basic, housing and transport, with PenCom (employee + employer), NHF and NSITF at the rates in your Payroll Defaults, and PAYE.",
    primaryActionLabel: "Post Payroll Slip",
    extraFields: [
      { key: "payFrequency", label: "Pay Cycle", type: "select", options: ["Monthly", "Bi-Weekly", "Bonus / 13th Month"], defaultValue: "Monthly", includeInSimple: true, tab: "details" },
      { key: "pfaName", label: "Employee PFA (PenCom)", type: "text", placeholder: "e.g. Stanbic IBTC Pension", tab: "accounting" },
    ],
  },

  // 5. Ledger & Stock
  "general-journal": {
    typeId: "general-journal",
    editorLayout: "journal-grid",
    counterpartyLabel: "Journal Title / Narrative",
    counterpartyPlaceholder: "e.g. Monthly IAS 16 Motor Vehicle Depreciation",
    counterpartySuggestions: [
      "Monthly IAS 16 Motor Vehicle Depreciation",
      "Month-End Rent Prepayment Amortization",
      "Owner Capital Injection",
      "Accrued Audit Fees",
    ],
    referenceLabel: "Journal Voucher #",
    defaultAccountOptions: ALL_GL_ACCOUNTS,
    defaultDebitAccount: "Total Debits (₦)",
    defaultCreditAccount: "Total Credits (₦)",
    defaultPaymentMethod: "Double-Entry Journal",
    paymentMethods: ["Double-Entry Journal", "Accrual / Prepayment", "Reversing Entry"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Post a balanced Debit = Credit entry for depreciation, accruals, or owner funds.",
    fullIntro: "Strict General Journal grid enforcing Total Debits == Total Credits before posting.",
    primaryActionLabel: "Post Balanced Journal",
    extraFields: [
      { key: "ifrsBasis", label: "IFRS Standard / Basis", type: "select", options: ["IAS 1 General Adjustment", "IAS 16 Depreciation", "IAS 21 FX Revaluation", "Accrual / Prepayment"], defaultValue: "IAS 1 General Adjustment", tab: "accounting" },
    ],
  },
  "inventory-adjustments": {
    typeId: "inventory-adjustments",
    editorLayout: "inventory-bom",
    counterpartyLabel: "Warehouse / SKU Adjusted",
    counterpartyPlaceholder: "e.g. Ikeja Main Store Physical Stock Count",
    counterpartySuggestions: ["Ikeja Main Store Physical Stock Count", "Lekki Depot Cold Room Count", "Apapa Yard Bulk Cement"],
    referenceLabel: "Adjustment #",
    defaultAccountOptions: ["5190 Inventory Shrinkage / Gain", "1300 Inventory Asset"],
    defaultDebitAccount: "5190 Inventory Shrinkage / Gain",
    defaultCreditAccount: "1300 Inventory Asset",
    defaultPaymentMethod: "IAS 2 Count Adjustment",
    paymentMethods: ["IAS 2 Count Adjustment", "Damaged / Spoilage Write-Off", "Opening Stock Correction"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Enter what your shelf count shows vs what the system had, and we adjust value automatically.",
    fullIntro: "IAS 2 Inventory Adjustment posting stock count variance to 5190 Shrinkage / Gain.",
    primaryActionLabel: "Post Stock Adjustment",
    extraFields: [
      { key: "adjustmentReason", label: "Count / Variance Reason", type: "text", placeholder: "e.g. Quarterly physical count variance", includeInSimple: true, tab: "details" },
    ],
  },
  assemblies: {
    typeId: "assemblies",
    editorLayout: "inventory-bom",
    counterpartyLabel: "Finished Assembly / Bundle",
    counterpartyPlaceholder: "e.g. Hospitality Welcome Kit Assembly",
    counterpartySuggestions: ["Hospitality Welcome Kit Assembly", "Solar Inverter Starter Bundle", "Bakery 20kg Flour Mix"],
    referenceLabel: "Assembly Build #",
    defaultAccountOptions: ["1310 Finished Goods Inventory", "1300 Raw Components"],
    defaultDebitAccount: "1310 Finished Goods Inventory",
    defaultCreditAccount: "1300 Raw Components",
    defaultPaymentMethod: "BOM Production Run",
    paymentMethods: ["BOM Production Run", "Unbuild / Disassembly"],
    supportsVat: false,
    defaultVatEnabled: false,
    supportsWht: false,
    defaultWhtRatePct: 0,
    simpleIntro: "Build finished products from raw materials and move cost cleanly into finished stock.",
    fullIntro: "BOM Assembly build consuming component stock and capitalizing finished unit cost.",
    primaryActionLabel: "Post Assembly Build",
    extraFields: [
      { key: "finishedSku", label: "Finished Product SKU", type: "text", placeholder: "e.g. KIT-WELCOME-50", includeInSimple: true, tab: "details" },
    ],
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
