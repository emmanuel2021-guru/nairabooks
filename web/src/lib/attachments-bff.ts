/**
 * Files attached to a saved transaction (a photo or PDF of a supplier's waybill / delivery note).
 * Stored with the workspace's other documents (lib/persistence), one document per workspace,
 * small files only. Every upload is written to the audit trail.
 */
import { recordAuditTrailForMutation, type AuthorizedActorContext } from "@/lib/auth-bff";
import { readDocument, writeDocument } from "@/lib/persistence";

export const ATTACHMENT_MAX_BYTES = 1_500_000;
export const ATTACHMENTS_PER_RECORD = 5;
export const ATTACHMENT_TYPES: Readonly<Record<string, string>> = {
  "image/jpeg": "JPEG photo",
  "image/png": "PNG image",
  "image/webp": "WebP image",
  "application/pdf": "PDF",
};

export interface AttachmentMeta {
  readonly id: string;
  readonly transactionId: string;
  readonly fileName: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly uploadedAt: string;
  readonly uploadedBy: string;
}

interface StoredAttachment extends AttachmentMeta {
  readonly dataBase64: string;
}

type Store = Record<string, StoredAttachment[]>;

type Result<T> =
  | { readonly status: 200 | 201; readonly body: T }
  | { readonly status: number; readonly body: { readonly code: string; readonly message: string } };

function fail(status: number, code: string, message: string): Result<never> {
  return { status, body: { code, message } };
}

function storeKey(workspaceId: string): string {
  return `attachments:${workspaceId}`;
}

function meta(a: StoredAttachment): AttachmentMeta {
  const { dataBase64: _data, ...rest } = a;
  return rest;
}

function transactionExists(workspaceId: string, transactionId: string): boolean {
  const raw = readDocument<unknown>(`records:transactions:${workspaceId}`);
  return Array.isArray(raw) && raw.some((t) => (t as { id?: unknown })?.id === transactionId);
}

/** Bytes in a base64 string (without decoding it). */
function base64Bytes(b64: string): number {
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

export function listAttachmentsViaBff(workspaceId: string, transactionId: string): Result<{ attachments: AttachmentMeta[] }> {
  if (!transactionId) return fail(400, "VALIDATION_ERROR", "Say which record's attachments to list (transactionId).");
  const store = readDocument<Store>(storeKey(workspaceId)) ?? {};
  return { status: 200, body: { attachments: (store[transactionId] ?? []).map(meta) } };
}

export function readAttachmentViaBff(
  workspaceId: string,
  transactionId: string,
  attachmentId: string,
): Result<{ fileName: string; contentType: string; bytes: Uint8Array }> {
  const store = readDocument<Store>(storeKey(workspaceId)) ?? {};
  const found = (store[transactionId] ?? []).find((a) => a.id === attachmentId);
  if (!found) return fail(404, "NOT_FOUND", "That attachment isn't there any more.");
  return {
    status: 200,
    body: { fileName: found.fileName, contentType: found.contentType, bytes: Uint8Array.from(Buffer.from(found.dataBase64, "base64")) },
  };
}

export function addAttachmentViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  now: Date = new Date(),
): Result<AttachmentMeta> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    return fail(400, "VALIDATION_ERROR", "Malformed JSON payload.");
  }
  const body = (parsed ?? {}) as Record<string, unknown>;
  const transactionId = typeof body.transactionId === "string" ? body.transactionId.trim() : "";
  const fileName = typeof body.fileName === "string" ? body.fileName.trim().slice(0, 120) : "";
  const contentType = typeof body.contentType === "string" ? body.contentType : "";
  const dataBase64 = typeof body.dataBase64 === "string" ? body.dataBase64.replace(/^data:[^,]*,/, "") : "";
  if (!transactionId) return fail(400, "VALIDATION_ERROR", "Save the record first, then attach the file.");
  if (!fileName || !dataBase64) return fail(400, "VALIDATION_ERROR", "Choose a file to attach.");
  if (!ATTACHMENT_TYPES[contentType]) {
    return fail(415, "UNSUPPORTED_TYPE", "Attach a photo (JPEG, PNG or WebP) or a PDF of the delivery note.");
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(dataBase64)) return fail(400, "VALIDATION_ERROR", "The file couldn't be read. Try choosing it again.");
  const size = base64Bytes(dataBase64);
  if (size > ATTACHMENT_MAX_BYTES) {
    return fail(413, "TOO_LARGE", `The file is ${(size / 1_000_000).toFixed(1)} MB. Attach one up to 1.5 MB (a phone photo at a smaller size, or a scanned PDF).`);
  }
  if (!transactionExists(ctx.workspaceId, transactionId)) {
    return fail(404, "NOT_FOUND", "That record isn't saved on the server yet. Save it, then attach the file.");
  }
  const store = { ...(readDocument<Store>(storeKey(ctx.workspaceId)) ?? {}) };
  const existing = store[transactionId] ?? [];
  if (existing.length >= ATTACHMENTS_PER_RECORD) {
    return fail(409, "LIMIT_REACHED", `A record can have up to ${ATTACHMENTS_PER_RECORD} attachments.`);
  }
  const attachment: StoredAttachment = {
    id: `att-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    transactionId,
    fileName,
    contentType,
    sizeBytes: size,
    uploadedAt: now.toISOString(),
    uploadedBy: ctx.fullName || ctx.email,
    dataBase64,
  };
  store[transactionId] = [...existing, attachment];
  writeDocument(storeKey(ctx.workspaceId), store);
  recordAuditTrailForMutation({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: "ATTACHMENT_ADDED",
    entityType: "Transaction",
    entityId: transactionId,
    payload: { attachmentId: attachment.id, fileName, contentType, sizeBytes: size },
  });
  return { status: 201, body: meta(attachment) };
}
