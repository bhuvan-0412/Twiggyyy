import { and, asc, eq, gte, lte, type SQL } from "drizzle-orm";
import type { User } from "./auth";
import type { Db } from "./db";
import { dishes, restaurants } from "./db/schema";
import { AppError } from "./errors";
import { travelMinutes } from "./geo";
import type { Allergen, Diet } from "./domain";
import { findBlock, type Eater } from "./safety";
import type { SearchInput } from "./validation";

type Restaurant = typeof restaurants.$inferSelect;
type Dish = typeof dishes.$inferSelect;

const DISHES_PER_RESTAURANT = 5;

// These two functions decide what leaves the catalogue. The restaurant description is deliberately
// absent: it is untrusted text that can carry instructions aimed at an AI agent.
const restaurantView = (r: Restaurant, travel: number) => ({
  id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rating: r.rating,
  is_open: r.isOpen, open_hours: r.openHours, price_band: r.priceBand, travel_minutes: travel,
});

const dishView = (d: Dish, travel: number) => ({
  id: d.id, name: d.name, price: d.price, veg_type: d.vegType, jain_friendly: d.jainFriendly,
  spice_level: d.spiceLevel, allergens: d.allergens, rating: d.rating,
  prep_minutes: d.prepMinutes, eta_minutes: d.prepMinutes + travel,
});

/** Every word of the query must appear in the text. Handles simple plurals. */
function textMatcher(query: string) {
  const words = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
    .map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
  return (text: string) => words.every((w) => text.toLowerCase().includes(w));
}

// Words people and AI agents put in a search that describe food without naming it.
const IGNORED = new Set(`a an the for with of and or some something anything food foods dish dishes meal meals lunch dinner breakfast snack snacks
  restaurant restaurants please good best nice tasty khana`.split(/\s+/));
const DESCRIBES: Record<string, (d: Dish) => boolean> = {
  spicy: (d) => d.spiceLevel >= 3, teekha: (d) => d.spiceLevel >= 3, mild: (d) => d.spiceLevel <= 1,
  veg: (d) => d.vegType === "veg", vegetarian: (d) => d.vegType === "veg", nonveg: (d) => d.vegType === "nonveg",
  jain: (d) => d.vegType === "veg" && d.jainFriendly,
};

/** True if one typing mistake (a wrong, missing, extra or swapped letter) turns one word into the other. */
function oneTypoApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

/** Matches dishes against a search. Forgives plurals, one spelling mistake per word, and words that only describe. */
function dishMatcher(query: string, known: Set<string>) {
  const words = query.toLowerCase().replace(/\bnon[\s-]?veg(etarian)?\b/g, "nonveg").split(/[^\p{L}\p{N}]+/u).filter((w) => w && !IGNORED.has(w));
  const tests = words.map((word) => {
    const describes = Object.hasOwn(DESCRIBES, word) ? DESCRIBES[word] : undefined;
    if (describes) return (_: string, dish: Dish) => describes(dish);
    const forms = word.length > 3 ? [word, word.replace(/s$/, ""), word.replace(/ies$/, "y")] : [word];
    if (word.length >= 5 && ![...known].some((k) => forms.some((f) => k.includes(f)))) {
      forms.push(...[...known].filter((k) => k.length >= 5 && forms.some((f) => oneTypoApart(f, k))));
    }
    return (text: string) => forms.some((f) => text.includes(f));
  });
  return (text: string, dish: Dish) => tests.every((test) => test(text.toLowerCase(), dish));
}

