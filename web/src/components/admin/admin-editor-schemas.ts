import type { RecordModuleId } from "@/components/admin/admin-maintain-data";
import { CUSTOMER_WHT_OPTIONS } from "@/components/transactions/time-billing";
import { STATUTORY_BODY_OPTIONS } from "@/components/admin/payroll-rules";
import { PAYE_TAX_AUTHORITIES, PFA_SUGGESTIONS } from "@/components/admin/employee-rules";
import { BUDGET_KIND_OPTIONS, OVER_BUDGET_BLOCK, OVER_BUDGET_WARN } from "@/components/admin/budget-actuals";
import { JOB_STATUSES, PROGRESS_COST, PROGRESS_METHODS } from "@/components/admin/job-rules";
import {
  TAX_AUTHORITIES,
  TAX_AUTHORITY_FEDERAL,
  TAX_FILING_SCHEDULES,
  TAX_OUTPUT_VAT,
  TAX_TYPES,
} from "@/components/admin/tax-rules";

export type EditorFieldType =
  | "text"
  | "email"
  | "select"
  | "number"
  | "date"
  | "textarea"
  | "checkbox"
  /** Recurring entries: the balanced journal lines editor (saved as JSON). */
  | "journal-lines"
  | "job-phases";

export interface EditorTabSpec {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  /** Optional rich visual widget rendered at top of tab */
  readonly widget?:
    | "customer-history"
    | "vendor-history"
    | "account-period-history"
    | "budget-12m-grid"
    | "inventory-stock-kpi"
    | "job-progress-kpi"
    | "employee-statutory-kpi"
    | "asset-depreciation-kpi"
    | "price-preview-kpi";
}

export interface EditorFieldSpec {
  readonly key: string;
  readonly label: string;
  readonly tab: string;
  readonly type: EditorFieldType;
  readonly placeholder?: string;
  readonly options?: readonly string[];
  /** Text field with these suggestions (any other value can still be typed). */
  readonly suggestions?: readonly string[];
  readonly width?: "half" | "full";
  readonly helperText?: string;
  readonly defaultValue?: string;
  /** Number fields: smallest value the input accepts. */
  readonly min?: number;
  /** Number fields: largest value the input accepts. */
  readonly max?: number;
  /** Shown in Simple Creation mode as well as Full Mode */
  readonly includeInSimple?: boolean;
  /** Section heading inside tab */
  readonly section?: string;
}

export interface ModuleEditorBlueprint {
  readonly moduleId: RecordModuleId;
  readonly titleSingular: string;
  readonly idPrefix: string;
  readonly supportsDebitCreditBalance: boolean;
  readonly defaultBalanceSide: "DR" | "CR";
  readonly supportsProspectToggle?: boolean;
  readonly supportsSalesRepToggle?: boolean;
  readonly supportsCommissionToggle?: boolean;
  readonly supportsPhasesToggle?: boolean;
  readonly simpleIntro: string;
  readonly fullIntro: string;
  readonly tabs: readonly EditorTabSpec[];
  readonly fields: readonly EditorFieldSpec[];
}

