/**
 * Double-entry posting rules for every Transactions Hub record type.
 *
 * Pure and isomorphic: the server uses it to build journal vouchers, and the browser uses
 * the shared payroll / stock helpers so the editor, the ledger and the reports agree.
 *
 * Amounts are handled in integer kobo (1 NGN = 100 kobo).
 */
import type { AccountCategory } from "@/types/ledger";

// ---------------------------------------------------------------------------------------
// Input shapes (structural, so both the client record type and raw JSON fit)
// ---------------------------------------------------------------------------------------

export interface PostingLineInput {
  readonly description?: string;
  readonly accountCode?: string;
  readonly quantity?: number;
  readonly unitPriceNgn?: number;
  readonly vatApplicable?: boolean;
  readonly debitNgn?: number;
  readonly creditNgn?: number;
  readonly selected?: boolean;
  readonly entryKind?: string;
  /** Inventory item record id when the line was picked from the stock list. */
  readonly itemId?: string;
  /** Receipts / payments: the invoice or bill record this line pays off. */
  readonly linkedTxId?: string;
  /**
   * Receipts / payments of an invoice or bill: the share of the amount WHT is worked out on
   * (the part before VAT; 0 when the document already deducted WHT). Older lines have none
   * and keep the full amount as the base, so they post as they always did.
   */
  readonly whtBaseRatio?: number;
}

export interface PostingTransactionInput {
  readonly id?: string;
  readonly typeId: string;
  readonly reference: string;
  readonly counterparty?: string;
  readonly date: string;
  readonly status?: string;
  readonly vatEnabled?: boolean;
  readonly vatAmountNgn?: number;
  /** Total incl. VAT; used as a single line when a record arrives without line items. */
  readonly amountNgn?: number;
  readonly whtRatePct?: number;
  readonly lineItems?: readonly PostingLineInput[];
  readonly details?: Readonly<Record<string, string>>;
}

export interface PostingChartAccount {
  readonly code: string;
  readonly name: string;
  readonly category: AccountCategory;
  /** Subledger control account (receivables, payables, stock): no manual journal lines. */
  readonly controlOnly?: boolean;
}

/** The parts of an Admin inventory record the posting rules need. */
export interface PostingStockItem {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly module?: string;
  readonly primaryMetricValue?: string;
  readonly details?: Readonly<Record<string, string>>;
}

export interface PlannedLine {
  readonly accountCode: string;
  readonly debitKobo: number;
  readonly creditKobo: number;
  readonly memo: string;
}

export interface NewAccountSpec {
  readonly code: string;
  readonly name: string;
  readonly category: AccountCategory;
  readonly ifrsTag: string;
}

export interface StockMovement {
  readonly itemId: string;
  readonly quantity: number; // + into stock, - out of stock
}

export type PostingPlan =
  | {
      readonly kind: "post";
      readonly lines: readonly PlannedLine[];
      readonly newAccounts: readonly NewAccountSpec[];
      readonly stockMovements: readonly StockMovement[];
    }
  | { readonly kind: "skip"; readonly reason: string; readonly stockMovements: readonly StockMovement[] }
  | { readonly kind: "error"; readonly message: string };

// ---------------------------------------------------------------------------------------
// Which transaction types touch the ledger
// ---------------------------------------------------------------------------------------

/** Documents that record intent or workflow only; they never post to the ledger. */
export const NON_POSTING_TYPES: ReadonlySet<string> = new Set([
  "quotes-sales-orders",
  "select-for-purchase-orders",
  "purchase-orders",
  "select-for-deposit",
  "account-reconciliation",
  "write-letters",
  "action-items",
  "system-tasks",
]);

/** Statuses that are not (yet) accounting events. */
const NON_POSTING_STATUSES: ReadonlySet<string> = new Set(["Draft", "Voided"]);

export function isPostingTransaction(tx: Pick<PostingTransactionInput, "typeId" | "status">): boolean {
  return !NON_POSTING_TYPES.has(tx.typeId) && !NON_POSTING_STATUSES.has(tx.status ?? "Posted");
}

// ---------------------------------------------------------------------------------------
// Number helpers
// ---------------------------------------------------------------------------------------

/** Parse "₦45,000.50", "45000", 45000 → 45000.5. Invalid → 0. */
export function toAmount(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value !== "string") return 0;
  const cleaned = value.replace(/[^0-9.-]/g, "");
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

export function toKobo(naira: number): number {
  return Math.round(naira * 100);
}

