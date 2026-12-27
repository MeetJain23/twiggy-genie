import { expect, test } from "vitest";
import { statedBudget } from "@/lib/agent/budget";

test.each([
  ["something spicy under 300, no peanuts", 300],
  ["A dessert under ₹150", 150],
  ["dinner below Rs. 1,200 please", 1200],
  ["order something under 300 that arrives in 30 minutes", 300],
  ["my budget is 500", 500],
  ["up to 250 rupees", 250],
  ["kuch teekha 300 ke andar", 300],
  ["200 se kam mein kuch meetha", 200],
])("%j has a budget of %d", (text, amount) => expect(statedBudget(text)).toBe(amount));

test.each([
  "something that arrives within 30 minutes",
  "under 45 min please",
  "within 5 km",
  "two dishes under 150 each",
  "order 10 paneer biryanis for the office",
  "make it two",
  "biryani for 4",
])("%j has no budget", (text) => expect(statedBudget(text)).toBeUndefined());
