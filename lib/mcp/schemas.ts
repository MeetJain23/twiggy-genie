import { z } from "zod";

const diet = z.enum(["veg", "jain", "eggetarian", "nonveg"]);
const id = (example: string) => z.string().trim().min(1).max(40).describe(`For example ${example}`);
const rupees = z.number().min(0).max(1_000_000);

const limits = {
  diet: diet
    .optional()
    .describe("A diet the user states in this conversation. It can only make the profile stricter"),
  avoid_allergens: z
    .array(z.string().max(60))
    .max(30)
    .optional()
    .describe(
      'Allergens the user mentions, for example ["peanut"]. The profile always applies too',
    ),
};

export const inputs = {
  search_restaurants: z.object({
    query: z.string().max(120).optional().describe('Dish or restaurant words, such as "dosa"'),
    cuisine: z
      .string()
      .max(40)
      .optional()
      .describe(
        "Biryani, Chinese, Desserts, Healthy, North Indian, Seafood, South Indian or Street Food",
      ),
    max_price: rupees.optional().describe("Highest price of one dish in rupees"),
    min_rating: z.number().min(0).max(5).optional().describe("Lowest restaurant rating"),
    max_eta_minutes: z.number().min(1).max(600).optional().describe("Latest delivery time"),
    min_spice: z.number().int().min(0).max(5).optional().describe("0 is mild, 3 or more is spicy"),
    max_spice: z.number().int().min(0).max(5).optional(),
    limit: z.number().int().min(1).max(20).optional().describe("Restaurants to return, 5 if empty"),
    ...limits,
  }),
  get_menu: z.object({
    restaurant_id: id("R001"),
    max_price: rupees.optional().describe("Highest price of one dish in rupees"),
    ...limits,
  }),
  add_to_cart: z.object({
    dish_id: id("D0001"),
    quantity: z
      .number()
      .int()
      .min(0)
      .max(1000)
      .optional()
      .describe("1 if empty, or the replaced dish's quantity in a swap"),
    mode: z
      .enum(["add", "set"])
      .optional()
      .describe("add (default) increases the quantity. set makes it exact, and set with 0 removes"),
    replaces_dish_id: id("D0002").optional().describe("Swap: the dish in the cart to take out"),
    start_new_cart: z
      .boolean()
      .optional()
      .describe("Empty the cart first. Use only after the user agrees to switch restaurants"),
    max_total: rupees.optional().describe("Budget for the whole order that the user states"),
    ...limits,
  }),
  view_cart: z.object({}),
  preview_order: z.object({}),
  place_order: z.object({
    confirmation_id: z.string().trim().min(1).max(80).describe("From preview_order"),
  }),
  track_order: z.object({
    order_id: id("ORD-ABC").optional().describe("The latest order if empty"),
  }),
  cancel_order: z.object({ order_id: id("ORD-ABC") }),
};

const eta = z.object({
  prep_time_minutes: z.number(),
  travel_time_minutes: z.number(),
  estimated_delivery_minutes: z.number(),
});
const dish = z.object({
  dish_id: z.string(),
  name: z.string(),
  price_inr: z.number(),
  veg_type: z.string().nullable(),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()).nullable(),
  rating: z.number(),
  prep_minutes: z.number(),
});
const reasons = z.array(z.object({ code: z.string(), detail: z.string() }));
const cart = z.object({
  restaurant: z.object({ id: z.string(), name: z.string() }).nullable(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      quantity: z.number(),
      unit_price_inr: z.number(),
      line_total_inr: z.number(),
      veg_type: z.string().nullable(),
      spice_level: z.number(),
      allergens: z.array(z.string()).nullable(),
    }),
  ),
  total_inr: z.number(),
  eta: eta.nullable(),
  limits: z.object({
    diets: z.array(z.string()),
    avoid_allergens: z.array(z.string()),
    budget_inr: z.number().nullable(),
  }),
  blocked_items: z.array(z.object({ dish_id: z.string(), name: z.string(), reasons })),
  warnings: z.array(z.string()),
});
const order = z.object({
  order_id: z.string(),
  status: z.string(),
  restaurant: z.string(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      quantity: z.number(),
      unit_price_inr: z.number(),
    }),
  ),
  total_inr: z.number(),
  estimated_delivery_minutes: z.number(),
  placed_at: z.string(),
  can_cancel: z.boolean(),
  timeline: z.array(z.object({ status: z.string(), at: z.string() })),
});

export const outputs = {
  search_restaurants: z.object({
    city: z.string(),
    total_restaurants: z.number(),
    total_dishes: z.number(),
    restaurants: z.array(
      z.object({
        restaurant_id: z.string(),
        name: z.string(),
        cuisine: z.string(),
        rating: z.number(),
        summary: z.string(),
        distance_km: z.number(),
        dishes: z.array(dish.extend(eta.shape)),
      }),
    ),
    hidden: z
      .object({
        closed: z.number(),
        diet: z.number(),
        allergens: z.number(),
        price_or_eta: z.number(),
      })
      .describe("How many matching dishes were left out, and why"),
    cuisines_open_here: z.array(z.string()),
    message: z.string(),
  }),
  get_menu: z.object({
    restaurant_id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    rating: z.number(),
    summary: z.string(),
    is_open: z.boolean(),
    open_hours: z.string(),
    dishes: z.array(dish.extend({ allowed: z.boolean(), blocked_reasons: reasons })),
  }),
  add_to_cart: cart,
  view_cart: cart,
  preview_order: cart.extend({
    confirmation_id: z.string(),
    expires_at: z.string(),
    delivery_address: z.string().nullable(),
    needs_second_confirmation: z.boolean(),
    next_action: z.string(),
  }),
  place_order: order,
  track_order: order,
  cancel_order: order,
};
