import { db } from "@/db";
import { cancelOrder } from "@/lib/core/orders";
import { route } from "@/lib/http";

export const POST = route<{ id: string }>((_request, { userId }, { id }) =>
  cancelOrder(db(), userId, id),
);
