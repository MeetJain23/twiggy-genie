import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
/** Accepts either the pool or an open transaction. */
export type Queryable = Database | Transaction;

export function createPool(connectionString: string) {
  const pool = new Pool({
    connectionString,
    max: 5,
    // Neon's free plan sleeps when idle, so the first connection can take a moment.
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 10_000,
  });
  // An idle connection dropped by the server must not crash the process.
  pool.on("error", (error) => console.error("idle database connection closed:", error.message));
  return pool;
}

export const createDb = (pool: Pool): Database => drizzle(pool, { schema });
