import type { TransactionTypeId } from "@/components/transactions/transactions-data";
import { getTransactionTypeMeta } from "@/components/transactions/transactions-data";
import { loadTransactions } from "@/components/transactions/transactions-store";
import type { RecordModuleId } from "@/components/admin/admin-maintain-data";
import { MODULE_EDITOR_BLUEPRINTS } from "@/components/admin/admin-editor-schemas";
import { loadAdminRecords } from "@/components/admin/admin-store";
import { suggestAccountCode } from "@/components/admin/account-rules";

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Returns the next sequential transaction reference for the active company, starting at 1.
 * Example for a new company:
 * - sales-invoicing -> INV-2026-001
 * - quotes-sales-orders -> QUO-2026-001
 * - general-journal -> JV-2026-001
 */
export function getNextTransactionReference(
  typeId: TransactionTypeId,
  workspaceId?: string,
  year = 2026,
  /** Highest number the server has given out (removed documents included), when known. */
  lastIssued = 0,
): string {
  const meta = getTransactionTypeMeta(typeId);
  const prefix = meta.refPrefix || "TX-";
  const records = loadTransactions(workspaceId);

  // This year's numbers (INV-2026-001) or older ones without a year (INV-001). Another year's
  // number is not one of these: its year must never be read as a sequence.
  const pattern = new RegExp(
    `^${escapeRegex(prefix)}(?:${year}-(\\d+)|(\\d+)(?![\\d-]))`,
    "i",
  );

  let maxSeq = lastIssued;
  for (const tx of records) {
    if (tx.typeId === typeId || tx.reference.startsWith(prefix)) {
      const match = tx.reference.match(pattern);
      const digits = match?.[1] ?? match?.[2];
      if (digits) {
        const val = Number.parseInt(digits, 10);
        if (!Number.isNaN(val) && val > maxSeq) {
          maxSeq = val;
        }
      }
    }
  }

  const nextSeq = maxSeq + 1;
  const padded = String(nextSeq).padStart(3, "0");
  return `${prefix}${year}-${padded}`;
}

/**
 * Returns the next sequential admin record code for the active company, starting at 1.
 * Example for a new company:
 * - customers -> CUS-001
 * - vendors -> VND-001
 * - inventory -> SKU-001
 * - jobs -> JOB-001
 * - employees -> EMP-001
 */
export function getNextAdminRecordCode(
  moduleId: RecordModuleId,
  workspaceId?: string,
  parentGroupCode?: string,
): string {
  const blueprint = MODULE_EDITOR_BLUEPRINTS[moduleId] as
    | (typeof MODULE_EDITOR_BLUEPRINTS)[RecordModuleId]
    | undefined;
  const prefix = blueprint?.idPrefix || (moduleId === "assets" ? "FA-" : "REC-");
  const allRecords = loadAdminRecords(workspaceId);

  if (moduleId === "accounts") {
    // Next free code under the parent group (1500 → 1510 …), never one already in use.
    return suggestAccountCode(allRecords, parentGroupCode ?? "1500");
  }

  const moduleRecords = allRecords.filter((r) => r.module === moduleId);
  const pattern = new RegExp(`^${escapeRegex(prefix)}(\\d+)`, "i");

  let maxSeq = 0;
  for (const rec of moduleRecords) {
    const match = rec.code.match(pattern);
    if (match && match[1]) {
      const val = Number.parseInt(match[1], 10);
      if (!Number.isNaN(val) && val > maxSeq) {
        maxSeq = val;
      }
    }
  }

  const nextSeq = maxSeq + 1;
  const padded = String(nextSeq).padStart(3, "0");
  return `${prefix}${padded}`;
}
