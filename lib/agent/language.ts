const HINGLISH =
  /\b(?:kuch|chahiye|chahie|mujhe|hai|hain|haan|nahi|nahin|karo|kardo|teekha|teekhi|meetha|khana|khaana|andar|aur|bhi|wala|wali|mera|meri|kya|kitna|kitni|kaise|thoda|accha|acha|achha|jaldi|sasta|garam|mangwa|mangao|bhej|lao|dikhao|batao|rupaye|zyada)\b/i;

/** Read from the latest message by code, because the model once answered English in Hindi. */
export function replyLanguage(text: string) {
  if (/\p{Script=Devanagari}/u.test(text)) return "Hindi in Devanagari script";
  return HINGLISH.test(text) ? "Hinglish in Latin script" : "English";
}
