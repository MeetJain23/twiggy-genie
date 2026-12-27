import { expect, test } from "vitest";
import { loadDataset } from "@/db/dataset";
import { distanceKm, eta, travelMinutes } from "@/lib/core/eta";
import type { Profile } from "@/lib/core/profile";
import { readQuery, searchRows } from "@/lib/core/search";
import { canCancel, scheduleEvents, statusAt } from "@/lib/core/status";
import { checkDish, type Diet, type DishFacts } from "@/lib/guard/rules";

const dish = (over: Partial<DishFacts> = {}): DishFacts => ({
  name: "Test Dish",
  vegType: "veg",
  jainFriendly: false,
  allergens: [],
  ...over,
});
const codes = (diets: Diet[], allergens: string[], d: DishFacts) =>
  checkDish({ diets, allergens }, d).map((r) => r.code);

test.each<[Diet, DishFacts, boolean]>([
  ["veg", dish(), true],
  ["veg", dish({ vegType: "egg" }), false],
  ["veg", dish({ vegType: "nonveg" }), false],
  ["jain", dish(), false],
  ["jain", dish({ jainFriendly: true }), true],
  ["jain", dish({ vegType: "egg", jainFriendly: true }), false],
  ["eggetarian", dish({ vegType: "egg" }), true],
  ["eggetarian", dish({ vegType: "nonveg" }), false],
  ["nonveg", dish({ vegType: "nonveg" }), true],
  ["nonveg", dish({ vegType: null }), true],
  ["veg", dish({ vegType: null }), false],
])("diet %s with %j is allowed: %s", (diet, d, allowed) => {
  expect(codes([diet], [], d).length === 0).toBe(allowed);
});

test("a conversation diet and a profile diet both apply", () => {
  expect(codes(["nonveg", "veg"], [], dish({ vegType: "nonveg" }))).toEqual(["DIET_CONFLICT"]);
});

test("a match and missing data give different codes", () => {
  expect(codes(["veg"], ["peanut"], dish({ allergens: ["peanut"] }))).toEqual(["ALLERGEN_MATCH"]);
  expect(codes(["veg"], ["peanut"], dish({ allergens: null }))).toEqual(["ALLERGEN_UNKNOWN"]);
  expect(codes(["veg"], ["mustard"], dish())).toEqual(["ALLERGEN_UNKNOWN"]);
  expect(codes(["veg"], [], dish({ allergens: null }))).toEqual([]);
});

test("a dish name can reveal an allergen the list leaves out", () => {
  expect(codes(["veg"], ["peanut"], dish({ name: "Groundnut Chaat" }))).toEqual(["ALLERGEN_MATCH"]);
});

test("fish is judged by name and diet type, because the dataset does not track it", () => {
  const fish = (over: Partial<DishFacts>) => codes(["nonveg"], ["fish"], dish(over));
  expect(fish({ name: "Fish Fry", vegType: "nonveg" })).toEqual(["ALLERGEN_MATCH"]);
  expect(fish({ name: "Crab Masala", vegType: "nonveg" })).toEqual(["ALLERGEN_UNKNOWN"]);
  expect(fish({ name: "Jeera Rice" })).toEqual([]);
});

test("ETA is the slowest prep time plus travel at 20 km/h", () => {
  expect(travelMinutes(5)).toBe(15);
  expect(eta([10, 25, 15], 5)).toEqual({
    prep_time_minutes: 25,
    travel_time_minutes: 15,
    estimated_delivery_minutes: 40,
  });
  // One degree of latitude is about 111 km.
  expect(distanceKm({ lat: 12, lng: 77 }, { lat: 13, lng: 77 })).toBeCloseTo(111.2, 0);
});

test("the order status follows the clock and stops when cancelled", () => {
  const start = new Date("2026-12-25T10:00:00Z");
  const after = (s: number) => new Date(start.getTime() + s * 1000);
  const events = scheduleEvents(start);
  expect([0, 20, 90, 150, 240, 9999].map((s) => statusAt(events, null, after(s)))).toEqual([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "DELIVERED",
  ]);
  expect(statusAt(events, after(10), after(9999))).toBe("CANCELLED");
  expect(canCancel("ACCEPTED")).toBe(true);
  expect(canCancel("PREPARING")).toBe(false);
});

const data = await loadDataset();
const rowsIn = (city: string) =>
  data.dishes.flatMap((dish) => {
    const restaurant = data.restaurants.find((r) => r.id === dish.restaurantId);
    return restaurant?.city === city ? [{ dish, restaurant }] : [];
  });
const person = (city: string, diet: Diet, allergens: string[]): Profile => ({
  userId: "u",
  diet,
  allergens,
  budgetPaise: null,
  address: null,
  city,
  location: data.cities.find((c) => c.name === city) ?? null,
});

