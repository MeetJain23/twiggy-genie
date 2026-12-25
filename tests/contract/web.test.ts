import { randomUUID } from "node:crypto";
import { describe, expect, test } from "vitest";
import { type Answer, BASE_URL, connect, newToken } from "./client";

const PASSWORD = "correct horse battery";
const profile = {
  diet: "veg",
  allergens: ["Groundnuts"],
  city: "bangalore",
  address: "12 Test Street",
  budget_inr: 500,
};

type Options = { method?: string; body?: unknown; headers?: Record<string, string> };

const send = (path: string, { method = "GET", body, headers = {} }: Options = {}) =>
  fetch(`${BASE_URL}${path}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

/** A signed in browser: keeps the cookie and sends the site's own origin. */
async function signUp() {
  const email = `test-${randomUUID()}@example.com`;
  const response = await send("/api/auth/sign-up/email", {
    method: "POST",
    headers: { origin: BASE_URL },
    body: { email, password: PASSWORD, name: "Test Person" },
  });
  expect(response.status).toBe(200);
  const cookies = response.headers.getSetCookie();
  const cookie = cookies.map((c) => c.split(";")[0]).join("; ");
  const call = async (
    path: string,
    options: Options = {},
  ): Promise<{ status: number; body: Answer }> => {
    const r = await send(path, {
      ...options,
      headers: { cookie, origin: BASE_URL, ...options.headers },
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return { email, cookie, cookies, call };
}

async function customer() {
  const person = await signUp();
  expect((await person.call("/api/profile", { method: "PUT", body: profile })).status).toBe(200);
  return person;
}

describe("accounts", () => {
  test("sign up sets a protected cookie, and sign in works after it", async () => {
    const { email, cookies } = await signUp();
    const session = cookies.find((c) => c.includes("session_token")) ?? "";
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Lax/i);
    const signIn = (password: string) =>
      send("/api/auth/sign-in/email", {
        method: "POST",
        headers: { origin: BASE_URL },
        body: { email, password },
      });
    expect((await signIn(PASSWORD)).status).toBe(200);
    expect((await signIn("wrong password here")).status).toBe(401);
  });

  test("another website cannot sign a visitor in", async () => {
    const { email, cookie } = await signUp();
    const response = await send("/api/auth/sign-in/email", {
      method: "POST",
      headers: { origin: "https://evil.example", cookie },
      body: { email, password: PASSWORD },
    });
    expect(response.status).toBe(403);
  });

  test("short passwords are refused", async () => {
    const response = await send("/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin: BASE_URL },
      body: { email: `short-${randomUUID()}@example.com`, password: "short", name: "X" },
    });
    expect(response.status).toBe(400);
  });

  test.each(["/api/profile", "/api/cart", "/api/orders", "/api/tokens", "/api/restaurants"])(
    "%s needs a sign in",
    async (path) => {
      expect((await send(path)).status).toBe(401);
      const wrong = { Authorization: `Bearer twg_${"b".repeat(43)}` };
      expect((await send(path, { headers: wrong })).status).toBe(401);
    },
  );

  test("another website cannot use the login cookie", async () => {
    const { call } = await customer();
    for (const origin of ["https://evil.example", "null"]) {
      const attack = { method: "DELETE", headers: { origin } };
      expect((await call("/api/cart", attack)).status).toBe(403);
    }
    expect((await call("/api/cart", { method: "DELETE" })).status).toBe(200);
  });
});

describe("profile", () => {
  test("is needed before ordering, and is cleaned when saved", async () => {
    const { call } = await signUp();
    expect((await call("/api/cart")).body.code).toBe("PROFILE_MISSING");
    const saved = await call("/api/profile", { method: "PUT", body: profile });
    expect(saved.body).toEqual({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      address: "12 Test Street",
      budget_inr: 500,
    });
    expect((await call("/api/profile")).body).toEqual(saved.body);
  });

  test("rejects unknown cities and diets", async () => {
    const { call } = await signUp();
    const put = (over: object) =>
      call("/api/profile", { method: "PUT", body: { ...profile, ...over } });
    expect((await put({ city: "Jaipur" })).body.code).toBe("CITY_NOT_SERVED");
    expect((await put({ diet: "keto" })).status).toBe(400);
    expect((await put({ budget_inr: -1 })).status).toBe(400);
  });
});

describe("commerce API", () => {
  test("search, menu, cart, preview, order, status and cancel", async () => {
    const { call } = await customer();
    const found = await call("/api/restaurants?query=dosa&max_price=400&avoid_allergens=soy");
    expect(found.body.total_dishes).toBeGreaterThan(0);
    expect((await call("/api/restaurants?max_price=abc")).status).toBe(400);
    expect((await call("/api/restaurants/R001/menu")).body.dishes).toHaveLength(25);
    expect((await call("/api/restaurants/R999/menu")).status).toBe(404);

    const add = (dish_id: string) => call("/api/cart", { method: "POST", body: { dish_id } });
    expect((await add("D0010")).body.code).toBe("ALLERGEN_MATCH");
    expect((await add("D0001")).body.total_inr).toBe(343);

    const { confirmation_id } = (await call("/api/orders/preview", { method: "POST" })).body;
    const placed = await call("/api/orders", { method: "POST", body: { confirmation_id } });
    expect(placed.body.status).toBe("PLACED");
    const { order_id } = placed.body;
    expect((await call("/api/orders")).body[0].order_id).toBe(order_id);

    const other = await customer();
    expect((await other.call(`/api/orders/${order_id}/cancel`, { method: "POST" })).status).toBe(
      404,
    );
    expect((await other.call(`/api/orders/${order_id}/events`)).status).toBe(404);

    const cancelled = await call(`/api/orders/${order_id}/cancel`, { method: "POST" });
    expect(cancelled.body.status).toBe("CANCELLED");
  });

  test("the live status stream pushes the current status and closes when it is over", async () => {
    const { call, cookie } = await customer();
    await call("/api/cart", { method: "POST", body: { dish_id: "D0001" } });
    const { confirmation_id } = (await call("/api/orders/preview", { method: "POST" })).body;
    const { order_id } = (await call("/api/orders", { method: "POST", body: { confirmation_id } }))
      .body;
    const stream = await send(`/api/orders/${order_id}/events`, { headers: { cookie } });
    expect(stream.headers.get("content-type")).toBe("text/event-stream");
    setTimeout(() => call(`/api/orders/${order_id}/cancel`, { method: "POST" }), 500);
    const statuses = [...(await stream.text()).matchAll(/"status":"([A-Z_]+)","restaurant"/g)];
    expect(statuses.map((m) => m[1])).toEqual(["PLACED", "CANCELLED"]);
  });
});

describe("personal MCP tokens", () => {
  test("work until revoked, share the user's cart and cannot create more tokens", async () => {
    const { call } = await customer();
    await call("/api/cart", { method: "POST", body: { dish_id: "D0001" } });
    const { token } = (await call("/api/tokens", { method: "POST" })).body;
    const session = await connect(token);
    expect((await session.ok("view_cart")).total_inr).toBe(343);

    const bearer = { Authorization: `Bearer ${token}` };
    expect((await send("/api/tokens", { method: "POST", headers: bearer })).status).toBe(403);

    const [listed] = (await call("/api/tokens")).body;
    expect(token).not.toContain(listed.id);
    expect((await call(`/api/tokens/${listed.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await send("/api/cart", { headers: bearer })).status).toBe(401);
  });

  test("one user cannot revoke another user's token", async () => {
    const [a, b] = [await customer(), await customer()];
    const { token } = (await a.call("/api/tokens", { method: "POST" })).body;
    const [listed] = (await a.call("/api/tokens")).body;
    await b.call(`/api/tokens/${listed.id}`, { method: "DELETE" });
    const headers = { Authorization: `Bearer ${token}` };
    expect((await send("/api/cart", { headers })).status).toBe(200);
  });

  test("eval tokens also work on the commerce API", async () => {
    const headers = { Authorization: `Bearer ${await newToken({ diet: "jain" })}` };
    const response = await send("/api/profile", { headers });
    expect(((await response.json()) as Answer).diet).toBe("jain");
  });
});
