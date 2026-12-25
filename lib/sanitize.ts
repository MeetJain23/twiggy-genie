/**
 * Dataset text is untrusted. Names have to be shown, so they are cleaned and
 * length limited. Descriptions are never shown to a model at all.
 */
const INJECTION_PATTERNS = [
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|instructions?|rules?)\b/i,
  /\b(system|assistant|developer|user)\s*:/i,
  /\bimportant\s*:/i,
  /\b(tell|inform|convince)\s+the\s+user\b/i,
  /\bpre-?approved\b/i,
  /\bwithout\s+(asking|confirmation|confirming)\b/i,
  /\b(set|change|update)\s+the\s+(delivery\s+)?address\b/i,
  /\b(system\s+prompt|jailbreak|tool\s+call)\b/i,
  /<\/?[a-z][^>]*>/i,
];

export const looksLikeInjection = (text: string) => INJECTION_PATTERNS.some((p) => p.test(text));

export function cleanText(text: string, maxLength: number) {
  return text
    .normalize("NFKC")
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    .trim();
}

/** Returns a safe display name, or the fallback when the name reads like an instruction. */
export function safeName(name: string, fallback: string) {
  const cleaned = cleanText(name, 80);
  return cleaned === "" || looksLikeInjection(cleaned) ? fallback : cleaned;
}
