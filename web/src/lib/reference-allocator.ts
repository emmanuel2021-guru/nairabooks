/**
 * Document numbers (INV-2026-001, BIL-2026-014, ...) handed out by the server.
 *
 * The browser only previews the next number. When a new document is posted with its number
 * still on automatic, the server issues the next number from a per-workspace counter, so two
 * people (or two tabs) posting at once never get the same number. A number typed by hand is
 * kept, but refused when another document of the same type already uses it.
 *
 * The counter is a store sequence (`numbering:<workspaceId>:<PREFIX><YEAR>`). With a database
 * it is a Postgres row updated in one statement, so numbers stay unique across any number of
 * server processes; without one it is kept in the single process's documents.
 */
import { currentSequence, nextSequence, raiseSequence, readDocument } from "@/lib/persistence";
import { getTransactionTypeMeta, type TransactionTypeId } from "@/components/transactions/transactions-data";

export interface SavedReference {
  readonly id?: string;
  readonly typeId?: string;
  readonly reference?: string;
}

type Counters = Record<string, number>;

/** Counters kept by an earlier version, read so numbering continues after them. */
const legacyCounterKey = (workspaceId: string) => `numbering:${workspaceId}`;
const sequenceScope = (workspaceId: string, key: string) => `numbering:${workspaceId}:${key}`;

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function formatReference(prefix: string, year: number, sequence: number): string {
  return `${prefix}${year}-${String(sequence).padStart(3, "0")}`;
}

/** Highest sequence among references like PREFIX-YEAR-NNN (0 when none). */
export function highestSequence(references: readonly (string | undefined)[], prefix: string, year: number): number {
  const pattern = new RegExp(`^${escapeRegex(prefix)}${year}-(\\d+)$`, "i");
  let max = 0;
  for (const ref of references) {
    const match = ref?.trim().match(pattern);
    if (match?.[1]) max = Math.max(max, Number.parseInt(match[1], 10));
  }
  return max;
}

function prefixFor(typeId: string): string {
  return getTransactionTypeMeta(typeId as TransactionTypeId).refPrefix || "TX-";
}

/**
 * Issue the next number for this document type and year: one past the higher of the counter
 * and every number already saved, so numbers saved before the counter existed are never reused.
 */
export async function allocateReference(
  workspaceId: string,
  typeId: string,
  date: string,
  saved: readonly SavedReference[],
): Promise<string> {
  const prefix = prefixFor(typeId);
  const year = Number(date.slice(0, 4));
  const key = `${prefix}${year}`;
  const legacy = readDocument<Counters>(legacyCounterKey(workspaceId))?.[key] ?? 0;
  const used = highestSequence(
    saved.filter((r) => r.typeId === typeId || r.reference?.startsWith(prefix)).map((r) => r.reference),
    prefix,
    year,
  );
  const next = await nextSequence(sequenceScope(workspaceId, key), Math.max(legacy, used));
  return formatReference(prefix, year, next);
}

/** Highest number given out so far for this type and year (0 when none). Uses nothing up. */
export async function lastIssuedNumber(workspaceId: string, typeId: string, year: number): Promise<number> {
  const key = `${prefixFor(typeId)}${year}`;
  const legacy = readDocument<Counters>(legacyCounterKey(workspaceId))?.[key] ?? 0;
  return Math.max(legacy, await currentSequence(sequenceScope(workspaceId, key)));
}

/** Another saved document of the same type with this number, if any. */
export function referenceTakenBy(
  reference: string,
  typeId: string,
  recordId: string | null,
  saved: readonly SavedReference[],
): SavedReference | undefined {
  const wanted = reference.trim().toLowerCase();
  return saved.find(
    (r) => r.typeId === typeId && r.id !== recordId && r.reference?.trim().toLowerCase() === wanted,
  );
}

/** A typed number that matches the automatic pattern also moves the counter past it. */
export async function noteTypedReference(workspaceId: string, typeId: string, reference: string): Promise<void> {
  const prefix = prefixFor(typeId);
  const match = reference.trim().match(new RegExp(`^${escapeRegex(prefix)}(\\d{4})-(\\d+)$`, "i"));
  if (!match?.[1] || !match[2]) return;
  await raiseSequence(sequenceScope(workspaceId, `${prefix}${match[1]}`), Number.parseInt(match[2], 10));
}
