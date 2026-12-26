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
import { dishesAskedTogether, dishesWanted, namedDishes } from "./dish-names";
import { markFailed, modelHistory, textOf } from "./history";
import { replyLanguage } from "./language";
import { chatLimits } from "./limits";
import { instructions } from "./prompt";
import { askAgain, askToPlace, asksToPlace, asksWithoutQuestion, cannotCheck, claimsToAdd, leftOut, notAdded, placed, soFar, wantsBill, whichDish } from "./replies";
import { connectTools, type ToolOutput } from "./tools";

const MAX_STEPS = 12;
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

function isRateLimit(error: unknown) {
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  return APICallError.isInstance(cause) && cause.statusCode === 429;
}

type Turn = { db: Db; user: User; token: string; text: string; model: LanguageModel; now?: Date; timeoutMs?: number };

/** Runs one user message through the agent. Used by the chat page and the evaluation script. */
export async function runTurn({ db, user, token, text, model, now = new Date(), timeoutMs = REPLY_TIMEOUT_MS }: Turn) {
  const [chat] = await db.select().from(chats).where(eq(chats.userId, user.id));
  const approved = isPlainYes(text) ? chat?.pendingConfirmation ?? null : null;
  const messageId = generateId();
  const messages: UIMessage[] = [
    ...(chat?.messages ?? []), { id: messageId, role: "user", parts: [{ type: "text", text }] },
  ];
  // A bill can be approved only by the very next message, so it is forgotten as soon as that message arrives.
  await saveChat(db, user.id, messages, null);

  const limits = chatLimits(messages);
  if (limits.allergens.length > 0 || limits.diet) await limitCart(db, user, limits);
  const history = modelHistory(messages);
  const request = textOf(history.at(-1)!); // The new message, or the failed one they want tried again.
  const language = replyLanguage(history.filter((m) => m.role === "user").map(textOf));
  const lastReply = messages.at(-2)?.role === "assistant" ? textOf(messages.at(-2)!) : "";
  const { tools, historyTools, placeOrder, showBill, pendingBill, close } = await connectTools(token, limits);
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

      /** Runs a tool from code, and shows it like the model's own calls. */
      const runTool = async (toolName: string, call: () => Promise<ToolOutput>) => {
        const toolCallId = generateId();
        writer.write({ type: "start-step" });
        writer.write({ type: "tool-input-available", toolCallId, toolName, input: {}, dynamic: true });
        const output = await call();
        writer.write({ type: "tool-output-available", toolCallId, output, dynamic: true });
        writer.write({ type: "finish-step" });
        return output;
      };
      const unknown = limits.unknownAllergies ?? [];

      // A yes to the bill needs no AI: code places the order, which is instant and can't be misjudged.
      let problem: string | undefined;
      if (approved) {
        const output = await runTool("place_order", () => placeOrder(approved));
        if (!output.error) {
          const order = output.order as { restaurant: { name: string }; eta_minutes: number } | undefined;
          say(order ? placed[language](order.restaurant.name, order.eta_minutes) : askAgain[language](output.total as number));
          return;
        }
        problem = output.error.message; // For example, the bill expired. The model explains and shows a new one.
      }

      const [cart, orders, menu] = await Promise.all([viewCart(db, user), listOrders(db, user.id), dishesInCity(db, user, limits)]);

      // Nor does showing the bill for food that is already in the cart.
      if (!approved && cart.items.length > 0 && cart.problems.length === 0 && wantsBill(text, lastReply)) {
        const output = await runTool("preview_order", showBill);
        if (!output.error) {
          if (unknown.length) say(cannotCheck[language](unknown));
          say(askToPlace[language]);
          return;
        }
        problem = output.error.message;
      }

      const together = dishesAskedTogether(request, menu.available.keys());
      const result = streamText({
        model, tools,
        instructions: instructions({ user, limits, cart, orders, menu, request, together, problem, language, now }),
        messages: await convertToModelMessages(history, { tools: historyTools, ignoreIncompleteToolCalls: true }),
        stopWhen: isStepCount(MAX_STEPS),
        maxRetries: 2,
        // Per AI call, not per reply. firstChunkMs would miss a provider that never responds at all.
        timeout: { stepMs: timeoutMs, totalMs: Math.max(timeoutMs, TURN_TIMEOUT_MS) },
      });
      let reply = "", usedTools = false, stopped = "";
      for await (const chunk of toUIMessageStream({ stream: result.stream, sendStart: false, sendFinish: false, onError: explain })) {
        if (chunk.type === "text-delta") reply += chunk.delta;
        if (chunk.type === "tool-input-available") usedTools = true;
        // The SDK ends a timed-out reply silently, so that needs a message too.
        if (chunk.type === "error") stopped ||= chunk.errorText;
        else if (chunk.type === "abort") stopped ||= "Genie is taking too long to reply. Your cart is safe. Please try again.";
        else writer.write(chunk);
      }
      if (stopped && !pendingBill()) {
        failed = true;
        writer.write({ type: "error", errorText: stopped });
        return;
      }
      if (stopped) say(soFar[language]); // The bill is ready, so the customer can still order without the AI.
      else {
        const { inputTokens = 0, outputTokens = 0 } = await result.totalUsage;
        Object.assign(usage, { inputTokens, outputTokens });
        // "Dosa is already in your cart" leads nowhere, so show its bill.
        const wanted = usedTools || reply.includes("?") ? [] : dishesWanted(request, menu.available.keys());
        if (wanted.length > 0) {
          const now = await viewCart(db, user);
          const inCart = new Set(namedDishes(now.items.map((i) => i.name).join(" | "), menu.available.keys()));
          if (now.problems.length === 0 && wanted.every((d) => inCart.has(d))) await runTool("preview_order", showBill);
        }
      }
      const notes: string[] = [];
      if (pendingBill() && together.length) {
        const cartNow = await viewCart(db, user);
        const mentioned = new Set(namedDishes([reply, ...cartNow.items.map((i) => i.name)].join(" | "), menu.available.keys()));
        const missing = together.filter((d) => !mentioned.has(d));
        if (missing.length) notes.push(leftOut[language](missing));
      }
      if (unknown.length && (pendingBill() || chatLimits([messages.at(-1)!]).unknownAllergies?.length)) notes.push(cannotCheck[language](unknown));
      notes.forEach(say);
      // With a bill on screen, the last question is always this one, so a yes can't mean anything else.
      if (pendingBill()) {
        if (notes.length || !asksToPlace(reply)) say(askToPlace[language]);
      } else if (claimsToAdd(reply) && (await viewCart(db, user)).items.length === 0) {
        say(notAdded[language]); // The model said it added food but never did.
      } else if (asksWithoutQuestion(reply)) say(whichDish[language]);
    },
    onEnd: async ({ messages: all }) => {
      await saveChat(db, user.id, failed ? markFailed(all, messageId) : all, failed ? null : pendingBill());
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
