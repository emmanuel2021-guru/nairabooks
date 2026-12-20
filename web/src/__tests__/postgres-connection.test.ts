// @vitest-environment node
/** Database connections that go silent or drop must not hang the server until a restart. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { PostgresDocumentStore } from "@/lib/persistence/document-store";
import { createPostgresConnection } from "@/lib/persistence/postgres-connection";

const message = (type: string, body: Buffer = Buffer.alloc(0)) => {
  const head = Buffer.alloc(5);
  head.write(type, 0);
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
};
const READY = message("Z", Buffer.from("I"));
const DONE = message("C", Buffer.from("OK\0"));

/** Speaks just enough of the Postgres protocol; `silent(n)` = the nth connection never answers. */
async function fakePostgres(silent: (connection: number) => boolean) {
  const sockets: Socket[] = [];
  const server: Server = createServer((socket) => {
    const connection = sockets.push(socket);
    let started = false;
    let buffer = Buffer.alloc(0);
    socket.on("error", () => undefined);
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!started) {
        if (buffer.length < 4 || buffer.length < buffer.readInt32BE(0)) return;
        buffer = buffer.subarray(buffer.readInt32BE(0));
        started = true;
        socket.write(Buffer.concat([message("R", Buffer.alloc(4)), READY]));
      }
      while (buffer.length >= 5 && buffer.length >= buffer.readInt32BE(1) + 1) {
        const type = String.fromCharCode(buffer[0]!);
        buffer = buffer.subarray(buffer.readInt32BE(1) + 1);
        if (silent(connection)) continue;
        if (type === "Q") socket.write(Buffer.concat([DONE, READY]));
        if (type === "S") {
          socket.write(Buffer.concat([message("1"), message("2"), message("n"), DONE, READY]));
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `postgres://test:test@127.0.0.1:${port}/test`,
    sockets,
    close: () => {
      sockets.forEach((s) => s.destroy());
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.restoreAllMocks();
});

async function connect(silent: (connection: number) => boolean) {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const db = await fakePostgres(silent);
  cleanups.push(db.close);
  const connection = createPostgresConnection(db.url, { connectMs: 2_000, queryMs: 150 });
  cleanups.push(() => connection.end());
  return { db, connection };
}

describe("createPostgresConnection", () => {
  it("drops a silent connection and completes the save on a new one", async () => {
    const { db, connection } = await connect((n) => n === 1);
    await new PostgresDocumentStore(connection).save("auth", { ok: true });
    expect(db.sockets.length).toBe(2);
  });

  it("reports an error instead of hanging when the database never answers", async () => {
    const { connection } = await connect(() => true);
    await expect(connection.query("SELECT 1")).rejects.toThrow(/timeout/i);
  });

  it("survives the database closing an idle connection", async () => {
    const { db, connection } = await connect(() => false);
    await connection.query("SELECT 1");
    const closed = new Promise((resolve) => db.sockets[0]!.once("close", resolve));
    db.sockets[0]!.destroy();
    await closed;
    await expect(connection.query("SELECT 1")).resolves.toBeDefined();
  });

  it("does not repeat a statement Postgres rejected", async () => {
    const { Pool } = await import("pg");
    const query = vi
      .spyOn(Pool.prototype, "query")
      .mockImplementation((() => Promise.reject(Object.assign(new Error("syntax error"), { severity: "ERROR", code: "42601" }))) as never);
    const connection = createPostgresConnection("postgres://unused");
    await expect(connection.query("SELEC 1")).rejects.toThrow("syntax error");
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe("PostgresDocumentStore", () => {
  it("recovers when the first table check fails", async () => {
    let calls = 0;
    const store = new PostgresDocumentStore({
      query: async () => {
        calls += 1;
        if (calls === 1) throw new Error("database is waking up");
        return { rows: [] };
      },
    });
    await expect(store.loadAll()).rejects.toThrow("waking up");
    await expect(store.loadAll()).resolves.toEqual(new Map());
  });
});
