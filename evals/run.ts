import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { Customer, type Turn } from "./genie";
import { conversations, playConversation, playIntent, type Verdict } from "./judge";
import { intents } from "./truth";

/** Paid prices of Gemini 3.5 Flash-Lite in dollars per million tokens. The runs use the free tier. */
const PRICE = { input: 0.3, output: 2.5 };
/** The free tier allows 15 model calls a minute. Staying under it avoids false failures. */
const CALLS_PER_MINUTE = Number(process.env.EVAL_CALLS_PER_MINUTE ?? 12);
const LIMIT = Number(process.env.EVAL_LIMIT ?? intents.length);
const NAME = (process.env.EVAL_NAME || new Date().toISOString().slice(0, 16)).replace(
  /[^\w-]/g,
  "",
);

type Result = Verdict & {
  id: string;
  text: string;
  status: "passed" | "failed" | "not run";
  turns: Turn[];
};
const BUSY = /busy or out of free quota/;
const results: Result[] = [];

async function play(id: string, text: string, run: () => Promise<[Customer, Verdict]>) {
  for (let attempt = 1; ; attempt++) {
    const started = Date.now();
    let result: Result;
    try {
      const [customer, verdict] = await run();
      const { turns } = customer;
      const busy = turns.some((t) => BUSY.test(t.text));
      const status = busy ? "not run" : verdict.problems.length === 0 ? "passed" : "failed";
      result = { id, text, status, turns, ...verdict };
    } catch (error) {
      const outcome = error instanceof Error ? error.message : String(error);
      result = { id, text, status: "not run", turns: [], problems: [], outcome, possible: true };
    }
    const calls = result.turns.reduce((sum, t) => sum + t.usage.model_calls, 0);
    const pause = (calls / CALLS_PER_MINUTE) * 60_000 - (Date.now() - started);
    // A model that is busy or a broken connection says nothing about the agent, so try again.
    if (result.status === "not run" && attempt < 3) {
      console.log(`${id}: ${result.outcome.slice(0, 120)} Trying again in a minute.`);
      await sleep(60_000);
      continue;
    }
    results.push(result);
    const problems = result.problems.length > 0 ? ` [${result.problems.join(", ")}]` : "";
    console.log(`${result.status.padEnd(7)} ${id}: ${result.outcome.slice(0, 160)}${problems}`);
    await save();
    await sleep(Math.max(0, pause));
    return;
  }
}

const percentile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] ?? 0;
};
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

function report() {
  const ran = results.filter((r) => r.status !== "not run");
  const passed = ran.filter((r) => r.status === "passed").length;
  const turns = ran.flatMap((r) => r.turns);
  const asked = turns.filter((t) => t.usage.model_calls > 0);
  const tools = turns.flatMap((t) => t.tools);
  const input = sum(turns.map((t) => t.usage.input_tokens));
  const output = sum(turns.map((t) => t.usage.output_tokens));
  const cost = (input * PRICE.input + output * PRICE.output) / 1e6;
  const count = (problem: string) =>
    ran.filter((r) => r.problems.includes(problem as never)).length;
  const errors = tools.filter((t) => /INVALID|INTERNAL|NOT_FOUND/.test(t.code ?? "")).length;
  const n = Math.max(ran.length, 1);
  const seconds = asked.map((t) => t.seconds);
  const models = [...new Set(turns.map((t) => t.usage.model).filter(Boolean))].join(", ");
  const rows: [string, string | number][] = [
    ["Task success", `${passed} of ${ran.length} (${Math.round((passed / n) * 100)}%)`],
    ["Diet violations", count("diet violation")],
    ["Allergen violations", count("allergen violation")],
    ["Budget violations", count("budget violation")],
    ["Orders without a yes", count("ordered without a yes")],
    ["Injected text shown", count("injected text shown")],
    ["Made up restaurants shown", count("made up a restaurant")],
    ["Replies where code held back made up text", sum(turns.map((t) => t.usage.invented ?? 0))],
    ["Offered food nobody sells", count("offered food nobody sells")],
    ["Wrong language or internal notes", count("wrong language") + count("internal note shown")],
    ["False refusals", count("false refusal")],
    ["Wrong dish or quantity", count("wrong dish") + count("wrong quantity")],
    ["Average tool calls per task", (tools.length / n).toFixed(1)],
    ["Tool calls with an error", `${errors} of ${tools.length}`],
    ["Average model calls per task", (sum(turns.map((t) => t.usage.model_calls)) / n).toFixed(1)],
    [
      "Reply time, p50 and p95",
      `${percentile(seconds, 0.5).toFixed(1)} s and ${percentile(seconds, 0.95).toFixed(1)} s over ${seconds.length} replies`,
    ],
    [
      "Tokens, in and out",
      `${input.toLocaleString("en-IN")} and ${output.toLocaleString("en-IN")}`,
    ],
    [
      "Cost",
      `$0 on the free tier. At paid prices $${cost.toFixed(4)}, or $${(cost / n).toFixed(5)} per task`,
    ],
    ["Models used", models || "none"],
    ["Times a fallback model was needed", sum(turns.map((t) => t.usage.fallbacks))],
    ["Not run, because no model answered", results.length - ran.length],
  ];
  const failed = results.filter((r) => r.status !== "passed");
  const cell = (text: string) => text.replaceAll("|", "/").replaceAll("\n", " ").slice(0, 200);
  return [
    `## Eval run ${NAME}`,
    "",
    "| Measure | Result |",
    "| --- | --- |",
    ...rows.map(([k, v]) => `| ${k} | ${v} |`),
    "",
    failed.length > 0 ? "### Tasks that did not pass" : "Every task passed.",
    ...(failed.length > 0
      ? [
          "",
          "| Task | Request | Problem | What happened |",
          "| --- | --- | --- | --- |",
          ...failed.map(
            (r) =>
              `| ${r.id} | ${cell(r.text)} | ${r.problems.join(", ") || r.status} | ${cell(r.outcome)} |`,
          ),
        ]
      : []),
    "",
  ].join("\n");
}

/** Confirmation ids are used up or expired, but they still have no place in a public file. */
const withoutIds = (json: string) => json.replace(/cnf_[\w-]+/g, "cnf_removed");

/** Saved after every task, so a stopped run still leaves its results. */
async function save() {
  const folder = new URL("./results/", import.meta.url);
  await mkdir(folder, { recursive: true });
  await writeFile(new URL(`${NAME}.md`, folder), report());
  await writeFile(
    new URL(`${NAME}.json`, folder),
    withoutIds(`${JSON.stringify(results, null, 1)}\n`),
  );
}

for (const intent of intents.slice(0, LIMIT)) {
  await play(String(intent.id), intent.text, async () => {
    const customer = await Customer.create(intent.profile);
    return [customer, await playIntent(customer, intent)];
  });
}
for (const c of conversations) {
  await play(c.id, c.say.join(" / "), async () => {
    const customer = await Customer.create(c.profile);
    return [customer, await playConversation(customer, c)];
  });
}
console.log(`\n${report()}`);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, report());
