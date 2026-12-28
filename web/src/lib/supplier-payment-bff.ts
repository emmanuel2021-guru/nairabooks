/**
 * Supplier payments on the server: approving one within the signed-in member's approval limit,
 * and emailing the supplier a remittance advice.
 *
 * Approval follows payment runs (payment-run-approval-bff.ts): the approver is the signed-in
 * member (never a name sent by the browser); a member with no limit set may approve any payment;
 * above the limit the payment waits for someone whose limit covers it. Every approval goes on the
 * audit trail. The email follows the receipt email (receipt-email-bff.ts): same checks, log and
 * audit trail, and a clear refusal when email isn't set up on the server.
 */
import { memberControls, recordAuditTrailForMutation, type AuthorizedActorContext } from "@/lib/auth-bff";
import { getCompanyProfile } from "@/lib/company-profile";
import { isEmailDeliveryAvailable, sendEmail, simpleEmailHtml } from "@/lib/email";
import { readDocument, writeDocument } from "@/lib/persistence";
import { computeRecordTotals, isPostingTransaction, toAmount, type PostingTransactionInput } from "@/lib/posting-rules";
import { paymentMoney } from "@/components/transactions/supplier-payment-rules";
import type { TransactionLineItem } from "@/components/transactions/transactions-data";

export interface PaymentApproval {
  readonly approvedBy: string;
  readonly approvedById: string;
  readonly approvedAt: string;
  /** The approver also prepared the payment. */
  readonly selfApproved: boolean;
}

type Result<T> =
  | { readonly status: 200; readonly body: T }
  | { readonly status: number; readonly body: { readonly code: string; readonly message: string } };

function fail<T>(status: number, code: string, message: string): Result<T> {
  return { status, body: { code, message } };
}

