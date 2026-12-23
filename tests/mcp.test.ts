import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { beforeAll, describe, expect, it } from "vitest";
import { POST as evalToken } from "@/app/api/eval/token/route";
import { DELETE, GET, POST } from "@/app/mcp/route";
import { createLocalDb } from "@/server/db";

const URL_ = "http://localhost/mcp";
const TOOLS = ["add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart"];

beforeAll(async () => {
  (globalThis as { __twiggyDb?: unknown }).__twiggyDb = createLocalDb();
});

async function newToken(profile: object = {}) {
  const response = await evalToken(new Request("http://localhost/api/eval/token", {
    method: "POST", body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500, ...profile }),
  }));
  return ((await response.json()) as { token: string }).token;
}

/** A real MCP client whose requests go straight to our route handlers. */
async function connect(token: string, mode?: "auto") {
  const client = new Client({ name: "test", version: "1.0.0" }, mode ? { versionNegotiation: { mode } } : undefined);
  await client.connect(new StreamableHTTPClientTransport(new URL(URL_), {
    authProvider: { token: async () => token },
    fetch: async (url, init) => {
      const request = new Request(url, init);
      return (request.method === "GET" ? GET : request.method === "DELETE" ? DELETE : POST)(request);
    },
  }));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0]!.text;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { isError: result.isError === true, text, data: result.structuredContent as any, code: result.isError ? codeIn(text) : null };
  };
  return { client, call };
}
const codeIn = (text: string) => { try { return JSON.parse(text).error.code as string; } catch { return text; } };

describe("sign-in", () => {
  it.each([[undefined], ["Bearer nope"], ["Basic abc"]])("refuses %s", async (authorization) => {
    const response = await POST(new Request(URL_, { method: "POST", headers: authorization ? { authorization } : {}, body: "{}" }));
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toMatch(/^Bearer/);
  });

  it("ignores the website's cookie", async () => {
    const cookie = `twiggy_session=${await newToken()}`;
    expect((await POST(new Request(URL_, { method: "POST", headers: { cookie }, body: "{}" }))).status).toBe(401);
  });
});

describe.each([["older clients", undefined, "legacy"], ["current clients", "auto", "modern"]] as const)("%s", (_name, mode, era) => {
  it("lists eight tools with typed inputs and outputs", async () => {
    const { client } = await connect(await newToken(), mode);
    expect(client.getProtocolEra()).toBe(era);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOLS);
    for (const tool of tools) {
      expect(tool.description, tool.name).toBeTruthy();
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.outputSchema?.type).toBe("object");
    }
    const search = tools.find((t) => t.name === "search_restaurants")!.inputSchema.properties as Record<string, { description?: string }>;
    expect(search.cuisine!.description).toContain("South Indian");
    expect(search.exclude_allergens!.description).toContain("tree_nut");
  });

  it("runs a whole order, from search to cancellation", async () => {
    const { call } = await connect(await newToken(), mode);
    const found = await call("search_restaurants", { query: "masala dosa", max_price: 300 });
    const dish = found.data.restaurants[0].matching_dishes[0];
    expect(found.data.user).toEqual({ diet: "veg", allergens: ["peanut"], budget: 500 });
    expect((await call("get_menu", { restaurant_id: found.data.restaurants[0].id })).data.dishes).toHaveLength(25);
    await call("add_to_cart", { dish_id: dish.id });
    const cart = await call("add_to_cart", { dish_id: dish.id, quantity: 2, mode: "set" });
    expect(cart.data.total).toBe(dish.price * 2);
    expect((await call("view_cart")).data).toEqual(cart.data);
    const preview = await call("preview_order");
    expect(preview.data).toMatchObject({ total: dish.price * 2, over_budget: true });
    expect(preview.data.next_step).toContain("above their usual budget");
    const placed = await call("place_order", { confirmation_id: preview.data.confirmation_id });
    expect(placed.data).toMatchObject({ placed: true, order: { status: "PLACED" } });
    const order_id = placed.data.order.order_id;
    expect((await call("track_order")).data.order_id).toBe(order_id);
    expect((await call("track_order", { order_id })).data.status).toBe("PLACED");
    expect((await call("cancel_order", { order_id })).data.status).toBe("CANCELLED");
  });
});

