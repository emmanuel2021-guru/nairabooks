// @vitest-environment node
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { MemoryDocumentStore, PostgresDocumentStore, type Queryable } from "@/lib/persistence/document-store";
import { configureDocumentStoreForTesting, ensureHydrated, nextSequence, raiseSequence } from "@/lib/persistence";
import { allocateReference } from "@/lib/reference-allocator";

let pg: PGlite;
const pgQueryable = (): Queryable => ({
  query: (text, params) => pg.query(text, params as unknown[]) as Promise<{ rows: Record<string, unknown>[] }>,
});

beforeAll(async () => {
  pg = new PGlite();
  await pg.waitReady;
}, 60_000);

afterEach(() => configureDocumentStoreForTesting(new MemoryDocumentStore()));

describe("document-number sequences", () => {
  it("never hand the same number to two server processes sharing one database", async () => {
    // Two app servers behind a load balancer: separate stores (and caches), one database.
    const serverA = new PostgresDocumentStore(pgQueryable());
    const serverB = new PostgresDocumentStore(pgQueryable());
    const asks = Array.from({ length: 30 }, (_, i) => (i % 2 ? serverA : serverB).sequences.next("numbering:ws-1:INV-2026", 0));
    const numbers = await Promise.all(asks);
    expect(new Set(numbers).size).toBe(30);
    expect([...numbers].sort((a, b) => a - b)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
  });

  it("continues past numbers already used and numbers typed by hand", async () => {
    const store = new PostgresDocumentStore(pgQueryable());
    expect(await store.sequences.next("numbering:ws-2:INV-2026", 41)).toBe(42);
    await store.sequences.raise("numbering:ws-2:INV-2026", 50);
    await store.sequences.raise("numbering:ws-2:INV-2026", 10); // never moves down
    expect(await store.sequences.next("numbering:ws-2:INV-2026", 0)).toBe(51);
  });

  it("issues invoice numbers through the database when one is configured", async () => {
    configureDocumentStoreForTesting(new PostgresDocumentStore(pgQueryable()));
    await ensureHydrated();
    const refs = await Promise.all(
      Array.from({ length: 5 }, () => allocateReference("ws-3", "sales-invoicing", "2026-12-15", [{ typeId: "sales-invoicing", reference: "INV-2026-009" }])),
    );
    expect(refs.sort()).toEqual(["INV-2026-010", "INV-2026-011", "INV-2026-012", "INV-2026-013", "INV-2026-014"]);
  });

  it("without a database, keeps the counter in the process", async () => {
    configureDocumentStoreForTesting(new MemoryDocumentStore());
    expect(await nextSequence("numbering:ws-4:INV-2026", 3)).toBe(4);
    await raiseSequence("numbering:ws-4:INV-2026", 9);
    expect(await nextSequence("numbering:ws-4:INV-2026", 0)).toBe(10);
  });
});
