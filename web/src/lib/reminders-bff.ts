/**
 * Payment reminders for overdue customer invoices, emailed from the company's own name to
 * the customer's billing email (Admin → Customers). At most one reminder per invoice a day.
 */
import { recordAuditTrailForMutation, type AuthorizedActorContext } from "@/lib/auth-bff";
import { getCompanyProfile } from "@/lib/company-profile";
import { isEmailDeliveryAvailable, sendEmail, simpleEmailHtml } from "@/lib/email";
import { listOverdueInvoices } from "@/lib/overview-bff";
import { readDocument, writeDocument } from "@/lib/persistence";

const REMINDER_GAP_MS = 24 * 60 * 60 * 1000;

interface CustomerRecord {
  readonly id: string;
  readonly module: string;
  readonly name: string;
  readonly details?: Readonly<Record<string, string>>;
}

export interface ReminderSent {
  readonly invoiceRef: string;
  readonly sentTo: string;
  readonly sentAt: string;
}

type ReminderResult =
  | { readonly status: 200; readonly body: ReminderSent }
  | { readonly status: number; readonly body: { readonly code: string; readonly message: string } };

function remindersKey(workspaceId: string): string {
  return `reminders:${workspaceId}`;
}

/** When each invoice (by transaction id) was last reminded. */
export function lastRemindersFor(workspaceId: string): Readonly<Record<string, string>> {
  return readDocument<Record<string, string>>(remindersKey(workspaceId)) ?? {};
}

function fail(status: number, code: string, message: string): ReminderResult {
  return { status, body: { code, message } };
}

function formatDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-NG", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export async function sendPaymentReminderViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  now: Date = new Date(),
): Promise<ReminderResult> {
  let transactionId = "";
  try {
    const obj = JSON.parse(rawJsonText) as { transactionId?: unknown };
    transactionId = typeof obj.transactionId === "string" ? obj.transactionId : "";
  } catch {
    return fail(400, "VALIDATION_ERROR", "Malformed JSON payload.");
  }
  if (!transactionId) return fail(400, "VALIDATION_ERROR", "transactionId is required.");
  if (!isEmailDeliveryAvailable()) {
    return fail(503, "EMAIL_NOT_CONFIGURED", "Email is not set up on this server yet, so reminders cannot be sent.");
  }

  const today = now.toISOString().slice(0, 10);
  const invoice = listOverdueInvoices(ctx.workspaceId, today).find((i) => i.id === transactionId);
  if (!invoice) {
    return fail(404, "NOT_OVERDUE", "That invoice is not overdue any more (or was not found).");
  }

  const records = readDocument<unknown>(`records:admin-records:${ctx.workspaceId}`);
  const customers = (Array.isArray(records) ? (records as CustomerRecord[]) : []).filter(
    (r) => r && r.module === "customers",
  );
  const customer =
    (invoice.counterpartyId ? customers.find((c) => c.id === invoice.counterpartyId) : undefined) ??
    customers.find((c) => c.name.trim().toLowerCase() === invoice.clientName.trim().toLowerCase());
  const to = customer?.details?.email?.trim() ?? "";
  if (!to) {
    return fail(
      422,
      "NO_CUSTOMER_EMAIL",
      `${invoice.clientName} has no billing email. Add one in Admin → Customers, then try again.`,
    );
  }

  const sentLog = { ...lastRemindersFor(ctx.workspaceId) };
  const last = sentLog[invoice.id];
  if (last && now.getTime() - Date.parse(last) < REMINDER_GAP_MS) {
    return fail(429, "ALREADY_REMINDED", `A reminder for ${invoice.invoiceRef} was already sent in the last 24 hours.`);
  }

  const company = getCompanyProfile(ctx.workspaceId);
  const contact = company.replyToEmail ? ` If you have already paid, or have questions, reply to this email.` : "";
  const lines = [
    `Dear ${customer?.name ?? invoice.clientName},`,
    `This is a friendly reminder that invoice ${invoice.invoiceRef} from ${company.legalName}, due on ${formatDate(invoice.due)}, is ${invoice.daysOverdue} days overdue. The amount still owed is ${invoice.amountNgn}.`,
    `Please arrange payment at your earliest convenience.${contact}`,
    `Thank you,`,
    company.senderName,
  ];
  const sent = await sendEmail({
    to,
    subject: `Payment reminder: invoice ${invoice.invoiceRef} is overdue`,
    text: lines.join("\n\n"),
    html: simpleEmailHtml({
      heading: `Invoice ${invoice.invoiceRef} is overdue`,
      paragraphs: lines,
      footer: [company.legalName, company.address, company.tinNumber ? `TIN ${company.tinNumber}` : ""]
        .filter(Boolean)
        .join(" · "),
    }),
    fromName: company.senderName,
    ...(company.replyToEmail ? { replyTo: company.replyToEmail } : {}),
  });
  if (!sent.ok) return fail(502, "EMAIL_FAILED", `The reminder could not be sent: ${sent.error}`);

  const sentAt = now.toISOString();
  sentLog[invoice.id] = sentAt;
  writeDocument(remindersKey(ctx.workspaceId), sentLog);
  recordAuditTrailForMutation({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: "PAYMENT_REMINDER_SENT",
    entityType: "Transaction",
    entityId: invoice.id,
    payload: { invoiceRef: invoice.invoiceRef, sentTo: to, amountNgn: invoice.amountNgn },
  });
  return { status: 200, body: { invoiceRef: invoice.invoiceRef, sentTo: to, sentAt } };
}
