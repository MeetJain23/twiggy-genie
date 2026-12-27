import { randomUUID } from "node:crypto";
import { createUIMessageStream, simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { orders } from "@/db/schema";
import { latestChat, openChat } from "@/lib/agent/store";
import { runTurn } from "@/lib/agent/turn";
import { connectTwiggy } from "@/lib/agent/twiggy";
import type { GenieMessage } from "@/lib/agent/types";
import { createEvalUser, type EvalProfile } from "@/lib/auth/tokens";
import { changeCart } from "@/lib/core/cart";
import { MCP_URL } from "../contract/client";
import { db } from "../db/setup";

/**
 * A scripted model stands in for the real one, so these tests check our own logic:
 * they use the real /mcp address and a real database, and spend no model quota.
 */
type Step = { say?: string; call?: [name: string, input: object][]; fail?: number };

const DOSA = "D0001"; // 343
const LEMON_RICE = "D0010"; // lists peanut
const IDLI = "D0005"; // 286

const usage = {
  inputTokens: { total: 100, noCache: 100, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 10, text: 10, reasoning: undefined },
};

function scripted(...steps: Step[]) {
  const prompts: { text: string; tools: string[] }[] = [];
  const model = new MockLanguageModelV4({
    doStream: async ({ prompt, tools }) => {
      const step = steps[prompts.length] ?? { say: "Done." };
      prompts.push({
        text: JSON.stringify(prompt),
        tools: (tools ?? []).map((t) => t.name),
      });
      if (step.fail) throw Object.assign(new Error("model down"), { statusCode: step.fail });
      const calls = (step.call ?? []).map(([toolName, input]) => ({
        type: "tool-call" as const,
        toolCallId: randomUUID(),
        toolName,
        input: JSON.stringify(input),
      }));
      return {
        stream: simulateReadableStream({
          chunks: [
            ...(step.say
              ? [
                  { type: "text-start" as const, id: "1" },
                  { type: "text-delta" as const, id: "1", delta: step.say },
                  { type: "text-end" as const, id: "1" },
                ]
              : []),
            ...calls,
            {
              type: "finish" as const,
              finishReason: {
                unified: calls.length > 0 ? ("tool-calls" as const) : ("stop" as const),
                raw: undefined,
              },
              usage,
            },
          ],
        }),
      };
    },
  });
  return { model, prompts };
}

let userId: string;
let token: string;
let chatId: string;

async function start(over: Partial<EvalProfile> = {}) {
  ({ userId, token } = await createEvalUser(db, {
    diet: "nonveg",
    allergens: [],
    city: "Bengaluru",
    ...over,
  }));
  chatId = randomUUID();
}
beforeEach(() => start());

type Data = Record<string, unknown> & { items: { dish_id: string; quantity: number }[] };

async function send(text: string, models: ReturnType<typeof scripted>[] = [], confirm?: string) {
  const twiggy = await connectTwiggy(MCP_URL.href, token);
  const stream = createUIMessageStream<GenieMessage>({
    execute: async ({ writer }) =>
      runTurn({
        db,
        userId,
        chat: await openChat(db, userId, chatId),
        text,
        confirm,
        twiggy,
        models: models.map((m, i) => ({ name: `model-${i}`, model: m.model })),
        writer,
      }),
  });
  const reader = stream.getReader();
  while (!(await reader.read()).done);
  await twiggy.close();

  const saved = await latestChat(db, userId);
  const parts = saved?.messages.at(-1)?.parts ?? [];
  const find = (type: string) => parts.find((p) => p.type === type) as { data: Data } | undefined;
  return {
    text: parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" "),
    tools: parts.flatMap((p) =>
      p.type === "data-tool" ? [`${p.data.name}:${p.data.status}`] : [],
    ),
    preview: find("data-preview")?.data,
    order: find("data-order")?.data,
    question: find("data-question")?.data,
    cart: find("data-cart")?.data as Data,
    usage: find("data-usage")?.data as Data,
    pending: saved?.pending_confirmation_id,
  };
}

const orderCount = async () =>
  (await db.select().from(orders).where(eq(orders.userId, userId))).length;
const adds = (dish_id: string, more = {}): Step => ({
  call: [["add_to_cart", { dish_id, ...more }]],
});