export function koboToDecimalString(kobo: number): string {
  const sign = kobo < 0 ? "-" : "";
  const abs = Math.abs(kobo);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** "4010 Sales Revenue" / "4010 — Sales" / "4010" → "4010". */
export function parseAccountCode(value: string | undefined): string | null {
  if (!value) return null;
  const m = value.trim().match(/^(\d{3,6})\b/);
  return m ? m[1]! : null;
}

// ---------------------------------------------------------------------------------------
// Shared payroll & stock maths (also used by the editor screens)
// ---------------------------------------------------------------------------------------

export const PAYSLIP_DEFAULTS = {
  basicSalary: "390000",
  housingAllowance: "160000",
  transportAllowance: "100000",
  payeTax: "68400",
} as const;

export interface Payslip {
  readonly basic: number;
  readonly housing: number;
  readonly transport: number;
  readonly gross: number;
  readonly employeePension: number; // employee PenCom % of gross (basic + housing + transport)
  readonly employerPension: number; // employer PenCom % of gross
  readonly nhf: number; // NHF % of basic
  /** Employer-only NSITF levy on gross pay (not deducted from the employee). */
  readonly nsitf: number;
  readonly paye: number;
  readonly netPay: number;
  /** The rates used, in percent, for labels on screens and printouts. */
  readonly rates: {
    readonly pensionEmployee: number;
    readonly pensionEmployer: number;
    readonly nhf: number;
    readonly nsitf: number;
  };
}

/** A rate saved on the payslip (from Payroll Defaults when it was created), else the statutory one. */
function payslipRate(details: Readonly<Record<string, string>>, key: string, statutory: number): number {
  const v = details[key]?.trim();
  if (!v) return statutory;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : statutory;
}

export function computePayslip(details: Readonly<Record<string, string>> = {}): Payslip {
  const basic = toAmount(details.basicSalary ?? PAYSLIP_DEFAULTS.basicSalary);
  const housing = toAmount(details.housingAllowance ?? PAYSLIP_DEFAULTS.housingAllowance);
  const transport = toAmount(details.transportAllowance ?? PAYSLIP_DEFAULTS.transportAllowance);
  const gross = basic + housing + transport;
  const rates = {
    pensionEmployee: payslipRate(details, "pensionEmployeePct", 8),
    pensionEmployer: payslipRate(details, "pensionEmployerPct", 10),
    nhf: payslipRate(details, "nhfEmployeePct", 2.5),
    nsitf: payslipRate(details, "nsitfEmployerPct", 0),
  };
  const employeePension = Math.round((gross * rates.pensionEmployee) / 100);
  const employerPension = Math.round((gross * rates.pensionEmployer) / 100);
  const nhf = Math.round((basic * rates.nhf) / 100);
  const nsitf = Math.round((gross * rates.nsitf) / 100);
  const paye = toAmount(details.payeTax ?? PAYSLIP_DEFAULTS.payeTax);
  const netPay = gross - employeePension - nhf - paye;
  return { basic, housing, transport, gross, employeePension, employerPension, nhf, nsitf, paye, netPay, rates };
}

export const STOCK_COUNT_DEFAULTS = {
  systemQty: "206",
  actualQty: "200",
  yieldQuantity: "50",
  unitCost: "7600",
} as const;

export interface StockCountResult {
  /** + gain / - shrinkage for adjustments; units built for assemblies. */
  readonly deltaQty: number;
  readonly unitCost: number;
  readonly value: number;
}

export function computeStockCount(
  typeId: string,
  details: Readonly<Record<string, string>> = {},
): StockCountResult {
  const unitCost = toAmount(details.unitCost ?? STOCK_COUNT_DEFAULTS.unitCost);
  const deltaQty =
    typeId === "assemblies"
      ? toAmount(details.yieldQuantity ?? STOCK_COUNT_DEFAULTS.yieldQuantity)
      : toAmount(details.actualQty ?? STOCK_COUNT_DEFAULTS.actualQty) -
        toAmount(details.systemQty ?? STOCK_COUNT_DEFAULTS.systemQty);
  return { deltaQty, unitCost, value: Math.abs(deltaQty) * unitCost };
}

/** The unit cost typed on the item: the cost of its opening quantity and the suggested purchase price. */
export function stockItemUnitCost(item: PostingStockItem): number {
  return toAmount(item.details?.lastUnitCost ?? item.details?.standardCost ?? "0");
}

/** Selling price of a stock item (price level 1). */
export function stockItemUnitPrice(item: PostingStockItem): number {
  // The record's headline figure is often a quantity on hand ("24 units"), which is not a price.
  if (item.details?.priceLevel1) return toAmount(item.details.priceLevel1);
  // Older records kept the price as the headline; newer headlines are "24 units · ₦756,000.00" (stock at cost).
  const headline = (item.primaryMetricValue ?? "").trim();
  return /^₦\s?[\d,]+(\.\d+)?$/.test(headline) ? toAmount(headline) : 0;
}

export function isTrackedStockItem(item: PostingStockItem): boolean {
  const cls = item.details?.itemClass ?? "Stock Item";
  return cls === "Stock Item" || cls === "Assembly / Kit";
}

/** Opening quantity typed on the item record. */
export function stockItemOpeningQty(item: PostingStockItem): number {
  return toAmount(item.details?.qtyOnHand ?? item.details?.quantityOnHand ?? "0");
}

/** Stock movements a transaction causes, whether or not it posts a voucher. */
export function stockMovementsFor(
  tx: PostingTransactionInput,
  items: readonly PostingStockItem[],
): StockMovement[] {
  if (!isPostingTransaction(tx)) return [];
  const byId = new Map(items.map((i) => [i.id, i]));
  const sign = STOCK_DIRECTION[tx.typeId];
  const moves: StockMovement[] = [];
  if (sign) {
    for (const line of activeLines(tx)) {
      const item = line.itemId ? byId.get(line.itemId) : undefined;
      if (!item || !isTrackedStockItem(item)) continue;
      // A line with no quantity moves no stock (an old line with none saved counts as 1).
      const qty = Math.max(0, toAmount(line.quantity ?? 1));
      if (qty === 0) continue;
      moves.push({ itemId: item.id, quantity: sign * qty });
    }
  }
  if (tx.typeId === "inventory-adjustments" || tx.typeId === "assemblies") {
    const itemId = tx.details?.itemId;
    if (itemId && byId.has(itemId)) {
      const { deltaQty } = computeStockCount(tx.typeId, tx.details);
      if (deltaQty !== 0) moves.push({ itemId, quantity: deltaQty });
    }
  }
  return moves;
}

/** On-hand quantity per item: opening quantity plus every posted movement. */
export function computeStockOnHand(
  items: readonly PostingStockItem[],
  transactions: readonly PostingTransactionInput[],
): Map<string, number> {
  const onHand = new Map<string, number>();
  for (const item of items) onHand.set(item.id, stockItemOpeningQty(item));
  for (const tx of transactions) {
    for (const move of stockMovementsFor(tx, items)) {
      onHand.set(move.itemId, (onHand.get(move.itemId) ?? 0) + move.quantity);
    }
  }
  return onHand;
}

// ---------------------------------------------------------------------------------------
// IAS 2 cost formulas: FIFO and weighted average
// ---------------------------------------------------------------------------------------

export type CostFormula = "FIFO" | "WAC";

/** The item's IAS 2 cost formula (FIFO unless weighted average is picked). */
export function stockItemCostFormula(item: PostingStockItem): CostFormula {
  return /weighted/i.test(item.details?.costMethod ?? "") ? "WAC" : "FIFO";
}

interface CostLayer {
  qty: number;
  unitCost: number;
}

/**
 * One item's stock at cost. FIFO keeps a layer per receipt and issues the oldest first;
 * weighted average keeps one layer whose cost is re-averaged on every receipt. Selling
 * more than is on hand is costed at the last known unit cost, and the next receipt
 * makes that shortfall good first.
 */
class CostPool {
  private readonly layers: CostLayer[] = [];
  private short = 0;

  constructor(
    private readonly formula: CostFormula,
    private lastCost: number,
  ) {}

  receive(qty: number, unitCost: number): void {
    if (!(qty > 0)) return;
    const cost = Math.max(0, unitCost);
    let q = qty;
    const cover = Math.min(this.short, q);
    this.short -= cover;
    q -= cover;
    this.lastCost = cost;
    if (q <= 0) return;
    const pool = this.layers[0];
    if (this.formula === "WAC" && pool) {
      const value = pool.qty * pool.unitCost + q * cost;
      pool.qty += q;
      pool.unitCost = value / pool.qty;
      this.lastCost = pool.unitCost;
    } else {
      this.layers.push({ qty: q, unitCost: cost });
    }
  }

  /** Cost (naira) of sending `qty` units out. */
  issue(qty: number): number {
    let left = qty;
    let cost = 0;
    while (left > 1e-9 && this.layers.length > 0) {
      const layer = this.layers[0]!;
      const take = Math.min(left, layer.qty);
      cost += take * layer.unitCost;
      layer.qty -= take;
      left -= take;
      this.lastCost = layer.unitCost;
      if (layer.qty <= 1e-9) this.layers.shift();
    }
    if (left > 1e-9) {
      cost += left * this.lastCost;
      this.short += left;
    }
    return cost;
  }

  /** Cost of the next unit out: the oldest layer (FIFO), the average (WAC), else the last cost. */
  unitCost(): number {
    return this.layers[0]?.unitCost ?? this.lastCost;
  }

  qty(): number {
    return this.layers.reduce((s, l) => s + l.qty, 0) - this.short;
  }

  value(): number {
    return this.layers.reduce((s, l) => s + l.qty * l.unitCost, 0) - this.short * this.lastCost;
  }
}

export interface StockPosition {
  readonly qty: number;
  /** Carrying amount at cost (naira). */
  readonly value: number;
  /** Cost of the next unit out. */
  readonly unitCost: number;
}

export interface InventoryCosting {
  /** Per item id: quantity and value after every transaction. */
  readonly positions: ReadonlyMap<string, StockPosition>;
  /**
   * Cost (naira) each transaction moved, keyed `${index}:${lineIndex}` where index is the
   * transaction's position in the list given and lineIndex its active-line index
   * ("count" for stock counts and assemblies).
   */
  readonly costs: ReadonlyMap<string, number>;
}

/**
 * Walk every posted transaction in date order and cost stock movements with each item's
 * IAS 2 formula. The opening quantity is the first layer, at the item's unit cost.
 */
export function runInventoryCosting(
  items: readonly PostingStockItem[],
  transactions: readonly PostingTransactionInput[],
): InventoryCosting {
  const pools = new Map<string, CostPool>();
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const item of items) {
    if (!isTrackedStockItem(item)) continue;
    const pool = new CostPool(stockItemCostFormula(item), stockItemUnitCost(item));
    const qty = stockItemOpeningQty(item);
    if (qty > 0) pool.receive(qty, stockItemUnitCost(item));
    else if (qty < 0) pool.issue(-qty);
    pools.set(item.id, pool);
  }
  const costs = new Map<string, number>();
  const order = transactions
    .map((tx, index) => ({ tx, index }))
    .filter(({ tx }) => isPostingTransaction(tx))
    .sort((a, b) => (a.tx.date < b.tx.date ? -1 : a.tx.date > b.tx.date ? 1 : a.index - b.index));

  for (const { tx, index } of order) {
    const sign = STOCK_DIRECTION[tx.typeId];
    if (sign) {
      activeLines(tx).forEach((line, lineIndex) => {
        const item = line.itemId ? byId.get(line.itemId) : undefined;
        const pool = item ? pools.get(item.id) : undefined;
        if (!item || !pool) return;
        const qty = Math.max(0, toAmount(line.quantity ?? 1));
        if (qty === 0) return;
        const key = `${index}:${lineIndex}`;
        if (sign < 0) {
          costs.set(key, pool.issue(qty));
        } else if (tx.typeId === "credit-memos") {
          // A sales return comes back at the cost it would go out at now.
          const cost = qty * pool.unitCost();
          pool.receive(qty, pool.unitCost());
          costs.set(key, cost);
        } else {
          const cost = lineBaseKobo(line) / 100;
          pool.receive(qty, cost / qty);
          costs.set(key, cost);
        }
      });
    }
    if (tx.typeId === "inventory-adjustments" || tx.typeId === "assemblies") {
      const pool = tx.details?.itemId ? pools.get(tx.details.itemId) : undefined;
      if (!pool) continue;
      const count = computeStockCount(tx.typeId, tx.details);
      if (count.deltaQty > 0) {
        pool.receive(count.deltaQty, count.unitCost);
        costs.set(`${index}:count`, count.value);
      } else if (count.deltaQty < 0) {
        costs.set(`${index}:count`, pool.issue(-count.deltaQty));
      }
    }
  }

  const positions = new Map<string, StockPosition>();
  for (const [id, pool] of pools) {
    positions.set(id, { qty: pool.qty(), value: pool.value(), unitCost: pool.unitCost() });
  }
  return { positions, costs };
}

