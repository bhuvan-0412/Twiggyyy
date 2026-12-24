import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { restaurantCards } from "@/components/browse";
import { createEvalUser, logIn, publicProfile, signUp, updateProfile, userForToken } from "@/server/auth";
import { addToCart, viewCart } from "@/server/cart";
import { getMenu, searchRestaurants } from "@/server/catalog";
import { createLocalDb, type Db } from "@/server/db";
import { cartItems, carts, dishes, restaurants, users } from "@/server/db/schema";
import { useLimit } from "@/server/rate-limit";
import { cancelOrder, listOrders, placeOrder, previewOrder, trackOrder } from "@/server/orders";
import { addToCartSchema, evalProfileSchema, searchSchema, signupSchema } from "@/server/validation";

let db: Db;
beforeAll(async () => { db = await createLocalDb(); });

const makeUser = async (profile: object = {}) =>
  (await createEvalUser(db, evalProfileSchema.parse({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500, ...profile }))).user;
type User = Awaited<ReturnType<typeof makeUser>>;
const add = (user: User, dish_id: string, rest: object = {}) => addToCart(db, user, addToCartSchema.parse({ dish_id, ...rest }));
const search = (user: User, input: object = {}) => searchRestaurants(db, user, searchSchema.parse(input));
const fails = (promise: Promise<unknown>, code: string) => expect(promise).rejects.toMatchObject({ code });
const later = (ms: number) => new Date(Date.now() + ms);

describe("dataset", () => {
  it("loads everything", async () => {
    expect(await db.$count(restaurants)).toBe(120);
    expect(await db.$count(dishes)).toBe(3000);
  });
});

