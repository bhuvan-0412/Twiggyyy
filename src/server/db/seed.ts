import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ALLERGENS, CITIES, type City } from "../domain";
import type { Db } from "./index";
import { dishes, restaurants } from "./schema";

const DATASET = path.join(process.cwd(), "dataset", "raw", "twiggy_genie_v1");

const restaurantRow = z.object({
  id: z.string(), name: z.string(), city: z.enum(CITIES as [City, ...City[]]), cuisine: z.string(),
  description: z.string(), lat: z.number(), lng: z.number(), rating: z.number(),
  open_hours: z.string(), is_open: z.boolean(), price_band: z.number().int(),
});
const dishRow = z.object({
  id: z.string(), restaurant_id: z.string(), name: z.string(), veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(), spice_level: z.number().int(),
  allergens: z.array(z.enum(ALLERGENS)).nullish().transform((a) => a ?? null),
  price: z.number().int().positive(), prep_minutes: z.number().int().positive(), rating: z.number(),
});

const load = async <T>(file: string, row: z.ZodType<T>) =>
  z.array(row).parse(JSON.parse(await readFile(path.join(DATASET, file), "utf8")));

/** Loads the organisers' dataset. Safe to run again: existing rows are left alone. */
export async function seed(db: Db) {
  const [restaurantRows, dishRows] = await Promise.all([
    load("restaurants.json", restaurantRow), load("dishes.json", dishRow),
  ]);
  await db.transaction(async (tx) => {
    await tx.insert(restaurants).values(restaurantRows.map(({ open_hours, is_open, price_band, ...r }) => ({
      ...r, openHours: open_hours, isOpen: is_open, priceBand: price_band,
    }))).onConflictDoNothing();
    for (let i = 0; i < dishRows.length; i += 500) {
      await tx.insert(dishes).values(dishRows.slice(i, i + 500).map((d) => ({
        id: d.id, restaurantId: d.restaurant_id, name: d.name, vegType: d.veg_type,
        jainFriendly: d.jain_friendly, spiceLevel: d.spice_level, allergens: d.allergens,
        price: d.price, prepMinutes: d.prep_minutes, rating: d.rating,
      }))).onConflictDoNothing();
    }
  });
  return { restaurants: restaurantRows.length, dishes: dishRows.length };
}