/**
 * The costs one transaction moves, worked out from the transactions before it. `history`
 * may contain the transaction itself (matched by id); it is costed in its date order.
 */
function costsForTransaction(
  tx: PostingTransactionInput,
  items: readonly PostingStockItem[],
  history: readonly PostingTransactionInput[],
): (lineKey: number | "count") => number | undefined {
  const at = tx.id ? history.findIndex((h) => h.id === tx.id) : -1;
  const list = at >= 0 ? history.map((h, i) => (i === at ? tx : h)) : [...history, tx];
  const index = at >= 0 ? at : list.length - 1;
  const { costs } = runInventoryCosting(items, list);
  return (lineKey) => costs.get(`${index}:${lineKey}`);
}

/** +1 when the line brings stock in, -1 when it sends stock out. */
const STOCK_DIRECTION: Readonly<Record<string, 1 | -1>> = {
  "sales-invoicing": -1,
  "receive-money": -1,
  payments: 1,
  "credit-memos": 1,
  "purchases-receive-inventory": 1,
  bills: 1,
  "write-checks": 1,
  "vendor-credit-memos": -1,
};

// ---------------------------------------------------------------------------------------
// Account resolution by role
// ---------------------------------------------------------------------------------------

type Role =
  | "cash"
  | "bank"
  | "receivable"
  | "payable"
  | "outputVat"
  | "inputVat"
  | "whtPayable"
  | "whtReceivable"
  | "payePayable"
  | "pensionPayable"
  | "nhfPayable"
  | "nsitfPayable"
  | "staffPayable"
  | "salaries"
  | "bankCharges"
  | "revenue"
  | "financeIncome"
  | "salesReturns"
  | "cogs"
  | "expense"
  | "inventory"
  | "rawMaterials"
  | "finishedGoods"
  | "inventoryVariance"
  | "openingEquity";

interface RoleRule {
  /**
   * Preferred codes, current numbering first, then codes older charts used. A code is only taken
   * when the account there really is this kind of account (`match`): since the 2026-12 template
   * renumbering, 1210 is Trade Receivables in a new company but Warehouse Inventory in an older one.
   */
  readonly codes: readonly string[];
  readonly match?: (a: PostingChartAccount) => boolean;
  readonly create: NewAccountSpec;
}

const nameIs = (re: RegExp) => (a: PostingChartAccount) => re.test(a.name);

