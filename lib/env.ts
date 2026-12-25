import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must start with postgres://"),
  BETTER_AUTH_SECRET: z.string().min(32, "must have at least 32 characters"),
});

let cached: z.infer<typeof schema> | undefined;

/** Reads the environment on first use, so a build needs no secrets. */
export function env() {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    // Lists names and reasons only, never the values.
    throw new Error(`Environment is not set up. ${problems.join("; ")}`);
  }
  cached = parsed.data;
  return cached;
}
