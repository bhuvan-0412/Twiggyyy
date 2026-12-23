"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, isToolUIPart, getToolName, type UIMessage } from "ai";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Allergen, Diet } from "@/server/domain";
import { api, rupees, type Cart, type Order } from "./api";
import { CartPanel } from "./cart-panel";
import { BillCard, OrderCard, SecondConfirmCard, type Bill as BillOutput } from "./order-cards";

type Props = { name: string; diet: Diet; allergens: Allergen[]; city: string; initialMessages: UIMessage[]; initialCart: Cart };
type Output = Record<string, unknown> & { error?: { message: string } };

const DIET_NAMES: Record<Diet, string> = { veg: "vegetarian", jain: "Jain", eggetarian: "eggetarian", nonveg: "" };
const SUGGESTIONS = ["Something spicy under ₹300, within 40 minutes", "A light lunch", "Bhai, kuch meetha mangwa do"];

// The server keeps the conversation, so only the new message is sent.
const transport = new DefaultChatTransport({
  api: "/api/chat",
  prepareSendMessagesRequest: ({ messages }) => ({
    body: { text: messages.at(-1)!.parts.map((p) => (p.type === "text" ? p.text : "")).join("") },
  }),
});

export function Genie({ name, diet, allergens, city, initialMessages, initialCart }: Props) {
  const { messages, sendMessage, setMessages, status, error } = useChat({ messages: initialMessages, transport });
  const [cart, setCart] = useState(initialCart);
  const [cartError, setCartError] = useState("");
  const [input, setInput] = useState("");
  const composer = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const busy = status === "submitted" || status === "streaming";

  const refreshCart = useCallback(() => { api<Cart>("/api/cart").then(setCart).catch(() => {}); }, []);
  // Every finished tool call may have changed the cart.
  const finishedTools = messages.reduce((n, m) => n + m.parts.filter((p) => isToolUIPart(p) && p.state === "output-available").length, 0);
  useEffect(refreshCart, [finishedTools, refreshCart]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages, status]);

  // Between steps there is nothing new to show, so say that Genie is still working.
  const lastPart = messages.at(-1)?.parts.at(-1);
  const waiting = busy && !(messages.at(-1)?.role === "assistant" && lastPart?.type === "text");

  const send = (text: string) => {
    if (!text.trim() || busy) return;
    void sendMessage({ text: text.trim() });
    setInput("");
  };
  const submit = (event: FormEvent) => { event.preventDefault(); send(input); };
  const changeQuantity = async (dish_id: string, quantity: number) => {
    setCartError("");
    try { setCart(await api<Cart>("/api/cart", "POST", { dish_id, quantity, mode: "set" })); }
    catch (e) { setCartError((e as Error).message); }
  };
  const startAgain = async () => { try { await api("/api/chat", "DELETE"); setMessages([]); } catch (e) { setCartError((e as Error).message); } };
  const logOut = async () => { await api("/api/auth/logout", "POST").catch(() => {}); window.location.assign("/login"); };

  const panel = <CartPanel cart={cart} disabled={busy} error={cartError} onQuantity={changeQuantity} onReview={() => send("Show me the bill")} />;
  const count = cart.items.reduce((n, i) => n + i.quantity, 0);

  return (
    <div className="app">
      <header className="top">
        <h1 className="brand">Twiggy Genie</h1>
        <nav>
          {messages.length > 0 && <button className="link" disabled={busy} onClick={startAgain}>New chat</button>}
          <Link href="/profile">Profile</Link>
          <button className="link" onClick={logOut}>Log out</button>
        </nav>
      </header>

      <details className="cart-mobile"><summary>Cart<span className="num">{count === 0 ? "Empty" : `${count} · ${rupees(cart.total)}`}</span></summary>{panel}</details>

      <main className="chat">
        <div className="messages" role="log" aria-label="Conversation">
          {messages.length === 0 && (
            <div className="welcome">
              <h2>What would you like to eat, {name.split(" ")[0]}?</h2>
              <p className="muted">Delivering in {city}. Genie only picks food that fits your {diet === "nonveg" ? "" : `${DIET_NAMES[diet]} diet`}
                {diet !== "nonveg" && allergens.length > 0 ? " and " : ""}{allergens.length > 0 ? `${allergens.join(", ").replaceAll("_", " ")} allergy` : ""}
                {diet === "nonveg" && allergens.length === 0 ? "request" : ""}.</p>
              <div className="suggestions">{SUGGESTIONS.map((s) => <button key={s} className="secondary" onClick={() => send(s)}>{s}</button>)}</div>
            </div>
          )}
          {messages.map((m, i) => (
            <Message key={m.id} message={m} cart={cart} active={i === messages.length - 1 && !busy} onYes={() => send("Yes, place the order")} onChange={() => composer.current?.focus()} />
          ))}
          {waiting && <p className="muted" role="status">Genie is thinking…</p>}
          {error && <p className="error" role="alert">{friendly(error)}</p>}
          <div ref={end} />
        </div>
        <form className="composer" onSubmit={submit}>
          <label className="sr-only" htmlFor="message">Message Genie</label>
          <textarea id="message" ref={composer} rows={1} maxLength={1000} value={input} placeholder="Paneer biryani for two"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(input); } }} />
          <button className="primary" disabled={busy || !input.trim()}>Send</button>
        </form>
      </main>

      <aside className="cart" aria-label="Your cart"><h2>Your cart</h2>{panel}</aside>
    </div>
  );
}

