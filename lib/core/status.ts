export const LIFECYCLE = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;
export type LifecycleStatus = (typeof LIFECYCLE)[number];
export type OrderStatus = LifecycleStatus | "CANCELLED";
export type OrderEvent = { status: LifecycleStatus; dueAt: Date };

/** Demo clock: seconds after placing. A whole delivery takes four minutes. */
const DUE_AFTER_SECONDS: Record<LifecycleStatus, number> = {
  PLACED: 0,
  ACCEPTED: 20,
  PREPARING: 90,
  OUT_FOR_DELIVERY: 150,
  DELIVERED: 240,
};

export const scheduleEvents = (placedAt: Date): OrderEvent[] =>
  LIFECYCLE.map((status) => ({
    status,
    dueAt: new Date(placedAt.getTime() + DUE_AFTER_SECONDS[status] * 1000),
  }));

/** The status is worked out from the clock on every read, so no background worker is needed. */
export function statusAt(
  events: readonly OrderEvent[],
  cancelledAt: Date | null,
  now: Date,
): OrderStatus {
  if (cancelledAt) return "CANCELLED";
  let current: LifecycleStatus = "PLACED";
  for (const status of LIFECYCLE) {
    const event = events.find((e) => e.status === status);
    if (event && event.dueAt <= now) current = status;
  }
  return current;
}

export const canCancel = (status: OrderStatus) => status === "PLACED" || status === "ACCEPTED";