export const MODULE_EDITOR_BLUEPRINTS: Record<RecordModuleId, ModuleEditorBlueprint> = {
  customers: {
    moduleId: "customers",
    titleSingular: "Customer",
    idPrefix: "CUS-",
    supportsDebitCreditBalance: true,
    defaultBalanceSide: "DR",
    supportsProspectToggle: true,
    simpleIntro:
      "Fast essentials to start invoicing this customer cleanly—add full addresses, shipping, and credit controls anytime.",
    fullIntro:
      "Full Customer Master: billing/shipping contacts, ledger history, sales GL routing, and credit limits.",
    tabs: [
      {
        id: "general",
        label: "General",
        hint: "Bill-to contact, TIN, addresses, and customizable Nigerian CRM fields.",
      },
      {
        id: "contacts",
        label: "Contacts",
        hint: "Finance, procurement, and secondary delivery contacts.",
      },
      {
        id: "history",
        label: "History",
        hint: "Running Debit/Credit receivable ledger and recent statement totals.",
        widget: "customer-history",
      },
      {
        id: "sales-info",
        label: "Sales Info",
        hint: "Assigned sales rep, GL revenue account, pricing tier, and tax exemption.",
      },
      {
        id: "payment-credit",
        label: "Payment & Credit",
        hint: "Net payment terms, credit ceiling, and approved settlement rails.",
      },
    ],
    fields: [
      {
        key: "billToContact",
        label: "Bill-To Contact",
        tab: "general",
        section: "Primary Contact & Billing Address",
        type: "text",
        placeholder: "e.g. Tunde Bakare",
        includeInSimple: true,
      },
      {
        key: "accountNumber",
        label: "Account Number",
        tab: "general",
        section: "Primary Contact & Billing Address",
        type: "text",
        placeholder: "e.g. AR-EKO-104",
      },
      {
        key: "billingAddress1",
        label: "Billing Address Line 1",
        tab: "general",
        section: "Primary Contact & Billing Address",
        type: "text",
        placeholder: "Street, plot, or estate",
        width: "full",
      },
      {
        key: "cityStateZip",
        label: "City / State / Postal Code",
        tab: "general",
        section: "Primary Contact & Billing Address",
        type: "text",
        placeholder: "e.g. Victoria Island, Lagos 106104",
      },
      {
        key: "country",
        label: "Country",
        tab: "general",
        section: "Primary Contact & Billing Address",
        type: "select",
        options: ["Nigeria", "Ghana", "Kenya", "United Kingdom", "United States"],
        defaultValue: "Nigeria",
      },
      {
        key: "salesTaxRule",
        label: "Sales Tax / VAT Rule",
        tab: "general",
        section: "Tax & Channels",
        type: "select",
        options: [
          "VAT 7.5% Standard",
          "VAT 0% Basic Food / Agro",
          "VAT Exempt (Diplomatic / NGO)",
          "Reverse Charge B2B",
        ],
        defaultValue: "VAT 7.5% Standard",
        helperText: "Turns 7.5% VAT on or off on new invoices for this customer.",
      },
      {
        key: "tinNumber",
        label: "FIRS / NRS TIN",
        tab: "general",
        section: "Tax & Channels",
        type: "text",
        placeholder: "e.g. 10948211-0001",
      },
      {
        key: "phone1",
        label: "Telephone 1",
        tab: "general",
        section: "Tax & Channels",
        type: "text",
        placeholder: "+234 803 000 0000",
      },
      {
        key: "email",
        label: "Billing E-mail",
        tab: "general",
        section: "Tax & Channels",
        type: "email",
        placeholder: "accounts@clientcompany.ng",
        includeInSimple: true,
      },
      {
        key: "website",
        label: "Website",
        tab: "general",
        section: "Tax & Channels",
        type: "text",
        placeholder: "https://clientcompany.ng",
      },
      {
        key: "customFieldZone",
        label: "Custom Field 1 · Delivery LGA / Zone",
        tab: "general",
        section: "Customizable Fields",
        type: "text",
        placeholder: "e.g. Lagos Island / Lekki Corridor",
      },
      {
        key: "customFieldSector",
        label: "Custom Field 2 · Industry Sector",
        tab: "general",
        section: "Customizable Fields",
        type: "text",
        placeholder: "e.g. Hospitality & Suites",
      },
      {
        key: "secondaryContactName",
        label: "Accounts Payable / Finance Contact",
        tab: "contacts",
        type: "text",
        placeholder: "Full name",
      },
      {
        key: "secondaryContactEmail",
        label: "Secondary Contact E-mail",
        tab: "contacts",
        type: "email",
        placeholder: "payables@client.ng",
      },
      {
        key: "shipToAddress",
        label: "Ship-To Address 1",
        tab: "contacts",
        type: "textarea",
        width: "full",
        placeholder: "Warehouse or branch receiving address (leave blank to copy billing address)",
      },
      {
        key: "salesRep",
        label: "Assigned Sales Rep",
        tab: "sales-info",
        type: "select",
        options: [],
        defaultValue: "",
        helperText: "Picked from your Employees. For reference on the customer record.",
      },
      {
        key: "salesGlAccount",
        label: "GL Sales Account",
        tab: "sales-info",
        type: "select",
        options: [],
        defaultValue: "",
        helperText:
          "Income account new invoices for this customer post to. Leave blank to use the invoice's default.",
      },
      {
        key: "customerSegment",
        label: "Customer Segment",
        tab: "sales-info",
        type: "select",
        options: ["Corporate Key Accounts", "Wholesale Distributors", "Walk-In Retail"],
        defaultValue: "",
        helperText: "Decides which price tiers this customer can be put on.",
      },
      {
        key: "pricingLevel",
        label: "Pricing Level",
        tab: "sales-info",
        type: "select",
        // Price tiers from Item Prices are added to these when the dropdown is drawn.
        options: ["Standard Retail Price"],
        defaultValue: "Standard Retail Price",
        helperText:
          "Stock items on new invoices and quotes for this customer are priced at this tier (list price adjusted by its %, before VAT).",
      },
      {
        key: "hourlyRate",
        label: "Hourly Billing Rate (₦)",
        tab: "sales-info",
        type: "text",
        placeholder: "e.g. ₦45,000 (blank = type it on the invoice)",
        helperText: "Time lines on new time & expense invoices start on this rate (a job's own rate comes first).",
      },
      {
        key: "paymentTerms",
        label: "Payment Terms",
        tab: "payment-credit",
        type: "select",
        options: [
          "Due on Receipt (COD)",
          "Net 7 Days",
          "Net 14 Days",
          "Net 30 Days",
          "Advance Retainer",
        ],
        defaultValue: "Net 30 Days",
        helperText: "Sets the due date on new invoices for this customer.",
      },
      {
        key: "creditLimit",
        label: "Credit Limit (₦)",
        tab: "payment-credit",
        type: "text",
        placeholder: "e.g. ₦5,000,000 (blank = no limit)",
        helperText: "Invoices that take the balance over this amount show a warning before you save.",
      },
      {
        key: "creditStatus",
        label: "Credit Control Status",
        tab: "payment-credit",
        type: "select",
        options: [
          "Good Standing",
          "Approved",
          "Notify Over Limit",
          "Hold — Cash Only",
        ],
        defaultValue: "Good Standing",
        helperText: "\"Hold — Cash Only\" blocks new credit invoices for this customer.",
      },
      {
        key: "whtDeducted",
        label: "Withholding Tax Deducted",
        tab: "payment-credit",
        type: "select",
        options: [...CUSTOMER_WHT_OPTIONS],
        defaultValue: CUSTOMER_WHT_OPTIONS[0],
        helperText:
          "Companies and government deduct WHT from what they pay you; individuals usually don't. New invoices for this customer use this rate.",
      },
      {
        key: "paymentMethod",
        label: "Preferred Payment Method",
        tab: "payment-credit",
        type: "select",
        options: [
          "Bank Transfer (NIP)",
          "Paystack / Card",
          "Direct Debit",
          "Cheque",
        ],
        defaultValue: "Bank Transfer (NIP)",
      },
    ],
  },

  vendors: {
    moduleId: "vendors",
    titleSingular: "Vendor",
    idPrefix: "VND-",
    supportsDebitCreditBalance: true,
    defaultBalanceSide: "CR",
    simpleIntro:
      "Quickly register a Nigerian supplier with default WHT rate and settlement balance.",
    fullIntro:
      "Full Vendor Master: mailing & NUBAN remit-to banking, NRS WHT rate classification, and expense GL routing.",
    tabs: [
      {
        id: "general",
        label: "General",
        hint: "Vendor identity, mailing address, and NRS WHT rate.",
      },
      {
        id: "addresses",
        label: "Addresses & Remit",
        hint: "Remit-to address and Nigerian NUBAN bank account for transfers.",
      },
      {
        id: "history",
        label: "History",
        hint: "Payables ledger snapshot (DR/CR balance) and bill history.",
        widget: "vendor-history",
      },
      {
        id: "purchase-info",
        label: "Purchase Info",
        hint: "Default expense account, credit terms, and TIN verification.",
      },
    ],
    fields: [
      {
        key: "contactName",
        label: "Primary Contact",
        tab: "general",
        type: "text",
        placeholder: "e.g. Suleiman Adeyemi",
        includeInSimple: true,
      },
      {
        key: "accountNumber",
        label: "Vendor Account #",
        tab: "general",
        type: "text",
        placeholder: "e.g. AP-DIE-201",
      },
      {
        key: "whtType",
        label: "NRS Withholding Tax (WHT) Category",
        tab: "general",
        type: "select",
        options: [
          "2% Corporate Supply (NRS)",
          "5% General Supplies / Contracts",
          "10% Professional & Technical Services",
          "Exempt — Small Supplier Threshold",
        ],
        defaultValue: "2% Corporate Supply (NRS)",
        includeInSimple: true,
      },
      {
        key: "mailingAddress1",
        label: "Mailing Address",
        tab: "general",
        type: "text",
        width: "full",
        placeholder: "Street / Industrial Estate",
      },
      {
        key: "cityStateZip",
        label: "City / State",
        tab: "general",
        type: "text",
        placeholder: "e.g. Ikeja, Lagos",
      },
      {
        key: "email",
        label: "Supplier E-mail",
        tab: "general",
        type: "email",
        placeholder: "billing@vendor.ng",
        includeInSimple: true,
      },
      {
        key: "phone1",
        label: "Telephone",
        tab: "general",
        type: "text",
        placeholder: "+234 802 000 0000",
      },
      {
        key: "remitBankName",
        label: "Remittance Bank",
        tab: "addresses",
        type: "text",
        placeholder: "e.g. Zenith Bank PLC",
        includeInSimple: true,
      },
      {
        key: "remitAccountNumber",
        label: "NUBAN Account Number",
        tab: "addresses",
        type: "text",
        placeholder: "10 digits, e.g. 1018492011",
        includeInSimple: true,
      },
      {
        key: "remitAddress",
        label: "Remit-To Physical Address",
        tab: "addresses",
        type: "textarea",
        width: "full",
        placeholder: "Head office remittance address",
      },
      {
        key: "expenseAccount",
        label: "Default GL Expense Account",
        tab: "purchase-info",
        type: "select",
        helperText: "Used on this vendor's new bills. Only expense, cost of sales, inventory and fixed-asset accounts are listed.",
      },
      {
        key: "tinNumber",
        label: "FIRS / NRS Vendor TIN",
        tab: "purchase-info",
        type: "text",
        placeholder: "e.g. 00482910-0001",
        helperText: "Required unless WHT is Exempt: it goes on the WHT credit note.",
        includeInSimple: true,
      },
      {
        key: "paymentTerms",
        label: "Purchase Terms",
        tab: "purchase-info",
        type: "select",
        options: ["Net 14 Days", "Net 30 Days", "Cash on Delivery", "50% Deposit"],
        defaultValue: "Net 14 Days",
      },
    ],
  },

  accounts: {
    moduleId: "accounts",
    titleSingular: "GL Account",
    idPrefix: "",
    supportsDebitCreditBalance: true,
    defaultBalanceSide: "DR",
    simpleIntro:
      "Quickly add an IFRS Group Account (header) or Individual postable account under a parent group.",
    fullIntro:
      "Full IFRS Chart of Accounts Maintenance: Group/Individual hierarchy, beginning balances, and monthly Period History.",
    tabs: [
      {
        id: "general",
        label: "General & IFRS Hierarchy",
        hint: "IFRS Statement Element, Group vs Individual level, parent roll-up link, and IAS/IFRS reference.",
      },
      {
        id: "period-history",
        label: "Period History",
        hint: "Opening balance, then debits, credits and running balance for each month with postings.",
        widget: "account-period-history",
      },
      {
        id: "controls",
        label: "Beginning Balances & Controls",
        hint: "Whether manual journals may post here. Opening balances are dated the first day of your first financial year.",
      },
    ],
    fields: [
      {
        key: "normalBalanceType",
        label: "Normal Statement Balance",
        tab: "general",
        type: "select",
        options: [
          "Debit Normal (Assets / Expenses)",
          "Credit Normal (Liabilities / Equity / Revenue)",
        ],
        defaultValue: "Debit Normal (Assets / Expenses)",
        includeInSimple: true,
        helperText:
          "Set from the parent group. Change it only for a contra account, e.g. Accumulated Depreciation is credit-normal under assets.",
      },
      {
        key: "accountStatementMap",
        label: "FRCN / IFRS Statement Presentation",
        tab: "general",
        type: "select",
        options: [
          "Statement of Financial Position — Non-Current Asset (IAS 1.54a)",
          "Statement of Financial Position — Current Asset (IAS 1.66)",
          "Statement of Financial Position — Current Liability (IAS 1.69)",
          "Statement of Financial Position — Non-Current Liability (IAS 1.69)",
          "Statement of Financial Position — Equity (IAS 1.54r)",
          "Statement of Profit or Loss — Revenue (IFRS 15)",
          "Statement of Profit or Loss — Cost of Sales (IAS 1.103)",
          "Statement of Profit or Loss — Operating Expense (IAS 1.99)",
        ],
        defaultValue: "Statement of Financial Position — Non-Current Asset (IAS 1.54a)",
        helperText: "Follows the IFRS element of the parent group.",
      },
      {
        key: "notes",
        label: "IFRS Accounting Policy Note",
        tab: "general",
        type: "textarea",
        width: "full",
        placeholder: "Measurement basis (cost model, FIFO, amortized cost, ECL, etc.)",
      },
      {
        key: "allowDirectPosting",
        label: "Direct Journal Posting Policy",
        tab: "controls",
        type: "select",
        options: [
          "Postable Individual Account",
          "Subledger Control Only (AR / AP / Stock)",
          "Allow Journals (even if AR / AP / Stock)",
        ],
        defaultValue: "Postable Individual Account",
        helperText:
          "Customer receivables, supplier payables and stock accounts are always kept off General Journals, so they agree with your invoices, bills and stock. Pick Allow Journals only for a correction your accountant has asked for.",
      },
    ],
  },

  budgets: {
    moduleId: "budgets",
    titleSingular: "Budget Cap",
    idPrefix: "BDG-",
    supportsDebitCreditBalance: false,
    defaultBalanceSide: "DR",
    simpleIntro:
      "Set a monthly budget limit and department owner quickly.",
    fullIntro:
      "Full 12-Month Budget: one allocation per month of the fiscal year, with the annual total worked out for you.",
    tabs: [
      {
        id: "grid",
        label: "12-Month Budget Grid",
        hint: "Each month starts at the Monthly Cap; change any month and the Annual Total updates.",
        widget: "budget-12m-grid",
      },
      {
        id: "filters",
        label: "Scope & Account Filters",
        hint: "The fiscal year the budget covers, its type, and the GL accounts it is measured against.",
      },
      {
        id: "controls",
        label: "Approval & Notes",
        hint: "Who owns the budget, when it shows Alert, what happens to over-budget postings, and your assumptions.",
      },
    ],
    fields: [
      {
        key: "fiscalYear",
        label: "Fiscal Year",
        tab: "filters",
        type: "select",
        // Built from the company's year-start month when the form opens (see budget-rules).
        options: [],
        helperText: "Follows the year-start month in Company settings; the grid months follow this year.",
        includeInSimple: true,
      },
      {
        key: "accountFilterType",
        label: "Budget Type",
        tab: "filters",
        type: "select",
        options: Object.values(BUDGET_KIND_OPTIONS),
        defaultValue: BUDGET_KIND_OPTIONS.expense,
        helperText: "Spending and capital budgets are caps; an income target is compared the other way round.",
        includeInSimple: true,
      },
      {
        key: "budgetAccounts",
        label: "Budgeted Accounts",
        tab: "filters",
        type: "text",
        width: "full",
        helperText: "Actuals are what is posted to these accounts in each month of the fiscal year.",
        includeInSimple: true,
      },
      {
        key: "budgetOwner",
        label: "Budget Owner",
        tab: "controls",
        type: "text",
        placeholder: "e.g. Facilities & Fleet Lead",
        includeInSimple: true,
      },
      {
        key: "alertThresholdPct",
        label: "Variance Alert Trigger (%)",
        tab: "controls",
        type: "number",
        defaultValue: "90",
        helperText: "1–100: when spending to date reaches this share of the budget to date, the budget shows Alert.",
      },
      {
        key: "overBudgetAction",
        label: "When a Posting Goes Over Budget",
        tab: "controls",
        type: "select",
        options: [OVER_BUDGET_WARN, OVER_BUDGET_BLOCK],
        defaultValue: OVER_BUDGET_WARN,
        helperText: "Checked per month when a transaction is saved. Blocking applies to new transactions; edits are warned.",
      },
      {
        key: "notes",
        label: "Budget Assumptions",
        tab: "controls",
        type: "textarea",
        width: "full",
        placeholder: "e.g. Linked to 2% monthly diesel contingency cap",
      },
    ],
  },

  inventory: {
    moduleId: "inventory",
    titleSingular: "Stock Item",
    idPrefix: "SKU-",
    supportsDebitCreditBalance: false,
    defaultBalanceSide: "DR",
    supportsCommissionToggle: true,
    simpleIntro:
      "Add a product: its class, selling price, unit cost and opening quantity.",
    fullIntro:
      "Full Stock Master: sales and purchase descriptions, IAS 2 cost formula (FIFO or weighted average), GL mappings, and stock availability.",
    tabs: [
      {
        id: "general",
        label: "General & Descriptions",
        hint: "Item class, sales and purchase descriptions, selling price, unit cost and IAS 2 cost formula.",
        widget: "inventory-stock-kpi",
      },
      {
        id: "gl-stock",
        label: "GL Accounts & Stock",
        hint: "Sales, inventory and cost of sales accounts, opening quantity, sales-order commitments and reorder point.",
      },
      {
        id: "custom-fields",
        label: "Custom Fields & Attributes",
        hint: "Warehouse location, stocking unit of measure and preferred vendor.",
      },
    ],
    fields: [
      {
        key: "itemClass",
        label: "Item Class",
        tab: "general",
        type: "select",
        options: ["Stock Item", "Service Item", "Non-Stock Item", "Assembly / Kit"],
        defaultValue: "Stock Item",
        includeInSimple: true,
      },
      {
        key: "salesDescription",
        label: "Description for Sales (Invoices)",
        tab: "general",
        type: "text",
        width: "full",
        placeholder: "Shown on customer invoices",
        helperText: "Fills the line description when this item is picked on a sale. Blank uses the item name.",
        includeInSimple: true,
      },
      {
        key: "purchaseDescription",
        label: "Description for Purchases (POs)",
        tab: "general",
        type: "text",
        width: "full",
        placeholder: "Shown on supplier purchase orders",
        helperText: "Fills the line description when this item is picked on a purchase. Blank uses the item name.",
      },
      {
        key: "priceLevel1",
        label: "Price Level 1 (₦)",
        tab: "general",
        type: "text",
        placeholder: "e.g. ₦45,000",
        helperText: "Default selling price on invoices and cash sales.",
        includeInSimple: true,
      },
      {
        key: "lastUnitCost",
        label: "Unit Cost (₦)",
        tab: "general",
        type: "text",
        placeholder: "e.g. ₦31,500",
        includeInSimple: true,
      },
      {
        key: "costMethod",
        label: "IAS 2 Cost Method",
        tab: "general",
        type: "select",
        options: ["FIFO (First-In, First-Out)", "Weighted Average Cost"],
        defaultValue: "FIFO (First-In, First-Out)",
        helperText: "How sales are costed and stock is valued (IAS 2.25). Use the same formula for items of a similar nature.",
      },
      {
        key: "glSalesAcct",
        label: "GL Sales Account",
        tab: "gl-stock",
        type: "select",
        helperText: "Revenue account for sales of this item. Leave on Automatic to use the company's sales account.",
      },
      {
        key: "glInventoryAcct",
        label: "GL Inventory Account",
        tab: "gl-stock",
        type: "select",
        helperText: "Asset account holding this item's stock. Leave on Automatic to use the company's inventory account.",
      },
      {
        key: "glCogsAcct",
        label: "GL Cost of Sales Account",
        tab: "gl-stock",
        type: "select",
        helperText: "Expense account charged when the item is sold. Leave on Automatic to use the company's cost of sales account.",
      },
      {
        key: "qtyOnHand",
        label: "Opening Quantity on Hand",
        tab: "gl-stock",
        type: "number",
        defaultValue: "0",
        helperText: "Units held on the day the books start. Purchases, sales and stock counts move it from there.",
        includeInSimple: true,
      },
      {
        key: "qtyOnSo",
        label: "Quantity Committed on Sales Orders",
        tab: "gl-stock",
        type: "number",
        defaultValue: "0",
        helperText: "Counted from confirmed sales orders that are open or pending.",
      },
      {
        key: "minStock",
        label: "Minimum Reorder Stock",
        tab: "gl-stock",
        type: "number",
        defaultValue: "0",
        helperText: "Flags the item as low stock once the quantity available falls to this level.",
      },
      {
        key: "warehouseLocation",
        label: "Warehouse Location",
        tab: "custom-fields",
        type: "text",
        placeholder: "e.g. Main warehouse",
      },
      {
        key: "stockingUnit",
        label: "Stocking Unit of Measure",
        tab: "custom-fields",
        type: "select",
        options: ["Each / Unit", "Carton (12s)", "Litre", "Kilogram", "Bag"],
        defaultValue: "Each / Unit",
        helperText: "Used for quantities on this item and in the inventory valuation report.",
      },
      {
        key: "preferredVendor",
        label: "Preferred Vendor",
        tab: "custom-fields",
        type: "text",
        placeholder: "e.g. VND-209 · Ikeja Packaging Hub",
        helperText: "Shown on the inventory valuation report, for reordering.",
      },
    ],
  },

  jobs: {
    moduleId: "jobs",
    titleSingular: "Job",
    idPrefix: "JOB-",
    supportsDebitCreditBalance: false,
    defaultBalanceSide: "DR",
    supportsPhasesToggle: true,
    simpleIntro:
      "Create a customer job or project: contract value, budget and status. Tag bills, invoices and journals to it to see actual cost and profit.",
    fullIntro:
      "Full job record: customer, timeline, IFRS 15 progress (cost-to-cost, phases or typed), budget, retention and phases. Actual revenue and cost come from transactions tagged to the job.",
    tabs: [
      {
        id: "general",
        label: "General & Site",
        hint: "Customer, supervisor, status, timeline and how progress is measured.",
        widget: "job-progress-kpi",
      },
      {
        id: "estimates",
        label: "Estimated Expenses & Revenue",
        hint: "Target revenue, budgeted cost, retention, the client's PO number and, with Track Phases on, the phase budgets.",
      },
      {
        id: "custom-fields",
        label: "Notes & Site Fields",
        hint: "Site access, delivery and safety instructions.",
      },
    ],
    fields: [
      {
        key: "forCustomer",
        label: "For Customer",
        tab: "general",
        type: "text",
        includeInSimple: true,
        helperText: "Pick from your customers. Invoices tagged to this job must be for this customer.",
      },
      {
        key: "supervisor",
        label: "Project Supervisor",
        tab: "general",
        type: "text",
        placeholder: "e.g. Engr. Femi Falana",
        includeInSimple: true,
      },
      {
        key: "jobStatus",
        label: "Job Status",
        tab: "general",
        type: "select",
        options: JOB_STATUSES,
        defaultValue: "In Progress",
        includeInSimple: true,
      },
      {
        key: "startDate",
        label: "Start Date",
        tab: "general",
        type: "date",
      },
      {
        key: "projectedEndDate",
        label: "Projected End Date",
        tab: "general",
        type: "date",
        helperText: "Can't be before the start date.",
      },
      {
        key: "progressMethod",
        label: "Progress Measured By",
        tab: "general",
        type: "select",
        options: PROGRESS_METHODS,
        defaultValue: PROGRESS_COST,
        helperText: "IFRS 15 over-time revenue: cost-to-cost uses posted job costs against the estimated cost.",
      },
      {
        key: "percentComplete",
        label: "Percent Complete (%)",
        tab: "general",
        type: "number",
        defaultValue: "0",
        helperText: "Worked out unless progress is typed in. 0–100; a Completed job is 100%.",
      },
      {
        key: "estimatedRevenue",
        label: "Estimated Revenue (₦)",
        tab: "estimates",
        type: "number",
        includeInSimple: true,
        helperText: "Leave Contract Value blank and this becomes the job's contract value in the list.",
      },
      {
        key: "estimatedCost",
        label: "Estimated Cost (₦)",
        tab: "estimates",
        type: "number",
        includeInSimple: true,
        helperText: "Total budgeted cost to finish the job. With phases, the sum of the phase budgets.",
      },
      {
        key: "retentionPct",
        label: "Retention Held by Customer (%)",
        tab: "estimates",
        type: "number",
        defaultValue: "0",
        helperText: "Share of each invoice the customer holds back until the defects period ends (often 5%).",
      },
      {
        key: "billingRate",
        label: "Hourly Billing Rate (₦)",
        tab: "estimates",
        type: "number",
        helperText: "Time billed on this job starts on this rate (before the customer's own rate).",
      },
      {
        key: "poNumber",
        label: "Client PO Number",
        tab: "estimates",
        type: "text",
        placeholder: "PO-2026-881",
      },
      {
        key: "phases",
        label: "Job Phases",
        tab: "estimates",
        type: "job-phases",
        width: "full",
        helperText: "Each phase's budget and progress. Transactions can be tagged to a phase.",
      },
      {
        key: "siteInstructions",
        label: "Site Access & Safety Notes",
        tab: "custom-fields",
        type: "textarea",
        width: "full",
        placeholder: "Security gate clearance, delivery windows, HSE requirements",
      },
    ],
  },

  // Comprehensive Nigerian IFRS blueprints for the remaining 7 modules
  employees: {
    moduleId: "employees",
    titleSingular: "Employee",
    idPrefix: "EMP-",
    supportsDebitCreditBalance: false,
    defaultBalanceSide: "DR",
    supportsSalesRepToggle: true,
    simpleIntro:
      "Add a staff member or sales rep: department, hire date and monthly pay (basic, housing, transport, other).",
    fullIntro:
      "Complete Employee & Nigerian Statutory Profile: role, pay breakdown, PAYE tax authority, Tax ID, PenCom PFA/RSA PIN, NHF and salary bank details.",
    tabs: [
      {
        id: "general",
        label: "General & Role",
        hint: "Department, job title, work e-mail and hire date.",
      },
      {
        id: "statutory",
        label: "Pay & Statutory (PAYE / PenCom)",
        hint: "Monthly pay breakdown. Pension is 8% (employee) + 10% (employer) of basic + housing + transport; NHF is 2.5% of basic.",
        widget: "employee-statutory-kpi",
      },
      {
        id: "bank",
        label: "Salary Bank & Custom",
        hint: "Salary bank and NUBAN, emergency contact, and employee notes.",
      },
    ],
    fields: [
      {
        key: "department",
        label: "Department / Team",
        tab: "general",
        type: "select",
        options: [
          "Sales & Retail",
          "Finance & Accounting",
          "Warehouse & Logistics",
          "Hospitality Operations",
          "Executive Management",
        ],
        includeInSimple: true,
      },
      {
        key: "jobTitle",
        label: "Job Title",
        tab: "general",
        type: "text",
        placeholder: "e.g. Regional Sales Lead",
        includeInSimple: true,
      },
      {
        key: "billRate",
        label: "Bill Rate to Customers (₦/hr)",
        tab: "general",
        type: "number",
        helperText: "What an hour of this person's time is billed at when their tickets go on a time & expense invoice.",
      },
      {
        key: "costRate",
        label: "Cost per Hour (₦)",
        tab: "general",
        type: "number",
        helperText:
          "What an hour of this person's time costs the business. Used to show labour in job profit. Blank: monthly basic + housing + transport ÷ 173 hours.",
      },
      {
        key: "email",
        label: "Work E-mail",
        tab: "general",
        type: "email",
        placeholder: "staff@company.ng",
        includeInSimple: true,
      },
      {
        key: "hireDate",
        label: "Hire Date",
        tab: "general",
        type: "date",
        includeInSimple: true,
      },
      {
        key: "basicSalary",
        label: "Basic Salary (₦ / month)",
        tab: "statutory",
        type: "text",
        placeholder: "e.g. 390000",
        includeInSimple: true,
      },
      {
        key: "housingAllowance",
        label: "Housing Allowance (₦ / month)",
        tab: "statutory",
        type: "text",
        placeholder: "e.g. 160000",
        includeInSimple: true,
      },
      {
        key: "transportAllowance",
        label: "Transport Allowance (₦ / month)",
        tab: "statutory",
        type: "text",
        placeholder: "e.g. 80000",
        includeInSimple: true,
      },
      {
        key: "otherAllowances",
        label: "Other Allowances (₦ / month)",
        tab: "statutory",
        type: "text",
        placeholder: "e.g. 50000",
        helperText: "Not pensionable: counts toward gross pay only.",
        includeInSimple: true,
      },
      {
        key: "annualRent",
        label: "Rent They Pay (₦ / year)",
        tab: "statutory",
        type: "text",
        placeholder: "e.g. 1200000",
        helperText: "For PAYE rent relief: 20% of it, up to ₦500,000, isn't taxed. Keep their proof of rent.",
      },
      {
        key: "lirsTaxState",
        label: "PAYE State Tax Authority",
        tab: "statutory",
        type: "select",
        options: PAYE_TAX_AUTHORITIES,
        defaultValue: "LIRS (Lagos State)",
        helperText: "The state where the employee lives: PAYE is remitted there.",
      },
      {
        key: "taxId",
        label: "Tax ID (TIN / NIN)",
        tab: "statutory",
        type: "text",
        placeholder: "10–13 digits",
        helperText: "Needed on PAYE returns.",
      },
      {
        key: "pfaName",
        label: "PenCom PFA Provider",
        tab: "statutory",
        type: "text",
        suggestions: PFA_SUGGESTIONS,
        placeholder: "Start typing, e.g. Stanbic IBTC Pension Managers",
      },
      {
        key: "rsaPin",
        label: "PenCom RSA PIN",
        tab: "statutory",
        type: "text",
        placeholder: "PEN + 12 digits",
      },
      {
        key: "salaryBankName",
        label: "Salary Bank",
        tab: "bank",
        type: "text",
        placeholder: "e.g. Access Bank",
      },
      {
        key: "salaryAccountNumber",
        label: "Salary Account Number (NUBAN)",
        tab: "bank",
        type: "text",
        placeholder: "10 digits",
      },
      {
        key: "emergencyContact",
        label: "Emergency Contact",
        tab: "bank",
        type: "text",
        width: "full",
        placeholder: "Name · relationship · phone",
      },
      {
        key: "employeeNotes",
        label: "Employee Notes",
        tab: "bank",
        type: "textarea",
        width: "full",
      },
    ],
  },

  payroll: {
    moduleId: "payroll",
    titleSingular: "Payroll Rule",
    idPrefix: "PR-",
    supportsDebitCreditBalance: false,
    defaultBalanceSide: "CR",
    simpleIntro: "Set the rate for one Nigerian statutory deduction or levy. New payslips use the active rules.",
    fullIntro:
      "Nigerian statutory payroll rule: employer and employee rates, what they are charged on, the accounts they post to, and the remittance deadline. New payslips record the active rules' rates.",
    tabs: [
      {
        id: "general",
        label: "General & Statutory Rates",
        hint: "Statutory body, employer %, employee % and what the rates are charged on.",
      },
      {
        id: "gl",
        label: "GL Mapping & Remittance",
        hint: "Employer cost and payable accounts, plus the remittance deadline.",
      },
    ],
    fields: [
      {
        key: "authority",
        label: "Statutory Body",
        tab: "general",
        type: "select",
        options: STATUTORY_BODY_OPTIONS,
        defaultValue: "PenCom Nigeria",
        includeInSimple: true,
        helperText: "Picking a body fills in its statutory rates, base and deadline.",
      },
      {
        key: "employerRatePct",
        label: "Employer Contribution (%)",
        tab: "general",
        type: "number",
        defaultValue: "10",
        includeInSimple: true,
      },
      {
        key: "employeeRatePct",
        label: "Employee Deduction (%)",
        tab: "general",
        type: "number",
        defaultValue: "8",
        includeInSimple: true,
      },
      {
        key: "contributionBase",
        label: "Charged On",
        tab: "general",
        type: "text",
        defaultValue: "Basic + housing + transport",
        includeInSimple: true,
      },
      {
        key: "expenseAcct",
        label: "Employer Cost Expense Account",
        tab: "gl",
        type: "select",
      },
      {
        key: "liabilityAcct",
        label: "Payable (Liability) Account",
        tab: "gl",
        type: "select",
      },
      {
        key: "dueDay",
        label: "Remittance Deadline",
        tab: "gl",
        type: "text",
        defaultValue: "Within 7 working days of paying salaries",
        includeInSimple: true,
      },
    ],
  },

  memorized: {
    moduleId: "memorized",
    titleSingular: "Recurring Entry",
    idPrefix: "MEM-",
    supportsDebitCreditBalance: false,
    defaultBalanceSide: "DR",
    simpleIntro:
      "Save a recurring journal, sales invoice (retainers, service fees) or vendor bill (rent, subscriptions) once; post it each time it falls due.",
    fullIntro:
      "Recurring template: a journal, a sales invoice or a vendor bill, with its schedule. Every run that falls due is posted as that document, through the same ledger rules as one typed by hand.",
    tabs: [
      {
        id: "schedule",
        label: "Schedule",
        hint: "How often it repeats, the next run date, and an optional end date.",
      },
      {
        id: "lines",
        label: "Lines",
        hint: "Journal: debit and credit lines that balance. Invoice or bill: the customer or vendor and the priced lines.",
      },
    ],
    fields: [
      {
        key: "entryType",
        label: "Entry Type",
        tab: "schedule",
        type: "select",
        options: ["Journal entry", "Sales invoice", "Vendor bill"],
        defaultValue: "Journal entry",
        includeInSimple: true,
        helperText:
          "Use an invoice or bill when a customer owes you or you owe a vendor: they post to receivables / payables with VAT and WHT.",
      },
      {
        key: "frequency",
        label: "Recurrence Frequency",
        tab: "schedule",
        type: "select",
        options: ["Monthly", "Weekly", "Quarterly", "Annually"],
        defaultValue: "Monthly",
        includeInSimple: true,
      },
      {
        key: "nextRunDate",
        label: "Next Run Date",
        tab: "schedule",
        type: "date",
        includeInSimple: true,
        helperText: "The journal date of the next run. Later runs keep the same day of the month.",
      },
      {
        key: "endDate",
        label: "End Date (optional)",
        tab: "schedule",
        type: "date",
        helperText: "Leave blank to repeat until you mark the entry Inactive, e.g. set it to the lease's last month.",
      },
      {
        key: "memo",
        label: "Narration / Memo",
        tab: "lines",
        type: "text",
        width: "full",
        placeholder: "e.g. Monthly depreciation (IAS 16), or Monthly supply retainer",
        helperText: "Printed on every document this entry posts. Defaults to the entry name.",
        includeInSimple: true,
      },
      {
        key: "journalLines",
        label: "Lines",
        tab: "lines",
        type: "journal-lines",
        width: "full",
        includeInSimple: true,
      },
    ],
  },

  prices: {
    moduleId: "prices",
    titleSingular: "Price Tier",
    idPrefix: "PRC-",
    supportsDebitCreditBalance: false,
    defaultBalanceSide: "DR",
    simpleIntro: "A percentage off (or on) list price for a group of customers.",
    fullIntro:
      "A percentage off (or on) each item's list price, rounded to the Naira, for customers put on this tier. Prices exclude VAT, which is added on the invoice.",
    tabs: [
      {
        id: "rule",
        label: "Pricing Rule & Margin",
        hint: "Percentage off or on list price, the item it covers, and the minimum gross margin.",
        widget: "price-preview-kpi",
      },
      {
        id: "eligibility",
        label: "Eligibility, Dates & Rounding",
        hint: "Which customers qualify, when the tier applies, and how prices are rounded.",
      },
    ],
    fields: [
      {
        key: "adjustmentPct",
        label: "Discount / Markup Percentage (%)",
        tab: "rule",
        type: "number",
        defaultValue: "-8",
        includeInSimple: true,
        helperText: "Negative for a discount off Price Level 1 (e.g. -8), positive for a markup (e.g. 10). Above -100%.",
      },
      {
        key: "floorMarginPct",
        label: "Minimum Gross Margin Floor (%)",
        tab: "rule",
        type: "number",
        defaultValue: "18",
        includeInSimple: true,
        helperText: "Gross margin on unit cost the tier must keep (0–99%). Invoices warn when a line falls below it. Blank for none.",
      },
      {
        key: "itemId",
        label: "Applies To Item",
        tab: "rule",
        type: "text",
        defaultValue: "",
        helperText: "Leave blank to apply the tier to every stock item, or pick one item.",
      },
      {
        key: "roundingRule",
        label: "Naira Rounding Rule",
        tab: "eligibility",
        type: "select",
        options: ["Nearest ₦100", "Nearest ₦50", "Exact Kobo (.00)"],
        defaultValue: "Nearest ₦100",
      },
      {
        key: "eligibleSegment",
        label: "Eligible Customer Segment",
        tab: "eligibility",
        type: "select",
        options: ["Corporate Key Accounts", "Wholesale Distributors", "Walk-In Retail"],
        defaultValue: "Corporate Key Accounts",
        includeInSimple: true,
        helperText: "Only customers in this segment can be put on the tier.",
      },
      {
        key: "effectiveFrom",
        label: "Effective From",
        tab: "eligibility",
        type: "date",
        defaultValue: "",
        helperText: "First invoice date the tier prices. Blank for no start date.",
      },
      {
        key: "effectiveTo",
        label: "Effective To",
        tab: "eligibility",
        type: "date",
        defaultValue: "",
        helperText: "Last invoice date the tier prices. Blank for no end date.",
      },
    ],
  },

  assets: {
    moduleId: "assets",
    titleSingular: "Fixed Asset",
    idPrefix: "FA-",
    supportsDebitCreditBalance: false,
    defaultBalanceSide: "DR",
    simpleIntro: "Register a vehicle, generator, or equipment asset under IAS 16.",
    fullIntro:
      "IAS 16 Fixed Asset & Depreciation Register: PPE account under Group 1500, useful life, residual value, and the live depreciation charge.",
    tabs: [
      {
        id: "acquisition",
        label: "General & IAS 16 Class",
        hint: "Individual PPE GL account under Group 1500, acquisition date, and the date it was ready for use.",
      },
      {
        id: "depreciation",
        label: "Depreciation Schedule",
        hint: "Cost, residual value, useful life, method, the accounts the charge posts to, and the live first-year charge.",
        widget: "asset-depreciation-kpi",
      },
      {
        id: "custodian",
        label: "Custodian & Plate / Serial",
        hint: "Physical location, serial/registration plate, and insurance renewal.",
      },
    ],
    fields: [
      {
        key: "assetClassGl",
        label: "Fixed Asset (PPE) Account",
        tab: "acquisition",
        type: "select",
        includeInSimple: true,
        helperText: "Also sets the Asset Class. Record the purchase itself with a bill or payment to this account.",
      },
      {
        key: "acquisitionDate",
        label: "Acquisition Date",
        tab: "acquisition",
        type: "date",
        // A new asset starts on today's date (set when the form opens).
        includeInSimple: true,
      },
      {
        key: "availableForUseDate",
        label: "Available for Use Date",
        tab: "acquisition",
        type: "date",
        helperText: "Depreciation starts here (IAS 16.55). Leave blank if it was ready for use when acquired.",
      },
      {
        key: "acquisitionCost",
        label: "Acquisition Cost (₦)",
        tab: "depreciation",
        type: "number",
        min: 0,
        placeholder: "e.g. 14500000",
        includeInSimple: true,
        helperText: "Purchase price plus costs to bring it into use, less trade discounts (IAS 16.16).",
      },
      {
        key: "residualValue",
        label: "Residual / Salvage Value (₦)",
        tab: "depreciation",
        type: "number",
        min: 0,
        defaultValue: "0",
        includeInSimple: true,
        helperText: "What you expect to get for it at the end of its useful life. Must be less than cost.",
      },
      {
        key: "usefulLifeYears",
        label: "Useful Life (Years)",
        tab: "depreciation",
        type: "number",
        min: 0,
        placeholder: "e.g. 5",
        includeInSimple: true,
      },
      {
        key: "depreciationMethod",
        label: "IAS 16 Depreciation Method",
        tab: "depreciation",
        type: "select",
        options: ["Straight-Line", "Reducing Balance"],
        defaultValue: "Straight-Line",
        includeInSimple: true,
      },
      {
        key: "accumDepreciationAccount",
        label: "Accumulated Depreciation Account",
        tab: "depreciation",
        type: "select",
        includeInSimple: true,
        helperText: "Contra-asset account credited with each depreciation charge.",
      },
      {
        key: "depreciationExpenseAccount",
        label: "Depreciation Expense Account",
        tab: "depreciation",
        type: "select",
        includeInSimple: true,
        helperText: "Expense account debited with each depreciation charge.",
      },
      {
        key: "custodian",
        label: "Asset Custodian / Branch",
        tab: "custodian",
        type: "text",
        placeholder: "e.g. Logistics Fleet — Ikeja",
        includeInSimple: true,
      },
      {
        key: "serialNumber",
        label: "Serial / Chassis / Plate #",
        tab: "custodian",
        type: "text",
        placeholder: "e.g. KJA-482-XZ",
      },
      {
        key: "insuranceRenewalDate",
        label: "Insurance Renewal Date",
        tab: "custodian",
        type: "date",
      },
    ],
  },

  taxes: {
    moduleId: "taxes",
    titleSingular: "Tax Rule",
    idPrefix: "TAX-",
    supportsDebitCreditBalance: false,
    defaultBalanceSide: "CR",
    simpleIntro: "Create a VAT, LIRS hospitality, or WHT tax rate cleanly.",
    fullIntro:
      "Nigeria Tax Act 2025 Rule Engine: tax authority, effective rate, liability GL routing, and filing threshold notes.",
    tabs: [
      {
        id: "general",
        label: "General & Authority",
        hint: "Tax authority (NRS/FIRS/LIRS), tax rate %, and effective date.",
      },
      {
        id: "gl",
        label: "GL Account & Filing",
        hint: "Tax control account on the trial balance, and when returns are filed.",
      },
    ],
    fields: [
      {
        key: "taxType",
        label: "Tax Type",
        tab: "general",
        type: "select",
        options: TAX_TYPES,
        defaultValue: TAX_OUTPUT_VAT,
        includeInSimple: true,
      },
      {
        key: "taxAuthority",
        label: "Tax Authority",
        tab: "general",
        type: "select",
        options: TAX_AUTHORITIES,
        defaultValue: TAX_AUTHORITY_FEDERAL,
        includeInSimple: true,
      },
      {
        key: "taxRatePct",
        label: "Statutory Rate (%)",
        tab: "general",
        type: "number",
        defaultValue: "7.5",
        min: 0,
        max: 100,
        helperText: "Between 0 and 100. Withholding tax doubles for a vendor with no TIN.",
        includeInSimple: true,
      },
      {
        key: "effectiveDate",
        label: "Effective Date",
        tab: "general",
        type: "date",
        defaultValue: "2026-01-01",
      },
      {
        key: "endDate",
        label: "End Date (optional)",
        tab: "general",
        type: "date",
        helperText: "Leave blank while the rate is in force.",
      },
      {
        key: "liabilityAccount",
        label: "Tax Control GL Account",
        tab: "gl",
        type: "select",
        helperText: "Tax collected or withheld: a current liability. Recoverable input VAT: a current asset.",
        includeInSimple: true,
      },
      {
        key: "filingSchedule",
        label: "Filing Cadence",
        tab: "gl",
        type: "select",
        options: TAX_FILING_SCHEDULES,
        defaultValue: TAX_FILING_SCHEDULES[0],
      },
    ],
  },

  users: {
    moduleId: "users",
    titleSingular: "Team User",
    idPrefix: "USR-",
    supportsDebitCreditBalance: false,
    defaultBalanceSide: "DR",
    simpleIntro: "Invite a teammate by e-mail and choose what they can do.",
    fullIntro:
      "Saving creates or updates the person's sign-in: their role, payment approval limit, close sign-off and authenticator-app requirement apply when they use NairaBooks.",
    tabs: [
      {
        id: "general",
        label: "General & RBAC Role",
        hint: "Work e-mail, RBAC role, and the largest payment this user may approve.",
      },
      {
        id: "security",
        label: "Security & CAMA Controls",
        hint: "MFA enforcement, journal posting locks, and close-period sign-off.",
      },
    ],
    fields: [
      {
        key: "workEmail",
        label: "Work E-mail",
        tab: "general",
        type: "email",
        placeholder: "teammate@lagostrading.ng",
        includeInSimple: true,
      },
      {
        key: "rbacRole",
        label: "RBAC Role",
        tab: "general",
        type: "select",
        options: ["Owner / MD", "CFO / Controller", "Bookkeeper", "Cashier", "External Auditor (Read-Only)"],
        defaultValue: "Bookkeeper",
        includeInSimple: true,
      },
      {
        key: "approvalLimit",
        label: "Payment Approval Limit (₦)",
        tab: "general",
        type: "text",
        defaultValue: "₦2,000,000",
        helperText: "Largest single payment this user may post. ₦0 = none; blank = no limit. Larger payments wait as drafts for someone with a higher limit.",
        includeInSimple: true,
      },
      {
        key: "mfaPolicy",
        label: "MFA Enforcement",
        tab: "security",
        type: "select",
        options: ["Authenticator app or passkey required", "E-mailed code or stronger required", "Not required"],
        defaultValue: "Authenticator app or passkey required",
        helperText:
          "After their password they confirm with an authenticator-app code or a passkey (set up on first sign-in). The e-mail option also accepts a code sent to their work e-mail, which is weaker. Recovery codes cover a lost phone.",
      },
      {
        key: "camaClosePermission",
        label: "Period Lock & CAMA Close Sign-Off",
        tab: "security",
        type: "select",
        options: ["Allowed (Two-Person Control)", "Propose Only", "View Only"],
        defaultValue: "Propose Only",
        helperText: "Only an Owner / MD or CFO may sign off a close; a second approver is always required.",
      },
    ],
  },
};
