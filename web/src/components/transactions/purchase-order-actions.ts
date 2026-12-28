/**
 * Server calls for purchase orders: issue (or approve) one within the signed-in member's
 * approval limit, and email an issued one to the supplier. The rules are in purchase-order-rules.ts.
 */
import { flushRecordPushes } from "@/components/records/records-sync";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import type { PurchaseOrderApproval } from "@/lib/purchase-order-approval-bff";

export type IssueOutcome =
  | { readonly kind: "approved"; readonly approval: PurchaseOrderApproval }
  | { readonly kind: "needs-approval"; readonly message: string }
  | { readonly kind: "error"; readonly message: string };

const OFFLINE = "the server couldn't be reached. Try again when you are back online.";

/** Ask the server to issue the order: approved within the member's limit, or it must wait. */
export async function requestOrderIssue(order: TransactionRecord): Promise<IssueOutcome> {
  try {
    const res = await fetch("/api/purchase-orders/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ record: { ...order, vatEnabled: order.vatAmountNgn > 0 } }),
    });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.ok && data && typeof data.approvedAt === "string") {
      return { kind: "approved", approval: data as unknown as PurchaseOrderApproval };
    }
    const message = data && typeof data.message === "string" ? data.message : `HTTP ${res.status}`;
    if (res.status === 403 && data?.code === "APPROVAL_LIMIT_EXCEEDED") return { kind: "needs-approval", message };
    return { kind: "error", message };
  } catch {
    return { kind: "error", message: OFFLINE };
  }
}

export type EmailOutcome = { readonly ok: true; readonly sentTo: string } | { readonly ok: false; readonly message: string };

/** Email a saved, issued order to the supplier (a just-saved order reaches the server shortly). */
export async function emailOrderToSupplier(transactionId: string): Promise<EmailOutcome> {
  flushRecordPushes();
  for (let attempt = 0; attempt <= 4; attempt++) {
    try {
      const res = await fetch("/api/purchase-orders/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactionId }),
      });
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (res.ok && data && typeof data.sentTo === "string") return { ok: true, sentTo: data.sentTo };
      if (res.status === 404 && attempt < 4) {
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      return { ok: false, message: data && typeof data.message === "string" ? data.message : `HTTP ${res.status}` };
    } catch {
      return { ok: false, message: "Couldn't reach the server. Check your connection and try again." };
    }
  }
  return { ok: false, message: "The order hasn't reached the server yet. Try sending it again shortly." };
}
