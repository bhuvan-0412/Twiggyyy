import { and, asc, eq } from "drizzle-orm";
import type { User } from "./auth";
import type { Db } from "./db";
import { cartItems, carts, dishes, restaurants, type OrderLine } from "./db/schema";
import { MAX_QUANTITY } from "./domain";
import { AppError } from "./errors";
import { travelMinutes } from "./geo";
import type { Allergen, Diet } from "./domain";
import { assertSafe, findBlock, type Eater } from "./safety";
import type { AddToCartInput } from "./validation";

type Restaurant = typeof restaurants.$inferSelect;
const EMPTY = { restaurantId: null, avoid: [], orderDiet: null };

export function assertCanDeliver(user: User, restaurant: Restaurant) {
  if (!restaurant.isOpen) {
    throw new AppError("RESTAURANT_CLOSED", `${restaurant.name} is closed and can't take orders.`, 409);
  }
  if (restaurant.city !== user.city) {
    throw new AppError("OUT_OF_DELIVERY_AREA",
      `${restaurant.name} is in ${restaurant.city} and can't deliver to ${user.city}.`, 409);
  }
}

/** Creates the cart if needed and locks it, so two requests can't change it at the same moment. */
export async function lockCart(tx: Db, userId: string) {
  await tx.insert(carts).values({ userId }).onConflictDoNothing();
  const [cart] = await tx.select().from(carts).where(eq(carts.userId, userId)).for("update");
  return cart!;
}

type OrderLimits = { allergens: Allergen[]; diet?: Diet | null };

/** The user's profile plus any limits given for this order. */
const eaterFor = (user: User, cart: { avoid: Allergen[]; orderDiet: Diet | null }, extra?: OrderLimits): Eater => ({
  diet: user.diet,
  allergens: [...new Set([...user.allergens, ...cart.avoid, ...(extra?.allergens ?? [])])],
  orderDiet: extra?.diet ?? cart.orderDiet,
});

export async function loadCart(db: Db, user: User) {
  const rows = await db.select({ quantity: cartItems.quantity, dish: dishes, restaurant: restaurants, cart: carts }).from(cartItems)
    .innerJoin(carts, eq(carts.userId, cartItems.userId))
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(eq(cartItems.userId, user.id)).orderBy(asc(dishes.id));
  const restaurant = rows[0]?.restaurant;
  if (!restaurant) return null;
  const lines: OrderLine[] = rows.map(({ dish, quantity }) => ({
    dish_id: dish.id, name: dish.name, unit_price: dish.price, quantity, line_total: dish.price * quantity,
  }));
  return {
    restaurant, lines,
    eater: eaterFor(user, rows[0]!.cart),
    dishes: rows.map((r) => r.dish),
    total: lines.reduce((sum, line) => sum + line.line_total, 0),
    // Dishes are cooked at the same time, so the slowest one sets the pace.
    prepMinutes: Math.max(...rows.map((r) => r.dish.prepMinutes)),
    travelMinutes: travelMinutes(restaurant, user),
  };
}
export type LoadedCart = NonNullable<Awaited<ReturnType<typeof loadCart>>>;

export async function viewCart(db: Db, user: User) {
  const cart = await loadCart(db, user);
  if (!cart) return { restaurant: null, items: [], total: 0, eta_minutes: null, budget: user.budget, over_budget: false, problems: [] };
  return {
    restaurant: { id: cart.restaurant.id, name: cart.restaurant.name },
    items: cart.lines,
    total: cart.total,
    eta_minutes: cart.prepMinutes + cart.travelMinutes,
    budget: user.budget,
    over_budget: cart.total > user.budget,
    /** Dishes that became unsafe after the user changed their profile or gave a new limit. They must be removed before ordering. */
    problems: cart.dishes.flatMap((d) => {
      const block = findBlock(cart.eater, d);
      return block ? [{ dish_id: d.id, name: d.name, reason: block.reason }] : [];
    }),
  };
}

/** Applies limits given in the chat to food that is already in the cart. */
export async function limitCart(db: Db, user: User, limits: OrderLimits) {
  await db.transaction(async (tx) => {
    const cart = await lockCart(tx, user.id);
    if (!cart.restaurantId) return;
    await tx.update(carts).set({
      avoid: [...new Set([...cart.avoid, ...limits.allergens])], orderDiet: limits.diet ?? cart.orderDiet,
    }).where(eq(carts.userId, user.id));
  });
}

export async function addToCart(db: Db, user: User, input: AddToCartInput) {
  await db.transaction(async (tx) => {
    const cart = await lockCart(tx, user.id);
    const item = and(eq(cartItems.userId, user.id), eq(cartItems.dishId, input.dish_id));
    const [existing] = await tx.select().from(cartItems).where(item);

    // Removing is always allowed, even when the dish or restaurant is no longer available.
    if (input.quantity === 0) {
      if (input.mode === "add") throw new AppError("BAD_QUANTITY", 'To remove a dish, use mode "set" with quantity 0.');
      if (!existing) throw new AppError("NOT_IN_CART", "That dish isn't in the cart.", 404);
      await tx.delete(cartItems).where(item);
      const [left] = await tx.select().from(cartItems).where(eq(cartItems.userId, user.id)).limit(1);
      if (!left) await tx.update(carts).set(EMPTY).where(eq(carts.userId, user.id));
      return;
    }

    const [row] = await tx.select({ dish: dishes, restaurant: restaurants }).from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId)).where(eq(dishes.id, input.dish_id));
    if (!row) throw new AppError("DISH_NOT_FOUND", "No dish has that id.", 404);
    const limits = { allergens: input.exclude_allergens, diet: input.diet };
    const eater = eaterFor(user, cart, limits);
    assertSafe(eater, row.dish);
    assertCanDeliver(user, row.restaurant);

    let current = existing?.quantity ?? 0;
    if (cart.restaurantId && cart.restaurantId !== row.restaurant.id) {
      if (!input.replace_cart) {
        throw new AppError("DIFFERENT_RESTAURANT",
          "The cart holds food from another restaurant. Ask the user, then retry with replace_cart to start a new cart.", 409);
      }
      await tx.delete(cartItems).where(eq(cartItems.userId, user.id));
      current = 0;
    }

    const quantity = input.mode === "add" ? current + input.quantity : input.quantity;
    if (quantity > MAX_QUANTITY) throw new AppError("BAD_QUANTITY", `The limit is ${MAX_QUANTITY} of each dish.`);
    await tx.update(carts).set({
      restaurantId: row.restaurant.id, avoid: [...new Set([...cart.avoid, ...limits.allergens])], orderDiet: eater.orderDiet,
    }).where(eq(carts.userId, user.id));
    await tx.insert(cartItems).values({ userId: user.id, dishId: row.dish.id, quantity })
      .onConflictDoUpdate({ target: [cartItems.userId, cartItems.dishId], set: { quantity } });

    // Throwing here undoes the change.
    const { total } = (await loadCart(tx, user))!;
    if (input.max_total !== undefined && total > input.max_total && quantity > current) {
      throw new AppError("OVER_PRICE_LIMIT",
        `Not added: the cart would be ₹${total}, above the limit of ₹${input.max_total}. Choose something cheaper, or remove another dish first.`, 409);
    }
  });
  return viewCart(db, user);
}

export async function clearCart(db: Db, userId: string) {
  await db.delete(cartItems).where(eq(cartItems.userId, userId));
  await db.update(carts).set(EMPTY).where(eq(carts.userId, userId));
}
