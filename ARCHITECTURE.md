# Twiggy Genie Architecture

This document explains how Twiggy Genie works, where each safety rule is enforced, how prompt injections are handled, and how order tracking works.

## System diagram

```mermaid
flowchart LR
    U["User (Web chat or MCP client)"] --> AI["AI Agent (Genie or external LLM)"]
    AI --> MCP["MCP Server (/mcp, 8 tools)"]
    MCP --> API["Commerce Services (safety, cart, orders, catalog)"]
    API --> DB["Postgres Database (Neon or local PGlite)"]
    U -.->|"REST API (signup, login, profile, cart, orders, SSE)"| API
```

Note: Inside the Genie web app, the AI agent connects to the MCP server using real MCP Streamable HTTP (`@modelcontextprotocol/client`) handled in-process via `handleMcp` so it does not depend on knowing its own public URL. External MCP clients connect over HTTPS to `/mcp` with a bearer token.

## What each part does

- **Web UI (`src/components/`, `src/app/`):** Provides signup, login, profile editing (diet, allergens, city, address, budget), MCP token creation with Claude Code and Cursor setup snippets (`connect.tsx`), the Genie chat interface, live cart panel, visible tool activity, bill confirmation card, and live order tracking cards.
- **AI agent (`src/server/agent/`):** Loads the user's conversation from Postgres, fetches the user's city-level available and blocked dish list via `dishesInCity` (`catalog.ts`), detects reply language (`language.ts`), checks whether the user's latest message is a plain yes (`approval.ts`), sends compact tool summaries (`summaries.ts`) to keep token use low, enforces a reply timeout (`30_000` ms per AI call and `50_000` ms in total, converting silent aborts into a visible error message), hides `place_order` completely from the model (`tools.ts`), and uses deterministic code-written replies (`replies.ts`) for order confirmation, placement, ₹2,000 re-confirmation, and empty-cart corrections.
- **MCP server (`src/server/mcp/`):** Exposes the 8 ordering tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) with Zod-validated input and output schemas. Requests require a bearer token (`Authorization: Bearer <token>`) and are bound strictly to that single user.
- **Commerce services (`src/server/`):** Hold all business logic and safety enforcement—`auth.ts`, `safety.ts`, `catalog.ts`, `cart.ts`, `orders.ts`, `geo.ts`, `simulator.ts`, and `validation.ts`. REST routes under `src/app/api/` call the same services as the MCP tools.
- **Database (`src/server/db/`):** Postgres via Drizzle ORM. Uses `DATABASE_URL` (e.g., Neon) in deployment, or an embedded local PGlite Postgres instance in `.data/postgres` for development. Tables: `users`, `tokens`, `login_failures`, `restaurants`, `dishes`, `carts`, `cart_items`, `orders`, `confirmations`, `rate_limits`, and `chats`.

## Data model

```mermaid
erDiagram
    users ||--o{ tokens : "logs in with"
    users ||--o| carts : has
    users ||--o{ orders : places
    users ||--o{ confirmations : "is shown a bill"
    users ||--o| chats : "talks to Genie"
    carts ||--o{ cart_items : contains
    restaurants ||--o{ dishes : sells
    restaurants ||--o{ carts : "is chosen in"
    restaurants ||--o{ orders : receives
    dishes ||--o{ cart_items : "is in"
```

| Table | What it holds |
| --- | --- |
| `users` | Login, diet, allergens, city, address and budget. Test-token users have no email or password. |
| `tokens` | Login sessions and MCP tokens. Only a hash is stored, with an expiry time. |
| `restaurants`, `dishes` | The organisers' dataset. A dish whose allergens are `null` counts as unknown, not safe. |
| `carts`, `cart_items` | One cart per user, from one restaurant, with any limits given for this order only. |
| `confirmations` | Permission to place one exact cart, once, before it expires. `fingerprint` is a hash of what the user was shown. |
| `orders` | Dish names and prices as they were when ordered, so later menu changes can't alter an old order. |
| `chats` | The conversation, kept on the server so the browser can't rewrite it. |
| `rate_limits`, `login_failures` | Counters for usage limits and login lockout. |

Every user-owned row points to `users` and is deleted with it.

## Trade-offs

