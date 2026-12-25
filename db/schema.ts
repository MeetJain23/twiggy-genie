import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const dietEnum = pgEnum("diet", ["veg", "jain", "eggetarian", "nonveg"]);
export const vegTypeEnum = pgEnum("veg_type", ["veg", "egg", "nonveg"]);
export const orderStatusEnum = pgEnum("order_status", [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
]);
export const confirmationStageEnum = pgEnum("confirmation_stage", ["first", "second"]);

const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at("created_at").notNull().defaultNow();
const updatedAt = () => at("updated_at").notNull().defaultNow();

/** Column names follow Better Auth, which manages sign up and login. */
export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

const userId = () =>
  text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });

export const profiles = pgTable("profiles", {
  userId: userId().primaryKey(),
  diet: dietEnum("diet").notNull(),
  allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
  budgetPaise: integer("budget_paise"),
  address: text("address"),
  city: text("city"),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  updatedAt: updatedAt(),
});

/** Only the SHA-256 hash is stored. The token itself is shown once. */
export const mcpTokens = pgTable(
  "mcp_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: userId(),
    label: text("label").notNull(),
    createdAt: createdAt(),
    expiresAt: at("expires_at").notNull(),
    revokedAt: at("revoked_at"),
  },
  (t) => [index("mcp_tokens_user_idx").on(t.userId)],
);

/** One fixed reference point per city, used for eval users without an address. */
export const cities = pgTable("cities", {
  name: text("name").primaryKey(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
});

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city")
      .notNull()
      .references(() => cities.name),
    cuisine: text("cuisine").notNull(),
    /** Untrusted text from the dataset. Never return this from an API or MCP tool. */
    descriptionRaw: text("description_raw").notNull(),
    descriptionFlagged: boolean("description_flagged").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: doublePrecision("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: smallint("price_band").notNull(),
  },
  (t) => [index("restaurants_city_open_idx").on(t.city, t.isOpen)],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    name: text("name").notNull(),
    /** Null means unknown, which the guard treats as unsafe for restricted diets. */
    vegType: vegTypeEnum("veg_type"),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: smallint("spice_level").notNull(),
    /** Null means unknown. An empty array means none are listed. */
    allergens: text("allergens").array(),
    pricePaise: integer("price_paise").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: doublePrecision("rating").notNull(),
  },
  (t) => [
    index("dishes_restaurant_idx").on(t.restaurantId),
    check("dishes_price_positive", sql`${t.pricePaise} > 0`),
  ],
);

export const carts = pgTable("carts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: userId().unique(),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  version: integer("version").notNull().default(0),
  /** Limits the user gave in conversation, on top of the profile. */
  avoidAllergens: text("avoid_allergens").array().notNull().default(sql`'{}'::text[]`),
  dietLimits: dietEnum("diet_limits").array().notNull().default(sql`'{}'::diet[]`),
  budgetLimitPaise: integer("budget_limit_paise"),
  updatedAt: updatedAt(),
});

export const cartItems = pgTable(
  "cart_items",
  {
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    quantity: integer("quantity").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.cartId, t.dishId] }),
    check("cart_items_quantity_range", sql`${t.quantity} between 1 and 50`),
  ],
);

export const confirmations = pgTable(
  "confirmations",
  {
    id: text("id").primaryKey(),
    userId: userId(),
    /** Hash of the exact dishes, quantities, prices, restaurant and address shown. */
    fingerprint: text("fingerprint").notNull(),
    totalPaise: integer("total_paise").notNull(),
    stage: confirmationStageEnum("stage").notNull(),
    createdAt: createdAt(),
    expiresAt: at("expires_at").notNull(),
    usedAt: at("used_at"),
  },
  (t) => [index("confirmations_user_idx").on(t.userId)],
);

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(),
    userId: userId(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    /** Unique, so one confirmation can create at most one order. */
    confirmationId: text("confirmation_id")
      .notNull()
      .unique()
      .references(() => confirmations.id),
    totalPaise: integer("total_paise").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    address: text("address"),
    placedAt: at("placed_at").notNull(),
    cancelledAt: at("cancelled_at"),
  },
  (t) => [index("orders_user_placed_idx").on(t.userId, t.placedAt)],
);

/** Names and prices are copied, so later menu changes cannot alter an old order. */
export const orderItems = pgTable(
  "order_items",
  {
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    name: text("name").notNull(),
    pricePaise: integer("price_paise").notNull(),
    quantity: integer("quantity").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.dishId] })],
);

/** Written when an order is placed. The current status is the latest event already due. */
export const orderEvents = pgTable(
  "order_events",
  {
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    status: orderStatusEnum("status").notNull(),
    dueAt: at("due_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.status] })],
);

/** One row per MCP call. Holds no tokens, arguments or personal details. */
export const toolCalls = pgTable(
  "tool_calls",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    tool: text("tool").notNull(),
    outcome: text("outcome").notNull(),
    durationMs: integer("duration_ms").notNull(),
    requestId: text("request_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("tool_calls_created_idx").on(t.createdAt)],
);

export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").notNull(),
    windowStart: at("window_start").notNull(),
    count: integer("count").notNull(),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);
