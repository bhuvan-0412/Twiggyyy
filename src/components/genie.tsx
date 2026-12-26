"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, isToolUIPart, getToolName, type UIMessage } from "ai";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Allergen, Diet } from "@/server/domain";
import { api, errorCode, rupees, type Cart, type Order } from "./api";
import { AppHeader } from "./app-header";
import { CartPanel } from "./cart-panel";
import type { RestaurantCard } from "./browse";
import { HomeScreen } from "./home";
import { Icon } from "./icons";
import { RestaurantScreen } from "./restaurant";
import type { suggestionsFor } from "./suggestions";
import { setVolume, speak, spokenBill, stopSpeaking, useGenieVoice } from "./speak";
import { useVoice, type VoiceLanguage } from "./voice";
import { BillCard, OrderCard, SecondConfirmCard, type Bill as BillOutput } from "./order-cards";

type Props = { name: string; diet: Diet; allergens: Allergen[]; city: string; initialMessages: UIMessage[]; initialCart: Cart; suggestions: ReturnType<typeof suggestionsFor>; restaurants: RestaurantCard[] };
type Output = Record<string, unknown> & { error?: { message: string } };

const SAFE_NAMES: Record<Diet, string> = { veg: "Vegetarian", jain: "Jain-friendly", eggetarian: "Eggetarian", nonveg: "" };

/** What we checked for this customer, in a few words. */
function safetyLine(diet: Diet, allergens: Allergen[]) {
  const checks = [...(diet === "nonveg" ? [] : [SAFE_NAMES[diet]]), ...allergens.map((a) => `no ${a.replaceAll("_", " ")}`)];
  return checks.join(", ") || "Nothing to avoid";
}

// The server keeps the conversation, so only the new message is sent.
const transport = new DefaultChatTransport({
  api: "/api/chat",
  prepareSendMessagesRequest: ({ messages }) => ({
    body: { text: messages.at(-1)!.parts.map((p) => (p.type === "text" ? p.text : "")).join("") },
  }),
});

