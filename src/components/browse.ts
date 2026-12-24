import { eq } from "drizzle-orm";
import type { User } from "@/server/auth";
import type { Db } from "@/server/db";
import { dishes, restaurants } from "@/server/db/schema";
import { travelMinutes } from "@/server/geo";
import { findBlock } from "@/server/safety";

export type RestaurantCard = {
  id: string; name: string; cuisine: string; rating: number; isOpen: boolean; hours: string;
  /** The fastest and cheapest thing this customer can order here. */
  minutes: number; from: number;
  /** Each kind of dish they can order here, with its lowest price. Best rated first. */
  dishes: { name: string; price: number }[];
  /** The dish on the card's photo. Chosen so that neighbours look different. */
  cover: string;
};

/** Every restaurant in the customer's city that sells something they can eat, open ones and best rated first. Runs on the server. */
export async function restaurantCards(db: Db, user: User): Promise<RestaurantCard[]> {
  const rows = await db.select({ dish: dishes, r: restaurants }).from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId)).where(eq(restaurants.city, user.city));
  const cards = new Map<string, RestaurantCard>();
  for (const { dish, r } of rows.sort((a, b) => b.dish.rating - a.dish.rating || a.dish.id.localeCompare(b.dish.id))) {
    if (findBlock(user, dish)) continue;
    const name = dish.name.replace(/ \(.*$/, "");
    const minutes = dish.prepMinutes + travelMinutes(r, user);
    const card = cards.get(r.id) ?? { id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating, isOpen: r.isOpen, hours: r.openHours, minutes, from: dish.price, dishes: [], cover: name };
    card.minutes = Math.min(card.minutes, minutes);
    card.from = Math.min(card.from, dish.price);
    const same = card.dishes.find((d) => d.name === name);
    if (same) same.price = Math.min(same.price, dish.price); else card.dishes.push({ name, price: dish.price });
    cards.set(r.id, card);
  }
  const sorted = [...cards.values()].sort((a, b) => Number(b.isOpen) - Number(a.isOpen) || b.rating - a.rating || a.id.localeCompare(b.id));
  const used = new Map<string, number>();
  const times = (d: { name: string }) => used.get(d.name) ?? 0;
  for (const card of sorted) {
    card.cover = card.dishes.reduce((best, d) => (times(d) < times(best) ? d : best)).name;
    used.set(card.cover, times({ name: card.cover }) + 1);
  }
  return sorted;
}
