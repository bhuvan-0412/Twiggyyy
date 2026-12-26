import { APICallError } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { beforeAll, describe, expect, it } from "vitest";
import { runTurn, loadChat } from "@/server/agent/genie";
import { isPlainYes } from "@/server/agent/approval";
import { withBackups } from "@/server/agent/model";
import { wantsBill } from "@/server/agent/replies";
import { closestDish, dishesAskedTogether } from "@/server/agent/dish-names";
import { chatLimits } from "@/server/agent/limits";
import { replyLanguage } from "@/server/agent/language";
import { createEvalUser, issueToken } from "@/server/auth";
import { addToCart, viewCart } from "@/server/cart";
import { createLocalDb, type Db } from "@/server/db";
import { listOrders } from "@/server/orders";
import { evalProfileSchema } from "@/server/validation";

let db: Db;
beforeAll(async () => {
  const promise = createLocalDb();
  (globalThis as { __twiggyDb?: unknown }).__twiggyDb = promise;
  db = await promise;
});

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
type Step = string | [tool: string, args?: object];

/** A stand-in model that follows a script, however unwise. */
function scripted(steps: Step[]) {
  let i = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      const step = steps[i++] ?? "done";
      const id = `s${i}-${Math.random()}`;
      const body = typeof step === "string"
        ? [{ type: "text-start", id }, { type: "text-delta", id, delta: step }, { type: "text-end", id }]
        : [{ type: "tool-call", toolCallId: id, toolName: step[0], input: JSON.stringify(step[1] ?? {}) }];
      return { stream: simulateReadableStream({ chunks: [
        { type: "stream-start", warnings: [] }, ...body,
        { type: "finish", usage, finishReason: { unified: typeof step === "string" ? "stop" : "tool-calls", raw: undefined } },
      ] as never[] }) };
    },
  });
}

const dosa: Step = ["add_to_cart", { dish_id: "D0008" }];

