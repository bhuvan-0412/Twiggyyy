import type { UIMessage } from "ai";
import { isOurNote } from "./replies";

const HISTORY = 12;
/** "Try again" and similar, with nothing else in the message. */
const RETRY = /^\s*(?:(?:please|pls|ok|okay|hello|hi|hey)[\s,]*)*(?:(?:try|do|send|run)\s+(?:it\s+|that\s+)?again|retry|again|continue|hello|phir se(?: karo| try karo)?|dobara(?: karo| try karo)?|फिर से(?: करो)?|दोबारा(?: करो)?)?[\s,]*(?:please|pls)?[\s.!?]*$/iu;

export const textOf = (m: UIMessage) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ");

/** Marks a message whose reply broke off, so it isn't answered later by mistake. */
export const markFailed = (messages: UIMessage[], id: string): UIMessage[] => messages.map((m) => (m.id === id ? { ...m, metadata: { failed: true } } : m));

/** Splits off messages that never got a proper reply, together with any half-finished reply. The newest message is always kept. */
function splitUnanswered(messages: UIMessage[]) {
  const answered: UIMessage[] = [];
  let unanswered: UIMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    const [message, next] = [messages[i]!, messages[i + 1]];
    if (message.role !== "user" || !next) { answered.push(message); continue; }
    const failed = (message.metadata as { failed?: boolean } | undefined)?.failed;
    if (!failed && next.role === "assistant") { answered.push(message); unanswered = []; continue; }
    unanswered.push(message);
    if (next.role === "assistant") i++;
  }
  return { answered, unanswered };
}

/**
 * What the model reads: recent messages that were answered, and the new one. If the customer only says "try again",
 * the new one becomes the request that failed. Private reasoning and sentences our code adds are left out, because
 * the model would copy them.
 *
 * Limits are still read from every message, so an allergy mentioned in a failed one is never lost.
 */
export function modelHistory(messages: UIMessage[]): UIMessage[] {
  const { answered, unanswered } = splitUnanswered(messages);
  const newest = answered.at(-1)!;
  const failedRequest = RETRY.test(textOf(newest)) ? unanswered.findLast((m) => !RETRY.test(textOf(m))) : undefined;
  const tail = [...answered.slice(0, -1), failedRequest ?? newest].slice(-HISTORY)
    .map((m) => ({ ...m, parts: m.parts.filter((p) => p.type !== "reasoning" && !(p.type === "text" && isOurNote(p.text))) }));
  return tail.slice(Math.max(0, tail.findIndex((m) => m.role === "user")));
}