const ROLE_RULES: Readonly<Record<Role, RoleRule>> = {
  bank: {
    codes: ["1110"],
    match: (a) => a.category === "ASSET" && /bank/i.test(a.name) && !/domiciliary|usd|foreign/i.test(a.name),
    create: { code: "1110", name: "Operating Bank Accounts (NGN)", category: "ASSET", ifrsTag: "CASH_AND_CASH_EQUIVALENTS" },
  },
  cash: {
    codes: ["1105", "1010"],
    match: (a) => a.category === "ASSET" && /cash|petty|till/i.test(a.name) && !/clearing|receivable/i.test(a.name),
    create: { code: "1105", name: "Cash in Hand & Till Float", category: "ASSET", ifrsTag: "CASH_AND_CASH_EQUIVALENTS" },
  },
  receivable: {
    codes: ["1210", "1120"],
    match: (a) =>
      a.category === "ASSET" && /receivable|debtor/i.test(a.name) && !/wht|tax|clearing|pos|psp|grant|pledge|retention/i.test(a.name),
    create: { code: "1210", name: "Trade Accounts Receivable", category: "ASSET", ifrsTag: "TRADE_RECEIVABLES" },
  },
  whtReceivable: {
    codes: ["1220", "1340"],
    match: (a) => a.category === "ASSET" && /wht|withholding/i.test(a.name),
    create: { code: "1220", name: "Withholding Tax Credit Asset", category: "ASSET", ifrsTag: "CURRENT_TAX_ASSETS" },
  },
  inventory: {
    codes: ["1310", "1360", "1340", "1200", "1210", "1230", "1205", "1240"],
    match: (a) => a.category === "ASSET" && /inventor|stock/i.test(a.name),
    create: { code: "1310", name: "Merchandise Inventory (IAS 2)", category: "ASSET", ifrsTag: "INVENTORIES" },
  },
  rawMaterials: {
    codes: ["1320", "1215"],
    match: (a) => a.category === "ASSET" && /raw material|component/i.test(a.name),
    create: { code: "1320", name: "Raw Materials Inventory", category: "ASSET", ifrsTag: "INVENTORIES" },
  },
  finishedGoods: {
    codes: ["1340", "1230"],
    match: (a) => a.category === "ASSET" && /finished goods/i.test(a.name),
    create: { code: "1340", name: "Finished Goods Inventory", category: "ASSET", ifrsTag: "INVENTORIES" },
  },
  payable: {
    codes: ["2110"],
    match: (a) => a.category === "LIABILITY" && /payable/i.test(a.name) && /trade|supplier|account/i.test(a.name),
    create: { code: "2110", name: "Trade Accounts Payable", category: "LIABILITY", ifrsTag: "TRADE_PAYABLES" },
  },
  outputVat: {
    codes: ["2210"],
    match: (a) => a.category === "LIABILITY" && /output vat/i.test(a.name),
    create: { code: "2210", name: "Output VAT Payable (7.5% NRS)", category: "LIABILITY", ifrsTag: "TAX_LIABILITIES" },
  },
  inputVat: {
    codes: ["2215"],
    match: nameIs(/input vat|recoverable.*vat/i),
    create: { code: "2215", name: "Recoverable Input VAT", category: "LIABILITY", ifrsTag: "TAX_LIABILITIES" },
  },
  whtPayable: {
    codes: ["2220"],
    match: (a) => a.category === "LIABILITY" && /wht|withholding/i.test(a.name),
    create: { code: "2220", name: "Withholding Tax Payable (WHT)", category: "LIABILITY", ifrsTag: "TAX_LIABILITIES" },
  },
  payePayable: {
    codes: ["2240"],
    match: (a) => a.category === "LIABILITY" && /paye/i.test(a.name),
    create: { code: "2240", name: "PAYE Tax & PENCOM Deductions", category: "LIABILITY", ifrsTag: "EMPLOYEE_BENEFIT_LIABILITIES" },
  },
  pensionPayable: {
    codes: ["2245"],
    match: (a) => a.category === "LIABILITY" && /pension|pencom/i.test(a.name) && !/paye/i.test(a.name),
    create: { code: "2245", name: "PenCom Pension Contributions Payable", category: "LIABILITY", ifrsTag: "EMPLOYEE_BENEFIT_LIABILITIES" },
  },
  nhfPayable: {
    codes: ["2246"],
    match: (a) => a.category === "LIABILITY" && /nhf|housing fund/i.test(a.name),
    create: { code: "2246", name: "NHF Contributions Payable", category: "LIABILITY", ifrsTag: "EMPLOYEE_BENEFIT_LIABILITIES" },
  },
  nsitfPayable: {
    codes: ["2247"],
    match: (a) => a.category === "LIABILITY" && /nsitf|employees.? compensation/i.test(a.name),
    create: { code: "2247", name: "NSITF Employee Compensation Payable", category: "LIABILITY", ifrsTag: "EMPLOYEE_BENEFIT_LIABILITIES" },
  },
  staffPayable: {
    codes: ["2230"],
    match: (a) => a.category === "LIABILITY" && /staff expense|reimburse/i.test(a.name),
    create: { code: "2230", name: "Staff Expense Claims Payable", category: "LIABILITY", ifrsTag: "OTHER_PAYABLES" },
  },
  openingEquity: {
    codes: ["3900"],
    match: nameIs(/opening balance/i),
    create: { code: "3900", name: "Opening Balance Equity", category: "EQUITY", ifrsTag: "OTHER_RESERVES" },
  },
  revenue: {
    codes: [],
    match: (a) => a.category === "REVENUE" && !/discount|return|finance income|interest/i.test(a.name),
    create: { code: "4010", name: "Sales Revenue", category: "REVENUE", ifrsTag: "REVENUE_FROM_CONTRACTS" },
  },
  financeIncome: {
    codes: ["4090"],
    match: (a) => a.category === "REVENUE" && /finance income|interest/i.test(a.name),
    create: { code: "4090", name: "Finance Charges & Interest Income", category: "REVENUE", ifrsTag: "FINANCE_INCOME" },
  },
  salesReturns: {
    codes: ["4050"],
    match: (a) => a.category === "REVENUE" && /return|discount/i.test(a.name),
    create: { code: "4050", name: "Sales Returns & Allowances", category: "REVENUE", ifrsTag: "REVENUE_FROM_CONTRACTS" },
  },
  cogs: {
    codes: ["5010", "5100"],
    match: (a) => a.category === "EXPENSE" && /cost of goods|cogs|cost of stock|cogm/i.test(a.name),
    create: { code: "5010", name: "Cost of Goods Sold (COGS)", category: "EXPENSE", ifrsTag: "COST_OF_SALES" },
  },
  inventoryVariance: {
    codes: ["5190"],
    match: (a) => a.category === "EXPENSE" && /shrinkage|stock variance|inventory (loss|gain)/i.test(a.name),
    create: { code: "5190", name: "Inventory Shrinkage & Count Variance", category: "EXPENSE", ifrsTag: "COST_OF_SALES" },
  },
  salaries: {
    codes: ["6110"],
    match: (a) => a.category === "EXPENSE" && /salar|payroll|wage/i.test(a.name),
    create: { code: "6110", name: "Payroll & Staff Welfare Expense", category: "EXPENSE", ifrsTag: "EMPLOYEE_BENEFITS" },
  },
  bankCharges: {
    codes: ["6160"],
    match: (a) => a.category === "EXPENSE" && /bank charge|bank fee|payment fee|transaction fee|merchant fee|commission/i.test(a.name),
    create: { code: "6160", name: "Bank Charges & Payment Fees", category: "EXPENSE", ifrsTag: "ADMINISTRATIVE_EXPENSES" },
  },
  expense: {
    codes: [],
    match: (a) =>
      a.category === "EXPENSE" &&
      !/cost of goods|cogs|depreciation|salar|payroll|wage|shrinkage/i.test(a.name),
    create: { code: "6900", name: "General Operating Expenses", category: "EXPENSE", ifrsTag: "ADMINISTRATIVE_EXPENSES" },
  },
};

class AccountResolver {
  private readonly byCode = new Map<string, PostingChartAccount>();
  readonly created: NewAccountSpec[] = [];

  constructor(chart: readonly PostingChartAccount[]) {
    const sorted = [...chart].sort((a, b) => a.code.localeCompare(b.code));
    for (const a of sorted) this.byCode.set(a.code, a);
  }

  has(code: string | null): code is string {
    return code !== null && this.byCode.has(code);
  }

  category(code: string): AccountCategory | undefined {
    return this.byCode.get(code)?.category;
  }

  isControlOnly(code: string): boolean {
    return this.byCode.get(code)?.controlOnly === true;
  }

  name(code: string): string {
    return this.byCode.get(code)?.name ?? "";
  }

  /** The account this company uses for a role, without adding one. */
  find(role: Role): string | null {
    const rule = ROLE_RULES[role];
    for (const code of rule.codes) {
      const a = this.byCode.get(code);
      if (a && (!rule.match || rule.match(a))) return code;
    }
    if (rule.match) {
      for (const a of this.byCode.values()) if (rule.match(a)) return a.code;
    }
    return null;
  }

  role(role: Role): string {
    const rule = ROLE_RULES[role];
    const found = this.find(role);
    if (found) return found;
    // Not in this company's chart: add the standard account (once).
    let code = rule.create.code;
    while (this.byCode.has(code)) code = String(Number(code) + 1);
    const spec = { ...rule.create, code };
    this.byCode.set(code, spec);
    this.created.push(spec);
    return code;
  }