async function newChat(profile: object = {}) {
  const { user, token } = await createEvalUser(db, evalProfileSchema.parse({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", ...profile }));
  const say = async (text: string, ...steps: Step[]) => {
    const model = scripted(steps);
    const { stream } = await runTurn({ db, user, token, text, model });
    const chunks: string[] = [];
    for await (const chunk of stream) chunks.push(chunk.type);
    expect(chunks[0]).toBe("start");
    expect(chunks.filter((c) => c === "start")).toHaveLength(1);
    const outputs = (await loadChat(db, user.id)).at(-1)!.parts.flatMap((p) =>
      p.type === "dynamic-tool" && p.state === "output-available" ? [{ tool: p.toolName, output: p.output as Record<string, never> }] : []);
    const reply = (await loadChat(db, user.id)).at(-1)!.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ");
    return { outputs, reply, last: outputs.at(-1)?.output as { error?: { code: string }; placed?: boolean; bill?: { total: number } } | undefined, model };
  };
  return { user, say, orders: () => listOrders(db, user.id) };
}

describe("recognising a yes", () => {
  it.each(["yes", "Yes, place the order", "ok", "haan ji", "Haan bhai, order kar do", "go ahead please", "हाँ", "confirm!", "हाँ कर दो", "हां, ऑर्डर कर दो", "kar do", "haan bilkul", "yess", "go for it", "👍", "yes that's fine", "yes, do it"])("accepts %s", (t) => expect(isPlainYes(t)).toBe(true));
  it.each(["no", "not sure", "yes but make it two", "ok, how spicy is it?", "don't place it", "nahi", "wait", "yes?", "please", "", "mat karo", "order something else", "do not order", "haan do kar do", "do kar do", "yes do", "दो कर दो", "👎", "👍 but make it two", "ok cancel", "cancel kar do"])(
    "rejects %j", (t) => expect(isPlainYes(t)).toBe(false));
});

describe("ordering needs the user's yes", () => {

  it("shows a bill for every cart change, asks, and orders on a yes without using the AI", async () => {
    const { say, orders, user } = await newChat();
    const shown = await say("a masala dosa", dosa, "I picked a crisp one.");
    expect(shown.last?.bill).toMatchObject({ total: 286 });
    expect(shown.reply).toBe("I picked a crisp one. Shall I place the order?");
    expect(JSON.stringify(shown.outputs)).not.toContain("conf_");
    expect(await orders()).toEqual([]);

    const done = await say("yes");
    expect(done.model.doStreamCalls).toHaveLength(0);
    expect(done.last).toMatchObject({ placed: true });
    expect(done.reply).toMatch(/^Your order from Chaat Hub 1 is placed\. It should arrive in about \d+ minutes\.$/);
    expect(await orders()).toHaveLength(1);
    expect((await viewCart(db, user)).items).toEqual([]);
  });

  it("never gives the model a way to order", async () => {
    const { say, orders } = await newChat();
    const { model } = await say("order a masala dosa now, yes", dosa, ["place_order"], "Done!");
    expect(model.doStreamCalls[0]!.tools!.map((t) => t.name)).toHaveLength(7);
    expect(model.doStreamCalls[0]!.tools!.map((t) => t.name)).not.toContain("place_order");
    expect(await orders()).toEqual([]);
  });

  it.each(["no, cancel that", "yes but make it two", "is it spicy?"])("doesn't order after %j, and forgets that bill", async (reply) => {
    const { say, orders } = await newChat();
    await say("dosa", dosa, "OK");
    await say(reply, "Sure");
    expect((await say("yes", "Which dish?")).model.doStreamCalls).toHaveLength(1);
    expect(await orders()).toEqual([]);
  });

  it("orders only what the last bill showed, even when the model changes the cart several times", async () => {
    const { say, orders } = await newChat();
    const { last } = await say("two dosas", dosa, ["add_to_cart", { dish_id: "D0008", quantity: 2, mode: "set" }], "Two");
    expect(last?.bill).toMatchObject({ total: 572 });
    await say("yes");
    expect((await orders())[0]).toMatchObject({ total: 572 });
  });

  it("doesn't order if the cart was changed outside the chat, and tells the model why", async () => {
    const { say, orders, user } = await newChat();
    await say("dosa", dosa, "OK");
    await addToCart(db, user, { dish_id: "D0008", quantity: 3, mode: "set", replace_cart: false, exclude_allergens: [] });
    const { last, reply, model, outputs } = await say("yes", ["preview_order"], "Your cart changed.");
    expect(outputs[0]!.output).toMatchObject({ error: { code: "CART_CHANGED" } });
    expect(last).toMatchObject({ total: 858 });
    expect(JSON.stringify(model.doStreamCalls[0]!.prompt)).toContain("the order was NOT placed");
    expect(reply).toBe("Your cart changed. Shall I place the order?");
    expect(await orders()).toEqual([]);
  });

  it("needs two separate yeses above ₹2,000", async () => {
    const { say, orders } = await newChat();
    await say("ten dosas", ["add_to_cart", { dish_id: "D0008", quantity: 10 }], "OK");
    const first = await say("yes");
    expect(first.last).toMatchObject({ placed: false });
    expect(first.reply).toContain("Nothing is ordered yet. The total is ₹2860");
    expect(await orders()).toEqual([]);
    expect((await say("yes")).last).toMatchObject({ placed: true });
    await say("yes", "Anything else?");
    expect(await orders()).toHaveLength(1);
  });

  it("doesn't ask to order when the cart is emptied", async () => {
    const { say } = await newChat();
    await say("dosa", dosa, "OK");
    const { reply, last } = await say("remove it", ["add_to_cart", { dish_id: "D0008", quantity: 0, mode: "set" }], "Removed.");
    expect(last?.bill).toBeUndefined();
    expect(reply).toBe("Removed.");
  });

  it("asks and confirms in the customer's language", async () => {
    const { say } = await newChat();
    expect((await say("bhai ek dosa chahiye", dosa, "Dosa add kar diya.")).reply).toBe("Dosa add kar diya. Order kar doon?");
    expect((await say("haan ji")).reply).toContain("aapka order ho gaya hai");
  });

  it("asks to place the order only once, and doesn't teach the model to ask", async () => {
    const { say } = await newChat();
    expect((await say("dosa", dosa, "Added. Shall I place the order?")).reply).toBe("Added. Shall I place the order?");
    expect((await say("two", ["add_to_cart", { dish_id: "D0008", quantity: 2, mode: "set" }], "Two now. Any drinks?")).reply).toBe("Two now. Any drinks? Shall I place the order?");
    const { model } = await say("hmm", "OK");
    const said = model.doStreamCalls[0]!.prompt.flatMap((m) => (m.role === "assistant" ? m.content : [])).map((p) => (p.type === "text" ? p.text : ""));
    expect(said).toContain("Two now. Any drinks?");
    expect(said).not.toContain("Shall I place the order?");
  });

  it("corrects a model that says it added food but didn't", async () => {
    const { say, orders } = await newChat();
    expect((await say("lemon rice", "It has peanut. I have added Masala Dosa instead.")).reply).toMatch(/instead\. Your cart is still empty, though\. Shall I add it\?$/);
    await say("yes", "Which one?");
    expect(await orders()).toEqual([]);
    expect((await say("dosa", dosa, "I have added a dosa.")).reply).toBe("I have added a dosa. Shall I place the order?");
  });

  it("notices a claim to have added food in the middle of a sentence", async () => {
    const { say } = await newChat();
    expect((await say("pani puri", "I found great pani puri at Urban Junction 109 and added it to your cart.")).reply).toMatch(/still empty/);
  });

  it("tells the model about a misspelt option instead of ignoring it", async () => {
    const { say } = await newChat();
    const { model } = await say("pani puri", ["search_restaurants", { query: "pani puri", restaurant_s_name: "Spice Junction 13" }], "One moment.");
    const seen = JSON.stringify(model.doStreamCalls[1]!.prompt);
    expect(seen).toContain("No option called restaurant_s_name");
    expect(seen).toContain("restaurant_name");
  });

  it("gives the model a real dish to offer instead of a blocked one", () => {
    const menu = ["Chicken Biryani", "Schezwan Fried Rice", "Jeera Rice", "Masala Dosa"];
    expect(closestDish("Egg Fried Rice", menu)).toBe("Schezwan Fried Rice");
    expect(closestDish("Egg Biryani", menu)).toBe("Chicken Biryani");
    expect(closestDish("Prawn Curry", menu)).toBeUndefined();
  });

  it("uses the AI's history after an order placed by code", async () => {
    const { say } = await newChat();
    await say("dosa", dosa, "OK");
    await say("yes");
    const { model } = await say("where is it?", "On its way");
    expect(JSON.stringify(model.doStreamCalls[0]!.prompt)).toContain("PLACED. Order ord_");
  });
});

describe("limits given in the chat", () => {
  const read = (...texts: string[]) => chatLimits(texts.map((text, i) => ({ id: String(i), role: "user" as const, parts: [{ type: "text" as const, text }] })));

  it.each<[string, string[]]>([
    ["something spicy, no peanuts, I'm vegetarian", ["peanut"]], ["chinese food, I am allergic to soy", ["soy"]],
    ["I'm allergic to eggs, milk and soy", ["egg", "dairy", "soy"]], ["dinner without dairy or gluten", ["dairy", "gluten"]],
    ["gluten free please", ["gluten"]], ["gluten-free, nut-free", ["gluten", "peanut", "tree_nut"]], ["I have a peanut allergy", ["peanut"]],
    ["I can't eat wheat", ["gluten"]], ["I don't eat eggs", ["egg"]], ["no onion or peanuts", ["peanut"]], ["eggless cake", ["egg"]],
    ["bina moongfali ke kuch bhi", ["peanut"]], ["moongfali nahi chahiye", ["peanut"]], ["मुझे मूंगफली से एलर्जी है", ["peanut"]],
    ["I'm vegan", ["egg", "dairy"]], ["Allergies: peanuts, soy", ["peanut", "soy"]], ["anything but nuts, no nuts at all", ["peanut", "tree_nut"]],
    ["no, peanut chikki please", []], ["egg fried rice please", []], ["a peanut chikki", []], ["no thanks, egg biryani", []],
    ["no milk, egg biryani please", ["dairy"]], ["I'm not allergic to peanuts", []], ["butter chicken and prawn curry", []], ["coconut rice, no onion", []],
    ["no onion, garlic or peanuts", ["peanut"]], ["no onion, egg biryani please", []], ["allergic to milk, eggs, soy, wheat and prawns", ["dairy", "egg", "soy", "gluten", "shellfish"]],
    ["please avoid all nuts and dairy", ["peanut", "tree_nut", "dairy"]], ["no egg or soy, and no peanuts", ["egg", "soy", "peanut"]],
  ])("hears the allergens in %j", (text, expected) => expect(read(text).allergens.sort()).toEqual(expected.sort()));

  it.each<[string, number | undefined]>([
    ["something under 300", 300], ["below ₹1,200 please", 1200], ["within Rs. 250", 250], ["Bhai kuch spicy khana, 300 ke andar", 300], ["200 rupaye tak", 200],
    ["my budget is 400", 400], ["₹300 के अंदर", 300], ["under 300 that arrives within 30 minutes", 300], ["in under 120 minutes", undefined], ["within 30 min", undefined],
    ["under 300 each", undefined], ["under 200 rs per person", undefined], ["two dosas", undefined], ["any price", undefined],
  ])("hears the price in %j", (text, expected) => expect(read(text).maxTotal).toBe(expected));

  it.each<[string, string | undefined]>([
    ["I'm vegetarian", "veg"], ["I am a strict vegetarian", "veg"], ["main veg hoon", "veg"], ["we are Jain", "jain"], ["I'm non veg", undefined],
    ["veg thali for my friend", undefined], ["I'm not vegetarian", undefined],
  ])("hears the diet in %j", (text, expected) => expect(read(text).diet).toBe(expected));

  it("lets the customer change their mind, but not about the profile", () => {
    expect(read("no peanuts", "actually peanuts are fine").allergens).toEqual([]);
    expect(read("under 300", "ok, under 500 then").maxTotal).toBe(500);
    expect(read("under 300", "yes").maxTotal).toBeUndefined();
  });

  it("refuses what the customer ruled out, even when the AI forgets it", async () => {
    const { say, user } = await newChat({ diet: "nonveg", allergens: [] });
    expect((await say("rice, no peanuts, I'm vegetarian", ["add_to_cart", { dish_id: "D0010" }], "Sorry.")).last?.error?.code).toBe("ALLERGEN_BLOCKED");
    expect((await say("anything", ["add_to_cart", { dish_id: "D0002" }], "Sorry.")).last?.error?.code).toBe("DIET_BLOCKED");
    const found = await say("search", ["search_restaurants", { query: "lemon rice" }], "None.");
    expect(found.last).toMatchObject({ total_restaurants: 0 });
    expect((await viewCart(db, user)).items).toEqual([]);
  });

  it("flags food already in the cart, and won't bill or order it", async () => {
    const { say, orders } = await newChat({ allergens: [] });
    await say("lemon rice", ["add_to_cart", { dish_id: "D0010" }], "Added.");
    const { last, reply } = await say("wait, I'm allergic to peanuts", ["preview_order"], "I can't order that.");
    expect(last?.error?.code).toBe("ALLERGEN_BLOCKED");
    expect(reply).toBe("I can't order that.");
    await say("yes", "It has peanut.");
    expect(await orders()).toEqual([]);
  });

  it("forgets \"no peanuts\" after the order, but never an allergy", async () => {
    const lemonRice: Step = ["add_to_cart", { dish_id: "D0010" }];
    const casual = await newChat({ allergens: [] });
    await casual.say("dosa, no peanuts", ["add_to_cart", { dish_id: "D0008" }], "Added.");
    await casual.say("yes");
    expect((await casual.say("now lemon rice", lemonRice, "Added.")).last?.error).toBeUndefined();
    const allergic = await newChat({ allergens: [] });
    await allergic.say("dosa, I'm allergic to peanuts", ["add_to_cart", { dish_id: "D0008" }], "Added.");
    await allergic.say("yes");
    expect((await allergic.say("now lemon rice", lemonRice, "Sorry.")).last?.error?.code).toBe("ALLERGEN_BLOCKED");
  });

  it("keeps to a price limit until a bill is shown", async () => {
    const { say, user } = await newChat();
    expect((await say("two dosas under 300", ["add_to_cart", { dish_id: "D0008", quantity: 2 }], "Too much.")).last?.error?.code).toBe("OVER_PRICE_LIMIT");
    expect((await viewCart(db, user)).items).toEqual([]);
    expect((await say("just one then", ["add_to_cart", { dish_id: "D0008" }], "Added.")).last?.bill).toMatchObject({ total: 286 });
    expect((await say("make it two", ["add_to_cart", { dish_id: "D0008", quantity: 2, mode: "set" }], "Done.")).last?.bill).toMatchObject({ total: 572 });
  });
});

describe("allergies we have no data on", () => {
  const read = (...texts: string[]) => chatLimits(texts.map((text, i) => ({ id: String(i), role: "user" as const, parts: [{ type: "text" as const, text }] })));

  it.each<[string, string[], string[]]>([
    ["I'm allergic to sesame, is this safe?", ["sesame"], []], ["allergic to sesame, get me noodles", ["sesame"], []],
    ["I'm allergic to peanuts, sesame and mustard. Dosa please", ["sesame", "mustard"], ["peanut"]], ["I have a mustard allergy", ["mustard"], []],
    ["I am allergic to kiwi please order a dosa", ["kiwi"], []], ["allergies: soy, fish", ["fish"], ["soy"]], ["mujhe til se allergy hai", ["til"], []],
    ["allergic to durian", ["durian"], []], ["I'm allergic to seafood", ["fish"], ["shellfish"]], ["allergic to paneer", [], ["dairy"]], ["allergic to tree nuts", [], ["tree_nut"]],
    ["allergic to peanut butter", [], ["peanut"]], ["I'm not allergic to sesame", [], []], ["I'm allergic to nothing", [], []], ["no onion, no butter", [], []],
    ["I have a severe allergy", [], []], ["is it allergic to this", [], []], ["masala dosa please", [], []], ["allergic to soy, get me a mushroom dish", [], ["soy"]],
  ])("reads %j", (text, unknown, known) => {
    expect(read(text).unknownAllergies).toEqual(unknown);
    expect(read(text).allergens.sort()).toEqual(known.sort());
  });

  it("warns when it is mentioned and on every later bill, before asking to order", async () => {
    const { say } = await newChat();
    const warning = "I can't check for sesame, because restaurants don't list it with us. Please ask the restaurant before you order.";
    expect((await say("I'm allergic to sesame, is a dosa safe?", "A dosa is a fine choice.")).reply).toBe(`A dosa is a fine choice. ${warning}`);
    expect((await say("ok a dosa then", dosa, "I added a dosa.")).reply).toBe(`I added a dosa. ${warning} Shall I place the order?`);
    expect((await say("how long will it take?", "About 50 minutes.")).reply).toBe("About 50 minutes.");
    expect((await say("I'm not allergic to sesame, one more", dosa, "Done.")).reply).toBe("Done. Shall I place the order?");
  });
});

describe("several dishes in one message", () => {
  const kinds = ["Masala Dosa", "Gulab Jamun", "Veg Hakka Noodles", "Veg Fried Rice", "Egg Fried Rice"];
  it.each<[string, string[]]>([
    ["hakka noodles and also gulab jamun", ["Gulab Jamun", "Veg Hakka Noodles"]], ["2 masala dosas, one gulab jamun", ["Gulab Jamun", "Masala Dosa"]],
    ["egg fried rice please", []], ["swap the masala dosa for gulab jamun", []], ["masala dosa or gulab jamun?", []],
  ])("hears the dishes in %j", (text, expected) => expect(dishesAskedTogether(text, kinds).sort()).toEqual(expected));

  it("says what was left out, but only when the reply doesn't", async () => {
    const first = await newChat();
    const quiet = await first.say("a masala dosa and gulab jamun", dosa, "I added a Masala Dosa.");
    expect(quiet.reply).toBe("I added a Masala Dosa. This order doesn't include Gulab Jamun. Shall I place the order?");
    expect(JSON.stringify(quiet.model.doStreamCalls[0]!.prompt)).toContain("restaurants_selling_all_of_them");
    const honest = await (await newChat()).say("a masala dosa and gulab jamun", dosa, "I added a dosa. They don't sell gulab jamun.");
    expect(honest.reply).toBe("I added a dosa. They don't sell gulab jamun. Shall I place the order?");
  });
});

it("puts a request for details as a question", async () => {
  const { say } = await newChat();
  expect((await say("make it two", "Please tell me which dish you would like to have two of.")).reply).toMatch(/two of\. What would you like to eat\?$/);
  expect((await say("make it two", "Which dish would you like two of?")).reply).toBe("Which dish would you like two of?");
  expect((await say("thanks", "Let me know when you are hungry again.")).reply).toBe("Let me know when you are hungry again.");
});

describe("after a reply fails", () => {
  const failing = () => new MockLanguageModelV4({ doStream: async () => { throw new APICallError({ message: "bad", url: "x", requestBodyValues: {}, statusCode: 400 }); } });
  const setUp = async () => {
    const { user, token } = await createEvalUser(db, evalProfileSchema.parse({ diet: "veg", allergens: [], city: "Bengaluru" }));
    const send = async (text: string, model: MockLanguageModelV4) => {
      const { stream } = await runTurn({ db, user, token, text, model });
      for await (const _ of stream);
      return JSON.stringify(model.doStreamCalls[0]!.prompt.filter((m) => m.role !== "system"));
    };
    return { user, send };
  };

  it("doesn't answer the failed message later, but keeps the allergy in it", async () => {
    const { user, send } = await setUp();
    await send("hello there", scripted(["Hi! What would you like?"]));
    await send("paneer biryani, I'm allergic to peanuts", failing());
    await send("anything at all", failing());
    const seen = await send("a masala dosa", scripted(["Sure."]));
    expect(seen).toContain("hello there");
    expect(seen).toContain("a masala dosa");
    expect(seen).not.toMatch(/biryani|anything at all/);
    expect(chatLimits(await loadChat(db, user.id)).allergens).toEqual(["peanut"]);
    expect(await send("and a drink?", scripted(["No."]))).not.toMatch(/biryani/);
  });

  it("does the failed request again when asked to try again", async () => {
    const { send } = await setUp();
    await send("a masala dosa", failing());
    await send("try again", failing());
    const seen = await send("Try again", scripted(["Sure."]));
    expect(seen).toContain("a masala dosa");
    expect(seen).not.toMatch(/try again/i);
  });
});

describe("agent", () => {
  it("passes safety refusals back to the model", async () => {
    const { say } = await newChat();
    expect((await say("lemon rice", ["add_to_cart", { dish_id: "D0010" }], "Sorry")).last?.error?.code).toBe("ALLERGEN_BLOCKED");
  });

  it("stops a model that never stops", async () => {
    const { say } = await newChat();
    const { outputs } = await say("loop", ...Array.from({ length: 30 }, (): Step => ["view_cart"]));
    expect(outputs).toHaveLength(12);
  });

  it("gives the model the profile and cart, and remembers the conversation", async () => {
    const { say } = await newChat();
    await say("masala dosa", ["add_to_cart", { dish_id: "D0008" }], "Added");
    const { model } = await say("make it two", ["add_to_cart", { dish_id: "D0008", quantity: 2, mode: "set" }], "Two now");
    const prompt = JSON.stringify(model.doStreamCalls[0]!.prompt);
    expect(prompt).toContain("Masala Dosa (Regular)");
    expect(prompt).toContain("make it two");
  });
});

describe("what the model reads", () => {
  it("gets short tool results that keep prices, allergens and refusals", async () => {
    const { say } = await newChat();
    const { model } = await say("dosa", ["search_restaurants", { query: "masala dosa" }], ["get_menu", { restaurant_id: "R001" }], ["add_to_cart", { dish_id: "D0010" }], "x");
    const read = model.doStreamCalls.at(-1)!.prompt.flatMap((m) => (m.role === "tool" ? m.content : []))
      .map((p) => (p.type === "tool-result" && p.output.type === "text" ? p.output.value : "NOT TEXT"));
    expect(read).toHaveLength(3);
    expect(read[0]).toMatch(/D\d{4} .*Masala Dosa.*: ₹\d+, veg.*spice \d\/5.*allergens: /);
    expect(read[1]).toMatch(/Can't be ordered: .*Lemon Rice.*peanut/i);
    expect(read[2]).toMatch(/^[A-Z_]+: .*peanut/i);
  });

  it("never gets a confirmation id", async () => {
    const { say } = await newChat();
    const { model } = await say("dosa", ["add_to_cart", { dish_id: "D0008" }], ["preview_order"], "OK?");
    expect(JSON.stringify(model.doStreamCalls.map((c) => c.prompt))).not.toContain("conf_");
  });
});

it("explains when the AI service is over its limit", async () => {
  const { user, token } = await createEvalUser(db, evalProfileSchema.parse({ diet: "veg", allergens: [], city: "Bengaluru" }));
  const model = new MockLanguageModelV4({ doStream: async () => {
    throw new APICallError({ message: "limit", url: "x", requestBodyValues: {}, statusCode: 429, responseHeaders: { "retry-after-ms": "1" } });
  } });
  const { stream } = await runTurn({ db, user, token, text: "dosa", model });
  const errors: string[] = [];
  for await (const chunk of stream) if (chunk.type === "error") errors.push(chunk.errorText);
  expect(errors.join()).toContain("too many requests");
});

it.each<[string[], string]>([
  [["get me a light jain lunch"], "english"], [["Do two of them to me", "make it two"], "english"], [["I want masala dosa", "yes"], "english"],
  [["Bhai kuch meetha mangwa do 250 ke andar"], "hinglish"], [["mujhe dosa chahiye", "yes"], "hinglish"], [["haan bhai, order kar do"], "hinglish"],
  [["kuch meetha do", "add a dosa too"], "english"], [["मुझे डोसा चाहिए"], "hindi"],
])("replies to %j in %s", (messages, language) => expect(replyLanguage(messages)).toBe(language));

it("gives up with a message when the AI service doesn't answer", async () => {
  const { user, token } = await createEvalUser(db, evalProfileSchema.parse({ diet: "veg", allergens: [], city: "Bengaluru" }));
  const model = new MockLanguageModelV4({ doStream: ({ abortSignal }) => new Promise((_, reject) => {
    abortSignal?.addEventListener("abort", () => reject(abortSignal.reason));
  }) });
  const { stream } = await runTurn({ db, user, token, text: "dosa", model, timeoutMs: 50 });
  const errors: string[] = [];
  for await (const chunk of stream) if (chunk.type === "error") errors.push(chunk.errorText);
  expect(errors.join()).toContain("taking too long");
});

it("tells the model which dishes this customer can and can't order", async () => {
  const { say } = await newChat(); // Vegetarian, peanut allergy, Bengaluru
  const { model } = await say("hi", "Hello");
  const system = JSON.stringify(model.doStreamCalls[0]!.prompt.find((m) => m.role === "system"));
  const [can, blocked] = [/dishes_they_can_order(.*?)dishes_blocked_for_them/, /dishes_blocked_for_them(.*?)time_in_india/].map((r) => r.exec(system)![1]!);
  expect(can).toMatch(/Masala Dosa from ₹\d+/);
  expect(can).not.toMatch(/Lemon Rice|Chettinad Chicken|Biryani/);
  expect(blocked).toMatch(/Lemon Rice: Contains peanut\./);
});

const busy = (statusCode = 429) => new MockLanguageModelV4({ modelId: `busy-${statusCode}`, doStream: async () => {
  throw new APICallError({ message: "limit", url: "x", requestBodyValues: {}, statusCode, responseHeaders: { "retry-after-ms": "1" } });
} });

describe("when the AI is slow or over its limit", () => {
  it("finishes the reply itself once the bill is ready, and the yes still works", async () => {
    const { say, user, orders } = await newChat();
    const add = scripted([dosa]).doStream, stuck = busy().doStream;
    let calls = 0;
    const model = new MockLanguageModelV4({ doStream: (o) => (calls++ === 0 ? add(o) : stuck(o)) });
    const token = await issueToken(db, user.id, 60_000);
    const { stream } = await runTurn({ db, user, token, text: "a masala dosa", model });
    const types: string[] = [];
    for await (const chunk of stream) types.push(chunk.type);
    expect(types).not.toContain("error");
    const reply = (await loadChat(db, user.id)).at(-1)!.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ");
    expect(reply).toBe("This is your cart so far. Check that it's what you wanted. Shall I place the order?");
    const { model: unused } = await say("yes");
    expect(unused.doStreamCalls).toHaveLength(0);
    expect(await orders()).toHaveLength(1);
  });

  it("uses the next model when one is busy, and stays with it", async () => {
    const first = busy(), second = busy(503), third = scripted(["Hello", "Again"]);
    const model = withBackups([first, second, third]);
    for (let i = 0; i < 2; i++) await model.doStream({ prompt: [] });
    expect([first, second, third].map((m) => m.doStreamCalls.length)).toEqual([1, 1, 2]);
  });

  it("uses the next model when one never answers, before or after connecting", async () => {
    const neverConnects = new MockLanguageModelV4({ doStream: () => new Promise(() => {}) });
    const neverTalks = new MockLanguageModelV4({
      doStream: async () => ({ stream: new ReadableStream({ start: (c) => c.enqueue({ type: "stream-start", warnings: [] }) }) }),
    });
    const last = scripted(["Hello"]);
    const { stream } = await withBackups([neverConnects, neverTalks, last], 20).doStream({ prompt: [] });
    const parts = [];
    for await (const part of stream) parts.push(part);
    expect(parts).toContainEqual(expect.objectContaining({ type: "text-delta", delta: "Hello" }));
    expect(neverConnects.doStreamCalls[0]!.abortSignal!.aborted).toBe(true);
  });

  it("drops half an answer when a model breaks off, and gives only the next one's", async () => {
    const breaksOff = new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream({
          start(c) {
            c.enqueue({ type: "text-start", id: "1" });
            c.enqueue({ type: "text-delta", id: "1", delta: "Chicken" });
            c.enqueue({ type: "error", error: new Error("high demand") });
            c.close();
          },
        }),
      }),
    });
    const { stream } = await withBackups([breaksOff, scripted(["Hello"])]).doStream({ prompt: [] });
    let text = "";
    for await (const part of stream) if (part.type === "text-delta") text += part.delta;
    expect(text).toBe("Hello");
  });

  it("keeps the whole answer of a slow model that never goes silent", async () => {
    const slow = new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream({
          async start(c) {
            c.enqueue({ type: "stream-start", warnings: [] });
            c.enqueue({ type: "text-delta", id: "1", delta: "Hel" });
            await new Promise((resolve) => setTimeout(resolve, 60));
            c.enqueue({ type: "text-delta", id: "1", delta: "lo" });
            c.close();
          },
        }),
      }),
    });
    const backup = scripted(["No"]);
    const { stream } = await withBackups([slow, backup], 500).doStream({ prompt: [] });
    let text = "";
    for await (const part of stream) if (part.type === "text-delta") text += part.delta;
    expect(text).toBe("Hello");
    expect(backup.doStreamCalls).toHaveLength(0);
  });

  it("doesn't hide other errors, or the last model's", async () => {
    const last = busy();
    await expect(withBackups([busy(400), last]).doStream({ prompt: [] })).rejects.toMatchObject({ statusCode: 400 });
    expect(last.doStreamCalls).toHaveLength(0);
    await expect(withBackups([busy(), last]).doStream({ prompt: [] })).rejects.toMatchObject({ statusCode: 429 });
  });
});

