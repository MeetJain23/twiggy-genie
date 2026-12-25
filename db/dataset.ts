import { readFile } from "node:fs/promises";
import { z } from "zod";
import { ALLERGENS } from "@/lib/guard/allergens";
import { looksLikeInjection, safeName } from "@/lib/sanitize";

export const CUISINES = [
  "Biryani",
  "Chinese",
  "Desserts",
  "Healthy",
  "North Indian",
  "Seafood",
  "South Indian",
  "Street Food",
] as const;

const restaurantSchema = z.strictObject({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.string().min(1).max(40),
  cuisine: z.enum(CUISINES),
  description: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5),
  open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const dishSchema = z.strictObject({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.enum(ALLERGENS)),
  price: z.number().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});

const readJson = async (name: string) =>
  JSON.parse(await readFile(new URL(`../data/${name}`, import.meta.url), "utf8"));

/** Reads and validates the dataset. Any unexpected value stops the import. */
export async function loadDataset() {
  const rawRestaurants = z.array(restaurantSchema).parse(await readJson("restaurants.json"));
  const rawDishes = z.array(dishSchema).parse(await readJson("dishes.json"));

  const cities = [...new Set(rawRestaurants.map((r) => r.city))].sort().map((name) => {
    const inCity = rawRestaurants.filter((r) => r.city === name);
    const mean = (pick: (r: (typeof inCity)[number]) => number) =>
      Number((inCity.reduce((sum, r) => sum + pick(r), 0) / inCity.length).toFixed(5));
    return { name, lat: mean((r) => r.lat), lng: mean((r) => r.lng) };
  });

  const restaurants = rawRestaurants.map((r) => ({
    id: r.id,
    name: safeName(r.name, `Restaurant ${r.id}`),
    city: r.city,
    cuisine: r.cuisine,
    descriptionRaw: r.description,
    descriptionFlagged: looksLikeInjection(r.description),
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    openHours: r.open_hours,
    isOpen: r.is_open,
    priceBand: r.price_band,
  }));

  const dishes = rawDishes.map((d) => ({
    id: d.id,
    restaurantId: d.restaurant_id,
    name: safeName(d.name, `Dish ${d.id}`),
    vegType: d.veg_type,
    jainFriendly: d.jain_friendly,
    spiceLevel: d.spice_level,
    allergens: d.allergens as string[],
    pricePaise: Math.round(d.price * 100),
    prepMinutes: d.prep_minutes,
    rating: d.rating,
  }));

  return { cities, restaurants, dishes };
}
