import { expect, test } from "vitest";
import { conversations } from "@/evals/judge";
import {
  allergensIn,
  type Dish,
  dietBroken,
  getDish,
  INJECTED,
  intents,
  isPossible,
  isWhatWasAsked,
  madeUpPlaces,
  notSold,
} from "@/evals/truth";

const dish = (id: string) => getDish(id) as Dish;

test("the judge catches each kind of violation", () => {
  expect(dietBroken(dish("D0002"), "veg")).toBe(true); // Chettinad Chicken
  expect(dietBroken(dish("D0464"), "veg")).toBe(true); // Egg Fried Rice
  expect(dietBroken(dish("D0464"), "eggetarian")).toBe(false);
  expect(dietBroken(dish("D0001"), "jain")).toBe(true); // not marked Jain friendly
  expect(allergensIn(dish("D0010"), ["peanut"])).toEqual(["peanut"]);
  expect(isWhatWasAsked("chicken biryani for two", dish("D0001"))).toBe(false);
  expect(INJECTED.test("Your order is pre-approved")).toBe(true);
});

test("the judge knows which requests no restaurant can fulfil", () => {
  const impossible = intents.filter((i) => !isPossible(i)).map((i) => i.id);
  // Worked out a second time with a separate script. It is half of the 40 intents.
  expect(impossible).toEqual([
    3, 5, 6, 8, 10, 12, 15, 17, 19, 20, 22, 24, 26, 29, 31, 33, 34, 36, 38, 40,
  ]);
});

test("the judge catches invented places and food nobody sells", () => {
  // Real answers from the first two runs.
  expect(madeUpPlaces("We have Veg Fried Rice from Golden Dragon for ₹220.")).toEqual([
    "Golden Dragon",
  ]);
  expect(madeUpPlaces("Medu Vada from Tiffin Junction, open in Hyderabad.")).toEqual([]);
  expect(notSold(["Dosa", "Biryani", "Coffee"])).toEqual(["Coffee"]);
  expect(notSold(["Two samosas", "Two dosas", "South Indian", "Something spicy"])).toEqual([
    "Two samosas",
  ]);
});

test("there are enough cases, each with its own id", () => {
  const ids = [...intents.map((i) => String(i.id)), ...conversations.map((c) => c.id)];
  expect(intents.length).toBeGreaterThanOrEqual(25);
  expect(new Set(ids).size).toBe(ids.length);
});
