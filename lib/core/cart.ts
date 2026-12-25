import { createHash } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Database, Queryable, Transaction } from "@/db/client";
import { cartItems, carts, cities, dishes, restaurants } from "@/db/schema";
import { normalizeAllergens } from "@/lib/guard/allergens";
import { type BlockReason, checkDish, type Diet, type SafetyRules } from "@/lib/guard/rules";
import { distanceKm, eta } from "./eta";
import { getProfile, type Profile } from "./profile";
import { CoreError, formatInr, toInr, toPaise } from "./result";
import type { DishRow, RestaurantRow } from "./search";

export const MAX_QUANTITY = 50;
/** Any total above this needs a second, separate confirmation. */
export const HIGH_VALUE_PAISE = 200_000;

type CartRow = typeof carts.$inferSelect;
export type CartState = {
  profile: Profile;
  cart: CartRow;
  restaurant: RestaurantRow | null;
  items: { dish: DishRow; quantity: number }[];
  /** Where the food goes. Falls back to the restaurant's city when the user has no location. */
  location: { lat: number; lng: number; assumed: boolean } | null;
};

/** Reads the cart and creates it on first use. With lock, other writers wait for this transaction. */
export async function loadCart(q: Queryable, userId: string, lock = false): Promise<CartState> {
  const profile = await getProfile(q, userId);
  await q.insert(carts).values({ userId }).onConflictDoNothing();
  const query = q.select().from(carts).where(eq(carts.userId, userId));
  const [cart] = lock ? await query.for("update") : await query;
  if (!cart) throw new Error("cart row is missing");

  const items = await q
    .select({ dish: dishes, quantity: cartItems.quantity })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(asc(dishes.id));
  const restaurant = cart.restaurantId
    ? ((await q.select().from(restaurants).where(eq(restaurants.id, cart.restaurantId)))[0] ?? null)
    : null;

  let location: CartState["location"] = profile.location
    ? { ...profile.location, assumed: false }
    : null;
  if (!location && restaurant) {
    const [city] = await q.select().from(cities).where(eq(cities.name, restaurant.city));
    if (city) location = { lat: city.lat, lng: city.lng, assumed: true };
  }
  return { profile, cart, restaurant, items, location };
}

export const cartRules = ({ profile, cart }: Pick<CartState, "profile" | "cart">): SafetyRules => ({
  diets: [...new Set([profile.diet, ...cart.dietLimits])],
  allergens: [...new Set([...profile.allergens, ...cart.avoidAllergens])],
});

const budgetOf = ({ profile, cart }: CartState) => cart.budgetLimitPaise ?? profile.budgetPaise;

export const cartTotal = (state: CartState) =>
  state.items.reduce((sum, i) => sum + i.dish.pricePaise * i.quantity, 0);

export function cartProblems(state: CartState) {
  const rules = cartRules(state);
  return state.items
    .map((i) => ({ dish_id: i.dish.id, name: i.dish.name, reasons: checkDish(rules, i.dish) }))
    .filter((i) => i.reasons.length > 0);
}

/** Reasons an order needs a second yes. */
export function secondCheckReasons(state: CartState) {
  const total = cartTotal(state);
  const budget = budgetOf(state);
  const reasons: string[] = [];
  if (total > HIGH_VALUE_PAISE) {
    reasons.push(`The total ${formatInr(total)} is above ${formatInr(HIGH_VALUE_PAISE)}.`);
  }
  if (budget !== null && total > budget) {
    reasons.push(`The total ${formatInr(total)} is over the budget of ${formatInr(budget)}.`);
  }
  return reasons;
}

/** Hash of everything the user was shown. Any difference later means it must be shown again. */
export function fingerprint({ profile, restaurant, items, location }: CartState) {
  const shown = {
    restaurant: restaurant?.id,
    address: profile.address,
    city: profile.city,
    location: location && [location.lat, location.lng],
    items: items.map((i) => [i.dish.id, i.quantity, i.dish.pricePaise]),
  };
  return createHash("sha256").update(JSON.stringify(shown)).digest("hex");
}

