import { randomBytes, randomInt } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Database, Queryable, Transaction } from "@/db/client";
import {
  cartItems,
  carts,
  confirmations,
  orderEvents,
  orderItems,
  orders,
  restaurants,
} from "@/db/schema";
import {
  blockedError,
  type CartState,
  cartEta,
  cartProblems,
  cartTotal,
  cartView,
  fingerprint,
  loadCart,
  secondCheckReasons,
} from "./cart";
import { CoreError, toInr } from "./result";
import { canCancel, scheduleEvents, statusAt } from "./status";

export const CONFIRMATION_MINUTES = 10;

/** No 0, 1, I or O, so an id can be read aloud. */
const ID_LETTERS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const newOrderId = () =>
  `ORD-${Array.from({ length: 10 }, () => ID_LETTERS[randomInt(ID_LETTERS.length)]).join("")}`;

/** Throws when the cart may not be ordered as it stands now. */
function assertOrderable(state: CartState) {
  const { restaurant, items } = state;
  if (items.length === 0 || !restaurant) {
    throw new CoreError("CART_EMPTY", "The cart is empty.", "Add a dish with add_to_cart first.");
  }
  if (!restaurant.isOpen) {
    throw new CoreError(
      "RESTAURANT_CLOSED",
      `${restaurant.name} is closed and cannot take orders.`,
      "Offer a dish from an open restaurant.",
    );
  }
  const [problem] = cartProblems(state);
  if (problem) throw blockedError(problem.name, problem.reasons);
  return restaurant;
}

async function createConfirmation(
  tx: Transaction,
  state: CartState,
  stage: "first" | "second",
  now: Date,
) {
  const id = `cnf_${randomBytes(18).toString("base64url")}`;
  const expiresAt = new Date(now.getTime() + CONFIRMATION_MINUTES * 60_000);
  await tx.insert(confirmations).values({
    id,
    userId: state.profile.userId,
    fingerprint: fingerprint(state),
    totalPaise: cartTotal(state),
    stage,
    createdAt: now,
    expiresAt,
  });
  return { confirmation_id: id, expires_at: expiresAt.toISOString() };
}

export async function previewOrder(db: Database, userId: string, now = new Date()) {
  return db.transaction(async (tx) => {
    const state = await loadCart(tx, userId, true);
    assertOrderable(state);
    const reasons = secondCheckReasons(state);
    return {
      ...(await createConfirmation(tx, state, "first", now)),
      ...cartView(state),
      delivery_address: state.profile.address,
      needs_second_confirmation: reasons.length > 0,
      next_action:
        "Show this summary to the user and wait for a clear yes. Only then call place_order.",
    };
  });
}

export async function placeOrder(
  db: Database,
  userId: string,
  confirmationId: string,
  now = new Date(),
) {
  const outcome = await db.transaction(async (tx) => {
    // Locking the cart first makes parallel calls for one user run one after another.
    const state = await loadCart(tx, userId, true);
    const [confirmation] = await tx
      .select()
      .from(confirmations)
      .where(and(eq(confirmations.id, confirmationId), eq(confirmations.userId, userId)))
      .for("update");

    if (!confirmation) {
      throw new CoreError(
        "CONFIRMATION_INVALID",
        "This confirmation id is not valid for this user.",
        "Call preview_order, show the summary and wait for a yes.",
      );
    }
    if (confirmation.usedAt) {
      const [existing] = await tx
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.confirmationId, confirmation.id));
      // A retry after a timeout gets the same order back instead of a second one.
      if (existing) return trackOrder(tx, userId, existing.id, now);
      throw new CoreError(
        "CONFIRMATION_USED",
        "This confirmation id has already been used.",
        "Call preview_order again and show the new summary.",
      );
    }
    if (confirmation.expiresAt <= now) {
      throw new CoreError(
        "CONFIRMATION_EXPIRED",
        `Confirmations last ${CONFIRMATION_MINUTES} minutes and this one has expired.`,
        "Call preview_order again and show the new summary.",
      );
    }
    const restaurant = assertOrderable(state);
    if (
      confirmation.fingerprint !== fingerprint(state) ||
      confirmation.totalPaise !== cartTotal(state)
    ) {
      throw new CoreError(
        "CART_CHANGED",
        "The cart, a price or the address changed after the preview.",
        "Call preview_order again and show the new summary.",
      );
    }

    await tx
      .update(confirmations)
      .set({ usedAt: now })
      .where(eq(confirmations.id, confirmation.id));

    const reasons = secondCheckReasons(state);
    if (reasons.length > 0 && confirmation.stage === "first") {
      const second = await createConfirmation(tx, state, "second", now);
      // Returned, not thrown, so that the first id stays used and the second one is saved.
      return new CoreError(
        "RECONFIRM_REQUIRED",
        `Nothing was ordered yet. ${reasons.join(" ")}`,
        "Tell the user this reason and the total, and ask again. After a second clear yes, call place_order with the new confirmation_id.",
        { ...second, total_inr: toInr(confirmation.totalPaise) },
      );
    }

    const id = newOrderId();
    await tx.insert(orders).values({
      id,
      userId,
      restaurantId: restaurant.id,
      confirmationId: confirmation.id,
      totalPaise: confirmation.totalPaise,
      etaMinutes: cartEta(state)?.estimated_delivery_minutes ?? 0,
      address: state.profile.address,
      placedAt: now,
    });
    await tx.insert(orderItems).values(
      state.items.map((i) => ({
        orderId: id,
        dishId: i.dish.id,
        name: i.dish.name,
        pricePaise: i.dish.pricePaise,
        quantity: i.quantity,
      })),
    );
    await tx.insert(orderEvents).values(scheduleEvents(now).map((e) => ({ ...e, orderId: id })));
    await emptyCart(tx, state.cart.id);
    return trackOrder(tx, userId, id, now);
  });
  if (outcome instanceof CoreError) throw outcome;
  return outcome;
}

