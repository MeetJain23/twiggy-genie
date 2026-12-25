import { createHmac } from "node:crypto";
import { and, eq, lt, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { rateLimits } from "@/db/schema";
import { env } from "./env";

/** Counts in Postgres, because memory is not shared between serverless instances. */
export async function allowRequest(
  db: Database,
  key: string,
  limit: number,
  windowSeconds: number,
  now = new Date(),
) {
  const size = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(now.getTime() / size) * size);
  const [row] = await db
    .insert(rateLimits)
    .values({ key, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });
  if (row?.count === 1) {
    await db
      .delete(rateLimits)
      .where(and(eq(rateLimits.key, key), lt(rateLimits.windowStart, windowStart)));
  }
  return (row?.count ?? 1) <= limit;
}

/** A keyed hash, so that no IP address is stored. */
export function clientKey(request: Request) {
  const ip =
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown";
  return createHmac("sha256", env().BETTER_AUTH_SECRET).update(ip).digest("hex").slice(0, 32);
}
