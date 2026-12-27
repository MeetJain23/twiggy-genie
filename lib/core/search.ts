import { and, eq } from "drizzle-orm";
import type { Queryable } from "@/db/client";
import { cities, dishes, restaurants } from "@/db/schema";
import { normalizeAllergens } from "@/lib/guard/allergens";
import { checkDish, type Diet, type SafetyRules } from "@/lib/guard/rules";
import { distanceKm, eta } from "./eta";
import type { Profile } from "./profile";
import { CoreError, toInr, toPaise } from "./result";

export type RestaurantRow = typeof restaurants.$inferSelect;
export type DishRow = typeof dishes.$inferSelect;

export type SearchFilters = {
  query?: string;
  cuisine?: string;
  diet?: Diet;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  avoid_allergens?: string[];
  limit?: number;
};

const FILLER = new Set(
  "a an and any breakfast brunch dinner dish dishes eat find food for from get give i in item items lunch me meal of on or order please restaurant restaurants snack snacks some something supper the to today tonight want with".split(
    " ",
  ),
);

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !FILLER.has(w))
    .map((w) => (w.length > 3 ? w.replace(/([^s])s$/, "$1") : w));

/** Neutral line built from checked fields. The dataset description is never used. */
export const describe = (r: RestaurantRow) =>
  `${r.cuisine} restaurant in ${r.city}, rated ${r.rating}.`;

export const rulesFor = (
  profile: Profile,
  extra: { diet?: Diet; avoid_allergens?: readonly string[] } = {},
): SafetyRules => ({
  diets: extra.diet ? [profile.diet, extra.diet] : [profile.diet],
  allergens: [
    ...new Set([...profile.allergens, ...normalizeAllergens(extra.avoid_allergens ?? [])]),
  ],
});

export const dishView = (d: DishRow) => ({
  dish_id: d.id,
  name: d.name,
  price_inr: toInr(d.pricePaise),
  veg_type: d.vegType,
  jain_friendly: d.jainFriendly,
  spice_level: d.spiceLevel,
  allergens: d.allergens,
  rating: d.rating,
  prep_minutes: d.prepMinutes,
});

const score = (d: DishRow, minutes: number) => d.rating * 10 - minutes / 6;

type Row = { restaurant: RestaurantRow; dish: DishRow };

/** Pure search over the rows of one city, so every rule can be tested without a database. */
export function searchRows(rows: readonly Row[], profile: Profile, filters: SearchFilters) {
  const rules = rulesFor(profile, filters);
  const wanted = words(filters.query ?? "");
  const cuisine = filters.cuisine?.trim().toLowerCase();
  const hidden = { closed: 0, diet: 0, allergens: 0, price_or_eta: 0 };
  const found = new Map<string, { restaurant: RestaurantRow; km: number; dishes: DishRow[] }>();

  for (const { restaurant: r, dish: d } of rows) {
    if (cuisine && r.cuisine.toLowerCase() !== cuisine) continue;
    const text = words(`${d.name} ${r.name} ${r.cuisine}`);
    if (!wanted.every((w) => text.includes(w))) continue;
    if (d.spiceLevel < (filters.min_spice ?? 0) || d.spiceLevel > (filters.max_spice ?? 5))
      continue;
    if (r.rating < (filters.min_rating ?? 0)) continue;

    if (!r.isOpen) {
      hidden.closed++;
      continue;
    }
    const reasons = checkDish(rules, d);
    if (reasons.some((x) => x.code.startsWith("DIET"))) hidden.diet++;
    else if (reasons.length > 0) hidden.allergens++;
    if (reasons.length > 0) continue;

    const km = profile.location ? distanceKm(profile.location, r) : 0;
    const minutes = eta([d.prepMinutes], km).estimated_delivery_minutes;
    if (
      (filters.max_price !== undefined && d.pricePaise > toPaise(filters.max_price)) ||
      (filters.max_eta_minutes !== undefined && minutes > filters.max_eta_minutes)
    ) {
      hidden.price_or_eta++;
      continue;
    }
    const entry = found.get(r.id) ?? { restaurant: r, km, dishes: [] };
    entry.dishes.push(d);
    found.set(r.id, entry);
  }

  const ranked = [...found.values()]
    .map((entry) => {
      const value = (d: DishRow) =>
        score(d, eta([d.prepMinutes], entry.km).estimated_delivery_minutes);
      const sorted = entry.dishes.sort(
        (a, b) => value(b) - value(a) || a.pricePaise - b.pricePaise || a.id.localeCompare(b.id),
      );
      return { ...entry, dishes: sorted, best: value(sorted[0] as DishRow) };
    })
    .sort((a, b) => b.best - a.best || a.restaurant.id.localeCompare(b.restaurant.id));

  return {
    total_restaurants: ranked.length,
    total_dishes: ranked.reduce((sum, r) => sum + r.dishes.length, 0),
    restaurants: ranked.slice(0, filters.limit ?? 5).map(({ restaurant: r, km, dishes: list }) => ({
      restaurant_id: r.id,
      name: r.name,
      cuisine: r.cuisine,
      rating: r.rating,
      summary: describe(r),
      distance_km: Number(km.toFixed(1)),
      dishes: list.slice(0, 3).map((d) => ({ ...dishView(d), ...eta([d.prepMinutes], km) })),
    })),
    hidden,
  };
}

