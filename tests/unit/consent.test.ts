import { expect, test } from "vitest";
import { isNo, isYes, mentionsCancelling } from "@/lib/agent/consent";

test.each([
  "yes",
  "Yes!",
  "yes please",
  "ok",
  "Sure, go ahead",
  "yes, place the order",
  "confirm",
  "place it now",
  "order it please",
  "haan",
  "Haan ji, order kar do",
  "theek hai, confirm karo please",
  "kar do",
  "हाँ",
  "ठीक है, ऑर्डर कर दो",
])("%j is a yes", (text) => expect(isYes(text)).toBe(true));

test.each([
  "yes, but make it two",
  "yes and add a lassi",
  "is it spicy? yes?",
  "not yes",
  "no",
  "please",
  "",
  "order something spicy",
  "yes to the paneer one",
  "what is the delivery time?",
  "ok what else do you have",
  "y e s",
  "haan par do kar do",
  "haan aur ek lassi bhi",
  "haha",
  "do dosa kar do",
  "nahi",
  "हाँ पर दो कर दो",
])("%j is not a yes", (text) => expect(isYes(text)).toBe(false));

test("a plain no is a no, and an edit is not", () => {
  expect(["no", "No thanks", "don't order it", "cancel"].every(isNo)).toBe(true);
  expect(["nahi", "rehne do", "mat karo", "नहीं"].every(isNo)).toBe(true);
  expect(
    ["no onions", "no, the other one", "actually change the restaurant", "nahi dosa chahiye"].some(
      isNo,
    ),
  ).toBe(false);
});

test("cancelling has to be mentioned", () => {
  expect(mentionsCancelling("please cancel my order")).toBe(true);
  expect(mentionsCancelling("mera order cancel kar do")).toBe(true);
  expect(mentionsCancelling("where is my order")).toBe(false);
});