export function cartEta(state: CartState) {
  if (!state.restaurant || !state.location || state.items.length === 0) return null;
  return eta(
    state.items.map((i) => i.dish.prepMinutes),
    distanceKm(state.location, state.restaurant),
  );
}

export function cartView(state: CartState) {
  const { profile, cart, restaurant, items, location } = state;
  const warnings = secondCheckReasons(state).map((r) => `${r} Ordering will need a second yes.`);
  if (restaurant && items.length > 0) {
    if (!restaurant.isOpen) warnings.push(`${restaurant.name} is closed and cannot take orders.`);
    if (profile.city && restaurant.city !== profile.city) {
      warnings.push(`${restaurant.name} is in ${restaurant.city}, not in ${profile.city}.`);
    }
    if (location?.assumed) {
      warnings.push(`Delivery time assumes an address in central ${restaurant.city}.`);
    }
  }
  const budget = budgetOf(state);
  return {
    restaurant:
      restaurant && items.length > 0 ? { id: restaurant.id, name: restaurant.name } : null,
    items: items.map(({ dish, quantity }) => ({
      dish_id: dish.id,
      name: dish.name,
      quantity,
      unit_price_inr: toInr(dish.pricePaise),
      line_total_inr: toInr(dish.pricePaise * quantity),
      veg_type: dish.vegType,
      spice_level: dish.spiceLevel,
      allergens: dish.allergens,
    })),
    total_inr: toInr(cartTotal(state)),
    eta: cartEta(state),
    limits: {
      diets: [...cartRules({ profile, cart }).diets],
      avoid_allergens: [...cartRules({ profile, cart }).allergens],
      budget_inr: budget === null ? null : toInr(budget),
    },
    blocked_items: cartProblems(state),
    warnings,
  };
}
export type CartView = ReturnType<typeof cartView>;

export async function viewCart(q: Queryable, userId: string) {
  return cartView(await loadCart(q, userId));
}

export type CartChange = {
  dish_id: string;
  quantity?: number;
  mode?: "add" | "set";
  replaces_dish_id?: string;
  start_new_cart?: boolean;
  avoid_allergens?: string[];
  diet?: Diet;
  max_total?: number;
};

const PRIORITY: BlockReason["code"][] = [
  "ALLERGEN_MATCH",
  "ALLERGEN_UNKNOWN",
  "DIET_CONFLICT",
  "DIET_UNKNOWN",
];

export function blockedError(name: string, reasons: readonly BlockReason[]) {
  const code = PRIORITY.find((p) => reasons.some((r) => r.code === p)) ?? "DIET_UNKNOWN";
  return new CoreError(
    code,
    `${name} cannot be ordered. ${reasons.map((r) => r.detail).join(" ")}`,
    "Offer a different dish. This limit cannot be lifted here; the user can edit their profile on the Twiggy website.",
    { reasons },
  );
}

/** Saves limits from the conversation. Diet and allergies only ever get stricter. */
async function saveLimits(tx: Transaction, state: CartState, change: CartChange) {
  const { cart } = state;
  const avoidAllergens = [
    ...new Set([...cart.avoidAllergens, ...normalizeAllergens(change.avoid_allergens ?? [])]),
  ];
  const dietLimits = [...new Set([...cart.dietLimits, ...(change.diet ? [change.diet] : [])])];
  const budgetLimitPaise =
    change.max_total === undefined ? cart.budgetLimitPaise : toPaise(change.max_total);
  await tx
    .update(carts)
    .set({ avoidAllergens, dietLimits, budgetLimitPaise })
    .where(eq(carts.id, cart.id));
  Object.assign(cart, { avoidAllergens, dietLimits, budgetLimitPaise });
}

