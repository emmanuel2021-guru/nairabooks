/**
 * Email a posted customer invoice to the customer's billing email (Admin → Customers), from
 * the company's own name: what was billed, the totals, the due date and how to pay.
 */
import { recordAuditTrailForMutation, type AuthorizedActorContext } from "@/lib/auth-bff";
import { getCompanyProfile } from "@/lib/company-profile";
import { isEmailDeliveryAvailable, sendEmail, simpleEmailHtml } from "@/lib/email";
import { readDocument, writeDocument } from "@/lib/persistence";
import {
  computeRecordTotals,
  creditMemoKind,
  isPostingTransaction,
  type PostingTransactionInput,
} from "@/lib/posting-rules";

const INVOICE_TYPES = new Set(["sales-invoicing", "invoice-time-expenses", "finance-charge", "credit-memos"]);

/** What a credit note tells the customer about how the credit was given. */
function creditNoteOutcome(doc: StoredInvoice, total: number, invoiceRef: string | undefined): string {
  const kind = creditMemoKind(doc.paymentMethod);
  if (kind === "refund") return `We have refunded ${naira(total)} to you.`;
  if (kind === "refund-credit") return `We have refunded ${naira(total)} of the credit on your account.`;
  return invoiceRef
    ? `${naira(total)} has been taken off invoice ${invoiceRef}.`
    : `${naira(total)} has been taken off what you owe us.`;
}

interface StoredInvoice extends PostingTransactionInput {
  readonly id: string;
  readonly counterparty: string;
  readonly counterpartyId?: string;
  readonly dueDate?: string;
  readonly memo?: string;
}

interface CustomerRecord {
  readonly id: string;
  readonly module: string;
  readonly name: string;
  readonly details?: Readonly<Record<string, string>>;
}

export interface InvoiceEmailed {
  readonly invoiceRef: string;
  readonly sentTo: string;
  readonly sentAt: string;
}

type InvoiceEmailResult =
  | { readonly status: 200; readonly body: InvoiceEmailed }
  | { readonly status: number; readonly body: { readonly code: string; readonly message: string } };

function fail(status: number, code: string, message: string): InvoiceEmailResult {
  return { status, body: { code, message } };
}

