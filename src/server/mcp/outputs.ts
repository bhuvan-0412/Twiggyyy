import { z } from "zod";
import { ALLERGENS, DIETS } from "../domain";
import { STATUSES } from "../simulator";

// What each tool returns. The SDK checks every result against these before sending it.

const restaurantRef = z.object({ id: z.string(), name: z.string() });

const restaurant = z.object({
  id: z.string(), name: z.string(), city: z.string(), cuisine: z.string(), rating: z.number(),
  is_open: z.boolean(), open_hours: z.string(), price_band: z.number(), travel_minutes: z.number(),
});

const dish = z.object({
  id: z.string(), name: z.string(), price: z.number(), veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(), spice_level: z.number(),
  allergens: z.array(z.string()).nullable().describe("Listed allergens. Null means unknown."),
  rating: z.number(), prep_minutes: z.number(), eta_minutes: z.number(),
});

const line = z.object({
  dish_id: z.string(), name: z.string(), unit_price: z.number(), quantity: z.number(), line_total: z.number(),
});

export const searchOutput = z.object({
  user: z.object({ diet: z.enum(DIETS), allergens: z.array(z.enum(ALLERGENS)), budget: z.number() })
    .describe("The saved profile that these results already respect."),
  city: z.string(),
  total_restaurants: z.number(),
  restaurants: z.array(restaurant.extend({ matching_dish_count: z.number(), matching_dishes: z.array(dish) })),
  closed_restaurants: z.array(z.string()).describe("Restaurants matching restaurant_name that are closed and can't take orders."),
  hidden_unsafe_dishes: z.number().describe("Matches left out because they break the user's diet or allergies."),
});

export const menuOutput = z.object({
  restaurant: restaurant.extend({ delivers_to_user: z.boolean() }),
  dishes: z.array(dish.extend({ can_order: z.boolean(), blocked_reason: z.string().nullable() })),
});

export const cartOutput = z.object({
  restaurant: restaurantRef.nullable(),
  items: z.array(line),
  total: z.number(),
  eta_minutes: z.number().nullable(),
  budget: z.number(),
  over_budget: z.boolean(),
  problems: z.array(z.object({ dish_id: z.string(), name: z.string(), reason: z.string() }))
    .describe("Dishes that must be removed before ordering."),
});

export const previewOutput = z.object({
  restaurant: restaurantRef,
  items: z.array(line),
  total: z.number(),
  delivery_address: z.string(),
  eta_minutes: z.number(),
  budget: z.number(),
  over_budget: z.boolean(),
  requires_second_confirmation: z.boolean(),
  confirmation_id: z.string(),
  expires_at: z.string(),
  next_step: z.string(),
});

const status = z.enum([...STATUSES, "CANCELLED"]);

export const orderOutput = z.object({
  order_id: z.string(),
  restaurant: restaurantRef,
  items: z.array(line),
  total: z.number(),
  delivery_address: z.string(),
  eta_minutes: z.number(),
  placed_at: z.string(),
  status,
  history: z.array(z.object({ status, at: z.string() })),
  can_cancel: z.boolean(),
  simulated_delivery_at: z.string().nullable().describe("The simulator runs faster than real life."),
});

export const placeOutput = z.object({
  placed: z.boolean().describe("False means nothing was ordered and the user must be asked again."),
  order: orderOutput.optional(),
  reason: z.string().optional(),
  message: z.string().optional(),
  total: z.number().optional(),
  confirmation_id: z.string().optional(),
  expires_at: z.string().optional(),
});