async function applyChange(tx: Transaction, state: CartState, change: CartChange) {
  const { cart } = state;
  const [row] = await tx
    .select({ dish: dishes, restaurant: restaurants })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(dishes.id, change.dish_id));
  if (!row) {
    throw new CoreError(
      "DISH_NOT_FOUND",
      `There is no dish ${change.dish_id}.`,
      "Use search_restaurants or get_menu to get a valid dish_id.",
    );
  }
  const { dish, restaurant } = row;
  const inCart = (id: string) => state.items.find((i) => i.dish.id === id);
  const missing = (id: string) =>
    new CoreError(
      "ITEM_NOT_IN_CART",
      `Dish ${id} is not in the cart.`,
      "Use view_cart to see what is in the cart.",
    );
  const removeItem = (id: string) =>
    tx.delete(cartItems).where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, id)));

  const replaced = change.replaces_dish_id ? inCart(change.replaces_dish_id) : undefined;
  if (change.replaces_dish_id && !replaced) throw missing(change.replaces_dish_id);
  const quantity = change.quantity ?? replaced?.quantity ?? 1;

  if (quantity === 0) {
    if (change.mode !== "set" || change.replaces_dish_id) {
      throw new CoreError(
        "INVALID_QUANTITY",
        "A quantity of 0 only works with mode set, to remove a dish.",
        "Send mode set with quantity 0 to remove the dish.",
      );
    }
    if (!inCart(dish.id)) throw missing(dish.id);
    await removeItem(dish.id);
    return;
  }

  if (!restaurant.isOpen) {
    throw new CoreError(
      "RESTAURANT_CLOSED",
      `${restaurant.name} is closed and cannot take orders.`,
      "Offer a dish from an open restaurant.",
    );
  }
  const reasons = checkDish(cartRules(state), dish);
  if (reasons.length > 0) throw blockedError(dish.name, reasons);

  const staying = change.start_new_cart
    ? []
    : state.items.filter((i) => i.dish.id !== change.replaces_dish_id);
  if (staying.length > 0 && cart.restaurantId !== restaurant.id) {
    throw new CoreError(
      "CART_HAS_OTHER_RESTAURANT",
      `The cart already has dishes from ${state.restaurant?.name}. One order can use one restaurant.`,
      "Ask the user. If they want to switch, call add_to_cart again with start_new_cart true.",
    );
  }

  const already = staying.find((i) => i.dish.id === dish.id)?.quantity ?? 0;
  const next = change.mode === "set" ? quantity : already + quantity;
  if (next > MAX_QUANTITY) {
    throw new CoreError(
      "QUANTITY_LIMIT",
      `One order can hold at most ${MAX_QUANTITY} of a dish.`,
      `Ask the user for ${MAX_QUANTITY} or fewer.`,
    );
  }
  if (change.start_new_cart) await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
  else if (replaced) await removeItem(replaced.dish.id);
  await tx
    .insert(cartItems)
    .values({ cartId: cart.id, dishId: dish.id, quantity: next })
    .onConflictDoUpdate({ target: [cartItems.cartId, cartItems.dishId], set: { quantity: next } });
  await tx.update(carts).set({ restaurantId: restaurant.id }).where(eq(carts.id, cart.id));
}

export async function changeCart(db: Database, userId: string, change: CartChange) {
  const outcome = await db.transaction(async (tx) => {
    const state = await loadCart(tx, userId, true);
    await saveLimits(tx, state, change);
    try {
      await applyChange(tx, state, change);
    } catch (error) {
      // Refusals happen before any item is written, so committing here keeps only the new limits.
      if (error instanceof CoreError) return error;
      throw error;
    }
    await tx
      .update(carts)
      .set({ version: sql`${carts.version} + 1`, updatedAt: new Date() })
      .where(eq(carts.id, state.cart.id));
    return cartView(await loadCart(tx, userId));
  });
  if (outcome instanceof CoreError) throw outcome;
  return outcome;
}
