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

- **Web UI (`src/components/`, `src/app/`):** Provides signup, login, profile editing (diet, allergens, city, address, budget), the Genie chat interface, live cart panel, visible tool activity, bill confirmation card, and live order tracking cards.
- **AI agent (`src/server/agent/`):** Loads the user's conversation from Postgres, fetches the user's city-level available and blocked dish list via `dishesInCity` (`catalog.ts`), detects reply language (`language.ts`), checks whether the user's latest message is a plain yes (`approval.ts`), sends compact tool summaries (`summaries.ts`) to keep token use low, enforces a per-step reply timeout (`30_000` ms default, converting silent aborts into a visible error message), and wraps the MCP tools with an `OrderGate` (`tools.ts`).
- **MCP server (`src/server/mcp/`):** Exposes the 8 ordering tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) with Zod-validated input and output schemas. Requests require a bearer token (`Authorization: Bearer <token>`) and are bound strictly to that single user.
- **Commerce services (`src/server/`):** Hold all business logic and safety enforcement—`auth.ts`, `safety.ts`, `catalog.ts`, `cart.ts`, `orders.ts`, `geo.ts`, `simulator.ts`, and `validation.ts`. REST routes under `src/app/api/` call the same services as the MCP tools.
- **Database (`src/server/db/`):** Postgres via Drizzle ORM. Uses `DATABASE_URL` (e.g., Neon) in deployment, or an embedded local PGlite Postgres instance in `.data/postgres` for development. Tables: `users`, `tokens`, `login_failures`, `restaurants`, `dishes`, `carts`, `cart_items`, `orders`, `confirmations`, and `chats`.

## Confirmation steps: from preview to order

Why does the confirmation ID live in code? An AI can make mistakes or be tricked by bad input. By enforcing a server-issued, single-use confirmation ID in code, an order cannot be placed without an exact match to what the user saw and approved.

1. **Preview (`preview_order`):**
   - Locks the user's cart and reads their latest profile inside a database transaction.
   - Re-checks that the cart is non-empty, the restaurant is open and in the user's city, and every dish still passes `assertSafe`.
   - Computes a SHA-256 **fingerprint** of `[restaurant.id, cart.lines, cart.total, user.address]`.
   - Deletes any previous unused confirmations for that user and inserts a new row in `confirmations` with a random `conf_...` ID, the fingerprint, `needsSecond = (total > 2000)`, and an expiry time 10 minutes ahead (`CONFIRMATION_TTL_MS`).
   - Returns the bill and `confirmation_id`. In Genie chat, `OrderGate` strips `confirmation_id` from what the model sees and stores it in `chats.pendingConfirmation`.
2. **User's reply:**
   - The pending confirmation is valid for **only the very next message**; as soon as the next message arrives, `chats.pendingConfirmation` is cleared in the database.
   - `place_order` is hidden from the model's `activeTools` unless `isPlainYes(text)` returns `true` (and even if called directly, `OrderGate` rejects it without an approved ID).
   - If the user modifies the cart with `add_to_cart`, `OrderGate` clears any pending or approved confirmation so the old bill cannot be approved.
3. **Place order (`place_order`):**
   - Locks the cart and re-checks the user's latest profile, restaurant open/city status, and dish safety rules again.
   - Verifies the confirmation exists for this user, has not been used (`CONFIRMATION_USED`), and its fingerprint still matches the current cart and address (`CART_CHANGED`).
   - Atomically marks `usedAt` in one `UPDATE ... WHERE used_at IS NULL AND expires_at > now` statement, preventing double-spending or expired IDs (`CONFIRMATION_EXPIRED`).
   - If `needsSecond` is `true` (total above **₹2,000**), no order is created. Instead, it returns `{ placed: false, reason: "SECOND_CONFIRMATION_REQUIRED" }` with a brand-new confirmation ID (`needsSecond = false`). The user must say "yes" a second time.
   - Otherwise, it inserts the order with a snapshot of item names and prices, clears the cart, and returns `{ placed: true, order }`.

## Safety rules and where they are enforced

