import { db } from "@/db";
import { revokeToken } from "@/lib/auth/tokens";
import { route } from "@/lib/http";

export const DELETE = route<{ id: string }>(async (_request, { userId }, { id }) => {
  await revokeToken(db(), userId, id);
  return { success: true };
});