const naira = (n: number) =>
  `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function formatDate(iso: string | undefined): string {
  if (!iso) return "";
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-NG", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function emailLogKey(workspaceId: string): string {
  return `invoice-emails:${workspaceId}`;
}

export async function emailInvoiceViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  now: Date = new Date(),
): Promise<InvoiceEmailResult> {
  let transactionId = "";
  try {
    const obj = JSON.parse(rawJsonText) as { transactionId?: unknown };
    transactionId = typeof obj.transactionId === "string" ? obj.transactionId : "";
  } catch {
    return fail(400, "VALIDATION_ERROR", "Malformed JSON payload.");
  }
  if (!transactionId) return fail(400, "VALIDATION_ERROR", "transactionId is required.");
  if (!isEmailDeliveryAvailable()) {
    return fail(503, "EMAIL_NOT_CONFIGURED", "Email is not set up on this server yet, so invoices can't be emailed.");
  }

  const raw = readDocument<unknown>(`records:transactions:${ctx.workspaceId}`);
  const invoice = (Array.isArray(raw) ? (raw as StoredInvoice[]) : []).find((t) => t && t.id === transactionId);
  if (!invoice) return fail(404, "NOT_FOUND", "That invoice hasn't reached the server yet. Try again in a moment.");
  if (!INVOICE_TYPES.has(invoice.typeId)) return fail(422, "NOT_AN_INVOICE", "Only customer invoices can be emailed.");
  if (!isPostingTransaction(invoice)) {
    return fail(422, "NOT_POSTED", "Drafts and voided invoices can't be emailed. Post it first.");
  }

  const records = readDocument<unknown>(`records:admin-records:${ctx.workspaceId}`);
  const customers = (Array.isArray(records) ? (records as CustomerRecord[]) : []).filter(
    (r) => r && r.module === "customers",
  );
  const customer =
    (invoice.counterpartyId ? customers.find((c) => c.id === invoice.counterpartyId) : undefined) ??
    customers.find((c) => c.name.trim().toLowerCase() === invoice.counterparty.trim().toLowerCase());
  const to = customer?.details?.email?.trim() ?? "";
  if (!to) {
    return fail(422, "NO_CUSTOMER_EMAIL", `${invoice.counterparty} has no billing email. Add one in Admin → Customers.`);
  }

  const totals = computeRecordTotals(invoice);
  const toPay = totals.grandTotal - totals.whtAmount;
  const company = getCompanyProfile(ctx.workspaceId);
  const ref = invoice.reference;
  // A finance charge is a late-payment charge, not a sale: it says so in the email.
  const docName = invoice.typeId === "finance-charge" ? "Late-payment charge" : "Invoice";
  const lineTexts = (invoice.lineItems ?? [])
    .filter((l) => l.selected !== false && Number(l.quantity ?? 1) * Number(l.unitPriceNgn ?? 0) > 0)
    .map((l) => {
      const qty = Number(l.quantity ?? 1);
      const price = Number(l.unitPriceNgn ?? 0);
      return `• ${(l.description ?? "").trim() || "Item"}: ${qty} × ${naira(price)} = ${naira(qty * price)}`;
    });
  const bank = company.bank;
  const howToPay = bank.accountNumber
    ? `Please pay into ${bank.bankName} account ${bank.accountNumber} (${bank.accountName}), quoting ${ref}.`
    : `Please quote ${ref} with your payment.`;
  if (invoice.typeId === "credit-memos") {
    // A credit note: what was credited and how (taken off their account or refunded), no "how to pay".
    const creditedRef = (Array.isArray(raw) ? (raw as StoredInvoice[]) : []).find(
      (t) => t && t.id === invoice.details?.originalInvoiceId,
    )?.reference;
    const creditParagraphs = [
      `Dear ${customer?.name ?? invoice.counterparty},`,
      `Please find credit note ${ref} from ${company.legalName}, dated ${formatDate(invoice.date)}${creditedRef ? `, for invoice ${creditedRef}` : ""}.`,
      ...lineTexts,
      `Subtotal ${naira(totals.subtotal)}${totals.vatAmount > 0 ? ` · VAT 7.5% ${naira(totals.vatAmount)}` : ""} · Total credited ${naira(totals.grandTotal)}.`,
      invoice.details?.returnReason ? `Reason: ${invoice.details.returnReason}.` : "",
      creditNoteOutcome(invoice, totals.grandTotal, creditedRef),
      company.replyToEmail ? "If you have any questions, reply to this email." : "",
      "Thank you,",
      company.senderName,
    ].filter(Boolean);
    const sentNote = await sendEmail({
      to,
      subject: `Credit note ${ref} from ${company.legalName}: ${naira(totals.grandTotal)} credited`,
      text: creditParagraphs.join("\n\n"),
      html: simpleEmailHtml({
        heading: `Credit note ${ref}`,
        paragraphs: creditParagraphs,
        footer: [company.legalName, company.address, company.tinNumber ? `TIN ${company.tinNumber}` : ""]
          .filter(Boolean)
          .join(" · "),
      }),
      fromName: company.senderName,
      ...(company.replyToEmail ? { replyTo: company.replyToEmail } : {}),
    });
    if (!sentNote.ok) return fail(502, "EMAIL_FAILED", `The credit note could not be emailed: ${sentNote.error}`);
    return logSent(ctx, invoice, ref, to, totals.grandTotal, now, "CREDIT_NOTE_EMAILED");
  }

  const paragraphs = [
    `Dear ${customer?.name ?? invoice.counterparty},`,
    `Please find ${docName.toLowerCase()} ${ref} from ${company.legalName}, dated ${formatDate(invoice.date)}${invoice.dueDate ? ` and due on ${formatDate(invoice.dueDate)}` : ""}.`,
    ...lineTexts,
    `Subtotal ${naira(totals.subtotal)}${totals.vatAmount > 0 ? ` · VAT 7.5% ${naira(totals.vatAmount)}` : ""} · Total ${naira(totals.grandTotal)}.`,
    totals.whtAmount > 0
      ? `Less withholding tax of ${naira(totals.whtAmount)}, the amount to pay is ${naira(toPay)}. Please send the WHT credit note with your payment.`
      : `The amount to pay is ${naira(toPay)}.`,
    howToPay,
    company.replyToEmail ? "If you have any questions, reply to this email." : "",
    "Thank you,",
    company.senderName,
  ].filter(Boolean);

  const sent = await sendEmail({
    to,
    subject: `${docName} ${ref} from ${company.legalName}: ${naira(toPay)} due${invoice.dueDate ? ` ${formatDate(invoice.dueDate)}` : ""}`,
    text: paragraphs.join("\n\n"),
    html: simpleEmailHtml({
      heading: `${docName} ${ref}`,
      paragraphs,
      footer: [company.legalName, company.address, company.tinNumber ? `TIN ${company.tinNumber}` : ""]
        .filter(Boolean)
        .join(" · "),
    }),
    fromName: company.senderName,
    ...(company.replyToEmail ? { replyTo: company.replyToEmail } : {}),
  });
  if (!sent.ok) return fail(502, "EMAIL_FAILED", `The invoice could not be emailed: ${sent.error}`);
  return logSent(ctx, invoice, ref, to, toPay, now, "INVOICE_EMAILED");
}

/** Note when the document was emailed, and record it in the audit trail. */
function logSent(
  ctx: AuthorizedActorContext,
  invoice: StoredInvoice,
  ref: string,
  to: string,
  amountNgn: number,
  now: Date,
  action: "INVOICE_EMAILED" | "CREDIT_NOTE_EMAILED",
): InvoiceEmailResult {
  const sentAt = now.toISOString();
  const log = { ...(readDocument<Record<string, string>>(emailLogKey(ctx.workspaceId)) ?? {}), [invoice.id]: sentAt };
  writeDocument(emailLogKey(ctx.workspaceId), log);
  recordAuditTrailForMutation({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action,
    entityType: "Transaction",
    entityId: invoice.id,
    payload: { invoiceRef: ref, sentTo: to, amountNgn },
  });
  return { status: 200, body: { invoiceRef: ref, sentTo: to, sentAt } };
}
