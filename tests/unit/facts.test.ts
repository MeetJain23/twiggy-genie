import { expect, test } from "vitest";
import { Facts, onlyFacts } from "@/lib/agent/facts";

const facts = new Facts();
facts.learn("order 10 paneer biryanis under ₹1,200");
facts.learn({ name: "Sweet Corner 85", dishes: [{ dish_id: "D0004", name: "Dosa", price: 272 }] });

test.each([
  "I chose the Dosa from Sweet Corner 85 for ₹272.",
  "Two of them cost ₹544.",
  "It is 272 rupees, below your Rs. 1,200.",
  "Yeh 272 rupaye ka hai.",
  "It arrives in 19 minutes.",
  "Biryani is not available right now.",
])("lets through: %s", (text) => expect(facts.supports(text)).toBe(true));

test.each([
  // The real answer from eval run 1. None of these restaurants exist.
  "We have Veg Fried Rice from Golden Dragon for ₹220 and Masala Dosa from Annapurna for ₹120.",
  "Try the Masala Dosa from Annapurna.",
  "The Dosa costs ₹120.",
  "The Dosa costs Rs. 120.",
  "The Dosa from Sweet Corner 86 is good.",
  "Dosa sirf 120 rupaye ka hai.",
])("holds back: %s", (text) => expect(facts.supports(text)).toBe(false));

test("notes meant for the model are not shown", () => {
  const out: string[] = [];
  const text = onlyFacts(facts, (s) => out.push(s));
  text.add("Two dosas it is.\n\n[Order summary shown, total ₹544. Waiting for");
  text.add(" a yes.] Enjoy.");
  text.flush();
  expect(out.join("").replace(/\s+/g, " ").trim()).toBe("Two dosas it is. Enjoy.");
});

test("streams true sentences and stops at the first invented one", () => {
  const out: string[] = [];
  const text = onlyFacts(facts, (s) => out.push(s));
  for (const piece of [
    "No biryani",
    " here. Dosa is Rs",
    ". 272. But Golden Rice is ",
    "₹99. ",
    "Bye.",
  ])
    text.add(piece);
  text.flush();
  expect(out.join("")).toBe("No biryani here. Dosa is Rs. 272. ");
  expect(text.stopped).toBe(true);
});
