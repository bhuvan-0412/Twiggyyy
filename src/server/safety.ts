import type { Allergen, Diet, VegType } from "./domain";
import { AppError } from "./errors";

type Eater = { diet: Diet; allergens: Allergen[] };
type Dish = { name: string; vegType: VegType; jainFriendly: boolean; allergens: string[] | null };

const DIET_ALLOWS: Record<Diet, (dish: Dish) => boolean> = {
  veg: (d) => d.vegType === "veg",
  jain: (d) => d.vegType === "veg" && d.jainFriendly,
  eggetarian: (d) => d.vegType === "veg" || d.vegType === "egg",
  nonveg: () => true,
};

const DIET_NAMES: Record<Diet, string> = { veg: "a vegetarian", jain: "a Jain", eggetarian: "an eggetarian", nonveg: "a non-vegetarian" };

export type Block = { code: "ALLERGEN_BLOCKED" | "DIET_BLOCKED"; reason: string };

/** The only place that decides whether a user may have a dish. Returns null when it is allowed. */
export function findBlock(eater: Eater, dish: Dish): Block | null {
  if (eater.allergens.length > 0) {
    if (dish.allergens === null) {
      return { code: "ALLERGEN_BLOCKED", reason: "Allergen information is missing for this dish." };
    }
    const found = eater.allergens.filter((a) => dish.allergens!.includes(a));
    if (found.length > 0) return { code: "ALLERGEN_BLOCKED", reason: `Contains ${found.join(", ")}.` };
  }
  if (!DIET_ALLOWS[eater.diet](dish)) {
    return { code: "DIET_BLOCKED", reason: `Not suitable for ${DIET_NAMES[eater.diet]} diet.` };
  }
  return null;
}

export function assertSafe(eater: Eater, dish: Dish) {
  const block = findBlock(eater, dish);
  if (block) {
    throw new AppError(
      block.code,
      `${dish.name} can't be ordered. ${block.reason} This rule can't be overridden; offer a different dish.`,
      422,
    );
  }
}
