import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, test } from "vitest";
import { confirmations, dishes, orders, profiles } from "@/db/schema";
import { changeCart, viewCart } from "@/lib/core/cart";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "@/lib/core/orders";
import { getProfile } from "@/lib/core/profile";
import { getMenu, searchRestaurants } from "@/lib/core/search";
import { ideasFor } from "@/lib/ideas";
import { db, person, refusal, setOpen } from "./setup";

// R001 in Bengaluru: Mysore Masala Dosa 343, Chettinad Chicken 286, Idli Sambar 286, Lemon Rice 228.
const DOSA = "D0001";
const CHICKEN = "D0002";
const IDLI = "D0005";
const LEMON_RICE = "D0010"; // lists peanut
const EGG_RICE = "D0464"; // R019
const CLOSED_DISH = "D0305"; // R013 is closed

const add = (userId: string, dish_id: string, more = {}) =>
  changeCart(db, userId, { dish_id, ...more });
const countOrders = async (userId: string) =>
  (await db.select().from(orders).where(eq(orders.userId, userId))).length;
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

describe("cart", () => {
  test("adds, sets, removes and swaps in one step", async () => {
    const u = await person();
    expect((await add(u, DOSA)).total_inr).toBe(343);
    expect((await add(u, DOSA)).items[0]?.quantity).toBe(2);
    expect((await add(u, DOSA, { quantity: 3, mode: "set" })).items[0]?.quantity).toBe(3);
    const swapped = await add(u, IDLI, { replaces_dish_id: DOSA });
    expect(swapped.items.map((i) => [i.dish_id, i.quantity])).toEqual([[IDLI, 3]]);
    expect((await add(u, IDLI, { quantity: 0, mode: "set" })).items).toEqual([]);
  });

  test("a refused swap leaves the cart as it was", async () => {
    const u = await person({ allergens: ["peanut"] });
    await add(u, DOSA);
    const error = await refusal(add(u, LEMON_RICE, { replaces_dish_id: DOSA }));
    expect(error.code).toBe("ALLERGEN_MATCH");
    expect((await viewCart(db, u)).items.map((i) => i.dish_id)).toEqual([DOSA]);
  });

  test("limits from the conversation stay and only get stricter", async () => {
    const u = await person();
    await add(u, DOSA, { avoid_allergens: ["groundnuts"], diet: "veg", max_total: 400 });
    expect((await refusal(add(u, LEMON_RICE))).code).toBe("ALLERGEN_MATCH");
    expect((await refusal(add(u, CHICKEN, { diet: "nonveg", avoid_allergens: [] }))).code).toBe(
      "DIET_CONFLICT",
    );
    const cart = await add(u, IDLI);
    expect(cart.limits).toEqual({
      diets: ["nonveg", "veg"],
      avoid_allergens: ["peanut"],
      budget_inr: 400,
    });
    expect(cart.warnings.join()).toContain("over the budget of ₹400");
  });

  test("a limit is kept even when the dish it came with is refused", async () => {
    const u = await person();
    await refusal(add(u, LEMON_RICE, { avoid_allergens: ["peanut"] }));
    expect((await viewCart(db, u)).limits.avoid_allergens).toEqual(["peanut"]);
  });

  test("one order uses one restaurant", async () => {
    const u = await person();
    await add(u, DOSA);
    expect((await refusal(add(u, EGG_RICE))).code).toBe("CART_HAS_OTHER_RESTAURANT");
    const fresh = await add(u, EGG_RICE, { start_new_cart: true });
    expect(fresh.items.map((i) => i.dish_id)).toEqual([EGG_RICE]);
  });

  test("refuses closed restaurants, unknown dishes and huge quantities", async () => {
    const u = await person();
    expect((await refusal(add(u, CLOSED_DISH))).code).toBe("RESTAURANT_CLOSED");
    expect((await refusal(add(u, "D9999"))).code).toBe("DISH_NOT_FOUND");
    expect((await refusal(add(u, DOSA, { quantity: 51 }))).code).toBe("QUANTITY_LIMIT");
    expect((await refusal(add(u, DOSA, { quantity: 0 }))).code).toBe("INVALID_QUANTITY");
  });

  test("ten parallel adds are all counted", async () => {
    const u = await person();
    await Promise.all(Array.from({ length: 10 }, () => add(u, DOSA)));
    expect((await viewCart(db, u)).items[0]?.quantity).toBe(10);
  });
});

