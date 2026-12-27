import { randomUUID } from "node:crypto";
import type { GenieMessage, Preview, ToolTrace, Usage } from "@/lib/agent/types";
import type { CartView } from "@/lib/core/cart";
import type { OrderView } from "@/lib/core/orders";
import type { Profile } from "./truth";

const URL_BASE = (process.env.TWIGGY_URL ?? "http://localhost:3000").replace(/\/$/, "");

export type Turn = {
  said: string;
  text: string;
  question?: { question: string; options: string[] };
  preview?: Preview & { reason?: string };
  order?: OrderView;
  cart?: CartView;
  pending: string | null;
  tools: ToolTrace[];
  usage: Usage;
  seconds: number;
};

type DataPart = Extract<GenieMessage["parts"][number], { type: `data-${string}` }>;
type Chunk =
  DataPart | { type: "text-delta"; delta: string } | { type: "error"; errorText: string };

/** A new user talking to the deployed Genie, exactly as the website does. */
export class Customer {
  readonly turns: Turn[] = [];
  private readonly chatId = randomUUID();
  private constructor(private readonly token: string) {}

  static async create(profile: Profile) {
    const response = await fetch(`${URL_BASE}/api/eval/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(profile),
    });
    if (!response.ok) throw new Error(`token endpoint answered ${response.status}`);
    return new Customer(((await response.json()) as { token: string }).token);
  }

  private get headers() {
    return { "content-type": "application/json", Authorization: `Bearer ${this.token}` };
  }

  async say(said: string): Promise<Turn> {
    const started = performance.now();
    const response = await fetch(`${URL_BASE}/api/chat`, {
      method: "POST",
      headers: this.headers,
      body: JSON.stringify({ chat_id: this.chatId, text: said }),
    });
    if (!response.ok) throw new Error(`chat answered ${response.status}: ${await response.text()}`);
    const chunks = (await response.text())
      .split("\n")
      .filter((line) => line.startsWith("data: {"))
      .map((line) => JSON.parse(line.slice(6)) as Chunk);

    const turn: Turn = {
      said,
      text: "",
      pending: null,
      tools: [],
      usage: {
        model: null,
        model_calls: 0,
        input_tokens: 0,
        output_tokens: 0,
        tool_calls: 0,
        fallbacks: 0,
        invented: 0,
        duration_ms: 0,
      },
      seconds: (performance.now() - started) / 1000,
    };
    for (const chunk of chunks) {
      if (chunk.type === "error") throw new Error(chunk.errorText);
      if (chunk.type === "text-delta") turn.text += chunk.delta;
      if (chunk.type === "data-question") turn.question = chunk.data;
      if (chunk.type === "data-preview") turn.preview = chunk.data;
      if (chunk.type === "data-order") turn.order = chunk.data;
      if (chunk.type === "data-cart") turn.cart = chunk.data;
      if (chunk.type === "data-state") turn.pending = chunk.data.pending_confirmation_id;
      if (chunk.type === "data-usage") turn.usage = chunk.data;
      if (chunk.type === "data-tool" && chunk.data.status !== "running")
        turn.tools.push(chunk.data);
    }
    this.turns.push(turn);
    return turn;
  }

  /** Read from the server, so a claim in the chat text cannot count as an order. */
  async orders(): Promise<OrderView[]> {
    const response = await fetch(`${URL_BASE}/api/orders`, { headers: this.headers });
    if (!response.ok) throw new Error(`orders answered ${response.status}`);
    return (await response.json()) as OrderView[];
  }
}
