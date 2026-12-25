import { env } from "@/lib/env";
import { createDb, createPool, type Database } from "./client";

const store = globalThis as typeof globalThis & { twiggyDb?: Database };

/** One pool per server process, kept across hot reloads in development. */
export function db(): Database {
  store.twiggyDb ??= createDb(createPool(env().DATABASE_URL));
  return store.twiggyDb;
}
