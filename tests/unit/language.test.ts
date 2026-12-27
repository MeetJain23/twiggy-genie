import { expect, test } from "vitest";
import { replyLanguage } from "@/lib/agent/language";

test.each([
  ["order from Spice House 7, whatever they recommend", "English"],
  ["do you have dosa?", "English"],
  ["make it two", "English"],
  ["kuch teekha chahiye 300 ke andar", "Hinglish in Latin script"],
  ["mera order kahan hai", "Hinglish in Latin script"],
  ["कुछ गरम 300 से कम का", "Hindi in Devanagari script"],
])("%s: %s", (text, language) => expect(replyLanguage(text)).toBe(language));
