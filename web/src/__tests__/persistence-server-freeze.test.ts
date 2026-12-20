// @vitest-environment node
/**
 * The live server used to lock up after a few minutes of normal use: saving stock or posting a
 * transaction writes the ledger twice in one request, and any other request arriving while that
 * save was still travelling to the database spun forever on an empty wait, so the save could
 * never finish. Local file storage saves instantly, which hid it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, PUT } from "@/app/api/records/[collection]/route";
import { registerWorkspaceAccountViaBff } from "@/lib/auth-bff";
import { MemoryDocumentStore, type DocumentStore } from "@/lib/persistence/document-store";
import {
  configureDocumentStoreForTesting,
  ensureHydrated,
  flushDocumentWrites,
  writeDocument,
} from "@/lib/persistence";
import { seedTailoredAccountsForWorkspace } from "@/components/admin/admin-store";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A database that takes `ms` to confirm each save, like Neon over the network. */
function slowStore(ms: number) {
  const saves: Array<[string, unknown]> = [];
  const store: DocumentStore = {
    kind: "postgres",
    loadAll: async () => new Map(),
    save: async (key, doc) => {
      await sleep(ms);
      saves.push([key, doc]);
    },
  };
  return { store, saves };
}

/** Turns an endless wait loop into a failure; otherwise the test process itself would freeze. */
function failOnEndlessLoop(): void {
  const realAll = Promise.all.bind(Promise) as (values: Iterable<unknown>) => Promise<unknown[]>;
  let calls = 0;
  vi.spyOn(Promise, "all").mockImplementation(((values: Iterable<unknown>) => {
    calls += 1;
    if (calls > 5_000) throw new Error("server froze: endless wait loop");
    return realAll(values);
  }) as typeof Promise.all);
}

afterEach(() => {
  vi.restoreAllMocks();
  configureDocumentStoreForTesting(new MemoryDocumentStore());
});

describe("server stays responsive while saves are in flight", () => {
  it("answers other requests while an inventory save is still reaching the database", async () => {
    const { store, saves } = slowStore(60);
    configureDocumentStoreForTesting(store);
    await ensureHydrated();
    const reg = registerWorkspaceAccountViaBff(
      JSON.stringify({
        fullName: "Ada Obi",
        email: "ada@freeze.ng",
        password: "Str0ng-Passw0rd!",
        workspaceName: "Freeze Test Ltd",
        rcNumber: "RC 555111",
        businessType: "RETAIL_ECOMMERCE",
      }),
    );
    expect(reg.status).toBe(201);
    await flushDocumentWrites();
    const workspaceId = (reg.body as { workspace: { id: string } }).workspace.id;
    const headers = { "Content-Type": "application/json", cookie: reg.setCookie!.split(";")[0]! };
    const params = { params: Promise.resolve({ collection: "admin-records" }) };
    const url = "http://localhost/api/records/admin-records";

    const records = [
      ...seedTailoredAccountsForWorkspace(workspaceId, "RETAIL_ECOMMERCE"),
      {
        id: "inv-rice",
        module: "inventory",
        name: "50kg Rice Bag",
        code: "SKU-RICE",
        isActive: true,
        details: {
          itemClass: "Stock Item",
          lastUnitCost: "₦20,000",
          qtyOnHand: "10",
          glInventoryAcct: "1310 — Retail Merchandise Inventory",
        },
      },
    ];
    saves.length = 0;
    failOnEndlessLoop();
    const saving = PUT(new NextRequest(url, { method: "PUT", headers, body: JSON.stringify(records) }), params);
    await sleep(25); // the save is now on its way to the database
    const other = await GET(new NextRequest(url, { headers }), params);
    expect(other.status).toBe(200);
    expect((await saving).status).toBe(200);
    expect(saves.some(([key]) => key.startsWith("ledger:"))).toBe(true);
  });

  it("keeps saves of one document in order across requests and waits for them", async () => {
    const order: unknown[] = [];
    let first = true;
    configureDocumentStoreForTesting({
      kind: "postgres",
      loadAll: async () => new Map(),
      save: async (_key, doc) => {
        const delay = first ? 60 : 1; // the older save is the slow one
        first = false;
        await sleep(delay);
        order.push(doc);
      },
    });
    await ensureHydrated();
    writeDocument("ledger:ws", "older");
    const firstRequest = flushDocumentWrites();
    await sleep(5);
    writeDocument("ledger:ws", "newer");
    await flushDocumentWrites();
    expect(order).toEqual(["older", "newer"]);
    await firstRequest;
  });
});
