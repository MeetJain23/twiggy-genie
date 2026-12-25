import { db } from "@/db";
import { changeCart, viewCart } from "@/lib/core/cart";
import { clearCart } from "@/lib/core/orders";
import { readBody, route } from "@/lib/http";
import { inputs } from "@/lib/mcp/schemas";

export const GET = route((_request, { userId }) => viewCart(db(), userId));

export const POST = route(async (request, { userId }) =>
  changeCart(db(), userId, await readBody(request, inputs.add_to_cart)),
);

export const DELETE = route((_request, { userId }) => clearCart(db(), userId));
