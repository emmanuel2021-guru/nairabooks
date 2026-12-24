/**
 * Customers, vendors and employees are linked to transactions by their Admin record ID
 * (`counterpartyId`). The display name is kept on the transaction too, and renaming the
 * record rewrites that name on every linked transaction so lists and reports stay in step.
 * Transactions saved before IDs existed are matched by name and get the ID on rename.
 */
import type { AdminRecord, RecordModuleId } from "@/components/admin/admin-maintain-data";
import {
  getTransactionTypeMeta,
  type TransactionRecord,
  type TransactionTypeId,
} from "@/components/transactions/transactions-data";

const CUSTOMER_TYPES = new Set<TransactionTypeId>([
  "quotes-sales-orders",
  "sales-invoicing",
  "receive-money",
  "credit-memos",
  "invoice-time-expenses",
]);

/** Which Admin list a transaction type's counterparty comes from. */
export function counterpartyModuleFor(typeId: TransactionTypeId): RecordModuleId {
  // A bank deposit is "to" one of the company's own bank accounts, not a customer.
  if (typeId === "select-for-deposit") return "accounts";
  const pillar = getTransactionTypeMeta(typeId).pillar;
  if (pillar === "money-in" || CUSTOMER_TYPES.has(typeId)) return "customers";
  if (pillar === "time-payroll") return "employees";
  return "vendors";
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The Admin record (of the right list) a counterparty name refers to, if any. */
export function findCounterpartyRecord(
  records: readonly AdminRecord[],
  module: RecordModuleId,
  name: string,
): AdminRecord | undefined {
  return records.find((r) => r.module === module && sameName(r.name, name));
}

/** True when the transaction belongs to this party: by ID, or by name for older records. */
export function isTransactionForParty(tx: TransactionRecord, rec: AdminRecord): boolean {
  if (tx.counterpartyId) return tx.counterpartyId === rec.id;
  // A journal's title says what it is for; it only looks like a supplier's name by chance.
  if (tx.typeId === "general-journal") return false;
  return counterpartyModuleFor(tx.typeId) === rec.module && sameName(tx.counterparty, rec.name);
}

/**
 * After a party record is saved with a new name, carry the name (and the ID) onto every
 * transaction that belongs to it. Returns null when nothing changed.
 */
export function renamePartyInTransactions(
  transactions: readonly TransactionRecord[],
  previous: AdminRecord,
  next: AdminRecord,
): readonly TransactionRecord[] | null {
  if (previous.id !== next.id || previous.name === next.name) return null;
  let changed = false;
  const updated = transactions.map((tx) => {
    if (!isTransactionForParty(tx, previous)) return tx;
    changed = true;
    return { ...tx, counterparty: next.name, counterpartyId: next.id };
  });
  return changed ? updated : null;
}

/**
 * The second line of a customer / supplier in a picker: their email (else phone) and the
 * payment terms that will actually be applied, from their Admin settings. The free-text
 * contact note is used only when neither is set, so the list never shows terms that differ
 * from the ones the document takes.
 */
export function partyPickerNote(record: Pick<AdminRecord, "details" | "contactOrNote" | "category">): string {
  const d = record.details ?? {};
  const contact = d.email?.trim() || d.phone1?.trim() || "";
  const terms = d.paymentTerms?.trim() || "";
  const parts = [contact, terms ? `Terms: ${terms}` : ""].filter(Boolean);
  if (parts.length > 0) return parts.join(" · ");
  return record.contactOrNote?.trim() || record.category || "";
}