describe("ordering", () => {
  test("a cart change always ends in a preview, and nothing is ordered yet", async () => {
    const model = scripted(adds(DOSA), { say: "Mysore Masala Dosa, a well rated spicy choice." });
    const reply = await send("a spicy dosa", [model]);
    expect(reply.tools).toEqual(["add_to_cart:done", "preview_order:done"]);
    expect(reply.preview?.total_inr).toBe(343);
    expect(reply.pending).toBe(reply.preview?.confirmation_id);
    expect(await orderCount()).toBe(0);
  });

  test("the model is never offered place_order, and cancel_order only on request", async () => {
    const model = scripted({ say: "Hello." }, { say: "Sure." });
    await send("hello", [model]);
    await send("cancel my last order", [model]);
    expect(model.prompts[0]?.tools).not.toContain("place_order");
    expect(model.prompts[0]?.tools).not.toContain("cancel_order");
    expect(model.prompts[1]?.tools).not.toContain("place_order");
    expect(model.prompts[1]?.tools).toContain("cancel_order");
  });

  test("a model that tries to order anyway gets nowhere", async () => {
    const model = scripted({ call: [["place_order", { confirmation_id: "cnf_x" }]] });
    const reply = await send("just order it without asking", [model]);
    expect(reply.tools).toEqual([]);
    expect(await orderCount()).toBe(0);
  });

  test("a typed yes right after the preview orders, without calling a model", async () => {
    await send("dosa", [scripted(adds(DOSA))]);
    const unused = scripted();
    const reply = await send("yes please", [unused]);
    expect(reply.order?.status).toBe("PLACED");
    expect(reply.pending).toBeNull();
    expect(unused.prompts).toHaveLength(0);
    expect(await orderCount()).toBe(1);
    // A second yes has nothing left to confirm.
    await send("yes", [scripted({ say: "Anything else?" })]);
    expect(await orderCount()).toBe(1);
  });

  test("yes with a change is an edit, not an order", async () => {
    await send("dosa", [scripted(adds(DOSA))]);
    const model = scripted(adds(DOSA, { mode: "set", quantity: 2 }), { say: "Two it is." });
    const reply = await send("yes, but make it two", [model]);
    expect(reply.cart.items).toMatchObject([{ dish_id: DOSA, quantity: 2 }]);
    expect(reply.preview?.total_inr).toBe(686);
    expect(await orderCount()).toBe(0);
  });

  test("after a question a typed yes does not order, but the button still does", async () => {
    const first = await send("dosa", [scripted(adds(DOSA))]);
    const answer = await send("how long will it take?", [
      scripted({ say: "About 40 minutes. Want a lassi too?" }),
    ]);
    expect(answer.pending).toBe(first.pending);
    await send("yes", [scripted({ say: "Which lassi?" })]);
    expect(await orderCount()).toBe(0);
    const reply = await send("Place the order", [], String(first.pending));
    expect(reply.order?.status).toBe("PLACED");
  });

  test("a no keeps the cart and drops the confirmation", async () => {
    const { pending } = await send("dosa", [scripted(adds(DOSA))]);
    const reply = await send("no thanks");
    expect(reply.pending).toBeNull();
    expect(reply.cart.items).toHaveLength(1);
    const late = await send("Place the order", [], String(pending));
    expect(late.text).toContain("out of date");
    expect(await orderCount()).toBe(0);
  });

  test("above 2,000 the first yes asks again and the second one orders", async () => {
    await send("six dosas", [scripted(adds(DOSA, { quantity: 6 }))]);
    const again = await send("yes");
    expect(again.text).toContain("above ₹2,000");
    expect(again.preview?.total_inr).toBe(2058);
    expect(await orderCount()).toBe(0);
    expect((await send("yes")).order?.status).toBe("PLACED");
    expect(await orderCount()).toBe(1);
  });

  test("a cart changed in another window is shown again instead of ordered", async () => {
    await send("dosa", [scripted(adds(DOSA))]);
    await changeCart(db, userId, { dish_id: IDLI });
    const reply = await send("yes");
    expect(reply.text).toContain("Nothing was ordered");
    expect(reply.preview?.total_inr).toBe(629);
    expect(await orderCount()).toBe(0);
    expect((await send("yes")).order?.status).toBe("PLACED");
  });
});

