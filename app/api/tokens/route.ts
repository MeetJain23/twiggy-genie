import { db } from "@/db";
import { createPersonalToken, listTokens } from "@/lib/auth/tokens";
import { CoreError } from "@/lib/core/result";
import { json, route } from "@/lib/http";

export const GET = route((_request, { userId }) => listTokens(db(), userId));

export const POST = route(async (_request, { userId, token }) => {
  // A leaked token must not be able to create more tokens.
  if (token) {
    throw new CoreError("FORBIDDEN", "Tokens cannot create tokens.", "Sign in on the website.");
  }
  return json({ token: await createPersonalToken(db(), userId) }, 201);
});