  /** The line's own account when it is in the chart (and of an allowed kind), else the role. */
  lineOr(line: PostingLineInput, role: Role, allowed?: readonly AccountCategory[]): string {
    const code = parseAccountCode(line.accountCode);
    if (this.has(code)) {
      const cat = this.category(code);
      if (!allowed || (cat && allowed.includes(cat))) return code;
    }
    return this.role(role);
  }
}

// ---------------------------------------------------------------------------------------
// Journal builder
// ---------------------------------------------------------------------------------------

class JournalBuilder {
  private readonly lines: PlannedLine[] = [];
  debit(accountCode: string, kobo: number, memo: string): void {
    if (kobo > 0) this.lines.push({ accountCode, debitKobo: kobo, creditKobo: 0, memo });
    else if (kobo < 0) this.credit(accountCode, -kobo, memo);
  }
  credit(accountCode: string, kobo: number, memo: string): void {
    if (kobo > 0) this.lines.push({ accountCode, debitKobo: 0, creditKobo: kobo, memo });
    else if (kobo < 0) this.debit(accountCode, -kobo, memo);
  }
  totals(): { debit: number; credit: number } {
    let debit = 0;
    let credit = 0;
    for (const l of this.lines) {
      debit += l.debitKobo;
      credit += l.creditKobo;
    }
    return { debit, credit };
  }
  /** Merge lines that hit the same account on the same side with the same memo. */
  build(): PlannedLine[] {
    const merged = new Map<string, PlannedLine>();
    for (const l of this.lines) {
      const key = `${l.accountCode}|${l.debitKobo > 0 ? "D" : "C"}|${l.memo}`;
      const prev = merged.get(key);
      merged.set(
        key,
        prev
          ? { ...prev, debitKobo: prev.debitKobo + l.debitKobo, creditKobo: prev.creditKobo + l.creditKobo }
          : l,
      );
    }
    return [...merged.values()];
  }
}

const SETTLEMENT_TYPES: ReadonlySet<string> = new Set([
  "receive-money",
  "select-for-deposit",
  "select-for-purchase-orders",
  "select-for-payment",
  "payments",
  "select-for-payroll",
]);

/** Receipts and payments can carry direct items (a cash sale / purchase, no invoice). */
const DIRECT_ITEM_TYPES: ReadonlySet<string> = new Set(["receive-money", "payments"]);

function isDirectItem(tx: Pick<PostingTransactionInput, "typeId">, line: PostingLineInput): boolean {
  return DIRECT_ITEM_TYPES.has(tx.typeId) && line.entryKind === "manual-item";
}

/**
 * How much of a receipt / payment settles invoices or bills (naira). Direct items are
 * cash sales / purchases and never touch receivables or payables.
 */
export function settledDocumentsAmount(tx: PostingTransactionInput): number {
  let kobo = 0;
  for (const line of activeLines(tx)) if (!isDirectItem(tx, line)) kobo += lineBaseKobo(line);
  return kobo / 100;
}

/** Lines that count: settlement screens only count ticked or manually added lines. */
function activeLines(tx: PostingTransactionInput): PostingLineInput[] {
  let lines = tx.lineItems ?? [];
  const total = toAmount(tx.amountNgn ?? 0);
  if (lines.length === 0 && total > 0) {
    lines = [{ description: tx.reference, quantity: 1, unitPriceNgn: total - toAmount(tx.vatAmountNgn ?? 0) }];
  }
  if (!SETTLEMENT_TYPES.has(tx.typeId)) return [...lines];
  return lines.filter((l) => l.entryKind === "manual-item" || l.selected !== false);
}

function lineBaseKobo(line: PostingLineInput): number {
  const qty = line.quantity === undefined ? 1 : toAmount(line.quantity);
  return toKobo((qty || 0) * toAmount(line.unitPriceNgn ?? 0));
}

function vatEnabled(tx: PostingTransactionInput): boolean {
  if (typeof tx.vatEnabled === "boolean") return tx.vatEnabled;
  return toAmount(tx.vatAmountNgn ?? 0) > 0;
}

/**
 * Types whose documents carry 7.5% VAT. On receipts and payments VAT applies to direct
 * items only: linked invoices / bills already carried theirs. Must match `supportsVat` in
 * transaction-editor-schemas.ts (a test checks this).
 */
export const VAT_TYPES: ReadonlySet<string> = new Set([
  "quotes-sales-orders",
  "sales-invoicing",
  "invoice-time-expenses",
  "receive-money",
  "payments",
  "credit-memos",
  "purchase-orders",
  "purchases-receive-inventory",
  "bills",
  "write-checks",
  "vendor-credit-memos",
]);

/**
 * Types where withholding tax can be deducted: on the document (invoice / bill / cheque)
 * or when the money changes hands (receipt / payment). Must match `supportsWht` in
 * transaction-editor-schemas.ts (a test checks this).
 */
export const WHT_TYPES: ReadonlySet<string> = new Set([
  "sales-invoicing",
  "invoice-time-expenses",
  "receive-money",
  "purchases-receive-inventory",
  "bills",
  "payments",
  "write-checks",
]);

function whtRatioOf(line: PostingLineInput): number {
  const r = line.whtBaseRatio;
  if (typeof r !== "number" || !Number.isFinite(r)) return 1;
  return Math.min(1, Math.max(0, r));
}

interface LineTotals {
  readonly subtotal: number;
  readonly vat: number;
  readonly wht: number;
}

/** Subtotal, VAT and WHT in kobo, with the same rules the editor shows the user. */
function lineTotals(tx: PostingTransactionInput, lines: readonly PostingLineInput[]): LineTotals {
  let subtotal = 0;
  let taxable = 0;
  let whtBase = 0;
  const vatOn = VAT_TYPES.has(tx.typeId) && vatEnabled(tx);
  for (const line of lines) {
    const base = lineBaseKobo(line);
    subtotal += base;
    // Linked invoices / bills already carried their VAT; only direct items add VAT here.
    const settlesDocument = SETTLEMENT_TYPES.has(tx.typeId) && !isDirectItem(tx, line);
    if (vatOn && line.vatApplicable !== false && !settlesDocument) taxable += base;
    // WHT is on the amount before VAT: a settled invoice's VAT share (and any WHT it already
    // deducted) is left out through the line's ratio.
    whtBase += settlesDocument ? base * whtRatioOf(line) : base;
  }
  const vat = Math.round(taxable * 0.075);
  const rate = WHT_TYPES.has(tx.typeId) ? toAmount(tx.whtRatePct ?? 0) : 0;
  const wht = rate > 0 ? Math.round(whtBase * (rate / 100)) : 0;
  return { subtotal, vat, wht };
}

export interface RecordTotals {
  readonly subtotal: number;
  readonly vatAmount: number;
  readonly whtAmount: number;
  /** What the record is worth: subtotal + VAT (WHT is shown separately). */
  readonly grandTotal: number;
  /** General journals only: debits equal credits and are above zero. */
  readonly isBalanced: boolean;
}

/**
 * The totals a Transactions Hub record shows in the editor and saves as `amountNgn` /
 * `vatAmountNgn` / `whtAmountNgn`. The ledger posts from the same rules, so the reports
 * that read saved records agree with the books.
 */
