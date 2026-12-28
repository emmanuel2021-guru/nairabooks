/**
 * Server call for supplier payment runs: approve one within the signed-in member's approval
 * limit (app/api/payment-runs/approve). The rules are in payment-run-rules.ts.
 */
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import type { PaymentRunApproval } from "@/lib/payment-run-approval-bff";

export type RunApprovalOutcome =
  | { readonly kind: "approved"; readonly approval: PaymentRunApproval }
  | { readonly kind: "needs-approval"; readonly message: string }
  | { readonly kind: "error"; readonly message: string };

const OFFLINE = "the server couldn't be reached. Try again when you are back online.";

export async function requestRunApproval(run: TransactionRecord): Promise<RunApprovalOutcome> {
  try {
    const res = await fetch("/api/payment-runs/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ record: run }),
    });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.ok && data && typeof data.approvedAt === "string") {
      return { kind: "approved", approval: data as unknown as PaymentRunApproval };
    }
    const message = data && typeof data.message === "string" ? data.message : `HTTP ${res.status}`;
    if (res.status === 403 && data?.code === "APPROVAL_LIMIT_EXCEEDED") return { kind: "needs-approval", message };
    return { kind: "error", message };
  } catch {
    return { kind: "error", message: OFFLINE };
  }
}

/** Save the bank upload file in the browser. */
export function downloadTextFile(fileName: string, text: string, type = "text/csv;charset=utf-8"): void {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
