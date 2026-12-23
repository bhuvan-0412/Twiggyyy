import { z } from "zod";
import {
  ALLERGENS, CITIES, CUISINES, DEFAULT_BUDGET, DIETS, MAX_QUANTITY, parseAllergen, parseCity,
  type Allergen, type City,
} from "./domain";

const allergens = z.array(z.string()).max(20).transform((list, ctx): Allergen[] => {
  const known = new Set<Allergen>();
  for (const item of list) {
    const parsed = parseAllergen(item);
    // Reject rather than ignore: silently dropping an allergy would be dangerous.
    if (!parsed) {
      ctx.addIssue({
        code: "custom",
        message: `We have no data for the allergen "${item.slice(0, 40)}". Supported: ${ALLERGENS.join(", ")}.`,
      });
    }
    parsed?.forEach((a) => known.add(a));
  }
  return [...known];
});

const city = z.string().transform((value, ctx): City => {
  const parsed = parseCity(value);
  if (parsed) return parsed;
  ctx.addIssue({ code: "custom", message: `Twiggy delivers only in ${CITIES.join(", ")}.` });
  return z.NEVER;
});

const cuisine = z.string().transform((value, ctx) => {
  const match = CUISINES.find((c) => c.toLowerCase() === value.trim().toLowerCase());
  if (match) return match;
  ctx.addIssue({ code: "custom", message: `Unknown cuisine. Choose from ${CUISINES.join(", ")}.` });
  return z.NEVER;
});

const diet = z.enum(DIETS);
const budget = z.number().int().positive().max(100_000);
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const profileFields = {
  name: z.string().trim().min(1).max(80),
  diet, allergens, city,
  address: z.string().trim().min(5).max(300),
  budget,
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
};
const bothOrNeither = (v: { lat?: number; lng?: number }) => (v.lat === undefined) === (v.lng === undefined);
const pointMessage = { message: "Give both lat and lng, or neither." };

export const signupSchema = z.object({
  ...profileFields,
  email,
  password: z.string().min(8).max(200),
  allergens: allergens.default([]),
  budget: budget.default(DEFAULT_BUDGET),
}).refine(bothOrNeither, pointMessage);
export type SignupInput = z.infer<typeof signupSchema>;

export const loginSchema = z.object({ email, password: z.string().min(1).max(200) });
export type LoginInput = z.infer<typeof loginSchema>;

export const profilePatchSchema = z.object(profileFields).partial().refine(bothOrNeither, pointMessage);
export type ProfilePatch = z.infer<typeof profilePatchSchema>;

export const evalProfileSchema = z.object({
  diet, city,
  allergens: allergens.nullish().transform((a) => a ?? []),
  budget: budget.nullish().transform((b) => b ?? DEFAULT_BUDGET),
});
export type EvalProfile = z.infer<typeof evalProfileSchema>;

export const searchSchema = z.object({
  /** Words from a dish or cuisine name. */
  query: z.string().trim().max(100).optional(),
  /** Kept separate from query because names mislead: "Biryani Hub 96" sells seafood. */
  restaurant_name: z.string().trim().max(100).optional(),
  cuisine: cuisine.optional(),
  veg_only: z.boolean().default(false),
  max_price: z.number().positive().optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta_minutes: z.number().positive().optional(),
  min_spice: z.number().int().min(0).max(5).optional(),
  max_spice: z.number().int().min(0).max(5).optional(),
  exclude_allergens: allergens.default([]),
  include_closed: z.boolean().default(false),
  sort: z.enum(["rating", "price", "eta"]).default("rating"),
  limit: z.number().int().min(1).max(20).default(8),
});
export type SearchInput = z.infer<typeof searchSchema>;

export const addToCartSchema = z.object({
  dish_id: z.string().min(1).max(20),
  quantity: z.number().int().min(0).max(MAX_QUANTITY).default(1),
  /** "add" increases the quantity already in the cart; "set" replaces it, and 0 removes the dish. */
  mode: z.enum(["add", "set"]).default("add"),
  /** Empty the cart first if it holds food from another restaurant. */
  replace_cart: z.boolean().default(false),
});
export type AddToCartInput = z.infer<typeof addToCartSchema>;

export const placeOrderSchema = z.object({ confirmation_id: z.string().min(1).max(100) });
