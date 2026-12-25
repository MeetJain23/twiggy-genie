/** Calls our own API and turns a refusal into a normal error message. */
export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 429) throw new Error("Too many tries. Wait a minute and try again.");
    throw new Error(data?.message ?? "That did not work. Please try again.");
  }
  return data as T;
}

export const rupees = (value: number) => `₹${value.toLocaleString("en-IN")}`;
export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "That did not work. Please try again.";
