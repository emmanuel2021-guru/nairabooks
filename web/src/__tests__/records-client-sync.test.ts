import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hydrateTransactionsFromServer,
  loadTransactions,
  resetTransactionsStore,
  saveTransactions,
} from "@/components/transactions/transactions-store";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

const WS = "dddddddd-dddd-4ddd-8ddd-dddddddd0001";
const OTHER_WS = "eeeeeeee-eeee-4eee-8eee-eeeeeeee0001";

const tx = (id: string) => ({ id, reference: id }) as unknown as TransactionRecord;

type FetchCall = { url: string; init?: RequestInit };
let calls: FetchCall[];

function mockServer(saved: unknown): void {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (!init?.method || init.method === "GET") {
        return new Response(JSON.stringify({ workspaceId: WS, collection: "transactions", data: saved }), {
          status: 200,
        });
      }
      if (init.method === "PATCH") {
        // The server merges the change set into what it has and answers with the merged list.
        const changes = JSON.parse(String(init.body)) as { upserts: { id: string }[]; deletes: string[] };
        const merged = [...changes.upserts, ...((saved as { id: string }[] | null) ?? []).filter(
          (r) => !changes.upserts.some((u) => u.id === r.id) && !changes.deletes.includes(r.id),
        )];
        return new Response(JSON.stringify({ workspaceId: WS, collection: "transactions", data: merged, conflicts: [] }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    }),
  );
}

/** Uploads: lists are sent as changes since the last save (PATCH), merged on the server. */
const puts = () => calls.filter((c) => c.init?.method === "PATCH");
const upsertIds = (c: FetchCall) =>
  (JSON.parse(String(c.init!.body)) as { upserts: { id: string }[] }).upserts.map((t) => t.id);

beforeEach(() => {
  vi.useFakeTimers();
  window.sessionStorage.clear();
  resetTransactionsStore(WS);
  resetTransactionsStore(OTHER_WS);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("transactions store ↔ server sync", () => {
  it("replaces the local cache with the server's saved records", async () => {
    mockServer([tx("SERVER-1"), tx("SERVER-2")]);
    await hydrateTransactionsFromServer();
    expect(loadTransactions(WS).map((t) => t.id)).toEqual(["SERVER-1", "SERVER-2"]);
    expect(window.localStorage.getItem("nairabooks_active_workspace")).toBe(WS);
  });

  it("uploads changes to the server after a short debounce, once", async () => {
    mockServer([]);
    await hydrateTransactionsFromServer();
    saveTransactions([tx("A")], WS);
    saveTransactions([tx("A"), tx("B")], WS);
    expect(puts()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(500);
    expect(puts()).toHaveLength(1);
    expect(puts()[0]!.url).toBe("/api/records/transactions");
    expect(upsertIds(puts()[0]!)).toEqual(["A", "B"]);
  });

  it("uploads this browser's records when the workspace has never saved any", async () => {
    mockServer(null);
    saveTransactions([tx("LOCAL-ONLY")], WS); // before the server is known: not uploaded
    await hydrateTransactionsFromServer();
    await vi.advanceTimersByTimeAsync(500);
    expect(puts()).toHaveLength(1);
    expect(upsertIds(puts()[0]!)).toEqual(["LOCAL-ONLY"]);
  });

  it("never uploads records cached for a different workspace", async () => {
    mockServer([]);
    await hydrateTransactionsFromServer();
    saveTransactions([tx("STALE")], OTHER_WS);
    await vi.advanceTimersByTimeAsync(500);
    expect(puts()).toHaveLength(0);
  });

  it("sends only what changed since the last pull, so records another tab saved are not wiped", async () => {
    mockServer([tx("S1"), tx("S2")]);
    await hydrateTransactionsFromServer();
    saveTransactions([tx("NEW"), tx("S1")], WS); // added NEW, removed S2
    await vi.advanceTimersByTimeAsync(500);
    expect(puts()).toHaveLength(1);
    const changes = JSON.parse(String(puts()[0]!.init!.body)) as {
      upserts: { id: string }[];
      deletes: string[];
      base: Record<string, string | null>;
    };
    expect(changes.upserts.map((u) => u.id)).toEqual(["NEW"]);
    expect(changes.deletes).toEqual(["S2"]);
    expect(changes.base.NEW).toBeNull();
    expect(typeof changes.base.S2).toBe("string");
    // Nothing is ever sent as a whole list.
    expect(calls.some((c) => c.init?.method === "PUT")).toBe(false);
  });

  it("sends nothing when the list is as the server has it", async () => {
    mockServer([tx("S1")]);
    await hydrateTransactionsFromServer();
    saveTransactions([tx("S1")], WS);
    await vi.advanceTimersByTimeAsync(500);
    expect(puts()).toHaveLength(0);
  });
});
