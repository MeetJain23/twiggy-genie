import { db } from "@/db";
import { getProfile } from "@/lib/core/profile";
import { getMenu } from "@/lib/core/search";
import { route } from "@/lib/http";

export const GET = route<{ id: string }>(async (_request, { userId }, { id }) =>
  getMenu(db(), await getProfile(db(), userId), id, {}),
);
