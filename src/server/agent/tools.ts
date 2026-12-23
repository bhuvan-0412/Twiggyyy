import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { dynamicTool, jsonSchema, type JSONSchema7, type ToolSet } from "ai";
import { handleMcp } from "../mcp/handler";
import { summarise } from "./summaries";

type Result = Record<string, unknown>;
const refusal = (code: string, message: string): Result => ({ error: { code, message } });

/** Tracks which bill, if any, the user may approve with their next message. */
export type OrderGate = {
  /** The bill the user has just said yes to. Usable once. */
  approved: string | null;
  /** The bill shown in this reply. */
  pending: string | null;
};

/**
 * Connects to our own MCP server as this user and offers its tools to the model. The requests are real MCP,
 * but handled in-process, so Genie doesn't depend on knowing its own public address.
 */
export async function connectTools(token: string, gate: OrderGate) {
  const client = new Client({ name: "genie", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("http://twiggy.internal/mcp"), {
    authProvider: { token: async () => token },
    fetch: (url, init) => handleMcp(new Request(url, init)),
  }));

  const call = async (name: string, args: Result): Promise<Result> => {
    const result = await client.callTool({ name, arguments: args });
    if (!result.isError) return result.structuredContent as Result;
    const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join(" ");
    try { return JSON.parse(text) as Result; } catch { return refusal("INVALID_INPUT", text); }
  };

  /** Remembers the confirmation id but hides it from the model, which has no use for it. */
  const holdConfirmation = (output: Result): Result => {
    const { confirmation_id, ...rest } = output;
    if (typeof confirmation_id === "string") gate.pending = confirmation_id;
    return rest;
  };

  const execute = async (name: string, args: Result): Promise<Result> => {
    if (name === "place_order") {
      const confirmation_id = gate.approved;
      gate.approved = null;
      if (!confirmation_id) {
        return refusal("USER_HAS_NOT_CONFIRMED",
          "Nothing was ordered. The customer hasn't said a plain yes to the latest bill. Show it with preview_order and ask.");
      }
      return holdConfirmation(await call(name, { confirmation_id }));
    }
    const output = await call(name, args);
    if (name === "preview_order") return holdConfirmation(output);
    // The bill on screen no longer matches the cart, so a yes to it must not count.
    if (name === "add_to_cart" && !output.error) { gate.pending = null; gate.approved = null; }
    return output;
  };

  const { tools: available } = await client.listTools();
  const tools: ToolSet = Object.fromEntries(available.map((t) => [t.name, dynamicTool({
    description: t.description,
    inputSchema: jsonSchema(t.name === "place_order"
      ? { type: "object", properties: {}, additionalProperties: false }
      : t.inputSchema as JSONSchema7),
    execute: (args) => execute(t.name, (args ?? {}) as Result),
    toModelOutput: ({ output }) => ({ type: "text", value: summarise(t.name, output) }),
  })]));
  return { tools, close: () => client.close() };
}