export function computeRecordTotals(tx: PostingTransactionInput): RecordTotals {
  if (tx.typeId === "payroll-entry") {
    const { gross } = computePayslip(tx.details);
    return { subtotal: gross, vatAmount: 0, whtAmount: 0, grandTotal: gross, isBalanced: true };
  }
  if (tx.typeId === "inventory-adjustments" || tx.typeId === "assemblies") {
    const { value } = computeStockCount(tx.typeId, tx.details);
    return { subtotal: value, vatAmount: 0, whtAmount: 0, grandTotal: value, isBalanced: true };
  }
  if (tx.typeId === "general-journal") {
    let dr = 0;
    let cr = 0;
    for (const l of tx.lineItems ?? []) {
      dr += toKobo(toAmount(l.debitNgn ?? 0));
      cr += toKobo(toAmount(l.creditNgn ?? 0));
    }
    return { subtotal: dr / 100, vatAmount: 0, whtAmount: 0, grandTotal: dr / 100, isBalanced: dr === cr && dr > 0 };
  }
  const t = lineTotals(tx, activeLines({ ...tx, amountNgn: 0 }));
  return {
    subtotal: t.subtotal / 100,
    vatAmount: t.vat / 100,
    whtAmount: t.wht / 100,
    grandTotal: (t.subtotal + t.vat) / 100,
    isBalanced: true,
  };
}

export interface BuildPostingOptions {
  readonly chart: readonly PostingChartAccount[];
  readonly stockItems?: readonly PostingStockItem[];
  /**
   * Every saved transaction, so stock leaving is costed with each item's IAS 2 formula
   * (FIFO or weighted average) from the purchases before it. Without it, the opening
   * layer at the item's unit cost is all there is.
   */
  readonly history?: readonly PostingTransactionInput[];
  /**
   * The receivable (or payable) account an invoice (or bill) was posted to, by its record id.
   * A receipt clears the same account the invoice raised, even after the chart was renumbered.
   */
  readonly documentControlAccount?: (txId: string, side: "receivable" | "payable") => string | undefined;
}

/**
 * Turn one Transactions Hub record into a balanced journal (or explain why it does not post).
 */