/** False once the cart has been edited, when the bill on screen can no longer be approved. */
const sameItems = (bill: Cart["items"], cart: Cart["items"]) => {
  const key = (items: Cart["items"]) => items.map((i) => `${i.dish_id}x${i.quantity}`).join();
  return key(bill) === key(cart);
};

/** Our API sends errors as JSON; anything else gets a plain message. */
function friendly(error: Error) {
  try { return (JSON.parse(error.message) as { error: { message: string } }).error.message; }
  catch { return error.message.startsWith("Genie") ? error.message : "Genie couldn't reply. Check your connection and try again."; }
}

const TOOL_LABELS: Record<string, [doing: string, done: string]> = {
  search_restaurants: ["Searching restaurants", "Searched restaurants"], get_menu: ["Reading a menu", "Read a menu"],
  add_to_cart: ["Updating the cart", "Updated the cart"], view_cart: ["Checking the cart", "Checked the cart"],
  preview_order: ["Preparing the bill", "Prepared the bill"], place_order: ["Placing the order", "Placed the order"],
  track_order: ["Checking the order", "Checked the order"], cancel_order: ["Cancelling the order", "Cancelled the order"],
};

type MessageProps = { message: UIMessage; cart: Cart; active: boolean; onYes: () => void; onChange: () => void };

function Message({ message, cart, active, onYes, onChange }: MessageProps) {
  if (message.role === "user") {
    return <p className="bubble">{message.parts.map((p) => (p.type === "text" ? p.text : "")).join("")}</p>;
  }
  const outputs = message.parts.flatMap((p) => (isToolUIPart(p) && p.state === "output-available" && !(p.output as Output).error
    ? [{ tool: getToolName(p), output: p.output as Output }] : []));
  // Only the newest card matters: an earlier bill in the same reply is already out of date.
  const card = outputs.findLast((o) => ["add_to_cart", "preview_order", "place_order", "track_order", "cancel_order"].includes(o.tool));
  const bill = (card?.tool === "preview_order" ? card.output : card?.tool === "add_to_cart" ? card.output.bill : undefined) as BillOutput | undefined;
  return (
    <article className="reply">
      {message.parts.map((part, i) => {
        if (part.type === "text") return part.text.trim() ? <p key={i} className="text">{part.text}</p> : null;
        return isToolUIPart(part) ? <Tool key={i} part={part} /> : null;
      })}
      {bill && <BillCard bill={bill} active={active && cart.problems.length === 0 && sameItems(bill.items, cart.items)} onYes={onYes} onChange={onChange} />}
      {card?.tool === "place_order" && (card.output.placed
        ? <OrderCard initial={card.output.order as Order} />
        : <SecondConfirmCard total={card.output.total as number} active={active} onYes={onYes} onChange={onChange} />)}
      {(card?.tool === "track_order" || card?.tool === "cancel_order") && <OrderCard initial={card.output as unknown as Order} />}
    </article>
  );
}

function Tool({ part }: { part: Extract<UIMessage["parts"][number], { toolCallId: string }> }) {
  const name = getToolName(part);
  const [doing, done] = TOOL_LABELS[name] ?? [name, name];
  const output = part.state === "output-available" ? (part.output as Output) : undefined;
  const failed = part.state === "output-error" || output?.error || output?.placed === false;
  const label = output?.error ? `${doing}: stopped` : output?.placed === false ? "Asked for a second yes" : output ? done : failed ? `${doing}: failed` : `${doing}…`;
  return (
    <details className="tool" data-state={failed ? "stopped" : output ? "done" : "running"}>
      <summary>{label}</summary>
      <dl>
        <dt>Tool</dt><dd><code>{name}</code></dd>
        {part.input != null && Object.keys(part.input).length > 0 && <><dt>Sent</dt><dd><code>{JSON.stringify(part.input)}</code></dd></>}
        {output && <><dt>Result</dt><dd>{output.error ? output.error.message : summary(name, output)}</dd></>}
      </dl>
    </details>
  );
}

function summary(name: string, output: Output): string {
  if (name === "search_restaurants") {
    const hidden = output.hidden_unsafe_dishes as number;
    return `${output.total_restaurants} restaurants matched.${hidden ? ` ${hidden} dishes left out because of your diet or allergies.` : ""}`;
  }
  if (name === "get_menu") return `${(output.dishes as unknown[]).length} dishes`;
  if (typeof output.total === "number") return `Total ${rupees(output.total)}`;
  return typeof output.status === "string" ? output.status : "Done";
}
