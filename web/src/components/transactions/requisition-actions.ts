/**
 * Server calls for purchase request batches: approve one, and turn an approved one into draft
 * purchase orders (one per supplier). The rules themselves are in requisition-rules.ts.
 */
import { upsertTransaction } from "@/components/transactions/transactions-store";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import {
  buildPurchaseOrders,
  conversionIssue,
  markConverted,
  type ConvertedOrder,
  type RequisitionParty,
} from "@/components/transactions/requisition-rules";
import type { RequisitionApproval } from "@/lib/requisition-approval-bff";

type Outcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

async function messageOf(res: Response): Promise<string> {
  const data = (await res.json().catch(() => null)) as { message?: unknown } | null;
  return data && typeof data.message === "string" ? data.message : `HTTP ${res.status}`;
}

/**
 * Save a document through the server (which issues its number) and keep it in this browser's
 * list. Purchase requests and purchase orders don't post, so nothing reaches the books.
 */
export async function saveDocument(
  record: TransactionRecord,
  options: { readonly autoReference?: boolean } = {},
): Promise<Outcome<TransactionRecord>> {
  try {
    const res = await fetch("/api/transactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...record,
        vatEnabled: record.vatAmountNgn > 0,
        ...(options.autoReference ? { autoReference: true } : {}),
      }),
    });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !data || typeof data.posted !== "boolean") {
      const message = data && typeof data.message === "string" ? data.message : `HTTP ${res.status}`;
      return { ok: false, message };
    }
    const reference = typeof data.reference === "string" && data.reference.trim() ? data.reference : record.reference;
    const saved: TransactionRecord = { ...record, reference, isPostedToLedger: data.posted === true };
    upsertTransaction(saved);
    return { ok: true, value: saved };
  } catch {
    return { ok: false, message: "the server couldn't be reached. Try again when you are back online." };
  }
}

/** Ask the server to approve a batch waiting for approval (it checks the approver's limit). */
export async function requestApproval(batch: TransactionRecord): Promise<Outcome<RequisitionApproval>> {
  try {
    const res = await fetch("/api/requisitions/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ record: batch }),
    });
    if (!res.ok) return { ok: false, message: await messageOf(res) };
    return { ok: true, value: (await res.json()) as RequisitionApproval };
  } catch {
    return { ok: false, message: "the server couldn't be reached. Try again when you are back online." };
  }
}

/**
 * Make a draft purchase order for each supplier on an approved batch, then mark the batch
 * Converted with links to them. If one fails, the orders already made are kept on the batch and
 * trying again makes only the rest.
 */
export async function convertToPurchaseOrders(
  batch: TransactionRecord,
  suppliers: readonly RequisitionParty[],
  today: string,
): Promise<{ readonly batch: TransactionRecord; readonly made: readonly ConvertedOrder[]; readonly error?: string }> {
  const issue = conversionIssue(batch.lineItems);
  if (issue) return { batch, made: [], error: issue };
  const stamp = Date.now();
  const orders = buildPurchaseOrders(batch, suppliers, today, (i) => `tx-purchase-orders-${stamp}-${i + 1}`);
  const made: ConvertedOrder[] = [];
  let error: string | undefined;
  for (const order of orders) {
    const saved = await saveDocument(order, { autoReference: true });
    if (!saved.ok) {
      error = `The purchase order for ${order.counterparty} wasn't made: ${saved.message}`;
      break;
    }
    made.push({ id: saved.value.id, reference: saved.value.reference, supplier: order.counterparty });
  }
  if (made.length === 0 && error) return { batch, made, error };
  // Converted only once every supplier has an order; until then the batch stays approved,
  // with the orders made so far listed on it.
  const withOrders = markConverted(batch, made, new Date(stamp).toISOString());
  const updated = error ? { ...withOrders, status: batch.status } : withOrders;
  const saved = await saveDocument(updated);
  if (!saved.ok) {
    return { batch: updated, made, error: error ?? `The orders were made, but the request wasn't updated: ${saved.message}` };
  }
  return { batch: saved.value, made, error };
}