export function Genie({ name, diet, allergens, city, initialMessages, initialCart, suggestions, restaurants }: Props) {
  const { messages, sendMessage, setMessages, status, error } = useChat({ messages: initialMessages, transport });
  const [cart, setCart] = useState(initialCart);
  const [cartError, setCartError] = useState("");
  const [input, setInput] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const cartSheet = useRef<HTMLDialogElement>(null);
  const [atHome, setAtHome] = useState(initialMessages.length === 0);
  const busy = status === "submitted" || status === "streaming";

  // The restaurant being viewed is in the address, so the browser's Back button closes it.
  const restaurantId = useSearchParams().get("restaurant");
  const openRestaurant = (id: string) => { quiet(); setCartError(""); window.history.pushState(null, "", `/?restaurant=${id}`); main.current?.scrollTo(0, 0); };
  const closeRestaurant = () => window.history.pushState(null, "", "/");
  const main = useRef<HTMLDivElement>(null);
  const homeScroll = useRef(0);
  const swapDialog = useRef<HTMLDialogElement>(null);
  const [swap, setSwap] = useState<{ dish_id: string; quantity: number }>();

  const refreshCart = useCallback(() => { api<Cart>("/api/cart").then(setCart).catch(() => {}); }, []);
  // Every finished tool call may have changed the cart.
  const finishedTools = messages.reduce((n, m) => n + m.parts.filter((p) => isToolUIPart(p) && p.state === "output-available").length, 0);
  // Back on the start screen, return to where they were in the list.
  useEffect(() => { if (restaurantId === null) main.current?.scrollTo(0, homeScroll.current); }, [restaurantId]);
  useEffect(refreshCart, [finishedTools, refreshCart]);
  useEffect(() => { if (!atHome) end.current?.scrollIntoView({ block: "end" }); }, [messages, status, atHome]);

  // Between steps there is nothing new to show, so say that Genie is still working.
  const lastPart = messages.at(-1)?.parts.at(-1);
  const waiting = busy && !(messages.at(-1)?.role === "assistant" && lastPart?.type === "text");

  // A spoken message gets a spoken reply, and then the microphone opens again. A typed one stays silent.
  const [language, setLanguage] = useState<VoiceLanguage>("en-IN");
  const readAloud = useRef(false);
  const voice = useVoice({ onText: setInput, onSend: (text) => { send(text); readAloud.current = true; } });
  const { volume, speaking } = useGenieVoice();
  const lastVolume = useRef(1);
  const quiet = () => { readAloud.current = false; voice.cancel(); stopSpeaking(); };
  const listenAgain = useRef(() => {});
  useEffect(() => { listenAgain.current = () => { if (!busy && !input && !document.hidden) void voice.start(language, ""); }; });
  useEffect(() => {
    if (busy || !readAloud.current) return;
    readAloud.current = false;
    const reply = messages.at(-1);
    if (reply?.role === "assistant" && !error) speak(spokenReply(reply), () => listenAgain.current());
  }, [busy, messages, error]);

  const send = (text: string) => {
    if (!text.trim() || busy) return;
    quiet();
    void sendMessage({ text: text.trim() });
    setInput("");
    setAtHome(false);
    cartSheet.current?.close();
  };
  const submit = (event: FormEvent) => { event.preventDefault(); sendInput(); };
  // While listening, wait for the last words first.
  const sendInput = () => (voice.listening ? voice.send() : send(input));
  const changeQuantity = async (dish_id: string, quantity: number) => {
    setCartError("");
    try { setCart(await api<Cart>("/api/cart", "POST", { dish_id, quantity, mode: "set" })); }
    catch (e) {
      if (errorCode(e) !== "DIFFERENT_RESTAURANT") return setCartError((e as Error).message);
      setSwap({ dish_id, quantity });
      swapDialog.current?.showModal();
    }
  };
  const startNewCart = async () => {
    swapDialog.current?.close();
    try { setCart(await api<Cart>("/api/cart", "POST", { ...swap, mode: "set", replace_cart: true })); } catch (e) { setCartError((e as Error).message); }
  };
  const startAgain = async () => { quiet(); setInput(""); try { await api("/api/chat", "DELETE"); setMessages([]); setAtHome(true); } catch (e) { setCartError((e as Error).message); } };

  const panel = <CartPanel cart={cart} disabled={busy} error={cartError} onQuantity={changeQuantity} onReview={() => send("Show me the bill")} />;
  const count = cart.items.reduce((n, i) => n + i.quantity, 0);
  const safety = safetyLine(diet, allergens);
  const cartButton = (
    <button className="round cart-button" onClick={() => cartSheet.current?.showModal()} aria-label={count === 0 ? "Cart, empty" : `Cart, ${count} ${count === 1 ? "item" : "items"}, ${rupees(cart.total)}`}>
      <Icon name="cart" />{count > 0 && <span className="num">{count}</span>}
    </button>
  );

  const voiceStatus = voice.soon ? "Sending soon. Keep talking to add more."
    : voice.listening ? (input.trim() ? 'Listening. Say "send it" when you\'re done.' : "Listening. Take your time.")
    : voice.checking ? "Checking what you said…" : speaking ? "Genie is speaking" : voice.problem || (volume === 0 ? "Genie is muted" : "Speak to hear the reply");

  const composer = (
    <form className="composer" onSubmit={submit}>
      <div className="ask">
        <label className="sr-only" htmlFor="message">Message Genie</label>
        <textarea id="message" ref={field} rows={1} maxLength={1000} value={input} placeholder="Type what you'd like"
          onChange={(e) => { voice.cancel(); setInput(e.target.value); }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); sendInput(); } }} />
        {voice.supported && (
          <button type="button" className="round mic" aria-pressed={voice.listening} disabled={busy || voice.checking}
            aria-label={voice.listening ? "Stop listening and edit the message" : "Speak your message"} onClick={() => (voice.listening ? voice.keep() : voice.start(language, input))}>
            <Icon name={voice.listening ? "stop" : "mic"} size={22} />
          </button>
        )}
        <button className="round send" aria-label="Send" disabled={busy || !input.trim()}><Icon name="send" size={22} /></button>
      </div>
      {voice.supported && (
        <div className="voice">
          <span role="status">{voiceStatus}</span>
          <div className="volume">
            <button type="button" aria-label="Mute Genie" aria-pressed={volume === 0} onClick={() => { if (volume > 0) lastVolume.current = volume; setVolume(volume > 0 ? 0 : lastVolume.current, !busy && !voice.listening); }}>
              <Icon name={volume === 0 ? "muted" : "speaker"} size={20} />
            </button>
            <input type="range" min={0} max={100} step={5} value={Math.round(volume * 100)} aria-label="Genie's volume" aria-valuetext={`${Math.round(volume * 100)}%`}
              onChange={(e) => setVolume(Number(e.target.value) / 100, !busy && !voice.listening)} />
          </div>
          <label><span className="sr-only">Voice language</span><select value={language} disabled={voice.listening} onChange={(e) => setLanguage(e.target.value as VoiceLanguage)}>
            <option value="en-IN">English or Hinglish</option><option value="hi-IN">हिन्दी</option>
          </select></label>
        </div>
      )}
    </form>
  );

  return (
    <div className="app" data-view={atHome ? "home" : "chat"} data-cart={count > 0 || undefined}>
      <AppHeader city={city} onHome={() => setAtHome(true)}>{cartButton}</AppHeader>

      <main className="main" ref={main}>
        {atHome ? <>
          <div className="home" hidden={restaurantId !== null}>
            <HomeScreen name={name} city={city} safety={safety} restaurants={restaurants} suggestions={suggestions} disabled={busy} onAsk={send}
              onOpen={(id) => { homeScroll.current = main.current?.scrollTop ?? 0; openRestaurant(id); }}
              onContinue={messages.length > 0 ? () => setAtHome(false) : undefined}>{composer}</HomeScreen>
          </div>
          {restaurantId !== null && <RestaurantScreen key={restaurantId} id={restaurantId} safety={safety} cart={cart} disabled={busy} error={cartError} onQuantity={changeQuantity} onBack={closeRestaurant} />}
        </> : <div className="panel chat">
          <header className="chat-header">
            <button className="round" aria-label="Back to the start screen" onClick={() => setAtHome(true)}><Icon name="back" /></button>
            <h1>Genie</h1>
            <button className="link" disabled={busy} onClick={startAgain}>New chat</button>
            {cartButton}
          </header>
          <div className="messages" role="log" aria-label="Conversation">
            {messages.map((m, i) => (
              <Message key={m.id} message={m} cart={cart} safety={safety} active={i === messages.length - 1 && !busy} onYes={() => send("Yes, place the order")} onChange={() => field.current?.focus()} />
            ))}
            {waiting && <p className="thinking" role="status">Genie is working on it<i /><i /><i /></p>}
            {error && <div role="alert"><p className="error">{friendly(error)}</p><button type="button" className="link" disabled={busy} onClick={() => send("Try again")}>Try again</button></div>}
            <div ref={end} />
          </div>
          {composer}
        </div>}
      </main>

      {atHome && count > 0 && (
        <button className="cart-bar" onClick={() => cartSheet.current?.showModal()}><span>{count} {count === 1 ? "item" : "items"}, <strong className="num">{rupees(cart.total)}</strong></span><span>View cart</span></button>
      )}
      <aside className="panel cart" aria-label="Your cart"><h2>Your cart</h2>{panel}</aside>
      {/* On phones the cart opens over the page. A click on the backdrop lands on the dialog itself. */}
      <dialog ref={cartSheet} className="cart-sheet" aria-label="Your cart" onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
        <div><header><h2>Your cart</h2><button className="round" aria-label="Close the cart" onClick={() => cartSheet.current?.close()}><Icon name="close" /></button></header>{panel}</div>
      </dialog>
      <dialog ref={swapDialog} className="ask-dialog panel" aria-labelledby="swap-title">
        <h2 id="swap-title">Start a new cart?</h2>
        <p>Your cart has food from {cart.restaurant?.name}. One order can only come from one restaurant.</p>
        <div className="actions"><button className="primary" onClick={startNewCart}>Start a new cart</button><button className="secondary" onClick={() => swapDialog.current?.close()}>Keep my cart</button></div>
      </dialog>
    </div>
  );
}

