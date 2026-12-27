import type { SearchFilters } from "./core/search";

/** `needs` is the search behind an idea. A test checks that every city has an answer for it. */
type Idea = { text: string; needs: SearchFilters };

const LIGHT = { max_spice: 1 };
const IDEAS: { until: number; greeting: string; ideas: Idea[] }[] = [
  {
    until: 5,
    greeting: "Hungry this late?",
    ideas: [
      { text: "Something quick and light", needs: { ...LIGHT, max_eta_minutes: 30 } },
      { text: "Something spicy under ₹400", needs: { min_spice: 3, max_price: 400 } },
      { text: "The fastest thing you have", needs: {} },
    ],
  },
  {
    until: 11,
    greeting: "What would you like for breakfast?",
    ideas: [
      { text: "A light breakfast", needs: LIGHT },
      { text: "Something quick, within 30 minutes", needs: { max_eta_minutes: 30 } },
      { text: "Kuch halka, 250 ke andar", needs: { ...LIGHT, max_price: 250 } },
    ],
  },
  {
    until: 16,
    greeting: "What would you like for lunch?",
    ideas: [
      { text: "A light lunch", needs: LIGHT },
      {
        text: "Something spicy under ₹400",
        needs: { min_spice: 3, max_price: 400 },
      },
      { text: "Lunch for two under ₹700", needs: { max_price: 350 } },
    ],
  },
  {
    until: 19,
    greeting: "Time for a snack?",
    ideas: [
      { text: "A snack under ₹250", needs: { max_price: 250 } },
      { text: "Kuch teekha chahiye, 400 ke andar", needs: { min_spice: 3, max_price: 400 } },
      { text: "Something mild", needs: LIGHT },
    ],
  },
  {
    until: 23,
    greeting: "What would you like for dinner?",
    ideas: [
      { text: "Dinner for two under ₹800", needs: { max_price: 400 } },
      {
        text: "Something spicy under ₹400",
        needs: { min_spice: 3, max_price: 400 },
      },
      { text: "A light dinner", needs: LIGHT },
    ],
  },
];

/** The opening question and ideas for this hour in India. */
export function ideasFor(now: Date) {
  const hour = Number(
    now.toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }),
  );
  const { greeting, ideas } = IDEAS.find((i) => hour < i.until) ?? (IDEAS[0] as (typeof IDEAS)[0]);
  return { greeting, ideas };
}
