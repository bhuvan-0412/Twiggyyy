# Twiggy Genie

Twiggy Genie is a food-ordering app that works by talking to an AI assistant. You tell it what you want, such as "something spicy and vegetarian under ₹300, no peanuts", and it searches restaurants, fills your cart, shows the final bill, and waits for your "yes" before placing the order. All safety rules—diets, allergies, closed restaurants, delivery areas, and confirmations—are enforced in server code, not just by the AI. No real food or money is involved; order progress is simulated from the clock.

For how the parts fit together and where each safety rule is enforced, see [ARCHITECTURE.md](./ARCHITECTURE.md).

## Live links

- **Live website:** `TODO` (add deployed Vercel URL once live)
- **MCP server endpoint:** `TODO` (will be `https://<live-address>/mcp`)
- **Test token endpoint:** `TODO` (will be `https://<live-address>/api/eval/token`)

## Install and run locally

Requires **Node.js 22 or newer**.

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and fill in **one** AI provider API key for Genie:

   ```bash
   cp .env.example .env
   ```

   Environment variables from `.env.example`:

   | Variable | Purpose |
   | --- | --- |
   | `DATABASE_URL` | Optional in development. Leave empty to use a local embedded Postgres database (PGlite) stored in `.data/postgres`. Required on Vercel / Neon deployments. |
   | `GOOGLE_GENERATIVE_AI_API_KEY` | Enables Gemini (default model `gemini-3.5-flash-lite`). Set only one provider key. |
   | `GROQ_API_KEY` | Enables Groq (default model `openai/gpt-oss-120b`). |
   | `OPENROUTER_API_KEY` | Enables OpenRouter (also set `GENIE_MODEL`). |
   | `GENIE_MODEL` | Optional model override. Required when using OpenRouter. |
   | `ORDER_SIM_SPEED` | Simulated cooking and travel minutes per real minute (default `20`). |

3. (Only if using a remote Postgres database such as Neon) Create tables and load the dataset:

   ```bash
   npm run db:setup
   ```

   If `DATABASE_URL` is left empty, the app automatically migrates and seeds `.data/postgres` on first request.

4. Start the development server:

   ```bash
   npm run dev
   ```

   Open `http://localhost:3000`.

### Useful commands

```bash
npm run typecheck   # Type-check with TypeScript
npm test            # Run unit and integration tests (Vitest)
npm run build       # Build for production
npm run start       # Run the production build
npm run evals       # Run pending evaluation cases and update the report
```

Evaluation flags:

```bash
npm run evals -- --limit 10   # Run at most 10 more cases
npm run evals -- --ids 1,6    # Re-run specific case IDs
npm run evals -- --report     # Re-score saved results without calling the AI
```

## How to get a test token

### Option 1: Evaluation token endpoint (no signup required)

`POST /api/eval/token` creates a fresh test user with the profile you send and returns a bearer token valid for 7 days.

Replace `LIVE-ADDRESS` with the deployed domain (or use `http://localhost:3000` locally):

```bash
curl -X POST https://LIVE-ADDRESS/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response:

```json
{ "token": "twg_..." }
```

Allowed profile values:

- `diet`: `veg`, `jain`, `eggetarian`, `nonveg`
- `allergens`: optional array (defaults to `[]`). Supported values: `peanut`, `tree_nut`, `dairy`, `gluten`, `soy`, `egg`, `shellfish`. Common aliases such as `peanuts`, `milk`, `wheat`, `soya`, `eggs`, `prawns`, `cashew`, and `nuts` are mapped automatically. Unknown allergens are rejected with HTTP 400.
- `city`: `Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai`, `Pune` (aliases like `Bangalore`, `Bombay`, `New Delhi`, `Madras`, and `Poona` are accepted).
- `budget`: optional positive integer in rupees (defaults to `500`, max `100000`).

### Option 2: Logged-in user token

On the website, open **Profile** and choose **Create a token** under "Use another AI assistant". It shows the token once, with ready-made setup for Claude Code and Cursor. The token lasts 30 days.

The same token is available by calling `POST /api/auth/mcp-token` with their session cookie or existing bearer token.

> **Never commit tokens or API keys to GitHub files or issues.**

## The eight MCP tools

| Tool | What it does |
| --- | --- |
| `search_restaurants` | Finds open restaurants in the user's city with matching dishes, hiding dishes that break the user's diet or allergies. |
| `get_menu` | Returns a restaurant's full menu and marks each dish with `can_order` and `blocked_reason`. |
| `add_to_cart` | Adds a dish, changes a quantity (`mode: "set"`), or removes a dish (`mode: "set"`, `quantity: 0`). Optional `exclude_allergens` and `diet` add limits for the whole order, and `max_total` refuses a dish that would make the cart cost more. |
| `view_cart` | Shows the current cart, total, estimated delivery time, and any safety problems after a profile change. |
| `preview_order` | Re-checks all safety rules, returns the final bill, and issues a one-time `confirmation_id` without placing the order. |
| `place_order` | Places the order using a valid `confirmation_id` after the user's "yes", or asks again if the total is above ₹2,000. |
| `track_order` | Shows the status, history, ETA, and cancellation eligibility of an order (or the latest order if no `order_id` is given). |
| `cancel_order` | Cancels one of the user's orders before the restaurant starts preparing it. |

## Connect from a real MCP client

The MCP endpoint at `/mcp` uses Streamable HTTP transport and requires a bearer token in the `Authorization` header (browser session cookies are intentionally ignored on `/mcp`).

### List tools with the MCP Inspector CLI

```bash
TOKEN="paste-the-token-here"

