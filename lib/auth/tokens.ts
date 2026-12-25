import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { Database, Queryable } from "@/db/client";
import { mcpTokens, profiles, user } from "@/db/schema";
import { findCity } from "@/lib/core/profile";
import { toPaise } from "@/lib/core/result";
import { normalizeAllergens } from "@/lib/guard/allergens";
import type { Diet } from "@/lib/guard/rules";

const EVAL_TOKEN_DAYS = 7;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Returns the raw token once. Only its hash is stored. */
export async function issueToken(q: Queryable, userId: string, label: string, days: number) {
  const token = `twg_${randomBytes(32).toString("base64url")}`;
  await q.insert(mcpTokens).values({
    tokenHash: hashToken(token),
    userId,
    label,
    expiresAt: new Date(Date.now() + days * 86_400_000),
  });
  return token;
}

export async function userIdForToken(q: Queryable, token: string) {
  if (!/^twg_[\w-]{43}$/.test(token)) return undefined;
  const [row] = await q
    .select({ userId: mcpTokens.userId })
    .from(mcpTokens)
    .where(
      and(
        eq(mcpTokens.tokenHash, hashToken(token)),
        isNull(mcpTokens.revokedAt),
        gt(mcpTokens.expiresAt, new Date()),
      ),
    );
  return row?.userId;
}

export type EvalProfile = { diet: Diet; allergens: string[]; city: string; budget?: number | null };

/** A fresh user that cannot log in: there is no password and the email domain cannot exist. */
export async function createEvalUser(db: Database, input: EvalProfile) {
  return db.transaction(async (tx) => {
    const id = `eval_${randomUUID()}`;
    const city = await findCity(tx, input.city);
    await tx.insert(user).values({ id, name: "Eval user", email: `${id}@eval.invalid` });
    await tx.insert(profiles).values({
      userId: id,
      diet: input.diet,
      allergens: normalizeAllergens(input.allergens),
      budgetPaise: input.budget == null ? null : toPaise(input.budget),
      address: city.location ? `Central ${city.name} (simulated address)` : null,
      city: city.name,
      lat: city.location?.lat,
      lng: city.location?.lng,
    });
    return { userId: id, token: await issueToken(tx, id, "eval", EVAL_TOKEN_DAYS) };
  });
}
