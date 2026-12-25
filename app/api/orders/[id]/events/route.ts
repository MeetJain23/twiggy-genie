import { setTimeout as sleep } from "node:timers/promises";
import { db } from "@/db";
import { trackOrder } from "@/lib/core/orders";
import { route } from "@/lib/http";

export const maxDuration = 300;

const CHECK_EVERY_MS = 3_000;
/** Ends before the hosting limit. The browser then reconnects by itself. */
const LIFETIME_MS = 280_000;

/** Pushes the order to the page each time its status changes. */
export const GET = route<{ id: string }>(async (request, { userId }, { id }) => {
  let order = await trackOrder(db(), userId, id);
  const encoder = new TextEncoder();
  const ends = Date.now() + LIFETIME_MS;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => controller.enqueue(encoder.encode(text));
      const finished = () => order.status === "DELIVERED" || order.status === "CANCELLED";
      try {
        send(`data: ${JSON.stringify(order)}\n\n`);
        while (!finished() && Date.now() < ends && !request.signal.aborted) {
          await sleep(CHECK_EVERY_MS, undefined, { signal: request.signal });
          const next = await trackOrder(db(), userId, id);
          if (next.status !== order.status) send(`data: ${JSON.stringify(next)}\n\n`);
          else send(": still here\n\n");
          order = next;
        }
        controller.close();
      } catch {
        // The visitor left. There is nobody to tell.
        try {
          controller.close();
        } catch {}
      }
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
});
