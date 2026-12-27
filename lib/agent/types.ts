import type { UIMessage } from "ai";
import type { CartView } from "@/lib/core/cart";
import type { OrderView, previewOrder } from "@/lib/core/orders";

export type Preview = Awaited<ReturnType<typeof previewOrder>>;

export type ToolTrace = {
  name: string;
  status: "running" | "done" | "refused";
  /** One readable line, such as "9 safe dishes at 5 open restaurants". */
  summary: string;
  /** The refusal code, when the server said no. */
  code?: string;
  input: unknown;
};

export type Usage = {
  model: string | null;
  model_calls: number;
  input_tokens: number;
  output_tokens: number;
  tool_calls: number;
  fallbacks: number;
  /** Replies in which code held back an invented price or restaurant. */
  invented: number;
  duration_ms: number;
};

export type GenieMessage = UIMessage<
  never,
  {
    tool: ToolTrace;
    question: { question: string; options: string[] };
    preview: Preview & { reason?: string };
    order: OrderView;
    cart: CartView;
    /** The one preview that can be confirmed right now, if any. */
    state: { pending_confirmation_id: string | null };
    usage: Usage;
  }
>;