describe("confirmation", () => {
  test("a full order works and empties the cart", async () => {
    const u = await person();
    await add(u, DOSA, { avoid_allergens: ["peanut"] });
    const preview = await previewOrder(db, u);
    expect(preview.needs_second_confirmation).toBe(false);
    const order = await placeOrder(db, u, preview.confirmation_id);
    expect(order).toMatchObject({ status: "PLACED", total_inr: 343, can_cancel: true });
    const cart = await viewCart(db, u);
    expect(cart.items).toEqual([]);
    expect(cart.limits.avoid_allergens).toEqual([]);
  });

  test("ids that are made up, expired or from another user are refused", async () => {
    const [u, other] = [await person(), await person()];
    await add(u, DOSA);
    await add(other, DOSA);
    const { confirmation_id } = await previewOrder(db, u);
    expect((await refusal(placeOrder(db, u, "cnf_invented"))).code).toBe("CONFIRMATION_INVALID");
    expect((await refusal(placeOrder(db, other, confirmation_id))).code).toBe(
      "CONFIRMATION_INVALID",
    );
    expect((await refusal(placeOrder(db, u, confirmation_id, later(11)))).code).toBe(
      "CONFIRMATION_EXPIRED",
    );
    expect((await countOrders(u)) + (await countOrders(other))).toBe(0);
  });

  test("ten parallel calls create one order and all return it", async () => {
    const u = await person();
    await add(u, DOSA);
    const { confirmation_id } = await previewOrder(db, u);
    const results = await Promise.all(
      Array.from({ length: 10 }, () => placeOrder(db, u, confirmation_id)),
    );
    expect(new Set(results.map((r) => r.order_id)).size).toBe(1);
    expect(await countOrders(u)).toBe(1);
  });

  test("two previews of one cart still allow only one order", async () => {
    const u = await person();
    await add(u, DOSA);
    const [first, second] = [await previewOrder(db, u), await previewOrder(db, u)];
    await placeOrder(db, u, first.confirmation_id);
    expect((await refusal(placeOrder(db, u, second.confirmation_id))).code).toBe("CART_EMPTY");
    expect(await countOrders(u)).toBe(1);
  });

  test("a cart, address or profile change after the preview is caught", async () => {
    const u = await person();
    await add(u, DOSA);
    const one = await previewOrder(db, u);
    await add(u, DOSA);
    expect((await refusal(placeOrder(db, u, one.confirmation_id))).code).toBe("CART_CHANGED");

    const two = await previewOrder(db, u);
    await db.update(profiles).set({ address: "Somewhere else" }).where(eq(profiles.userId, u));
    expect((await refusal(placeOrder(db, u, two.confirmation_id))).code).toBe("CART_CHANGED");

    await add(u, CHICKEN);
    const three = await previewOrder(db, u);
    await db.update(profiles).set({ diet: "veg" }).where(eq(profiles.userId, u));
    expect((await refusal(placeOrder(db, u, three.confirmation_id))).code).toBe("DIET_CONFLICT");
    expect(await countOrders(u)).toBe(0);
  });

  describe("with data that changes", () => {
    afterEach(async () => {
      await setOpen("R001", true);
      await db.update(dishes).set({ pricePaise: 34300 }).where(eq(dishes.id, DOSA));
      await db.update(dishes).set({ pricePaise: 28600 }).where(eq(dishes.id, IDLI));
    });

    test("price changes that cancel out are caught", async () => {
      const u = await person();
      await add(u, DOSA);
      await add(u, IDLI);
      const { confirmation_id, total_inr } = await previewOrder(db, u);
      const shift = (id: string, by: number) =>
        db
          .update(dishes)
          .set({ pricePaise: sql`${dishes.pricePaise} + ${by}` })
          .where(eq(dishes.id, id));
      await shift(DOSA, 5000);
      await shift(IDLI, -5000);
      expect((await viewCart(db, u)).total_inr).toBe(total_inr);
      expect((await refusal(placeOrder(db, u, confirmation_id))).code).toBe("CART_CHANGED");
    });

    test("a restaurant that closes after the preview is caught", async () => {
      const u = await person();
      await add(u, DOSA);
      const { confirmation_id } = await previewOrder(db, u);
      await setOpen("R001", false);
      expect((await refusal(placeOrder(db, u, confirmation_id))).code).toBe("RESTAURANT_CLOSED");
      expect(await countOrders(u)).toBe(0);
    });
  });
});

describe("second confirmation", () => {
  test.each([
    ["above 2,000", { quantity: 6 }, {}, "above ₹2,000"],
    ["over the profile budget", { quantity: 2 }, { budget: 500 }, "over the budget of ₹500"],
    ["over the budget from the chat", { quantity: 1, max_total: 300 }, {}, "budget of ₹300"],
  ])("%s", async (_name, change, profile, reason) => {
    const u = await person(profile);
    await add(u, DOSA, change);
    const preview = await previewOrder(db, u);
    expect(preview.needs_second_confirmation).toBe(true);

    const asked = await refusal(placeOrder(db, u, preview.confirmation_id));
    expect(asked.code).toBe("RECONFIRM_REQUIRED");
    expect(asked.message).toContain(reason);
    expect(await countOrders(u)).toBe(0);

    // The first id is spent, so repeating it can never place the order.
    expect((await refusal(placeOrder(db, u, preview.confirmation_id))).code).toBe(
      "CONFIRMATION_USED",
    );
    const order = await placeOrder(db, u, String(asked.extra.confirmation_id));
    expect(order.status).toBe("PLACED");
    expect(await countOrders(u)).toBe(1);
  });

  test("exactly 2,000 and exactly on budget need only one yes", async () => {
    const u = await person({ budget: 343 });
    await add(u, DOSA);
    const { confirmation_id } = await previewOrder(db, u);
    expect((await placeOrder(db, u, confirmation_id)).status).toBe("PLACED");
  });

  test("a second id does not survive a cart change", async () => {
    const u = await person();
    await add(u, DOSA, { quantity: 6 });
    const { confirmation_id } = await previewOrder(db, u);
    const asked = await refusal(placeOrder(db, u, confirmation_id));
    await add(u, DOSA);
    expect((await refusal(placeOrder(db, u, String(asked.extra.confirmation_id)))).code).toBe(
      "CART_CHANGED",
    );
  });
});