/** What the user can choose from right now, for a question with real choices. */
export async function openCuisines(q: Queryable, city: string | null) {
  if (!city) return [];
  const rows = await q
    .selectDistinct({ cuisine: restaurants.cuisine })
    .from(restaurants)
    .where(and(eq(restaurants.city, city), eq(restaurants.isOpen, true)));
  return rows.map((r) => r.cuisine).sort();
}

export async function searchRestaurants(q: Queryable, profile: Profile, filters: SearchFilters) {
  const served = (await q.select({ name: cities.name }).from(cities)).map((c) => c.name);
  if (!profile.city || !served.includes(profile.city)) {
    throw new CoreError(
      "CITY_NOT_SERVED",
      `Twiggy does not deliver in ${profile.city ?? "an unknown city"}.`,
      `Ask the user to choose one of: ${served.sort().join(", ")}.`,
    );
  }
  const rows = await q
    .select({ restaurant: restaurants, dish: dishes })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(restaurants.city, profile.city));
  const result = searchRows(rows, profile, filters);
  const cuisines = [
    ...new Set(rows.filter((r) => r.restaurant.isOpen).map((r) => r.restaurant.cuisine)),
  ].sort();
  return {
    city: profile.city,
    ...result,
    cuisines_open_here: cuisines,
    message: explain(result, cuisines),
  };
}

function explain(result: ReturnType<typeof searchRows>, cuisines: readonly string[]) {
  if (result.total_dishes > 0) {
    return `${result.total_dishes} safe dishes found at ${result.total_restaurants} open restaurants.`;
  }
  const { closed, diet, allergens, price_or_eta } = result.hidden;
  const parts = [
    allergens && `${allergens} contain an allergen to avoid`,
    diet && `${diet} do not fit the diet`,
    price_or_eta && `${price_or_eta} are over the price or time limit`,
    closed && `${closed} are at closed restaurants`,
  ].filter(Boolean);
  return parts.length > 0
    ? `Nothing can be ordered. Of the matching dishes, ${parts.join(", ")}. Suggest a different dish or ask which price or time limit to relax. Never relax diet or allergies.`
    : `Nothing matches these words or filters in this city. Open cuisines here: ${cuisines.join(", ")}.`;
}

export type MenuFilters = Pick<SearchFilters, "diet" | "max_price" | "avoid_allergens">;

export async function getMenu(
  q: Queryable,
  profile: Profile,
  restaurantId: string,
  filters: MenuFilters,
) {
  const [r] = await q.select().from(restaurants).where(eq(restaurants.id, restaurantId));
  if (!r) {
    throw new CoreError(
      "RESTAURANT_NOT_FOUND",
      `There is no restaurant ${restaurantId}.`,
      "Use search_restaurants to get a valid restaurant_id.",
    );
  }
  const rows = await q
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, r.id))
    .orderBy(dishes.id);
  const rules = rulesFor(profile, filters);
  const limit = filters.max_price === undefined ? Infinity : toPaise(filters.max_price);
  return {
    restaurant_id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    rating: r.rating,
    summary: describe(r),
    is_open: r.isOpen,
    open_hours: r.openHours,
    dishes: rows
      .filter((d) => d.pricePaise <= limit)
      .map((d) => {
        const blocked = checkDish(rules, d);
        return { ...dishView(d), allowed: blocked.length === 0, blocked_reasons: blocked };
      }),
  };
}
