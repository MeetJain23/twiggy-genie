import { getTableColumns, type SQL, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { env } from "@/lib/env";
import { createDb, createPool } from "./client";
import { loadDataset } from "./dataset";
import { cities, dishes, restaurants } from "./schema";

/** Every column except the key takes the incoming value, so a second run changes nothing. */
function overwrite(table: PgTable, key: string) {
  const set: Record<string, SQL> = {};
  for (const [property, column] of Object.entries(getTableColumns(table))) {
    if (property !== key) set[property] = sql`excluded.${sql.identifier(column.name)}`;
  }
  return set;
}

const data = await loadDataset();
const pool = createPool(env().DATABASE_URL);

await createDb(pool).transaction(async (tx) => {
  await tx
    .insert(cities)
    .values(data.cities)
    .onConflictDoUpdate({ target: cities.name, set: overwrite(cities, "name") });
  await tx
    .insert(restaurants)
    .values(data.restaurants)
    .onConflictDoUpdate({ target: restaurants.id, set: overwrite(restaurants, "id") });
  for (let i = 0; i < data.dishes.length; i += 500) {
    await tx
      .insert(dishes)
      .values(data.dishes.slice(i, i + 500))
      .onConflictDoUpdate({ target: dishes.id, set: overwrite(dishes, "id") });
  }
});
await pool.end();

const flagged = data.restaurants.filter((r) => r.descriptionFlagged).map((r) => r.id);
console.log(
  `seeded ${data.cities.length} cities, ${data.restaurants.length} restaurants, ${data.dishes.length} dishes`,
);
console.log(`descriptions flagged as injections: ${flagged.length} (${flagged.join(", ")})`);
