import { migrate } from "drizzle-orm/node-postgres/migrator";
import { env } from "@/lib/env";
import { createDb, createPool } from "./client";

const pool = createPool(env().DATABASE_URL);
await migrate(createDb(pool), { migrationsFolder: "./db/migrations" });
await pool.end();
console.log("migrations applied");