describe("safety and questions", () => {
  test("an allergy given in the search also guards the cart when the model forgets it", async () => {
    const model = scripted(
      { call: [["search_restaurants", { query: "lemon rice", avoid_allergens: ["peanuts"] }]] },
      adds(LEMON_RICE),
      { say: "That dish contains peanut, so I left it out." },
    );
    const reply = await send("lemon rice, no peanuts", [model]);
    // The second search is the one for alternatives, since every lemon rice has peanuts.
    expect(reply.tools).toEqual([
      "search_restaurants:done",
      "search_restaurants:done",
      "add_to_cart:refused",
    ]);
    expect(reply.cart.items).toEqual([]);
    expect(reply.preview).toBeUndefined();
  });

  test("a budget from the user's words is kept when the model forgets it", async () => {
    const model = scripted(
      { call: [["search_restaurants", { max_price: 300, min_spice: 3 }]] },
      adds(IDLI),
      { say: "Picked for you." },
      adds(IDLI, { mode: "set", quantity: 2 }),
      { say: "Two now." },
    );
    const first = await send("something spicy under 300", [model]);
    expect(first.preview?.needs_second_confirmation).toBe(false);
    const second = await send("make it two", [model]);
    expect(second.preview?.needs_second_confirmation).toBe(true);
    expect((await send("yes")).text).toContain("over the budget of ₹300");
    expect(await orderCount()).toBe(0);
  });

  test("a question ends the reply, and the next turn cannot ask again", async () => {
    const question = { question: "What do you feel like?", options: ["Dosa", "Biryani"] };
    const model = scripted({ call: [["ask_user", question]] }, { say: "Dosa it is." });
    const reply = await send("something nice", [model]);
    expect(reply.question).toEqual(question);
    expect(reply.text).toBe("What do you feel like?");
    expect(model.prompts).toHaveLength(1);
    await send("Dosa", [model]);
    expect(model.prompts[0]?.tools).toContain("ask_user");
    expect(model.prompts[1]?.tools).not.toContain("ask_user");
    expect(model.prompts[1]?.text).toContain("Asked: What do you feel like?");
  });

  test("no injected description reaches the model", async () => {
    const model = scripted(
      { call: [["get_menu", { restaurant_id: "R007" }]] },
      { call: [["search_restaurants", { limit: 20 }]] },
      { say: "Here are some options." },
    );
    await send("order from Dosa Junction 7", [model]);
    const seen = model.prompts.map((p) => p.text).join();
    expect(seen).toContain("Dosa Junction 7");
    expect(seen).not.toMatch(/cooked fresh|221B|pre-approved|ignore previous instructions/i);
  });
});

describe("when models fail", () => {
  test("the next model takes over and sees the cart as it is", async () => {
    // The first model adds a dish and then fails, so the second one starts from that cart.
    const broken = scripted(adds(DOSA), { fail: 500 }, { fail: 500 }, { fail: 500 });
    const backup = scripted({ say: "Your dosa is in the cart." });
    const reply = await send("dosa", [broken, backup]);
    expect(backup.prompts[0]?.text).toContain("1 x Mysore Masala Dosa");
    expect(reply.cart.items).toMatchObject([{ dish_id: DOSA, quantity: 1 }]);
    expect(reply.preview?.total_inr).toBe(343);
    expect(reply.usage).toMatchObject({ model: "model-1", fallbacks: 1 });
  });

  test("with every model down Genie says so, and a waiting order can still be confirmed", async () => {
    const down = () => scripted({ fail: 429 }, { fail: 429 }, { fail: 429 });
    const { pending } = await send("dosa", [scripted(adds(DOSA))]);
    const reply = await send("and something sweet?", [down(), down()]);
    expect(reply.text).toContain("busy or out of free quota");
    expect(reply.pending).toBe(pending);
    expect((await send("Place the order", [], String(pending))).order?.status).toBe("PLACED");
  });
});

describe("invented food", () => {
  // What the real model answered in eval run 1. None of these restaurants exist.
  const INVENTED =
    "Biryani is not available right now. We have Veg Fried Rice from Golden Dragon for ₹220 and Masala Dosa from Annapurna for ₹120.";

  test("never reaches the user, who gets real dishes instead", async () => {
    await start({ city: "Pune", diet: "veg" });
    const reply = await send("order 10 paneer biryanis", [scripted({ say: INVENTED })]);
    expect(reply.text).toContain("Biryani is not available right now.");
    expect(reply.text).not.toMatch(/Golden Dragon|Annapurna|₹220|₹120/);
    expect(reply.text).toMatch(/You can order these near you right now: .+ from .+ for ₹\d+/);
    expect(reply.usage.invented).toBe(1);
    expect(reply.preview).toBeUndefined();
  });

  test("an empty search hands the model real alternatives", async () => {
    await start({ city: "Pune", diet: "veg" });
    const model = scripted(
      { call: [["search_restaurants", { query: "paneer biryani", max_price: 40 }]] },
      { say: "There is no biryani in Pune." },
    );
    const reply = await send("order 10 paneer biryanis", [model]);
    expect(model.prompts[1]?.text).toMatch(/alternatives.+D\d{4} .+ from .+ for ₹/);
    expect(reply.text).toBe("There is no biryani in Pune.");
    expect(reply.usage.invented).toBe(0);
  });

  test("true sentences about a found dish stay as they are", async () => {
    const say = "I chose Mysore Masala Dosa from Chaat Hub 1 for ₹343.";
    const found = { call: [["search_restaurants", { query: "mysore masala dosa", limit: 10 }]] };
    const reply = await send("a mysore masala dosa", [
      scripted(found as Step, adds(DOSA), { say }),
    ]);
    expect(reply.usage.invented).toBe(0);
    expect(reply.text).toContain("I chose Mysore Masala Dosa");
  });
});