export function buildPostingPlan(tx: PostingTransactionInput, options: BuildPostingOptions): PostingPlan {
  const items = options.stockItems ?? [];
  const stockMovements = stockMovementsFor(tx, items);
  if (NON_POSTING_TYPES.has(tx.typeId)) {
    return { kind: "skip", reason: "This document type does not post to the ledger.", stockMovements };
  }
  if (NON_POSTING_STATUSES.has(tx.status ?? "Posted")) {
    return { kind: "skip", reason: `${tx.status} records are not posted to the ledger.`, stockMovements };
  }

  const acc = new AccountResolver(options.chart);
  const j = new JournalBuilder();
  const ref = tx.reference || "TX";
  const party = tx.counterparty?.trim() || "General";
  const lines = activeLines(tx);
  const itemsById = new Map(items.map((i) => [i.id, i]));
  const stockItemFor = (line: PostingLineInput): PostingStockItem | undefined => {
    const item = line.itemId ? itemsById.get(line.itemId) : undefined;
    return item && isTrackedStockItem(item) ? item : undefined;
  };
  const itemAccount = (item: PostingStockItem, key: string, role: Role): string => {
    const code = parseAccountCode(item.details?.[key]);
    return acc.has(code) ? code : acc.role(role);
  };
  const lineQty = (line: PostingLineInput) => Math.max(0, toAmount(line.quantity ?? 1));
  const movedCost = costsForTransaction(tx, items, options.history ?? []);
  /** IAS 2 cost (kobo) of the stock a line moves. */
  const lineCost = (lineIndex: number, line: PostingLineInput, item: PostingStockItem): number =>
    toKobo(movedCost(lineIndex) ?? lineQty(line) * stockItemUnitCost(item));
  /** The receivable / payable a settlement line clears: the one its invoice / bill raised. */
  const controlAccount = (line: PostingLineInput, side: "receivable" | "payable"): string => {
    const code = line.linkedTxId ? options.documentControlAccount?.(line.linkedTxId, side) : undefined;
    return code && acc.has(code) ? code : acc.role(side);
  };
  /** The bank, till or clearing account the money went into (chosen on the receipt). */
  const depositAccount = (): string => {
    const code = parseAccountCode(tx.details?.depositAccountCode);
    return acc.has(code) && acc.category(code) === "ASSET" ? code : acc.role("bank");
  };

  switch (tx.typeId) {
    // ---- Money in ------------------------------------------------------------------
    case "sales-invoicing":
    case "invoice-time-expenses":
    case "finance-charge": {
      const t = lineTotals(tx, lines);
      const defaultRole: Role = tx.typeId === "finance-charge" ? "financeIncome" : "revenue";
      for (const [lineIndex, line] of lines.entries()) {
        j.credit(acc.lineOr(line, defaultRole, ["REVENUE"]), lineBaseKobo(line), `Sales - ${ref} (${party})`);
        const item = stockItemFor(line);
        const cost = item ? lineCost(lineIndex, line, item) : 0;
        if (item && cost > 0) {
          j.debit(itemAccount(item, "glCogsAcct", "cogs"), cost, `Cost of sales - ${item.name} (${ref})`);
          j.credit(itemAccount(item, "glInventoryAcct", "inventory"), cost, `Stock issued - ${item.name} (${ref})`);
        }
      }
      j.credit(acc.role("outputVat"), t.vat, `Output VAT 7.5% - ${ref}`);
      j.debit(acc.role("receivable"), t.subtotal + t.vat - t.wht, `Receivable - ${ref} (${party})`);
      j.debit(acc.role("whtReceivable"), t.wht, `WHT deducted by customer - ${ref}`);
      break;
    }
    case "receive-money": {
      // Linked invoices settle the receivable. Direct items ("no invoice needed") are a
      // cash sale: revenue, output VAT and, for stock items, cost of sales. The customer
      // may withhold tax: less cash arrives and the WHT certificate is a tax credit.
      // Bank / Paystack charges taken out of the money are an expense, not less income.
      const t = lineTotals(tx, lines);
      for (const [lineIndex, line] of lines.entries()) {
        if (!isDirectItem(tx, line)) {
          const memo = line.linkedTxId
            ? `Customer payment - ${ref} (${party})`
            : `Customer credit (on account) - ${ref} (${party})`;
          j.credit(controlAccount(line, "receivable"), lineBaseKobo(line), memo);
          continue;
        }
        j.credit(acc.lineOr(line, "revenue", ["REVENUE"]), lineBaseKobo(line), `Cash sale - ${ref} (${party})`);
        const item = stockItemFor(line);
        const cost = item ? lineCost(lineIndex, line, item) : 0;
        if (item && cost > 0) {
          j.debit(itemAccount(item, "glCogsAcct", "cogs"), cost, `Cost of sales - ${item.name} (${ref})`);
          j.credit(itemAccount(item, "glInventoryAcct", "inventory"), cost, `Stock issued - ${item.name} (${ref})`);
        }
      }
      j.credit(acc.role("outputVat"), t.vat, `Output VAT 7.5% - ${ref}`);
      const received = t.subtotal + t.vat - t.wht;
      const charges = Math.min(Math.max(0, toKobo(toAmount(tx.details?.bankChargesNgn ?? 0))), Math.max(0, received));
      j.debit(depositAccount(), received - charges, `Receipt - ${ref} from ${party}`);
      j.debit(acc.role("bankCharges"), charges, `Bank / payment charges - ${ref}`);
      j.debit(acc.role("whtReceivable"), t.wht, `WHT deducted by customer - ${ref}`);
      break;
    }
    case "credit-memos": {
      const t = lineTotals(tx, lines);
      for (const [lineIndex, line] of lines.entries()) {
        j.debit(acc.lineOr(line, "salesReturns", ["REVENUE"]), lineBaseKobo(line), `Sales return - ${ref} (${party})`);
        const item = stockItemFor(line);
        const cost = item ? lineCost(lineIndex, line, item) : 0;
        if (item && cost > 0) {
          j.debit(itemAccount(item, "glInventoryAcct", "inventory"), cost, `Stock returned - ${item.name} (${ref})`);
          j.credit(itemAccount(item, "glCogsAcct", "cogs"), cost, `Cost of sales reversed - ${item.name} (${ref})`);
        }
      }
      j.debit(acc.role("outputVat"), t.vat, `Output VAT reversed - ${ref}`);
      j.credit(acc.role("receivable"), t.subtotal + t.vat, `Credit to customer - ${ref} (${party})`);
      break;
    }

    // ---- Money out -----------------------------------------------------------------
    case "purchases-receive-inventory":
    case "bills":
    case "write-checks": {
      const t = lineTotals(tx, lines);
      for (const line of lines) {
        const item = stockItemFor(line);
        const code =
          tx.typeId === "purchases-receive-inventory"
            ? item
              ? itemAccount(item, "glInventoryAcct", "inventory")
              : acc.lineOr(line, "inventory", ["ASSET"])
            : item
              ? itemAccount(item, "glInventoryAcct", "inventory")
              : acc.lineOr(line, "expense", ["EXPENSE", "ASSET"]);
        j.debit(code, lineBaseKobo(line), `Purchase - ${ref} from ${party}`);
      }
      j.debit(acc.role("inputVat"), t.vat, `Input VAT 7.5% - ${ref}`);
      const creditRole: Role = tx.typeId === "write-checks" ? "bank" : "payable";
      j.credit(acc.role(creditRole), t.subtotal + t.vat - t.wht, `${creditRole === "bank" ? "Cheque" : "Payable"} - ${ref} to ${party}`);
      j.credit(acc.role("whtPayable"), t.wht, `WHT withheld - ${ref}`);
      break;
    }
    case "payments":
    case "select-for-payment": {
      // Linked bills settle the payable. Direct items ("no bill needed") are a cash
      // purchase: the expense or stock account, plus recoverable input VAT. WHT withheld
      // at payment: the supplier is paid less and we owe the difference to NRS.
      const t = lineTotals(tx, lines);
      for (const line of lines) {
        if (!isDirectItem(tx, line)) {
          j.debit(controlAccount(line, "payable"), lineBaseKobo(line), `Supplier payment - ${ref} to ${party}`);
          continue;
        }
        const item = stockItemFor(line);
        const code = item
          ? itemAccount(item, "glInventoryAcct", "inventory")
          : acc.lineOr(line, "expense", ["EXPENSE", "ASSET"]);
        j.debit(code, lineBaseKobo(line), `Cash purchase - ${ref} from ${party}`);
      }
      j.debit(acc.role("inputVat"), t.vat, `Input VAT 7.5% - ${ref}`);
      j.credit(acc.role("bank"), t.subtotal + t.vat - t.wht, `Bank payment - ${ref} to ${party}`);
      j.credit(acc.role("whtPayable"), t.wht, `WHT withheld - ${ref}`);
      break;
    }
    case "vendor-credit-memos": {
      const t = lineTotals(tx, lines);
      for (const line of lines) {
        const item = stockItemFor(line);
        const code = item
          ? itemAccount(item, "glInventoryAcct", "inventory")
          : acc.lineOr(line, "expense", ["EXPENSE", "ASSET"]);
        j.credit(code, lineBaseKobo(line), `Supplier credit - ${ref} (${party})`);
      }
      j.credit(acc.role("inputVat"), t.vat, `Input VAT reversed - ${ref}`);
      j.debit(acc.role("payable"), t.subtotal + t.vat, `Supplier credit - ${ref} (${party})`);
      break;
    }

    // ---- Banking -------------------------------------------------------------------
    case "account-register": {
      const isDeposit = !/withdraw|decrease/i.test(tx.details?.entryDirection ?? "Deposit");
      const bank = acc.role("bank");
      for (const line of lines) {
        const other = acc.lineOr(line, isDeposit ? "revenue" : "expense");
        const amt = lineBaseKobo(line);
        const memo = `${isDeposit ? "Deposit" : "Withdrawal"} - ${ref} (${party})`;
        if (other === bank) continue;
        if (isDeposit) {
          j.debit(bank, amt, memo);
          j.credit(other, amt, memo);
        } else {
          j.debit(other, amt, memo);
          j.credit(bank, amt, memo);
        }
      }
      break;
    }
    case "void-checks": {
      const t = lineTotals(tx, lines);
      j.debit(acc.role("bank"), t.subtotal, `Voided cheque - ${ref} (${party})`);
      j.credit(acc.role("payable"), t.subtotal, `Voided cheque reinstates payable - ${ref}`);
      break;
    }

    // ---- Time & payroll ------------------------------------------------------------
    case "time-expense": {
      const t = lineTotals(tx, lines);
      for (const line of lines) {
        j.debit(acc.lineOr(line, "expense", ["EXPENSE"]), lineBaseKobo(line), `Staff expense - ${ref} (${party})`);
      }
      j.credit(acc.role("staffPayable"), t.subtotal, `Owed to staff - ${ref} (${party})`);
      break;
    }
    case "payroll-entry": {
      const slip = computePayslip(tx.details);
      if (slip.gross <= 0) return { kind: "error", message: "Gross pay must be more than ₦0." };
      if (slip.netPay < 0) {
        return { kind: "error", message: "Deductions (pension, NHF and PAYE) are larger than gross pay." };
      }
      const memo = `Payroll - ${ref} (${party})`;
      // Accounts picked in Payroll Defaults travel on the payslip; one no longer in the chart falls back.
      const ruleAccount = (key: string, role: Role): string => {
        const code = parseAccountCode(tx.details?.[key]);
        return acc.has(code) ? code : acc.role(role);
      };
      const salaries = acc.role("salaries");
      const pensionExpense = ruleAccount("pensionExpenseAccount", "salaries");
      const r = slip.rates;
      if (pensionExpense === salaries) {
        j.debit(salaries, toKobo(slip.gross + slip.employerPension), `${memo}: gross pay + employer pension`);
      } else {
        j.debit(salaries, toKobo(slip.gross), `${memo}: gross pay`);
        j.debit(pensionExpense, toKobo(slip.employerPension), `${memo}: employer pension ${r.pensionEmployer}%`);
      }
      if (slip.nsitf > 0) {
        j.debit(ruleAccount("nsitfExpenseAccount", "salaries"), toKobo(slip.nsitf), `${memo}: NSITF ${r.nsitf}% (employer)`);
        j.credit(ruleAccount("nsitfPayableAccount", "nsitfPayable"), toKobo(slip.nsitf), `${memo}: NSITF ${r.nsitf}%`);
      }
      j.credit(ruleAccount("payePayableAccount", "payePayable"), toKobo(slip.paye), `${memo}: PAYE withheld`);
      j.credit(
        ruleAccount("pensionPayableAccount", "pensionPayable"),
        toKobo(slip.employeePension + slip.employerPension),
        `${memo}: PenCom ${r.pensionEmployee}% + ${r.pensionEmployer}%`,
      );
      j.credit(ruleAccount("nhfPayableAccount", "nhfPayable"), toKobo(slip.nhf), `${memo}: NHF ${r.nhf}%`);
      j.credit(acc.role("bank"), toKobo(slip.netPay), `${memo}: net pay`);
      break;
    }
    case "select-for-payroll": {
      // A batch of staff with their net pay: pay salaries straight from the bank.
      const t = lineTotals(tx, lines);
      j.debit(acc.role("salaries"), t.subtotal, `Payroll batch - ${ref}`);
      j.credit(acc.role("bank"), t.subtotal, `Payroll batch paid - ${ref}`);
      break;
    }

    // ---- Ledger & stock ------------------------------------------------------------
    case "general-journal": {
      for (const [i, line] of lines.entries()) {
        const code = parseAccountCode(line.accountCode);
        const dr = toKobo(toAmount(line.debitNgn ?? 0));
        const cr = toKobo(toAmount(line.creditNgn ?? 0));
        if (dr === 0 && cr === 0) continue;
        if (!acc.has(code)) {
          return {
            kind: "error",
            message: `Line ${i + 1}: account '${line.accountCode ?? ""}' is not in your chart of accounts.`,
          };
        }
        if (acc.isControlOnly(code)) {
          return {
            kind: "error",
            message: `Line ${i + 1}: ${code} ${acc.name(code)} is a control account. Post to it through invoices, bills, payments or stock documents, not a General Journal.`,
          };
        }
        const memo = line.description?.trim() || `${party} - ${ref}`;
        j.debit(code, dr, memo);
        j.credit(code, cr, memo);
      }
      break;
    }
    case "inventory-adjustments": {
      const count = computeStockCount(tx.typeId, tx.details);
      const item = tx.details?.itemId ? itemsById.get(tx.details.itemId) : undefined;
      const inv = item ? itemAccount(item, "glInventoryAcct", "inventory") : acc.role("inventory");
      // A shortage leaves at the item's IAS 2 cost; a gain comes in at the counted unit cost.
      const value = toKobo(count.deltaQty < 0 ? (movedCost("count") ?? count.value) : count.value);
      const memo = `Stock count ${count.deltaQty < 0 ? "shortage" : "gain"} - ${ref} (${party})`;
      if (count.deltaQty < 0) {
        j.debit(acc.role("inventoryVariance"), value, memo);
        j.credit(inv, value, memo);
      } else {
        j.debit(inv, value, memo);
        j.credit(acc.role("inventoryVariance"), value, memo);
      }
      break;
    }
    case "assemblies": {
      const count = computeStockCount(tx.typeId, tx.details);
      const fg = acc.role("finishedGoods");
      const rm = acc.role("rawMaterials");
      const value = toKobo(count.value);
      j.debit(fg, value, `Assembly built - ${ref} (${party})`);
      j.credit(rm, value, `Components used - ${ref} (${party})`);
      break;
    }

    default:
      return { kind: "error", message: `Unknown transaction type '${tx.typeId}'.` };
  }

  const built = j.build();
  const { debit, credit } = j.totals();
  if (debit <= 0) {
    return { kind: "error", message: "Enter an amount greater than ₦0 before posting." };
  }
  if (debit !== credit) {
    return {
      kind: "error",
      message: `Journal is out of balance: debits ${koboToDecimalString(debit)} vs credits ${koboToDecimalString(credit)}.`,
    };
  }
  return { kind: "post", lines: built, newAccounts: acc.created, stockMovements };
}

