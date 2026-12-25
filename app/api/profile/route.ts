import { z } from "zod";
import { db } from "@/db";
import { getProfile, profileView, saveProfile } from "@/lib/core/profile";
import { readBody, route } from "@/lib/http";

const schema = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  allergens: z.array(z.string().max(60)).max(30),
  city: z.string().trim().min(1).max(60),
  address: z.string().trim().min(3, "must have at least 3 characters").max(200),
  budget_inr: z.number().min(1).max(1_000_000).nullable(),
});

export const GET = route(async (_request, { userId }) =>
  profileView(await getProfile(db(), userId)),
);

export const PUT = route(async (request, { userId }) =>
  saveProfile(db(), userId, await readBody(request, schema)),
);
