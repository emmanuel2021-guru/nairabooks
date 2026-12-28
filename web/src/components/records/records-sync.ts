"use client";

/**
 * Keeps the browser's Admin/Transactions record caches in step with the server copy
 * (`/api/records/<collection>`, stored in Postgres in production).
 *
 * - `pullRecordCollection` loads the signed-in workspace's saved collection.
 * - `scheduleRecordPush` uploads a changed collection (debounced). Lists (transactions, Admin
 *   records) are sent as changes since the last save and merged record by record on the server
 *   (lib/record-merge.ts), so one tab can't wipe what another tab saved; company settings
 *   (one object) are still saved whole.
 *   Uploads only happen for the workspace the server confirmed in a pull, so a stale
 *   browser cache can never be written into another company's records.
 */

import { baselineOf, diffRecordList, hasChanges } from "@/lib/record-merge";

export type RecordCollection = "transactions" | "admin-records" | "company-settings";

export interface PulledCollection {
  readonly workspaceId: string;
  readonly data: unknown;
}

const PUSH_DELAY_MS = 400;
const ACTIVE_WORKSPACE_KEY = "nairabooks_active_workspace";

let serverWorkspaceId: string | null = null;
const timers = new Map<RecordCollection, ReturnType<typeof setTimeout>>();
const pending = new Map<RecordCollection, { workspaceId: string; data: unknown }>();
/** Lists: each record's fingerprint as the server last had it (record-merge.ts). */
const baselines = new Map<RecordCollection, { workspaceId: string; fingerprints: Map<string, string> }>();
const LIST_COLLECTIONS: ReadonlySet<RecordCollection> = new Set(["transactions", "admin-records"]);
type MergedListener = (workspaceId: string, data: unknown[], conflicts: readonly string[]) => void;
const mergedListeners = new Map<RecordCollection, MergedListener>();

/**
 * Called with the server's merged list after a save (it includes what other tabs saved), when
 * nothing newer is waiting to be sent. Conflicts are records someone else changed first: the
 * server kept their version.
 */
export function onRecordCollectionMerged(collection: RecordCollection, listener: MergedListener): void {
  mergedListeners.set(collection, listener);
}

function setBaseline(collection: RecordCollection, workspaceId: string, data: unknown): void {
  if (!LIST_COLLECTIONS.has(collection)) return;
  baselines.set(collection, { workspaceId, fingerprints: baselineOf(Array.isArray(data) ? data : []) });
}

export function getServerWorkspaceId(): string | null {
  return serverWorkspaceId;
}

export async function pullRecordCollection(
  collection: RecordCollection,
): Promise<PulledCollection | null> {
  try {
    const res = await fetch(`/api/records/${collection}`, { cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { workspaceId?: unknown; data?: unknown };
    if (typeof body.workspaceId !== "string") return null;
    serverWorkspaceId = body.workspaceId;
    try {
      window.localStorage.setItem(ACTIVE_WORKSPACE_KEY, body.workspaceId);
    } catch {
      // Storage may be unavailable (private mode); the server copy still applies.
    }
    setBaseline(collection, body.workspaceId, body.data);
    return { workspaceId: body.workspaceId, data: body.data ?? null };
  } catch {
    return null; // offline or signed out: keep working from the local cache
  }
}

async function pushNow(collection: RecordCollection, keepalive = false): Promise<void> {
  const item = pending.get(collection);
  pending.delete(collection);
  if (!item || item.workspaceId !== serverWorkspaceId) return;
  if (LIST_COLLECTIONS.has(collection) && Array.isArray(item.data)) {
    await pushChanges(collection, item.workspaceId, item.data, keepalive);
    return;
  }
  try {
    const res = await fetch(`/api/records/${collection}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(item.data),
      keepalive,
    });
    if (!res.ok) {
      console.warn(`[nairabooks] saving ${collection} failed with HTTP ${res.status}`);
    }
  } catch (err) {
    console.warn(`[nairabooks] saving ${collection} failed:`, err);
  }
}

async function pushChanges(
  collection: RecordCollection,
  workspaceId: string,
  list: readonly unknown[],
  keepalive: boolean,
): Promise<void> {
  const known = baselines.get(collection);
  const baseline = known && known.workspaceId === workspaceId ? known.fingerprints : new Map<string, string>();
  const changes = diffRecordList(baseline, list);
  if (!hasChanges(changes)) return;
  try {
    const res = await fetch(`/api/records/${collection}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(changes),
      keepalive,
    });
    if (!res.ok) {
      console.warn(`[nairabooks] saving ${collection} failed with HTTP ${res.status}`);
      return;
    }
    const body = (await res.json().catch(() => null)) as { data?: unknown; conflicts?: unknown } | null;
    if (!body || !Array.isArray(body.data)) return;
    setBaseline(collection, workspaceId, body.data);
    const conflicts = Array.isArray(body.conflicts) ? (body.conflicts as string[]) : [];
    if (conflicts.length > 0) {
      console.warn(`[nairabooks] ${conflicts.length} ${collection} record(s) were changed elsewhere first; kept that version.`);
    }
    // Something newer is queued: it is merged next, and that answer refreshes the cache.
    if (pending.has(collection)) return;
    mergedListeners.get(collection)?.(workspaceId, body.data, conflicts);
  } catch (err) {
    console.warn(`[nairabooks] saving ${collection} failed:`, err);
  }
}

export function scheduleRecordPush(
  collection: RecordCollection,
  workspaceId: string,
  data: unknown,
): void {
  if (typeof window === "undefined" || !serverWorkspaceId || workspaceId !== serverWorkspaceId) {
    return;
  }
  pending.set(collection, { workspaceId, data });
  clearTimeout(timers.get(collection));
  timers.set(
    collection,
    setTimeout(() => {
      timers.delete(collection);
      void pushNow(collection);
    }, PUSH_DELAY_MS),
  );
}

/** Send any not-yet-uploaded changes immediately (used when the page is being hidden). */
export function flushRecordPushes(): void {
  for (const [collection, timer] of timers) {
    clearTimeout(timer);
    timers.delete(collection);
    void pushNow(collection, true);
  }
}

/** Send any not-yet-uploaded changes now and wait for them, before asking the server to work from them. */
export async function sendRecordPushes(): Promise<void> {
  const queued = [...timers];
  timers.clear();
  await Promise.all(
    queued.map(([collection, timer]) => {
      clearTimeout(timer);
      return pushNow(collection);
    }),
  );
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushRecordPushes);
}