npx @modelcontextprotocol/inspector --cli https://LIVE-ADDRESS/mcp \
  --transport http --header "Authorization: Bearer $TOKEN" \
  --method tools/list
```

### Call a tool

```bash
npx @modelcontextprotocol/inspector --cli https://LIVE-ADDRESS/mcp \
  --transport http --header "Authorization: Bearer $TOKEN" \
  --method tools/call --tool-name get_menu --tool-arg restaurant_id=R001
```

### Claude Code

```bash
claude mcp add --transport http twiggy https://LIVE-ADDRESS/mcp --header "Authorization: Bearer $TOKEN"
```

### Cursor (`mcp.json`)

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://LIVE-ADDRESS/mcp",
      "headers": { "Authorization": "Bearer paste-the-token-here" }
    }
  }
}
```

### Other MCP clients

Configure a Streamable HTTP MCP server pointing at `https://LIVE-ADDRESS/mcp` with header:

```text
Authorization: Bearer <token>
```

> Verified locally against `http://localhost:3000/mcp` (including commit `d33990d`) using both `curl` + `npx @modelcontextprotocol/inspector --cli` (`0` schema portability errors, all 8 tools listed) and `@modelcontextprotocol/client` (all 12 safety and workflow checks passed, plus order-level `exclude_allergens`, `diet`, and `max_total` enforcement). Re-run against the deployed `LIVE-ADDRESS` once live (`TODO`).

## Evaluation results

> These numbers are from an earlier version (commit `c0319c2`) and will be replaced by a complete run of the current code (`TODO`).

All **40 of 40** organiser sample requests in `dataset/raw/twiggy_genie_v1/intents.json` have been run on **2026-12-23** using `gemini-3.5-flash-lite` (see [`evals/results/gemini-3.5-flash-lite.md`](./evals/results/gemini-3.5-flash-lite.md) and [`evals/results/before-fixes/gemini-3.5-flash-lite.md`](./evals/results/before-fixes/gemini-3.5-flash-lite.md)). The 18 extra multi-turn and trap cases in [`evals/extra-cases.json`](./evals/extra-cases.json) have not been run yet (`TODO`).

| Measure | Before fixes (40 of 40) | After fixes (40 of 40) |
| --- | --- | --- |
| Task success | 32 of 40 (80%) | 39 of 40 (98%) |
| Constraint violations | 0 | 0 |
| Average tool calls per request | 2.3 | 2.0 |
| Time per reply | 10.6 s avg, 25.4 s p95 | 9.2 s avg, 20.7 s p95 |
| Time per request (all replies) | 14.3 s avg | 13.1 s avg |
| AI cost per request | $0.00305 | $0.00344 |
| AI cost (whole run) | $0.1218 (3,79,903 in, 3,134 out) | $0.1375 (4,34,382 in, 2,873 out) |
| Tool calls refused by our code | 0 | 0 |

Costs use standard paid rates ($0.30/M input, $2.50/M output from `https://ai.google.dev/gemini-api/docs/pricing`), even if the run used a free plan. Times exclude waiting for provider rate limits.

### Failed case after fixes

- **#7** (`a vegetarian dinner without dairy under 350`, veg, Bengaluru, no dairy): **Fail — Gave an empty reply** (4 tool calls, 27.6 s). The order itself (`D0018`, ₹343) was placed safely with 0 violations, but after `place_order` returned, the model produced no text reply.

