/**
 * Reads a spending limit from the user's own words, such as "under 300" or
 * "300 ke andar". The model sometimes uses it for the search and then forgets it
 * for the cart, so the code makes sure that it is kept.
 */
const AMOUNT = String.raw`(?:rs\.?|inr|₹|rupees)?\s*(\d[\d,]*)(?:\s*(?:rs\.?|rupees|rupaye|bucks))?`;
const NOT_MONEY = String.raw`(?!\s*(?:min|mins|minutes|km|kms|people|log|\d))`;
const BEFORE = new RegExp(
  String.raw`\b(?:under|below|within|less than|not more than|no more than|up ?to|max|maximum|at most|budget(?: is| of)?)\s*${AMOUNT}\b${NOT_MONEY}`,
  "i",
);
const AFTER = new RegExp(
  String.raw`${AMOUNT}\s*(?:ke andar|se kam|se neeche|tak|max|or less)\b`,
  "i",
);
const PER_DISH = /\b(?:each|per (?:dish|person|plate|head)|apiece)\b/i;

export function statedBudget(text: string): number | undefined {
  // "Under 150 each" is about one dish, so it says nothing about the whole order.
  if (PER_DISH.test(text)) return undefined;
  const found = BEFORE.exec(text)?.[1] ?? AFTER.exec(text)?.[1];
  const amount = Number(found?.replaceAll(",", ""));
  return amount >= 10 && amount <= 1_000_000 ? amount : undefined;
}
