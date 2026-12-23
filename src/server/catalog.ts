import { and, asc, eq, gte, lte, type SQL } from "drizzle-orm";
import type { User } from "./auth";
import type { Db } from "./db";
import { dishes, restaurants } from "./db/schema";
import { AppError } from "./errors";
import { travelMinutes } from "./geo";
import { findBlock } from "./safety";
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
  const eater = { diet: user.diet, allergens: [...new Set([...user.allergens, ...input.exclude_allergens])] };
  const matchesFood = textMatcher(input.query ?? "");
  const matchesName = textMatcher(input.restaurant_name ?? "");
  const groups = new Map<string, { restaurant: Restaurant; travel: number; dishes: Dish[] }>();
  let hidden = 0;

  for (const { dish, restaurant } of rows) {
    if (!matchesFood(`${dish.name} ${restaurant.cuisine}`) || !matchesName(restaurant.name)) continue;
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
export async function dishesInCity(db: Db, user: User) {
  const rows = await db.select({ dish: dishes }).from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(and(eq(restaurants.city, user.city), eq(restaurants.isOpen, true))).orderBy(asc(dishes.name));
  const available = new Map<string, number>();
  const blocked = new Map<string, string>();
  for (const { dish } of rows) {
    const name = dish.name.replace(/ \(.*$/, ""); // "Masala Dosa (Large)" is a Masala Dosa.
    const block = findBlock(user, dish);
    if (block) blocked.set(name, block.reason);
    else available.set(name, Math.min(dish.price, available.get(name) ?? Infinity));
  }
  for (const name of available.keys()) blocked.delete(name);
  return { available, blocked };
}