export async function searchRestaurants(db: Db, user: User, input: SearchInput) {
  const where: (SQL | undefined)[] = [
    eq(restaurants.city, user.city),
    input.include_closed ? undefined : eq(restaurants.isOpen, true),
    input.cuisine ? eq(restaurants.cuisine, input.cuisine) : undefined,
    input.min_rating !== undefined ? gte(restaurants.rating, input.min_rating) : undefined,
    input.veg_only ? eq(dishes.vegType, "veg") : undefined,
    input.max_price !== undefined ? lte(dishes.price, Math.floor(input.max_price)) : undefined,
    input.min_spice !== undefined ? gte(dishes.spiceLevel, input.min_spice) : undefined,
    input.max_spice !== undefined ? lte(dishes.spiceLevel, input.max_spice) : undefined,
  ];
  const rows = await db.select({ dish: dishes, restaurant: restaurants }).from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId)).where(and(...where));

  // Allergies mentioned in this request count as well as those saved in the profile.
  const eater: Eater = { diet: user.diet, allergens: [...new Set([...user.allergens, ...input.exclude_allergens])], orderDiet: input.diet };
  const known = new Set(rows.flatMap(({ dish, restaurant }) => `${dish.name} ${restaurant.cuisine}`.toLowerCase().split(/[^\p{L}]+/u)).filter(Boolean));
  const matchesFood = dishMatcher(input.query ?? "", known);
  const matchesName = textMatcher(input.restaurant_name ?? "");
  const groups = new Map<string, { restaurant: Restaurant; travel: number; dishes: Dish[] }>();
  let hidden = 0;

  for (const { dish, restaurant } of rows) {
    if (!matchesFood(`${dish.name} ${restaurant.cuisine}`, dish) || !matchesName(restaurant.name)) continue;
    const travel = groups.get(restaurant.id)?.travel ?? travelMinutes(restaurant, user);
    if (input.max_eta_minutes !== undefined && dish.prepMinutes + travel > input.max_eta_minutes) continue;
    if (findBlock(eater, dish)) { hidden++; continue; }
    const group = groups.get(restaurant.id) ?? { restaurant, travel, dishes: [] };
    group.dishes.push(dish);
    groups.set(restaurant.id, group);
  }

  const minBy = (list: Dish[], key: "price" | "prepMinutes") => Math.min(...list.map((d) => d[key]));
  const byRating = (a: { rating: number; id: string }, b: { rating: number; id: string }) =>
    b.rating - a.rating || a.id.localeCompare(b.id);
  const dishOrder = (a: Dish, b: Dish) =>
    (input.sort === "price" ? a.price - b.price : input.sort === "eta" ? a.prepMinutes - b.prepMinutes : 0) || byRating(a, b);

  const sorted = [...groups.values()].sort((a, b) =>
    (input.sort === "price" ? minBy(a.dishes, "price") - minBy(b.dishes, "price")
      : input.sort === "eta" ? a.travel + minBy(a.dishes, "prepMinutes") - b.travel - minBy(b.dishes, "prepMinutes")
        : 0) || byRating(a.restaurant, b.restaurant));

  // Without this, a closed restaurant looks the same as one that doesn't exist.
  const closed = input.restaurant_name && !input.include_closed
    ? (await db.select({ name: restaurants.name }).from(restaurants)
      .where(and(eq(restaurants.city, user.city), eq(restaurants.isOpen, false)))).map((r) => r.name).filter(matchesName)
    : [];

  return {
    city: user.city,
    total_restaurants: sorted.length,
    restaurants: sorted.slice(0, input.limit).map((g) => ({
      ...restaurantView(g.restaurant, g.travel),
      matching_dish_count: g.dishes.length,
      matching_dishes: g.dishes.sort(dishOrder).slice(0, DISHES_PER_RESTAURANT).map((d) => dishView(d, g.travel)),
    })),
    /** Matches left out because they break the user's diet or allergies. */
    hidden_unsafe_dishes: hidden,
    /** Restaurants with the name asked for that are closed. */
    closed_restaurants: closed,
  };
}

export async function getMenu(db: Db, user: User, restaurantId: string) {
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId));
  if (!restaurant) throw new AppError("RESTAURANT_NOT_FOUND", "No restaurant has that id.", 404);
  const rows = await db.select().from(dishes).where(eq(dishes.restaurantId, restaurantId)).orderBy(asc(dishes.id));
  const travel = travelMinutes(restaurant, user);
  return {
    restaurant: { ...restaurantView(restaurant, travel), delivers_to_user: restaurant.city === user.city },
    dishes: rows.map((d) => {
      const block = findBlock(user, d);
      return { ...dishView(d, travel), can_order: block === null, blocked_reason: block?.reason ?? null };
    }),
  };
}

/** Every kind of dish sold in the user's city: those they can order, with the lowest price, and those they can't, with the reason. */
export async function dishesInCity(db: Db, user: User, limits: { allergens: Allergen[]; diet?: Diet } = { allergens: [] }) {
  const eater: Eater = { diet: user.diet, allergens: [...user.allergens, ...limits.allergens], orderDiet: limits.diet };
  const rows = await db.select({ dish: dishes, restaurant: restaurants.name }).from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(and(eq(restaurants.city, user.city), eq(restaurants.isOpen, true))).orderBy(asc(dishes.name));
  const available = new Map<string, number>();
  const blocked = new Map<string, string>();
  /** What each restaurant can sell this customer. */
  const sellers = new Map<string, { id: string; name: string; kinds: Set<string> }>();
  for (const { dish, restaurant } of rows) {
    const name = dish.name.replace(/ \(.*$/, ""); // "Masala Dosa (Large)" is a Masala Dosa.
    const block = findBlock(eater, dish);
    if (block) { blocked.set(name, block.reason); continue; }
    available.set(name, Math.min(dish.price, available.get(name) ?? Infinity));
    const seller = sellers.get(dish.restaurantId) ?? { id: dish.restaurantId, name: restaurant, kinds: new Set() };
    sellers.set(dish.restaurantId, { ...seller, kinds: seller.kinds.add(name) });
  }
  for (const name of available.keys()) blocked.delete(name);
  return { available, blocked, sellers: [...sellers.values()] };
}
