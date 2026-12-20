import { Pool } from "pg";
import type { Queryable } from "@/lib/persistence/document-store";

export interface PostgresTimeouts {
  /** Longest wait for a connection (covers a sleeping Neon database waking up). */
  readonly connectMs: number;
  /** Longest wait for one query's answer. */
  readonly queryMs: number;
}

const DEFAULT_TIMEOUTS: PostgresTimeouts = { connectMs: 15_000, queryMs: 15_000 };

/** The server is shutting down or not accepting connections yet; a new connection can work. */
const RECONNECT_SQLSTATES = new Set(["57P01", "57P02", "57P03"]);

/** True when the connection failed, as opposed to Postgres rejecting the statement itself. */
function isConnectionFailure(err: unknown): boolean {
  const { severity, code } = (err ?? {}) as { severity?: unknown; code?: unknown };
  return severity === undefined || RECONNECT_SQLSTATES.has(String(code));
}

/**
 * Postgres connection that cannot hang. `pg` waits forever by default, so one connection
 * dropped silently (Neon going to sleep, a network blip) would block every later save until
 * the server was restarted. Here a silent connection is discarded after a time limit and the
 * statement is tried once more on another one. Every statement the document store sends is
 * safe to repeat (upserts, reads, `IF NOT EXISTS`); repeating a counter can only skip a number.
 */
export function createPostgresConnection(
  connectionString: string,
  timeouts: PostgresTimeouts = DEFAULT_TIMEOUTS,
): Queryable & { end(): Promise<void> } {
  const pool = new Pool({
    connectionString,
    max: 5,
    keepAlive: true,
    connectionTimeoutMillis: timeouts.connectMs,
    query_timeout: timeouts.queryMs,
  });
  // Without a listener, an idle connection closed by the database is an uncaught exception.
  pool.on("error", (err) => {
    console.warn("[nairabooks] idle database connection closed:", err.message);
  });
  return {
    async query(text, params) {
      try {
        return await pool.query(text, params);
      } catch (err) {
        if (!isConnectionFailure(err)) throw err;
        console.warn("[nairabooks] database connection failed, retrying once:", (err as Error).message);
        return pool.query(text, params);
      }
    },
    end: () => pool.end(),
  };
}
