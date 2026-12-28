/**
 * Double-entry posting rules for every Transactions Hub record type.
 *
 * Pure and isomorphic: the server uses it to build journal vouchers, and the browser uses
 * the shared payroll / stock helpers so the editor, the ledger and the reports agree.
 *
 * Amounts are handled in integer kobo (1 NGN = 100 kobo).
 */
import type { AccountCategory } from "@/types/ledger";
import {
  GOODS_RECEIPT_TYPE,
  allocateByValue,
  isGoodsReceiptLineAccount,
  landedCostKobo,
  receiptCarriesTax,
  receiptSettlementOf,
} from "@/lib/goods-receipt-posting";
import { isWhtDoubled, lineWhtRate, whtKobo, type WhtBaseLine } from "@/lib/wht-rules";
import { isJournalAwaitingApproval, journalPostingProblem } from "@/lib/journal-posting";
import { STAFF_CLAIM_KIND, isTicketAwaitingApproval, ticketHasMoneyLines, ticketPaidBy } from "@/lib/staff-ticket-posting";
import {
  isPayrollAwaitingApproval,
  payrollBatchProblem,
  payrollTotals,
  staffPayLines,
  type PayrollLinePay,
} from "@/lib/payroll-batch-posting";
import {
  countDelta,
  isStockCountAwaitingApproval,
  isStockCountSheet,
  stockCountReason,
  type StockLineCount,
} from "@/lib/stock-count-posting";
import {
  BUILD_FINISHED_KEY,
  apartShares,
  buildPartKey,
  buildQuantity,
  buildSequence,
  isBuildAwaitingApproval,
  isBuildSheet,
  isTakingApart,
  lostKobo,
  partTotal,
  type BuildLine,
} from "@/lib/build-posting";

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
  /** Credit memos: false when the goods on this line are not coming back into stock. */
  readonly returnToStock?: boolean;
  /** Bills: this line's own WHT rate (e.g. 5% services on a 2% goods bill); else the document's. */
  readonly whtRatePct?: number;
  /** Payment runs: the supplier whose bill this line pays (one bank payment per supplier). */
  readonly supplier?: string;
  /** Payroll batches: the staff member paid on this line and how their pay was worked out. */
  readonly pay?: PayrollLinePay;
  /** Stock counts: what was counted for this line's item, and what it posts (stock-count-posting.ts). */
  readonly count?: StockLineCount;
  /** Builds: the part used, or the labour or other cost added, on this line (build-posting.ts). */
  readonly build?: BuildLine;
  /** Journals: the job (and phase) this line belongs to. */
  readonly jobId?: string;
  readonly jobPhaseId?: string;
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
  /** How it was paid; on a credit memo, how the credit is given (creditMemoKind). */
  readonly paymentMethod?: string;
  /** Saved records: already in the books. */
  readonly isPostedToLedger?: boolean;
}

export interface PostingChartAccount {
  readonly code: string;
  readonly name: string;
  readonly category: AccountCategory;
  /** Subledger control account (receivables, payables, stock): no manual journal lines. */
  readonly controlOnly?: boolean;
  /** Receivables, payables and stock take no journals unless Admin allows it on the account. */
  readonly journalsAllowed?: boolean;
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
  "account-reconciliation",
  "write-letters",
  "action-items",
  "system-tasks",
]);

/** Statuses that are not (yet) accounting events. */
const NON_POSTING_STATUSES: ReadonlySet<string> = new Set(["Draft", "Voided"]);

/** The account cash, cheques and POS takings wait in until they are banked (created when first used). */
export const UNDEPOSITED_FUNDS_CODE = "1108";

/**
 * Bank deposits saved before deposits posted (no destination bank account recorded) stay as
 * history: they never reached the books, so they are not counted now either.
 */
export function isLegacyDeposit(tx: Pick<PostingTransactionInput, "typeId" | "details">): boolean {
  return tx.typeId === "select-for-deposit" && !parseAccountCode(tx.details?.depositAccountCode);
}

/**
 * A supplier payment run that is waiting for approval or scheduled for a later date: no money
 * has left the bank yet, so it is not in the books until it is marked paid (payment-run-rules.ts).
 * Older runs saved as Pending without a stage keep posting as they always did.
 */
export function isUnpaidPaymentRun(tx: Pick<PostingTransactionInput, "typeId" | "status" | "details">): boolean {
  const stage = tx.details?.runStage;
  return (
    tx.typeId === "select-for-payment" &&
    tx.status === "Pending" &&
    (stage === "awaiting-approval" || stage === "scheduled")
  );
}

/**
 * A supplier payment above the preparer's approval limit, waiting for someone whose limit covers
 * it (supplier-payment-rules.ts): no money has left the bank yet, so it is not in the books.
 */
export function isPaymentAwaitingApproval(tx: Pick<PostingTransactionInput, "typeId" | "status" | "details">): boolean {
  return tx.typeId === "payments" && tx.status === "Pending" && tx.details?.approvalStage === "awaiting-approval";
}

/**
 * A void of one cheque already in the books (Void Checks with the cheque picked): posting it
 * takes the cheque's own entry out (the server reverses the cheque's voucher on the void date)
 * and the cheque is marked Voided, so the void itself posts nothing (cheque-void-rules.ts).
 * Older voids saved without a cheque still post the bank back up against Trade Payables.
 */
export function isLinkedChequeVoid(tx: Pick<PostingTransactionInput, "typeId" | "details">): boolean {
  return tx.typeId === "void-checks" && Boolean(tx.details?.originalTxId?.trim());
}

export function isPostingTransaction(tx: Pick<PostingTransactionInput, "typeId" | "status" | "details">): boolean {
  return (
    !NON_POSTING_TYPES.has(tx.typeId) &&
    !isLinkedChequeVoid(tx) &&
    !isLegacyDeposit(tx) &&
    !NON_POSTING_STATUSES.has(tx.status ?? "Posted") &&
    !isUnpaidPaymentRun(tx) &&
    !isPaymentAwaitingApproval(tx) &&
    !isTicketAwaitingApproval(tx) &&
    !isPayrollAwaitingApproval(tx) &&
    !isJournalAwaitingApproval(tx) &&
    !isStockCountAwaitingApproval(tx) &&
    !isBuildAwaitingApproval(tx)
  );
}

// ---------------------------------------------------------------------------------------
// Customer credit memos (credit notes)
// ---------------------------------------------------------------------------------------

/**
 * How a credit memo gives the credit:
 * - "reduce": it comes off what the customer owes (receivables);
 * - "refund": the money is paid back now from a bank account;
 * - "refund-credit": credit already on their account is paid back (no goods or VAT).
 */
export type CreditMemoKind = "reduce" | "refund" | "refund-credit";

export const CREDIT_MEMO_METHOD_LABELS: Readonly<Record<CreditMemoKind, string>> = {
  reduce: "Take it off what they owe",
  refund: "Refund the money now",
  "refund-credit": "Refund credit already on their account",
};

/**
 * The kind from the saved method. Older records saved "AR Credit Adjustment" or "Cash / Transfer
 * Refund"; both were posted against receivables, so both read as "reduce".
 */
export function creditMemoKind(method: string | undefined): CreditMemoKind {
  if (method === CREDIT_MEMO_METHOD_LABELS.refund) return "refund";
  if (method === CREDIT_MEMO_METHOD_LABELS["refund-credit"]) return "refund-credit";
  return "reduce";
}

/**
 * What a posted credit memo does to the customer's account: `amount` comes off what they owe
 * (negative: it adds to it, as a refund of their credit does), and `invoiceId` is the invoice it
 * is applied to, when one was picked.
 */
export function creditMemoSettlement(tx: {
  readonly paymentMethod?: string;
  readonly amountNgn?: number;
  readonly details?: Readonly<Record<string, string>>;
}): { readonly amount: number; readonly invoiceId?: string } {
  const amount = toAmount(tx.amountNgn ?? 0);
  const kind = creditMemoKind(tx.paymentMethod);
  if (kind === "refund") return { amount: 0 };
  if (kind === "refund-credit") return { amount: -amount };
  const invoiceId = tx.details?.originalInvoiceId?.trim();
  return invoiceId ? { amount, invoiceId } : { amount };
}

// ---------------------------------------------------------------------------------------
// Supplier credits (vendor credit memos)
// ---------------------------------------------------------------------------------------

/**
 * How a supplier gives the credit:
 * - "reduce": it comes off what you owe them (payables), on one bill or the oldest first;
 * - "refund": they pay the money back into a bank or till account.
 */
export type SupplierCreditKind = "reduce" | "refund";

export const SUPPLIER_CREDIT_METHOD_LABELS: Readonly<Record<SupplierCreditKind, string>> = {
  reduce: "Take it off what I owe them",
  refund: "Supplier refunded me",
};

/**
 * The kind from the saved method. Older records saved "Supplier Debit Note", "Apply to Open
 * Bill" or "Cash Refund"; all of them were posted against payables, so all read as "reduce".
 */
