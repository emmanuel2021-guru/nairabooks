/**
 * Server call for supplier payments: approve one within the signed-in member's approval limit
 * (app/api/payments/approve). The rules are in supplier-payment-rules.ts.
 */
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import type { PaymentApproval } from "@/lib/supplier-payment-bff";

export type PaymentApprovalOutcome =
  | { readonly kind: "approved"; readonly approval: PaymentApproval }
  | { readonly kind: "needs-approval"; readonly message: string }
  | { readonly kind: "error"; readonly message: string };

const OFFLINE = "the server couldn't be reached. Try again when you are back online.";

export async function requestPaymentApproval(payment: TransactionRecord): Promise<PaymentApprovalOutcome> {
  try {
    const res = await fetch("/api/payments/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ record: payment }),
    });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.ok && data && typeof data.approvedAt === "string") {
      return { kind: "approved", approval: data as unknown as PaymentApproval };
    }
    const message = data && typeof data.message === "string" ? data.message : `HTTP ${res.status}`;
    if (res.status === 403 && data?.code === "APPROVAL_LIMIT_EXCEEDED") return { kind: "needs-approval", message };
    return { kind: "error", message };
  } catch {
    return { kind: "error", message: OFFLINE };
  }
}
