import { db } from "@/db";
import { placeOrder, recentOrders } from "@/lib/core/orders";
import { readBody, route } from "@/lib/http";
import { inputs } from "@/lib/mcp/schemas";

export const GET = route((_request, { userId }) => recentOrders(db(), userId));

export const POST = route(async (request, { userId }) => {
  const { confirmation_id } = await readBody(request, inputs.place_order);
  return placeOrder(db(), userId, confirmation_id);
});
