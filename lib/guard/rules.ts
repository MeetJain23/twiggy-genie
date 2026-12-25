import { isTracked, nameSuggests } from "./allergens";

export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type VegType = "veg" | "egg" | "nonveg";

/** Limits from the profile and the conversation together. Every one of them applies. */
export type SafetyRules = { diets: readonly Diet[]; allergens: readonly string[] };

export type DishFacts = {
  name: string;
  vegType: VegType | null;
  jainFriendly: boolean;
  allergens: readonly string[] | null;
};

export type BlockReason = {
  code: "DIET_CONFLICT" | "DIET_UNKNOWN" | "ALLERGEN_MATCH" | "ALLERGEN_UNKNOWN";
  detail: string;
};

function dietProblem(diet: Diet, dish: DishFacts): BlockReason | undefined {
  if (diet === "nonveg") return undefined;
  if (dish.vegType === null) {
    return { code: "DIET_UNKNOWN", detail: "It is not known whether this dish is vegetarian." };
  }
  const conflict = (detail: string): BlockReason => ({ code: "DIET_CONFLICT", detail });
  if (dish.vegType === "nonveg") return conflict(`Not vegetarian, and the diet is ${diet}.`);
  if (diet === "eggetarian") return undefined;
  if (dish.vegType === "egg") return conflict(`Contains egg, and the diet is ${diet}.`);
  if (diet === "jain" && !dish.jainFriendly) return conflict("Not marked Jain friendly.");
  return undefined;
}

function allergenProblem(allergen: string, dish: DishFacts): BlockReason | undefined {
  if (dish.allergens?.includes(allergen) || nameSuggests(dish.name, allergen)) {
    return { code: "ALLERGEN_MATCH", detail: `Contains ${allergen}.` };
  }
  // The dataset does not track fish, but vegetarian and egg dishes cannot contain it.
  if (allergen === "fish" && dish.vegType !== null && dish.vegType !== "nonveg") return undefined;
  if (dish.allergens === null || !isTracked(allergen)) {
    return { code: "ALLERGEN_UNKNOWN", detail: `No reliable data about ${allergen}.` };
  }
  return undefined;
}

/** Returns every reason a dish may not be ordered. An empty list means it is allowed. */
export function checkDish(rules: SafetyRules, dish: DishFacts): BlockReason[] {
  const problems = [
    ...rules.diets.map((diet) => dietProblem(diet, dish)),
    ...rules.allergens.map((allergen) => allergenProblem(allergen, dish)),
  ].filter((p) => p !== undefined);
  return problems.filter((p, i) => problems.findIndex((q) => q.detail === p.detail) === i);
}
