/**
 * Email a posted customer receipt to the customer's billing email (Admin → Customers), from
 * the company's own name: what was received, which invoices it paid, any WHT kept (with a
 * request for the credit note) and any credit left on their account.
 * Follows the invoice email (invoice-email-bff.ts): same checks, log and audit trail.
 */
import { recordAuditTrailForMutation, type AuthorizedActorContext } from "@/lib/auth-bff";
import { getCompanyProfile } from "@/lib/company-profile";
import { isEmailDeliveryAvailable, sendEmail, simpleEmailHtml } from "@/lib/email";
import { readDocument, writeDocument } from "@/lib/persistence";
import { computeRecordTotals, isPostingTransaction, type PostingTransactionInput } from "@/lib/posting-rules";

interface StoredReceipt extends PostingTransactionInput {
  readonly id: string;
  readonly counterparty: string;
  readonly counterpartyId?: string;
}

interface CustomerRecord {
  readonly id: string;
  readonly module: string;
  readonly name: string;
  readonly details?: Readonly<Record<string, string>>;
}

export interface ReceiptEmailed {
  readonly receiptRef: string;
  readonly sentTo: string;
  readonly sentAt: string;
}

type ReceiptEmailResult =
  | { readonly status: 200; readonly body: ReceiptEmailed }
  | { readonly status: number; readonly body: { readonly code: string; readonly message: string } };

function fail(status: number, code: string, message: string): ReceiptEmailResult {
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
  return `receipt-emails:${workspaceId}`;
}

export async function emailReceiptViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  now: Date = new Date(),
): Promise<ReceiptEmailResult> {
  let transactionId = "";
  try {
    const obj = JSON.parse(rawJsonText) as { transactionId?: unknown };
    transactionId = typeof obj.transactionId === "string" ? obj.transactionId : "";
  } catch {
    return fail(400, "VALIDATION_ERROR", "Malformed JSON payload.");
  }
  if (!transactionId) return fail(400, "VALIDATION_ERROR", "transactionId is required.");
  if (!isEmailDeliveryAvailable()) {
    return fail(503, "EMAIL_NOT_CONFIGURED", "Email is not set up on this server yet, so receipts can't be emailed.");
  }

  const raw = readDocument<unknown>(`records:transactions:${ctx.workspaceId}`);
  const receipt = (Array.isArray(raw) ? (raw as StoredReceipt[]) : []).find((t) => t && t.id === transactionId);
  if (!receipt) return fail(404, "NOT_FOUND", "That receipt hasn't reached the server yet. Try again in a moment.");
  if (receipt.typeId !== "receive-money") return fail(422, "NOT_A_RECEIPT", "Only customer receipts can be emailed here.");
  if (!isPostingTransaction(receipt)) {
    return fail(422, "NOT_POSTED", "Drafts and voided receipts can't be emailed. Post it first.");
  }

  const records = readDocument<unknown>(`records:admin-records:${ctx.workspaceId}`);
  const customers = (Array.isArray(records) ? (records as CustomerRecord[]) : []).filter(
    (r) => r && r.module === "customers",
  );
  const customer =
    (receipt.counterpartyId ? customers.find((c) => c.id === receipt.counterpartyId) : undefined) ??
    customers.find((c) => c.name.trim().toLowerCase() === receipt.counterparty.trim().toLowerCase());
  const to = customer?.details?.email?.trim() ?? "";
  if (!to) {
    return fail(422, "NO_CUSTOMER_EMAIL", `${receipt.counterparty} has no billing email. Add one in Admin → Customers.`);
  }

  const totals = computeRecordTotals(receipt);
  const paid = Math.round((totals.grandTotal - totals.whtAmount) * 100) / 100;
  const company = getCompanyProfile(ctx.workspaceId);
  const ref = receipt.reference;
  const lines = (receipt.lineItems ?? []).filter(
    (l) => l.selected !== false && Number(l.quantity ?? 1) * Number(l.unitPriceNgn ?? 0) > 0,
  );
  const amountOf = (l: (typeof lines)[number]) => Number(l.quantity ?? 1) * Number(l.unitPriceNgn ?? 0);
  const lineTexts = lines.map((l) => {
    if (l.entryKind === "manual-item") return `• ${(l.description ?? "").trim() || "Item"}: ${naira(amountOf(l))}`;
    if (l.linkedTxId) return `• Invoice ${(l.description ?? "").trim()}: ${naira(amountOf(l))}`;
    return `• Credit kept on your account: ${naira(amountOf(l))}`;
  });
  const paragraphs = [
    `Dear ${customer?.name ?? receipt.counterparty},`,
    `Thank you for your payment. This is receipt ${ref} from ${company.legalName}, dated ${formatDate(receipt.date)}.`,
    ...lineTexts,
    totals.vatAmount > 0 ? `Includes VAT 7.5% of ${naira(totals.vatAmount)}.` : "",
    totals.whtAmount > 0
      ? `You withheld ${naira(totals.whtAmount)} as WHT, so we received ${naira(paid)}. Please send us the WHT credit note.`
      : `Amount received: ${naira(paid)}.`,
    company.replyToEmail ? "If you have any questions, reply to this email." : "",
    "Thank you,",
    company.senderName,
  ].filter(Boolean);

  const sent = await sendEmail({
    to,
    subject: `Receipt ${ref} from ${company.legalName}: ${naira(paid)} received`,
    text: paragraphs.join("\n\n"),
    html: simpleEmailHtml({
      heading: `Receipt ${ref}`,
      paragraphs,
      footer: [company.legalName, company.address, company.tinNumber ? `TIN ${company.tinNumber}` : ""]
        .filter(Boolean)
        .join(" · "),
    }),
    fromName: company.senderName,
    ...(company.replyToEmail ? { replyTo: company.replyToEmail } : {}),
  });
  if (!sent.ok) return fail(502, "EMAIL_FAILED", `The receipt could not be emailed: ${sent.error}`);

  const sentAt = now.toISOString();
  const log = { ...(readDocument<Record<string, string>>(emailLogKey(ctx.workspaceId)) ?? {}), [receipt.id]: sentAt };
  writeDocument(emailLogKey(ctx.workspaceId), log);
  recordAuditTrailForMutation({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: "RECEIPT_EMAILED",
    entityType: "Transaction",
    entityId: receipt.id,
    payload: { receiptRef: ref, sentTo: to, amountNgn: paid },
  });
  return { status: 200, body: { receiptRef: ref, sentTo: to, sentAt } };
}
