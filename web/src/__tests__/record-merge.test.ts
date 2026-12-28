/**
 * Saving record lists as changes (record-merge.ts): a save sends only what changed since this
 * browser last saw the server's list, and the server applies each change only if nobody else
 * changed that record first. This is what stops one tab wiping records another tab saved.
 */
import { describe, expect, it } from "vitest";
import {
  baselineOf,
  canonicalJson,
  diffRecordList,
  hasChanges,
  mergeRecordChanges,
  parseRecordChanges,
  recordFingerprint,
} from "@/lib/record-merge";

const r = (id: string, extra: Record<string, unknown> = {}) => ({ id, reference: id, ...extra });

describe("fingerprints", () => {
  it("are the same whatever order the keys are in, and change when a value changes", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 1, e: 0 }] } })).toBe('{"a":{"c":[3,{"e":0,"f":1}],"d":2},"b":1}');
    expect(recordFingerprint({ id: "A", amount: 5 })).toBe(recordFingerprint({ amount: 5, id: "A" }));
    expect(recordFingerprint({ id: "A", amount: 5 })).not.toBe(recordFingerprint({ id: "A", amount: 6 }));
  });

  it("ignore keys set to undefined, as JSON does", () => {
    expect(recordFingerprint({ id: "A", memo: undefined })).toBe(recordFingerprint({ id: "A" }));
  });
});

describe("what a save sends", () => {
  it("sends only new, changed and removed records, each with the fingerprint it started from", () => {
    const server = [r("A"), r("B"), r("C")];
    const baseline = baselineOf(server);
    const next = [r("NEW"), r("A"), r("B", { memo: "edited" })];
    const changes = diffRecordList(baseline, next);
    expect(changes.upserts.map((u) => (u as { id: string }).id)).toEqual(["NEW", "B"]);
    expect(changes.deletes).toEqual(["C"]);
    expect(changes.base).toEqual({ NEW: null, B: baseline.get("B"), C: baseline.get("C") });
    expect(hasChanges(changes)).toBe(true);
  });

  it("sends nothing when the list is as the server has it", () => {
    const list = [r("A"), r("B")];
    expect(hasChanges(diffRecordList(baselineOf(list), [...list]))).toBe(false);
  });

  it("skips records without an id and repeated ids", () => {
    const changes = diffRecordList(new Map(), [{ reference: "no id" }, r("A"), r("A", { memo: "dup" })]);
    expect(changes.upserts).toEqual([r("A")]);
  });
});

describe("how the server merges a save", () => {
  it("keeps records another tab added while this one was editing (the bug that lost a credit memo)", () => {
    const seen = [r("A"), r("B")];
    const baseline = baselineOf(seen);
    // Another tab saved OTHER since this tab last pulled.
    const stored = [r("OTHER"), ...seen];
    // This tab adds its own record and edits A.
    const changes = diffRecordList(baseline, [r("MINE"), r("A", { memo: "x" }), r("B")]);
    const { merged, conflicts } = mergeRecordChanges(stored, changes);
    expect(conflicts).toEqual([]);
    expect(merged.map((m) => (m as { id: string }).id)).toEqual(["MINE", "OTHER", "A", "B"]);
    expect(merged[2]).toEqual(r("A", { memo: "x" }));
  });

  it("keeps the other tab's version when both changed the same record", () => {
    const baseline = baselineOf([r("A")]);
    const stored = [r("A", { memo: "theirs" })];
    const { merged, conflicts } = mergeRecordChanges(stored, diffRecordList(baseline, [r("A", { memo: "mine" })]));
    expect(conflicts).toEqual(["A"]);
    expect(merged).toEqual([r("A", { memo: "theirs" })]);
  });

  it("does not delete a record someone else changed after this browser saw it", () => {
    const baseline = baselineOf([r("A"), r("B")]);
    const stored = [r("A", { memo: "theirs" }), r("B")];
    const { merged, conflicts } = mergeRecordChanges(stored, diffRecordList(baseline, [r("B")]));
    expect(conflicts).toEqual(["A"]);
    expect(merged.map((m) => (m as { id: string }).id)).toEqual(["A", "B"]);
  });

  it("deletes an unchanged record, and ignores a delete of one already gone", () => {
    const baseline = baselineOf([r("A"), r("B")]);
    const { merged, conflicts } = mergeRecordChanges([r("B")], diffRecordList(baseline, []));
    expect(conflicts).toEqual([]);
    expect(merged).toEqual([]);
  });

  it("accepts a change the server already has, and a record new to this browser the server wrote", () => {
    const same = mergeRecordChanges([r("A", { memo: "x" })], {
      upserts: [r("A", { memo: "x" })],
      deletes: [],
      base: { A: "stale" },
    });
    expect(same.conflicts).toEqual([]);
    const fresh = mergeRecordChanges([r("A", { status: "Posted" })], { upserts: [r("A", { status: "Posted", memo: "m" })], deletes: [], base: { A: null } });
    expect(fresh.conflicts).toEqual([]);
    expect(fresh.merged).toEqual([r("A", { status: "Posted", memo: "m" })]);
  });

  it("refuses to re-create a record another tab deleted after this one saw it", () => {
    const baseline = baselineOf([r("A")]);
    const { merged, conflicts } = mergeRecordChanges([], diffRecordList(baseline, [r("A", { memo: "edit" })]));
    expect(conflicts).toEqual(["A"]);
    expect(merged).toEqual([]);
  });
});

describe("checking a PATCH body", () => {
  it("accepts a well-formed change set and cleans the fingerprints", () => {
    expect(parseRecordChanges({ upserts: [r("A")], deletes: ["B"], base: { A: null, B: "fp", C: 7 } })).toEqual({
      upserts: [r("A")],
      deletes: ["B"],
      base: { A: null, B: "fp", C: null },
    });
    expect(parseRecordChanges({ upserts: [], deletes: [] })).toEqual({ upserts: [], deletes: [], base: {} });
  });

  it("rejects anything else", () => {
    expect(parseRecordChanges(null)).toBeNull();
    expect(parseRecordChanges([r("A")])).toBeNull();
    expect(parseRecordChanges({ upserts: [] })).toBeNull();
    expect(parseRecordChanges({ upserts: [], deletes: [1] })).toBeNull();
  });
});
