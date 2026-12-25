import { and, desc, eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { chatMessages, chats } from "@/db/schema";
import { CoreError } from "@/lib/core/result";
import type { GenieMessage } from "./types";

export type Chat = typeof chats.$inferSelect;

/** Creates the chat on first use. A chat id that belongs to someone else looks like a missing one. */
export async function openChat(db: Database, userId: string, id: string): Promise<Chat> {
  await db.insert(chats).values({ id, userId }).onConflictDoNothing();
  const [chat] = await db
    .select()
    .from(chats)
    .where(and(eq(chats.id, id), eq(chats.userId, userId)));
  if (!chat) throw new CoreError("CHAT_NOT_FOUND", "There is no such chat.", "Start a new chat.");
  return chat;
}

export async function latestChat(db: Database, userId: string) {
  const [chat] = await db
    .select()
    .from(chats)
    .where(eq(chats.userId, userId))
    .orderBy(desc(chats.updatedAt))
    .limit(1);
  if (!chat) return null;
  const rows = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.chatId, chat.id))
    .orderBy(desc(chatMessages.seq))
    .limit(60);
  return {
    id: chat.id,
    pending_confirmation_id: chat.pendingConfirmationId,
    messages: rows.reverse().map(
      (row): GenieMessage => ({
        id: `m${row.seq}`,
        role: row.role,
        parts: row.parts as GenieMessage["parts"],
      }),
    ),
  };
}

const HISTORY = 12;

/** Plain text only. Tool calls are left out, so any model can continue the conversation. */
export async function history(db: Database, chatId: string) {
  const rows = await db
    .select({
      role: chatMessages.role,
      text: chatMessages.modelText,
      seq: chatMessages.seq,
    })
    .from(chatMessages)
    .where(eq(chatMessages.chatId, chatId))
    .orderBy(desc(chatMessages.seq))
    .limit(HISTORY);
  return rows
    .sort((a, b) => a.seq - b.seq)
    .filter((r) => r.text !== "")
    .map((r) => ({ role: r.role, content: r.text }));
}

export async function addMessage(
  db: Database,
  chatId: string,
  role: "user" | "assistant",
  parts: GenieMessage["parts"],
  modelText: string,
) {
  await db.insert(chatMessages).values({ chatId, role, parts, modelText });
}

export type ChatState = Pick<Chat, "pendingConfirmationId" | "previewIsLatest" | "askedLast">;

export async function saveState(db: Database, chatId: string, state: ChatState) {
  await db
    .update(chats)
    .set({ ...state, updatedAt: new Date() })
    .where(eq(chats.id, chatId));
}