/** Also clears the limits from the conversation. The profile's own limits always stay. */
async function emptyCart(tx: Transaction, cartId: string) {
  await tx.delete(cartItems).where(eq(cartItems.cartId, cartId));
  await tx
    .update(carts)
    .set({
      restaurantId: null,
      avoidAllergens: [],
      dietLimits: [],
      budgetLimitPaise: null,
      version: sql`${carts.version} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(carts.id, cartId));
}

/** Empties the cart at the user's own request, from the website only. */
export async function clearCart(db: Database, userId: string) {
  return db.transaction(async (tx) => {
    const state = await loadCart(tx, userId, true);
    await emptyCart(tx, state.cart.id);
    return cartView(await loadCart(tx, userId));
  });
}

export async function trackOrder(q: Queryable, userId: string, orderId?: string, now = new Date()) {
  const [row] = await q
    .select({ order: orders, restaurant: restaurants.name })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(
      orderId ? and(eq(orders.id, orderId), eq(orders.userId, userId)) : eq(orders.userId, userId),
    )
    .orderBy(desc(orders.placedAt))
    .limit(1);
  if (!row) {
    // The same answer for a missing order and for someone else's, so nothing leaks.
    throw new CoreError(
      "ORDER_NOT_FOUND",
      orderId ? `You have no order ${orderId}.` : "You have no orders yet.",
      "Check the order id, or leave it out to get the latest order.",
    );
  }
  const { order } = row;
  const events = await q.select().from(orderEvents).where(eq(orderEvents.orderId, order.id));
  const items = await q.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  const status = statusAt(events, order.cancelledAt, now);
  return {
    order_id: order.id,
    status,
    restaurant: row.restaurant,
    items: items.map((i) => ({
      dish_id: i.dishId,
      name: i.name,
      quantity: i.quantity,
      unit_price_inr: toInr(i.pricePaise),
    })),
    total_inr: toInr(order.totalPaise),
    estimated_delivery_minutes: order.etaMinutes,
    placed_at: order.placedAt.toISOString(),
    can_cancel: canCancel(status),
    timeline: events
      .filter((e) => e.dueAt <= (order.cancelledAt ?? now))
      .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
      .map((e) => ({ status: e.status as string, at: e.dueAt.toISOString() }))
      .concat(
        order.cancelledAt ? [{ status: "CANCELLED", at: order.cancelledAt.toISOString() }] : [],
      ),
  };
}
export type OrderView = Awaited<ReturnType<typeof trackOrder>>;

export async function cancelOrder(db: Database, userId: string, orderId: string, now = new Date()) {
  return db.transaction(async (tx) => {
    await tx
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
      .for("update");
    const order = await trackOrder(tx, userId, orderId, now);
    if (order.status === "CANCELLED") return order;
    if (!order.can_cancel) {
      throw new CoreError(
        "CANNOT_CANCEL",
        `This order is already ${order.status} and can no longer be cancelled.`,
        "Tell the user the current status.",
      );
    }
    await tx.update(orders).set({ cancelledAt: now }).where(eq(orders.id, orderId));
    return trackOrder(tx, userId, orderId, now);
  });
}

export async function recentOrders(q: Queryable, userId: string, limit = 10, now = new Date()) {
  const rows = await q
    .select({ id: orders.id })
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt))
    .limit(limit);
  return Promise.all(rows.map((row) => trackOrder(q, userId, row.id, now)));
}
