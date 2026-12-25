import { eq } from "drizzle-orm";
import { createDb, createPool } from "@/db/client";
import { restaurants } from "@/db/schema";
import { createEvalUser, type EvalProfile } from "@/lib/auth/tokens";
import { CoreError } from "@/lib/core/result";

const url = process.env.DATABASE_URL ?? "";
// These tests change prices and opening hours, so they refuse to touch any other database.
if (!/\/twiggy_test(\?|$)/.test(url)) {
  throw new Error("Database tests only run against a database named twiggy_test.");
}
export const db = createDb(createPool(url));

export async function person(over: Partial<EvalProfile> = {}) {
  const profile = { diet: "nonveg" as const, allergens: [], city: "Bengaluru", ...over };
  return (await createEvalUser(db, profile)).userId;
}

/** Returns the refusal, or fails when the action was allowed. */
export async function refusal(action: Promise<unknown>): Promise<CoreError> {
  try {
    await action;
  } catch (error) {
    if (error instanceof CoreError) return error;
    throw error;
  }
  throw new Error("expected a refusal, but the action was allowed");
}

export const setOpen = (id: string, isOpen: boolean) =>
  db.update(restaurants).set({ isOpen }).where(eq(restaurants.id, id));
