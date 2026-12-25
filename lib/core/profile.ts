import { eq } from "drizzle-orm";
import type { Queryable } from "@/db/client";
import { cities, profiles } from "@/db/schema";
import { normalizeAllergens } from "@/lib/guard/allergens";
import type { Diet } from "@/lib/guard/rules";
import type { Point } from "./eta";
import { CoreError, toInr, toPaise } from "./result";

export type Profile = {
  userId: string;
  diet: Diet;
  allergens: string[];
  budgetPaise: number | null;
  address: string | null;
  city: string | null;
  location: Point | null;
};

const CITY_ALIASES: Record<string, string> = {
  bangalore: "Bengaluru",
  bombay: "Mumbai",
  madras: "Chennai",
  "new delhi": "Delhi",
  poona: "Pune",
};

/** Returns the dataset spelling of a city, or the cleaned input when Twiggy does not serve it. */
export async function findCity(q: Queryable, input: string) {
  const text = input.trim().replace(/\s+/g, " ");
  const wanted = (CITY_ALIASES[text.toLowerCase()] ?? text).toLowerCase();
  const served = (await q.select().from(cities)).find((c) => c.name.toLowerCase() === wanted);
  return served
    ? { name: served.name, location: { lat: served.lat, lng: served.lng } }
    : { name: text, location: null };
}

export async function getProfile(q: Queryable, userId: string): Promise<Profile> {
  const [row] = await q.select().from(profiles).where(eq(profiles.userId, userId));
  if (!row) {
    throw new CoreError(
      "PROFILE_MISSING",
      "This account has no food profile yet.",
      "Ask the user to complete their profile on the Twiggy website.",
    );
  }
  return {
    userId,
    diet: row.diet,
    allergens: row.allergens,
    budgetPaise: row.budgetPaise,
    address: row.address,
    city: row.city,
    location: row.lat !== null && row.lng !== null ? { lat: row.lat, lng: row.lng } : null,
  };
}

export type ProfileInput = {
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  budget_inr: number | null;
};

export const profileView = (p: Profile) => ({
  diet: p.diet,
  allergens: p.allergens,
  city: p.city,
  address: p.address,
  budget_inr: p.budgetPaise === null ? null : toInr(p.budgetPaise),
});

/** Only the website calls this. No MCP tool can change a profile. */
export async function saveProfile(q: Queryable, userId: string, input: ProfileInput) {
  const city = await findCity(q, input.city);
  if (!city.location) {
    throw new CoreError(
      "CITY_NOT_SERVED",
      `Twiggy is not in ${city.name}.`,
      "Choose another city.",
    );
  }
  const values = {
    diet: input.diet,
    allergens: normalizeAllergens(input.allergens),
    budgetPaise: input.budget_inr === null ? null : toPaise(input.budget_inr),
    address: input.address,
    city: city.name,
    lat: city.location.lat,
    lng: city.location.lng,
    updatedAt: new Date(),
  };
  await q
    .insert(profiles)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: profiles.userId, set: values });
  return profileView(await getProfile(q, userId));
}
