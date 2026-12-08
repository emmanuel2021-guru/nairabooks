export type AdminPillarId = "people" | "books" | "inventory" | "company" | "taxes";

export type AdminModuleId =
  | "customers"
  | "vendors"
  | "employees"
  | "payroll"
  | "accounts"
  | "budgets"
  | "memorized"
  | "inventory"
  | "prices"
  | "jobs"
  | "assets"
  | "company"
  | "email"
  | "defaults"
  | "inactive"
  | "taxes"
  | "users";

export type AccountHierarchyLevel = "GROUP" | "INDIVIDUAL";

export type IfrsElement =
  | "Assets — Current"
  | "Assets — Non-Current"
  | "Liabilities — Current"
  | "Liabilities — Non-Current"
  | "Equity"
  | "Revenue"
  | "Expenses";

export const IFRS_ELEMENTS: readonly IfrsElement[] = [
  "Assets — Current",
  "Assets — Non-Current",
  "Liabilities — Current",
  "Liabilities — Non-Current",
  "Equity",
  "Revenue",
  "Expenses",
];

export type RecordModuleId = Exclude<
  AdminModuleId,
  "company" | "email" | "defaults" | "inactive"
>;

export type BalanceSide = "DR" | "CR";

export interface AdminRecord {
  readonly id: string;
  readonly module: RecordModuleId;
  readonly name: string;
  readonly code: string;
  readonly category: string;
  readonly primaryMetricLabel: string;
  readonly primaryMetricValue: string;
  readonly contactOrNote: string;
  readonly isActive: boolean;
  /** Optional explicit Debit/Credit balance indicator */
  readonly balanceSide?: BalanceSide;
  /** Rich multi-tab enterprise ledger field values */
  readonly details?: Readonly<Record<string, string>>;
  /** IFRS Chart of Accounts hierarchy fields (Group vs Individual Account) */
  readonly accountLevel?: AccountHierarchyLevel;
  readonly parentGroupCode?: string;
  readonly ifrsElement?: IfrsElement;
  readonly ifrsStandard?: string;
  readonly isContraAccount?: boolean;
}

export function isRecordModuleId(value: string): value is RecordModuleId {
  return [
    "customers",
    "vendors",
    "employees",
    "payroll",
    "accounts",
    "budgets",
    "memorized",
    "inventory",
    "prices",
    "jobs",
    "assets",
    "taxes",
    "users",
  ].includes(value);
}

export function formatBalanceWithSide(amountFormatted: string, side: BalanceSide): string {
  const cleaned = amountFormatted.replace(/\s*(DR|CR)\s*$/i, "").trim();
  const base = cleaned || "₦0.00";
  return `${base} ${side}`;
}