export function supplierCreditKind(method: string | undefined): SupplierCreditKind {
  return method === SUPPLIER_CREDIT_METHOD_LABELS.refund ? "refund" : "reduce";
}

/**
 * The WHT rate (%) a supplier credit reverses: the rate its bill held back, saved on the credit
 * as details.billWhtRatePct. 0 when no bill (or a bill without WHT) was picked.
 */
export function supplierCreditWhtRate(details: Readonly<Record<string, string>> | undefined): number {
  const rate = toAmount(details?.billWhtRatePct ?? 0);
  return rate > 0 && rate < 100 ? rate : 0;
}

/**
 * What a posted supplier credit does to what you owe the supplier: `amount` comes off it (the
 * total less the WHT the bill had held back), on `billId` when one was picked. A refund leaves
 * what you owe as it was (the money came back instead).
 */
export function supplierCreditSettlement(tx: {
  readonly paymentMethod?: string;
  readonly amountNgn?: number;
  readonly whtAmountNgn?: number;
  readonly details?: Readonly<Record<string, string>>;
}): { readonly amount: number; readonly billId?: string } {
  if (supplierCreditKind(tx.paymentMethod) === "refund") return { amount: 0 };
  const amount = Math.round((toAmount(tx.amountNgn ?? 0) - toAmount(tx.whtAmountNgn ?? 0)) * 100) / 100;
  const billId = tx.details?.originalBillId?.trim();
  return billId ? { amount, billId } : { amount };
}

/**
 * A credit (customer credit memo or supplier credit) as it settles documents: the amount that
 * comes off the party's balance and the invoice / bill it is applied to, or null for other types.
 */
export function documentCreditSettlement(tx: {
  readonly typeId: string;
  readonly paymentMethod?: string;
  readonly amountNgn?: number;
  readonly whtAmountNgn?: number;
  readonly details?: Readonly<Record<string, string>>;
}): { readonly amount: number; readonly documentId?: string } | null {
  if (tx.typeId === "credit-memos") {
    const c = creditMemoSettlement(tx);
    return c.invoiceId ? { amount: c.amount, documentId: c.invoiceId } : { amount: c.amount };
  }
  if (tx.typeId === "vendor-credit-memos") {
    const c = supplierCreditSettlement(tx);
    return c.billId ? { amount: c.amount, documentId: c.billId } : { amount: c.amount };
  }
  return null;
}

