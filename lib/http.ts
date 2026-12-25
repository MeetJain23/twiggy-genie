import type { z } from "zod";
import { type Caller, requireCaller } from "@/lib/auth/caller";
import { CoreError } from "@/lib/core/result";

const STATUS: Record<string, number> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  INVALID_INPUT: 400,
  TOO_LARGE: 413,
  RATE_LIMITED: 429,
};
const statusOf = (code: string) => STATUS[code] ?? (code.endsWith("_NOT_FOUND") ? 404 : 409);

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export function errorResponse(error: unknown) {
  if (error instanceof CoreError) {
    const { code, message, nextAction, extra } = error;
    return json(
      { success: false, code, message, next_action: nextAction, ...extra },
      statusOf(code),
    );
  }
  const id = crypto.randomUUID();
  console.error(`[${id}] request failed:`, error);
  return json({ success: false, code: "INTERNAL_ERROR", message: `Quote request ${id}.` }, 500);
}

export async function readBody<T extends z.ZodType>(
  request: Request,
  schema: T,
  maxBytes = 10_000,
) {
  const text = await request.text();
  if (text.length > maxBytes) {
    throw new CoreError("TOO_LARGE", "The body is too large.", "Send less data.");
  }
  let value: unknown;
  try {
    value = text === "" ? {} : JSON.parse(text);
  } catch {
    value = undefined;
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    throw new CoreError(
      "INVALID_INPUT",
      `${issue?.path.join(".") || "body"}: ${issue?.message ?? "is not valid"}`,
      "Correct this field and try again.",
    );
  }
  return parsed.data as z.infer<T>;
}

type Params = Record<string, string>;

/** Wraps a route: checks the caller, runs the work and turns refusals into JSON. */
export function route<P extends Params = Params>(
  work: (request: Request, caller: Caller, params: P) => Promise<unknown>,
) {
  return async (request: Request, context: { params: Promise<P> }) => {
    try {
      const result = await work(request, await requireCaller(request), await context.params);
      return result instanceof Response ? result : json(result);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