// ---------------------------------------------------------------------------------------
// Editor helpers
// ---------------------------------------------------------------------------------------

/** Map an Admin IFRS element ("Assets — Current", "Revenue", …) to a ledger category. */
export function categoryFromIfrsElement(element: string): AccountCategory | null {
  if (element.startsWith("Assets")) return "ASSET";
  if (element.startsWith("Liabilities")) return "LIABILITY";
  if (element.startsWith("Equity")) return "EQUITY";
  if (element.startsWith("Revenue")) return "REVENUE";
  if (element.startsWith("Expenses")) return "EXPENSE";
  return null;
}

const LINE_ROLE_BY_TYPE: Readonly<Record<string, Role>> = {
  "quotes-sales-orders": "revenue",
  "sales-invoicing": "revenue",
  "invoice-time-expenses": "revenue",
  "finance-charge": "financeIncome",
  "credit-memos": "salesReturns",
  "select-for-purchase-orders": "inventory",
  "purchase-orders": "inventory",
  "purchases-receive-inventory": "inventory",
  bills: "expense",
  "write-checks": "expense",
  "vendor-credit-memos": "expense",
  "time-expense": "expense",
  "account-register": "revenue",
  "receive-money": "revenue",
  payments: "expense",
};

/** Whether an account is a trade receivable / payable control account. */
export function isControlAccountFor(side: "receivable" | "payable", account: PostingChartAccount): boolean {
  return ROLE_RULES[side].match?.(account) ?? false;
}

/** The account a new line of this transaction type should start on, if the chart has one. */
export function suggestLineAccountCode(
  typeId: string,
  chart: readonly PostingChartAccount[],
): string | null {
  const role = LINE_ROLE_BY_TYPE[typeId];
  return role ? new AccountResolver(chart).find(role) : null;
}

// ---------------------------------------------------------------------------------------
// Cash movement (what actually went in or out of bank / cash)
// ---------------------------------------------------------------------------------------

/** Receipts, and voided cheques (the money goes back into the bank). */
const CASH_IN_TYPES: ReadonlySet<string> = new Set(["receive-money", "void-checks"]);
const CASH_OUT_TYPES: ReadonlySet<string> = new Set([
  "payments",
  "select-for-payment",
  "write-checks",
  "payroll-entry",
  "select-for-payroll",
]);

/**
 * Cash a posted record moved: receipts are money in; supplier payments, cheques and pay
 * runs are money out. Invoices and bills are not cash until they are paid, so counting
 * them as well would double-count every settled sale or purchase.
 */
export function cashMovement(
  tx: Pick<PostingTransactionInput, "typeId" | "status" | "details"> & {
    readonly amountNgn?: number;
    readonly whtAmountNgn?: number;
  },
): { readonly inNgn: number; readonly outNgn: number } {
  if (!isPostingTransaction(tx)) return { inNgn: 0, outNgn: 0 };
  // Withheld tax never moves through the bank: the cash is the total less WHT.
  const wht = WHT_TYPES.has(tx.typeId) ? toAmount(tx.whtAmountNgn ?? 0) : 0;
  const amount = toAmount(tx.amountNgn ?? 0) - wht;
  if (tx.typeId === "payroll-entry") {
    return { inNgn: 0, outNgn: Math.max(0, computePayslip(tx.details).netPay) };
  }
  if (tx.typeId === "account-register") {
    const isDeposit = !/withdraw|decrease/i.test(tx.details?.entryDirection ?? "Deposit");
    return isDeposit ? { inNgn: amount, outNgn: 0 } : { inNgn: 0, outNgn: amount };
  }
  if (tx.typeId === "receive-money") {
    // Bank / Paystack charges never reach the account either.
    const charges = Math.min(toAmount(tx.details?.bankChargesNgn ?? 0), Math.max(0, amount));
    return { inNgn: amount - charges, outNgn: 0 };
  }
  if (CASH_IN_TYPES.has(tx.typeId)) return { inNgn: amount, outNgn: 0 };
  if (CASH_OUT_TYPES.has(tx.typeId)) return { inNgn: 0, outNgn: amount };
  return { inNgn: 0, outNgn: 0 };
}