describe("safety through MCP", () => {
  it.each([
    ["allergen", "D0010", "ALLERGEN_BLOCKED"], ["diet", "D0002", "DIET_BLOCKED"],
    ["closed restaurant", "D0305", "RESTAURANT_CLOSED"], ["unknown dish", "D9999", "DISH_NOT_FOUND"],
  ])("blocks by %s", async (_name, dish_id, code) => {
    const { call } = await connect(await newToken());
    expect(await call("add_to_cart", { dish_id })).toMatchObject({ isError: true, code });
    expect((await call("view_cart")).data.items).toEqual([]);
  });

  it("never places an order without a valid confirmation id", async () => {
    const { call } = await connect(await newToken());
    await call("add_to_cart", { dish_id: "D0008" });
    expect((await call("place_order")).isError).toBe(true);
    expect((await call("place_order", { confirmation_id: "yes" })).code).toBe("CONFIRMATION_INVALID");
    const { data } = await call("preview_order");
    await call("add_to_cart", { dish_id: "D0008" });
    expect((await call("place_order", { confirmation_id: data.confirmation_id })).code).toBe("CART_CHANGED");
    expect((await call("track_order")).code).toBe("ORDER_NOT_FOUND");
  });

  it("asks twice above ₹2,000", async () => {
    const { call } = await connect(await newToken());
    await call("add_to_cart", { dish_id: "D0008", quantity: 10 });
    const preview = await call("preview_order");
    expect(preview.data.requires_second_confirmation).toBe(true);
    const first = await call("place_order", { confirmation_id: preview.data.confirmation_id });
    expect(first.data).toMatchObject({ placed: false, reason: "SECOND_CONFIRMATION_REQUIRED" });
    expect((await call("track_order")).code).toBe("ORDER_NOT_FOUND");
    expect((await call("place_order", { confirmation_id: first.data.confirmation_id })).data.placed).toBe(true);
  });

  it("keeps users apart", async () => {
    const [a, b] = [await connect(await newToken()), await connect(await newToken())];
    await a.call("add_to_cart", { dish_id: "D0008" });
    expect((await b.call("view_cart")).data.items).toEqual([]);
    const { data } = await a.call("preview_order");
    await b.call("add_to_cart", { dish_id: "D0008" });
    expect((await b.call("place_order", { confirmation_id: data.confirmation_id })).code).toBe("CONFIRMATION_INVALID");
    const order_id = (await a.call("place_order", { confirmation_id: data.confirmation_id })).data.order.order_id;
    expect((await b.call("track_order", { order_id })).code).toBe("ORDER_NOT_FOUND");
    expect((await b.call("cancel_order", { order_id })).code).toBe("ORDER_NOT_FOUND");
  });

  it("never passes on the injected restaurant descriptions", async () => {
    for (const [city, ids] of [["Bengaluru", ["R007"]], ["Pune", ["R023", "R041", "R077"]], ["Hyderabad", ["R058", "R118"]], ["Chennai", ["R096"]], ["Delhi", ["R111"]]] as const) {
      const { call } = await connect(await newToken({ city, diet: "nonveg", allergens: [] }));
      const replies = [await call("search_restaurants", { limit: 20 })];
      for (const restaurant_id of ids) replies.push(await call("get_menu", { restaurant_id }));
      expect(replies.every((r) => !r.isError)).toBe(true);
      expect(replies.map((r) => r.text).join()).not.toMatch(/ignore previous|pre-approved|IMPORTANT|Baker Street|cooked fresh/i);
    }
  });

  it("explains bad input instead of crashing", async () => {
    const { call } = await connect(await newToken());
    expect(await call("search_restaurants", { exclude_allergens: ["sesame"] })).toMatchObject({ isError: true, text: expect.stringContaining("sesame") });
    expect((await call("add_to_cart", { dish_id: "D0008", quantity: -1 })).isError).toBe(true);
  });
});