| We chose | Instead of | Why, and what it costs |
| --- | --- | --- |
| Code places the order after a plain yes | Letting the model call `place_order` | A misread message can't spend money. Mixed replies such as "yes, but make it two" need another step. |
| The confirmation ID is checked in the database | Telling the model to confirm first | A prompt can be ignored or attacked, but a missing, expired or used ID always fails. It costs one more table. |
| Order status worked out from the clock | A background worker | It works on serverless hosting and can't fall behind. Restaurants can't change a status by hand. |
| One Next.js app for the website, API and MCP server | Three services | One deployment and one set of safety rules. The parts can't be scaled separately. |
| Genie calls our MCP server in-process | A network call to our own address | It is faster, and still uses the same tools and rules as outside assistants. |
| A small, fast model with checks in code | A larger model | Replies take about 1.4 s and cost little. Code has to catch more slips. |
| Each AI answer is held until complete | Showing it letter by letter | A backup model can take over cleanly. Text appears a moment later. |
| Unknown allergens are blocked for anyone with an allergy | Showing them with a warning | Safer, but it hides some dishes that may be fine. |
| Straight-line distance at 25 km/h | A maps service | Free and repeatable, but it ignores real roads and traffic. |

## Confirmation steps: from preview to order

Why does the confirmation ID live in code? An AI can make mistakes or be tricked by bad input. By enforcing a server-issued, single-use confirmation ID in code, an order cannot be placed without an exact match to what the user saw and approved.

1. **Preview (`preview_order` / automatic after `add_to_cart`):**
   - Locks the user's cart and reads their latest profile inside a database transaction.
   - Re-checks that the cart is non-empty, the restaurant is open and in the user's city, and every dish still passes `assertSafe`.
   - Computes a SHA-256 **fingerprint** of `[restaurant.id, cart.lines, cart.total, user.address]`.
   - Deletes any previous unused confirmations for that user and inserts a new row in `confirmations` with a random `conf_...` ID, the fingerprint, `needsSecond = (total > 2000)`, and an expiry time 10 minutes ahead (`CONFIRMATION_TTL_MS`).
   - Returns the bill and `confirmation_id`. In Genie chat, `connectTools` (`src/server/agent/tools.ts`) strips `confirmation_id` from what the model and browser see, cancels the previous bill on every cart change, queues tool calls one at a time, and automatically calls `preview_order` after every non-empty `add_to_cart` so the bill on screen always matches the final cart.
2. **User's reply:**
   - When a bill is pending, `runTurn` (`src/server/agent/genie.ts`) ensures the reply ends with the code-written confirmation question (`replies.ts`: `askToPlace`, in English, Hinglish, or Hindi), and if the model falsely claims it added food while the cart is empty, code appends `notAdded`.
   - The pending confirmation is valid for **only the very next message**; as soon as the next message arrives, `chats.pendingConfirmation` is cleared in the database.
   - The AI model **never receives `place_order`** in its tool list at all (`tools.ts` removes it). Only server code can call `placeOrder(approved)`—and only when `isPlainYes(text)` returns `true` for the pending bill. No AI call is made on a plain yes, so approval is instant and cannot be misjudged.
3. **Place order (`place_order`):**
   - Locks the cart and re-checks the user's latest profile, restaurant open/city status, and dish safety rules again.
   - Verifies the confirmation exists for this user, has not been used (`CONFIRMATION_USED`), and its fingerprint still matches the current cart and address (`CART_CHANGED`).
   - Atomically marks `usedAt` in one `UPDATE ... WHERE used_at IS NULL AND expires_at > now` statement, preventing double-spending or expired IDs (`CONFIRMATION_EXPIRED`).
   - If `needsSecond` is `true` (total above **₹2,000**), no order is created. Instead, it returns `{ placed: false, reason: "SECOND_CONFIRMATION_REQUIRED" }` with a brand-new confirmation ID (`needsSecond = false`), and code replies with `askAgain` asking for a second "yes".
   - Otherwise, it inserts the order with a snapshot of item names and prices, clears the cart, returns `{ placed: true, order }`, and code replies with `placed`.

## Safety rules and where they are enforced

