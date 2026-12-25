import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { z } from "zod";
import { db } from "@/db";
import { candidates } from "@/lib/agent/models";
import { latestChat, openChat } from "@/lib/agent/store";
import { runTurn } from "@/lib/agent/turn";
import { connectTwiggy } from "@/lib/agent/twiggy";
import type { GenieMessage } from "@/lib/agent/types";
import { withTurnToken } from "@/lib/auth/tokens";
import { getProfile } from "@/lib/core/profile";
import { CoreError } from "@/lib/core/result";
import { json, readBody, route } from "@/lib/http";
import { allowRequest, clientKey } from "@/lib/rate-limit";

export const maxDuration = 180;

const schema = z.object({
  chat_id: z.uuid(),
  text: z.string().trim().min(1).max(1000),
  confirm: z.string().max(80).optional(),
});

/** Limits keep one visitor from using up the free model quota for everyone. */
async function checkLimits(request: Request, userId: string) {
  const ip = clientKey(request);
  const allowed = await Promise.all([
    allowRequest(db(), `chat:${userId}`, 20, 60),
    allowRequest(db(), `chat-day:${userId}`, 200, 86_400),
    allowRequest(db(), `chat-ip:${ip}`, 40, 60),
    allowRequest(db(), `chat-ip-day:${ip}`, 400, 86_400),
  ]);
  if (allowed.includes(false)) {
    throw new CoreError("RATE_LIMITED", "Too many messages.", "Wait a little and try again.");
  }
}

export const GET = route(async (_request, { userId }) => json(await latestChat(db(), userId)));

export const POST = route(async (request, { userId, token }) => {
  const { chat_id, text, confirm } = await readBody(request, schema);
  await checkLimits(request, userId);
  await getProfile(db(), userId);
  const chat = await openChat(db(), userId, chat_id);
  const mcpUrl = new URL("/mcp", request.url).href;

  const stream = createUIMessageStream<GenieMessage>({
    async execute({ writer }) {
      writer.write({ type: "start" });
      const reply = async (bearer: string) => {
        const twiggy = await connectTwiggy(mcpUrl, bearer);
        try {
          await runTurn({
            db: db(),
            userId,
            chat,
            text,
            confirm,
            twiggy,
            models: candidates(),
            writer,
          });
        } finally {
          await twiggy.close().catch(() => {});
        }
      };
      await (token ? reply(token) : withTurnToken(db(), userId, reply));
      writer.write({ type: "finish" });
    },
    onError(error) {
      console.error("chat stream failed:", error);
      return "Something went wrong. Nothing was ordered. Please try again.";
    },
  });
  return createUIMessageStreamResponse({ stream, headers: { "Cache-Control": "no-store" } });
});
