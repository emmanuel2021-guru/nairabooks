/**
 * Saving a list of records (transactions, Admin records) as changes instead of a whole list.
 *
 * Each browser keeps a "baseline": the fingerprint of every record as the server last had it.
 * A save sends only the records added, changed or removed since then, with the fingerprint each
 * one had in the baseline. The server applies a change only when its own copy still has that
 * fingerprint, so a record changed by another tab or user in the meantime is kept, and records
 * another tab added are never dropped. Pure functions: used by the browser and the server.
 */

export interface RecordChanges {
  /** New and changed records. */
  readonly upserts: readonly unknown[];
  /** Ids of removed records. */
  readonly deletes: readonly string[];
  /** For each id above: its fingerprint when this browser last saw it (null: new to this browser). */
  readonly base: Readonly<Record<string, string | null>>;
}

export interface MergeResult {
  readonly merged: unknown[];
  /** Ids whose change was not applied because the server's copy had changed since. */
  readonly conflicts: string[];
}

/** JSON with object keys sorted, so the same record always gives the same text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** A short fingerprint of a record (FNV-1a over its canonical JSON). */
export function recordFingerprint(record: unknown): string {
  const text = canonicalJson(record);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16)}-${text.length.toString(36)}`;
}

export function recordId(record: unknown): string | null {
  const id = record && typeof record === "object" ? (record as { id?: unknown }).id : undefined;
  return typeof id === "string" && id ? id : null;
}

/** Fingerprints by id of a list as saved on the server. */
export function baselineOf(list: readonly unknown[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of list) {
    const id = recordId(r);
    if (id) out.set(id, recordFingerprint(r));
  }
  return out;
}

/** What changed in `next` since `baseline`. Records without an id can't be tracked and are skipped. */
export function diffRecordList(baseline: ReadonlyMap<string, string>, next: readonly unknown[]): RecordChanges {
  const upserts: unknown[] = [];
  const base: Record<string, string | null> = {};
  const seen = new Set<string>();
  for (const r of next) {
    const id = recordId(r);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const before = baseline.get(id) ?? null;
    if (before !== recordFingerprint(r)) {
      upserts.push(r);
      base[id] = before;
    }
  }
  const deletes: string[] = [];
  for (const [id, fp] of baseline) {
    if (!seen.has(id)) {
      deletes.push(id);
      base[id] = fp;
    }
  }
  return { upserts, deletes, base };
}

export function hasChanges(c: RecordChanges): boolean {
  return c.upserts.length > 0 || c.deletes.length > 0;
}

/**
 * Apply changes to the server's list. A change goes in when the server's record still matches
 * the fingerprint the browser started from, when it is new on both sides, or when the server
 * already has exactly the incoming record. Otherwise it is a conflict and the server's copy stays.
 * New records go first (lists are newest first); the order of the rest is kept.
 */
export function mergeRecordChanges(stored: readonly unknown[], changes: RecordChanges): MergeResult {
  const conflicts: string[] = [];
  const byId = new Map<string, number>();
  stored.forEach((r, i) => {
    const id = recordId(r);
    if (id && !byId.has(id)) byId.set(id, i);
  });
  const result: (unknown | undefined)[] = [...stored];
  const added: unknown[] = [];
  const allowed = (id: string, incoming: unknown | undefined): boolean => {
    const at = byId.get(id);
    const current = at === undefined ? undefined : result[at];
    const base = changes.base[id] ?? null;
    if (current === undefined) return base === null || incoming === undefined;
    if (incoming !== undefined && recordFingerprint(current) === recordFingerprint(incoming)) return true;
    // New to this browser but already on the server (e.g. saved by the server itself): the
    // browser's copy is the one just written, so it is taken.
    if (base === null) return true;
    return recordFingerprint(current) === base;
  };
  for (const r of changes.upserts) {
    const id = recordId(r);
    if (!id) continue;
    if (!allowed(id, r)) {
      conflicts.push(id);
      continue;
    }
    const at = byId.get(id);
    if (at === undefined) added.push(r);
    else result[at] = r;
  }
  for (const id of changes.deletes) {
    const at = byId.get(id);
    if (at === undefined) continue;
    if (!allowed(id, undefined)) {
      conflicts.push(id);
      continue;
    }
    result[at] = undefined;
  }
  return { merged: [...added, ...result.filter((r) => r !== undefined)], conflicts };
}

/** Checks a PATCH body's shape. */
export function parseRecordChanges(value: unknown): RecordChanges | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as { upserts?: unknown; deletes?: unknown; base?: unknown };
  if (!Array.isArray(v.upserts) || !Array.isArray(v.deletes)) return null;
  if (!v.deletes.every((d) => typeof d === "string")) return null;
  const base = v.base && typeof v.base === "object" && !Array.isArray(v.base) ? (v.base as Record<string, unknown>) : {};
  const cleanBase: Record<string, string | null> = {};
  for (const [k, b] of Object.entries(base)) cleanBase[k] = typeof b === "string" ? b : null;
  return { upserts: v.upserts, deletes: v.deletes as string[], base: cleanBase };
}
