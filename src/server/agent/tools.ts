import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { dynamicTool, jsonSchema, type JSONSchema7, type ToolSet } from "ai";
import { handleMcp } from "../mcp/handler";
import { summarise } from "./summaries";

export type ToolOutput = Record<string, unknown> & { error?: { code: string; message: string } };

/**
 * Connects to our own MCP server as this user. The requests are real MCP, but handled in-process, so Genie
 * doesn't depend on knowing its own public address.
 *
 * The model gets every tool except place_order. Only code can place an order, after a plain yes to a bill.
 */
export async function connectTools(token: string) {
  const client = new Client({ name: "genie", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("http://twiggy.internal/mcp"), {
    authProvider: { token: async () => token },
    fetch: (url, init) => handleMcp(new Request(url, init)),
  }));

  /** The confirmation id of the bill on screen. It never reaches the model or the browser. */
  let pending: string | null = null;

  const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolOutput> => {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) {
      const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join(" ");
      try { return JSON.parse(text) as ToolOutput; } catch { return { error: { code: "INVALID_INPUT", message: text } }; }
    }
    const { confirmation_id, ...output } = result.structuredContent as ToolOutput;
    if (typeof confirmation_id === "string") pending = confirmation_id;
    return output;
  };

  const run = async (name: string, args: Record<string, unknown>): Promise<ToolOutput> => {
    const output = await call(name, args);
    if (name !== "add_to_cart" || output.error) return output;
    // Every change to the cart cancels the old bill and shows a new one, so the model can't forget to.
    pending = null;
    if ((output.items as unknown[]).length === 0) return output;
    const bill = await call("preview_order");
    return bill.error ? output : { ...output, bill };
  };

  // One at a time, even if the model calls several tools at once: the last bill must match the final cart.
  let queue: Promise<unknown> = Promise.resolve();
  const inOrder = (name: string, args: Record<string, unknown>) => {
    const next = queue.then(() => run(name, args));
    queue = next.catch(() => {});
    return next;
  };

  const { tools: available } = await client.listTools();
  const { place_order, ...tools }: ToolSet = Object.fromEntries(available.map((t) => [t.name, dynamicTool({
    description: t.description,
    inputSchema: jsonSchema(t.inputSchema as JSONSchema7),
    execute: (args) => inOrder(t.name, (args ?? {}) as Record<string, unknown>),
    toModelOutput: ({ output }) => ({ type: "text", value: summarise(t.name, output) }),
  })]));
  return {
    tools,
    /** For reading earlier messages, where code may have placed an order. */
    historyTools: { ...tools, place_order } as ToolSet,
    placeOrder: (confirmationId: string) => call("place_order", { confirmation_id: confirmationId }),
    pendingBill: () => pending,
    close: () => client.close(),
  };
}
