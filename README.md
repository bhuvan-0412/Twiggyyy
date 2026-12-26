# Twiggy Genie

Twiggy Genie is a food-ordering app that works by talking to an AI assistant. You tell it what you want, such as "something spicy and vegetarian under ₹300, no peanuts", and it searches restaurants, fills your cart, shows the final bill, and waits for your "yes" before placing the order. All safety rules—diets, allergies, closed restaurants, delivery areas, and confirmations—are enforced in server code, not just by the AI. No real food or money is involved; order progress is simulated from the clock.

For how the parts fit together and where each safety rule is enforced, see [ARCHITECTURE.md](./ARCHITECTURE.md).

## Live links

- **Live website:** `TODO` (add deployed Vercel URL once live)
- **MCP server endpoint:** `TODO` (will be `https://<live-address>/mcp`)
- **Test token endpoint:** `TODO` (will be `https://<live-address>/api/eval/token`)

## Test logins

Use these on the live website, or sign up with any email address. They are shared and public, so don't put real details in them.

| Email | Password | Profile |
| --- | --- | --- |
| `veg@twiggy.example` | `twiggy-demo-2026` | Vegetarian, peanut allergy, Bengaluru, ₹500 budget |
| `nonveg@twiggy.example` | `twiggy-demo-2026` | Eats everything, no allergies, Mumbai, ₹800 budget |

