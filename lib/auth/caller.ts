import { db } from "@/db";
import { CoreError } from "@/lib/core/result";
import { auth } from "./server";
import { userIdForToken } from "./tokens";

export type Caller = { userId: string; token?: string };

export const unauthorized = () =>
  new CoreError("UNAUTHORIZED", "Sign in first.", "Sign in, or send a valid bearer token.");

/** Accepts a bearer token or the login cookie. The two are never mixed. */
export async function findCaller(request: Request): Promise<Caller | undefined> {
  const header = request.headers.get("authorization");
  if (header !== null) {
    const token = /^Bearer (\S+)$/i.exec(header)?.[1];
    const userId = token && (await userIdForToken(db(), token));
    return userId ? { userId, token } : undefined;
  }
  const session = await auth().api.getSession({ headers: request.headers });
  if (!session) return undefined;
  assertSameOrigin(request);
  return { userId: session.user.id };
}

/** Stops another website from using a visitor's login cookie to change something. */
function assertSameOrigin(request: Request) {
  if (request.method === "GET" || request.method === "HEAD") return;
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host || !URL.canParse(origin) || new URL(origin).host !== host) {
    throw new CoreError("FORBIDDEN", "This request came from another site.", "Use the website.");
  }
}

export async function requireCaller(request: Request) {
  const caller = await findCaller(request);
  if (!caller) throw unauthorized();
  return caller;
}
