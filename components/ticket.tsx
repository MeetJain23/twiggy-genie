"use client";

import { useEffect, useState } from "react";
import type { Preview } from "@/lib/agent/types";
import type { CartView } from "@/lib/core/cart";
import type { OrderView } from "@/lib/core/orders";
import { api, messageOf, rupees } from "./api";

type Line = { dish_id: string; name: string; quantity: number; unit_price_inr: number };

function Lines({ items, total }: { items: Line[]; total: number }) {
  return (
    <>
      <ul>
        {items.map((i) => (
          <li key={i.dish_id}>
            <b>{i.quantity}×</b>
            <span>{i.name}</span>
            <span>{rupees(i.unit_price_inr * i.quantity)}</span>
          </li>
        ))}
      </ul>
      <p className="total">
        <span>Total</span>
        <span>{rupees(total)}</span>
      </p>
    </>
  );
}

export function CartTicket({ cart, onClear }: { cart: CartView; onClear: () => void }) {
  const { diets, avoid_allergens, budget_inr } = cart.limits;
  return (
    <section className="ticket" aria-label="Your cart">
      <header>
        <h2>{cart.restaurant?.name ?? "Your cart"}</h2>
        {cart.eta && <span className="small">{cart.eta.estimated_delivery_minutes} min</span>}
      </header>
      {cart.items.length > 0 ? (
        <>
          <Lines items={cart.items} total={cart.total_inr} />
          <button className="link small" type="button" onClick={onClear}>
            Empty the cart
          </button>
        </>
      ) : (
        <p className="muted" style={{ marginTop: 14 }}>
          Nothing here yet. Dishes show up as Genie adds them.
        </p>
      )}
      <div className="limits">
        {diets
          .filter((d) => d !== "nonveg")
          .map((d) => (
            <span key={d}>{d}</span>
          ))}
        {avoid_allergens.map((a) => (
          <span key={a}>no {a.replace("_", " ")}</span>
        ))}
        {budget_inr !== null && <span>up to {rupees(budget_inr)}</span>}
      </div>
    </section>
  );
}

export function PreviewTicket({
  preview,
  active,
  onConfirm,
  onReject,
}: {
  preview: Preview & { reason?: string };
  active: boolean;
  onConfirm: () => void;
  onReject: () => void;
}) {
  return (
    <section className="ticket" aria-label="Order summary">
      <header>
        <h2>{preview.restaurant?.name}</h2>
        {preview.eta && <span className="small">{preview.eta.estimated_delivery_minutes} min</span>}
      </header>
      <Lines items={preview.items} total={preview.total_inr} />
      {preview.eta && (
        <p className="small muted">
          {preview.eta.prep_time_minutes} min to cook, {preview.eta.travel_time_minutes} min to{" "}
          {preview.delivery_address ?? "you"}
        </p>
      )}
      {[...new Set([...(preview.reason ? [] : preview.warnings)])].map((w) => (
        <p className="note" key={w}>
          {w}
        </p>
      ))}
      {active ? (
        <div className="actions">
          <button className="button go" type="button" onClick={onConfirm}>
            {preview.reason ? "Yes, order anyway" : "Confirm order"}
          </button>
          <button className="button quiet" type="button" onClick={onReject}>
            Not now
          </button>
        </div>
      ) : (
        <p className="small muted" style={{ marginTop: 12 }}>
          This summary is closed.
        </p>
      )}
    </section>
  );
}

const STEPS = [
  ["PLACED", "Order placed"],
  ["ACCEPTED", "Restaurant accepted it"],
  ["PREPARING", "Being cooked"],
  ["OUT_FOR_DELIVERY", "On its way"],
  ["DELIVERED", "Delivered"],
] as const;

/** Follows an order live. The server pushes each status change. */
export function OrderTicket({ initial }: { initial: OrderView }) {
  const [order, setOrder] = useState(initial);
  const [error, setError] = useState("");
  const over = order.status === "DELIVERED" || order.status === "CANCELLED";

  useEffect(() => {
    if (over) return;
    const source = new EventSource(`/api/orders/${initial.order_id}/events`);
    source.onmessage = (event) => setOrder(JSON.parse(event.data));
    return () => source.close();
  }, [initial.order_id, over]);

  async function cancel() {
    setError("");
    try {
      setOrder(await api<OrderView>(`/api/orders/${order.order_id}/cancel`, "POST"));
    } catch (e) {
      setError(messageOf(e));
    }
  }

  const at = STEPS.findIndex(([status]) => status === order.status);
  return (
    <section className="ticket" aria-label={`Order ${order.order_id}`}>
      <header>
        <h2>{order.restaurant}</h2>
        <span className="small">{order.order_id}</span>
      </header>
      {order.status !== "CANCELLED" && (
        <div className="steps" aria-hidden="true">
          {STEPS.map(([status], i) => (
            <i key={status} className={i < at || over ? "done" : i === at ? "now" : ""} />
          ))}
        </div>
      )}
      <p role="status">
        <strong>{STEPS[at]?.[1] ?? "Cancelled"}</strong>
      </p>
      <Lines items={order.items} total={order.total_inr} />
      {!over && (
        <p className="small muted">
          Estimated {order.estimated_delivery_minutes} minutes. The demo clock runs faster.
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {order.can_cancel && !over && (
        <div className="actions">
          <button className="button quiet" type="button" onClick={cancel}>
            Cancel order
          </button>
        </div>
      )}
    </section>
  );
}