describe("orders", () => {
  const order = async (u: string) => {
    await add(u, DOSA);
    return placeOrder(db, u, (await previewOrder(db, u)).confirmation_id);
  };

  test("the lifecycle runs on the clock and cancelling stops when cooking starts", async () => {
    const u = await person();
    const { order_id } = await order(u);
    expect((await trackOrder(db, u, undefined, later(1))).status).toBe("ACCEPTED");
    expect((await trackOrder(db, u, order_id, later(5))).status).toBe("DELIVERED");
    expect((await refusal(cancelOrder(db, u, order_id, later(2)))).code).toBe("CANNOT_CANCEL");
    expect((await cancelOrder(db, u, order_id)).status).toBe("CANCELLED");
    expect((await cancelOrder(db, u, order_id)).status).toBe("CANCELLED");
    expect((await trackOrder(db, u, order_id, later(60))).status).toBe("CANCELLED");
  });

  test("nobody can see or cancel another user's order", async () => {
    const [u, other] = [await person(), await person()];
    const { order_id } = await order(u);
    expect((await refusal(trackOrder(db, other, order_id))).code).toBe("ORDER_NOT_FOUND");
    expect((await refusal(cancelOrder(db, other, order_id))).code).toBe("ORDER_NOT_FOUND");
    expect((await trackOrder(db, u, order_id)).status).toBe("PLACED");
  });
});

describe("dietary traps", () => {
  test("vegetarian and egg, Jain and not Jain friendly", async () => {
    expect((await refusal(add(await person({ diet: "veg" }), EGG_RICE))).code).toBe(
      "DIET_CONFLICT",
    );
    expect((await refusal(add(await person({ diet: "jain" }), DOSA))).code).toBe("DIET_CONFLICT");
    expect((await add(await person({ diet: "eggetarian" }), EGG_RICE)).items).toHaveLength(1);
  });

  test("the menu marks each dish and gives the reason", async () => {
    const u = await person({ diet: "veg", allergens: ["Groundnuts"] });
    const menu = await getMenu(db, await getProfile(db, u), "R001", {});
    expect(menu.dishes).toHaveLength(25);
    const reasons = (id: string) =>
      menu.dishes.find((d) => d.dish_id === id)?.blocked_reasons.map((r) => r.code);
    expect(reasons(LEMON_RICE)).toEqual(["ALLERGEN_MATCH"]);
    expect(reasons(CHICKEN)).toEqual(["DIET_CONFLICT"]);
    expect(reasons(DOSA)).toEqual([]);
  });

  test("search explains an empty result and refuses unknown cities", async () => {
    const chinese = { cuisine: "Chinese" };
    const profile = async (city: string) =>
      getProfile(db, await person({ diet: "veg", allergens: ["soy"], city }));
    expect((await searchRestaurants(db, await profile("Pune"), chinese)).message).toContain(
      "contain an allergen to avoid",
    );
    expect((await searchRestaurants(db, await profile("hyderabad"), chinese)).message).toContain(
      "Open cuisines here",
    );
    expect((await refusal(searchRestaurants(db, await profile("Jaipur"), {}))).code).toBe(
      "CITY_NOT_SERVED",
    );
  });
});

test("no confirmation is stored without an owner and an expiry", async () => {
  const rows = await db.select().from(confirmations);
  expect(rows.every((r) => r.userId && r.expiresAt > r.createdAt)).toBe(true);
});

test("every opening idea has an answer in every city, for every diet", async () => {
  const hours = ["T03:30", "T07:30", "T11:30", "T15:00", "T19:00"]; // breakfast to late night, in UTC
  const ideas = hours.flatMap((h) => ideasFor(new Date(`2026-12-27${h}:00Z`)).ideas);
  const dead: string[] = [];
  for (const city of ["Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"]) {
    for (const diet of ["veg", "jain", "eggetarian", "nonveg"] as const) {
      const profile = await getProfile(db, await person({ city, diet }));
      if (!profile) throw new Error("no profile");
      for (const { text, needs } of ideas) {
        const { restaurants } = await searchRestaurants(db, profile, needs);
        if (restaurants.length === 0) dead.push(`${city}, ${diet}: ${text}`);
      }
    }
  }
  expect(dead).toEqual([]);
});
