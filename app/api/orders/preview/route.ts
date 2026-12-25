import { db } from "@/db";
import { previewOrder } from "@/lib/core/orders";
import { route } from "@/lib/http";

export const POST = route((_request, { userId }) => previewOrder(db(), userId));
