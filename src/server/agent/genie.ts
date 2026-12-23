import {
  APICallError, RetryError, convertToModelMessages, createUIMessageStream, generateId, isStepCount, streamText, toUIMessageStream, type LanguageModel, type UIMessage,
} from "ai";
import { eq } from "drizzle-orm";
import type { User } from "../auth";
import { limitCart, viewCart } from "../cart";
import { dishesInCity } from "../catalog";
import type { Db } from "../db";
import { chats } from "../db/schema";
import { listOrders } from "../orders";
import { isPlainYes } from "./approval";
import { replyLanguage } from "./language";
import { chatLimits } from "./limits";
import { instructions } from "./prompt";
import { askAgain, askToPlace, asksToPlace, claimsToAdd, notAdded, placed } from "./replies";
import { connectTools } from "./tools";

const MAX_STEPS = 12;
const HISTORY = 12;
const REPLY_TIMEOUT_MS = 30_000;
/** For the whole reply. Hosting stops the request after 60 seconds, which would lose the reply without a word. */
const TURN_TIMEOUT_MS = 50_000;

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

const questions = Object.values(askToPlace);

/** Recent messages, starting from one the user wrote, without the model's private reasoning or the question our code adds, which it would copy. */
function recent(messages: UIMessage[]) {
  const tail = messages.slice(-HISTORY).map((m) => ({ ...m, parts: m.parts.filter((p) => p.type !== "reasoning" && !(p.type === "text" && questions.includes(p.text))) }));
  return tail.slice(Math.max(0, tail.findIndex((m) => m.role === "user")));
}

function isRateLimit(error: unknown) {
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  return APICallError.isInstance(cause) && cause.statusCode === 429;
}

type Turn = { db: Db; user: User; token: string; text: string; model: LanguageModel; now?: Date; timeoutMs?: number };

/** Runs one user message through the agent. Used by the chat page and the evaluation script. */
export async function runTurn({ db, user, token, text, model, now = new Date(), timeoutMs = REPLY_TIMEOUT_MS }: Turn) {
  const [chat] = await db.select().from(chats).where(eq(chats.userId, user.id));
  const approved = isPlainYes(text) ? chat?.pendingConfirmation ?? null : null;
  const messages: UIMessage[] = [
    ...(chat?.messages ?? []), { id: generateId(), role: "user", parts: [{ type: "text", text }] },
  ];
  // A bill can be approved only by the very next message, so it is forgotten as soon as that message arrives.
  await saveChat(db, user.id, messages, null);

  const limits = chatLimits(messages);
  if (limits.allergens.length > 0 || limits.diet) await limitCart(db, user, limits);
  const language = replyLanguage(messages.filter((m) => m.role === "user").map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")));
  const { tools, historyTools, placeOrder, pendingBill, close } = await connectTools(token, limits);
  const usage = { inputTokens: 0, outputTokens: 0 };
  let failed = false;

  const stream = createUIMessageStream({
    originalMessages: messages,
    generateId,
    onError: explain,
    execute: async ({ writer }) => {
      writer.write({ type: "start" }); // Exactly one, or the browser shows the reply twice.
      const say = (delta: string) => {
        const id = generateId();
        writer.write({ type: "text-start", id });
        writer.write({ type: "text-delta", id, delta });
        writer.write({ type: "text-end", id });
      };

      // A yes to the bill needs no AI: code places the order, which is instant and can't be misjudged.
      let problem: string | undefined;
      if (approved) {
        const toolCallId = generateId();
        writer.write({ type: "start-step" });
        writer.write({ type: "tool-input-available", toolCallId, toolName: "place_order", input: {}, dynamic: true });
        const output = await placeOrder(approved);
        writer.write({ type: "tool-output-available", toolCallId, output, dynamic: true });
        writer.write({ type: "finish-step" });
        if (!output.error) {
          const order = output.order as { restaurant: { name: string }; eta_minutes: number } | undefined;
          say(order ? placed[language](order.restaurant.name, order.eta_minutes) : askAgain[language](output.total as number));
          return;
        }
        problem = output.error.message; // For example, the bill expired. The model explains and shows a new one.
      }

      const [cart, orders, menu] = await Promise.all([viewCart(db, user), listOrders(db, user.id), dishesInCity(db, user, limits)]);
      const result = streamText({
        model, tools,
        instructions: instructions({ user, limits, cart, orders, menu, problem, language, now }),
        messages: await convertToModelMessages(recent(messages), { tools: historyTools, ignoreIncompleteToolCalls: true }),
        stopWhen: isStepCount(MAX_STEPS),
        maxRetries: 2,
        // Per AI call, not per reply. firstChunkMs would miss a provider that never responds at all.
        timeout: { stepMs: timeoutMs, totalMs: Math.max(timeoutMs, TURN_TIMEOUT_MS) },
      });
      let reply = "";
      for await (const chunk of toUIMessageStream({ stream: result.stream, sendStart: false, sendFinish: false, onError: explain })) {
        if (chunk.type === "text-delta") reply += chunk.delta;
        if (chunk.type === "error" || chunk.type === "abort") failed = true;
        // The SDK ends a timed-out reply silently, so turn that into a message the customer can see.
        writer.write(chunk.type === "abort"
          ? { type: "error", errorText: "Genie is taking too long to reply. Your cart is safe. Please try again." } : chunk);
      }
      if (failed) return;
      const { inputTokens = 0, outputTokens = 0 } = await result.totalUsage;
      Object.assign(usage, { inputTokens, outputTokens });
      // With a bill on screen, the last question is always this one, so a yes can't mean anything else.
      if (pendingBill()) {
        if (!asksToPlace(reply)) say(askToPlace[language]);
      } else if (claimsToAdd(reply) && (await viewCart(db, user)).items.length === 0) {
        say(notAdded[language]); // The model said it added food but never did.
      }
    },
    onEnd: async ({ messages: all }) => {
      await saveChat(db, user.id, all, failed ? null : pendingBill());
      await close();
    },
  });
  /** Filled in once the stream has ended. */
  return { stream, usage };
}

function explain(error: unknown) {
  console.error(error);
  if (isRateLimit(error)) return "Genie is getting too many requests right now. Your cart is safe. Please try again in a minute.";
  return "Genie couldn't finish that reply. Your cart is safe. Please try again.";
}
