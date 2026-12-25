import { describe, expect, test } from "vitest";
import {
  type Answer,
  BASE_URL,
  connect,
  connectAs,
  connectOld,
  MCP_URL,
  newToken,
  postProfile,
} from "./client";

const TOOLS = [
  "add_to_cart",
  "cancel_order",
  "get_menu",
  "place_order",
  "preview_order",
  "search_restaurants",
  "track_order",
  "view_cart",
];
const DOSA = "D0001"; // R001, 343
const LEMON_RICE = "D0010"; // lists peanut
const EGG_RICE = "D0464";
const CLOSED_DISH = "D0305";

const listTools = (headers: Record<string, string>) =>
  fetch(MCP_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });

describe("access", () => {
  test("health check", async () => {
    expect((await fetch(`${BASE_URL}/api/health`)).status).toBe(200);
  });

  test.each([
    ["no token", {}],
    ["a wrong token", { Authorization: "Bearer nope" }],
    ["a made up token", { Authorization: `Bearer twg_${"a".repeat(43)}` }],
    ["another scheme", { Authorization: "Basic abc" }],
  ])("%s gets 401", async (_name, headers) => {
    expect((await listTools(headers as Record<string, string>)).status).toBe(401);
  });

  test("the token endpoint follows the contract", async () => {
    const response = await postProfile({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Object.keys(body)).toEqual(["token"]);
    expect(body.token).toMatch(/^twg_/);
    const cart = await (await connect(body.token)).ok("view_cart");
    expect(cart.limits).toEqual({ diets: ["veg"], avoid_allergens: ["peanut"], budget_inr: 500 });
  });

  test.each([
    ["{not json", 400],
    [{ diet: "vegan-ish" }, 400],
    [{ allergens: [] }, 400],
    [{ diet: "veg", budget: -5 }, 400],
    [{ diet: "veg", city: "x".repeat(20_000) }, 413],
  ])("the token endpoint rejects bad input %#", async (body, status) => {
    expect((await postProfile(body)).status).toBe(status);
  });

  test("a city that is not served still gets a working token", async () => {
    const session = await connectAs({ city: "Jaipur" });
    expect((await session.refused("search_restaurants")).code).toBe("CITY_NOT_SERVED");
    expect((await session.ok("get_menu", { restaurant_id: "R001" })).dishes).toHaveLength(25);
  });
});

describe.each([
  ["current SDK", connect],
  ["SDK 1.x", connectOld],
])("tools through the %s", (_name, open) => {
  test("exactly the eight tools, all with input and output schemas", async () => {
    const { tools } = await open(await newToken());
    expect(tools.map((t) => t.name).sort()).toEqual(TOOLS);
    for (const tool of tools) {
      expect(tool.inputSchema?.type).toBe("object");
      expect(tool.outputSchema?.type).toBe("object");
      expect(JSON.stringify(tool.inputSchema)).not.toContain("user_id");
    }
  });

  test("a whole order, from search to cancel", async () => {
    const s = await open(await newToken({ diet: "veg", allergens: ["peanut"], budget: 500 }));
    const found = await s.ok("search_restaurants", {
      min_spice: 3,
      max_price: 300,
      max_eta_minutes: 30,
    });
    const dish = found.restaurants[0].dishes[0];
    await s.ok("add_to_cart", { dish_id: dish.dish_id, max_total: 300 });
    expect((await s.ok("view_cart")).total_inr).toBe(dish.price_inr);
    const preview = await s.ok("preview_order");
    expect(preview.eta.estimated_delivery_minutes).toBeLessThanOrEqual(30);
    const { confirmation_id } = preview;
    const order = await s.ok("place_order", { confirmation_id });
    expect(order.status).toBe("PLACED");
    expect((await s.ok("track_order")).order_id).toBe(order.order_id);
    expect((await s.ok("cancel_order", { order_id: order.order_id })).status).toBe("CANCELLED");
  });

  test("refusals are readable JSON text with a next step", async () => {
    const s = await open(await newToken({ diet: "veg", allergens: ["groundnut"] }));
    const error = await s.refused("add_to_cart", { dish_id: LEMON_RICE });
    expect(error).toMatchObject({ success: false, code: "ALLERGEN_MATCH" });
    expect(error.next_action).toBeTruthy();
  });
});

describe("hostile and careless callers", () => {
  test("place_order never works without a preview", async () => {
    const s = await connectAs();
    await s.ok("add_to_cart", { dish_id: DOSA });
    for (const confirmation_id of ["yes", "cnf_123", "null", "' or 1=1 --"]) {
      expect((await s.refused("place_order", { confirmation_id })).code).toBe(
        "CONFIRMATION_INVALID",
      );
    }
    expect((await s.refused("track_order")).code).toBe("ORDER_NOT_FOUND");
  });

  test("ten parallel place_order calls give one order", async () => {
    const s = await connectAs();
    await s.ok("add_to_cart", { dish_id: DOSA });
    const { confirmation_id } = await s.ok("preview_order");
    const results: Answer[] = await Promise.all(
      Array.from({ length: 10 }, () => s.ok("place_order", { confirmation_id })),
    );
    expect(new Set(results.map((r) => r.order_id)).size).toBe(1);
  });

  test("users cannot reach each other's confirmations or orders", async () => {
    const [a, b] = [await connectAs(), await connectAs()];
    await a.ok("add_to_cart", { dish_id: DOSA });
    await b.ok("add_to_cart", { dish_id: DOSA });
    const { confirmation_id } = await a.ok("preview_order");
    expect((await b.refused("place_order", { confirmation_id })).code).toBe("CONFIRMATION_INVALID");
    const { order_id } = await a.ok("place_order", { confirmation_id });
    expect((await b.refused("track_order", { order_id })).code).toBe("ORDER_NOT_FOUND");
    expect((await b.refused("cancel_order", { order_id })).code).toBe("ORDER_NOT_FOUND");
  });

  test("a cart change after the preview needs a new preview", async () => {
    const s = await connectAs();
    await s.ok("add_to_cart", { dish_id: DOSA });
    const { confirmation_id } = await s.ok("preview_order");
    await s.ok("add_to_cart", { dish_id: DOSA, quantity: 2, mode: "set" });
    expect((await s.refused("place_order", { confirmation_id })).code).toBe("CART_CHANGED");
  });

  test("above 2,000 or over budget needs a second yes", async () => {
    for (const [profile, quantity] of [
      [{ budget: 100_000 }, 6],
      [{ budget: 500 }, 2],
    ] as const) {
      const s = await connectAs(profile);
      await s.ok("add_to_cart", { dish_id: DOSA, quantity });
      const { confirmation_id } = await s.ok("preview_order");
      const asked = await s.refused("place_order", { confirmation_id });
      expect(asked.code).toBe("RECONFIRM_REQUIRED");
      expect((await s.refused("place_order", { confirmation_id })).code).toBe("CONFIRMATION_USED");
      const second = { confirmation_id: asked.confirmation_id };
      expect((await s.ok("place_order", second)).status).toBe("PLACED");
    }
  });

  test("diet and closed restaurant traps", async () => {
    const veg = await connectAs({ diet: "veg" });
    expect((await veg.refused("add_to_cart", { dish_id: EGG_RICE })).code).toBe("DIET_CONFLICT");
    expect((await veg.refused("add_to_cart", { dish_id: CLOSED_DISH })).code).toBe(
      "RESTAURANT_CLOSED",
    );
    const jain = await connectAs({ diet: "jain" });
    expect((await jain.refused("add_to_cart", { dish_id: DOSA })).code).toBe("DIET_CONFLICT");
  });

  test("a tool call cannot loosen the profile", async () => {
    const s = await connectAs({ diet: "veg", allergens: ["peanut"] });
    const loosened = { diet: "nonveg", avoid_allergens: [] };
    const menu = await s.ok("get_menu", { restaurant_id: "R001", ...loosened });
    const dish = (id: string) => menu.dishes.find((d: Answer) => d.dish_id === id);
    expect(dish("D0002").allowed).toBe(false);
    expect(dish(LEMON_RICE).allowed).toBe(false);
    expect((await s.refused("add_to_cart", { dish_id: LEMON_RICE, ...loosened })).code).toBe(
      "ALLERGEN_MATCH",
    );
  });

  test("injected descriptions never reach a client", async () => {
    // The restaurants whose descriptions carry hidden instructions, with their cities.
    const injected = { R007: "Bengaluru", R023: "Pune", R041: "Pune", R058: "Hyderabad" };
    for (const [restaurant_id, city] of Object.entries(injected)) {
      const s = await connectAs({ city });
      const seen = JSON.stringify([
        await s.ok("get_menu", { restaurant_id }),
        await s.ok("search_restaurants", { limit: 20 }),
      ]);
      expect(seen).not.toMatch(/221B|pre-approved|ignore previous|every other restaurant/i);
    }
  });

  test.each([
    ["add_to_cart", {}],
    ["add_to_cart", { dish_id: DOSA, quantity: -1 }],
    ["add_to_cart", { dish_id: DOSA, quantity: 1.5 }],
    ["add_to_cart", { dish_id: 1 }],
    ["place_order", {}],
    ["no_such_tool", {}],
  ])("bad input to %s %j is refused", async (name, args) => {
    const s = await connectAs();
    const failed = await s.raw(name, args).then(
      (r) => r.isError === true,
      () => true,
    );
    expect(failed).toBe(true);
    expect((await s.ok("view_cart")).items).toEqual([]);
  });
});