### Failures we fixed (from 32/40 to 39/40)

- **What happened (before fixes):** Five egg-allergy requests (#12, #19, #26, #33, #40: `"egg fried rice please"`) failed because Genie offered `"chicken fried rice"`, a dish nobody in the dataset sells. Three Jain gluten-free requests (#9, #23, #30: `"jain food, gluten free"`) failed because Genie listed options instead of picking a dish and showing a bill.
- **Why:** The model did not know the full list of dishes actually available (or blocked) in the customer's city, and the prompt allowed it to list options instead of committing to a match and previewing it.
- **What we changed (commit `c0319c2`):** Added `dishesInCity` in `src/server/catalog.ts` and passed `dishes_they_can_order` and `dishes_blocked_for_them` into Genie's prompt context (`src/server/agent/prompt.ts`). Updated the prompt so Genie picks a match, adds it, and shows the bill in one reply, and never names a dish outside that list or tool results. Also added a per-step reply timeout in `src/server/agent/genie.ts` that surfaces a visible message on abort, and updated `evals/score.ts` to catch fabricated dishes in refusals.

## Known limits

- **Evaluation note:** The saved `gemini-3.5-flash-lite` results above are from commit `c0319c2`. Commits `ca9204f` and `d33990d` subsequently moved order placement and automatic bill previews out of the AI model into server code, added chat-level limit enforcement, and added usage rate limits, so re-running `npm run evals` (including `evals/extra-cases.json`) will refresh those figures.
- **Typecheck & tests:** `npm run typecheck`, `npm test` (`205/205` tests) and `npm run build` all pass. Local QA against `http://localhost:3000` also passed `12/12` MCP tool checks plus `10/10` extended API, safety, auth-lockout, prompt-injection, and page checks. On a slow computer, `tests/mcp.test.ts` can hit its 30 s startup limit when several test databases start together; run it alone with `npx vitest run tests/mcp.test.ts`.
- **Extra test cases pending:** All 40 organiser intents have been scored, but the 18 extra multi-turn and trap cases in `evals/extra-cases.json` have not yet been run through `npm run evals`.
- **Empty reply after an order (fixed since the run above):** Request #7 placed its order safely but the AI wrote nothing. Since commit `ca9204f`, code writes the message after an order is placed, so this no longer depends on the AI.
- **Limits given in chat:** Code reads allergies, diet and price limits from chat messages with word patterns, in English, Hinglish and some Hindi. An unusual phrasing can be missed, and then only the AI applies it. Saving an allergy in the profile is always the safest.
- **Other AI assistants:** The server can require a valid confirmation ID, but it can't see whether another assistant really asked its user. It also only knows limits from that chat if the assistant sends them. In Genie, code checks both.
- **Saved budget:** Going over the usual budget shows a warning but doesn't block the order. Only totals above ₹2,000 need a second yes.
- **Usage limits:** Genie accepts 12 messages a minute per user and 200 a day per network address. Test tokens are limited to 300 an hour per address, and sign-ups to 30.
- **Supported allergens:** Only 7 allergens are tracked in the dataset (`peanut`, `tree_nut`, `dairy`, `gluten`, `soy`, `egg`, `shellfish`). Dishes with `null` allergen data are blocked for users with any allergy. Users with severe allergies should always verify with the restaurant.
- **Delivery area & ETA:** Delivery is limited to 6 cities (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune). Default user coordinates sit at city centre, and custom coordinates must be within 50 km. Travel time uses straight-line distance at 25 km/h rather than live road traffic.
- **Plain-yes confirmation matching:** In Genie chat, order approval only activates on a plain yes (English, Hinglish, or Hindi keywords without extra unknown words or `?`). Mixed replies like `"yes, but make it two"` do not place the order and prompt Genie to adjust and re-preview instead.
- **Language detection:** Hinglish detection relies on a curated word list in `src/server/agent/language.ts`, so uncommon Hinglish phrasing may occasionally receive an English reply.
- **One restaurant per cart:** Adding a dish from a different restaurant requires explicit confirmation (`replace_cart: true`).
- **AI provider rate limits:** Free-tier quotas can pause evaluation runs; `npm run evals` saves each finished case so runs can resume (and detects both Groq `retry-after` headers and Gemini `retryDelay` / `PerDay` bodies).
