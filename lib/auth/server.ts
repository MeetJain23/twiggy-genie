import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { env } from "@/lib/env";

function create() {
  return betterAuth({
    secret: env().BETTER_AUTH_SECRET,
    database: drizzleAdapter(db(), {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        rateLimit: schema.authRateLimit,
      },
    }),
    // The site has several addresses on Vercel. Each request may only come from its own one.
    trustedOrigins: async (request) => (request ? [new URL(request.url).origin] : []),
    emailAndPassword: { enabled: true, minPasswordLength: 10, maxPasswordLength: 128 },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 60,
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-up/email": { window: 3600, max: 20 },
      },
    },
    advanced: { ipAddress: { ipAddressHeaders: ["x-real-ip", "x-forwarded-for"] } },
    telemetry: { enabled: false },
  });
}

const store = globalThis as typeof globalThis & { twiggyAuth?: ReturnType<typeof create> };

/** Created on first use, so a build needs no secrets. */
export function auth() {
  store.twiggyAuth ??= create();
  return store.twiggyAuth;
}
