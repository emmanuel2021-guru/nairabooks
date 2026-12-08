/**
 * Which transaction types can be printed, as which document, and which can also be printed
 * as a narrow POS (thermal printer) receipt.
 */
import type { RecordModuleId } from "@/components/admin/admin-maintain-data";
import type { TransactionTypeId } from "@/components/transactions/transactions-data";

export type PrintKind =
  | "invoice" // customer documents: invoice, quotation, credit note
  | "supplier-document" // to a supplier: purchase order, debit note
  | "receipt" // money received from a customer
  | "payment-voucher" // money paid out, signed off internally and by the payee
  | "goods-received" // goods received note for the store
  | "payslip"
  | "journal";

export interface PrintableTypeMeta {
  readonly title: string;
  readonly kind: PrintKind;
  /** Where the counterparty's details come from. */
  readonly partyModule?: RecordModuleId;
  /** Also offered as a POS-sized slip. */
  readonly pos?: boolean;
}

export const PRINTABLE_TYPES: Partial<Record<TransactionTypeId, PrintableTypeMeta>> = {
  "sales-invoicing": { title: "Invoice", kind: "invoice", partyModule: "customers", pos: true },
  "invoice-time-expenses": { title: "Invoice", kind: "invoice", partyModule: "customers" },
  "finance-charge": { title: "Finance Charge Invoice", kind: "invoice", partyModule: "customers" },
  "quotes-sales-orders": { title: "Quotation", kind: "invoice", partyModule: "customers" },
  "credit-memos": { title: "Credit Note", kind: "invoice", partyModule: "customers" },
  "receive-money": { title: "Receipt", kind: "receipt", partyModule: "customers", pos: true },
  "purchase-orders": { title: "Purchase Order", kind: "supplier-document", partyModule: "vendors" },
  "vendor-credit-memos": { title: "Debit Note", kind: "supplier-document", partyModule: "vendors" },
  "purchases-receive-inventory": { title: "Goods Received Note", kind: "goods-received", partyModule: "vendors" },
  payments: { title: "Payment Voucher", kind: "payment-voucher", partyModule: "vendors" },
  "write-checks": { title: "Payment Voucher", kind: "payment-voucher", partyModule: "vendors" },
  "payroll-entry": { title: "Payslip", kind: "payslip", partyModule: "employees" },
  "general-journal": { title: "Journal Voucher", kind: "journal" },
};

/** Kept for existing callers: the document title per printable type. */
export const PRINTABLE_DOCUMENT_TITLES: Partial<Record<TransactionTypeId, string>> = Object.fromEntries(
  Object.entries(PRINTABLE_TYPES).map(([id, meta]) => [id, meta!.title]),
);

export function isPrintableDocumentType(typeId: string): typeId is TransactionTypeId {
  return Object.prototype.hasOwnProperty.call(PRINTABLE_TYPES, typeId);
}

export function supportsPosReceipt(typeId: string): typeId is TransactionTypeId {
  return isPrintableDocumentType(typeId) && PRINTABLE_TYPES[typeId]!.pos === true;
}

/** Settlement screens (receipts, payments) only count ticked or manually added lines. */
export function printedLines<T extends { entryKind?: string; selected?: boolean; quantity: number; unitPriceNgn: number; description: string }>(
  typeId: string,
  lines: readonly T[],
): T[] {
  const settlement = typeId === "receive-money" || typeId === "payments";
  return lines.filter((l) => {
    if (settlement && l.entryKind !== "manual-item" && l.selected === false) return false;
    return (l.quantity || 0) * (l.unitPriceNgn || 0) !== 0 || l.description.trim() !== "";
  });
}
