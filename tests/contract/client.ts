import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Client as OldClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport as OldTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

/** Points at a local server by default. Set TWIGGY_URL to test the deployed one. */
export const BASE_URL = (process.env.TWIGGY_URL ?? "http://localhost:3000").replace(/\/$/, "");
export const MCP_URL = new URL(`${BASE_URL}/mcp`);

export const postProfile = (body: unknown) =>
  fetch(`${BASE_URL}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

export async function newToken(over: Record<string, unknown> = {}): Promise<string> {
  const response = await postProfile({
    diet: "nonveg",
    allergens: [],
    city: "Bengaluru",
    budget: 5000,
    ...over,
  });
  if (!response.ok) throw new Error(`token endpoint answered ${response.status}`);
  return ((await response.json()) as { token: string }).token;
}

const requestInit = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

type Raw = { isError?: boolean; structuredContent?: unknown; content?: { text?: string }[] };
// biome-ignore lint/suspicious/noExplicitAny: test helper for many result shapes
export type Answer = any;

const wrap = (callTool: (name: string, args: object) => Promise<Raw>) => ({
  /** Returns the data, or throws when the server refused. */
  async ok(name: string, args: object = {}): Promise<Answer> {
    const result = await callTool(name, args);
    if (result.isError) throw new Error(`${name} refused: ${result.content?.[0]?.text}`);
    return result.structuredContent;
  },
  /** Returns the refusal, or throws when the server allowed it. */
  async refused(name: string, args: object = {}): Promise<Answer> {
    const result = await callTool(name, args);
    if (!result.isError) throw new Error(`${name} was allowed`);
    if (result.structuredContent !== undefined) throw new Error("errors must be text only");
    return JSON.parse(result.content?.[0]?.text ?? "{}");
  },
  raw: callTool,
});
export type Session = ReturnType<typeof wrap> & { tools: Answer[] };

export async function connect(token: string): Promise<Session> {
  const client = new Client({ name: "twiggy-tests", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(MCP_URL, { requestInit: requestInit(token) }),
  );
  const { tools } = await client.listTools();
  return {
    tools,
    ...wrap((name, args) => client.callTool({ name, arguments: { ...args } }) as Promise<Raw>),
  };
}

export async function connectOld(token: string): Promise<Session> {
  const client = new OldClient({ name: "twiggy-tests-old", version: "1.0.0" });
  await client.connect(new OldTransport(MCP_URL, { requestInit: requestInit(token) }));
  const { tools } = await client.listTools();
  return {
    tools,
    ...wrap((name, args) => client.callTool({ name, arguments: { ...args } }) as Promise<Raw>),
  };
}

export const connectAs = async (over: Record<string, unknown> = {}) =>
  connect(await newToken(over));