/** The words of a reply. With a bill, the dishes and total come before the final question, since a listener may not be looking. */
function spokenReply(message: UIMessage): string {
  const text = message.parts.flatMap((p) => (p.type === "text" && p.text.trim() ? [p.text.trim()] : [])).join(" ");
  const bill = message.parts.flatMap((p) => {
    if (!isToolUIPart(p) || p.state !== "output-available") return [];
    const output = p.output as Output;
    return getToolName(p) === "add_to_cart" ? [output.bill as BillOutput | undefined] : getToolName(p) === "preview_order" && !output.error ? [output as unknown as BillOutput] : [];
  }).at(-1);
  if (!bill) return text;
  return spokenBill(text, { restaurant: bill.restaurant.name, items: bill.items, total: bill.total });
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

type MessageProps = { message: UIMessage; cart: Cart; safety: string; active: boolean; onYes: () => void; onChange: () => void };

function Message({ message, cart, safety, active, onYes, onChange }: MessageProps) {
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
      {bill && <BillCard bill={bill} safety={safety} active={active && cart.problems.length === 0 && sameItems(bill.items, cart.items)} onYes={onYes} onChange={onChange} />}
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
  const failed = part.state === "output-error" || output?.error;
  const asked = output?.placed === false;
  const label = output?.error ? `${doing}: stopped` : asked ? "Asked for a second yes" : output ? done : failed ? `${doing}: failed` : `${doing}…`;
  return (
    <details className="tool" data-state={failed ? "stopped" : asked ? "asked" : output ? "done" : "running"}>
      <summary><Icon name={failed ? "blocked" : asked ? "shield" : "check"} size={16} />{label}</summary>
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