/** Whether a line moves stock: a credit memo line can be marked as not coming back. */
function lineMovesStock(tx: Pick<PostingTransactionInput, "typeId" | "paymentMethod">, line: PostingLineInput): boolean {
  if (tx.typeId !== "credit-memos") return true;
  if (creditMemoKind(tx.paymentMethod) === "refund-credit") return false;
  return line.returnToStock !== false;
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

/**
 * Naira to kobo, half a kobo rounded away from zero. Works on the decimal digits, not the
 * binary value: 5000.555 * 100 is 500055.49999… in floating point, which plain rounding would
 * take down to 500055 instead of up to 500056.
 */
export function toKobo(naira: number): number {
  if (!Number.isFinite(naira)) return 0;
  const sign = naira < 0 ? -1 : 1;
  const abs = Math.abs(naira);
  const text = String(abs);
  // Very large or very small numbers print with an exponent: plain rounding is exact enough there.
  const kobo = text.includes("e") ? Math.round(abs * 100) : Math.round(Number(`${text}e2`));
  return kobo === 0 ? 0 : sign * kobo;
}

/** A naira amount rounded to the kobo (two decimal places), half a kobo away from zero. */
export function roundNaira(naira: number): number {
  return toKobo(naira) / 100;
}

export function koboToDecimalString(kobo: number): string {
  const sign = kobo < 0 ? "-" : "";
  const abs = Math.abs(kobo);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/**
 * Which way an account register entry moves money: "Money in", "Money out" or "Transfer"
 * (older entries say "Deposit / Increase (+)" and "Withdrawal / Decrease (-)").
 */
export function registerDirection(value: string | undefined): "in" | "out" | "transfer" {
  const v = value ?? "";
  if (/transfer/i.test(v)) return "transfer";
  if (/withdraw|decrease|\bout\b/i.test(v)) return "out";
  return "in";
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

/** Detail key on payslips worked out to the kobo. */
export const PAYSLIP_ROUNDING_KEY = "payRounding";

export interface Payslip {
  readonly basic: number;
  readonly housing: number;
  readonly transport: number;
  /** Other allowances (or a bonus on older payslips): part of gross pay, but not pensionable. */
  readonly other: number;
  /** One-off extras: part of gross pay, not pensionable. */
  readonly bonus: number;
  readonly overtime: number;
  readonly unpaidDays: number;
  readonly gross: number;
  readonly employeePension: number; // employee PenCom % of basic + housing + transport
  readonly employerPension: number; // employer PenCom % of the same
  readonly nhf: number; // NHF % of basic
  /** Employer-only NSITF levy on gross pay (not deducted from the employee). */
  readonly nsitf: number;
  readonly paye: number;
  /** Taken from net pay and owed on: paid back to the company, or held for the union or cooperative. */
  readonly loanRepayment: number;
  readonly unionDues: number;
  readonly otherDeduction: number;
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
  // The boxes hold the pay for a full period; unpaid days take their share off each part.
  const unpaidDays = Math.max(0, toAmount(details.unpaidDays ?? 0));
  const days = Math.max(1, toAmount(details.workingDays ?? 0) || 22);
  const paidPart = (n: number) => (unpaidDays > 0 ? roundNaira((n * Math.max(0, days - unpaidDays)) / days) : n);
  const basic = paidPart(toAmount(details.basicSalary ?? PAYSLIP_DEFAULTS.basicSalary));
  const housing = paidPart(toAmount(details.housingAllowance ?? PAYSLIP_DEFAULTS.housingAllowance));
  const transport = paidPart(toAmount(details.transportAllowance ?? PAYSLIP_DEFAULTS.transportAllowance));
  const other = paidPart(toAmount(details.otherAllowances ?? 0));
  const bonus = toAmount(details.bonusNgn ?? 0);
  const overtime = toAmount(details.overtimeNgn ?? 0);
  const pensionable = basic + housing + transport;
  const gross = roundNaira(pensionable + other + bonus + overtime);
  const rates = {
    pensionEmployee: payslipRate(details, "pensionEmployeePct", 8),
    pensionEmployer: payslipRate(details, "pensionEmployerPct", 10),
    nhf: payslipRate(details, "nhfEmployeePct", 2.5),
    nsitf: payslipRate(details, "nsitfEmployerPct", 0),
  };
  // New payslips round to the kobo; ones saved before that keep the whole naira they posted with.
  const round = details[PAYSLIP_ROUNDING_KEY] === "kobo" ? roundNaira : Math.round;
  const employeePension = round((pensionable * rates.pensionEmployee) / 100);
  const employerPension = round((pensionable * rates.pensionEmployer) / 100);
  const nhf = round((basic * rates.nhf) / 100);
  const nsitf = round((gross * rates.nsitf) / 100);
  const paye = toAmount(details.payeTax ?? PAYSLIP_DEFAULTS.payeTax);
  const loanRepayment = toAmount(details.loanRepaymentNgn ?? 0);
  const unionDues = toAmount(details.unionDuesNgn ?? 0);
  const otherDeduction = toAmount(details.otherDeductionNgn ?? 0);
  const netPay = roundNaira(gross - employeePension - nhf - paye - loanRepayment - unionDues - otherDeduction);
  return {
    basic,
    housing,
    transport,
    other,
    bonus,
    overtime,
    unpaidDays,
    gross,
    employeePension,
    employerPension,
    nhf,
    nsitf,
    paye,
    loanRepayment,
    unionDues,
    otherDeduction,
    netPay,
    rates,
  };
}

const PAYSLIP_AMOUNTS: readonly (readonly [string, string])[] = [
  ["basicSalary", "Basic salary"],
  ["housingAllowance", "Housing allowance"],
  ["transportAllowance", "Transport allowance"],
  ["otherAllowances", "Other allowances"],
  ["bonusNgn", "Bonus"],
  ["overtimeNgn", "Overtime"],
  ["unpaidDays", "Unpaid days"],
  ["payeTax", "PAYE tax"],
  ["loanRepaymentNgn", "Loan repayment"],
  ["unionDuesNgn", "Union dues"],
  ["otherDeductionNgn", "Other deduction"],
];

/** Why a payslip's figures can't post, in words the page can show; null when they can. */
export function payslipProblem(details: Readonly<Record<string, string>> = {}): string | null {
  const minus = PAYSLIP_AMOUNTS.filter(([key]) => toAmount(details[key] ?? 0) < 0).map(([, label]) => label);
  if (minus.length > 0) return `${minus.join(", ")} can't be a minus amount.`;
  const slip = computePayslip(details);
  if (slip.unpaidDays > 0 && slip.unpaidDays > (toAmount(details.workingDays ?? 0) || 22)) {
    return "There are more unpaid days than working days.";
  }
  if (slip.gross <= 0) return "Gross pay must be more than ₦0.";
  const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (slip.netPay < 0) {
    return `The deductions come to ${naira(roundNaira(slip.gross - slip.netPay))}, more than the pay of ${naira(slip.gross)}. Lower the deductions or check the pay.`;
  }
  return null;
}

/**
 * The sample figures the stock count and assembly forms used to open with. A record already in the
 * books without its own figures was posted with these, so it is still read that way; nothing new is.
 */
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
  /** The record is already in the books: figures it doesn't have were the form's samples. */
  alreadyPosted = false,
): StockCountResult {
  const figure = (key: keyof typeof STOCK_COUNT_DEFAULTS) =>
    toAmount(details[key] ?? (alreadyPosted ? STOCK_COUNT_DEFAULTS[key] : 0));
  const unitCost = figure("unitCost");
  const deltaQty = typeId === "assemblies" ? figure("yieldQuantity") : figure("actualQty") - figure("systemQty");
  return { deltaQty, unitCost, value: Math.abs(deltaQty) * unitCost };
}

/** The key a stock count line's cost is kept under (InventoryCosting.costs, transactionCosts). */
export function stockCountKey(lineIndex: number): string {
  return `count-${lineIndex}`;
}

interface StockCountEntry {
  readonly key: string;
  readonly itemId?: string;
  readonly deltaQty: number;
  readonly unitCost: number;
  /** Today's count sheets only. */
  readonly count?: StockLineCount;
}

/** What a stock count or assembly changes: a line per item on a count sheet, one item on older records. */
function stockCountEntries(tx: PostingTransactionInput): StockCountEntry[] {
  if (isStockCountSheet(tx)) {
    return (tx.lineItems ?? []).flatMap((l, i) =>
      l.count ? [{ key: stockCountKey(i), itemId: l.itemId, deltaQty: countDelta(l.count), unitCost: l.count.unitCostNgn, count: l.count }] : [],
    );
  }
  const { deltaQty, unitCost } = computeStockCount(tx.typeId, tx.details, tx.isPostedToLedger === true);
  return [{ key: stockCountKey(0), itemId: tx.details?.itemId, deltaQty, unitCost }];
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
      if (!item || !isTrackedStockItem(item) || !lineMovesStock(tx, line)) continue;
      // A line with no quantity moves no stock (an old line with none saved counts as 1).
      const qty = Math.max(0, toAmount(line.quantity ?? 1));
      if (qty === 0) continue;
      moves.push({ itemId: item.id, quantity: sign * qty });
    }
  }
  if (isBuildSheet(tx)) {
    // Built: the finished item comes in and its parts go out. Taken apart: the other way round.
    const direction = isTakingApart(tx.details) ? -1 : 1;
    const made = buildQuantity(tx.details);
    const finishedId = tx.details?.itemId;
    if (finishedId && byId.has(finishedId) && made > 0) moves.push({ itemId: finishedId, quantity: direction * made });
    for (const { itemId, build } of tx.lineItems ?? []) {
      const used = build ? partTotal(build) : 0;
      if (itemId && byId.has(itemId) && used > 0) moves.push({ itemId, quantity: -direction * used });
    }
  } else if (tx.typeId === "inventory-adjustments" || tx.typeId === "assemblies") {
    for (const { itemId, deltaQty } of stockCountEntries(tx)) {
      if (itemId && byId.has(itemId) && deltaQty !== 0) moves.push({ itemId, quantity: deltaQty });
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
   * (stockCountKey for stock counts and assemblies).
   */
  readonly costs: ReadonlyMap<string, number>;
}

/**
 * Moves a build's stock through the cost pools and returns what each part, and the finished items,
 * cost in kobo. A finished item costs its parts (normal waste included) plus labour and other costs;
 * parts lost by accident are left out, because they are an expense (IAS 2.10-16).
 */
function moveBuildStock(tx: PostingTransactionInput, pools: ReadonlyMap<string, CostPool>): Map<string, number> {
  const moved = new Map<string, number>();
  const made = buildQuantity(tx.details);
  const finished = pools.get(tx.details?.itemId ?? "");
  if (!finished || made === 0) return moved;
  const parts = (tx.lineItems ?? []).flatMap((l, i) => {
    const pool = l.itemId ? pools.get(l.itemId) : undefined;
    const qty = l.build ? partTotal(l.build) : 0;
    return l.build && pool && pool !== finished && qty > 0 ? [{ key: buildPartKey(i), build: l.build, pool, qty }] : [];
  });
  if (isTakingApart(tx.details)) {
    const cost = toKobo(finished.issue(made));
    const shares = apartShares(cost, parts.map((p) => toKobo(p.qty * p.pool.unitCost())));
    parts.forEach((p, i) => {
      p.pool.receive(p.qty, shares[i]! / 100 / p.qty);
      moved.set(p.key, shares[i]!);
    });
    moved.set(BUILD_FINISHED_KEY, cost);
    return moved;
  }
  let cost = 0;
  for (const p of parts) {
    const used = toKobo(p.pool.issue(p.qty));
    moved.set(p.key, used);
    cost += used - lostKobo(p.build, used);
  }
  for (const l of tx.lineItems ?? []) if (l.build?.kind === "cost") cost += toKobo(l.build.amountNgn);
  finished.receive(made, cost / 100 / made);
  moved.set(BUILD_FINISHED_KEY, cost);
  return moved;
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
  // On a day something was built, that day's purchases come first (the parts), then the builds in the
  // order they were made, then sales (of what was built). Other days keep the order they were saved in.
  const buildDays = new Set(transactions.filter((tx) => isBuildSheet(tx) && isPostingTransaction(tx)).map((tx) => tx.date));
  const placeInDay = (tx: PostingTransactionInput) => {
    // A count sheet is what was on the shelf at the end of its day: after that day's buying and selling.
    if (isStockCountSheet(tx)) return 3;
    if (!buildDays.has(tx.date)) return 0;
    if (isBuildSheet(tx)) return 1;
    return STOCK_DIRECTION[tx.typeId] === -1 ? 2 : 0;
  };
  const buildOrder = (a: PostingTransactionInput, b: PostingTransactionInput) =>
    isBuildSheet(a) && isBuildSheet(b) ? buildSequence(a.id) - buildSequence(b.id) : 0;
  const order = transactions
    .map((tx, index) => ({ tx, index }))
    .filter(({ tx }) => isPostingTransaction(tx))
    .sort((a, b) => (a.tx.date < b.tx.date ? -1 : a.tx.date > b.tx.date ? 1 : placeInDay(a.tx) - placeInDay(b.tx) || buildOrder(a.tx, b.tx) || a.index - b.index));

  for (const { tx, index } of order) {
    const sign = STOCK_DIRECTION[tx.typeId];
    if (sign) {
      const txLines = activeLines(tx);
      // Freight, clearing and duty on a goods receipt are part of the stock's cost (IAS 2.11).
      const landed = landedSharesKobo(tx, txLines, (l) => {
        const it = l.itemId ? byId.get(l.itemId) : undefined;
        return !!it && isTrackedStockItem(it);
      });
      txLines.forEach((line, lineIndex) => {
        const item = line.itemId ? byId.get(line.itemId) : undefined;
        const pool = item ? pools.get(item.id) : undefined;
        if (!item || !pool || !lineMovesStock(tx, line)) return;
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
          const cost = (lineBaseKobo(line) + (landed[lineIndex] ?? 0)) / 100;
          pool.receive(qty, cost / qty);
          costs.set(key, cost);
        }
      });
    }
    if (isBuildSheet(tx)) {
      for (const [key, kobo] of moveBuildStock(tx, pools)) costs.set(`${index}:${key}`, kobo / 100);
    } else if (tx.typeId === "inventory-adjustments" || tx.typeId === "assemblies") {
      for (const { key, itemId, deltaQty, unitCost } of stockCountEntries(tx)) {
        const pool = itemId ? pools.get(itemId) : undefined;
        if (!pool) continue;
        if (deltaQty > 0) {
          pool.receive(deltaQty, unitCost);
          costs.set(`${index}:${key}`, deltaQty * unitCost);
        } else if (deltaQty < 0) {
          costs.set(`${index}:${key}`, pool.issue(-deltaQty));
        }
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
export function transactionCosts(
  tx: PostingTransactionInput,
  items: readonly PostingStockItem[],
  history: readonly PostingTransactionInput[],
): (lineKey: number | string) => number | undefined {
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
  | "undeposited"
  | "receivable"
  | "payable"
  | "supplierAdvances"
  | "staffLoans"
  | "outputVat"
  | "inputVat"
  | "whtPayable"
  | "whtReceivable"
  | "payePayable"
  | "pensionPayable"
  | "nhfPayable"
  | "nsitfPayable"
  | "staffDeductions"
  | "staffPayable"
  | "travelExpense"
  | "goodsNotInvoiced"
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
  | "stockWriteOff"
  | "stockTheft"
  | "ownerDrawings"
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

/** Accounts for stock written off (never the usual account for an ordinary expense). */
const STOCK_LOSS = /(stock|inventory).*(written|write).?off|(damaged|spoil(ed|t)|expired).*(stock|inventory|goods)/i;

const nameIs = (re: RegExp) => (a: PostingChartAccount) => re.test(a.name);

const ROLE_RULES: Readonly<Record<Role, RoleRule>> = {
  bank: {
    codes: ["1110"],
    match: (a) => a.category === "ASSET" && /bank/i.test(a.name) && !/domiciliary|usd|foreign/i.test(a.name),
    create: { code: "1110", name: "Operating Bank Accounts (NGN)", category: "ASSET", ifrsTag: "CASH_AND_CASH_EQUIVALENTS" },
  },
  undeposited: {
    codes: [UNDEPOSITED_FUNDS_CODE],
    match: (a) => a.category === "ASSET" && /undeposited/i.test(a.name),
    create: { code: UNDEPOSITED_FUNDS_CODE, name: "Undeposited Funds", category: "ASSET", ifrsTag: "CASH_AND_CASH_EQUIVALENTS" },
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
  /** Union dues and cooperative money taken from pay, held until it is paid over. */
  staffDeductions: {
    codes: ["2248"],
    match: (a) => a.category === "LIABILITY" && /staff deductions|union dues|cooperative (deductions|contributions)/i.test(a.name),
    create: { code: "2248", name: "Staff Deductions Payable (Union & Cooperative)", category: "LIABILITY", ifrsTag: "OTHER_PAYABLES" },
  },
  staffPayable: {
    codes: ["2230"],
    match: (a) => a.category === "LIABILITY" && /staff expense|reimburse/i.test(a.name),
    create: { code: "2230", name: "Staff Expense Claims Payable", category: "LIABILITY", ifrsTag: "OTHER_PAYABLES" },
  },
  /** Stock received whose supplier bill hasn't been entered yet (cleared by that bill). */
  goodsNotInvoiced: {
    codes: ["2125"],
    match: (a) => a.category === "LIABILITY" && /not (yet )?(invoiced|billed)|grni/i.test(a.name),
    create: { code: "2125", name: "Goods Received Not Invoiced", category: "LIABILITY", ifrsTag: "OTHER_PAYABLES" },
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
  stockWriteOff: {
    codes: ["5195"],
    match: (a) => a.category === "EXPENSE" && STOCK_LOSS.test(a.name) && !/theft|stolen/i.test(a.name),
    create: { code: "5195", name: "Stock Written Off (Damaged & Expired)", category: "EXPENSE", ifrsTag: "COST_OF_SALES" },
  },
  stockTheft: {
    codes: ["5196"],
    match: (a) => a.category === "EXPENSE" && /theft|stolen/i.test(a.name),
    create: { code: "5196", name: "Stock Lost to Theft", category: "EXPENSE", ifrsTag: "COST_OF_SALES" },
  },
  ownerDrawings: {
    codes: ["3200"],
    match: (a) => a.category === "EQUITY" && /drawing/i.test(a.name),
    create: { code: "3200", name: "Owner Drawings", category: "EQUITY", ifrsTag: "OTHER_RESERVES" },
  },
  salaries: {
    codes: ["6110"],
    match: (a) => a.category === "EXPENSE" && /salar|payroll|wage/i.test(a.name),
    create: { code: "6110", name: "Payroll & Staff Welfare Expense", category: "EXPENSE", ifrsTag: "EMPLOYEE_BENEFITS" },
  },
  supplierAdvances: {
    codes: ["1420"],
    match: (a) => a.category === "ASSET" && /advance.*supplier|supplier.*advance|vendor.*advance|advance.*vendor|deposits? (paid )?to suppliers?/i.test(a.name),
    create: { code: "1420", name: "Advances to Suppliers", category: "ASSET", ifrsTag: "PREPAYMENTS" },
  },
  /** Money lent to staff, paid back through payroll. */
  staffLoans: {
    codes: ["1430"],
    match: (a) => a.category === "ASSET" && /(staff|employee|salary).*(loan|advance)|(loan|advance)s?.*(staff|employee)/i.test(a.name),
    create: { code: "1430", name: "Staff Loans & Salary Advances", category: "ASSET", ifrsTag: "PREPAYMENTS" },
  },
  bankCharges: {
    codes: ["6160"],
    match: (a) => a.category === "EXPENSE" && /bank charge|bank fee|payment fee|transaction fee|merchant fee|commission/i.test(a.name),
    create: { code: "6160", name: "Bank Charges & Payment Fees", category: "EXPENSE", ifrsTag: "ADMINISTRATIVE_EXPENSES" },
  },
  /** The usual account for staff expense claims (site transport, travel, field costs). */
  travelExpense: {
    codes: ["6180"],
    match: (a) => a.category === "EXPENSE" && /travel|transport|field expense/i.test(a.name),
    create: { code: "6180", name: "Travel & Field Expenses", category: "EXPENSE", ifrsTag: "ADMINISTRATIVE_EXPENSES" },
  },
  expense: {
    codes: [],
    match: (a) =>
      a.category === "EXPENSE" &&
      !/cost of goods|cogs|depreciation|salar|payroll|wage|shrinkage|stock lost/i.test(a.name) &&
      !STOCK_LOSS.test(a.name),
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

/** Supplier payments: money paid ahead of a bill, kept as an asset until it is used. */
export const SUPPLIER_ADVANCE_KIND = "supplier-advance";

function isSupplierAdvance(tx: Pick<PostingTransactionInput, "typeId">, line: PostingLineInput): boolean {
  return tx.typeId === "payments" && line.entryKind === SUPPLIER_ADVANCE_KIND;
}

/**
 * How much of a receipt / payment settles invoices or bills (naira). Direct items are
 * cash sales / purchases and never touch receivables or payables.
 */
export function settledDocumentsAmount(tx: PostingTransactionInput): number {
  let kobo = 0;
  // An advance to a supplier is not a payment of what is owed: it waits as an asset.
  for (const line of activeLines(tx)) if (!isDirectItem(tx, line) && !isSupplierAdvance(tx, line)) kobo += lineBaseKobo(line);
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
  // Staff expense claims: input VAT only when switched on (a VAT invoice in the company's name).
  "time-expense",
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
  "select-for-payment",
]);

function whtRatioOf(line: PostingLineInput): number {
  const r = line.whtBaseRatio;
  if (typeof r !== "number" || !Number.isFinite(r)) return 1;
  return Math.min(1, Math.max(0, r));
}

/**
 * WHT a payment run holds back on one bill (kobo): the line's own rate on the bill's amount
 * before VAT (none when the bill deducted WHT itself: its ratio is 0). Rounded per bill, so the
 * remittance advice adds up to the run (payment-run-rules.ts).
 */
function runLineWhtKobo(line: PostingLineInput): number {
  const rate = toAmount(line.whtRatePct ?? 0);
  if (!(rate > 0)) return 0;
  return whtKobo([{ baseKobo: lineBaseKobo(line) * whtRatioOf(line), ratePct: rate }], false);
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
  const whtLines: WhtBaseLine[] = [];
  const vatOn = VAT_TYPES.has(tx.typeId) && vatEnabled(tx);
  const documentRate = WHT_TYPES.has(tx.typeId) ? toAmount(tx.whtRatePct ?? 0) : 0;
  // Bills and cheques carry a rate per line; other documents use the document's rate on every line.
  const perLineRates = tx.typeId === "bills" || tx.typeId === "write-checks";
  for (const line of lines) {
    const base = lineBaseKobo(line);
    subtotal += base;
    // Linked invoices / bills already carried their VAT; only direct items add VAT here.
    const settlesDocument = SETTLEMENT_TYPES.has(tx.typeId) && !isDirectItem(tx, line);
    if (vatOn && line.vatApplicable !== false && !settlesDocument) taxable += base;
    // WHT is on the amount before VAT: a settled invoice's VAT share (and any WHT it already
    // deducted) is left out through the line's ratio.
    whtLines.push({
      // No WHT on an advance: it is withheld when the bill the advance goes towards is paid.
      baseKobo: isSupplierAdvance(tx, line) ? 0 : settlesDocument ? base * whtRatioOf(line) : base,
      ratePct: perLineRates ? lineWhtRate(line.whtRatePct, documentRate) : documentRate,
    });
  }
  // Goods receipts: landed costs add to the value (VAT on those charged with it; no WHT, as
  // duty and clearing are not supplies the supplier is paid for).
  const landed = landedCostKobo(tx);
  subtotal += landed.total;
  if (vatOn) taxable += landed.taxable;
  // A receipt waiting for its bill carries no VAT or WHT: the bill does.
  if (!receiptCarriesTax(tx)) return { subtotal, vat: 0, wht: 0 };
  const vat = Math.round(taxable * 0.075);
  if (tx.typeId === "select-for-payment") return { subtotal, vat, wht: lines.reduce((s, l) => s + runLineWhtKobo(l), 0) };
  // A supplier credit gives back the WHT its bill held back, on the amount before VAT.
  if (tx.typeId === "vendor-credit-memos") {
    return { subtotal, vat, wht: Math.round((subtotal * supplierCreditWhtRate(tx.details)) / 100) };
  }
  const wht = WHT_TYPES.has(tx.typeId) ? whtKobo(whtLines, perLineRates && isWhtDoubled(tx.details)) : 0;
  return { subtotal, vat, wht };
}

/**
 * Why a bill line's account can't take a purchase, or null. A bill buys stock, equipment or an
 * expense: a bank, receivable, tax, income, payable or equity account picked on a line would
 * post the purchase to the wrong place, so the bill is refused instead of quietly moved.
 * Lines with no account, or one no longer in the chart, use the usual expense account.
 */
function billLineAccountIssue(lines: readonly PostingLineInput[], acc: AccountResolver): string | null {
  for (const [i, line] of lines.entries()) {
    if (line.linkedTxId || line.itemId) continue;
    const code = parseAccountCode(line.accountCode);
    if (!acc.has(code)) continue;
    const account = { code, name: acc.name(code), category: acc.category(code) ?? "" };
    if (!isGoodsReceiptLineAccount(account)) {
      return `Line ${i + 1} is on ${code} ${account.name}, which can't take a purchase. Pick an expense, stock or equipment account.`;
    }
  }
  return null;
}

/**
 * Why a bill can't carry the goods receipts its lines were copied from, or null: each must be a
 * live receipt from the same supplier that is waiting for its bill and not on another live bill.
 */
function billedReceiptIssue(
  bill: PostingTransactionInput,
  lines: readonly PostingLineInput[],
  history: readonly PostingTransactionInput[],
): string | null {
  const receiptIds = new Set(lines.flatMap((l) => (l.linkedTxId ? [l.linkedTxId] : [])));
  const live = (t: PostingTransactionInput) => t.status !== "Draft" && t.status !== "Voided";
  for (const id of receiptIds) {
    const receipt = history.find((t) => t.id === id);
    if (!receipt || receipt.typeId !== GOODS_RECEIPT_TYPE || !live(receipt)) {
      return "A line on this bill comes from a goods receipt that no longer exists or was voided. Remove that line.";
    }
    if (receiptSettlementOf(receipt) !== "bill-later") {
      return `${receipt.reference} was not waiting for a bill (it was the bill, or paid on delivery). Remove its lines.`;
    }
    const supplier = (receipt.counterparty ?? "").trim().toLowerCase();
    if (supplier !== (bill.counterparty ?? "").trim().toLowerCase()) {
      return `${receipt.reference} is from ${receipt.counterparty}, not this bill's supplier.`;
    }
    const other = history.find(
      (t) => t.typeId === "bills" && t.id !== bill.id && live(t) && (t.lineItems ?? []).some((l) => l.linkedTxId === id),
    );
    if (other) return `${receipt.reference} is already billed on ${other.reference}.`;
  }
  return null;
}

/**
 * A goods receipt's landed costs (kobo) shared over its lines by value: stock lines share them,
 * or every line when it has none. All zero for other documents.
 */
function landedSharesKobo(
  tx: PostingTransactionInput,
  lines: readonly PostingLineInput[],
  isStockLine: (line: PostingLineInput) => boolean,
): number[] {
  const { total } = landedCostKobo(tx);
  return allocateByValue(
    lines.map((l) => lineBaseKobo(l)),
    total,
    (i) => isStockLine(lines[i]!),
  );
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
    const value = isBuildSheet(tx)
      ? // What the finished items cost, as worked out with the parts (build-costing.ts).
        toKobo(toAmount(tx.details?.buildValueNgn ?? 0)) / 100
      : isStockCountSheet(tx)
      ? (tx.lineItems ?? []).reduce((s, l) => s + toKobo(l.count?.valueNgn ?? 0), 0) / 100
      : computeStockCount(tx.typeId, tx.details, tx.isPostedToLedger === true).value;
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
  if (isLegacyDeposit(tx)) {
    return { kind: "skip", reason: "Pick the bank account the money went into before posting this deposit.", stockMovements };
  }
  if (isUnpaidPaymentRun(tx)) {
    return { kind: "skip", reason: "A payment run posts when it is marked paid.", stockMovements };
  }
  if (isPaymentAwaitingApproval(tx)) {
    return { kind: "skip", reason: "This payment posts once it is approved.", stockMovements };
  }
  if (isTicketAwaitingApproval(tx)) {
    return { kind: "skip", reason: "This ticket posts once it is approved.", stockMovements };
  }
  if (isPayrollAwaitingApproval(tx)) {
    return { kind: "skip", reason: `This ${tx.typeId === "payroll-entry" ? "payslip" : "payroll batch"} posts once it is approved.`, stockMovements };
  }
  if (isJournalAwaitingApproval(tx)) {
    return { kind: "skip", reason: "This journal posts once it is approved.", stockMovements };
  }
  if (isStockCountAwaitingApproval(tx)) {
    return { kind: "skip", reason: "This stock count posts once it is approved.", stockMovements };
  }
  if (isBuildAwaitingApproval(tx)) {
    return { kind: "skip", reason: "This build posts once it is approved.", stockMovements };
  }
  if (NON_POSTING_STATUSES.has(tx.status ?? "Posted")) {
    return { kind: "skip", reason: `${tx.status} records are not posted to the ledger.`, stockMovements };
  }
  if (isLinkedChequeVoid(tx)) {
    return { kind: "skip", reason: "The cheque's own entry is reversed; the void posts nothing itself.", stockMovements };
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
  const movedCost = transactionCosts(tx, items, options.history ?? []);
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
    if (code === UNDEPOSITED_FUNDS_CODE && !acc.has(code)) return acc.role("undeposited");
    return acc.has(code) && acc.category(code) === "ASSET" ? code : acc.role("bank");
  };
  /** Where a deposit line's money was waiting: its own asset account, else Undeposited Funds. */
  const depositSource = (line: PostingLineInput): string => {
    const code = parseAccountCode(line.accountCode);
    return acc.has(code) && acc.category(code) === "ASSET" ? code : acc.role("undeposited");
  };

  /** Payroll: accounts picked in Payroll Defaults travel on the record; one no longer in the chart falls back. */
  const ruleAccount = (key: string, role: Role): string => {
    const code = parseAccountCode(tx.details?.[key]);
    return acc.has(code) ? code : acc.role(role);
  };

  switch (tx.typeId) {
    // ---- Money in ------------------------------------------------------------------
    case "sales-invoicing":
    case "invoice-time-expenses":
    case "finance-charge": {
      const t = lineTotals(tx, lines);
      const isFinanceCharge = tx.typeId === "finance-charge";
      // A charge is owed by a customer: without one the receivable has nobody to collect from.
      if (isFinanceCharge && !tx.counterparty?.trim()) {
        return { kind: "error", message: "Pick the customer this finance charge is for." };
      }
      const defaultRole: Role = isFinanceCharge ? "financeIncome" : "revenue";
      const incomeMemo = isFinanceCharge ? "Finance charge" : "Sales";
      for (const [lineIndex, line] of lines.entries()) {
        j.credit(acc.lineOr(line, defaultRole, ["REVENUE"]), lineBaseKobo(line), `${incomeMemo} - ${ref} (${party})`);
        // A late-payment charge never sells stock: a stock item on an old charge line moves nothing.
        const item = isFinanceCharge ? undefined : stockItemFor(line);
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
    case "select-for-deposit": {
      // Money already recorded (receipts into the till, Undeposited Funds or a POS clearing
      // account) moves into the bank: DR bank, CR where each item was waiting. Charges the bank
      // or POS provider took out are an expense, so the bank receives the net amount.
      const bank = depositAccount();
      let total = 0;
      for (const [i, line] of lines.entries()) {
        const amount = lineBaseKobo(line);
        if (amount === 0) continue;
        const from = depositSource(line);
        if (from === bank) {
          return {
            kind: "error",
            message: `Line ${i + 1} is already in ${bank} ${acc.name(bank)}, the account this deposit goes into. Pick where the money was waiting.`,
          };
        }
        j.credit(from, amount, `Banked - ${ref}: ${line.description?.trim() || "deposit item"}`);
        total += amount;
      }
      const charges = Math.min(Math.max(0, toKobo(toAmount(tx.details?.bankChargesNgn ?? 0))), total);
      j.debit(bank, total - charges, `Bank deposit - ${ref}`);
      j.debit(acc.role("bankCharges"), charges, `Bank / POS charges on deposit - ${ref}`);
      break;
    }
    case "credit-memos": {
      const t = lineTotals(tx, lines);
      const kind = creditMemoKind(tx.paymentMethod);
      // The receivable the credited invoice raised (the usual one when none was picked).
      const invoiceId = tx.details?.originalInvoiceId?.trim();
      const linked = invoiceId ? options.documentControlAccount?.(invoiceId, "receivable") : undefined;
      const receivable = linked && acc.has(linked) ? linked : acc.role("receivable");
      // A refund is paid from the bank or till account picked on the credit memo.
      const refundCode = parseAccountCode(tx.details?.refundAccountCode);
      const refundFrom = acc.has(refundCode) && acc.category(refundCode) === "ASSET" ? refundCode : acc.role("bank");
      if (kind === "refund-credit") {
        // Paying back credit the customer already has: no goods, no VAT.
        j.debit(receivable, t.subtotal + t.vat, `Credit refunded - ${ref} (${party})`);
        j.credit(refundFrom, t.subtotal + t.vat, `Refund paid - ${ref} to ${party}`);
        break;
      }
      for (const [lineIndex, line] of lines.entries()) {
        j.debit(acc.lineOr(line, "salesReturns", ["REVENUE"]), lineBaseKobo(line), `Sales return - ${ref} (${party})`);
        const item = lineMovesStock(tx, line) ? stockItemFor(line) : undefined;
        const cost = item ? lineCost(lineIndex, line, item) : 0;
        if (item && cost > 0) {
          j.debit(itemAccount(item, "glInventoryAcct", "inventory"), cost, `Stock returned - ${item.name} (${ref})`);
          j.credit(itemAccount(item, "glCogsAcct", "cogs"), cost, `Cost of sales reversed - ${item.name} (${ref})`);
        }
      }
      j.debit(acc.role("outputVat"), t.vat, `Output VAT reversed - ${ref}`);
      if (kind === "refund") {
        j.credit(refundFrom, t.subtotal + t.vat, `Refund paid - ${ref} to ${party}`);
      } else {
        j.credit(receivable, t.subtotal + t.vat, `Credit to customer - ${ref} (${party})`);
      }
      break;
    }

    // ---- Money out -----------------------------------------------------------------
    case "purchases-receive-inventory": {
      // Stock (and freight, clearing, duty) in; what settles it depends on how it is settled
      // (goods-receipt-posting.ts): held until the bill, owed now, or paid from the bank.
      if (!tx.counterparty?.trim()) {
        return { kind: "error", message: "Pick the supplier these goods came from." };
      }
      const t = lineTotals(tx, lines);
      const landed = landedSharesKobo(tx, lines, (l) => !!stockItemFor(l));
      if (landedCostKobo(tx).total > 0 && landed.every((k) => k === 0)) {
        return { kind: "error", message: "Landed costs need at least one priced line to be added to." };
      }
      for (const [i, line] of lines.entries()) {
        const item = stockItemFor(line);
        // A line's own account when it is one a purchase can go to (stock, equipment, expense).
        const own = parseAccountCode(line.accountCode);
        const ownAccount = own && acc.has(own) ? { code: own, name: acc.name(own), category: acc.category(own) ?? "" } : null;
        const code = item
          ? itemAccount(item, "glInventoryAcct", "inventory")
          : ownAccount && isGoodsReceiptLineAccount(ownAccount)
            ? ownAccount.code
            : acc.role("inventory");
        j.debit(code, lineBaseKobo(line) + (landed[i] ?? 0), `Goods received - ${ref} from ${party}`);
      }
      const settlement = receiptSettlementOf(tx);
      if (settlement === "bill-later") {
        j.credit(acc.role("goodsNotInvoiced"), t.subtotal, `Goods received, not yet billed - ${ref} (${party})`);
        break;
      }
      j.debit(acc.role("inputVat"), t.vat, `Input VAT 7.5% - ${ref}`);
      if (settlement === "paid-now") {
        j.credit(depositAccount(), t.subtotal + t.vat - t.wht, `Paid on delivery - ${ref} to ${party}`);
      } else {
        j.credit(acc.role("payable"), t.subtotal + t.vat - t.wht, `Payable - ${ref} to ${party}`);
      }
      j.credit(acc.role("whtPayable"), t.wht, `WHT withheld - ${ref}`);
      break;
    }
    case "bills":
    case "write-checks": {
      const t = lineTotals(tx, lines);
      if (tx.typeId === "bills") {
        const issue = billedReceiptIssue(tx, lines, options.history ?? []) ?? billLineAccountIssue(lines, acc);
        if (issue) return { kind: "error", message: issue };
      }
      for (const line of lines) {
        // A bill line copied from a goods receipt clears what the receipt held back.
        if (tx.typeId === "bills" && line.linkedTxId) {
          j.debit(acc.role("goodsNotInvoiced"), lineBaseKobo(line), `Bill for goods received - ${ref} (${party})`);
          continue;
        }
        // A payout that reimburses a staff expense claim clears what the ticket said was owed.
        if (tx.typeId === "write-checks" && line.entryKind === STAFF_CLAIM_KIND) {
          j.debit(acc.role("staffPayable"), lineBaseKobo(line), `Staff claim reimbursed - ${line.description ?? ref}`);
          continue;
        }
        const item = stockItemFor(line);
        const code = item
          ? itemAccount(item, "glInventoryAcct", "inventory")
          : acc.lineOr(line, "expense", ["EXPENSE", "ASSET"]);
        j.debit(code, lineBaseKobo(line), `Purchase - ${ref} from ${party}`);
      }
      j.debit(acc.role("inputVat"), t.vat, `Input VAT 7.5% - ${ref}`);
      if (tx.typeId === "write-checks") {
        // Paid from the bank or cash account picked on the cheque (older cheques: the usual
        // bank); the bank's own charges are an expense and leave the same account.
        const fromCode = parseAccountCode(tx.details?.payFromAccountCode);
        const bank = acc.has(fromCode) && acc.category(fromCode) === "ASSET" ? fromCode : acc.role("bank");
        const charges = Math.max(0, toKobo(toAmount(tx.details?.bankChargesNgn ?? 0)));
        if (charges > 0) j.debit(acc.role("bankCharges"), charges, `Bank / transfer charges - ${ref}`);
        j.credit(bank, t.subtotal + t.vat - t.wht + charges, `Cheque - ${ref} to ${party}`);
      } else {
        j.credit(acc.role("payable"), t.subtotal + t.vat - t.wht, `Payable - ${ref} to ${party}`);
      }
      j.credit(acc.role("whtPayable"), t.wht, `WHT withheld - ${ref}`);
      break;
    }
    case "select-for-payment": {
      // A payment run: each bill's payable is cleared, and each supplier gets one bank payment
      // (their bills less any WHT held back) from the account the run is paid from.
      const fromCode = parseAccountCode(tx.details?.payFromAccountCode);
      const bank = acc.has(fromCode) && acc.category(fromCode) === "ASSET" ? fromCode : acc.role("bank");
      const bySupplier = new Map<string, { name: string; gross: number; wht: number }>();
      for (const line of lines) {
        const supplier = line.supplier?.trim() || party;
        const base = lineBaseKobo(line);
        j.debit(controlAccount(line, "payable"), base, `Supplier payment - ${ref} to ${supplier}`);
        const key = supplier.toLowerCase();
        const g = bySupplier.get(key) ?? { name: supplier, gross: 0, wht: 0 };
        g.gross += base;
        g.wht += runLineWhtKobo(line);
        bySupplier.set(key, g);
      }
      for (const g of bySupplier.values()) {
        j.credit(bank, g.gross - g.wht, `Bank payment - ${ref} to ${g.name}`);
        j.credit(acc.role("whtPayable"), g.wht, `WHT withheld - ${ref} (${g.name})`);
      }
      break;
    }
    case "payments": {
      // Linked bills settle the payable. Direct items ("no bill needed") are a cash
      // purchase: the expense or stock account, plus recoverable input VAT. WHT withheld
      // at payment: the supplier is paid less and we owe the difference to NRS. An advance
      // (paid before the bill) waits in Advances to Suppliers; an advance already held can
      // pay part of this payment instead of the bank. The bank's own charges are an expense.
      const t = lineTotals(tx, lines);
      for (const line of lines) {
        if (isSupplierAdvance(tx, line)) {
          j.debit(acc.role("supplierAdvances"), lineBaseKobo(line), `Advance to supplier - ${ref} to ${party}`);
          continue;
        }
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
      const fromCode = parseAccountCode(tx.details?.payFromAccountCode);
      const bank = acc.has(fromCode) && acc.category(fromCode) === "ASSET" ? fromCode : acc.role("bank");
      const owed = t.subtotal + t.vat - t.wht;
      const used = Math.min(Math.max(0, toKobo(toAmount(tx.details?.advanceAppliedNgn ?? 0))), Math.max(0, owed));
      const charges = Math.max(0, toKobo(toAmount(tx.details?.bankChargesNgn ?? 0)));
      // Only named when used, so a company that never pays ahead gets no extra account.
      if (used > 0) j.credit(acc.role("supplierAdvances"), used, `Advance used - ${ref} (${party})`);
      if (charges > 0) j.debit(acc.role("bankCharges"), charges, `Bank / transfer charges - ${ref}`);
      j.credit(bank, owed - used + charges, `Bank payment - ${ref} to ${party}`);
      j.credit(acc.role("whtPayable"), t.wht, `WHT withheld - ${ref}`);
      break;
    }
    case "vendor-credit-memos": {
      const t = lineTotals(tx, lines);
      for (const [lineIndex, line] of lines.entries()) {
        const item = stockItemFor(line);
        const value = lineBaseKobo(line);
        if (!item) {
          j.credit(acc.lineOr(line, "expense", ["EXPENSE", "ASSET"]), value, `Supplier credit - ${ref} (${party})`);
          continue;
        }
        // Returned stock leaves at its IAS 2 cost, as the stock records take it out; the gap
        // to the price credited is a purchase price difference on the item's cost of sales.
        const cost = lineCost(lineIndex, line, item);
        j.credit(itemAccount(item, "glInventoryAcct", "inventory"), cost, `Stock returned to supplier - ${item.name} (${ref})`);
        j.credit(itemAccount(item, "glCogsAcct", "cogs"), value - cost, `Return price vs stock cost - ${item.name} (${ref})`);
      }
      j.credit(acc.role("inputVat"), t.vat, `Input VAT reversed - ${ref}`);
      // The WHT the bill held back is no longer owed to the tax office on the credited part.
      j.debit(acc.role("whtPayable"), t.wht, `WHT reversed - ${ref}`);
      const net = t.subtotal + t.vat - t.wht;
      if (supplierCreditKind(tx.paymentMethod) === "refund") {
        const refundCode = parseAccountCode(tx.details?.refundAccountCode);
        const into = acc.has(refundCode) && acc.category(refundCode) === "ASSET" ? refundCode : acc.role("bank");
        j.debit(into, net, `Refund from supplier - ${ref} (${party})`);
      } else {
        // The payable the credited bill raised (the usual one when no bill was picked).
        const billId = tx.details?.originalBillId?.trim();
        const linked = billId ? options.documentControlAccount?.(billId, "payable") : undefined;
        j.debit(linked && acc.has(linked) ? linked : acc.role("payable"), net, `Supplier credit - ${ref} (${party})`);
      }
      break;
    }

    // ---- Banking -------------------------------------------------------------------
    case "account-register": {
      // The bank or cash account this entry is for (older entries: the usual bank). Bank
      // charges always leave that account: on money in the account receives the amount less
      // them, on money out and transfers they go out with it.
      const direction = registerDirection(tx.details?.entryDirection);
      const picked = parseAccountCode(tx.details?.registerAccountCode);
      const bank = acc.has(picked) && acc.category(picked) === "ASSET" ? picked : acc.role("bank");
      const charges = Math.max(0, toKobo(toAmount(tx.details?.bankChargesNgn ?? 0)));
      const total = lines.reduce((sum, l) => sum + lineBaseKobo(l), 0);
      if (direction === "transfer") {
        const to = parseAccountCode(tx.details?.transferToAccountCode);
        if (!acc.has(to) || acc.category(to) !== "ASSET") {
          return { kind: "error", message: "Pick the bank or cash account the money was moved to." };
        }
        if (to === bank) {
          return { kind: "error", message: "A transfer has to go to a different account from the one it leaves." };
        }
        j.debit(to, total, `Transfer in from ${bank} ${acc.name(bank)} - ${ref}`);
        j.credit(bank, total + charges, `Transfer out to ${to} ${acc.name(to)} - ${ref}`);
        j.debit(acc.role("bankCharges"), charges, `Bank charges - ${ref}`);
        break;
      }
      const isIn = direction === "in";
      const memo = `${isIn ? "Money in" : "Money out"} - ${ref} (${party})`;
      for (const [i, line] of lines.entries()) {
        const amt = lineBaseKobo(line);
        if (amt === 0) continue;
        const other = acc.lineOr(line, isIn ? "revenue" : "expense");
        if (other === bank) {
          return {
            kind: "error",
            message: `Line ${i + 1} is on ${bank} ${acc.name(bank)}, the account this entry is for. Pick what the money was for, or use Transfer to move money between your accounts.`,
          };
        }
        const lineMemo = line.description?.trim() ? `${isIn ? "Money in" : "Money out"} - ${ref}: ${line.description.trim()}` : memo;
        if (isIn) j.credit(other, amt, lineMemo);
        else j.debit(other, amt, lineMemo);
      }
      if (isIn) {
        if (charges > total) return { kind: "error", message: "Bank charges can't be more than the money received." };
        j.debit(bank, total - charges, memo);
        j.debit(acc.role("bankCharges"), charges, `Bank charges - ${ref}`);
      } else {
        j.credit(bank, total + charges, memo);
        j.debit(acc.role("bankCharges"), charges, `Bank charges - ${ref}`);
      }
      break;
    }
    case "void-checks": {
      // An older void, saved without the cheque it voided: the bank back up, the payable reinstated.
      const t = lineTotals(tx, lines);
      j.debit(acc.role("bank"), t.subtotal, `Voided cheque - ${ref} (${party})`);
      j.credit(acc.role("payable"), t.subtotal, `Voided cheque reinstates payable - ${ref}`);
      break;
    }

    // ---- Time & payroll ------------------------------------------------------------
    case "time-expense": {
      // Hours on their own are not a cost to post: they are billed on a time & expense invoice.
      if (!ticketHasMoneyLines(lines)) {
        return { kind: "skip", reason: "Time only: the hours are billed on an invoice, so nothing posts.", stockMovements };
      }
      const t = lineTotals(tx, lines);
      for (const line of lines) {
        j.debit(acc.lineOr(line, "travelExpense", ["EXPENSE"]), lineBaseKobo(line), `Staff expense - ${ref} (${party})`);
      }
      // Only a ticket with VAT switched on touches (or creates) the input VAT account.
      if (t.vat > 0) j.debit(acc.role("inputVat"), t.vat, `Input VAT 7.5% - ${ref}`);
      // Paid by the staff member: owed back to them. On the company card or from petty cash: it
      // left that account (the one picked on the ticket, else the usual bank / cash account).
      const paidBy = ticketPaidBy(tx.paymentMethod);
      if (paidBy === "staff") {
        j.credit(acc.role("staffPayable"), t.subtotal + t.vat, `Owed to staff - ${ref} (${party})`);
      } else {
        const fromCode = parseAccountCode(tx.details?.paidFromAccountCode);
        const from =
          acc.has(fromCode) && acc.category(fromCode) === "ASSET" ? fromCode : acc.role(paidBy === "cash" ? "cash" : "bank");
        j.credit(from, t.subtotal + t.vat, `${paidBy === "cash" ? "Petty cash" : "Company card"} - ${ref} (${party})`);
      }
      break;
    }
    case "payroll-entry": {
      const problem = payslipProblem(tx.details);
      if (problem) return { kind: "error", message: problem };
      const slip = computePayslip(tx.details);
      const memo = `Payroll - ${ref} (${party})`;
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
      // An account is only looked up (and so only added to the chart) when something posts to it.
      if (slip.paye > 0) j.credit(ruleAccount("payePayableAccount", "payePayable"), toKobo(slip.paye), `${memo}: PAYE withheld`);
      const pension = toKobo(slip.employeePension + slip.employerPension);
      if (pension > 0) {
        j.credit(
          ruleAccount("pensionPayableAccount", "pensionPayable"),
          pension,
          `${memo}: Pension ${r.pensionEmployee}% + ${r.pensionEmployer}%`,
        );
      }
      if (slip.nhf > 0) j.credit(ruleAccount("nhfPayableAccount", "nhfPayable"), toKobo(slip.nhf), `${memo}: NHF ${r.nhf}%`);
      if (slip.loanRepayment > 0) j.credit(acc.role("staffLoans"), toKobo(slip.loanRepayment), `${memo}: loan repayment`);
      if (slip.unionDues > 0) j.credit(acc.role("staffDeductions"), toKobo(slip.unionDues), `${memo}: union dues`);
      if (slip.otherDeduction > 0) {
        j.credit(acc.role("staffDeductions"), toKobo(slip.otherDeduction), `${memo}: ${tx.details?.otherDeductionFor?.trim() || "other deduction"}`);
      }
      // Payslips saved before "Pay from" was added leave the main bank account, as they always did.
      const fromCode = parseAccountCode(tx.details?.payFromAccountCode);
      const from = acc.has(fromCode) && acc.category(fromCode) === "ASSET" ? fromCode : acc.role("bank");
      j.credit(from, toKobo(slip.netPay), `${memo}: net pay`);
      break;
    }
    case "select-for-payroll": {
      if (staffPayLines(tx.lineItems).length > 0) {
        // Built from staff records: one entry for the whole batch, deductions owed included.
        const problem = payrollBatchProblem(tx.lineItems);
        if (problem) return { kind: "error", message: problem };
        const p = payrollTotals(tx.lineItems);
        const memo = `Payroll - ${ref} (${p.staff} staff)`;
        const salaries = acc.role("salaries");
        const fromCode = parseAccountCode(tx.details?.payFromAccountCode);
        const from = acc.has(fromCode) && acc.category(fromCode) === "ASSET" ? fromCode : acc.role("bank");
        j.debit(salaries, toKobo(p.gross), `${memo}: gross pay`);
        // An account is only looked up (and so only added to the chart) when something posts to it.
        if (p.employerPension > 0) {
          j.debit(ruleAccount("pensionExpenseAccount", "salaries"), toKobo(p.employerPension), `${memo}: employer pension`);
        }
        if (p.nsitf > 0) {
          j.debit(ruleAccount("nsitfExpenseAccount", "salaries"), toKobo(p.nsitf), `${memo}: NSITF (employer)`);
          j.credit(ruleAccount("nsitfPayableAccount", "nsitfPayable"), toKobo(p.nsitf), `${memo}: NSITF owed`);
        }
        if (p.paye > 0) j.credit(ruleAccount("payePayableAccount", "payePayable"), toKobo(p.paye), `${memo}: PAYE withheld`);
        const pension = toKobo(p.employeePension) + toKobo(p.employerPension);
        if (pension > 0) {
          j.credit(ruleAccount("pensionPayableAccount", "pensionPayable"), pension, `${memo}: pension owed (staff + employer)`);
        }
        if (p.nhf > 0) j.credit(ruleAccount("nhfPayableAccount", "nhfPayable"), toKobo(p.nhf), `${memo}: NHF withheld`);
        if (p.loanRepayment > 0) j.credit(acc.role("staffLoans"), toKobo(p.loanRepayment), `${memo}: loan repayments`);
        j.credit(from, toKobo(p.net), `${memo}: net pay`);
        break;
      }
      // A batch of staff with their net pay: pay salaries straight from the bank.
      const t = lineTotals(tx, lines);
      j.debit(acc.role("salaries"), t.subtotal, `Payroll batch - ${ref}`);
      j.credit(acc.role("bank"), t.subtotal, `Payroll batch paid - ${ref}`);
      break;
    }

    // ---- Ledger & stock ------------------------------------------------------------
    case "general-journal": {
      const problem = journalPostingProblem(lines, options.chart);
      if (problem) return { kind: "error", message: problem };
      for (const line of lines) {
        const code = parseAccountCode(line.accountCode);
        const dr = toKobo(toAmount(line.debitNgn ?? 0));
        const cr = toKobo(toAmount(line.creditNgn ?? 0));
        if ((dr === 0 && cr === 0) || !acc.has(code)) continue;
        const memo = line.description?.trim() || `${party} - ${ref}`;
        j.debit(code, dr, memo);
        j.credit(code, cr, memo);
      }
      break;
    }
    case "inventory-adjustments": {
      for (const e of stockCountEntries(tx)) {
        const item = e.itemId ? itemsById.get(e.itemId) : undefined;
        const inv = item ? itemAccount(item, "glInventoryAcct", "inventory") : acc.role("inventory");
        const short = e.deltaQty < 0;
        // A shortage leaves at the item's IAS 2 cost; a gain comes in at the cost given for it.
        const atCost = Math.abs(e.deltaQty) * e.unitCost;
        const value = toKobo(short ? (movedCost(e.key) ?? atCost) : atCost);
        if (value === 0) continue;
        const reason = stockCountReason(e.count?.reason);
        const other = acc.role(reason.account);
        const memo = e.count
          ? `${reason.label}: ${Math.abs(e.deltaQty)} ${item?.name ?? "units"} ${short ? "short" : "over"} - ${ref}`
          : `Stock count ${short ? "shortage" : "gain"} - ${ref} (${party})`;
        j.debit(short ? other : inv, value, memo);
        j.credit(short ? inv : other, value, memo);
      }
      // A count that agrees with the books is still worth keeping; it has nothing to post.
      if (isStockCountSheet(tx) && j.totals().debit === 0) {
        return { kind: "skip", reason: "The count changes no value, so there is nothing to post.", stockMovements };
      }
      break;
    }
    case "assemblies": {
      if (isBuildSheet(tx)) {
        const made = tx.details?.itemId ? itemsById.get(tx.details.itemId) : undefined;
        if (!made) return { kind: "error", message: "Pick the item you built." };
        const apart = isTakingApart(tx.details);
        const finishedCost = toKobo(movedCost(BUILD_FINISHED_KEY) ?? 0);
        const finishedAccount = itemAccount(made, "glInventoryAcct", "inventory");
        const what = `${buildQuantity(tx.details)} ${made.name}`;
        // Parts lost by accident, or what a finished item cost beyond the parts got back from it.
        let lost = apart ? finishedCost : 0;
        if (apart) j.credit(finishedAccount, finishedCost, `Taken apart: ${what} - ${ref}`);
        else j.debit(finishedAccount, finishedCost, `Built: ${what} - ${ref}`);
        for (const [i, line] of (tx.lineItems ?? []).entries()) {
          if (!line.build) continue;
          if (line.build.kind === "cost") {
            const code = parseAccountCode(line.accountCode);
            const label = line.description?.trim() || "Other cost";
            // Only money already recorded as an expense moves into stock; cash never moves here.
            if (!acc.has(code) || acc.category(code) !== "EXPENSE") {
              return { kind: "error", message: `${label}: pick the expense account it was recorded in.` };
            }
            if (!apart) j.credit(code, toKobo(line.build.amountNgn), `${label} moved into stock - ${ref}`);
            continue;
          }
          const part = line.itemId ? itemsById.get(line.itemId) : undefined;
          if (!part) continue;
          const value = toKobo(movedCost(buildPartKey(i)) ?? 0);
          const partAccount = itemAccount(part, "glInventoryAcct", "inventory");
          if (apart) {
            j.debit(partAccount, value, `Got back: ${partTotal(line.build)} ${part.name} - ${ref}`);
            lost -= value;
          } else {
            j.credit(partAccount, value, `Used: ${partTotal(line.build)} ${part.name} - ${ref}`);
            lost += lostKobo(line.build, value);
          }
        }
        if (lost > 0) j.debit(acc.role("stockWriteOff"), lost, `${apart ? "Cost not recovered" : "Parts lost by accident"} - ${ref}`);
        break;
      }
      // Older builds: one typed cost, moved from raw materials to finished goods as it always was.
      const count = computeStockCount(tx.typeId, tx.details, tx.isPostedToLedger === true);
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
  "time-expense": "travelExpense",
  // Account register lines follow the entry's direction (bank-register-rules.ts), not one role.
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
    readonly lineItems?: readonly PostingLineInput[];
  },
): { readonly inNgn: number; readonly outNgn: number } {
  if (!isPostingTransaction(tx)) return { inNgn: 0, outNgn: 0 };
  // Withheld tax never moves through the bank: the cash is the total less WHT.
  const wht = WHT_TYPES.has(tx.typeId) ? toAmount(tx.whtAmountNgn ?? 0) : 0;
  const amount = toAmount(tx.amountNgn ?? 0) - wht;
  if (tx.typeId === "payroll-entry") {
    return { inNgn: 0, outNgn: Math.max(0, computePayslip(tx.details).netPay) };
  }
  // A batch built from staff: the net pay on its lines, whatever total was sent with it.
  if (tx.typeId === "select-for-payroll" && staffPayLines(tx.lineItems).length > 0) {
    return { inNgn: 0, outNgn: payrollTotals(tx.lineItems).net };
  }
  if (tx.typeId === "account-register") {
    // Charges leave the account with the entry; a transfer between the company's own accounts
    // is neither money in nor out, only its charges are.
    const charges = Math.max(0, toAmount(tx.details?.bankChargesNgn ?? 0));
    const direction = registerDirection(tx.details?.entryDirection);
    if (direction === "transfer") return { inNgn: 0, outNgn: roundNaira(charges) };
    return direction === "in"
      ? { inNgn: roundNaira(Math.max(0, amount - charges)), outNgn: 0 }
      : { inNgn: 0, outNgn: roundNaira(amount + charges) };
  }
  if (tx.typeId === "receive-money") {
    // Bank / Paystack charges never reach the account either.
    const charges = Math.min(toAmount(tx.details?.bankChargesNgn ?? 0), Math.max(0, amount));
    return { inNgn: amount - charges, outNgn: 0 };
  }
  if (tx.typeId === "write-checks") {
    // The bank's charges leave the account with the cheque.
    const charges = Math.max(0, toAmount(tx.details?.bankChargesNgn ?? 0));
    return { inNgn: 0, outNgn: Math.round((amount + charges) * 100) / 100 };
  }
  if (tx.typeId === "payments") {
    // An advance already held pays part of it; the bank's charges leave the account too.
    const used = Math.min(Math.max(0, toAmount(tx.details?.advanceAppliedNgn ?? 0)), Math.max(0, amount));
    const charges = Math.max(0, toAmount(tx.details?.bankChargesNgn ?? 0));
    return { inNgn: 0, outNgn: Math.round((amount - used + charges) * 100) / 100 };
  }
  if (CASH_IN_TYPES.has(tx.typeId)) return { inNgn: amount, outNgn: 0 };
  if (CASH_OUT_TYPES.has(tx.typeId)) return { inNgn: 0, outNgn: amount };
  return { inNgn: 0, outNgn: 0 };
}
