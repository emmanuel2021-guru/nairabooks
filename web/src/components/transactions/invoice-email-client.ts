"use client";

/**
 * Ask the server to email a saved invoice to the customer. A just-saved invoice reaches the
 * server a moment after posting, so "not found" is retried a few times first.
 */
import { flushRecordPushes } from "@/components/records/records-sync";

export type InvoiceEmailOutcome =
  | { readonly ok: true; readonly sentTo: string }
  | { readonly ok: false; readonly message: string };

const RETRIES = 4;
const WAIT_MS = 800;

export async function emailInvoiceToCustomer(transactionId: string): Promise<InvoiceEmailOutcome> {
  return emailDocument("/api/invoices/email", transactionId, "invoice");
}

/** Ask the server to email a saved, posted receipt to the customer. */
export async function emailReceiptToCustomer(transactionId: string): Promise<InvoiceEmailOutcome> {
  return emailDocument("/api/receipts/email", transactionId, "receipt");
}

/** Email the remittance advice for a posted supplier payment to the supplier (Admin → Vendors). */
export async function emailRemittanceToSupplier(transactionId: string): Promise<InvoiceEmailOutcome> {
  return emailDocument("/api/payments/email", transactionId, "payment");
}

/** Email a posted payslip to the employee it is for (their address in Admin → Employees). */
export async function emailPayslipToEmployee(transactionId: string): Promise<InvoiceEmailOutcome> {
  return emailDocument("/api/payroll/email", transactionId, "payslip");
}

async function emailDocument(url: string, transactionId: string, word: string): Promise<InvoiceEmailOutcome> {
  flushRecordPushes();
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactionId }),
      });
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (res.ok && data && typeof data.sentTo === "string") return { ok: true, sentTo: data.sentTo };
      if (res.status === 404 && attempt < RETRIES) {
        await new Promise((r) => setTimeout(r, WAIT_MS));
        continue;
      }
      return { ok: false, message: data && typeof data.message === "string" ? data.message : `HTTP ${res.status}` };
    } catch {
      return { ok: false, message: "Couldn't reach the server. Check your connection and try again." };
    }
  }
  return { ok: false, message: `The ${word} hasn't reached the server yet. Try emailing it again shortly.` };
}
