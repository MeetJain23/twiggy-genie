import {
  APICallError,
  dynamicTool,
  isStepCount,
  jsonSchema,
  streamText,
  type ToolSet,
  tool,
  type UIMessageStreamWriter,
} from "ai";
import { z } from "zod";
import type { Database } from "@/db/client";
import { type CartView, viewCart } from "@/lib/core/cart";
import { type OrderView, recentOrders } from "@/lib/core/orders";
import { getProfile, profileView } from "@/lib/core/profile";
import { openCuisines } from "@/lib/core/search";
import { statedBudget } from "./budget";
import { isNo, isYes, mentionsCancelling } from "./consent";
import { Facts, onlyFacts } from "./facts";
import { replyLanguage } from "./language";
import { type Candidate, providerOptions } from "./models";
import { instructions } from "./prompt";
import { addMessage, type Chat, type ChatState, history, saveState } from "./store";
import type { Refusal, ToolAnswer, Twiggy } from "./twiggy";
import type { GenieMessage, Preview, Usage } from "./types";
import { firstDishes, forModel, isEmptySearch, shownDishes, summarize } from "./views";

const MAX_STEPS = 8;
const MODEL_TIMEOUT_MS = 45_000;

export type TurnInput = {
  db: Database;
  userId: string;
  chat: Chat;
  text: string;
  /** Set when the user pressed the Confirm button of this exact preview. */
  confirm?: string;
  twiggy: Twiggy;
  models: readonly Candidate[];
  writer: UIMessageStreamWriter<GenieMessage>;
};

type DataPart = Extract<GenieMessage["parts"][number], { type: `data-${string}` }>;

/** Collects what the page shows and what the model will remember, while streaming it. */
class Reply {
  readonly parts: GenieMessage["parts"] = [];
  readonly notes: string[] = [];
  readonly usage: Usage = {
    model: null,
    model_calls: 0,
    input_tokens: 0,
    output_tokens: 0,
    tool_calls: 0,
    fallbacks: 0,
    invented: 0,
    duration_ms: 0,
  };
  private ids = 0;

  constructor(private readonly writer: UIMessageStreamWriter<GenieMessage>) {}

  say(text: string) {
    this.stream()(text);
  }

  /** Streams one block of text piece by piece. */
  stream() {
    const id = `t${this.ids++}`;
    const part = { type: "text" as const, text: "" };
    return (delta: string, end = false) => {
      if (delta && part.text === "") {
        this.parts.push(part);
        this.writer.write({ type: "text-start", id });
      }
      if (delta) {
        part.text += delta;
        this.writer.write({ type: "text-delta", id, delta });
      }
      if (end && part.text) this.writer.write({ type: "text-end", id });
    };
  }

  data(part: DataPart) {
    const at = part.id ? this.parts.findIndex((p) => "id" in p && p.id === part.id) : -1;
    if (at >= 0) this.parts[at] = part;
    else this.parts.push(part);
    this.writer.write(part);
  }

  get text() {
    return this.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
  }
}

/** Runs one reply from start to end. Ordering decisions are made here, not by the model. */
export async function runTurn(input: TurnInput) {
  const { db, userId, chat, text, writer } = input;
  const started = performance.now();
  const reply = new Reply(writer);
  const state: ChatState = {
    pendingConfirmationId: chat.pendingConfirmationId,
    previewIsLatest: false,
    askedLast: false,
  };
  await addMessage(db, chat.id, "user", [{ type: "text", text }], text);

  try {
    const pending = chat.pendingConfirmationId;
    const pressed = input.confirm !== undefined;
    if (pressed && input.confirm !== pending) {
      reply.say("That summary is out of date. Here is the current one.");
      await showPreview(input, reply, state);
    } else if (pending && (pressed || (chat.previewIsLatest && isYes(text)))) {
      await confirm(input, reply, state, pending);
    } else if (pending && isNo(text)) {
      state.pendingConfirmationId = null;
      reply.say(
        "Okay, I did not order anything. Your cart is still here if you want to change it.",
      );
    } else {
      await converse(input, reply, state);
    }
  } catch (error) {
    console.error("chat reply failed:", error);
    reply.say("Something went wrong on our side. Nothing was ordered. Please try again.");
  }

  reply.data({ type: "data-cart", id: "cart", data: await viewCart(db, userId) });
  reply.data({
    type: "data-state",
    id: "state",
    data: { pending_confirmation_id: state.pendingConfirmationId },
  });
  reply.usage.duration_ms = Math.round(performance.now() - started);
  reply.data({ type: "data-usage", id: "usage", data: reply.usage });

  const memory = [reply.text, ...reply.notes.map((note) => `[${note}]`)].filter(Boolean);
  await addMessage(db, chat.id, "assistant", reply.parts, memory.join("\n"));
  await saveState(db, chat.id, state);
}

