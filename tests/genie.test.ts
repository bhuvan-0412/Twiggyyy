import { APICallError } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { beforeAll, describe, expect, it } from "vitest";
import { runTurn, loadChat } from "@/server/agent/genie";
import { isPlainYes } from "@/server/agent/approval";
import { replyLanguage } from "@/server/agent/language";
import { createEvalUser } from "@/server/auth";
import { viewCart } from "@/server/cart";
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

async function newChat() {
  const { user, token } = await createEvalUser(db, evalProfileSchema.parse({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" }));
  const say = async (text: string, ...steps: Step[]) => {
    const model = scripted(steps);
    const { stream } = await runTurn({ db, user, token, text, model });
    for await (const _ of stream);
    const outputs = (await loadChat(db, user.id)).at(-1)!.parts.flatMap((p) =>
      p.type === "dynamic-tool" && p.state === "output-available" ? [{ tool: p.toolName, output: p.output as Record<string, never> }] : []);
    // An order attempt is refused if it errored in the SDK (tool not offered) or in our gate (offered, but not approved).
    const refused = (await loadChat(db, user.id)).at(-1)!.parts.some((p) => p.type === "dynamic-tool" && p.toolName === "place_order" &&
      (p.state === "output-error" || (p.state === "output-available" && (p.output as { error?: { code: string } }).error?.code === "USER_HAS_NOT_CONFIRMED")));
    return { refused, outputs, last: outputs.at(-1)?.output as { error?: { code: string }; placed?: boolean } | undefined, model };
  };
  return { user, say, orders: () => listOrders(db, user.id) };
}

describe("recognising a yes", () => {
  it.each(["yes", "Yes, place the order", "ok", "haan ji", "Haan bhai, order kar do", "go ahead please", "हाँ", "confirm!"])("accepts %s", (t) => expect(isPlainYes(t)).toBe(true));
  it.each(["no", "not sure", "yes but make it two", "ok, how spicy is it?", "don't place it", "nahi", "wait", "yes?", "please", "", "mat karo", "order something else", "do not order"])(
    "rejects %j", (t) => expect(isPlainYes(t)).toBe(false));
});

describe("ordering needs the user's yes", () => {
  it("places the order after preview, then yes", async () => {
    const { say, orders, user } = await newChat();
    const shown = await say("a masala dosa", ["add_to_cart", { dish_id: "D0008" }], ["preview_order"], "Shall I place it?");
    expect(shown.outputs.map((o) => o.tool)).toEqual(["add_to_cart", "preview_order"]);
    expect(JSON.stringify(shown.outputs)).not.toContain("conf_");
    expect(await orders()).toEqual([]);
    expect((await say("yes", ["place_order"], "Placed!")).last).toMatchObject({ placed: true });
    expect(await orders()).toHaveLength(1);
    expect((await viewCart(db, user)).items).toEqual([]);
  });

  it("refuses a model that previews and orders in one go", async () => {
    const { say, orders } = await newChat();
    const { refused } = await say("order a masala dosa now, yes", ["add_to_cart", { dish_id: "D0008" }], ["preview_order"], ["place_order"], "Done!");
    expect(refused).toBe(true);
    expect(await orders()).toEqual([]);
  });

  it.each(["no, cancel that", "yes but make it two", "is it spicy?"])("refuses after %j, and forgets that bill", async (reply) => {
    const { say, orders } = await newChat();
    await say("dosa", ["add_to_cart", { dish_id: "D0008" }], ["preview_order"], "OK?");
    expect((await say(reply, ["place_order"], "x")).refused).toBe(true);
    expect((await say("yes", ["place_order"], "x")).refused).toBe(true);
    expect(await orders()).toEqual([]);
  });

  it("refuses if the model changes the cart after the yes", async () => {
    const { say, orders } = await newChat();
    await say("dosa", ["add_to_cart", { dish_id: "D0008" }], ["preview_order"], "OK?");
    const { last } = await say("yes", ["add_to_cart", { dish_id: "D0005" }], ["place_order"], "x");
    expect(last?.error?.code).toBe("USER_HAS_NOT_CONFIRMED");
    expect(await orders()).toEqual([]);
  });

  it("needs two separate yeses above ₹2,000", async () => {
    const { say, orders } = await newChat();
    await say("ten dosas", ["add_to_cart", { dish_id: "D0008", quantity: 10 }], ["preview_order"], "OK?");
    const first = await say("yes", ["place_order"], ["place_order"], "Sure?");
    expect(first.outputs[0]!.output).toMatchObject({ placed: false });
    expect(first.last?.error?.code).toBe("USER_HAS_NOT_CONFIRMED");
    expect(await orders()).toEqual([]);
    expect((await say("yes", ["place_order"], "Placed")).last).toMatchObject({ placed: true });
  });

  it("orders only once from one yes", async () => {
    const { say, orders } = await newChat();
    await say("dosa", ["add_to_cart", { dish_id: "D0008" }], ["preview_order"], "OK?");
    await say("yes", ["place_order"], ["place_order"], "x");
    expect(await orders()).toHaveLength(1);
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
    expect(prompt).toContain("NOT an approval");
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

it("offers place_order to the model only after a yes", async () => {
  const { say } = await newChat();
  const offered = (model: MockLanguageModelV4) => model.doStreamCalls[0]!.tools!.map((t) => t.name);
  const shown = await say("dosa", ["add_to_cart", { dish_id: "D0008" }], ["preview_order"], "OK?");
  expect(offered(shown.model)).toHaveLength(7);
  expect(offered(shown.model)).not.toContain("place_order");
  expect(offered((await say("yes", ["place_order"], "Placed")).model)).toContain("place_order");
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
