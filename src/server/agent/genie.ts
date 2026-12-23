import {
  APICallError, RetryError, convertToModelMessages, generateId, isStepCount, streamText, toUIMessageStream, type LanguageModel, type UIMessage,
} from "ai";
import { eq } from "drizzle-orm";
import type { User } from "../auth";
import { viewCart } from "../cart";
import type { Db } from "../db";
import { chats } from "../db/schema";
import { listOrders } from "../orders";
import { isPlainYes } from "./approval";
import { replyLanguage } from "./language";
import { instructions } from "./prompt";
import { connectTools, type OrderGate } from "./tools";

const MAX_STEPS = 12;
const HISTORY = 12;

export async function loadChat(db: Db, userId: string): Promise<UIMessage[]> {
  const [chat] = await db.select().from(chats).where(eq(chats.userId, userId));
  return chat?.messages ?? [];
}

export async function clearChat(db: Db, userId: string) {
  await db.delete(chats).where(eq(chats.userId, userId));
}

async function saveChat(db: Db, userId: string, messages: UIMessage[], pendingConfirmation: string | null) {
  await db.insert(chats).values({ userId, messages, pendingConfirmation })
    .onConflictDoUpdate({ target: chats.userId, set: { messages, pendingConfirmation } });
}

/** Recent messages, starting from one the user wrote, without the model's private reasoning. */
function recent(messages: UIMessage[]) {
  const tail = messages.slice(-HISTORY).map((m) => ({ ...m, parts: m.parts.filter((p) => p.type !== "reasoning") }));
  return tail.slice(Math.max(0, tail.findIndex((m) => m.role === "user")));
}

function isRateLimit(error: unknown) {
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  return APICallError.isInstance(cause) && cause.statusCode === 429;
}

type Turn = { db: Db; user: User; token: string; text: string; model: LanguageModel; now?: Date };

/** Runs one user message through the agent. Used by the chat page and the evaluation script. */
export async function runTurn({ db, user, token, text, model, now = new Date() }: Turn) {
  const [chat] = await db.select().from(chats).where(eq(chats.userId, user.id));
  const approved = isPlainYes(text) ? chat?.pendingConfirmation ?? null : null;
  const messages: UIMessage[] = [
    ...(chat?.messages ?? []), { id: generateId(), role: "user", parts: [{ type: "text", text }] },
  ];
  // A bill can be approved only by the very next message, so it is forgotten as soon as that message arrives.
  await saveChat(db, user.id, messages, null);

  const language = replyLanguage(messages.filter((m) => m.role === "user").map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")));
  const gate: OrderGate = { approved, pending: null };
  const [cart, orders, { tools, close }] = await Promise.all([
    viewCart(db, user), listOrders(db, user.id), connectTools(token, gate),
  ]);
  const result = streamText({
    model, tools,
    instructions: instructions({ user, cart, orders, approved: approved !== null, language, now }),
    messages: await convertToModelMessages(recent(messages), { tools, ignoreIncompleteToolCalls: true }),
    // The model can't even see place_order until the customer approves a bill. The gate still checks if it tries.
    activeTools: Object.keys(tools).filter((name) => name !== "place_order" || approved !== null),
    stopWhen: isStepCount(MAX_STEPS),
    maxRetries: 2,
  });

  const stream = toUIMessageStream({
    stream: result.stream,
    originalMessages: messages,
    generateMessageId: generateId,
    onError: (error) => {
      console.error(error);
      if (isRateLimit(error)) return "Genie is getting too many requests right now. Your cart is safe. Please try again in a minute.";
      return "Genie couldn't finish that reply. Your cart is safe. Please try again.";
    },
    onEnd: async ({ messages: all }) => {
      await saveChat(db, user.id, all, gate.pending);
      await close();
    },
  });
  return { result, stream };
}
