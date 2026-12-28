import type { MutationError } from "@/types/ledger";
import { readDocument, writeDocument } from "@/lib/persistence";
import { syncChartFromAdminRecords } from "@/lib/bff-client";
import { mergeRecordChanges, parseRecordChanges } from "@/lib/record-merge";

/**
 * Server copies of the Admin and Transactions workspace records (previously browser-only
 * sessionStorage). Each collection is one stored document per workspace.
 */
export const RECORD_COLLECTIONS = ["transactions", "admin-records", "company-settings"] as const;
export type RecordCollection = (typeof RECORD_COLLECTIONS)[number];

/** Which JSON shape each collection must have. */
const COLLECTION_SHAPE: Readonly<Record<RecordCollection, "list" | "object">> = {
  transactions: "list",
  "admin-records": "list",
  "company-settings": "object",
};

const MAX_COLLECTION_BYTES = 2_000_000;

export function isRecordCollection(value: string): value is RecordCollection {
  return (RECORD_COLLECTIONS as readonly string[]).includes(value);
}

function recordsDocumentKey(collection: RecordCollection, workspaceId: string): string {
  return `records:${collection}:${workspaceId}`;
}

export interface RecordCollectionPayload {
  readonly workspaceId: string;
  readonly collection: RecordCollection;
  /** `null` when this workspace has never saved the collection. */
  readonly data: unknown;
}

export function readRecordCollection(
  collection: RecordCollection,
  workspaceId: string,
): RecordCollectionPayload {
  return {
    workspaceId,
    collection,
    data: readDocument(recordsDocumentKey(collection, workspaceId)) ?? null,
  };
}

function validation(message: string): MutationError {
  return { __typename: "ValidationError", code: "VALIDATION_ERROR", message, field: "body" };
}

export async function writeRecordCollection(
  collection: RecordCollection,
  workspaceId: string,
  rawBody: string,
  actorUserId?: string,
): Promise<{ status: number; body: RecordCollectionPayload | MutationError }> {
  if (rawBody.length > MAX_COLLECTION_BYTES) {
    return { status: 413, body: validation("Records payload is too large.") };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { status: 400, body: validation("Malformed JSON payload.") };
  }
  const shape = COLLECTION_SHAPE[collection];
  const isList = Array.isArray(parsed);
  const isObject = typeof parsed === "object" && parsed !== null && !isList;
  if ((shape === "list" && !isList) || (shape === "object" && !isObject)) {
    return {
      status: 400,
      body: validation(`'${collection}' must be a JSON ${shape === "list" ? "array" : "object"}.`),
    };
  }
  if (collection === "admin-records") {
    // New / renamed accounts and beginning balances flow into the ledger's chart.
    const synced = await syncChartFromAdminRecords(workspaceId, parsed as unknown[], actorUserId);
    if (!synced.ok) {
      return { status: 422, body: synced.error };
    }
  }
  writeDocument(recordsDocumentKey(collection, workspaceId), parsed);
  return { status: 200, body: { workspaceId, collection, data: parsed } };
}

export interface MergedCollectionPayload extends RecordCollectionPayload {
  /** Ids whose change was not saved because someone else changed that record first. */
  readonly conflicts: readonly string[];
}

/**
 * Apply one browser's changes (added, changed and removed records) to a list collection,
 * record by record, so a save from one tab never drops records another tab saved
 * (record-merge.ts). Object collections are still saved whole with PUT.
 */
export async function mergeRecordCollection(
  collection: RecordCollection,
  workspaceId: string,
  rawBody: string,
  actorUserId?: string,
): Promise<{ status: number; body: MergedCollectionPayload | MutationError }> {
  if (rawBody.length > MAX_COLLECTION_BYTES) {
    return { status: 413, body: validation("Records payload is too large.") };
  }
  if (COLLECTION_SHAPE[collection] !== "list") {
    return { status: 400, body: validation(`'${collection}' is saved whole: use PUT.`) };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { status: 400, body: validation("Malformed JSON payload.") };
  }
  const changes = parseRecordChanges(parsed);
  if (!changes) {
    return { status: 400, body: validation("Send { upserts: [...], deletes: [...], base: {...} }.") };
  }
  const key = recordsDocumentKey(collection, workspaceId);
  const stored = readDocument<unknown>(key);
  const { merged, conflicts } = mergeRecordChanges(Array.isArray(stored) ? stored : [], changes);
  if (merged.length > 0 && JSON.stringify(merged).length > MAX_COLLECTION_BYTES) {
    return { status: 413, body: validation("Records payload is too large.") };
  }
  if (collection === "admin-records") {
    const synced = await syncChartFromAdminRecords(workspaceId, merged, actorUserId);
    if (!synced.ok) {
      return { status: 422, body: synced.error };
    }
  }
  writeDocument(key, merged);
  return { status: 200, body: { workspaceId, collection, data: merged, conflicts } };
}