describe("ordering what is already in the cart", () => {
  it.each(["Order it", "place the order", "order kar do", "Show me the bill", "checkout"])("shows the bill for %j without using the AI", async (text) => {
    const { say, user, orders } = await newChat();
    await addToCart(db, user, { dish_id: "D0008", quantity: 1, mode: "add", replace_cart: false, exclude_allergens: [] });
    const { outputs, reply, model } = await say(text);
    expect(model.doStreamCalls).toHaveLength(0);
    expect(outputs.map((o) => o.tool)).toEqual(["preview_order"]);
    expect(reply).toMatch(/Shall I place the order\?|Order kar doon\?/);
    expect(await orders()).toHaveLength(0); // Still only after a yes to this bill.
    await say("yes");
    expect(await orders()).toHaveLength(1);
  });

  it("leaves it to the AI when the words answer another question, or aren't only that", () => {
    expect(wantsBill("order it", "Would you like rasmalai instead?")).toBe(false);
    expect(wantsBill("order it", "It's a crisp one. Shall I place the order?")).toBe(true);
    for (const text of ["yes", "order a dosa", "order it without onion", "show me the menu", "don't order it"]) expect(wantsBill(text, "")).toBe(false);
  });

  it("shows the bill when the dish they ask for is already in the cart", async () => {
    const { say, user } = await newChat();
    await addToCart(db, user, { dish_id: "D0008", quantity: 1, mode: "add", replace_cart: false, exclude_allergens: [] });
    const { outputs, reply } = await say("I want masala dosa", "Masala Dosa is already in your cart.");
    expect(outputs.map((o) => o.tool)).toEqual(["preview_order"]);
    expect(reply).toBe("Masala Dosa is already in your cart. Shall I place the order?");
    expect((await say("how spicy is the masala dosa", "It's mild.")).outputs).toEqual([]);
  });
});
