import { createGoogleGenerativeAI, type GoogleLanguageModelOptions } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";

export type Candidate = { name: string; model: LanguageModel };

/** Free tier models in the order they are tried. Each has its own daily allowance. */
export function candidates(): Candidate[] {
  const list: Candidate[] = [];
  const google = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  const groq = process.env.GROQ_API_KEY;
  if (google) {
    const provider = createGoogleGenerativeAI({ apiKey: google });
    for (const name of ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]) {
      list.push({ name, model: provider(name) });
    }
  }
  if (groq) {
    const name = "openai/gpt-oss-120b";
    list.push({ name, model: createGroq({ apiKey: groq })(name) });
  }
  return list;
}

export const providerOptions = {
  google: { thinkingConfig: { thinkingLevel: "low" } } satisfies GoogleLanguageModelOptions,
};