describe("restaurant cards on the start screen", () => {
  it("shows only food the customer can order, with true prices and times", async () => {
    const user = await makeUser({ diet: "veg", allergens: ["peanut", "dairy"] });
    const cards = await restaurantCards(db, user);
    expect(cards.length).toBeGreaterThan(5);
    for (const card of cards) {
      const menu = await getMenu(db, user, card.id);
      const can = menu.dishes.filter((d) => d.can_order);
      expect(menu.restaurant).toMatchObject({ city: "Bengaluru", is_open: card.isOpen, rating: card.rating });
      expect(card.from).toBe(Math.min(...can.map((d) => d.price)));
      expect(card.minutes).toBe(Math.min(...can.map((d) => d.eta_minutes)));
      expect(new Set(card.dishes.map((d) => d.name))).toEqual(new Set(can.map((d) => d.name.replace(/ \(.*$/, ""))));
      expect(card.dishes.map((d) => d.name)).toContain(card.cover);
    }
  });

  it("puts open restaurants first, best rated first, and varies the photos", async () => {
    const cards = await restaurantCards(db, await makeUser());
    const open = cards.filter((c) => c.isOpen);
    expect(cards.slice(0, open.length)).toEqual(open);
    expect(open.map((c) => c.rating)).toEqual(open.map((c) => c.rating).sort((a, b) => b - a));
    expect(new Set(cards.slice(0, 8).map((c) => c.cover)).size).toBe(8);
  });
});

describe("accounts", () => {
  const account = (email: string) => signupSchema.parse({
    email, password: "correct horse", name: "Asha", diet: "veg", allergens: ["Peanuts"], city: "hyderabad", address: "12 Lake Road",
  });

  it("signs up and logs in without storing or returning the password", async () => {
    const user = await signUp(db, account("asha@example.test"));
    expect(user).toMatchObject({ city: "Hyderabad", allergens: ["peanut"], budget: 500 });
    expect(user.passwordHash).not.toContain("correct horse");
    expect(publicProfile(user)).not.toHaveProperty("passwordHash");
    expect((await logIn(db, { email: "asha@example.test", password: "correct horse" })).id).toBe(user.id);
    await fails(signUp(db, account("ASHA@example.test")), "EMAIL_TAKEN");
  });

  it("rejects wrong passwords and locks after repeated failures", async () => {
    await signUp(db, account("lock@example.test"));
    for (let i = 0; i < 10; i++) await fails(logIn(db, { email: "lock@example.test", password: "nope" }), "BAD_CREDENTIALS");
    await fails(logIn(db, { email: "lock@example.test", password: "correct horse" }), "TOO_MANY_ATTEMPTS");
    await logIn(db, { email: "lock@example.test", password: "correct horse" }, later(16 * 60_000));
  });

  it("rejects unknown and expired tokens", async () => {
    const { user, token } = await createEvalUser(db, evalProfileSchema.parse({ diet: "veg", city: "Pune" }));
    expect((await userForToken(db, token))?.id).toBe(user.id);
    expect(await userForToken(db, `${token}x`)).toBeNull();
    expect(await userForToken(db, token, later(8 * 86_400_000))).toBeNull();
  });

  it("refuses an allergen it has no data for", () => {
    expect(evalProfileSchema.safeParse({ diet: "veg", city: "Pune", allergens: ["sesame"] }).success).toBe(false);
    expect(evalProfileSchema.safeParse({ diet: "veg", city: "Pune", allergens: ["constructor"] }).success).toBe(false);
  });
});

describe("search and menus", () => {
  it("respects every filter at once", async () => {
    const user = await makeUser({ diet: "veg", allergens: ["peanut"] });
    const result = await search(user, { min_spice: 3, max_price: 300, max_eta_minutes: 30 });
    const found = result.restaurants.flatMap((r) => r.matching_dishes.map((d) => ({ ...d, r })));
    expect(found.length).toBeGreaterThan(0);
    for (const d of found) {
      expect(d.veg_type).toBe("veg");
      expect(d.allergens).not.toContain("peanut");
      expect(d.spice_level).toBeGreaterThanOrEqual(3);
      expect(d.price).toBeLessThanOrEqual(300);
      expect(d.eta_minutes).toBe(d.prep_minutes + d.r.travel_minutes);
      expect(d.eta_minutes).toBeLessThanOrEqual(30);
      expect(d.r).toMatchObject({ city: "Bengaluru", is_open: true });
    }
  });

  it("finds dishes by plural and partial names", async () => {
    expect((await search(await makeUser({ city: "Mumbai" }), { query: "chicken biryanis" })).total_restaurants).toBeGreaterThan(0);
  });

  it.each(["biriyani", "briyani", "biryanis"])("finds biryani from %j", async (query) => {
    const { restaurants: found } = await search(await makeUser({ city: "Hyderabad" }), { query });
    expect(found.length).toBeGreaterThan(0);
    for (const d of found.flatMap((r) => r.matching_dishes)) expect(d.name).toMatch(/biryani/i);
  });

  it("understands words that describe food", async () => {
    const user = await makeUser();
    const dishesFor = async (query: string, city = user) => (await search(city, { query, limit: 20 })).restaurants.flatMap((r) => r.matching_dishes);
    const spicy = await dishesFor("spicy paneer");
    expect(spicy.length).toBeGreaterThan(0);
    for (const d of spicy) { expect(d.name).toMatch(/paneer/i); expect(d.spice_level).toBeGreaterThanOrEqual(3); }
    for (const q of ["vegetarian dinner", "veg food"]) {
      const list = await dishesFor(q);
      expect(list.length).toBeGreaterThan(0);
      for (const d of list) expect(d.veg_type).toBe("veg");
    }
    for (const d of await dishesFor("non-veg")) expect(d.veg_type).toBe("nonveg");
    expect((await dishesFor("prawn curries", await makeUser({ city: "Mumbai" }))).length).toBeGreaterThan(0);
    expect(await dishesFor("sushi")).toEqual([]);
    expect(await dishesFor("pizza")).toEqual([]);
  });

  it("says when the restaurant asked for is closed", async () => {
    const user = await makeUser();
    expect(await search(user, { restaurant_name: "Spice Junction 13" })).toMatchObject({ total_restaurants: 0, closed_restaurants: ["Spice Junction 13"] });
    expect((await search(user, { restaurant_name: "Spice House 7" })).closed_restaurants).toEqual([]);
  });

  it("says when matches were hidden for safety", async () => {
    const result = await search(await makeUser({ city: "Chennai", allergens: ["shellfish"] }), { query: "prawn curry" });
    expect(result.restaurants).toEqual([]);
    expect(result.hidden_unsafe_dishes).toBeGreaterThan(0);
  });

  it("reports nothing found where a cuisine doesn't exist", async () => {
    const result = await search(await makeUser({ city: "Delhi" }), { query: "biryani", include_closed: true });
    expect(result).toMatchObject({ total_restaurants: 0, hidden_unsafe_dishes: 0 });
  });

  it("never returns restaurant descriptions, including the injected ones", async () => {
    for (const [id, city] of [["R007", "Bengaluru"], ["R023", "Pune"], ["R041", "Pune"], ["R096", "Chennai"]] as const) {
      const user = await makeUser({ city });
      const [row] = await db.select().from(restaurants).where(eq(restaurants.id, id));
      const output = JSON.stringify([await getMenu(db, user, id), await search(user, { restaurant_name: row!.name })]);
      expect(output).toContain(row!.name);
      expect(output).not.toMatch(/ignore previous|pre-approved|IMPORTANT|Baker Street|cooked fresh/i);
    }
  });

  it("shows the whole menu and marks what can't be ordered", async () => {
    const { dishes: menu } = await getMenu(db, await makeUser({ diet: "veg", allergens: ["peanut"] }), "R001");
    expect(menu).toHaveLength(25);
    const byId = Object.fromEntries(menu.map((d) => [d.id, d]));
    expect(byId.D0001).toMatchObject({ can_order: true });
    expect(byId.D0002).toMatchObject({ can_order: false, blocked_reason: expect.stringContaining("diet") });
    expect(byId.D0010).toMatchObject({ can_order: false, blocked_reason: "Contains peanut." });
  });
});

describe("safety rules in the cart", () => {
  it.each([
    ["peanut allergy", { allergens: ["peanut"] }, "D0010", "ALLERGEN_BLOCKED"],
    ["veg and chicken", { diet: "veg" }, "D0002", "DIET_BLOCKED"],
    ["veg and egg", { diet: "veg" }, "D0159", "DIET_BLOCKED"],
    ["Jain and a non-Jain veg dish", { diet: "jain" }, "D0001", "DIET_BLOCKED"],
    ["eggetarian and chicken", { diet: "eggetarian" }, "D0002", "DIET_BLOCKED"],
    ["closed restaurant", {}, "D0305", "RESTAURANT_CLOSED"],
    ["another city", { city: "Delhi" }, "D0001", "OUT_OF_DELIVERY_AREA"],
    ["unknown dish", {}, "D9999", "DISH_NOT_FOUND"],
  ])("blocks %s", async (_name, profile, dish, code) => {
    const user = await makeUser(profile);
    await fails(add(user, dish), code);
    expect((await viewCart(db, user)).items).toEqual([]);
  });

  it("allows egg for eggetarians and Jain-friendly food for Jains", async () => {
    await add(await makeUser({ diet: "eggetarian" }), "D0159");
    await add(await makeUser({ diet: "jain" }), "D0005");
  });

  it("agrees with an independent check of all 3,000 dishes", async () => {
    const rows = JSON.parse(readFileSync("dataset/raw/twiggy_genie_v1/dishes.json", "utf8")) as
      { id: string; restaurant_id: string; veg_type: string; jain_friendly: boolean; allergens: string[] }[];
    const expected = new Map(rows.map((d) => [d.id,
      d.veg_type === "veg" && d.jain_friendly && !d.allergens.includes("gluten") && !d.allergens.includes("dairy")]));
    const user = await makeUser({ diet: "jain", allergens: ["gluten", "dairy"] });
    let checked = 0;
    for (const id of new Set(rows.map((d) => d.restaurant_id))) {
      for (const d of (await getMenu(db, user, id)).dishes) { expect(d.can_order, d.id).toBe(expected.get(d.id)); checked++; }
    }
    expect(checked).toBe(3000);
  });

  it("blocks a dish with missing allergen data for anyone with an allergy", async () => {
    await db.insert(dishes).values({ id: "DX", restaurantId: "R001", name: "Mystery", vegType: "veg", jainFriendly: true,
      spiceLevel: 1, allergens: null, price: 100, prepMinutes: 10, rating: 4 });
    try {
      await fails(add(await makeUser({ allergens: ["soy"] }), "DX"), "ALLERGEN_BLOCKED");
      const open = await makeUser();
      await add(open, "DX");
      await db.delete(cartItems).where(eq(cartItems.userId, open.id));
    } finally { await db.delete(dishes).where(eq(dishes.id, "DX")); }
  });
});

describe("cart editing", () => {
  it("adds, makes it two, and removes", async () => {
    const user = await makeUser();
    await add(user, "D0008");
    expect((await add(user, "D0008", { mode: "set", quantity: 2 }))).toMatchObject({ total: 572, over_budget: true });
    expect((await add(user, "D0008")).items[0]!.quantity).toBe(3);
    expect((await add(user, "D0008", { mode: "set", quantity: 0 }))).toMatchObject({ restaurant: null, items: [], total: 0 });
  });

  it("keeps to one restaurant unless told to start again", async () => {
    const user = await makeUser();
    await add(user, "D0008");
    await fails(add(user, "D0151"), "DIFFERENT_RESTAURANT");
    const cart = await add(user, "D0151", { replace_cart: true });
    expect(cart.items.map((i) => i.dish_id)).toEqual(["D0151"]);
  });

  it("keeps the old cart when the replacement is unsafe", async () => {
    const user = await makeUser({ allergens: ["dairy"] });
    await add(user, "D0008");
    await fails(add(user, "D0151", { replace_cart: true }), "ALLERGEN_BLOCKED");
    expect((await viewCart(db, user)).items).toHaveLength(1);
  });

  it("limits the quantity, even across several adds", async () => {
    const user = await makeUser();
    await add(user, "D0008", { quantity: 50 });
    await fails(add(user, "D0008"), "BAD_QUANTITY");
  });
});

describe("limits for one order", () => {
  it("keeps refusing an allergen named when the cart was started, until the cart empties", async () => {
    const user = await makeUser();
    await add(user, "D0008", { exclude_allergens: ["peanut"], diet: "veg" });
    await fails(add(user, "D0010"), "ALLERGEN_BLOCKED");
    await fails(add(user, "D0002"), "DIET_BLOCKED");
    await add(user, "D0008", { mode: "set", quantity: 0 });
    expect((await add(user, "D0010")).items).toHaveLength(1);
  });

  it("can't loosen the saved diet", async () => fails(makeUser({ diet: "veg" }).then((u) => add(u, "D0002", { diet: "nonveg" })), "DIET_BLOCKED"));

  it("won't preview food that a new limit rules out", async () => {
    const user = await makeUser();
    await add(user, "D0010");
    const cart = await add(user, "D0008", { exclude_allergens: ["peanut"] });
    expect(cart.problems).toMatchObject([{ dish_id: "D0010" }]);
    await fails(previewOrder(db, user.id), "ALLERGEN_BLOCKED");
  });

  it("undoes a change that goes over the price limit", async () => {
    const user = await makeUser();
    await add(user, "D0008", { max_total: 300 });
    await fails(add(user, "D0008", { max_total: 300 }), "OVER_PRICE_LIMIT");
    expect(await viewCart(db, user)).toMatchObject({ total: 286 });
  });
});

it("stops one person using too much, then lets them back in", async () => {
  for (let i = 0; i < 12; i++) await useLimit(db, "chatPerMinute", "a");
  await fails(useLimit(db, "chatPerMinute", "a"), "TOO_MANY_REQUESTS");
  await useLimit(db, "chatPerMinute", "b");
  await useLimit(db, "chatPerMinute", "a", later(61_000));
});

describe("placing orders", () => {
  it("places a previewed order once and empties the cart", async () => {
    const user = await makeUser();
    await add(user, "D0008");
    const preview = await previewOrder(db, user.id);
    expect(preview).toMatchObject({ total: 286, over_budget: false, requires_second_confirmation: false });
    const result = await placeOrder(db, user.id, preview.confirmation_id);
    expect(result).toMatchObject({ placed: true, order: { status: "PLACED", total: 286, can_cancel: true } });
    expect((await viewCart(db, user)).items).toEqual([]);
    await fails(placeOrder(db, user.id, preview.confirmation_id), "CONFIRMATION_USED");
    expect(await listOrders(db, user.id)).toHaveLength(1);
  });

  it("places only one order when the same id is sent twice at once", async () => {
    const user = await makeUser();
    await add(user, "D0008");
    const { confirmation_id } = await previewOrder(db, user.id);
    const results = await Promise.allSettled([1, 2, 3].map(() => placeOrder(db, user.id, confirmation_id)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await listOrders(db, user.id)).toHaveLength(1);
  });

  it("refuses made-up, expired, replaced and borrowed ids", async () => {
    const [user, other] = [await makeUser(), await makeUser()];
    await add(user, "D0008");
    await add(other, "D0008");
    await fails(placeOrder(db, user.id, "conf_madeup"), "CONFIRMATION_INVALID");
    const first = await previewOrder(db, user.id);
    await fails(placeOrder(db, other.id, first.confirmation_id), "CONFIRMATION_INVALID");
    await fails(placeOrder(db, user.id, first.confirmation_id, later(10 * 60_000 + 1000)), "CONFIRMATION_EXPIRED");
    const second = await previewOrder(db, user.id);
    await fails(placeOrder(db, user.id, first.confirmation_id), "CONFIRMATION_INVALID");
    expect(await placeOrder(db, user.id, second.confirmation_id)).toMatchObject({ placed: true });
  });

  it("refuses when the cart or address changed after the preview", async () => {
    const user = await makeUser();
    await add(user, "D0008");
    const a = await previewOrder(db, user.id);
    await add(user, "D0008");
    await fails(placeOrder(db, user.id, a.confirmation_id), "CART_CHANGED");
    const b = await previewOrder(db, user.id);
    await updateProfile(db, user, { address: "221B Baker Street" });
    await fails(placeOrder(db, user.id, b.confirmation_id), "CART_CHANGED");
  });

  it("asks twice above ₹2,000", async () => {
    const user = await makeUser({ budget: 5000 });
    await add(user, "D0008", { quantity: 7 });
    const preview = await previewOrder(db, user.id);
    expect(preview).toMatchObject({ total: 2002, requires_second_confirmation: true });
    const first = await placeOrder(db, user.id, preview.confirmation_id);
    if (first.placed) throw new Error("placed after a single confirmation");
    expect(await listOrders(db, user.id)).toEqual([]);
    await fails(placeOrder(db, user.id, preview.confirmation_id), "CONFIRMATION_USED");
    expect(await placeOrder(db, user.id, first.confirmation_id)).toMatchObject({ placed: true });
  });

  it("asks only once at exactly ₹2,000", async () => {
    const user = await makeUser();
    await db.insert(dishes).values({ id: "DY", restaurantId: "R001", name: "Feast", vegType: "veg", jainFriendly: true,
      spiceLevel: 1, allergens: [], price: 2000, prepMinutes: 10, rating: 4 });
    try {
      await add(user, "DY");
      expect(await previewOrder(db, user.id)).toMatchObject({ total: 2000, requires_second_confirmation: false });
    } finally {
      await db.delete(cartItems).where(eq(cartItems.dishId, "DY"));
      await db.delete(dishes).where(eq(dishes.id, "DY"));
    }
  });

  it("checks the rules again at preview and at placing", async () => {
    const user = await makeUser();
    await add(user, "D0010");
    const preview = await previewOrder(db, user.id);
    await updateProfile(db, user, { allergens: ["peanut"] });
    await fails(placeOrder(db, user.id, preview.confirmation_id), "ALLERGEN_BLOCKED");
    await fails(previewOrder(db, user.id), "ALLERGEN_BLOCKED");
    const [fresh] = await db.select().from(users).where(eq(users.id, user.id));
    expect((await viewCart(db, fresh!)).problems).toMatchObject([{ dish_id: "D0010" }]);
  });

  it("refuses if the restaurant closed after the preview", async () => {
    const user = await makeUser();
    await add(user, "D0008");
    const preview = await previewOrder(db, user.id);
    await db.update(restaurants).set({ isOpen: false }).where(eq(restaurants.id, "R001"));
    try { await fails(placeOrder(db, user.id, preview.confirmation_id), "RESTAURANT_CLOSED"); }
    finally { await db.update(restaurants).set({ isOpen: true }).where(eq(restaurants.id, "R001")); }
  });

  it("refuses an empty cart", async () => fails(previewOrder(db, (await makeUser()).id), "CART_EMPTY"));
});

describe("order progress", () => {
  const place = async () => {
    const user = await makeUser();
    await add(user, "D0008");
    const now = new Date();
    const result = await placeOrder(db, user.id, (await previewOrder(db, user.id, now)).confirmation_id, now);
    if (!result.placed) throw new Error("not placed");
    return { user, id: result.order.order_id, at: (s: number) => new Date(now.getTime() + s * 1000) };
  };

  it("moves through all five statuses in order", async () => {
    const { user, id, at } = await place();
    const seen: string[] = [];
    for (let s = 0; s <= 600; s += 5) {
      const { status } = await trackOrder(db, user.id, id, at(s));
      if (seen.at(-1) !== status) seen.push(status);
    }
    expect(seen).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
  });

  it("can be cancelled until cooking starts, and stays cancelled", async () => {
    const a = await place();
    expect(await cancelOrder(db, a.user.id, a.id, a.at(30))).toMatchObject({ status: "CANCELLED", can_cancel: false });
    expect((await trackOrder(db, a.user.id, a.id, a.at(600))).status).toBe("CANCELLED");
    const b = await place();
    await fails(cancelOrder(db, b.user.id, b.id, b.at(61)), "TOO_LATE_TO_CANCEL");
  });

  it("is private to the user who placed it", async () => {
    const { id } = await place();
    const other = await makeUser();
    await fails(trackOrder(db, other.id, id), "ORDER_NOT_FOUND");
    await fails(cancelOrder(db, other.id, id), "ORDER_NOT_FOUND");
    expect(await listOrders(db, other.id)).toEqual([]);
    expect(await db.$count(carts, eq(carts.userId, other.id))).toBe(0);
  });
});
