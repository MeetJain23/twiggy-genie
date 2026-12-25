import { createMCPClient, type ListToolsResult } from "@ai-sdk/mcp";

export type Refusal = { code: string; message: string; next_action: string } & Record<
  string,
  unknown
>;
export type ToolAnswer = { ok: true; data: unknown } | { ok: false; error: Refusal };

export type Twiggy = {
  definitions: () => Promise<ListToolsResult["tools"]>;
  call: (name: string, args: Record<string, unknown>) => Promise<ToolAnswer>;
  close: () => Promise<void>;
};

const CACHE_MS = 10 * 60_000;
let cached: { url: string; at: number; tools: ListToolsResult["tools"] } | undefined;

/** Genie's only way to order. It talks to the public /mcp address like any other client. */
export async function connectTwiggy(url: string, token: string): Promise<Twiggy> {
  const client = await createMCPClient({
    transport: {
      type: "http",
      url,
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error",
    },
  });
  return {
    async definitions() {
      if (cached?.url !== url || Date.now() - cached.at > CACHE_MS) {
        cached = { url, at: Date.now(), tools: (await client.listTools()).tools };
      }
      return cached.tools;
    },
    async call(name, args) {
      const result = (await client.callTool({ name, arguments: args })) as {
        isError?: boolean;
        content?: { type: string; text?: string }[];
      };
      const text = result.content?.find((c) => c.type === "text")?.text ?? "{}";
      if (!result.isError) return { ok: true, data: JSON.parse(text) };
      try {
        return { ok: false, error: JSON.parse(text) as Refusal };
      } catch {
        // Input that does not fit the schema comes back as plain text.
        const next_action = "Correct the input and try again.";
        return { ok: false, error: { code: "INVALID_INPUT", message: text, next_action } };
      }
    },
    close: () => client.close(),
  };
}
