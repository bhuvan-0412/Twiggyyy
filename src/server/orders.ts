import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import type { User } from "./auth";
import { assertCanDeliver, clearCart, loadCart, lockCart, type LoadedCart } from "./cart";
import type { Db } from "./db";
import { confirmations, orders, restaurants, users } from "./db/schema";
import { CONFIRMATION_TTL_MS, HIGH_VALUE_LIMIT } from "./domain";
import { AppError } from "./errors";
import { assertSafe } from "./safety";
import { simulate } from "./simulator";

const newId = (prefix: string) => `${prefix}_${randomBytes(12).toString("base64url")}`;

/** Changes whenever anything the user agreed to changes: dishes, quantities, prices or address. */
const fingerprint = (user: User, cart: LoadedCart) =>
  createHash("sha256").update(JSON.stringify([cart.restaurant.id, cart.lines, cart.total, user.address])).digest("hex");

/** Runs every rule again. Profiles and restaurants can change after a dish enters the cart. */
async function checkedCart(db: Db, user: User) {
  const cart = await loadCart(db, user);
  if (!cart) throw new AppError("CART_EMPTY", "The cart is empty.", 409);
  assertCanDeliver(user, cart.restaurant);
  cart.dishes.forEach((dish) => assertSafe(cart.eater, dish));
  return cart;
}

async function createConfirmation(db: Db, userId: string, print: string, needsSecond: boolean, now: Date) {
  // Only the latest preview can be used.
  await db.delete(confirmations).where(and(eq(confirmations.userId, userId), isNull(confirmations.usedAt)));
  const id = newId("conf");
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);
  await db.insert(confirmations).values({ id, userId, fingerprint: print, needsSecond, expiresAt });
  return { confirmation_id: id, expires_at: expiresAt.toISOString() };
}

/** Reads the profile under the cart lock, so the rules always use the user's latest details. */
async function lockCurrent(tx: Db, userId: string) {
  await lockCart(tx, userId);
  const [user] = await tx.select().from(users).where(eq(users.id, userId)).for("share");
  return user!;
}

export async function previewOrder(db: Db, userId: string, now = new Date()) {
  return db.transaction(async (tx) => {
    const user = await lockCurrent(tx, userId);
    const cart = await checkedCart(tx, user);
    const highValue = cart.total > HIGH_VALUE_LIMIT;
    return {
      restaurant: { id: cart.restaurant.id, name: cart.restaurant.name },
      items: cart.lines,
      total: cart.total,
      delivery_address: user.address,
      eta_minutes: cart.prepMinutes + cart.travelMinutes,
      budget: user.budget,
      over_budget: cart.total > user.budget,
      requires_second_confirmation: highValue,
      ...(await createConfirmation(tx, userId, fingerprint(user, cart), highValue, now)),
    };
  });
}

export async function placeOrder(db: Db, userId: string, confirmationId: string, now = new Date()) {
  return db.transaction(async (tx) => {
    const user = await lockCurrent(tx, userId);
    const invalid = () => new AppError("CONFIRMATION_INVALID",
      "This confirmation id isn't valid. Call preview_order, show the user the result and wait for their yes.", 409);

    const [found] = await tx.select().from(confirmations)
      .where(and(eq(confirmations.id, confirmationId), eq(confirmations.userId, userId)));
    if (!found) throw invalid();
    if (found.usedAt) throw new AppError("CONFIRMATION_USED", "This confirmation id has already been used.", 409);

    const cart = await checkedCart(tx, user);
    const print = fingerprint(user, cart);
    if (found.fingerprint !== print) {
      throw new AppError("CART_CHANGED", "The cart or address changed after the preview. Preview the order again.", 409);
    }

    // Claiming the id in one statement means it can never be spent twice.
    const [claimed] = await tx.update(confirmations).set({ usedAt: now })
      .where(and(eq(confirmations.id, confirmationId), isNull(confirmations.usedAt), gt(confirmations.expiresAt, now)))
      .returning();
    if (!claimed) throw new AppError("CONFIRMATION_EXPIRED", "This confirmation id has expired. Preview the order again.", 409);

    if (claimed.needsSecond) {
      return {
        placed: false as const,
        reason: "SECOND_CONFIRMATION_REQUIRED",
        message: `The order has NOT been placed. The total of ₹${cart.total} is above ₹${HIGH_VALUE_LIMIT}, so ask the user again. Only after another yes, call place_order with the new confirmation id.`,
        total: cart.total,
        ...(await createConfirmation(tx, userId, print, false, now)),
      };
    }

    const [order] = await tx.insert(orders).values({
      id: newId("ord"), userId, restaurantId: cart.restaurant.id, items: cart.lines, total: cart.total,
      address: user.address, prepMinutes: cart.prepMinutes, travelMinutes: cart.travelMinutes, placedAt: now,
    }).returning();
    await clearCart(tx, userId);
    return { placed: true as const, order: orderView(order!, cart.restaurant.name, now) };
  });
}

function orderView(order: typeof orders.$inferSelect, restaurantName: string, now: Date) {
  return {
    order_id: order.id,
    restaurant: { id: order.restaurantId, name: restaurantName },
    items: order.items,
    total: order.total,
    delivery_address: order.address,
    eta_minutes: order.prepMinutes + order.travelMinutes,
    placed_at: order.placedAt.toISOString(),
    ...simulate(order, now),
  };
}

const withRestaurant = (db: Db) => db.select({ order: orders, name: restaurants.name }).from(orders)
  .innerJoin(restaurants, eq(restaurants.id, orders.restaurantId));

export async function listOrders(db: Db, userId: string, now = new Date()) {
  const rows = await withRestaurant(db).where(eq(orders.userId, userId)).orderBy(desc(orders.placedAt)).limit(20);
  return rows.map((r) => orderView(r.order, r.name, now));
}

export async function trackOrder(db: Db, userId: string, orderId: string, now = new Date()) {
  const [row] = await withRestaurant(db).where(and(eq(orders.id, orderId), eq(orders.userId, userId)));
  // Another user's order looks the same as one that doesn't exist.
  if (!row) throw new AppError("ORDER_NOT_FOUND", "You have no order with that id.", 404);
  return orderView(row.order, row.name, now);
}

export async function cancelOrder(db: Db, userId: string, orderId: string, now = new Date()) {
  const current = await trackOrder(db, userId, orderId, now);
  if (current.status === "CANCELLED") return current;
  if (!current.can_cancel) {
    throw new AppError("TOO_LATE_TO_CANCEL",
      `The order is ${current.status}. Orders can be cancelled only before the restaurant starts preparing them.`, 409);
  }
  await db.update(orders).set({ cancelledAt: now })
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId), isNull(orders.cancelledAt)));
  return trackOrder(db, userId, orderId, now);
}
