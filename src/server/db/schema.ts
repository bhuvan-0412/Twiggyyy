import {
  boolean, check, doublePrecision, index, integer, json, jsonb, pgTable, primaryKey, text, timestamp, uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { UIMessage } from "ai";
import type { Allergen, City, Diet, VegType } from "../domain";

const at = (name: string) => timestamp(name, { withTimezone: true });

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Null for users created through the evaluation token endpoint. */
  email: text("email").unique(),
  passwordHash: text("password_hash"),
  name: text("name").notNull(),
  diet: text("diet").$type<Diet>().notNull(),
  allergens: text("allergens").array().$type<Allergen[]>().notNull(),
  city: text("city").$type<City>().notNull(),
  address: text("address").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  budget: integer("budget").notNull(),
  createdAt: at("created_at").notNull().defaultNow(),
}, (t) => [check("users_budget_positive", sql`${t.budget} > 0`)]);

/** Login sessions and MCP bearer tokens. Only a hash of each token is stored. */
export const tokens = pgTable("tokens", {
  hash: text("hash").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: at("expires_at").notNull(),
}, (t) => [index("tokens_user_idx").on(t.userId)]);

export const loginFailures = pgTable("login_failures", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  at: at("at").notNull(),
}, (t) => [index("login_failures_email_idx").on(t.email, t.at)]);

export const restaurants = pgTable("restaurants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  city: text("city").$type<City>().notNull(),
  cuisine: text("cuisine").notNull(),
  /** Untrusted: some descriptions contain prompt injections. Never return this from the API. */
  description: text("description").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  rating: doublePrecision("rating").notNull(),
  openHours: text("open_hours").notNull(),
  isOpen: boolean("is_open").notNull(),
  priceBand: integer("price_band").notNull(),
}, (t) => [index("restaurants_city_idx").on(t.city)]);

export const dishes = pgTable("dishes", {
  id: text("id").primaryKey(),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  name: text("name").notNull(),
  vegType: text("veg_type").$type<VegType>().notNull(),
  jainFriendly: boolean("jain_friendly").notNull(),
  spiceLevel: integer("spice_level").notNull(),
  /** Null means unknown, which is treated as unsafe for anyone with an allergy. */
  allergens: text("allergens").array(),
  price: integer("price").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  rating: doublePrecision("rating").notNull(),
}, (t) => [index("dishes_restaurant_idx").on(t.restaurantId)]);

/** One cart per user. */
export const carts = pgTable("carts", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  /** Limits the user gave for this order only, on top of their profile. Forgotten when the cart empties. */
  avoid: text("avoid").array().$type<Allergen[]>().notNull().default([]),
  orderDiet: text("order_diet").$type<Diet>(),
});

export const cartItems = pgTable("cart_items", {
  userId: uuid("user_id").notNull().references(() => carts.userId, { onDelete: "cascade" }),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  quantity: integer("quantity").notNull(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.dishId] }),
  check("cart_items_quantity_positive", sql`${t.quantity} > 0`),
]);

export type OrderLine = { dish_id: string; name: string; unit_price: number; quantity: number; line_total: number };

export const orders = pgTable("orders", {
  id: text("id").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  /** Names and prices as they were when the order was placed. */
  items: jsonb("items").$type<OrderLine[]>().notNull(),
  total: integer("total").notNull(),
  address: text("address").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  travelMinutes: integer("travel_minutes").notNull(),
  placedAt: at("placed_at").notNull(),
  cancelledAt: at("cancelled_at"),
}, (t) => [index("orders_user_idx").on(t.userId, t.placedAt)]);

/** Permission to place one specific cart, once, before it expires. */
export const confirmations = pgTable("confirmations", {
  id: text("id").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** Hash of everything the user was shown. Any change makes the confirmation useless. */
  fingerprint: text("fingerprint").notNull(),
  /** True for the first of the two confirmations needed on high-value orders. */
  needsSecond: boolean("needs_second").notNull(),
  expiresAt: at("expires_at").notNull(),
  usedAt: at("used_at"),
}, (t) => [index("confirmations_user_idx").on(t.userId)]);

/** How often someone has done something limited, per time window. */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").notNull(),
  startsAt: at("starts_at").notNull(),
  count: integer("count").notNull(),
}, (t) => [primaryKey({ columns: [t.key, t.startsAt] })]);

/** Each user's conversation with Genie. Kept on the server so the browser can't rewrite it. */
export const chats = pgTable("chats", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  messages: json("messages").$type<UIMessage[]>().notNull(),
  /** The confirmation id behind the bill shown in the last reply, waiting for the user's yes. */
  pendingConfirmation: text("pending_confirmation"),
});