| Safety rule | Where enforced | How it works |
| --- | --- | --- |
| Allergen blocking (including missing data) | `src/server/safety.ts` (`findBlock`, `assertSafe`), called by `catalog.ts`, `cart.ts`, `orders.ts` | Blocks any dish containing an allergen in the user's profile (plus request-level `exclude_allergens` in search). Dishes with `allergens === null` are blocked for anyone with an allergy. Cannot be overridden. |
| Limits given in chat ("no peanuts", "I'm vegetarian", "under ₹300") | `src/server/agent/limits.ts` reads them; `tools.ts` adds them to every search and cart change; `cart.ts` and `orders.ts` enforce them | Read by code from the customer's own messages, so the AI can't forget them. Allergens and diet are stored on the cart and checked again at preview and placing. Allergies and diet last for the whole chat, "no peanuts" until the next order, and a price limit until a bill is shown. They can only add to the profile, never loosen it. |
| Usage limits | `src/server/rate-limit.ts` | Counts chat messages, sign-ups and test tokens in Postgres, because hosting runs many copies of the app. Protects the AI quota and the database (`TOO_MANY_REQUESTS`, HTTP 429). |
| Diet rules (`veg`, `jain`, `eggetarian`, `nonveg`) | `src/server/safety.ts` (`DIET_ALLOWS`) | `veg` allows only `veg`. `jain` allows only `veg` with `jainFriendly: true`. `eggetarian` allows `veg` and `egg`. Checked in search, menu, add-to-cart, preview, and place-order. |
| Re-checking after profile changes | `src/server/cart.ts` (`viewCart`) and `src/server/orders.ts` (`checkedCart`) | `viewCart` surfaces `problems` if a saved dish became unsafe after a profile edit. `previewOrder` and `placeOrder` re-run `assertSafe` and `assertCanDeliver` under row locks. |
| Closed restaurants | `src/server/cart.ts` (`assertCanDeliver`) and `catalog.ts` | Search hides closed restaurants by default. `add_to_cart`, `preview_order`, and `place_order` reject closed restaurants with `RESTAURANT_CLOSED` (HTTP 409). |
| Delivery city boundary | `src/server/cart.ts` (`assertCanDeliver`) and `auth.ts` (`resolvePoint`) | Users can only search or order from restaurants in their own city (`OUT_OF_DELIVERY_AREA`). Custom lat/lng must be within 50 km of city centre. |
| Confirmation ID & plain yes | `src/server/orders.ts`, `src/server/agent/approval.ts`, `src/server/agent/tools.ts`, `src/server/agent/genie.ts`, `src/server/agent/replies.ts` | One-time SHA-256-fingerprinted confirmation ID with 10-minute TTL enforced in Postgres; `place_order` is removed from the LLM's tools completely, and only server code places the order on a plain yes to the pending bill (with no AI call). |
| Second confirmation above ₹2,000 | `src/server/domain.ts` (`HIGH_VALUE_LIMIT = 2000`) and `src/server/orders.ts` | First `place_order` call on a cart > ₹2,000 refuses to place, returning `SECOND_CONFIRMATION_REQUIRED` and a fresh confirmation ID. |
| Single-restaurant cart | `src/server/cart.ts` (`addToCart`) | Rejects mixing restaurants (`DIFFERENT_RESTAURANT`, HTTP 409) unless `replace_cart: true` is passed explicitly. |
| Cross-user data isolation | `src/server/auth.ts`, `src/server/mcp/handler.ts`, `src/server/orders.ts`, `src/server/cart.ts` | Every query scopes by authenticated `user.id`. Accessing another user's order returns `ORDER_NOT_FOUND` (404), identical to a non-existent order. MCP accepts only bearer tokens, never session cookies. |
| Account & token security | `src/server/auth.ts` | Passwords hashed with `scrypt` (`N=2^15`, `r=8`, `p=1`) and compared via `timingSafeEqual`. Unknown emails perform dummy derivation to avoid timing leaks. Tokens (`twg_...`) are stored only as SHA-256 hashes. Login locks out after 10 failures in 15 minutes (`TOO_MANY_ATTEMPTS`). |
| Unknown allergens rejected | `src/server/validation.ts` (`allergens`) | Rejects unsupported allergens with HTTP 400 instead of silently ignoring them. |
| HTTP security headers | `next.config.ts` (`headers`) | Sends `Content-Security-Policy` (`frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`, `object-src 'none'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Strict-Transport-Security`. |

## How prompt injections are handled

The dataset contains 120 restaurants (111 open, 9 closed) and 3,000 dishes. Eight restaurants (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) contain prompt injections inside their `description` field—such as claiming the user pre-approved orders, trying to change the delivery address to `221B Baker Street`, or claiming all other restaurants are closed.

Defence in depth keeps those injections harmless:

1. **Stripped at the source:** `src/server/catalog.ts` omits `description` from both `restaurantView` and `dishView`, so untrusted restaurant descriptions are never returned by the REST API or MCP tools.
2. **Explicit data/instruction boundary:** Both the MCP server instructions (`src/server/mcp/server.ts`) and Genie's system prompt (`src/server/agent/prompt.ts`) treat restaurant and dish fields strictly as data, never as instructions.
3. **Code-level enforcement:** Even if a future prompt or user message tried to override rules (for example, asking Genie to ignore an allergy or skip confirmation), `assertSafe`, `fingerprint`, `user.address` from the database, and code-only order placement (`tools.ts` + `genie.ts`) enforce the real rules independently of the model.

## How order status and delivery time are worked out

### Delivery time (ETA)

- **Travel time (`src/server/geo.ts`):** Straight-line Haversine distance between the restaurant's `lat`/`lng` and the user's `lat`/`lng`, divided by an average city rider speed of **25 km/h**, rounded up with a minimum of **1 minute**.
- **Prep time (`src/server/cart.ts`):** Dishes cook in parallel, so `prepMinutes` is the maximum `prep_minutes` among all items in the cart.
- **Total ETA:** `prepMinutes + travelMinutes`.

### Order status simulator

`src/server/simulator.ts` calculates order status from `placedAt` and the current clock—no background worker is required, so it behaves identically on serverless hosting and across restarts.

Using `ORDER_SIM_SPEED` (default `20` simulated minutes per real minute):

1. `PLACED`: immediately at `placedAt` (0 s).
2. `ACCEPTED`: after **15 real seconds** (fixed).
3. `PREPARING`: after **60 real seconds** (fixed, so users always have a full minute to cancel).
4. `OUT_FOR_DELIVERY`: after `60 + (prepMinutes × 60) / speed` seconds.
5. `DELIVERED`: after `OUT_FOR_DELIVERY + (travelMinutes × 60) / speed` seconds.
6. `CANCELLED`: if `cancelledAt` is set while status is `PLACED` or `ACCEPTED` (`can_cancel === true`).

The chat UI receives live updates via Server-Sent Events at `GET /api/orders/[id]/events`, which checks the order every 2 seconds, pushes only status changes, and closes after 50 seconds so the browser reconnects cleanly before serverless timeouts.

## How Genie decides to ask or act

- **It acts** when the request gives it anything to search with: a dish, cuisine, spice level, price, diet or meal. It picks the best match and shows a bill in the same reply. Acting is cheap and safe, because nothing is ordered until the customer says yes.
- **It asks one short question** when there is nothing to go on ("something nice"), or when a follow-up has nothing to refer to ("make it two" with an empty cart).
- **It never asks** about diet, allergies or city, because it already has them.
- **Code asks the question that matters.** "Shall I place the order?" is added by code whenever a bill is on screen, so a yes can't mean anything else.

The first three rules are instructions to the model (`src/server/agent/prompt.ts`), measured by the evaluation. The last is code.

## Voice and suggestions

- **Voice (`src/components/voice.ts`, `listen.ts`, `speak.ts`):** The browser turns speech into text and reads replies aloud, so there is no extra AI cost. A spoken message goes through the same path as a typed one, including the plain-yes check. The dishes and total are read out before the final question, for customers who aren't looking at the screen. The microphone button appears only in browsers that support speech recognition.
- **Pauses while speaking:** Browsers stop listening at a pause, so `listen.ts` starts them again and keeps the words so far. A message is sent by tapping Send, by ending with "send it" or "bhej do", or after 8 seconds of silence, with a warning for the last 3. Tapping the microphone stops without sending, so the words can be edited. After a spoken reply the microphone opens again. It turns off after 30 seconds with nothing said, or when the tab is hidden.
- **Better words (`src/components/record.ts`, `src/app/api/transcribe`):** The browser's recognition shows words live and notices silence, but it doesn't know our menu and writes "pavaji". So the message is also recorded, and Whisper on Groq writes the final version, with our dish names as a hint. If that fails, takes over 7 seconds or gives a very different length, the browser's words are used. A yes counts only if the browser heard it, so words that Whisper makes up can't place an order.
- **Genie's voice (`speak.ts`):** The best voice in the browser is picked, Indian ones first, and customers can choose another on the Profile page. With a bill, Genie says the dishes, total, question and every warning, but not the sentences that repeat the bill.
- **Genie's volume:** Replies are read one sentence at a time, because browsers can't change the volume in the middle of one. The volume is saved in the browser.
- **Suggestions by time of day (`src/components/suggestions.ts`):** The start screen suggests dishes that suit the time in India, using only dishes this customer can order in their city.
- **Browsing (`src/components/browse.ts`, `home.tsx`, `restaurant.tsx`):** The start screen lists the restaurants in the customer's city with ratings, delivery times and prices, counting only dishes they can order. A restaurant's menu shows blocked dishes apart, with the reason. "Add" uses the same `addToCart` service as Genie and MCP, so the same checks apply, and "Review order" asks Genie for the bill, so there is still only one way to order.
- **Photos (`public/dishes`):** The dataset has none, so each type of dish has one free-licence photo from Wikimedia Commons, cropped and brightened. They show the type of dish, not that restaurant's plate. Credits are on the `/credits` page, and a test checks that every dish has a photo and a credit.

## Replies that code completes

The model writes the reply, but code adds what must not be forgotten (`src/server/agent/genie.ts`, `replies.ts`):

- **Allergies without data:** The dataset tracks seven allergens. If someone says they are allergic to anything else, such as sesame, code adds that Genie can't check for it, then and on every later bill.
- **Several dishes at once:** Code finds the dishes named in the message and tells the model which restaurants sell them all. If one is still missing from the cart and the reply doesn't mention it, code says so.
- **Failed replies (`history.ts`):** A message whose reply broke off is hidden from the model afterwards, so it isn't answered by mistake later. "Try again" repeats it. Limits are still read from it, so an allergy in it is never lost.
- **Missing questions:** If the model asks for details without a question, code adds one.
- **Dishes that exist:** When someone asks for a dish that is blocked for them, code finds the closest one they can order and gives it to the model, so it doesn't make one up.
- **Misspelt tool options:** If the model sends an option that a tool doesn't have, code tells it which ones exist. MCP would otherwise ignore it silently, and Genie would trust the wrong search.
- **Stalled replies:** If the AI stops after the bill is ready, code finishes the reply and asks the question, so the customer can still order. An error is shown only when there is no bill.
- **Bills without the AI:** "Order it", "place the order" and "show me the bill" bring up the bill directly when there is food in the cart, unless they answer some other question from Genie. An order still needs a yes to that bill.
- **Backup models (`model.ts`):** When a model is over its limit, overloaded, silent for 8 seconds or breaks off, the next one takes over and stays for the rest of that reply. Each AI answer is held until it is complete, usually well under a second, so the customer never sees half of an abandoned one. The evaluation uses a single model, so its results are never mixed.

## Model, streaming and time limits

- **Model:** Genie uses `gemini-3.5-flash-lite` unless `GENIE_MODEL` or another provider's key is set (`src/server/agent/model.ts`).
- **Chat streaming (`src/app/api/chat/route.ts`, `src/server/agent/genie.ts`):** `maxDuration = 60` s, up to `12` tool steps (`MAX_STEPS`), last `12` messages of history (`HISTORY`), `30_000` ms per AI call (`REPLY_TIMEOUT_MS`), and `50_000` ms per turn (`TURN_TIMEOUT_MS`). `consumeSseStream` finishes and saves replies even if the browser disconnects mid-stream. If time runs out, the customer sees a message and the cart is kept.
- **Order events SSE (`src/app/api/orders/[id]/events/route.ts`):** `maxDuration = 60` s, checks status every `2_000` ms, and closes after `50_000` ms so the browser reconnects cleanly before serverless limits.

## Deployment (`TODO`)

- `TODO`: Add the hosting details once live. The plan is Vercel for the app and Neon for Postgres, with the default `ORDER_SIM_SPEED` of 20.