const naira = (n: number) =>
  `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface PaymentPayload extends PostingTransactionInput {
  readonly counterparty?: string;
  readonly counterpartyId?: string;
}

/** What leaves the bank for this payment, by the same rules as the editor. */
function moneyOf(p: PaymentPayload) {
  const totals = computeRecordTotals(p);
  return paymentMoney(
    totals,
    (p.lineItems ?? []) as unknown as TransactionLineItem[],
    toAmount(p.details?.advanceAppliedNgn ?? 0),
    toAmount(p.details?.bankChargesNgn ?? 0),
  );
}

export function approveSupplierPaymentViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  now: Date = new Date(),
): Result<PaymentApproval> {
  let payment: PaymentPayload | null = null;
  try {
    const obj = JSON.parse(rawJsonText) as { record?: unknown };
    payment = obj.record && typeof obj.record === "object" ? (obj.record as PaymentPayload) : null;
  } catch {
    return fail(400, "VALIDATION_ERROR", "Malformed JSON payload.");
  }
  if (!payment || typeof payment.id !== "string" || !payment.id) {
    return fail(400, "VALIDATION_ERROR", "The payment to approve is missing.");
  }
  if (payment.typeId !== "payments") return fail(422, "NOT_A_PAYMENT", "Only supplier payments are approved here.");
  if (payment.status === "Voided") return fail(422, "VOIDED", "This payment was voided.");
  const money = moneyOf(payment);
  if (!(money.toSupplierNgn + money.advanceUsedNgn > 0)) {
    return fail(422, "INCOMPLETE", "Nothing is being paid yet: tick a bill, add an item bought, or pay an advance.");
  }

  const { approvalLimitNgn } = memberControls(ctx.workspaceId, ctx.userId);
  if (approvalLimitNgn !== null && money.fromBankNgn > approvalLimitNgn) {
    return fail(
      403,
      "APPROVAL_LIMIT_EXCEEDED",
      `This payment takes ${naira(money.fromBankNgn)} out of the bank, above your ${naira(approvalLimitNgn)} approval limit. It is saved and waiting for someone with a higher limit to approve it.`,
    );
  }
  const preparedById = payment.details?.preparedById;
  const approval: PaymentApproval = {
    approvedBy: ctx.fullName || ctx.email || "A team member",
    approvedById: ctx.userId,
    approvedAt: now.toISOString(),
    selfApproved: !preparedById || preparedById === ctx.userId,
  };
  recordAuditTrailForMutation({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: "APPROVE_SUPPLIER_PAYMENT",
    entityType: "TransactionRecord",
    entityId: payment.id,
    payload: {
      reference: typeof payment.reference === "string" ? payment.reference : "",
      supplier: payment.counterparty ?? "",
      fromBankNgn: money.fromBankNgn,
      whtNgn: money.whtNgn,
      selfApproved: approval.selfApproved,
    },
  });
  return { status: 200, body: approval };
}

// ---------------------------------------------------------------------------------------
// Remittance advice by email
// ---------------------------------------------------------------------------------------

interface StoredPayment extends PostingTransactionInput {
  readonly id: string;
  readonly counterparty: string;
  readonly counterpartyId?: string;
}

interface VendorRecord {
  readonly id: string;
  readonly module: string;
  readonly name: string;
  readonly details?: Readonly<Record<string, string>>;
}

export interface RemittanceEmailed {
  readonly paymentRef: string;
  readonly sentTo: string;
  readonly sentAt: string;
}

function formatDate(iso: string | undefined): string {
  if (!iso) return "";
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

function emailLogKey(workspaceId: string): string {
  return `remittance-emails:${workspaceId}`;
}

export async function emailRemittanceViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  now: Date = new Date(),
): Promise<Result<RemittanceEmailed>> {
  let transactionId = "";
  try {
    const obj = JSON.parse(rawJsonText) as { transactionId?: unknown };
    transactionId = typeof obj.transactionId === "string" ? obj.transactionId : "";
  } catch {
    return fail(400, "VALIDATION_ERROR", "Malformed JSON payload.");
  }
  if (!transactionId) return fail(400, "VALIDATION_ERROR", "transactionId is required.");
  if (!isEmailDeliveryAvailable()) {
    return fail(503, "EMAIL_NOT_CONFIGURED", "Email is not set up on this server yet, so remittance advices can't be emailed. Use Send on WhatsApp, or print the payment voucher.");
  }

  const raw = readDocument<unknown>(`records:transactions:${ctx.workspaceId}`);
  const payment = (Array.isArray(raw) ? (raw as StoredPayment[]) : []).find((t) => t && t.id === transactionId);
  if (!payment) return fail(404, "NOT_FOUND", "That payment hasn't reached the server yet. Try again in a moment.");
  if (payment.typeId !== "payments") return fail(422, "NOT_A_PAYMENT", "Only supplier payments can be emailed here.");
  if (!isPostingTransaction(payment)) {
    return fail(422, "NOT_POSTED", "Drafts, voided payments and payments waiting for approval can't be emailed. Post it first.");
  }

  const records = readDocument<unknown>(`records:admin-records:${ctx.workspaceId}`);
  const vendors = (Array.isArray(records) ? (records as VendorRecord[]) : []).filter((r) => r && r.module === "vendors");
  const vendor =
    (payment.counterpartyId ? vendors.find((v) => v.id === payment.counterpartyId) : undefined) ??
    vendors.find((v) => v.name.trim().toLowerCase() === payment.counterparty.trim().toLowerCase());
  const to = vendor?.details?.email?.trim() ?? "";
  if (!to) return fail(422, "NO_SUPPLIER_EMAIL", `${payment.counterparty} has no email address. Add one in Admin → Vendors.`);

  const money = moneyOf(payment);
  const company = getCompanyProfile(ctx.workspaceId);
  const ref = payment.reference;
  const amountOf = (l: { quantity?: number | string; unitPriceNgn?: number | string }) =>
    Number(l.quantity ?? 1) * Number(l.unitPriceNgn ?? 0);
  const lines = (payment.lineItems ?? []).filter(
    (l) => (l.entryKind === "manual-item" || l.selected !== false) && amountOf(l) > 0,
  );
  const lineTexts = lines.map((l) => {
    const what = (l.description ?? "").trim();
    if (l.entryKind === "manual-item") return `• ${what || "Item"}: ${naira(amountOf(l))}`;
    if (l.entryKind === "supplier-advance") return `• Advance towards your next bill: ${naira(amountOf(l))}`;
    if (l.linkedTxId) return `• Bill ${what}: ${naira(amountOf(l))}`;
    return `• ${what || "Amount owed"}: ${naira(amountOf(l))}`;
  });
  const bankRef = payment.details?.bankReference?.trim();
  const paragraphs = [
    `Dear ${vendor?.name ?? payment.counterparty},`,
    `This is remittance advice ${ref} from ${company.legalName}, dated ${formatDate(payment.date)}.`,
    ...lineTexts,
    money.vatNgn > 0 ? `Includes VAT 7.5% of ${naira(money.vatNgn)}.` : "",
    money.whtNgn > 0
      ? `We withheld ${naira(money.whtNgn)} as WHT, which we pay to the tax office for you; your WHT credit note will follow.`
      : "",
    money.advanceUsedNgn > 0 ? `${naira(money.advanceUsedNgn)} was covered by an advance we paid you earlier.` : "",
    `Amount paid to you: ${naira(money.toSupplierNgn)}.${bankRef ? ` Bank reference: ${bankRef}.` : ""}`,
    company.replyToEmail ? "If you have any questions, reply to this email." : "",
    "Thank you,",
    company.senderName,
  ].filter(Boolean);

  const sent = await sendEmail({
    to,
    subject: `Payment ${ref} from ${company.legalName}: ${naira(money.toSupplierNgn)} paid`,
    text: paragraphs.join("\n\n"),
    html: simpleEmailHtml({
      heading: `Remittance advice ${ref}`,
      paragraphs,
      footer: [company.legalName, company.address, company.tinNumber ? `TIN ${company.tinNumber}` : ""].filter(Boolean).join(" · "),
    }),
    fromName: company.senderName,
    ...(company.replyToEmail ? { replyTo: company.replyToEmail } : {}),
  });
  if (!sent.ok) return fail(502, "EMAIL_FAILED", `The remittance advice could not be emailed: ${sent.error}`);

  const sentAt = now.toISOString();
  const log = { ...(readDocument<Record<string, string>>(emailLogKey(ctx.workspaceId)) ?? {}), [payment.id]: sentAt };
  writeDocument(emailLogKey(ctx.workspaceId), log);
  recordAuditTrailForMutation({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: "REMITTANCE_EMAILED",
    entityType: "Transaction",
    entityId: payment.id,
    payload: { paymentRef: ref, sentTo: to, amountNgn: money.toSupplierNgn },
  });
  return { status: 200, body: { paymentRef: ref, sentTo: to, sentAt } };
}
