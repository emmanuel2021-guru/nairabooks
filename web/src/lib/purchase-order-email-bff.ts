/**
 * Email an issued purchase order to the supplier's email (Admin → Vendors), from the company's
 * own name: what is ordered, the totals, where to deliver, by when, and the payment terms.
 */
import { recordAuditTrailForMutation, type AuthorizedActorContext } from "@/lib/auth-bff";
import { getCompanyProfile } from "@/lib/company-profile";
import { isEmailDeliveryAvailable, sendEmail, simpleEmailHtml } from "@/lib/email";
import { readDocument } from "@/lib/persistence";
import { computeRecordTotals, type PostingTransactionInput } from "@/lib/posting-rules";

interface StoredOrder extends PostingTransactionInput {
  readonly id: string;
  readonly counterparty: string;
  readonly counterpartyId?: string;
  readonly dueDate?: string;
  readonly memo?: string;
}

interface PartyRecord {
  readonly id: string;
  readonly module: string;
  readonly name: string;
  readonly details?: Readonly<Record<string, string>>;
}

export interface PurchaseOrderEmailed {
  readonly reference: string;
  readonly sentTo: string;
  readonly sentAt: string;
}

type EmailResult =
  | { readonly status: 200; readonly body: PurchaseOrderEmailed }
  | { readonly status: number; readonly body: { readonly code: string; readonly message: string } };

function fail(status: number, code: string, message: string): EmailResult {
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

export async function emailPurchaseOrderViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  now: Date = new Date(),
): Promise<EmailResult> {
  let transactionId = "";
  try {
    const obj = JSON.parse(rawJsonText) as { transactionId?: unknown };
    transactionId = typeof obj.transactionId === "string" ? obj.transactionId : "";
  } catch {
    return fail(400, "VALIDATION_ERROR", "Malformed JSON payload.");
  }
  if (!transactionId) return fail(400, "VALIDATION_ERROR", "transactionId is required.");
  if (!isEmailDeliveryAvailable()) {
    return fail(503, "EMAIL_NOT_CONFIGURED", "Email is not set up on this server yet, so purchase orders can't be emailed. Print it or send it on WhatsApp instead.");
  }

  const raw = readDocument<unknown>(`records:transactions:${ctx.workspaceId}`);
  const order = (Array.isArray(raw) ? (raw as StoredOrder[]) : []).find((t) => t && t.id === transactionId);
  if (!order) return fail(404, "NOT_FOUND", "That purchase order hasn't reached the server yet. Try again in a moment.");
  if (order.typeId !== "purchase-orders") return fail(422, "NOT_A_PURCHASE_ORDER", "Only purchase orders are sent here.");
  if (order.status === "Draft" || order.status === "Pending" || order.status === "Voided") {
    return fail(422, "NOT_ISSUED", "Only an issued purchase order can be sent. Drafts, orders waiting for approval and cancelled orders can't.");
  }

  const records = readDocument<unknown>(`records:admin-records:${ctx.workspaceId}`);
  const vendors = (Array.isArray(records) ? (records as PartyRecord[]) : []).filter((r) => r && r.module === "vendors");
  const vendor =
    (order.counterpartyId ? vendors.find((v) => v.id === order.counterpartyId) : undefined) ??
    vendors.find((v) => v.name.trim().toLowerCase() === order.counterparty.trim().toLowerCase());
  const to = vendor?.details?.email?.trim() ?? "";
  if (!to) {
    return fail(422, "NO_SUPPLIER_EMAIL", `${order.counterparty} has no email address. Add one in Admin → Vendors.`);
  }

  const totals = computeRecordTotals(order);
  const company = getCompanyProfile(ctx.workspaceId);
  const ref = order.reference;
  const lineTexts = (order.lineItems ?? [])
    .filter((l) => l.selected !== false && Number(l.quantity ?? 1) * Number(l.unitPriceNgn ?? 0) > 0)
    .map((l) => {
      const qty = Number(l.quantity ?? 1);
      const price = Number(l.unitPriceNgn ?? 0);
      return `• ${(l.description ?? "").trim() || "Item"}: ${qty} × ${naira(price)} = ${naira(qty * price)}`;
    });
  const shipTo = order.details?.shipToWarehouse?.trim();
  const terms = order.details?.paymentTerms?.trim() || order.paymentMethod?.trim();
  const paragraphs = [
    `Dear ${vendor?.details?.contactName?.trim() || vendor?.name || order.counterparty},`,
    `Please supply the following against purchase order ${ref} from ${company.legalName}, dated ${formatDate(order.date)}.`,
    ...lineTexts,
    `Subtotal ${naira(totals.subtotal)}${totals.vatAmount > 0 ? ` · VAT 7.5% ${naira(totals.vatAmount)}` : ""} · Total ${naira(totals.grandTotal)}.`,
    shipTo ? `Deliver to: ${shipTo}.` : "",
    order.dueDate ? `Expected delivery: ${formatDate(order.dueDate)}.` : "",
    order.details?.shipVia?.trim() ? `Transport: ${order.details.shipVia.trim()}.` : "",
    terms ? `Payment terms: ${terms}.` : "",
    `Please quote ${ref} on your delivery note and invoice.`,
    company.replyToEmail ? "If you have any questions, reply to this email." : "",
    "Thank you,",
    company.senderName,
  ].filter(Boolean);

  const sent = await sendEmail({
    to,
    subject: `Purchase order ${ref} from ${company.legalName}`,
    text: paragraphs.join("\n\n"),
    html: simpleEmailHtml({
      heading: `Purchase order ${ref}`,
      paragraphs,
      footer: [company.legalName, company.address, company.tinNumber ? `TIN ${company.tinNumber}` : ""].filter(Boolean).join(" · "),
    }),
    fromName: company.senderName,
    ...(company.replyToEmail ? { replyTo: company.replyToEmail } : {}),
  });
  if (!sent.ok) return fail(502, "EMAIL_FAILED", `The purchase order could not be emailed: ${sent.error}`);

  const sentAt = now.toISOString();
  recordAuditTrailForMutation({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: "PURCHASE_ORDER_EMAILED",
    entityType: "Transaction",
    entityId: order.id,
    payload: { reference: ref, sentTo: to, amountNgn: totals.grandTotal },
  });
  return { status: 200, body: { reference: ref, sentTo: to, sentAt } };
}