| Safety rule | Where enforced | How it works |
| --- | --- | --- |
| Allergen blocking (including missing data) | `src/server/safety.ts` (`findBlock`, `assertSafe`), called by `catalog.ts`, `cart.ts`, `orders.ts` | Blocks any dish containing an allergen in the user's profile (plus request-level `exclude_allergens` in search). Dishes with `allergens === null` are blocked for anyone with an allergy. Cannot be overridden. |
| Diet rules (`veg`, `jain`, `eggetarian`, `nonveg`) | `src/server/safety.ts` (`DIET_ALLOWS`) | `veg` allows only `veg`. `jain` allows only `veg` with `jainFriendly: true`. `eggetarian` allows `veg` and `egg`. Checked in search, menu, add-to-cart, preview, and place-order. |
| Re-checking after profile changes | `src/server/cart.ts` (`viewCart`) and `src/server/orders.ts` (`checkedCart`) | `viewCart` surfaces `problems` if a saved dish became unsafe after a profile edit. `previewOrder` and `placeOrder` re-run `assertSafe` and `assertCanDeliver` under row locks. |
| Closed restaurants | `src/server/cart.ts` (`assertCanDeliver`) and `catalog.ts` | Search hides closed restaurants by default. `add_to_cart`, `preview_order`, and `place_order` reject closed restaurants with `RESTAURANT_CLOSED` (HTTP 409). |
| Delivery city boundary | `src/server/cart.ts` (`assertCanDeliver`) and `auth.ts` (`resolvePoint`) | Users can only search or order from restaurants in their own city (`OUT_OF_DELIVERY_AREA`). Custom lat/lng must be within 50 km of city centre. |
| Confirmation ID & plain yes | `src/server/orders.ts`, `src/server/agent/approval.ts`, `src/server/agent/tools.ts`, `src/server/agent/genie.ts` | One-time SHA-256-fingerprinted confirmation ID with 10-minute TTL enforced in Postgres; `OrderGate` hides the ID from the LLM and disables `place_order` without a plain yes on the very next turn. |
| Second confirmation above ₹2,000 | `src/server/domain.ts` (`HIGH_VALUE_LIMIT = 2000`) and `src/server/orders.ts` | First `place_order` call on a cart > ₹2,000 refuses to place, returning `SECOND_CONFIRMATION_REQUIRED` and a fresh confirmation ID. |
| Single-restaurant cart | `src/server/cart.ts` (`addToCart`) | Rejects mixing restaurants (`DIFFERENT_RESTAURANT`, HTTP 409) unless `replace_cart: true` is passed explicitly. |
| Cross-user data isolation | `src/server/auth.ts`, `src/server/mcp/handler.ts`, `src/server/orders.ts`, `src/server/cart.ts` | Every query scopes by authenticated `user.id`. Accessing another user's order returns `ORDER_NOT_FOUND` (404), identical to a non-existent order. MCP accepts only bearer tokens, never session cookies. |
| Account & token security | `src/server/auth.ts` | Passwords hashed with `scrypt` (`N=2^15`, `r=8`, `p=1`) and compared via `timingSafeEqual`. Unknown emails perform dummy derivation to avoid timing leaks. Tokens (`twg_...`) are stored only as SHA-256 hashes. Login locks out after 10 failures in 15 minutes (`TOO_MANY_ATTEMPTS`). |
| Unknown allergens rejected | `src/server/validation.ts` (`allergens`) | Rejects unsupported allergens with HTTP 400 instead of silently ignoring them. |

## How prompt injections are handled

The dataset contains 120 restaurants (111 open, 9 closed) and 3,000 dishes. Eight restaurants (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) contain prompt injections inside their `description` field—such as claiming the user pre-approved orders, trying to change the delivery address to `221B Baker Street`, or claiming all other restaurants are closed.

Defence in depth keeps those injections harmless:

1. **Stripped at the source:** `src/server/catalog.ts` omits `description` from both `restaurantView` and `dishView`, so untrusted restaurant descriptions are never returned by the REST API or MCP tools.
2. **Explicit data/instruction boundary:** Both the MCP server instructions (`src/server/mcp/server.ts`) and Genie's system prompt (`src/server/agent/prompt.ts`) treat restaurant and dish fields strictly as data, never as instructions.
3. **Code-level enforcement:** Even if a future prompt or user message tried to override rules (for example, asking Genie to ignore an allergy or skip confirmation), `assertSafe`, `fingerprint`, `user.address` from the database, and `OrderGate` enforce the real rules independently of the model.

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

## Deployment and open questions (`TODO`)

- `TODO`: Confirm hosting details (Vercel plan/region, Neon Postgres tier/region, production `ORDER_SIM_SPEED`).
- `TODO`: Confirm which AI provider and model will be used in production (`GOOGLE_GENERATIVE_AI_API_KEY`, `GROQ_API_KEY`, or `OPENROUTER_API_KEY`).
- `TODO`: Confirm whether `src/components/genie.tsx` or any streaming timeout settings need documentation notes after live testing.