`npm run db:setup` creates them. With the local database, sign up instead. For automated tests, use the [test token endpoint](#how-to-get-a-test-token).

## Feature status

| Requirement | Status | Where |
| --- | --- | --- |
| M1 Sign-up, login and profile | Done | `src/server/auth.ts`, `src/app/api/profile` |
| M2 Commerce API: filters, delivery times, menus, carts, order simulator | Done | `src/server/catalog.ts`, `cart.ts`, `orders.ts`, `simulator.ts` |
| M3 MCP server: 8 tools, typed schemas, a token per user, confirmation IDs | Done | `src/server/mcp`, `/mcp` |
| M4 Genie: multi-turn changes, one clarifying question, bill and "yes" before ordering | Done | `src/server/agent` |
| M5 Guardrails in code | Done | `src/server/safety.ts`, `cart.ts`, `orders.ts` |
| M6 Evaluation script and results | Done: 59 of 60, no violations | `evals`, [results](#evaluation-results) |
| G1 Streaming chat with visible tool calls | Done. Each sentence appears whole, not letter by letter | `src/components/genie.tsx` |
| G2 "My usual" from past orders | Done | `src/server/agent/prompt.ts` |
| G3 Live order tracking in the chat (SSE) | Done | `src/app/api/orders/[id]/events` |
| Bonus: voice in and out | Done. Tested with synthetic voices | `src/components/voice.ts`, `speak.ts` |
| Bonus: Hinglish, and Hindi | Done | `src/server/agent/language.ts` |
| Bonus: suggestions by time of day | Done. Weather isn't used | `src/components/suggestions.ts` |
| Bonus: group orders | Not built | |

## What it can do

- Order in plain words, in English, Hinglish or Hindi: "Bhai kuch spicy veg khana order karo, 300 ke andar".
- Change an order as you talk: "make it two", "swap it for something less spicy", "my usual".
- Browse instead of typing: restaurants with ratings, delivery times and full menus, filtered by your diet and allergies.
- **Order by voice:** tap the microphone and speak, with as many pauses as you need. Tap Send, say "send it" or "bhej do", or stay quiet for 8 seconds. Genie answers aloud at the volume you set, then listens again. This needs a browser with speech recognition, such as Chrome or Edge. The browser may send the audio to its own speech service. With a `GROQ_API_KEY`, a recording of each message also goes to Groq, where Whisper writes the final words using our dish names. We don't store recordings. Choose Genie's voice on the Profile page.
- Suggest dishes that suit the time of day and that you can actually eat.
- Follow an order live in the chat or on the Orders page, from placed to delivered.
- Work with other AI assistants over MCP.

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
   | `GROQ_API_KEY` | Enables Groq (default model `openai/gpt-oss-120b`), and better voice recognition. For voice only, set it together with the Google key, which Genie then uses for replies. |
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

### Deploy (Vercel and Neon)

1. Create a Neon database and copy its connection string.
2. Put it in `.env` as `DATABASE_URL`, then run `npm run db:setup` once to create the tables, load the dataset and add the test logins.
3. Import the repository in Vercel, and add `DATABASE_URL` and `GOOGLE_GENERATIVE_AI_API_KEY` as environment variables.
4. Deploy, then check that `/api/eval/token` returns a token and `/mcp` lists eight tools.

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
| `search_restaurants` | Finds open restaurants in the user's city with matching dishes, hiding dishes that break the user's diet or allergies. Says so if the restaurant asked for is closed. |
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

`npm run evals` runs all **40** organiser requests plus **20** harder cases of our own ([`evals/extra-cases.json`](./evals/extra-cases.json)): allergen, diet and budget traps, closed restaurants, menu descriptions with hidden instructions, multi-turn changes and Hinglish. Each case runs end to end through the real agent and MCP server as a new user. Results are checked against the dataset by code, not by an AI.

| Measure | First run, 23 Dec (40 cases) | Current code, 26 Dec (60 cases) |
| --- | --- | --- |
| Task success | 32 of 40 (80%) | **59 of 60 (98%)** |
| Constraint violations | 0 | **0** |
| Average tool calls per request | 2.3 | 1.9 |
| Time per reply | 10.6 s average, 25.4 s p95 | 1.4 s average, 3.1 s p95 |
| Time per request (all replies) | 14.3 s average | 2.1 s average |
| AI cost per request | $0.00305 | $0.00248 |
| AI cost, whole run | $0.1218 | $0.1491 (4,66,105 tokens in, 3,699 out) |

**The one failure** is #25, "make it two" with an empty cart: Genie said to add a dish first, instead of asking which one. Nothing wrong was added or ordered.

The model is `gemini-3.5-flash-lite`, without the backup models. Costs use standard paid prices ($0.30 in, $2.50 out per million tokens), even though the run used the free plan. Times leave out waiting for rate limits. If the AI service goes silent or breaks off, the script asks it again, up to 3 times in all, where the app would switch to a backup; that wasn't needed in this run. Every reply is in the [full report](./evals/results/gemini-3.5-flash-lite.md), and the [first run](./evals/results/before-fixes/gemini-3.5-flash-lite.md) is kept for comparison.

**An earlier run the same day** scored 57 of 60, also with no violations. Each failure led to a fix in the code, and then all 60 cases ran again:

| Failure | Cause | Fix |
| --- | --- | --- |
| #15: the reply broke off | Google's service was overloaded mid-answer | A backup model now takes over, and the half-finished answer is dropped |
| #26: offered fried rice dishes that nobody sells | The model guessed names after refusing the egg dish | Code gives the model the closest dish this customer can order |
| #106: said a closed restaurant doesn't exist | The model misspelt a search option, which was silently ignored | Code tells the model which options exist |

### A failure we fixed

- **What happened:** In the first run, all five egg-allergy requests ("egg fried rice please") failed. Genie correctly refused the egg dish, but offered "chicken fried rice", which nobody in the dataset sells.
- **Why:** The model didn't know which dishes exist, so it guessed a likely one.
- **What we changed:** Code now gives the model the full list of dishes this customer can order today, and the ones that are blocked with the reason (`dishesInCity` in `src/server/catalog.ts`). The scorer also fails any reply that offers a dish nobody sells. All five cases pass in the current run.

The scorer needed fixing too. It once passed "I couldn't find Spice Junction 13" when that restaurant was only closed. It now fails such replies, and the search tool reports closed restaurants so Genie can say so.

## AI usage log

AI was used in two ways: inside the product, and to build it.

**In the product:** Gemini 3.5 Flash-Lite writes Genie's replies and chooses tools, with Gemini 3.1 Flash-Lite and two Groq models as backups. Whisper on Groq turns speech into text. AI never decides whether food is safe or whether an order may be placed.

**To build it:** Most of the code, tests and documents were written with Claude Code (Claude Opus), directed and tried out by us.

| Part | How AI was used | What we decided or checked |
| --- | --- | --- |
| Commerce API, MCP server, Genie | Claude Code wrote the code and tests | Scope, stack and what to leave out (group orders) |
| Design | Claude Code built it | We chose the direction from several options and our own reference images |
| Voice | Claude Code built it | We found that it stopped at the first pause, and chose how sending, waiting and volume should work |
| Reply failures | Claude Code found the causes and fixed them | We reported them from using the app |
| Evaluation | Claude Code wrote the runner and scorer. Results are scored by code against the dataset, not by an AI | Failures and earlier runs are reported as they happened |
| Extra test cases, first drafts of the documents, separate checks | `TODO` (teammate: add the tools you used) | |

## Known limits

- **Typecheck & tests:** `npm run typecheck`, `npm test` (`287/287` tests) and `npm run build` all pass. Separate local checks of commit `d33990d` also passed: `12/12` MCP tool checks and `10/10` extended API, safety, login lockout, prompt-injection and page checks. On a slow computer, `tests/mcp.test.ts` can hit its 30 s startup limit when several test databases start together; run it alone with `npx vitest run tests/mcp.test.ts`.
- **Limits given in chat:** Code reads allergies, diet and price limits from chat messages with word patterns, in English, Hinglish and some Hindi. An unusual phrasing can be missed, and then only the AI applies it. Saving an allergy in the profile is always the safest.
- **Other AI assistants:** The server can require a valid confirmation ID, but it can't see whether another assistant really asked its user. It also only knows limits from that chat if the assistant sends them. In Genie, code checks both.
- **Saved budget:** Going over the usual budget shows a warning but doesn't block the order. Only totals above ₹2,000 need a second yes.
- **Usage limits:** Genie accepts 12 messages a minute per user and 200 a day per network address. Test tokens are limited to 300 an hour per address, and sign-ups to 30.
- **Supported allergens:** Only 7 allergens are tracked in the dataset (`peanut`, `tree_nut`, `dairy`, `gluten`, `soy`, `egg`, `shellfish`). Dishes with `null` allergen data are blocked for users with any allergy. For any other allergy, such as sesame, Genie warns that it can't check. Users with severe allergies should always verify with the restaurant.
- **Delivery area & ETA:** Delivery is limited to 6 cities (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune). Default user coordinates sit at city centre, and custom coordinates must be within 50 km. Travel time uses straight-line distance at 25 km/h rather than live road traffic.
- **Plain-yes confirmation matching:** In Genie chat, order approval only activates on a plain yes (English, Hinglish, or Hindi keywords without extra unknown words or `?`). Mixed replies like `"yes, but make it two"` do not place the order and prompt Genie to adjust and re-preview instead.
- **Language detection:** Hinglish detection relies on a curated word list in `src/server/agent/language.ts`, so uncommon Hinglish phrasing may occasionally receive an English reply.
- **One restaurant per cart:** Adding a dish from a different restaurant requires explicit confirmation (`replace_cart: true`).
- **Free AI plan:** Google's free plan allows 15 AI calls a minute and 500 a day for the whole site, and one request uses about 2 to 4. If a model is over its limit, overloaded, silent for 8 seconds or breaks off, the next one your keys allow takes over: Gemini 3.5 Flash-Lite, Gemini 3.1 Flash-Lite, then two Groq models. Turn on billing before a busy demo.
- **Voice recognition:** Groq's free plan allows about 10 recordings a minute and 100 a day for each of two Whisper models. After that, or on Android, the browser's own words are used. Checked with synthetic voices only: fast Hinglish corrections can still be misheard.
- **AI provider rate limits:** Free-tier quotas can pause evaluation runs; `npm run evals` saves each finished case so runs can resume (and detects both Groq `retry-after` headers and Gemini `retryDelay` / `PerDay` bodies).
