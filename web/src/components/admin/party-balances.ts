/**
 * Live customer / vendor balances: the opening balance typed on the Admin record plus every
 * posted transaction for that party (linked by record ID, or by name for older ones), using the same receivable/payable
 * movements as the ledger and the aging reports.
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { creditMemoSettlement, isPostingTransaction, settledDocumentsAmount, supplierCreditSettlement, toAmount } from "@/lib/posting-rules";
import { isTransactionForParty } from "@/components/transactions/party-links";
import { raisesSupplierPayable } from "@/lib/goods-receipt-posting";
import { runAmountForSupplier, runHasLineSuppliers } from "@/components/transactions/payment-run-rules";

/** + increases what the customer owes us, - reduces it. */
const RECEIVABLE_MOVES: Readonly<Record<string, 1 | -1>> = {
  "sales-invoicing": 1,
  "invoice-time-expenses": 1,
  "finance-charge": 1,
  "receive-money": -1,
  "credit-memos": -1,
};

/** + increases what we owe the vendor, - reduces it. */
const PAYABLE_MOVES: Readonly<Record<string, 1 | -1>> = {
  bills: 1,
  "purchases-receive-inventory": 1,
  "void-checks": 1,
  payments: -1,
  "select-for-payment": -1,
  "vendor-credit-memos": -1,
};

/** What this transaction adds to the party's balance (WHT withheld is not owed). */
function movement(tx: TransactionRecord, moves: Readonly<Record<string, 1 | -1>>): number {
  // A refund leaves the balance as it was; a refund of credit adds back what was refunded.
  if (tx.typeId === "credit-memos" && moves === RECEIVABLE_MOVES) return -creditMemoSettlement(tx).amount;
  // A supplier credit takes off the total less the WHT its bill held back; a refund takes off nothing.
  if (tx.typeId === "vendor-credit-memos" && moves === PAYABLE_MOVES) return -supplierCreditSettlement(tx).amount;
  // A goods receipt waiting for its bill, or paid on delivery, is not owed to the supplier.
  if (!raisesSupplierPayable(tx)) return 0;
  const sign = moves[tx.typeId];
  if (!sign) return 0;
  // A supplier payment takes off only what it pays towards bills and amounts owed: items bought
  // for cash on it were never owed, and an advance waits as an asset until it is used.
  if (tx.typeId === "payments" && moves === PAYABLE_MOVES) return -settledDocumentsAmount(tx);
  const amount = sign > 0 ? tx.amountNgn - (tx.whtAmountNgn || 0) : tx.amountNgn;
  return sign * amount;
}

/** Opening balance on the record, signed to the party's normal side (DR customers, CR vendors). */
function openingBalance(rec: AdminRecord, normalSide: "DR" | "CR"): number {
  const amount = toAmount(rec.primaryMetricValue.replace(/\s*(DR|CR)\s*$/i, ""));
  const side = rec.balanceSide ?? (/CR\s*$/i.test(rec.primaryMetricValue) ? "CR" : "DR");
  return side === normalSide ? amount : -amount;
}

function formatBalance(amount: number): string {
  return `₦${Math.abs(amount).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function livePartyBalance(
  rec: AdminRecord,
  transactions: readonly TransactionRecord[],
): number | null {
  const isCustomer = rec.module === "customers";
  if (!isCustomer && rec.module !== "vendors") return null;
  const moves = isCustomer ? RECEIVABLE_MOVES : PAYABLE_MOVES;
  let balance = openingBalance(rec, isCustomer ? "DR" : "CR");
  for (const tx of transactions) {
    if (!isPostingTransaction(tx)) continue;
    // A payment run pays several suppliers: each line names whose bill it pays.
    if (!isCustomer && tx.typeId === "select-for-payment" && runHasLineSuppliers(tx.lineItems)) {
      balance -= runAmountForSupplier(tx, rec.name);
      continue;
    }
    if (isTransactionForParty(tx, rec)) balance += movement(tx, moves);
  }
  return Math.round(balance * 100) / 100;
}

/** Records for display, with customers' and vendors' balances brought up to date. */
export function withLivePartyBalances(
  records: readonly AdminRecord[],
  transactions: readonly TransactionRecord[],
): readonly AdminRecord[] {
  return records.map((rec) => {
    const balance = livePartyBalance(rec, transactions);
    if (balance === null) return rec;
    const normal = rec.module === "customers" ? "DR" : "CR";
    const side = balance >= 0 ? normal : normal === "DR" ? "CR" : "DR";
    return { ...rec, primaryMetricValue: `${formatBalance(balance)} ${side}`, balanceSide: side };
  });
}
