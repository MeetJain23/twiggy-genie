/** The seven names the dataset uses. Anything else is not tracked by Twiggy. */
export const ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

/** Keys are lower case and singular. "Nut" covers both nut groups to stay on the safe side. */
const SYNONYMS: Record<string, readonly string[]> = {
  milk: ["dairy"],
  lactose: ["dairy"],
  cheese: ["dairy"],
  paneer: ["dairy"],
  butter: ["dairy"],
  ghee: ["dairy"],
  curd: ["dairy"],
  dahi: ["dairy"],
  yogurt: ["dairy"],
  yoghurt: ["dairy"],
  cream: ["dairy"],
  "milk solid": ["dairy"],
  doodh: ["dairy"],
  makhan: ["dairy"],
  "dairy product": ["dairy"],
  wheat: ["gluten"],
  maida: ["gluten"],
  atta: ["gluten"],
  semolina: ["gluten"],
  rava: ["gluten"],
  barley: ["gluten"],
  rye: ["gluten"],
  soya: ["soy"],
  soybean: ["soy"],
  "soya bean": ["soy"],
  "soy sauce": ["soy"],
  tofu: ["soy"],
  groundnut: ["peanut"],
  "ground nut": ["peanut"],
  moongphali: ["peanut"],
  mungfali: ["peanut"],
  moongfali: ["peanut"],
  nut: ["tree_nut", "peanut"],
  "tree nut": ["tree_nut"],
  treenut: ["tree_nut"],
  "dry fruit": ["tree_nut"],
  cashew: ["tree_nut"],
  kaju: ["tree_nut"],
  almond: ["tree_nut"],
  badam: ["tree_nut"],
  walnut: ["tree_nut"],
  akhrot: ["tree_nut"],
  pistachio: ["tree_nut"],
  pista: ["tree_nut"],
  hazelnut: ["tree_nut"],
  anda: ["egg"],
  ande: ["egg"],
  prawn: ["shellfish"],
  jhinga: ["shellfish"],
  shrimp: ["shellfish"],
  crab: ["shellfish"],
  lobster: ["shellfish"],
  crustacean: ["shellfish"],
  "shell fish": ["shellfish"],
  seafood: ["shellfish", "fish"],
};

const EMPTY = new Set(["", "none", "no", "nil", "na", "n/a", "nothing"]);

const singular = (word: string) =>
  word.endsWith("ies") ? `${word.slice(0, -3)}y` : word.replace(/([^s])s$/, "$1");

/** Maps free text such as "Groundnuts" to tracked names. Unknown names are kept as given. */
export function normalizeAllergens(input: readonly string[]): string[] {
  const result = new Set<string>();
  for (const raw of input) {
    for (const part of raw.toLowerCase().split(/[,;/]|\band\b/)) {
      const text = part
        .replace(/[_-]+/g, " ")
        .replace(/\b(allergy|allergies|allergic|to|free|no)\b/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (EMPTY.has(text)) continue;
      const word = singular(text);
      const direct = ALLERGENS.find((a) => a.replace("_", " ") === word);
      for (const name of direct ? [direct] : (SYNONYMS[word] ?? [word])) result.add(name);
    }
  }
  return [...result].sort();
}

export const isTracked = (name: string): name is Allergen =>
  (ALLERGENS as readonly string[]).includes(name);

/** Words in a dish name that give an allergen away even if the data omits it. */
const NAME_HINTS: Record<string, RegExp> = {
  dairy: /\b(paneer|cheese|butter|malai|cream|dahi)\b/i,
  egg: /\b(egg|anda|omelette)\b/i,
  peanut: /\b(peanut|groundnut)s?\b/i,
  shellfish: /\b(prawn|shrimp|crab|lobster)s?\b/i,
  soy: /\b(soy|soya|tofu)\b/i,
  tree_nut: /\b(cashew|kaju|almond|badam|pista|pistachio|walnut)s?\b/i,
  fish: /\bfish\b/i,
};

export const nameSuggests = (dishName: string, allergen: string) =>
  NAME_HINTS[allergen]?.test(dishName) ?? dishName.toLowerCase().includes(allergen);
