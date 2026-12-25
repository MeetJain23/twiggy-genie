import { z } from "zod";
import { db } from "@/db";
import { createEvalUser } from "@/lib/auth/tokens";
import { allowRequest, clientKey } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const DIET_SPELLINGS: Record<string, string> = {
  vegetarian: "veg",
  eggitarian: "eggetarian",
  egg: "eggetarian",
  nonvegetarian: "nonveg",
};
const cleanDiet = (value: unknown) => {
  if (typeof value !== "string") return value;
  const text = value.toLowerCase().replace(/[\s_-]+/g, "");
  return DIET_SPELLINGS[text] ?? text;
};

const schema = z.object({
  diet: z.preprocess(cleanDiet, z.enum(["veg", "jain", "eggetarian", "nonveg"])),
  allergens: z.array(z.string().max(60)).max(30).default([]),
  city: z.string().trim().min(1).max(60).default("Bengaluru"),
  budget: z.number().min(0).max(1_000_000).nullish(),
});

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Public on purpose: the automated tests use it to create a fresh, isolated user.
 * It never logs anyone in and gives no access to other users.
 */
export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") ?? 0) > 10_000) {
    return reply({ error: "The body is too large." }, 413);
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return reply({ error: "Invalid profile.", details: z.flattenError(parsed.error) }, 400);
  }
  if (!(await allowRequest(db(), `eval:${clientKey(request)}`, 60, 60))) {
    return reply({ error: "Too many tokens requested. Try again in a minute." }, 429);
  }
  const { token } = await createEvalUser(db(), parsed.data);
  return reply({ token });
}
