import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, gt, isNull, like } from "drizzle-orm";
import type { Database, Queryable } from "@/db/client";
import { mcpTokens, profiles, user } from "@/db/schema";
import { findCity } from "@/lib/core/profile";
import { CoreError, toPaise } from "@/lib/core/result";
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

const ID_LENGTH = 16;
const USER_TOKEN_DAYS = 30;
const MAX_TOKENS = 5;

/** The user's own MCP tokens. The id is a short piece of the hash and cannot be used to sign in. */
export async function listTokens(q: Queryable, userId: string) {
  const rows = await q
    .select()
    .from(mcpTokens)
    .where(
      and(
        eq(mcpTokens.userId, userId),
        eq(mcpTokens.label, "personal"),
        isNull(mcpTokens.revokedAt),
        gt(mcpTokens.expiresAt, new Date()),
      ),
    )
    .orderBy(desc(mcpTokens.createdAt));
  return rows.map((r) => ({
    id: r.tokenHash.slice(0, ID_LENGTH),
    created_at: r.createdAt.toISOString(),
    expires_at: r.expiresAt.toISOString(),
  }));
}

export async function createPersonalToken(db: Database, userId: string) {
  if ((await listTokens(db, userId)).length >= MAX_TOKENS) {
    throw new CoreError(
      "TOKEN_LIMIT",
      `You already have ${MAX_TOKENS} tokens.`,
      "Remove one of them first.",
    );
  }
  return issueToken(db, userId, "personal", USER_TOKEN_DAYS);
}

export async function revokeToken(q: Queryable, userId: string, id: string) {
  if (!/^[0-9a-f]{16}$/.test(id)) return;
  await q
    .update(mcpTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(mcpTokens.userId, userId), like(mcpTokens.tokenHash, `${id}%`)));
}

/** A short lived token for one chat reply, so Genie uses /mcp like any other client. */
export async function withTurnToken<T>(
  db: Database,
  userId: string,
  work: (token: string) => Promise<T>,
) {
  const token = await issueToken(db, userId, "genie", 10 / (24 * 60));
  try {
    return await work(token);
  } finally {
    await db.delete(mcpTokens).where(eq(mcpTokens.tokenHash, hashToken(token)));
  }
}
