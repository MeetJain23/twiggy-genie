import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { after } from "next/server";
import { db } from "@/db";
import { userIdForToken } from "@/lib/auth/tokens";
import { INSTRUCTIONS, registerTools } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY_BYTES = 100_000;

const handler = createMcpHandler(
  (server) =>
    registerTools(server, (context) => {
      const extra = (context as { http?: { authInfo?: { extra?: Record<string, unknown> } } }).http
        ?.authInfo?.extra;
      if (typeof extra?.userId !== "string") throw new Error("no verified user on this call");
      return { userId: extra.userId, requestId: crypto.randomUUID(), later: after };
    }),
  { serverInfo: { name: "twiggy", version: "1.0.0" }, instructions: INSTRUCTIONS },
);

const authenticated = withMcpAuth(
  handler,
  async (_request, token) => {
    const userId = token ? await userIdForToken(db(), token) : undefined;
    return userId && token
      ? { token, clientId: "twiggy-user", scopes: [], extra: { userId } }
      : undefined;
  },
  { required: true },
);

async function serve(request: Request) {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return Response.json({ error: "The body is too large." }, { status: 413 });
  }
  return authenticated(request);
}

export { serve as DELETE, serve as GET, serve as POST };
