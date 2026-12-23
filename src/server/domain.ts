export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export type VegType = "veg" | "egg" | "nonveg";

/** The allergens the dataset records. We can't check a dish for any other. */
export const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const CUISINES = [
  "South Indian", "North Indian", "Chinese", "Biryani", "Street Food", "Healthy", "Seafood", "Desserts",
] as const;

/** Used as the delivery point until the user gives an exact location. */
export const CITY_CENTRES = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
} as const;
export type City = keyof typeof CITY_CENTRES;
export const CITIES = Object.keys(CITY_CENTRES) as City[];

export const DEFAULT_BUDGET = 500;
/** Orders above this need the user to confirm twice. */
export const HIGH_VALUE_LIMIT = 2000;
export const CONFIRMATION_TTL_MS = 10 * 60_000;
export const MAX_QUANTITY = 50;

const ALLERGEN_ALIASES: Record<string, Allergen[]> = {
  peanuts: ["peanut"], groundnut: ["peanut"], groundnuts: ["peanut"],
  tree_nuts: ["tree_nut"], treenut: ["tree_nut"], cashew: ["tree_nut"], almond: ["tree_nut"],
  nut: ["peanut", "tree_nut"], nuts: ["peanut", "tree_nut"],
  milk: ["dairy"], lactose: ["dairy"], wheat: ["gluten"], soya: ["soy"], eggs: ["egg"],
  prawn: ["shellfish"], prawns: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"],
};

/** Returns null when the allergen isn't one we have data for. */
export function parseAllergen(input: string): Allergen[] | null {
  const key = input.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if ((ALLERGENS as readonly string[]).includes(key)) return [key as Allergen];
  return Object.hasOwn(ALLERGEN_ALIASES, key) ? ALLERGEN_ALIASES[key]! : null;
}

const CITY_ALIASES: Record<string, City> = {
  bangalore: "Bengaluru", bombay: "Mumbai", "new delhi": "Delhi", madras: "Chennai", poona: "Pune",
};

export function parseCity(input: string): City | null {
  const key = input.trim().toLowerCase();
  if (Object.hasOwn(CITY_ALIASES, key)) return CITY_ALIASES[key]!;
  return CITIES.find((c) => c.toLowerCase() === key) ?? null;
}