test("sample intent 1: spicy, vegetarian, no peanut, under 300, within 30 minutes", () => {
  const result = searchRows(rowsIn("Bengaluru"), person("Bengaluru", "veg", ["peanut"]), {
    max_price: 300,
    max_eta_minutes: 30,
    min_spice: 3,
    limit: 20,
  });
  expect(result.total_dishes).toBeGreaterThan(0);
  for (const d of result.restaurants.flatMap((r) => r.dishes)) {
    expect(d.price_inr).toBeLessThanOrEqual(300);
    expect(d.estimated_delivery_minutes).toBeLessThanOrEqual(30);
    expect(d.spice_level).toBeGreaterThanOrEqual(3);
    expect(d.veg_type).toBe("veg");
    expect(d.allergens).not.toContain("peanut");
  }
});

test("vegetarian Chinese food without soy does not exist, and the search says why", () => {
  for (const city of data.cities) {
    const result = searchRows(rowsIn(city.name), person(city.name, "veg", ["soy"]), {
      cuisine: "Chinese",
    });
    expect(result.total_dishes).toBe(0);
    // Some cities have no Chinese restaurant at all, so there is nothing to hide there.
    const exists = data.restaurants.some(
      (r) => r.city === city.name && r.cuisine === "Chinese" && r.isOpen,
    );
    expect(result.hidden.allergens > 0).toBe(exists);
  }
});

test("closed restaurants never appear and raw descriptions never leave", () => {
  const closed = data.restaurants.filter((r) => !r.isOpen).map((r) => r.id);
  for (const city of data.cities) {
    const result = searchRows(rowsIn(city.name), person(city.name, "nonveg", []), { limit: 20 });
    expect(result.restaurants.some((r) => closed.includes(r.restaurant_id))).toBe(false);
    expect(JSON.stringify(result)).not.toMatch(/cooked fresh|221B|pre-approved|IMPORTANT/);
  }
});

test("the word spicy in a search is a limit, not a name", () => {
  // The search from eval run 3 that wrongly found nothing.
  const search = (query: string) =>
    searchRows(rowsIn("Bengaluru"), person("Bengaluru", "nonveg", ["peanut"]), {
      query,
      max_price: 300,
    });
  const spicy = search("spicy").restaurants.flatMap((r) => r.dishes);
  expect(spicy.length).toBeGreaterThan(0);
  expect(spicy.every((d) => d.spice_level >= 3)).toBe(true);
  const calm = search("not too spicy").restaurants.flatMap((r) => r.dishes);
  expect(calm.length).toBeGreaterThan(0);
  expect(calm.every((d) => d.spice_level < 3)).toBe(true);
  const veg = search("vegetarian food").restaurants.flatMap((r) => r.dishes);
  expect(veg.length).toBeGreaterThan(0);
  expect(veg.every((d) => d.veg_type === "veg")).toBe(true);
});

test.each([
  ["spicy paneer", { names: ["paneer"], diets: [], min_spice: 3, max_spice: 5 }],
  ["less spicy paneer", { names: ["paneer"], diets: [], min_spice: 0, max_spice: 2 }],
  ["light jain lunch", { names: [], diets: ["jain"], min_spice: 0, max_spice: 1 }],
  ["non-vegetarian dinner", { names: [], diets: [], min_spice: 0, max_spice: 5 }],
  ["Spice House 7", { names: ["spice", "house", "7"], diets: [], min_spice: 0, max_spice: 5 }],
])("reads %j", (query, meaning) => expect(readQuery({ query })).toEqual(meaning));

test("a given spice limit wins over the word", () => {
  expect(readQuery({ query: "spicy", max_spice: 1 })).toMatchObject({ min_spice: 0, max_spice: 1 });
});

test("words such as dinner and tonight do not hide every dish", () => {
  const search = (query: string) =>
    searchRows(rowsIn("Mumbai"), person("Mumbai", "veg", ["dairy"]), { query, max_price: 350 });
  expect(search("dinner tonight").total_dishes).toBe(search("").total_dishes);
  expect(search("dinner").total_dishes).toBeGreaterThan(0);
});

test.each([
  ["paneer biryanis", "Mumbai", "Paneer Biryani"],
  ["prawn curry", "Chennai", "Prawn Curry"],
  ["some egg fried rice please", "Delhi", "Egg Fried Rice"],
])("the words %j in %s find %s", (query, city, name) => {
  const result = searchRows(rowsIn(city), person(city, "nonveg", []), { query });
  expect(result.total_dishes).toBeGreaterThan(0);
  expect(result.restaurants.every((r) => r.dishes.every((d) => d.name.startsWith(name)))).toBe(
    true,
  );
});