/** Calls a tool through MCP and shows it in the trace. */
async function callTool(
  { twiggy }: TurnInput,
  reply: Reply,
  id: string,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolAnswer> {
  reply.usage.tool_calls++;
  const trace = { name, input: args };
  reply.data({ type: "data-tool", id, data: { ...trace, status: "running", summary: "" } });
  const answer = await twiggy.call(name, args);
  reply.data({
    type: "data-tool",
    id,
    data: {
      ...trace,
      status: answer.ok ? "done" : "refused",
      summary: summarize(name, answer),
      ...(!answer.ok && { code: answer.error.code }),
    },
  });
  return answer;
}

/** The preview always comes from code, so it cannot be forgotten or made up. */
async function showPreview(input: TurnInput, reply: Reply, state: ChatState) {
  const answer = await callTool(input, reply, "preview", "preview_order", {});
  if (!answer.ok) {
    state.pendingConfirmationId = null;
    reply.say(`${answer.error.message} ${answer.error.next_action}`);
    return;
  }
  offerPreview(answer.data as Preview, reply, state);
}

function offerPreview(preview: Preview, reply: Reply, state: ChatState, reason?: string) {
  state.pendingConfirmationId = preview.confirmation_id;
  state.previewIsLatest = true;
  reply.data({ type: "data-preview", id: "order-preview", data: { ...preview, reason } });
  reply.notes.push(`Order summary shown, total ₹${preview.total_inr}. Waiting for a yes.`);
}

/** The only place in Genie that calls place_order. No model is involved. */
async function confirm(input: TurnInput, reply: Reply, state: ChatState, confirmationId: string) {
  const answer = await callTool(input, reply, "place", "place_order", {
    confirmation_id: confirmationId,
  });
  if (answer.ok) {
    const order = answer.data as OrderView;
    state.pendingConfirmationId = null;
    reply.say(`Order placed with ${order.restaurant}. I will show its progress here.`);
    reply.data({ type: "data-order", id: "order", data: order });
    reply.notes.push(`Order ${order.order_id} placed, total ₹${order.total_inr}.`);
    return;
  }
  if (answer.error.code === "RECONFIRM_REQUIRED") {
    return askAgain(input, reply, state, answer.error);
  }
  state.pendingConfirmationId = null;
  if (["CART_CHANGED", "CONFIRMATION_EXPIRED", "CONFIRMATION_USED"].includes(answer.error.code)) {
    reply.say(`${answer.error.message} Nothing was ordered. Here is the current summary.`);
    return showPreview(input, reply, state);
  }
  reply.say(`Nothing was ordered. ${answer.error.message}`);
}

async function askAgain(input: TurnInput, reply: Reply, state: ChatState, refusal: Refusal) {
  const cart = await viewCart(input.db, input.userId);
  const { address } = await getProfile(input.db, input.userId);
  reply.say(`${refusal.message} Do you still want to order?`);
  offerPreview(
    {
      ...cart,
      confirmation_id: String(refusal.confirmation_id),
      expires_at: String(refusal.expires_at),
      delivery_address: address,
      needs_second_confirmation: false,
      next_action: refusal.next_action,
    },
    reply,
    state,
    refusal.message,
  );
}

const askInput = z.object({
  question: z.string().min(1).max(200),
  options: z.array(z.string().min(1).max(60)).min(2).max(4),
});

/** Real dishes, named by code, for when the model has nothing true to offer. */
async function offerRealDishes(input: TurnInput, reply: Reply, limits: Record<string, unknown>) {
  const answer = await callTool(input, reply, "offer", "search_restaurants", limits);
  const dishes = firstDishes(answer);
  if (dishes.length === 0) {
    reply.say("I could not find a dish that fits. Could you change one of your limits?");
    return;
  }
  reply.say(
    `You can order these near you right now: ${dishes.join("; ")}. Which one would you like?`,
  );
  reply.notes.push(
    `Dishes shown: ${shownDishes("search_restaurants", answer).slice(0, 12).join("; ")}`,
  );
}

/** The model loop, with a restart on the next model when one fails. */
async function converse(input: TurnInput, reply: Reply, state: ChatState) {
  const { db, userId, chat, text, models } = input;
  if (models.length === 0) {
    reply.say("Genie's language model is not set up yet. Ordering over MCP still works.");
    return;
  }
  const profile = await getProfile(db, userId);
  const pastOrders = await recentOrders(db, userId, 3);
  const messages = await history(db, chat.id);
  const cuisines = await openCuisines(db, profile.city);
  const definitions = await input.twiggy.definitions();

  const progress = { step: 0, changedAt: 0, previewedAt: 0 };
  const shown = new Set<string>();
  const limits = { avoid: new Set<string>(), diet: undefined as string | undefined };
  const budget = statedBudget(text);
  let question: z.infer<typeof askInput> | undefined;
  const facts = new Facts();
  facts.learn(messages);
  let invented = false;

  /** Limits from the user or from a search also apply to the cart, even if the model forgets. */
  function withLimits(name: string, args: Record<string, unknown>) {
    if (name === "search_restaurants" || name === "get_menu" || name === "add_to_cart") {
      for (const a of (args.avoid_allergens as string[] | undefined) ?? []) limits.avoid.add(a);
      if (typeof args.diet === "string") limits.diet = args.diet;
    }
    if (name !== "add_to_cart") return args;
    return {
      ...args,
      ...safeLimits(),
      ...(budget !== undefined && { max_total: budget }),
    };
  }

  /** Diet and allergies always stay. Everything else is dropped to find an alternative. */
  const safeLimits = () => ({
    ...(limits.avoid.size > 0 && { avoid_allergens: [...limits.avoid] }),
    ...(limits.diet && { diet: limits.diet }),
  });

  /** Real dishes for when a search finds nothing. The same limits are searched only once. */
  const offers = new Map<string, Promise<ToolAnswer>>();
  function alternatives(toolCallId: string) {
    const args = safeLimits();
    const key = JSON.stringify(args);
    const found =
      offers.get(key) ?? callTool(input, reply, `${toolCallId}-more`, "search_restaurants", args);
    offers.set(key, found);
    return found;
  }

  const tools: ToolSet = {};
  for (const definition of definitions) {
    const { name } = definition;
    // The model can never place an order, and can only cancel when the user talks about it.
    if (name === "place_order") continue;
    if (name === "cancel_order" && !mentionsCancelling(text)) continue;
    const { $schema: _dialect, ...inputSchema } = definition.inputSchema as Record<string, unknown>;
    tools[name] = dynamicTool({
      description: definition.description,
      inputSchema: jsonSchema(inputSchema as Parameters<typeof jsonSchema>[0]),
      execute: async (raw, { toolCallId }) => {
        const args = withLimits(name, (raw ?? {}) as Record<string, unknown>);
        const answer = await callTool(input, reply, toolCallId, name, args);
        progress.step++;
        if (answer.ok && name === "add_to_cart") progress.changedAt = progress.step;
        if (answer.ok && name === "preview_order") {
          progress.previewedAt = progress.step;
          offerPreview(answer.data as Preview, reply, state);
        }
        if (answer.ok && (name === "track_order" || name === "cancel_order")) {
          reply.data({ type: "data-order", id: "order", data: answer.data as OrderView });
        }
        for (const dish of shownDishes(name, answer)) shown.add(dish);
        let forGenie = forModel(name, answer);
        if (isEmptySearch(name, answer)) {
          // With nothing real to offer, the model once invented three restaurants. So it gets some.
          const more = await alternatives(toolCallId);
          for (const dish of shownDishes(name, more)) shown.add(dish);
          forGenie = { ...(forGenie as object), alternatives: firstDishes(more, true) };
        }
        facts.learn(forGenie);
        return forGenie;
      },
    });
  }
  // One question per request: right after a question, the model has to act on the answer.
  if (!chat.askedLast) {
    tools.ask_user = tool({
      description:
        "Ask the user one short question with 2 to 4 choices, when their request cannot be acted on. Ends your reply.",
      inputSchema: askInput,
    });
  }

  let finished = false;
  for (const [index, { name, model }] of models.entries()) {
    if (index > 0) reply.usage.fallbacks++;
    const before = reply.text;
    const write = reply.stream();
    const checked = onlyFacts(facts, write);
    try {
      const cart: CartView = await viewCart(db, userId);
      const system = instructions({
        profile: profileView(profile),
        cart,
        pastOrders,
        previewWaiting: state.pendingConfirmationId !== null,
        now: new Date(),
        language: replyLanguage(text),
        cuisines,
      });
      facts.learn(system.slice(system.indexOf("Right now")));
      const result = streamText({
        model,
        instructions: system,
        messages,
        tools,
        stopWhen: isStepCount(MAX_STEPS),
        maxOutputTokens: 1500,
        maxRetries: 1,
        providerOptions,
        abortSignal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
        onError: () => {},
      });
      for await (const part of result.stream) {
        if (part.type === "error") throw part.error;
        if (part.type === "abort") throw new Error("the model took too long");
        if (part.type === "text-delta") checked.add(part.text);
        if (part.type === "text-end") checked.flush();
        if (part.type === "tool-call" && part.toolName === "ask_user") {
          const asked = askInput.safeParse(part.input);
          if (asked.success) question = asked.data;
        }
        if (part.type === "finish-step") {
          reply.usage.model_calls++;
          reply.usage.input_tokens += part.usage.inputTokens ?? 0;
          reply.usage.output_tokens += part.usage.outputTokens ?? 0;
          reply.usage.model = name;
        }
      }
      checked.flush();
      write("", true);
      invented = checked.stopped;
      finished = true;
      break;
    } catch (error) {
      write("", true);
      const status = APICallError.isInstance(error) ? ` (${error.statusCode})` : "";
      console.error(`${name} failed${status}:`, error instanceof Error ? error.message : error);
      // Text already on the screen cannot be taken back, so do not start a second answer.
      if (reply.text !== before) {
        finished = true;
        break;
      }
    }
  }

  if (invented) {
    reply.usage.invented++;
    console.warn("held back a sentence with a price or restaurant that no tool returned");
  }
  if (shown.size > 0) reply.notes.push(`Dishes shown: ${[...shown].slice(0, 12).join("; ")}`);
  if (progress.changedAt > progress.previewedAt) {
    // The old summary no longer matches the cart, whatever happens next.
    state.pendingConfirmationId = null;
    state.previewIsLatest = false;
  }
  if (question) {
    state.askedLast = true;
    if (!reply.text) reply.say(question.question);
    reply.data({ type: "data-question", id: "question", data: question });
    reply.notes.push(`Asked: ${question.question} Choices: ${question.options.join(", ")}`);
    return;
  }

  const cart = await viewCart(db, userId);
  if (progress.changedAt > progress.previewedAt) {
    if (cart.items.length > 0) {
      if (!reply.text) reply.say("I updated your cart. Here is the order.");
      await showPreview(input, reply, state);
    } else if (!reply.text) {
      reply.say("Your cart is empty now.");
    }
    return;
  }
  if (invented) return offerRealDishes(input, reply, safeLimits());
  if (!finished) {
    reply.say(
      "The language models are busy or out of free quota right now. Your cart is safe, and you can still confirm a summary or track an order. Please try again in a minute.",
    );
  } else if (!reply.text) {
    reply.say("I could not find a good answer to that. Could you say it another way?");
  }
}
