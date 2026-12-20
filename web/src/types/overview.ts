export type OverviewTimeframeId = "month" | "quarter" | "ytd";

export interface CashflowBarPoint {
  readonly label: string;
  readonly inflowPct: number;
  readonly outflowPct: number;
  readonly inflowNgn: string;
  readonly outflowNgn: string;
  readonly isCurrent?: boolean;
}

export interface ExpenseCategoryItem {
  readonly id: string;
  readonly label: string;
  readonly proCode: string;
  readonly amountNgn: string;
  readonly sharePct: number;
  readonly barClass: string;
}

export interface TimeframeSnapshot {
  readonly id: OverviewTimeframeId;
  readonly label: string;
  readonly rangeNote: string;
  readonly netIncomeNgn: string;
  readonly netIncomeDelta: string;
  readonly cashFlowBars: readonly CashflowBarPoint[];
  readonly cashFlowSummary: string;
  readonly topExpenses: readonly ExpenseCategoryItem[];
  readonly unreconciledCount: number;
  /** Cash received and paid out within this period (short form, e.g. "₦28.4M"). */
  readonly moneyInNgn: string;
  readonly moneyOutNgn: string;
}

export interface OverdueInvoiceItem {
  readonly id: string;
  readonly clientName: string;
  readonly daysOverdue: number;
  readonly amountNgn: string;
  readonly invoiceRef: string;
}

/** A supplier bill (or tax) still to pay. Negative `daysUntilDue` means it is late. */
export interface UpcomingBillItem {
  readonly id: string;
  readonly vendorName: string;
  readonly billRef: string;
  readonly daysUntilDue: number;
  readonly amountNgn: string;
}

/** Overview figures computed from a company's own books. */
export interface LiveOverviewData {
  readonly timeframes: Readonly<Record<OverviewTimeframeId, TimeframeSnapshot>>;
  /** The three oldest overdue invoices. */
  readonly overdueInvoices: readonly OverdueInvoiceItem[];
  readonly overdueCount: number;
  /** Everything overdue customers owe, e.g. "₦2,150,000.00". */
  readonly overdueTotalNgn: string;
  /** The next three unpaid supplier bills, soonest due first (late ones lead). */
  readonly upcomingBills: readonly UpcomingBillItem[];
  /** Unpaid bills that are late or due within 7 days. */
  readonly billsDueSoonCount: number;
}