export function parseNairaNumeric(formatted: string): number {
  const cleaned = formatted.replace(/[^\d.-]/g, "");
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function formatNairaAmount(amount: number): string {
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString("en-NG", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  return amount < 0 ? `-₦${formatted}` : `₦${formatted}`;
}

export interface CompanySettingsBundle {
  readonly legalName: string;
  readonly rcNumber: string;
  readonly tinNumber: string;
  readonly cityState: string;
  readonly fiscalStartMonth: string;
  readonly senderName: string;
  readonly replyToEmail: string;
  readonly relayMode: string;
  readonly defaultTerms: string;
  readonly defaultVatRule: string;
  readonly baseCurrency: string;
  /** People who sign printed statements (optional: older saved settings lack them). */
  readonly signatoryOneName?: string;
  readonly signatoryOneTitle?: string;
  readonly signatoryTwoName?: string;
  readonly signatoryTwoTitle?: string;
  /** Where customers pay; printed on invoices. */
  readonly bankName?: string;
  readonly bankAccountName?: string;
  readonly bankAccountNumber?: string;
}

/** Sign-up details used to pre-fill Company Information (from `companyDefaultsFromSignup`). */
export interface CompanySettingsDefaults {
  readonly tinNumber: string;
  readonly address: string;
  readonly replyToEmail: string;
  readonly signatories: ReadonlyArray<{ readonly name: string; readonly title: string }>;
}

/** Values earlier versions filled in for every company; treated as "not entered". */
const LEGACY_COMPANY_PLACEHOLDERS = new Set([
  "18492031-0001",
  "Victoria Island, Lagos State",
  "accounts@lagostrading.ng",
]);

/** Replaces old made-up values and fills missing signatories from the sign-up defaults. */
export function withCompanyDefaults(
  settings: CompanySettingsBundle,
  defaults?: CompanySettingsDefaults,
): CompanySettingsBundle {
  const pick = (value: string | undefined, fallback: string) =>
    value && !LEGACY_COMPANY_PLACEHOLDERS.has(value.trim()) ? value : fallback;
  return {
    ...settings,
    tinNumber: pick(settings.tinNumber, defaults?.tinNumber ?? ""),
    cityState: pick(settings.cityState, defaults?.address ?? ""),
    replyToEmail: pick(settings.replyToEmail, defaults?.replyToEmail ?? ""),
    signatoryOneName: settings.signatoryOneName ?? defaults?.signatories[0]?.name ?? "",
    signatoryOneTitle:
      settings.signatoryOneTitle ?? defaults?.signatories[0]?.title ?? "Managing Director",
    signatoryTwoName: settings.signatoryTwoName ?? defaults?.signatories[1]?.name ?? "",
    signatoryTwoTitle:
      settings.signatoryTwoTitle ?? defaults?.signatories[1]?.title ?? "Head of Accounts",
  };
}

export interface AdminModuleMeta {
  readonly id: AdminModuleId;
  readonly pillar: AdminPillarId;
  readonly label: string;
  readonly singularLabel: string;
  readonly simpleSummary: string;
  readonly proSummary: string;
  readonly codeLabel: string;
  readonly categoryLabel: string;
  readonly metricLabel: string;
  readonly contactLabel: string;
  readonly mode: "records" | "settings" | "archive";
}

export const ADMIN_PILLARS: readonly {
  readonly id: AdminPillarId;
  readonly label: string;
  readonly proLabel: string;
}[] = [
  { id: "people", label: "People & Payroll", proLabel: "Subledgers & Payroll" },
  { id: "books", label: "Books & Budgets", proLabel: "GL, Budgets & Templates" },
  { id: "inventory", label: "Stock, Jobs & Assets", proLabel: "Inventory, Jobs & IAS 16" },
  { id: "company", label: "Company & Defaults", proLabel: "Entity, Mail & Archive" },
  { id: "taxes", label: "Taxes & Users", proLabel: "NRS / LIRS & RBAC" },
];

export const ADMIN_MODULES: readonly [AdminModuleMeta, ...AdminModuleMeta[]] = [
  // 1. People & Payroll
  {
    id: "customers",
    pillar: "people",
    label: "Customers & Prospects",
    singularLabel: "Customer",
    simpleSummary: "Manage buyers, corporate clients, and debit/credit balances cleanly.",
    proSummary: "1200 Trade Receivables subledger with DR/CR balances, TIN & Net terms.",
    codeLabel: "Customer ID",
    categoryLabel: "Tier / Segment",
    metricLabel: "Balance",
    contactLabel: "Email & TIN",
    mode: "records",
  },
  {
    id: "vendors",
    pillar: "people",
    label: "Vendors",
    singularLabel: "Vendor",
    simpleSummary: "Track Nigerian suppliers, balances, bank details, and WHT rates.",
    proSummary: "2100 Trade Payables directory with DR/CR balances and NRS WHT flags.",
    codeLabel: "Vendor ID",
    categoryLabel: "WHT Category",
    metricLabel: "Balance",
    contactLabel: "Bank & TIN",
    mode: "records",
  },
  {
    id: "employees",
    pillar: "people",
    label: "Employees & Sales Reps",
    singularLabel: "Employee",
    simpleSummary: "Maintain staff profiles, commission reps, and monthly gross pay.",
    proSummary: "Staff master records linked to PAYE, Pension & sales attribution.",
    codeLabel: "Staff ID",
    categoryLabel: "Department",
    metricLabel: "Monthly Gross",
    contactLabel: "Work Email & RSA",
    mode: "records",
  },
  {
    id: "payroll",
    pillar: "people",
    label: "Payroll Defaults",
    singularLabel: "Payroll Rule",
    simpleSummary: "Configure PAYE, PenCom pension splits, and NHF deductions.",
    proSummary: "Statutory Nigerian payroll deductions (PenCom 8%/10%, NHF 2.5%, NSITF 1%).",
    codeLabel: "Rule Code",
    categoryLabel: "Statutory Body",
    metricLabel: "Rate / Cap",
    contactLabel: "Filing Cadence",
    mode: "records",
  },
  // 2. Books & Budgets
  {
    id: "accounts",
    pillar: "books",
    label: "Chart of Accounts",
    singularLabel: "GL Account",
    simpleSummary:
      "Group accounts (e.g. Fixed Assets) & individual accounts (e.g. Motor Vehicles) structured by IFRS.",
    proSummary:
      "FRCN IFRS hierarchical Chart of Accounts: Group roll-up headers & Individual postable accounts (1000–7999).",
    codeLabel: "GL Code",
    categoryLabel: "IFRS Classification",
    metricLabel: "Opening / Current",
    contactLabel: "IFRS Standard / Note",
    mode: "records",
  },
  {
    id: "budgets",
    pillar: "books",
    label: "Budgets",
    singularLabel: "Budget Cap",
    simpleSummary: "Set monthly spending caps so teams never overspend silently.",
    proSummary: "FY 2026 cost-center variance budgets across OpEx & CapEx.",
    codeLabel: "Budget Code",
    categoryLabel: "Department",
    metricLabel: "Monthly Cap",
    contactLabel: "Owner & Variance Alert",
    mode: "records",
  },
  {
    id: "memorized",
    pillar: "books",
    label: "Memorized Transactions",
    singularLabel: "Recurring Entry",
    simpleSummary: "Save recurring rent, retainers, or diesel schedules once and reuse.",
    proSummary: "Automated recurring voucher templates mapped to Dr/Cr pairs.",
    codeLabel: "Template ID",
    categoryLabel: "Frequency",
    metricLabel: "Amount per Run",
    contactLabel: "Next Run & Account Pair",
    mode: "records",
  },
  // 3. Stock, Jobs & Assets
  {
    id: "inventory",
    pillar: "inventory",
    label: "Inventory Items",
    singularLabel: "Stock Item",
    simpleSummary: "Track physical goods, SKUs, warehouses, and reorder points.",
    proSummary: "IAS 2 FIFO inventory items with warehouse reorder thresholds.",
    codeLabel: "SKU Code",
    categoryLabel: "Category",
    metricLabel: "Qty On Hand / Cost",
    contactLabel: "Warehouse & Reorder Point",
    mode: "records",
  },
  {
    id: "prices",
    pillar: "inventory",
    label: "Item Prices",
    singularLabel: "Price Tier",
    simpleSummary: "Edit retail, distributor, and VIP unit selling prices quickly.",
    proSummary: "Multi-tier price books (Retail, Wholesale, Hospitality Contract).",
    codeLabel: "Price Code",
    categoryLabel: "Channel",
    metricLabel: "Unit Price",
    contactLabel: "Effective Margin",
    mode: "records",
  },
  {
    id: "jobs",
    pillar: "inventory",
    label: "Job Costs",
    singularLabel: "Project / Job",
    simpleSummary: "Follow budgets and profit on client sites, builds, or events.",
    proSummary: "Project WIP cost-accumulation jobs (IFRS 15 milestone billing).",
    codeLabel: "Job Code",
    categoryLabel: "Status",
    metricLabel: "Contract Value",
    contactLabel: "Client & Site Manager",
    mode: "records",
  },
  {
    id: "assets",
    pillar: "inventory",
    label: "Fixed Assets",
    singularLabel: "Fixed Asset",
    simpleSummary: "Record generators, vehicles, and equipment with yearly depreciation.",
    proSummary: "IAS 16 Property, Plant & Equipment register & straight-line useful life.",
    codeLabel: "Asset Tag",
    categoryLabel: "Asset Class",
    metricLabel: "Acquisition Cost",
    contactLabel: "Depreciation Schedule",
    mode: "records",
  },
  // 4. Company & Controls
  {
    id: "company",
    pillar: "company",
    label: "Company Information",
    singularLabel: "Company Profile",
    simpleSummary: "Update your legal business name, CAC RC, TIN, and Lagos/Abuja HQ.",
    proSummary: "CAMA 2020 entity identity, RC/TIN registration, and fiscal calendar.",
    codeLabel: "Code",
    categoryLabel: "Type",
    metricLabel: "Value",
    contactLabel: "Details",
    mode: "settings",
  },
  {
    id: "email",
    pillar: "company",
    label: "Email Setup",
    singularLabel: "Email Profile",
    simpleSummary: "Set the sender name and email address used on receipts & reminders.",
    proSummary: "Verified outbound invoice/statement mail identity & DMARC relay.",
    codeLabel: "Code",
    categoryLabel: "Type",
    metricLabel: "Value",
    contactLabel: "Details",
    mode: "settings",
  },
  {
    id: "defaults",
    pillar: "company",
    label: "Default Information",
    singularLabel: "Default Rule",
    simpleSummary: "Lock default invoice payment terms, Naira formatting, and VAT rule.",
    proSummary: "Global voucher defaults: NGN precision, Net terms, and VAT treatment.",
    codeLabel: "Code",
    categoryLabel: "Type",
    metricLabel: "Value",
    contactLabel: "Details",
    mode: "settings",
  },
  {
    id: "inactive",
    pillar: "company",
    label: "Make Records Inactive",
    singularLabel: "Record Archive",
    simpleSummary: "Pause or restore old customers, stock SKUs, and GL accounts safely.",
    proSummary: "Non-destructive soft-archival across all subledgers (preserves audit trail).",
    codeLabel: "Code",
    categoryLabel: "Module",
    metricLabel: "Metric",
    contactLabel: "Status",
    mode: "archive",
  },
  // 5. Taxes & Users
  {
    id: "taxes",
    pillar: "taxes",
    label: "Sales Taxes",
    singularLabel: "Tax Rule",
    simpleSummary: "Manage 7.5% VAT, Lagos hospitality tax, and vendor WHT rates.",
    proSummary: "Effective-dated Nigeria Tax Act 2025 VAT, LIRS & WHT schedules.",
    codeLabel: "Tax Code",
    categoryLabel: "Authority",
    metricLabel: "Tax Rate",
    contactLabel: "GL Liability Account",
    mode: "records",
  },
  {
    id: "users",
    pillar: "taxes",
    label: "Users & Roles",
    singularLabel: "Team User",
    simpleSummary: "Invite teammates and set who can view, post, or approve CAMA close.",
    proSummary: "RBAC role directory (Owner, CFO, Bookkeeper, Cashier, Auditor).",
    codeLabel: "User ID",
    categoryLabel: "RBAC Role",
    metricLabel: "Access Scope",
    contactLabel: "Work Email & MFA",
    mode: "records",
  },
];

export const INITIAL_ADMIN_RECORDS: readonly AdminRecord[] = [
  // Customers
  {
    id: "cust-1",
    module: "customers",
    name: "Eko Atlantic Suites Ltd",
    code: "CUS-104",
    category: "Corporate Key",
    primaryMetricLabel: "Balance",
    primaryMetricValue: "₦1,450,000 DR",
    balanceSide: "DR",
    contactOrNote: "accounts@ekosuites.ng · TIN 10948211-0001",
    isActive: true,
    details: {
      billToContact: "Tunde Bakare",
      accountNumber: "AR-EKO-104",
      billingAddress1: "Plot 14B Water Corporation Drive",
      billingAddress2: "Eko Atlantic City",
      cityStateZip: "Victoria Island, Lagos 106104",
      country: "Nigeria",
      salesTaxRule: "VAT 7.5% Standard",
      phone1: "+234 803 411 8900",
      email: "accounts@ekosuites.ng",
      website: "https://ekosuites.ng",
      tinNumber: "10948211-0001",
      salesRep: "EMP-011 · Chinedu Okafor",
      salesGlAccount: "4100 — Product & Goods Sales",
      pricingLevel: "Corporate Tier A",
      paymentTerms: "Net 30 Days",
      creditLimit: "₦5,000,000",
      creditStatus: "Good Standing",
      paymentMethod: "Bank Transfer (NIP)",
    },
  },
  {
    id: "cust-2",
    module: "customers",
    name: "Zaria Agro Distributors",
    code: "CUS-118",
    category: "Wholesale Buyer",
    primaryMetricLabel: "Balance",
    primaryMetricValue: "₦820,000 DR",
    balanceSide: "DR",
    contactOrNote: "orders@zariaagro.ng · Net 14",
    isActive: true,
    details: {
      billToContact: "Musa Ibrahim",
      accountNumber: "AR-ZAR-118",
      billingAddress1: "Plot 8 Sokoto Road Industrial Layout",
      cityStateZip: "Zaria, Kaduna 810101",
      country: "Nigeria",
      salesTaxRule: "VAT 0% Basic Agro",
      phone1: "+234 806 229 4410",
      email: "orders@zariaagro.ng",
      tinNumber: "21048392-0001",
      paymentTerms: "Net 14 Days",
      creditLimit: "₦3,500,000",
      creditStatus: "Approved",
      paymentMethod: "Bank Transfer (NIP)",
    },
  },
  {
    id: "cust-3",
    module: "customers",
    name: "Abuja Civic Catering",
    code: "CUS-122",
    category: "Hospitality",
    primaryMetricLabel: "Balance",
    primaryMetricValue: "₦150,000 CR",
    balanceSide: "CR",
    contactOrNote: "finance@abujacivic.ng · Retainer Advance",
    isActive: true,
    details: {
      billToContact: "Ngozi Osei",
      accountNumber: "AR-ABJ-122",
      billingAddress1: "22 Aminu Kano Crescent",
      cityStateZip: "Wuse II, Abuja FCT 900288",
      country: "Nigeria",
      salesTaxRule: "VAT 7.5% Standard",
      phone1: "+234 809 770 1122",
      email: "finance@abujacivic.ng",
      tinNumber: "33910482-0001",
      paymentTerms: "Advance Retainer",
      creditLimit: "₦1,500,000",
      creditStatus: "Retainer Credit Balance",
      paymentMethod: "Paystack / Card",
    },
  },
  // Vendors
  {
    id: "vend-1",
    module: "vendors",
    name: "Eko Diesel & Haulage Ltd",
    code: "VND-201",
    category: "WHT 2% · Corporate Supply",
    primaryMetricLabel: "Balance",
    primaryMetricValue: "₦950,000 CR",
    balanceSide: "CR",
    contactOrNote: "Zenith 1018492011 · TIN Validated",
    isActive: true,
    details: {
      contactName: "Suleiman Adeyemi",
      accountNumber: "AP-DIE-201",
      mailingAddress1: "Km 16 Apapa-Oshodi Expressway",
      cityStateZip: "Amuwo Odofin, Lagos",
      country: "Nigeria",
      whtType: "2% Corporate Supply (NRS)",
      expenseAccount: "6130 Power, Diesel & Generator Maintenance",
      phone1: "+234 802 991 3340",
      email: "billing@ekodiesel.ng",
      remitBank: "Zenith Bank PLC · 1018492011",
      tinNumber: "00482910-0001",
      paymentTerms: "Net 14 Days",
    },
  },
  {
    id: "vend-2",
    module: "vendors",
    name: "Ikeja Packaging Hub",
    code: "VND-209",
    category: "WHT 5% · General Supplies / Contracts",
    primaryMetricLabel: "Balance",
    primaryMetricValue: "₦420,000 CR",
    balanceSide: "CR",
    contactOrNote: "GTBank 0149284712 · Net 14",
    isActive: true,
    details: {
      contactName: "Bisi Adewale",
      accountNumber: "AP-PKG-209",
      mailingAddress1: "19 Oba Akran Avenue",
      cityStateZip: "Ikeja, Lagos",
      country: "Nigeria",
      whtType: "5% General Supplies / Contracts",
      expenseAccount: "5010 Cost of Goods Sold (COGS)",
      phone1: "+234 803 551 7781",
      email: "sales@ikejapackaging.ng",
      remitBank: "GTBank PLC · 0149284712",
      tinNumber: "19830112-0001",
      paymentTerms: "Net 14 Days",
    },
  },
  // Employees
  {
    id: "emp-1",
    module: "employees",
    name: "Chinedu Okafor",
    code: "EMP-011",
    category: "Sales & Retail Lead",
    primaryMetricLabel: "Monthly Gross",
    primaryMetricValue: "₦680,000",
    contactOrNote: "chinedu@lagostrading.ng · ARM Pension",
    isActive: true,
  },
  {
    id: "emp-2",
    module: "employees",
    name: "Amina Bello",
    code: "EMP-014",
    category: "Operations Accountant",
    primaryMetricLabel: "Monthly Gross",
    primaryMetricValue: "₦920,000",
    contactOrNote: "amina@lagostrading.ng · Stanbic RSA",
    isActive: true,
  },
  // Payroll Defaults
  {
    id: "pay-1",
    module: "payroll",
    name: "PenCom Employer & Employee Split",
    code: "PR-PEN",
    category: "PenCom Nigeria",
    primaryMetricLabel: "Split Rate",
    primaryMetricValue: "10% Co / 8% Staff",
    contactOrNote: "Remitted by 7th of following month",
    isActive: true,
  },
  {
    id: "pay-2",
    module: "payroll",
    name: "Lagos LIRS PAYE Monthly Run",
    code: "PR-PAYE",
    category: "LIRS Tax",
    primaryMetricLabel: "Payday",
    primaryMetricValue: "28th Monthly",
    contactOrNote: "CRA & statutory reliefs auto-applied",
    isActive: true,
  },
  // Chart of Accounts — IFRS Hierarchical Classification (Group Accounts & Individual Accounts)
  // 1. ASSETS — CURRENT (IAS 1.66)
  {
    id: "acc-grp-1100",
    module: "accounts",
    name: "Cash and Cash Equivalents",
    code: "1100",
    category: "Assets — Current",
    primaryMetricLabel: "Group Balance",
    primaryMetricValue: "₦48,250,000",
    contactOrNote: "IAS 7 · IAS 1.54(i) · Liquid Cash & Bank Group",
    isActive: true,
    accountLevel: "GROUP",
    ifrsElement: "Assets — Current",
    ifrsStandard: "IAS 7 / IAS 1.54(i)",
  },
  {
    id: "acc-1",
    module: "accounts",
    name: "Zenith Bank Operating Account",
    code: "1110",
    category: "Assets — Current",
    primaryMetricLabel: "Current Balance",
    primaryMetricValue: "₦31,420,000",
    contactOrNote: "Individual · Operating NGN Current Account",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "1100",
    ifrsElement: "Assets — Current",
    ifrsStandard: "IAS 7",
  },
  {
    id: "acc-2",
    module: "accounts",
    name: "Moniepoint & Paystack Clearing",
    code: "1125",
    category: "Assets — Current",
    primaryMetricLabel: "Current Balance",
    primaryMetricValue: "₦16,830,000",
    contactOrNote: "Individual · Cash in Transit / PSP Settlement",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "1100",
    ifrsElement: "Assets — Current",
    ifrsStandard: "IAS 7",
  },
  {
    id: "acc-4",
    module: "accounts",
    name: "Legacy Petty Cash (2024)",
    code: "1105",
    category: "Assets — Current",
    primaryMetricLabel: "Current Balance",
    primaryMetricValue: "₦0.00",
    contactOrNote: "Individual · Retired float archived neatly",
    isActive: false,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "1100",
    ifrsElement: "Assets — Current",
    ifrsStandard: "IAS 7",
  },
  {
    id: "acc-grp-1200",
    module: "accounts",
    name: "Trade and Other Receivables",
    code: "1200",
    category: "Assets — Current",
    primaryMetricLabel: "Group Balance",
    primaryMetricValue: "₦12,480,000",
    contactOrNote: "IFRS 9 · IAS 1.54(h) · Customer & Tax Receivables",
    isActive: true,
    accountLevel: "GROUP",
    ifrsElement: "Assets — Current",
    ifrsStandard: "IFRS 9 / IAS 1.54(h)",
  },
  {
    id: "acc-1210",
    module: "accounts",
    name: "Trade Accounts Receivable",
    code: "1210",
    category: "Assets — Current",
    primaryMetricLabel: "Current Balance",
    primaryMetricValue: "₦10,980,000",
    contactOrNote: "Individual · Customer Credit Invoices (Net ECL)",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "1200",
    ifrsElement: "Assets — Current",
    ifrsStandard: "IFRS 9",
  },
  {
    id: "acc-1220",
    module: "accounts",
    name: "WHT Credit Notes Receivable (NRS)",
    code: "1220",
    category: "Assets — Current",
    primaryMetricLabel: "Current Balance",
    primaryMetricValue: "₦1,500,000",
    contactOrNote: "Individual · Recoverable Withholding Tax Credits",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "1200",
    ifrsElement: "Assets — Current",
    ifrsStandard: "IAS 12",
  },
  {
    id: "acc-grp-1300",
    module: "accounts",
    name: "Inventories",
    code: "1300",
    category: "Assets — Current",
    primaryMetricLabel: "Group Balance",
    primaryMetricValue: "₦9,400,000",
    contactOrNote: "IAS 2 · IAS 1.54(g) · Stock Held for Sale (FIFO / NRV)",
    isActive: true,
    accountLevel: "GROUP",
    ifrsElement: "Assets — Current",
    ifrsStandard: "IAS 2",
  },
  {
    id: "acc-1310",
    module: "accounts",
    name: "Merchandise & Finished Goods Inventory",
    code: "1310",
    category: "Assets — Current",
    primaryMetricLabel: "Current Balance",
    primaryMetricValue: "₦9,400,000",
    contactOrNote: "Individual · Warehouse & Storefront Inventory",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "1300",
    ifrsElement: "Assets — Current",
    ifrsStandard: "IAS 2",
  },
  // 2. ASSETS — NON-CURRENT (IAS 1.66 / IAS 16 / IAS 38)
  {
    id: "acc-grp-1500",
    module: "accounts",
    name: "Property, Plant and Equipment (Fixed Assets)",
    code: "1500",
    category: "Assets — Non-Current",
    primaryMetricLabel: "Net Carrying Amt",
    primaryMetricValue: "₦49,250,000",
    contactOrNote: "IAS 16 · IAS 1.54(a) · Tangible Fixed Assets Group",
    isActive: true,
    accountLevel: "GROUP",
    ifrsElement: "Assets — Non-Current",
    ifrsStandard: "IAS 16",
  },
  {
    id: "acc-1510",
    module: "accounts",
    name: "Plant, Machinery & Generators",
    code: "1510",
    category: "Assets — Non-Current",
    primaryMetricLabel: "Cost Balance",
    primaryMetricValue: "₦18,500,000",
    contactOrNote: "Individual · Perkins 60kVA & Factory Equipment",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "1500",
    ifrsElement: "Assets — Non-Current",
    ifrsStandard: "IAS 16",
  },
  {
    id: "acc-1530",
    module: "accounts",
    name: "Motor Vehicles",
    code: "1530",
    category: "Assets — Non-Current",
    primaryMetricLabel: "Cost Balance",
    primaryMetricValue: "₦29,000,000",
    contactOrNote: "Individual · Delivery Vans & Commercial Fleet",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "1500",
    ifrsElement: "Assets — Non-Current",
    ifrsStandard: "IAS 16",
  },
  {
    id: "acc-1540",
    module: "accounts",
    name: "Office Equipment, POS & Furniture",
    code: "1540",
    category: "Assets — Non-Current",
    primaryMetricLabel: "Cost Balance",
    primaryMetricValue: "₦6,250,000",
    contactOrNote: "Individual · Laptops, POS Terminals & Fixtures",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "1500",
    ifrsElement: "Assets — Non-Current",
    ifrsStandard: "IAS 16",
  },
  {
    id: "acc-1590",
    module: "accounts",
    name: "Accumulated Depreciation — PPE",
    code: "1590",
    category: "Assets — Non-Current",
    primaryMetricLabel: "Contra Balance",
    primaryMetricValue: "-₦4,500,000",
    contactOrNote: "Individual (Contra-Asset) · Straight-Line Wear & Tear",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "1500",
    ifrsElement: "Assets — Non-Current",
    ifrsStandard: "IAS 16.73",
    isContraAccount: true,
  },
  {
    id: "acc-grp-1600",
    module: "accounts",
    name: "Intangible Assets",
    code: "1600",
    category: "Assets — Non-Current",
    primaryMetricLabel: "Carrying Amt",
    primaryMetricValue: "₦1,200,000",
    contactOrNote: "IAS 38 · IAS 1.54(c) · Software & Trademarks Group",
    isActive: true,
    accountLevel: "GROUP",
    ifrsElement: "Assets — Non-Current",
    ifrsStandard: "IAS 38",
  },
  {
    id: "acc-1610",
    module: "accounts",
    name: "ERP & Accounting Software Licenses",
    code: "1610",
    category: "Assets — Non-Current",
    primaryMetricLabel: "Carrying Amt",
    primaryMetricValue: "₦1,200,000",
    contactOrNote: "Individual · Amortised over 3 years",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "1600",
    ifrsElement: "Assets — Non-Current",
    ifrsStandard: "IAS 38",
  },
  // 3. LIABILITIES — CURRENT & NON-CURRENT (IAS 1.69 / IAS 12 / IFRS 9)
  {
    id: "acc-grp-2100",
    module: "accounts",
    name: "Trade and Other Payables",
    code: "2100",
    category: "Liabilities — Current",
    primaryMetricLabel: "Group Balance",
    primaryMetricValue: "₦4,920,000",
    contactOrNote: "IFRS 9 · IAS 1.54(k) · Supplier & Accrued Payables",
    isActive: true,
    accountLevel: "GROUP",
    ifrsElement: "Liabilities — Current",
    ifrsStandard: "IFRS 9 / IAS 1.54(k)",
  },
  {
    id: "acc-2110",
    module: "accounts",
    name: "Trade Accounts Payable",
    code: "2110",
    category: "Liabilities — Current",
    primaryMetricLabel: "Current Balance",
    primaryMetricValue: "₦4,920,000",
    contactOrNote: "Individual · Unpaid Nigerian Vendor Bills",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "2100",
    ifrsElement: "Liabilities — Current",
    ifrsStandard: "IFRS 9",
  },
  {
    id: "acc-grp-2200",
    module: "accounts",
    name: "Current Tax & Statutory Liabilities",
    code: "2200",
    category: "Liabilities — Current",
    primaryMetricLabel: "Group Balance",
    primaryMetricValue: "₦2,790,000",
    contactOrNote: "IAS 12 · IAS 1.54(n) · NRS VAT, WHT, PAYE & CIT",
    isActive: true,
    accountLevel: "GROUP",
    ifrsElement: "Liabilities — Current",
    ifrsStandard: "IAS 12",
  },
  {
    id: "acc-3",
    module: "accounts",
    name: "7.5% Output VAT Payable",
    code: "2210",
    category: "Liabilities — Current",
    primaryMetricLabel: "Held in Pot",
    primaryMetricValue: "₦1,940,000",
    contactOrNote: "Individual · Current NRS VAT Statutory Liability",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "2200",
    ifrsElement: "Liabilities — Current",
    ifrsStandard: "IAS 12 / IAS 1",
  },
  {
    id: "acc-2220",
    module: "accounts",
    name: "Withholding Tax (WHT) Payable",
    code: "2220",
    category: "Liabilities — Current",
    primaryMetricLabel: "Held in Pot",
    primaryMetricValue: "₦850,000",
    contactOrNote: "Individual · Deducted Vendor WHT for NRS Remittance",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "2200",
    ifrsElement: "Liabilities — Current",
    ifrsStandard: "IAS 12",
  },
  {
    id: "acc-grp-2500",
    module: "accounts",
    name: "Long-Term Borrowings",
    code: "2500",
    category: "Liabilities — Non-Current",
    primaryMetricLabel: "Group Balance",
    primaryMetricValue: "₦12,000,000",
    contactOrNote: "IFRS 9 · IAS 1.54(m) · Facilities Due > 12 Months",
    isActive: true,
    accountLevel: "GROUP",
    ifrsElement: "Liabilities — Non-Current",
    ifrsStandard: "IFRS 9 / IAS 1.69",
  },
  {
    id: "acc-2510",
    module: "accounts",
    name: "Bank Term Loan (36-Month Facility)",
    code: "2510",
    category: "Liabilities — Non-Current",
    primaryMetricLabel: "Principal Owed",
    primaryMetricValue: "₦12,000,000",
    contactOrNote: "Individual · Amortised Cost Long-Term Debt",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "2500",
    ifrsElement: "Liabilities — Non-Current",
    ifrsStandard: "IFRS 9",
  },
  // 4. EQUITY (IAS 1.54(r) / CAMA 2020)
  {
    id: "acc-grp-3000",
    module: "accounts",
    name: "Share Capital and Reserves",
    code: "3000",
    category: "Equity",
    primaryMetricLabel: "Group Balance",
    primaryMetricValue: "₦64,500,000",
    contactOrNote: "IAS 1.54(r) · CAMA 2020 Issued Capital & Retained Profit",
    isActive: true,
    accountLevel: "GROUP",
    ifrsElement: "Equity",
    ifrsStandard: "IAS 1.54(r)",
  },
  {
    id: "acc-3010",
    module: "accounts",
    name: "Issued Ordinary Share Capital",
    code: "3010",
    category: "Equity",
    primaryMetricLabel: "Current Balance",
    primaryMetricValue: "₦25,000,000",
    contactOrNote: "Individual · Registered CAC Share Capital",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "3000",
    ifrsElement: "Equity",
    ifrsStandard: "IAS 1.79",
  },
  {
    id: "acc-3100",
    module: "accounts",
    name: "Retained Earnings",
    code: "3100",
    category: "Equity",
    primaryMetricLabel: "Current Balance",
    primaryMetricValue: "₦39,500,000",
    contactOrNote: "Individual · Accumulated Undistributed Profit",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "3000",
    ifrsElement: "Equity",
    ifrsStandard: "IAS 1",
  },
  // 5. REVENUE (IFRS 15)
  {
    id: "acc-grp-4000",
    module: "accounts",
    name: "Revenue from Contracts with Customers",
    code: "4000",
    category: "Revenue",
    primaryMetricLabel: "Group Revenue",
    primaryMetricValue: "₦84,200,000",
    contactOrNote: "IFRS 15 · IAS 1.82(a) · Core Operating Turnover",
    isActive: true,
    accountLevel: "GROUP",
    ifrsElement: "Revenue",
    ifrsStandard: "IFRS 15",
  },
  {
    id: "acc-4010",
    module: "accounts",
    name: "Retail & Online Sales Revenue",
    code: "4010",
    category: "Revenue",
    primaryMetricLabel: "YTD Revenue",
    primaryMetricValue: "₦62,800,000",
    contactOrNote: "Individual · Point-of-Sale & E-Commerce Transfers",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "4000",
    ifrsElement: "Revenue",
    ifrsStandard: "IFRS 15",
  },
  {
    id: "acc-4020",
    module: "accounts",
    name: "Corporate Retainer & Supply Revenue",
    code: "4020",
    category: "Revenue",
    primaryMetricLabel: "YTD Revenue",
    primaryMetricValue: "₦21,400,000",
    contactOrNote: "Individual · B2B Contract Invoices",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "4000",
    ifrsElement: "Revenue",
    ifrsStandard: "IFRS 15",
  },
  // 6. EXPENSES (IAS 1.99–1.103 / IAS 2 / IAS 19)
  {
    id: "acc-grp-5000",
    module: "accounts",
    name: "Cost of Sales",
    code: "5000",
    category: "Expenses",
    primaryMetricLabel: "Group Expense",
    primaryMetricValue: "₦41,600,000",
    contactOrNote: "IAS 2.38 · IAS 1.103 · Direct Cost of Goods & Freight",
    isActive: true,
    accountLevel: "GROUP",
    ifrsElement: "Expenses",
    ifrsStandard: "IAS 2.38",
  },
  {
    id: "acc-5010",
    module: "accounts",
    name: "Cost of Goods Sold (COGS)",
    code: "5010",
    category: "Expenses",
    primaryMetricLabel: "YTD Spend",
    primaryMetricValue: "₦41,600,000",
    contactOrNote: "Individual · Direct Inventory Cost Recognised on Sale",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "5000",
    ifrsElement: "Expenses",
    ifrsStandard: "IAS 2",
  },
  {
    id: "acc-grp-6000",
    module: "accounts",
    name: "Administrative & Operating Expenses",
    code: "6000",
    category: "Expenses",
    primaryMetricLabel: "Group Expense",
    primaryMetricValue: "₦19,150,000",
    contactOrNote: "IAS 1.103 · IAS 19 · Overheads, Payroll & Depreciation",
    isActive: true,
    accountLevel: "GROUP",
    ifrsElement: "Expenses",
    ifrsStandard: "IAS 1.103",
  },
  {
    id: "acc-6110",
    module: "accounts",
    name: "Employee Benefits & Salaries",
    code: "6110",
    category: "Expenses",
    primaryMetricLabel: "YTD Spend",
    primaryMetricValue: "₦11,400,000",
    contactOrNote: "Individual · Gross Payroll & Employer Pension",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "6000",
    ifrsElement: "Expenses",
    ifrsStandard: "IAS 19",
  },
  {
    id: "acc-6130",
    module: "accounts",
    name: "Power, Diesel & Generator Maintenance",
    code: "6130",
    category: "Expenses",
    primaryMetricLabel: "YTD Spend",
    primaryMetricValue: "₦5,250,000",
    contactOrNote: "Individual · Utility & Backup Generator Fuel",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "6000",
    ifrsElement: "Expenses",
    ifrsStandard: "IAS 1",
  },
  {
    id: "acc-6190",
    module: "accounts",
    name: "Depreciation & Amortisation Expense",
    code: "6190",
    category: "Expenses",
    primaryMetricLabel: "YTD Spend",
    primaryMetricValue: "₦2,500,000",
    contactOrNote: "Individual · Periodic Charge on PPE & Software",
    isActive: true,
    accountLevel: "INDIVIDUAL",
    parentGroupCode: "6000",
    ifrsElement: "Expenses",
    ifrsStandard: "IAS 16 / IAS 38",
  },
  // Budgets
  {
    id: "bud-1",
    module: "budgets",
    name: "Power, Diesel & Generator Cap",
    code: "BDG-PWR",
    category: "Operations",
    primaryMetricLabel: "Monthly Cap",
    primaryMetricValue: "₦2,800,000",
    contactOrNote: "Owner Alert at 85% utilization",
    isActive: true,
  },
  {
    id: "bud-2",
    module: "budgets",
    name: "Staff Salaries & Welfare Pool",
    code: "BDG-SAL",
    category: "People",
    primaryMetricLabel: "Monthly Cap",
    primaryMetricValue: "₦5,600,000",
    contactOrNote: "Locked to approved headcount",
    isActive: true,
  },
  // Memorized Transactions
  {
    id: "mem-1",
    module: "memorized",
    name: "Victoria Island Flagship Lease",
    code: "REC-01",
    category: "Monthly · 1st",
    primaryMetricLabel: "Scheduled Amt",
    primaryMetricValue: "₦1,250,000",
    contactOrNote: "Dr 6120 Rent / Cr 1110 Zenith",
    isActive: true,
  },
  {
    id: "mem-2",
    module: "memorized",
    name: "Retainer Fee — Eko Atlantic Suites",
    code: "REC-02",
    category: "Monthly · 15th",
    primaryMetricLabel: "Scheduled Amt",
    primaryMetricValue: "₦850,000",
    contactOrNote: "Dr 1200 AR / Cr 4010 Sales + VAT",
    isActive: true,
  },
  // Inventory Items
  {
    id: "inv-1",
    module: "inventory",
    name: "Inverter 5kVA Lithium Pack",
    code: "SKU-501",
    category: "Energy Hardware",
    primaryMetricLabel: "In Stock",
    primaryMetricValue: "24 units",
    contactOrNote: "Lekki Warehouse · Reorder at 6",
    isActive: true,
  },
  {
    id: "inv-2",
    module: "inventory",
    name: "Commercial Espresso Blend (5kg)",
    code: "SKU-214",
    category: "Hospitality Stock",
    primaryMetricLabel: "In Stock",
    primaryMetricValue: "68 bags",
    contactOrNote: "Wuse Store · Reorder at 15",
    isActive: true,
  },
  // Item Prices
  {
    id: "prc-1",
    module: "prices",
    name: "Inverter 5kVA — Wholesale Tier",
    code: "PRC-501W",
    category: "Distributor",
    primaryMetricLabel: "Unit Price",
    primaryMetricValue: "₦1,480,000",
    contactOrNote: "22.5% Gross Margin · VAT Inclusive",
    isActive: true,
  },
  {
    id: "prc-2",
    module: "prices",
    name: "Inverter 5kVA — Retail Showroom",
    code: "PRC-501R",
    category: "Retail Store",
    primaryMetricLabel: "Unit Price",
    primaryMetricValue: "₦1,650,000",
    contactOrNote: "30.8% Gross Margin · POS Ready",
    isActive: true,
  },
  // Job Costs
  {
    id: "job-1",
    module: "jobs",
    name: "Ikoyi Boutique Hotel Fitout",
    code: "JOB-088",
    category: "In Progress",
    primaryMetricLabel: "Contract Value",
    primaryMetricValue: "₦24,500,000",
    contactOrNote: "Milestone 2/4 Billed · PM: Amina",
    isActive: true,
  },
  {
    id: "job-2",
    module: "jobs",
    name: "Abuja Trade Fair Booth Build",
    code: "JOB-091",
    category: "Open Quote",
    primaryMetricLabel: "Contract Value",
    primaryMetricValue: "₦4,800,000",
    contactOrNote: "WHT 2% flagged on final invoice",
    isActive: true,
  },
  // Fixed Assets
  {
    id: "ast-1",
    module: "assets",
    name: "Perkins 60kVA Soundproof Generator",
    code: "AST-003",
    category: "Plant & Machinery",
    primaryMetricLabel: "Cost Basis",
    primaryMetricValue: "₦18,500,000",
    contactOrNote: "Straight-line · 8 yrs useful life",
    isActive: true,
  },
  {
    id: "ast-2",
    module: "assets",
    name: "Toyota HiAce Delivery Van (IKJ)",
    code: "AST-007",
    category: "Motor Vehicles",
    primaryMetricLabel: "Cost Basis",
    primaryMetricValue: "₦29,000,000",
    contactOrNote: "Straight-line · 5 yrs useful life",
    isActive: true,
  },
  // Sales Taxes
  {
    id: "tax-1",
    module: "taxes",
    name: "NRS Value Added Tax (VAT)",
    code: "VAT-75",
    category: "NRS Federal",
    primaryMetricLabel: "Rate",
    primaryMetricValue: "7.5%",
    contactOrNote: "2210 Output VAT Safe Pot",
    isActive: true,
  },
  {
    id: "tax-2",
    module: "taxes",
    name: "Lagos Hotel & Restaurant Consumption",
    code: "LIRS-5",
    category: "LIRS State",
    primaryMetricLabel: "Rate",
    primaryMetricValue: "5.0%",
    contactOrNote: "2235 State Hospitality Levy",
    isActive: true,
  },
  {
    id: "tax-3",
    module: "taxes",
    name: "Withholding Tax — Professional Services",
    code: "WHT-05",
    category: "NRS WHT",
    primaryMetricLabel: "Rate",
    primaryMetricValue: "5.0% (10% No-TIN)",
    contactOrNote: "Auto-doubles on unverified TIN",
    isActive: true,
  },
  // Users
  {
    id: "usr-1",
    module: "users",
    name: "Tunde Adeyemi",
    code: "USR-01",
    category: "Owner / MD",
    primaryMetricLabel: "Permission Scope",
    primaryMetricValue: "Full Workspace",
    contactOrNote: "owner@lagostrading.ng · Hardware Passkey",
    isActive: true,
  },
  {
    id: "usr-2",
    module: "users",
    name: "Ngozi Eze (FCA)",
    code: "USR-02",
    category: "Chartered CFO",
    primaryMetricLabel: "Permission Scope",
    primaryMetricValue: "Post & CAMA Sign-off",
    contactOrNote: "cfo@lagostrading.ng · 2FA Active",
    isActive: true,
  },
  {
    id: "usr-3",
    module: "users",
    name: "Ibrahim Musa",
    code: "USR-03",
    category: "Bookkeeper",
    primaryMetricLabel: "Permission Scope",
    primaryMetricValue: "Vouchers & Recon",
    contactOrNote: "clerk@lagostrading.ng · 2FA Active",
    isActive: true,
  },
];

export function createInitialCompanySettings(
  workspaceName: string,
  workspaceRc: string,
  defaults?: CompanySettingsDefaults,
): CompanySettingsBundle {
  return withCompanyDefaults({
    legalName: workspaceName,
    rcNumber: workspaceRc,
    tinNumber: "",
    cityState: "",
    fiscalStartMonth: "January (Jan – Dec)",
    senderName: workspaceName,
    replyToEmail: "",
    relayMode: "Verified Nigerian Domain Relay (DKIM Active)",
    defaultTerms: "Net 14 Days",
    defaultVatRule: "7.5% NRS VAT Exclusive + Auto Pot Split",
    baseCurrency: "NGN (₦) — Nigerian Naira",
  }, defaults);
}
